import prisma from '../db.js'

try {
  for (const permission of [
    'canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu',
    'canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canCollectBarPayments',
    'canViewBarTables', 'canCreateBarTables', 'canEditBarTables', 'canDeleteBarTables', 'canMergeBarTables',
    'canViewBarServers', 'canCreateBarServers', 'canEditBarServers', 'canDeleteBarServers',
    'canDeactivateBarServer', 'canReactivateBarServer',
    'canViewBarReservations', 'canCreateBarReservations', 'canEditBarReservations', 'canCancelBarReservations', 'canDeleteBarReservations',
    'canViewBarPromotions', 'canCreateBarPromotions', 'canEditBarPromotions', 'canDeleteBarPromotions',
    'canViewBarRecipes', 'canCreateBarRecipes', 'canEditBarRecipes', 'canDeleteBarRecipes',
    'canViewBarCombos', 'canCreateBarCombos', 'canEditBarCombos', 'canDeleteBarCombos', 'canSplitBarBills',
    'canViewBarDeliveries', 'canCreateBarDeliveries', 'canEditBarDeliveries', 'canViewBarTips',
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
  const barFeatures = [
    ['bar.tables', 'Bar Floor & Tables', 'Manage bar areas, tables, capacity, and service status.'],
    ['bar.waiters', 'Bar Servers', 'Manage bar servers, PIN sign-in, and collection accounts.'],
    ['bar.reservations', 'Bar Reservations', 'Manage guest reservations and table assignments.'],
    ['bar.happy_hour', 'Bar Promotions & Happy Hour', 'Schedule time-based promotions for bar menu items.'],
    ['bar.recipes', 'Bar Recipes & Pour Cost', 'Manage drink recipes and ingredient usage.'],
    ['bar.combos', 'Bar Deals & Bundles', 'Create drink bundles and promotional combinations.'],
    ['bar.split_bills', 'Bar Split Bills', 'Split a bar check into separately paid customer bills.'],
    ['bar.delivery', 'Bar Delivery', 'Track bar orders sent for delivery.'],
    ['bar.tips', 'Bar Tips', 'Track and report tips recorded on bar orders.'],
    ['bar.reports', 'Bar Reports', 'Bar sales, order and waiter performance reports.'],
  ]
  for (const [name, displayName, description] of barFeatures) {
    await prisma.feature.upsert({
      where: { name },
      create: { name, displayName, description, module: 'bar', category: 'advanced', isActive: true },
      update: { displayName, description, module: 'bar', category: 'advanced', isActive: true },
    })
  }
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
  await prisma.feature.upsert({
    where: { name: 'restaurant.reports' },
    create: {
      name: 'restaurant.reports', displayName: 'Restaurant Reports',
      description: 'Restaurant and bar sales, order and staff performance reports.',
      module: 'restaurant', category: 'advanced', isActive: true,
    },
    update: {
      displayName: 'Restaurant Reports',
      description: 'Restaurant and bar sales, order and staff performance reports.',
      module: 'restaurant', category: 'advanced', isActive: true,
    },
  })
  console.log('Standalone Bar features are ready. Existing Restaurant and legacy Bar entitlements are unchanged.')
} catch (error) {
  console.error('Unable to prepare standalone Bar feature:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
