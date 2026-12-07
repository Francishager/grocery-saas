import prisma from '../db.js'

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'")
    
    // Email campaigns table
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_campaigns" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "subject" TEXT NOT NULL,
        "body" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'draft',
        "scheduledFor" TIMESTAMP(3),
        "sentAt" TIMESTAMP(3),
        "createdById" TEXT NOT NULL,
        "segmentCriteria" JSONB NOT NULL DEFAULT '{}',
        "stats" JSONB NOT NULL DEFAULT '{"totalRecipients": 0, "sent": 0, "delivered": 0, "opened": 0, "clicked": 0, "bounced": 0}',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "email_campaigns_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "email_campaigns_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "email_campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `)
    
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaigns_tenantId_status_idx" ON "email_campaigns"("tenantId", "status")')
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaigns_scheduledFor_idx" ON "email_campaigns"("scheduledFor") WHERE "scheduledFor" IS NOT NULL')
    
    // Email campaign recipients table
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_campaign_recipients" (
        "id" TEXT NOT NULL,
        "campaignId" TEXT NOT NULL,
        "customerId" TEXT NOT NULL,
        "email" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "sentAt" TIMESTAMP(3),
        "deliveredAt" TIMESTAMP(3),
        "openedAt" TIMESTAMP(3),
        "clickedAt" TIMESTAMP(3),
        "bouncedAt" TIMESTAMP(3),
        "bounceReason" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "email_campaign_recipients_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "email_campaign_recipients_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "email_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "email_campaign_recipients_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE
      )
    `)
    
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaign_recipients_campaignId_idx" ON "email_campaign_recipients"("campaignId")')
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaign_recipients_status_idx" ON "email_campaign_recipients"("status")')
    
    // Email quota table
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_quotas" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL UNIQUE,
        "emailsIncluded" INTEGER NOT NULL DEFAULT 0,
        "emailsSent" INTEGER NOT NULL DEFAULT 0,
        "emailsBilled" INTEGER NOT NULL DEFAULT 0,
        "isFree" BOOLEAN NOT NULL DEFAULT false,
        "quotaRenewalDate" DATE,
        "notes" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "email_quotas_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "email_quotas_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE
      )
    `)
    
    // Email billing records
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_billing_records" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "campaignId" TEXT,
        "emailsSent" INTEGER NOT NULL,
        "ratePerEmail" NUMERIC(10, 4) NOT NULL,
        "totalAmount" NUMERIC(10, 2) NOT NULL,
        "currency" TEXT NOT NULL DEFAULT 'UGX',
        "billingDate" DATE NOT NULL,
        "invoiceReference" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "email_billing_records_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "email_billing_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "email_billing_records_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "email_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE
      )
    `)
    
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_billing_records_tenantId_idx" ON "email_billing_records"("tenantId")')
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_billing_records_billingDate_idx" ON "email_billing_records"("billingDate")')
    
    // Email templates
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_templates" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT,
        "name" TEXT NOT NULL,
        "subject" TEXT NOT NULL,
        "body" TEXT NOT NULL,
        "isSystem" BOOLEAN NOT NULL DEFAULT false,
        "category" TEXT,
        "tags" TEXT[],
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "email_templates_pkey" PRIMARY KEY ("id")
      )
    `)
    
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_templates_tenantId_idx" ON "email_templates"("tenantId") WHERE "tenantId" IS NOT NULL')
    
    console.log('Email marketing schema ready.')
  }, { timeout: 30000 })
} catch (error) {
  console.error('Unable to prepare email marketing schema.', error.code || '')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
