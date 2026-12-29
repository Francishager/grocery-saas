import { Router } from 'express';
import multer from 'multer';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { deleteCloudinaryAsset, uploadBufferToCloudinary } from '../src/utils/cloudinaryUpload.js';
import { parseChatImage, validClientMessageId, verifiedChatImageMime } from '../src/utils/chatImageUpload.js';
import { sendNotificationToUser } from '../src/services/webPush.js';
import { normalizeJibuId, isValidJibuId } from '../src/services/jibuNetworkIdentity.js';

const router = Router();
const statusImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return callback(null, true);
    callback(Object.assign(new Error('Choose a JPEG, PNG, or WebP image.'), { statusCode: 400 }));
  },
});
const parseStatusImage = (req, res, next) => statusImageUpload.single('image')(req, res, (error) => {
  if (!error) return next();
  const tooLarge = error.code === 'LIMIT_FILE_SIZE';
  return fail(res, tooLarge ? 413 : 400, tooLarge ? 'Status images must be 5 MB or smaller.' : error.message || 'Choose a valid status image.');
});

const MESSAGE_REACTION_EMOJIS = new Set(['👍', '❤️', '😂', '😮', '😢', '🙏']);
const STATUS_AUDIENCES = new Set(['team', 'network', 'both']);
const STATUS_BACKGROUNDS = new Set(['emerald', 'blue', 'rose', 'amber', 'violet', 'slate']);
const ONLINE_WINDOW_MS = 60_000;
const userSelect = { id: true, fname: true, lname: true, role: true, avatar: true, jibuId: true, teamMessagingLastSeenAt: true };
const peerSelect = { id: true, fname: true, lname: true, role: true, avatar: true, jibuId: true };
const messageSelect = {
  id: true, threadId: true, senderId: true, recipientId: true, body: true, imageUrl: true,
  replyToMessage: { select: { id: true, senderId: true, body: true } },
  reactions: { select: { id: true, userId: true, emoji: true } },
  deliveredAt: true, readAt: true, createdAt: true,
};

function fail(res, status, error) { return res.status(status).json({ error }); }
function tenantIdOf(req) { return req.user.tenantId || req.user.tenant_id || req.user.business_id; }
function displayName(user) { return [user?.fname, user?.lname].filter(Boolean).join(' ').trim() || user?.jibuId || 'Chat member'; }
function participantView(user, currentUserId) {
  if (!user) return null;
  const own = user.id === currentUserId;
  return { id: user.id, name: own ? 'You' : displayName(user), avatar: user.avatar || null, jibuId: user.jibuId || null, role: user.role || null };
}
async function isNetworkEnabled(userId) {
  const user = await prisma.user.findFirst({ where: { id: userId }, select: { jibuNetworkEnabled: true } });
  return Boolean(user?.jibuNetworkEnabled);
}
async function blockedEitherWay(oneId, twoId) {
  return Boolean(await prisma.jibuNetworkBlock.findFirst({
    where: { OR: [{ blockerId: oneId, blockedUserId: twoId }, { blockerId: twoId, blockedUserId: oneId }] },
    select: { id: true },
  }));
}
async function allowChatRate(userId, action, maximum, windowMs) {
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const id = `${userId}:${action}:${windowStart.getTime()}`;
  const rows = await prisma.$queryRaw`
    INSERT INTO jibu_network_rate_limits (id, "userId", action, "windowStart", count)
    VALUES (${id}, ${userId}, ${action}, ${windowStart}, 1)
    ON CONFLICT ("userId", action, "windowStart")
    DO UPDATE SET count = jibu_network_rate_limits.count + 1
    RETURNING count
  `;
  return Number(rows[0]?.count || 0) <= maximum;
}
function threadForUser(thread, userId) {
  return thread.participantOneId === userId ? thread.participantTwo : thread.participantOne;
}
function threadView(thread, userId, unreadCount = 0, latestUnread = null) {
  const peer = threadForUser(thread, userId);
  const latest = thread.messages?.[0] || null;
  const { imagePublicId: _privateAssetId, ...visibleLatest } = latest || {};
  const pendingIncoming = thread.status === 'pending' && thread.requestedById !== userId;
  return {
    id: thread.id,
    kind: thread.kind,
    status: thread.status,
    incoming: pendingIncoming,
    participant: participantView(peer, userId),
    latestMessage: latest ? visibleLatest : null,
    latestUnread,
    unreadCount,
    peerTyping: Boolean(thread.peerTypingAt && Date.now() - thread.peerTypingAt.getTime() < 7000),
    updatedAt: thread.updatedAt,
  };
}
function notifyThreadPeer(thread, userId) {
  const peerId = thread.participantOneId === userId ? thread.participantTwoId : thread.participantOneId;
  if (!peerId || thread.kind !== 'network') return;
  void sendNotificationToUser(peerId, {
    title: thread.status === 'pending' && thread.requestedById !== peerId ? 'New JibuSales message request' : 'New JibuSales message',
    body: 'Open Team Messaging to view it.',
    data: { url: '/tenant/dashboard', type: thread.status === 'pending' ? 'jibu_network_request' : 'jibu_network_message' },
  }).catch((error) => console.warn('Could not deliver chat push notification.', error?.message || error));
}
async function findThreadForUser(id, userId) {
  return prisma.chatThread.findFirst({
    where: { id, OR: [{ participantOneId: userId }, { participantTwoId: userId }] },
    include: {
      participantOne: { select: peerSelect },
      participantTwo: { select: peerSelect },
    },
  });
}
async function networkThreadAccess(thread, userId) {
  const peer = threadForUser(thread, userId);
  if (!peer) return false;
  const enabled = await isNetworkEnabled(userId);
  if (!enabled) return false;
  const peerEnabled = await prisma.user.findFirst({ where: { id: peer.id, jibuNetworkEnabled: true, isActive: true }, select: { id: true } });
  if (!peerEnabled) return false;
  return !(await blockedEitherWay(userId, peer.id));
}

router.use(authenticateToken, requireTenant, requireFeature('communication.team_messaging'));

router.post('/presence', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = tenantIdOf(req);
  const now = new Date();
  await prisma.user.updateMany({ where: { id: req.user.id, tenantId, isActive: true }, data: { teamMessagingLastSeenAt: now } });
  const myThreads = await prisma.chatThread.findMany({
    where: { OR: [{ participantOneId: req.user.id }, { participantTwoId: req.user.id }] },
    select: { id: true },
  });
  if (myThreads.length) {
    await prisma.chatMessage.updateMany({
      where: { threadId: { in: myThreads.map((t) => t.id) }, senderId: { not: req.user.id }, deliveredAt: null },
      data: { deliveredAt: now },
    });
  }
  res.json({ online: true });
});

router.get('/people', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const tenantId = tenantIdOf(req);
  const people = await prisma.user.findMany({
    where: { tenantId, isActive: true, isSystemUser: false, id: { not: req.user.id } },
    select: userSelect,
    orderBy: [{ fname: 'asc' }, { lname: 'asc' }],
  });
  res.json({ people: people.map((person) => ({ ...person, name: displayName(person) })) });
});

router.get('/threads', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = tenantIdOf(req);
  const participantOr = [{ participantOneId: req.user.id }, { participantTwoId: req.user.id }];
  const include = {
    participantOne: { select: peerSelect },
    participantTwo: { select: peerSelect },
    messages: { orderBy: { createdAt: 'desc' }, take: 1, select: messageSelect },
  };
  const [tenantThreads, networkOn] = await Promise.all([
    prisma.chatThread.findMany({
      where: { kind: 'tenant', scopeKey: tenantId, OR: participantOr },
      include, orderBy: { updatedAt: 'desc' }, take: 100,
    }),
    isNetworkEnabled(req.user.id),
  ]);
  let networkThreads = [];
  if (networkOn) {
    const rows = await prisma.chatThread.findMany({
      where: { kind: 'network', OR: participantOr },
      include, orderBy: { updatedAt: 'desc' }, take: 100,
    });
    const visible = [];
    for (const row of rows) {
      const peer = threadForUser(row, req.user.id);
      if (peer && await isNetworkEnabled(peer.id) && !(await blockedEitherWay(req.user.id, peer.id))) visible.push(row);
    }
    networkThreads = visible;
  }
  const threads = [...tenantThreads, ...networkThreads].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).slice(0, 100);
  const ids = threads.map((t) => t.id);
  const unreadRows = ids.length ? await prisma.chatMessage.groupBy({
    by: ['threadId'],
    where: { threadId: { in: ids }, senderId: { not: req.user.id }, readAt: null },
    _count: { _all: true },
  }) : [];
  const unreadCounts = new Map(unreadRows.map((r) => [r.threadId, r._count._all]));
  const unreadMessages = ids.length ? await prisma.chatMessage.findMany({
    where: { threadId: { in: ids }, senderId: { not: req.user.id }, readAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { ...messageSelect, threadId: true },
  }) : [];
  const latestUnread = new Map();
  for (const m of unreadMessages) if (!latestUnread.has(m.threadId)) latestUnread.set(m.threadId, m);
  // Typing indicators for tenant threads.
  const typingThreads = threads.filter((t) => t.kind === 'tenant');
  for (const t of typingThreads) {
    const field = t.participantOneId === req.user.id ? 'participantTwoTypingAt' : 'participantOneTypingAt';
    t.peerTypingAt = t[field];
  }
  // Mark everything addressed to me as delivered.
  if (ids.length) {
    await prisma.chatMessage.updateMany({
      where: { threadId: { in: ids }, senderId: { not: req.user.id }, deliveredAt: null },
      data: { deliveredAt: new Date() },
    });
  }
  res.json({ threads: threads.map((t) => threadView(t, req.user.id, unreadCounts.get(t.id) || 0, latestUnread.get(t.id) || null)) });
});

router.post('/threads', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const tenantId = tenantIdOf(req);
  const recipientId = String(req.body?.recipientId || '').trim();
  if (!recipientId || recipientId === req.user.id) return fail(res, 400, 'Choose another active team member.');
  const recipient = await prisma.user.findFirst({ where: { id: recipientId, tenantId, isActive: true }, select: peerSelect });
  if (!recipient) return fail(res, 404, 'That team member is not available in this business.');
  const [participantOneId, participantTwoId] = [req.user.id, recipientId].sort((a, b) => a.localeCompare(b));
  await prisma.chatThread.upsert({
    where: { scopeKey_participantOneId_participantTwoId: { scopeKey: tenantId, participantOneId, participantTwoId } },
    create: { kind: 'tenant', scopeKey: tenantId, tenantId, participantOneId, participantTwoId, status: 'accepted' },
    update: {},
  });
  const thread = await prisma.chatThread.findUnique({
    where: { scopeKey_participantOneId_participantTwoId: { scopeKey: tenantId, participantOneId, participantTwoId } },
    include: { participantOne: { select: peerSelect }, participantTwo: { select: peerSelect }, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: messageSelect } },
  });
  res.status(200).json({ thread: threadView(thread, req.user.id) });
});

router.post('/threads/network-request', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const jibuId = normalizeJibuId(req.body?.jibuId);
  const body = String(req.body?.message || '').trim();
  const clientMessageId = String(req.body?.clientMessageId || '').trim();
  if (!isValidJibuId(jibuId)) return fail(res, 400, 'Enter a complete JibuSales ID including its country code.');
  if (!body || body.length > 500) return fail(res, 400, 'Add a short introduction of 1 to 500 characters.');
  if (clientMessageId && !validClientMessageId(clientMessageId)) return fail(res, 400, 'Invalid message request ID.');
  if (!(await isNetworkEnabled(req.user.id))) return fail(res, 403, 'Enable your JibuSales Network profile before starting a chat.');
  const recipient = await prisma.user.findFirst({ where: { jibuId, jibuNetworkEnabled: true, isActive: true }, select: { id: true } });
  if (!recipient || recipient.id === req.user.id || await blockedEitherWay(req.user.id, recipient.id)) return fail(res, 404, 'That JibuSales member is not available.');
  const [participantOneId, participantTwoId] = [req.user.id, recipient.id].sort((a, b) => a.localeCompare(b));
  if (clientMessageId) {
    const previous = await prisma.chatMessage.findUnique({ where: { clientMessageId }, select: { id: true, senderId: true, thread: { select: { id: true, participantOneId: true, participantTwoId: true } } } });
    if (previous) {
      if (previous.senderId !== req.user.id || previous.thread.participantOneId !== participantOneId || previous.thread.participantTwoId !== participantTwoId) {
        return fail(res, 409, 'Message request ID has already been used.');
      }
      return res.status(201).json({ threadId: previous.thread.id, existing: true });
    }
  }
  if (!(await allowChatRate(req.user.id, 'request', 8, 60 * 60 * 1000))) return fail(res, 429, 'You have sent several chat requests recently. Try again later.');
  const existing = await prisma.chatThread.findUnique({ where: { scopeKey_participantOneId_participantTwoId: { scopeKey: 'network', participantOneId, participantTwoId } } });
  const respond = (thread) => {
    notifyThreadPeer(thread, req.user.id);
    res.status(201).json({ threadId: thread.id, status: thread.status, existing: Boolean(existing) });
  };
  if (existing) {
    if (existing.status === 'accepted') {
      await prisma.$transaction(async (tx) => {
        await tx.chatMessage.create({ data: { ...(clientMessageId ? { clientMessageId } : {}), threadId: existing.id, senderId: req.user.id, recipientId: recipient.id, body } });
        await tx.chatThread.update({ where: { id: existing.id }, data: { updatedAt: new Date() } });
      });
      return respond(existing);
    }
    if (existing.status === 'pending' && existing.requestedById !== req.user.id) {
      return fail(res, 409, 'This member has already sent you a request. Open it in Chats and accept or decline it first.');
    }
    const reopened = await prisma.$transaction(async (tx) => {
      const updated = await tx.chatThread.update({ where: { id: existing.id }, data: { status: 'pending', requestedById: req.user.id, updatedAt: new Date() } });
      await tx.chatMessage.create({ data: { ...(clientMessageId ? { clientMessageId } : {}), threadId: existing.id, senderId: req.user.id, recipientId: recipient.id, body } });
      return updated;
    });
    return respond(reopened);
  }
  const thread = await prisma.$transaction(async (tx) => {
    const created = await tx.chatThread.create({ data: { kind: 'network', scopeKey: 'network', participantOneId, participantTwoId, requestedById: req.user.id, status: 'pending' } });
    await tx.chatMessage.create({ data: { ...(clientMessageId ? { clientMessageId } : {}), threadId: created.id, senderId: req.user.id, recipientId: recipient.id, body } });
    return created;
  });
  respond(thread);
});

router.get('/threads/:id/messages', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || !['accepted', 'pending'].includes(thread.status)) return fail(res, 404, 'Chat not found.');
  if (thread.kind === 'network' && !(await networkThreadAccess(thread, req.user.id))) return fail(res, 404, 'Chat not found.');
  const peer = threadForUser(thread, req.user.id);
  const now = new Date();
  await prisma.chatMessage.updateMany({
    where: { threadId: thread.id, senderId: { not: req.user.id }, readAt: null },
    data: { readAt: now, deliveredAt: now },
  });
  const messages = await prisma.chatMessage.findMany({
    where: { threadId: thread.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: messageSelect,
  });
  const peerTypingAt = thread.participantOneId === req.user.id ? thread.participantTwoTypingAt : thread.participantOneTypingAt;
  res.json({ messages: messages.reverse(), status: thread.status, requestedById: thread.requestedById, kind: thread.kind, peerTyping: Boolean(peerTypingAt && Date.now() - peerTypingAt.getTime() < 7000), peer });
});

router.post('/threads/:id/typing', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || thread.kind !== 'tenant') return fail(res, 404, 'Chat not found.');
  const field = thread.participantOneId === req.user.id ? 'participantOneTypingAt' : 'participantTwoTypingAt';
  await prisma.chatThread.update({ where: { id: thread.id }, data: { [field]: req.body?.typing === true ? new Date() : null } });
  res.json({ ok: true });
});

router.post('/threads/:id/accept', requirePermission('canSendTeamMessages'), async (req, res) => {
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || thread.kind !== 'network' || thread.status !== 'pending' || thread.requestedById === req.user.id) return fail(res, 404, 'Incoming message request not found.');
  if (await blockedEitherWay(req.user.id, thread.requestedById)) return fail(res, 403, 'This request is unavailable.');
  await prisma.chatThread.update({ where: { id: thread.id }, data: { status: 'accepted' } });
  res.json({ ok: true, status: 'accepted' });
});

router.post('/threads/:id/decline', requirePermission('canSendTeamMessages'), async (req, res) => {
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || thread.kind !== 'network' || thread.status !== 'pending' || thread.requestedById === req.user.id) return fail(res, 404, 'Incoming message request not found.');
  await prisma.chatThread.update({ where: { id: thread.id }, data: { status: 'declined' } });
  res.json({ ok: true, status: 'declined' });
});

router.post('/threads/:id/messages/:messageId/reactions', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const emoji = String(req.body?.emoji || '');
  if (!MESSAGE_REACTION_EMOJIS.has(emoji)) return fail(res, 400, 'Choose a supported reaction.');
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || thread.status !== 'accepted') return fail(res, 404, 'Chat not found.');
  if (thread.kind === 'network' && !(await networkThreadAccess(thread, req.user.id))) return fail(res, 404, 'Chat not found.');
  const message = await prisma.chatMessage.findFirst({ where: { id: req.params.messageId, threadId: thread.id }, select: { id: true } });
  if (!message) return fail(res, 404, 'Message not found.');
  const existing = await prisma.chatMessageReaction.findUnique({ where: { messageId_userId: { messageId: message.id, userId: req.user.id } }, select: { id: true, emoji: true } });
  if (existing?.emoji === emoji) {
    await prisma.chatMessageReaction.delete({ where: { id: existing.id } });
  } else {
    await prisma.chatMessageReaction.upsert({
      where: { messageId_userId: { messageId: message.id, userId: req.user.id } },
      create: { messageId: message.id, userId: req.user.id, emoji },
      update: { emoji, createdAt: new Date() },
    });
  }
  const reactions = await prisma.chatMessageReaction.findMany({ where: { messageId: message.id }, select: { id: true, userId: true, emoji: true }, orderBy: { createdAt: 'asc' } });
  res.json({ reactions });
});

router.post('/threads/:id/messages', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), parseChatImage, async (req, res) => {
  const thread = await findThreadForUser(req.params.id, req.user.id);
  if (!thread || thread.status !== 'accepted') return fail(res, thread?.status === 'pending' ? 403 : 404, thread?.status === 'pending' ? 'The recipient must accept your message request before the chat opens.' : 'Chat not found.');
  if (thread.kind === 'network' && !(await networkThreadAccess(thread, req.user.id))) return fail(res, 404, 'Chat not found.');
  const body = String(req.body?.body || '').trim();
  const replyToMessageId = String(req.body?.replyToMessageId || '').trim() || null;
  const clientMessageId = String(req.body?.clientMessageId || '').trim();
  if ((!body && !req.file) || body.length > 4000) return fail(res, 400, 'Write a message of up to 4,000 characters or choose an image.');
  if (clientMessageId && !validClientMessageId(clientMessageId)) return fail(res, 400, 'Invalid message request ID.');
  if (req.file && verifiedChatImageMime(req.file.buffer) !== req.file.mimetype) return fail(res, 400, 'Choose a valid JPEG, PNG, or WebP image.');
  if (clientMessageId) {
    const existing = await prisma.chatMessage.findUnique({ where: { clientMessageId }, select: messageSelect });
    if (existing) {
      if (existing.threadId !== thread.id || existing.senderId !== req.user.id) return fail(res, 409, 'Message request ID has already been used.');
      return res.json({ message: existing });
    }
  }
  if (replyToMessageId) {
    const original = await prisma.chatMessage.findFirst({ where: { id: replyToMessageId, threadId: thread.id }, select: { id: true } });
    if (!original) return fail(res, 400, 'You can only reply to a message in this chat.');
  }
  if (!(await allowChatRate(req.user.id, 'message', 60, 60_000))) return fail(res, 429, 'You are sending messages too quickly. Wait a minute and try again.');
  const peer = threadForUser(thread, req.user.id);
  const now = new Date();
  let deliveredAt = null;
  if (thread.kind === 'tenant') {
    const recipient = await prisma.user.findFirst({ where: { id: peer.id, isActive: true }, select: { teamMessagingLastSeenAt: true } });
    deliveredAt = recipient?.teamMessagingLastSeenAt && now.getTime() - recipient.teamMessagingLastSeenAt.getTime() < ONLINE_WINDOW_MS ? now : null;
  }
  let uploaded;
  try {
    if (req.file) {
      uploaded = await uploadBufferToCloudinary(req.file.buffer, { resourceType: 'image', folder: 'jibusales/chat-messages' });
      if (!uploaded?.secure_url || !uploaded?.public_id) throw new Error('Image upload did not return a usable asset.');
    }
    const message = await prisma.$transaction(async (tx) => {
      const row = await tx.chatMessage.create({
        data: {
          ...(clientMessageId ? { clientMessageId } : {}),
          threadId: thread.id, senderId: req.user.id, recipientId: peer.id, body, replyToMessageId,
          imageUrl: uploaded?.secure_url || null, imagePublicId: uploaded?.public_id || null,
          deliveredAt,
        },
        select: messageSelect,
      });
      await tx.chatThread.update({
        where: { id: thread.id },
        data: {
          updatedAt: new Date(),
          [thread.participantOneId === req.user.id ? 'participantOneTypingAt' : 'participantTwoTypingAt']: null,
        },
      });
      return row;
    });
    notifyThreadPeer(thread, req.user.id);
    res.status(201).json({ message });
  } catch (error) {
    if (uploaded?.public_id) await deleteCloudinaryAsset(uploaded.public_id).catch((cleanupError) => console.warn('Could not remove an unused chat image.', cleanupError.message));
    if (clientMessageId && error?.code === 'P2002') {
      const existing = await prisma.chatMessage.findUnique({ where: { clientMessageId }, select: messageSelect });
      if (existing?.threadId === thread.id && existing.senderId === req.user.id) return res.json({ message: existing });
    }
    throw error;
  }
});

// ---------------------------------------------------------------- statuses
const statusUserSelect = { id: true, fname: true, lname: true, avatar: true, jibuId: true, isActive: true, jibuNetworkEnabled: true };
const statusView = (update, viewerId) => ({
  id: update.id,
  audience: update.audience || 'network',
  body: update.body,
  background: update.background,
  imageUrl: update.imageUrl,
  createdAt: update.createdAt,
  expiresAt: update.expiresAt,
  mine: update.userId === viewerId,
  user: update.user ? { id: update.user.id, name: displayName(update.user), avatar: update.user.avatar || null, jibuId: update.user.jibuId || null } : null,
});

router.get('/statuses', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = tenantIdOf(req);
  const now = new Date();
  const baseWhere = { expiresAt: { gt: now } };
  const [mine, teamRows, networkOn] = await Promise.all([
    prisma.jibuNetworkUpdate.findMany({ where: { userId: req.user.id, ...baseWhere }, include: { user: { select: statusUserSelect } }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.jibuNetworkUpdate.findMany({
      where: { ...baseWhere, audience: { in: ['team', 'both'] }, tenantId, userId: { not: req.user.id }, user: { isActive: true } },
      include: { user: { select: statusUserSelect } },
      orderBy: { createdAt: 'desc' }, take: 200,
    }),
    isNetworkEnabled(req.user.id),
  ]);
  let networkRows = [];
  if (networkOn) {
    const follows = await prisma.jibuNetworkFollow.findMany({ where: { followerId: req.user.id }, select: { followeeId: true } });
    const followeeIds = follows.map((f) => f.followeeId);
    if (followeeIds.length) {
      const rows = await prisma.jibuNetworkUpdate.findMany({
        where: { ...baseWhere, audience: { in: ['network', 'both'] }, userId: { in: followeeIds }, user: { jibuNetworkEnabled: true, isActive: true } },
        include: { user: { select: statusUserSelect } },
        orderBy: { createdAt: 'desc' }, take: 200,
      });
      const visible = [];
      for (const row of rows) if (!(await blockedEitherWay(req.user.id, row.userId))) visible.push(row);
      networkRows = visible;
    }
  }
  const seen = new Set(mine.map((u) => u.id));
  const team = teamRows.filter((u) => !seen.has(u.id));
  const network = networkRows.filter((u) => !seen.has(u.id));
  res.json({
    mine: mine.map((u) => statusView(u, req.user.id)),
    contacts: [...team, ...network].map((u) => statusView(u, req.user.id)),
  });
});

router.post('/statuses', requirePermission('canSendTeamMessages'), parseStatusImage, async (req, res) => {
  const body = String(req.body?.body || '').trim();
  const background = String(req.body?.background || 'emerald');
  const audience = String(req.body?.audience || 'team');
  if ((!body && !req.file) || body.length > 500) return fail(res, 400, 'Add a caption of up to 500 characters or choose an image.');
  if (!STATUS_BACKGROUNDS.has(background)) return fail(res, 400, 'Choose a supported status color.');
  if (!STATUS_AUDIENCES.has(audience)) return fail(res, 400, 'Choose who can see this status.');
  if (req.file) {
    const buffer = req.file.buffer;
    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isWebp = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    const mime = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
    if (mime !== req.file.mimetype) return fail(res, 400, 'Choose a valid JPEG, PNG, or WebP image.');
  }
  const networkAudience = audience === 'network' || audience === 'both';
  if (networkAudience && !(await isNetworkEnabled(req.user.id))) return fail(res, 403, 'Enable your JibuSales Network profile to share statuses beyond your team.');
  if (!(await allowChatRate(req.user.id, 'status', 12, 60 * 60 * 1000))) return fail(res, 429, 'You have posted several updates recently. Try again later.');
  let uploaded;
  try {
    if (req.file) {
      uploaded = await uploadBufferToCloudinary(req.file.buffer, {
        folder: `jibusales/chat-status/${req.user.id}`, resourceType: 'image',
        transformation: [{ width: 1080, height: 1920, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
      });
    }
    const update = await prisma.jibuNetworkUpdate.create({ data: {
      userId: req.user.id, body, background, audience, tenantId: tenantIdOf(req) || null,
      imageUrl: uploaded?.secure_url || null, imagePublicId: uploaded?.public_id || null,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    }, include: { user: { select: statusUserSelect } } });
    res.status(201).json({ status: statusView(update, req.user.id) });
  } catch (error) {
    if (uploaded?.public_id) await deleteCloudinaryAsset(uploaded.public_id).catch(() => {});
    throw error;
  }
});

router.delete('/statuses/:id', requirePermission('canSendTeamMessages'), async (req, res) => {
  const update = await prisma.jibuNetworkUpdate.findFirst({ where: { id: req.params.id, userId: req.user.id } });
  if (!update) return fail(res, 404, 'Status not found.');
  if (update.imagePublicId) await deleteCloudinaryAsset(update.imagePublicId);
  await prisma.jibuNetworkUpdate.delete({ where: { id: update.id } });
  res.json({ ok: true });
});

export default router;
