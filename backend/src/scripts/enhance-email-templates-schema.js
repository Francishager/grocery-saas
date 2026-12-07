import prisma from '../db.js'

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'")

    // Add new columns to email_templates table for modern email builder
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_templates"
      ADD COLUMN IF NOT EXISTS "headerHtml" TEXT,
      ADD COLUMN IF NOT EXISTS "bodyHtml" TEXT,
      ADD COLUMN IF NOT EXISTS "footerHtml" TEXT,
      ADD COLUMN IF NOT EXISTS "layoutConfig" JSONB NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS "styles" JSONB NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS "embeddedImages" JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS "previewUrl" TEXT,
      ADD COLUMN IF NOT EXISTS "isCustom" BOOLEAN NOT NULL DEFAULT true
    `)

    // Create table for email campaign images
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "email_campaign_images" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "campaignId" TEXT,
        "templateId" TEXT,
        "filename" TEXT NOT NULL,
        "originalName" TEXT NOT NULL,
        "mimeType" TEXT NOT NULL,
        "size" INTEGER NOT NULL,
        "url" TEXT NOT NULL,
        "altText" TEXT,
        "position" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "email_campaign_images_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "email_campaign_images_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "email_campaign_images_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "email_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE,
        CONSTRAINT "email_campaign_images_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "email_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
      )
    `)

    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaign_images_tenantId_idx" ON "email_campaign_images"("tenantId")')
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaign_images_campaignId_idx" ON "email_campaign_images"("campaignId") WHERE "campaignId" IS NOT NULL')
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaign_images_templateId_idx" ON "email_campaign_images"("templateId") WHERE "templateId" IS NOT NULL')

    // Add columns to email_campaigns for rich builder support
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_campaigns"
      ADD COLUMN IF NOT EXISTS "headerHtml" TEXT,
      ADD COLUMN IF NOT EXISTS "footerHtml" TEXT,
      ADD COLUMN IF NOT EXISTS "layoutConfig" JSONB NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS "styles" JSONB NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS "embeddedImages" JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS "templateId" TEXT,
      ADD COLUMN IF NOT EXISTS "branding" JSONB NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS "recipientIds" TEXT[]
    `)

    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "email_campaigns_templateId_idx" ON "email_campaigns"("templateId") WHERE "templateId" IS NOT NULL')

    console.log('Email templates schema enhanced for modern email builder.')
  }, { timeout: 30000 })
} catch (error) {
  console.error('Unable to enhance email templates schema.', error.code || '')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
