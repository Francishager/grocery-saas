import prisma from '../db.js'

try {
  for (const permission of [
    'canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu',
    'canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders',
  ]) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${permission}" BOOLEAN NOT NULL DEFAULT FALSE`)
  }

  await prisma.feature.upsert({
    where: { name: 'bar' },
    create: {
      name: 'bar', displayName: 'Bar',
      description: 'Independent bar orders, menu, and bar service queue.',
      module: 'bar', category: 'module', isActive: true,
    },
    update: {
      displayName: 'Bar',
      description: 'Independent bar orders, menu, and bar service queue.',
      module: 'bar', category: 'module', isActive: true,
    },
  })
  await prisma.feature.upsert({
    where: { name: 'bar.happy_hour' },
    create: {
      name: 'bar.happy_hour', displayName: 'Bar Promotions & Happy Hour',
      description: 'Schedule time-based promotions for bar menu items.',
      module: 'bar', category: 'advanced', isActive: true,
    },
    update: {
      displayName: 'Bar Promotions & Happy Hour',
      description: 'Schedule time-based promotions for bar menu items.',
      module: 'bar', category: 'advanced', isActive: true,
    },
  })
  await prisma.feature.upsert({
    where: { name: 'restaurant.bar' },
    create: {
      name: 'restaurant.bar', displayName: 'Legacy Bar Display',
      description: 'Compatibility entitlement for existing restaurant plans with bar service.',
      module: 'bar', category: 'advanced', isActive: true,
    },
    update: {
      displayName: 'Legacy Bar Display',
      description: 'Compatibility entitlement for existing restaurant plans with bar service.',
      module: 'bar', category: 'advanced', isActive: true,
    },
  })
  console.log('Standalone Bar features are ready. Existing Restaurant and legacy Bar entitlements are unchanged.')
} catch (error) {
  console.error('Unable to prepare standalone Bar feature:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
