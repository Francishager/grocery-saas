import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS "subscriptionBillingTenantId" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS "subscriptionBillingSnapshot" JSONB`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS tenants_subscription_billing_tenant_idx ON tenants("subscriptionBillingTenantId")`)
  await prisma.$executeRawUnsafe(`
    UPDATE tenants AS tenant
    SET "planId" = NULLIF(tenant."subscriptionBillingSnapshot"->>'planId', '')
    WHERE tenant."subscriptionBillingTenantId" IS NOT NULL
      AND tenant."subscriptionBillingSnapshot" IS NOT NULL
      AND tenant."subscriptionBillingSnapshot" ? 'planId'
      AND tenant."planId" IS DISTINCT FROM NULLIF(tenant."subscriptionBillingSnapshot"->>'planId', '')
      AND (
        NULLIF(tenant."subscriptionBillingSnapshot"->>'planId', '') IS NULL
        OR EXISTS (
          SELECT 1 FROM plans AS plan
          WHERE plan.id = tenant."subscriptionBillingSnapshot"->>'planId'
        )
      )
  `)
  console.log('Shared payment billing schema and saved business plans are ready.')
} catch (error) {
  console.error('Unable to prepare shared subscription billing schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
