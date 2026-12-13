import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS "subscriptionBillingTenantId" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS "subscriptionBillingSnapshot" JSONB`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS tenants_subscription_billing_tenant_idx ON tenants("subscriptionBillingTenantId")`)
  console.log('Shared subscription billing reference schema is ready.')
} catch (error) {
  console.error('Unable to prepare shared subscription billing schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
