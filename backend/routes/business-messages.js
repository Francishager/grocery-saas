import { Router } from 'express';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { deleteCloudinaryAsset, uploadBufferToCloudinary } from '../src/utils/cloudinaryUpload.js';
import { parseChatImage, validClientMessageId, verifiedChatImageMime } from '../src/utils/chatImageUpload.js';

const router = Router();
const access = [authenticateToken, requireTenant, requireFeature('communication.team_messaging')];
const userFields = { id: true, fname: true, lname: true, role: true, avatar: true };
const ONLINE_WINDOW_MS = 60_000;
const MESSAGE_REACTION_EMOJIS = new Set(['👍', '❤️', '😂', '😮', '😢', '🙏']);
const messageDetails = {
  id: true, threadId: true, senderId: true, recipientId: true, body: true, imageUrl: true,
  deliveredAt: true, readAt: true, createdAt: true,
  replyToMessage: { select: { id: true, senderId: true, body: true } },
  reactions: { select: { id: true, userId: true, emoji: true } },
};

function displayName(user) {
  return [user?.fname, user?.lname].filter(Boolean).join(' ').trim() || 'Team member';
}

function conversationView(row, currentUserId, unreadCounts = new Map()) {
  const participant = row.participantOneId === currentUserId ? row.participantTwo : row.participantOne;
  const latest = row.messages?.[0] || null;
  return {
    id: row.id,
    participant: participant ? { ...participant, name: displayName(participant) } : null,
    latestMessage: latest,
    unreadCount: unreadCounts.get(row.id) || 0,
    updatedAt: row.updatedAt,
  };
}

async function tenantThread(id, tenantId, userId) {
  return prisma.chatThread.findFirst({
    where: { id, kind: 'tenant', scopeKey: tenantId, OR: [{ participantOneId: userId }, { participantTwoId: userId }] },
    select: { id: true, participantOneId: true, participantTwoId: true, participantOneTypingAt: true, participantTwoTypingAt: true },
  });
}

router.use(...access);

router.post('/presence', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const now = new Date();
  await prisma.user.updateMany({ where: { id: req.user.id, tenantId, isActive: true }, data: { teamMessagingLastSeenAt: now } });
  const threads = await prisma.chatThread.findMany({
    where: { kind: 'tenant', scopeKey: tenantId, OR: [{ participantOneId: req.user.id }, { participantTwoId: req.user.id }] },
    select: { id: true },
  });
  if (threads.length) {
    await prisma.chatMessage.updateMany({
      where: { threadId: { in: threads.map((t) => t.id) }, recipientId: req.user.id, deliveredAt: null },
      data: { deliveredAt: now },
    });
  }
  res.json({ online: true });
});

router.get('/people', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const people = await prisma.user.findMany({
    where: { tenantId, isActive: true, isSystemUser: false, id: { not: req.user.id } },
    select: userFields,
    orderBy: [{ fname: 'asc' }, { lname: 'asc' }],
  });
  res.json({ people: people.map((person) => ({ ...person, name: displayName(person) })) });
});

router.get('/conversations', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const rows = await prisma.chatThread.findMany({
    where: { kind: 'tenant', scopeKey: tenantId, OR: [{ participantOneId: req.user.id }, { participantTwoId: req.user.id }] },
    include: {
      participantOne: { select: userFields },
      participantTwo: { select: userFields },
      messages: { orderBy: { createdAt: 'desc' }, take: 1, select: messageDetails },
    },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  const threadIds = rows.map(({ id }) => id);
  const unreadRows = threadIds.length ? await prisma.chatMessage.groupBy({
    by: ['threadId'],
    where: { recipientId: req.user.id, readAt: null, threadId: { in: threadIds } },
    _count: { _all: true },
  }) : [];
  const unreadCounts = new Map(unreadRows.map((row) => [row.threadId, row._count._all]));
  const unreadMessages = threadIds.length ? await prisma.chatMessage.findMany({
    where: { recipientId: req.user.id, readAt: null, threadId: { in: threadIds } },
    orderBy: { createdAt: 'desc' },
    select: { ...messageDetails, threadId: true },
  }) : [];
  const unreadLatest = new Map();
  for (const message of unreadMessages) if (!unreadLatest.has(message.threadId)) unreadLatest.set(message.threadId, message);
  res.json({ conversations: rows.map((row) => ({
    ...conversationView(row, req.user.id, unreadCounts),
    latestUnread: unreadLatest.get(row.id) || null,
  })) });
});

router.post('/conversations', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const recipientId = String(req.body?.recipientId || '').trim();
  if (!recipientId || recipientId === req.user.id) return res.status(400).json({ error: 'Choose another active team member.' });
  const recipient = await prisma.user.findFirst({ where: { id: recipientId, tenantId, isActive: true }, select: userFields });
  if (!recipient) return res.status(404).json({ error: 'That team member is not available in this business.' });
  const [participantOneId, participantTwoId] = [req.user.id, recipientId].sort((a, b) => a.localeCompare(b));
  const thread = await prisma.chatThread.upsert({
    where: { scopeKey_participantOneId_participantTwoId: { scopeKey: tenantId, participantOneId, participantTwoId } },
    create: { kind: 'tenant', scopeKey: tenantId, tenantId, participantOneId, participantTwoId, status: 'accepted' },
    update: {},
  });
  res.status(200).json({ conversation: { id: thread.id, participant: { ...recipient, name: displayName(recipient) }, updatedAt: thread.updatedAt } });
});

router.get('/conversations/:id/messages', requirePermission('canViewTeamMessaging'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const conversation = await tenantThread(req.params.id, tenantId, req.user.id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const messages = await prisma.chatMessage.findMany({
    where: { threadId: conversation.id },
    orderBy: { createdAt: 'desc' }, take: 100,
    select: messageDetails,
  });
  const readAt = new Date();
  await prisma.chatMessage.updateMany({
    where: { threadId: conversation.id, recipientId: req.user.id, readAt: null },
    data: { deliveredAt: readAt, readAt },
  });
  const peerTypingAt = conversation.participantOneId === req.user.id
    ? conversation.participantTwoTypingAt
    : conversation.participantOneTypingAt;
  const peerTyping = Boolean(peerTypingAt && Date.now() - peerTypingAt.getTime() < 7000);
  res.json({ messages: messages.reverse(), peerTyping });
});

router.post('/conversations/:id/typing', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const conversation = await tenantThread(req.params.id, tenantId, req.user.id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const field = conversation.participantOneId === req.user.id ? 'participantOneTypingAt' : 'participantTwoTypingAt';
  const typingAt = req.body?.typing === true ? new Date() : null;
  await prisma.chatThread.update({ where: { id: conversation.id }, data: { [field]: typingAt } });
  res.json({ ok: true });
});

router.post('/conversations/:id/messages/:messageId/reactions', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), async (req, res) => {
  const emoji = String(req.body?.emoji || '');
  if (!MESSAGE_REACTION_EMOJIS.has(emoji)) return res.status(400).json({ error: 'Choose a supported reaction.' });
  const message = await prisma.chatMessage.findFirst({
    where: {
      id: req.params.messageId,
      threadId: req.params.id,
      thread: { kind: 'tenant', scopeKey: (req.user.tenantId || req.user.tenant_id || req.user.business_id), OR: [{ participantOneId: req.user.id }, { participantTwoId: req.user.id }] },
    },
    select: { id: true },
  });
  if (!message) return res.status(404).json({ error: 'Message not found.' });
  const existing = await prisma.chatMessageReaction.findUnique({
    where: { messageId_userId: { messageId: message.id, userId: req.user.id } },
    select: { id: true, emoji: true },
  });
  if (existing?.emoji === emoji) {
    await prisma.chatMessageReaction.delete({ where: { id: existing.id } });
  } else {
    await prisma.chatMessageReaction.upsert({
      where: { messageId_userId: { messageId: message.id, userId: req.user.id } },
      create: { messageId: message.id, userId: req.user.id, emoji },
      update: { emoji, createdAt: new Date() },
    });
  }
  const reactions = await prisma.chatMessageReaction.findMany({
    where: { messageId: message.id },
    select: { id: true, userId: true, emoji: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ reactions });
});

router.post('/conversations/:id/messages', requirePermission('canViewTeamMessaging'), requirePermission('canSendTeamMessages'), parseChatImage, async (req, res) => {
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const body = String(req.body?.body || '').trim();
  const replyToMessageId = String(req.body?.replyToMessageId || '').trim() || null;
  const clientMessageId = String(req.body?.clientMessageId || '').trim();
  if ((!body && !req.file) || body.length > 4000) return res.status(400).json({ error: 'Write a message of up to 4,000 characters or choose an image.' });
  if (clientMessageId && !validClientMessageId(clientMessageId)) return res.status(400).json({ error: 'Invalid message request ID.' });
  if (req.file && verifiedChatImageMime(req.file.buffer) !== req.file.mimetype) return res.status(400).json({ error: 'Choose a valid JPEG, PNG, or WebP image.' });
  const conversation = await tenantThread(req.params.id, tenantId, req.user.id);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  if (clientMessageId) {
    const existing = await prisma.chatMessage.findUnique({ where: { clientMessageId }, select: messageDetails });
    if (existing) {
      if (existing.threadId !== conversation.id || existing.senderId !== req.user.id) return res.status(409).json({ error: 'Message request ID has already been used.' });
      return res.json({ message: existing });
    }
  }
  if (replyToMessageId) {
    const original = await prisma.chatMessage.findFirst({
      where: { id: replyToMessageId, threadId: conversation.id },
      select: { id: true },
    });
    if (!original) return res.status(400).json({ error: 'You can only reply to a message in this conversation.' });
  }
  const recipientId = conversation.participantOneId === req.user.id ? conversation.participantTwoId : conversation.participantOneId;
  const recipient = await prisma.user.findFirst({
    where: { id: recipientId, tenantId, isActive: true },
    select: { teamMessagingLastSeenAt: true },
  });
  const now = new Date();
  const recipientOnline = Boolean(recipient?.teamMessagingLastSeenAt && now.getTime() - recipient.teamMessagingLastSeenAt.getTime() < ONLINE_WINDOW_MS);
  let uploaded;
  try {
    if (req.file) {
      uploaded = await uploadBufferToCloudinary(req.file.buffer, { resourceType: 'image', folder: 'jibusales/chat-messages' });
      if (!uploaded?.secure_url || !uploaded?.public_id) throw new Error('Image upload did not return a usable asset.');
    }
    const [message] = await prisma.$transaction([
      prisma.chatMessage.create({
        data: {
          ...(clientMessageId ? { clientMessageId } : {}),
          threadId: conversation.id, senderId: req.user.id, recipientId, body, replyToMessageId,
          imageUrl: uploaded?.secure_url || null, imagePublicId: uploaded?.public_id || null,
          deliveredAt: recipientOnline ? now : null,
        },
        select: messageDetails,
      }),
      prisma.chatThread.update({
        where: { id: conversation.id },
        data: {
          updatedAt: new Date(),
          [conversation.participantOneId === req.user.id ? 'participantOneTypingAt' : 'participantTwoTypingAt']: null,
        },
      }),
    ]);
    return res.status(201).json({ message });
  } catch (error) {
    if (uploaded?.public_id) await deleteCloudinaryAsset(uploaded.public_id).catch((cleanupError) => console.warn('Could not remove an unused chat image.', cleanupError.message));
    if (clientMessageId && error?.code === 'P2002') {
      const existing = await prisma.chatMessage.findUnique({ where: { clientMessageId }, select: messageDetails });
      if (existing?.threadId === conversation.id && existing.senderId === req.user.id) return res.json({ message: existing });
    }
    throw error;
  }
});

export default router;
