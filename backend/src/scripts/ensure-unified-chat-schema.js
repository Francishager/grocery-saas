import prisma from '../db.js';

// Creates the unified chat tables and backfills existing business (internal)
// and JibuSales Network conversations/messages into them, preserving ids so
// reply references and client-generated message ids stay valid. Idempotent.
try {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS chat_threads (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'tenant',
    "scopeKey" TEXT NOT NULL,
    "tenantId" TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    "participantOneId" TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    "participantTwoId" TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    "requestedById" TEXT,
    status TEXT NOT NULL DEFAULT 'accepted',
    "participantOneTypingAt" TIMESTAMP(3),
    "participantTwoTypingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "chat_threads_scopeKey_participantOneId_participantTwoId_key" ON chat_threads ("scopeKey", "participantOneId", "participantTwoId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_threads_scopeKey_updatedAt_idx" ON chat_threads ("scopeKey", "updatedAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_threads_scopeKey_participantOneId_updatedAt_idx" ON chat_threads ("scopeKey", "participantOneId", "updatedAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_threads_scopeKey_participantTwoId_updatedAt_idx" ON chat_threads ("scopeKey", "participantTwoId", "updatedAt")');

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    "threadId" TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    "senderId" TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    "recipientId" TEXT REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    "imageUrl" TEXT,
    "imagePublicId" TEXT,
    "replyToMessageId" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "clientMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "chat_messages_clientMessageId_key" ON chat_messages ("clientMessageId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_messages_threadId_createdAt_idx" ON chat_messages ("threadId", "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_messages_senderId_createdAt_idx" ON chat_messages ("senderId", "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_messages_recipientId_readAt_idx" ON chat_messages ("recipientId", "readAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_messages_replyToMessageId_idx" ON chat_messages ("replyToMessageId")');
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_messages_replyToMessageId_fkey') THEN
      ALTER TABLE chat_messages ADD CONSTRAINT "chat_messages_replyToMessageId_fkey"
        FOREIGN KEY ("replyToMessageId") REFERENCES chat_messages(id) ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
  END $$`);

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS chat_message_reactions (
    id TEXT PRIMARY KEY,
    "messageId" TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    "userId" TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "chat_message_reactions_messageId_userId_key" ON chat_message_reactions ("messageId", "userId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "chat_message_reactions_messageId_idx" ON chat_message_reactions ("messageId")');

  await prisma.$executeRawUnsafe('ALTER TABLE jibu_network_updates ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT \'network\'');
  await prisma.$executeRawUnsafe('ALTER TABLE jibu_network_updates ADD COLUMN IF NOT EXISTS "tenantId" TEXT');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "jibu_network_updates_tenantId_audience_idx" ON jibu_network_updates ("tenantId", audience, "expiresAt")');

  // Backfill internal business conversations.
  await prisma.$executeRawUnsafe(`INSERT INTO chat_threads (id, kind, "scopeKey", "tenantId", "participantOneId", "participantTwoId", "requestedById", status, "participantOneTypingAt", "participantTwoTypingAt", "createdAt", "updatedAt")
    SELECT id, 'tenant', "tenantId", "tenantId", "participantOneId", "participantTwoId", NULL, 'accepted', "participantOneTypingAt", "participantTwoTypingAt", "createdAt", "updatedAt"
    FROM business_conversations
    ON CONFLICT DO NOTHING`);
  await prisma.$executeRawUnsafe(`INSERT INTO chat_messages (id, "threadId", "senderId", "recipientId", body, "imageUrl", "imagePublicId", "replyToMessageId", "deliveredAt", "readAt", "clientMessageId", "createdAt")
    SELECT id, "conversationId", "senderId", "recipientId", body, "imageUrl", "imagePublicId", "replyToMessageId", "deliveredAt", "readAt", NULL, "createdAt"
    FROM business_messages
    ON CONFLICT DO NOTHING`);
  await prisma.$executeRawUnsafe(`INSERT INTO chat_message_reactions (id, "messageId", "userId", emoji, "createdAt")
    SELECT id, "messageId", "userId", emoji, "createdAt"
    FROM business_message_reactions
    ON CONFLICT DO NOTHING`);

  // Backfill JibuSales Network conversations.
  await prisma.$executeRawUnsafe(`INSERT INTO chat_threads (id, kind, "scopeKey", "tenantId", "participantOneId", "participantTwoId", "requestedById", status, "createdAt", "updatedAt")
    SELECT id, 'network', 'network', NULL, "participantOneId", "participantTwoId", "requestedById", status, "createdAt", "updatedAt"
    FROM jibu_network_conversations
    ON CONFLICT DO NOTHING`);
  await prisma.$executeRawUnsafe(`INSERT INTO chat_messages (id, "threadId", "senderId", "recipientId", body, "imageUrl", "imagePublicId", "replyToMessageId", "deliveredAt", "readAt", "clientMessageId", "createdAt")
    SELECT id, "conversationId", "senderId", NULL, body, "imageUrl", "imagePublicId", "replyToMessageId", "deliveredAt", "readAt", NULL, "createdAt"
    FROM jibu_network_messages
    ON CONFLICT DO NOTHING`);
  await prisma.$executeRawUnsafe(`INSERT INTO chat_message_reactions (id, "messageId", "userId", emoji, "createdAt")
    SELECT id, "messageId", "userId", emoji, "createdAt"
    FROM jibu_network_message_reactions r
    WHERE EXISTS (SELECT 1 FROM chat_messages m WHERE m.id = r."messageId")
    ON CONFLICT DO NOTHING`);

  console.log('Unified chat tables are ready and legacy conversations were backfilled.');
} catch (error) {
  console.error('Unable to prepare unified chat schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
