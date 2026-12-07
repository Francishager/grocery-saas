import prisma from '../db.js'

const permissionColumns = [
  'canViewEmailMarketing',
  'canCreateEmailCampaign',
  'canEditEmailCampaign',
  'canDeleteEmailCampaign',
]

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'")
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(2026121012)')
    for (const column of permissionColumns) {
      await tx.$executeRawUnsafe(`ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "${column}" BOOLEAN NOT NULL DEFAULT false`)
    }
  }, { timeout: 30000 })

  // Dedicated plan/tenant feature switch for email marketing. Tenants that
  // already have the CRM feature keep access; this allows granting
  // email marketing independently of CRM.
  await prisma.feature.upsert({
    where: { name: 'customers.email_marketing' },
    create: {
      name: 'customers.email_marketing',
      displayName: 'Email Marketing',
      description: 'Create and send email marketing campaigns to customers',
      module: 'customers',
      category: 'advanced',
      isActive: true,
    },
    update: {
      displayName: 'Email Marketing',
      description: 'Create and send email marketing campaigns to customers',
      module: 'customers',
      category: 'advanced',
    },
  })

  console.log('Email marketing permissions and feature switch are ready.')
} catch (error) {
  console.error('Failed to ensure email marketing permissions schema:', error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
