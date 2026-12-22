import prisma from '../db.js';

// JibuSales SMS Orchestrator schema — platform provider registry, routing
// rules, tenant templates/campaigns, the outbound message queue and log,
// and the per-tenant SMS credit ledger. All additive and idempotent.

try {
  // Platform-level SMS providers (SaaS admin connects real gateways here).
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    adapter TEXT NOT NULL,
    "senderId" TEXT,
    credentials JSONB,
    config JSONB,
    priority INTEGER NOT NULL DEFAULT 100,
    status TEXT NOT NULL DEFAULT 'active',
    "isDefault" BOOLEAN NOT NULL DEFAULT FALSE,
    "webhookSecret" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_providers_status_idx ON sms_providers (status, priority)`);

  // Routing rules: first matching active route wins (lowest priority number).
  // NULL match fields act as wildcards; tenantId NULL = platform-wide rule,
  // a tenant id scopes the rule to one business.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_routes (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    "matchSource" TEXT,
    "matchCountry" TEXT,
    "matchPrefix" TEXT,
    "providerId" TEXT NOT NULL REFERENCES sms_providers(id) ON DELETE CASCADE,
    "senderId" TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_routes_lookup_idx ON sms_routes ("tenantId", active, priority)`);

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_templates (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS sms_templates_tenant_name_key ON sms_templates ("tenantId", name)`);

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_campaigns (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    "templateId" TEXT,
    body TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    "scheduledAt" TIMESTAMP(3),
    audience JSONB,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "deliveredCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_campaigns_tenant_idx ON sms_campaigns ("tenantId", "createdAt")`);

  // The outbound queue + delivery log. status lifecycle:
  // queued -> sending -> sent -> delivered | undelivered | failed
  // queued|scheduled -> cancelled ; failed -> queued (retry).
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_messages (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "customerId" TEXT,
    direction TEXT NOT NULL DEFAULT 'outbound',
    "toPhone" TEXT NOT NULL,
    "senderId" TEXT,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    "scheduledAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    segments INTEGER,
    encoding TEXT,
    "providerId" TEXT REFERENCES sms_providers(id) ON DELETE SET NULL,
    "providerMessageId" TEXT,
    "adapterKey" TEXT,
    source TEXT,
    "templateId" TEXT,
    "campaignId" TEXT REFERENCES sms_campaigns(id) ON DELETE SET NULL,
    amount NUMERIC(24,6),
    currency TEXT,
    "creditsCharged" NUMERIC(24,6),
    attempts INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_messages_tenant_idx ON sms_messages ("tenantId", "createdAt")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_messages_dispatch_idx ON sms_messages (status, "scheduledAt")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_messages_provider_ref_idx ON sms_messages ("providerId", "providerMessageId")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_messages_campaign_idx ON sms_messages ("campaignId")`);

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_credit_accounts (
    "tenantId" TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    balance NUMERIC(24,6) NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS sms_credit_ledger (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    amount NUMERIC(24,6) NOT NULL,
    "balanceAfter" NUMERIC(24,6) NOT NULL,
    "messageId" TEXT,
    "campaignId" TEXT,
    note TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS sms_credit_ledger_tenant_idx ON sms_credit_ledger ("tenantId", "createdAt")`);

  await prisma.feature.upsert({
    where: { name: 'communication.sms' },
    create: { name: 'communication.sms', displayName: 'SMS Notifications', module: 'communication', category: 'integration', isActive: true },
    update: { isActive: true },
  });
  console.log('SMS Orchestrator additive schema ready.');
} catch (error) {
  console.error('SMS Orchestrator schema preparation failed:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
