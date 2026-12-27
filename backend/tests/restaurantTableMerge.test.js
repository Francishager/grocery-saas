import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('table merge and unmerge are edit-permission protected and tenant/branch scoped', async () => {
  const source = await read('../routes/restaurant.js');
  const merge = source.match(/router\.post\('\/tables\/merge'[\s\S]*?\n\}\)/)?.[0] || '';
  const unmerge = source.match(/router\.post\('\/tables\/:id\/unmerge'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(merge.includes("requireRestaurantOrBarPermission(['canEditRestaurant'], ['canMergeBarTables'])"));
  assert.ok(merge.includes('resolveBranchScope(prisma, req)'));
  assert.ok(merge.includes('scopedWhere(scope, { id: { in: tableIds } })'));
  assert.ok(merge.includes('tableIds.length > 10'));
  assert.ok(merge.includes("status: { in: ACTIVE_TABLE_ORDER_STATUSES }"));
  assert.ok(unmerge.includes("requireRestaurantOrBarPermission(['canEditRestaurant'], ['canMergeBarTables'])"));
  assert.ok(unmerge.includes('scopedWhere(scope, { id: req.params.id })'));
  assert.ok(unmerge.includes('Complete or move the group’s active orders before separating this table.'));
});

test('merged table capacity is included in floor and server seating checks', async () => {
  const source = await read('../routes/restaurant.js');
  const checkCapacity = source.match(/async function lockAndCheckTable[\s\S]*?\n\}/)?.[0] || '';
  const tableRead = source.match(/router\.get\('\/tables'[\s\S]*?\n\}\)/)?.[0] || '';
  const waiterMenu = source.match(/router\.get\('\/waiter-session\/menu'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(checkCapacity.includes('mergedWith: table.id'));
  assert.ok(checkCapacity.includes('const groupCapacity = table.capacity + mergedTables.reduce'));
  assert.ok(checkCapacity.includes('if (alreadySeated + guestCount > groupCapacity)'));
  assert.ok(tableRead.includes('combinedCapacity'));
  assert.ok(waiterMenu.includes('!table.mergedWith'));
  assert.ok(waiterMenu.includes('const capacity = table.capacity + mergedTables.reduce'));
});

test('joined table links cannot be changed through generic edit or deletion', async () => {
  const source = await read('../routes/restaurant.js');
  const update = source.match(/router\.put\('\/tables\/:id'[\s\S]*?\n\}\)/)?.[0] || '';
  const remove = source.match(/router\.delete\('\/tables\/:id'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(!update.includes('mergedWith } = req.body'));
  assert.ok(remove.includes('table.mergedWith || children || activeOrders'));
});

test('cleaning tables have a branch-scoped release action that refuses active orders', async () => {
  const source = await read('../routes/restaurant.js');
  const release = source.match(/router\.put\('\/tables\/:id\/status'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(release.includes("requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarTables'])"));
  assert.ok(release.includes('resolveBranchScope(prisma, req)'));
  assert.ok(release.includes("current.status !== 'cleaning'"));
  assert.ok(release.includes('status: { in: ACTIVE_TABLE_ORDER_STATUSES }'));
  assert.ok(release.includes("data: { status: 'available' }"));
});

test('expected table conflicts are not logged as server errors', async () => {
  const branchAccess = await read('../src/utils/branchAccess.js');
  assert.ok(branchAccess.includes('if (!error?.statusCode || error.statusCode >= 500)'));
});
