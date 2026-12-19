import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('waiter sign-in uses a dedicated, rate-limited credential flow and token type', async () => {
  const source = await read('../routes/restaurant.js');
  const login = source.match(/router\.post\('\/waiter-session\/login'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(login.includes('waiterLoginLimiter'));
  assert.ok(login.includes('bcrypt.compare'));
  assert.ok(login.includes('code: { equals: code, mode: \'insensitive\' }'));
  assert.ok(login.includes('verified.length !== 1'));
  assert.ok(!login.includes('businessSlug'));
  assert.ok(login.includes("typ: 'restaurant_waiter_only'"));
  assert.ok(!login.includes('authenticateToken'));
  assert.ok(source.includes("claims?.typ !== 'restaurant_waiter_only'"));
  assert.ok(source.includes('claims.pinUpdatedAt !== waiter.pinUpdatedAt.getTime()'));
});

test('new server sign-in codes are four characters, business-aware, and legacy codes remain valid', async () => {
  const source = await read('../routes/restaurant.js');
  assert.ok(source.includes("const code = `${businessInitial}S${suffix}`"));
  assert.ok(source.includes('sequence < 36 ** 2'));
  assert.ok(source.includes("code: { equals: code, mode: 'insensitive' }"));
  assert.ok(source.includes('regenerateCode ? await generateWaiterCode'));
  assert.ok(source.includes('/^[a-z0-9_-]{2,32}$/i.test(code)'));
});

test('waiter portal table actions require an explicit waiter grant and additive schema support', async () => {
  const source = await read('../routes/restaurant.js');
  const schema = await read('../prisma/schema.prisma');
  const migration = await read('../src/scripts/ensure-waiter-table-permission-schema.js');
  const bootstrap = await read('../src/scripts/run-locked-schema-bootstrap.js');
  const merge = source.match(/router\.post\('\/waiter-session\/tables\/merge'[\s\S]*?\n\}\)/)?.[0] || '';
  const unmerge = source.match(/router\.post\('\/waiter-session\/tables\/:id\/unmerge'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.match(schema, /canManageTables\s+Boolean\s+@default\(false\)/);
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS "canManageTables" BOOLEAN NOT NULL DEFAULT false'));
  assert.ok(bootstrap.includes("'ensure-waiter-table-permission-schema.js'"));
  assert.ok(merge.includes('waiterSessionRequired, waiterTableManagerRequired'));
  assert.ok(unmerge.includes('waiterSessionRequired, waiterTableManagerRequired'));
  assert.ok(merge.includes("hasFeatureAccess(features, mergeFeature)"));
  assert.ok(merge.includes('scopedWhere(scope'));
  assert.ok(merge.includes('ACTIVE_TABLE_ORDER_STATUSES'));
});

test('waiter data endpoints are restricted to the waiter and cannot finalize payments or edit menu prices', async () => {
  const source = await read('../routes/restaurant.js');
  const orders = source.match(/router\.get\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const create = source.match(/router\.post\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const served = source.match(/router\.post\('\/waiter-session\/orders\/:id\/served'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(orders.includes('waiterSessionRequired'));
  assert.ok(orders.includes('waiterId: waiter.id'));
  assert.ok(create.includes('waiterId: waiter.id, userId: null'));
  assert.ok(create.includes('buildWaiterOrderQuote'));
  assert.ok(source.includes('price: Number(entry.price)'));
  assert.ok(served.includes("order.status !== 'ready'"));
  assert.ok(served.includes("['pending', 'preparing'].includes(order.status)"));
  assert.ok(served.includes("order.items.every(item => item.station === 'bar')"));
  assert.ok(served.includes("hasFeatureAccess(features, 'bar') || hasFeatureAccess(features, 'restaurant.bar')"));
  assert.ok(!source.includes("router.post('/waiter-session/orders/:id/complete'"));
});

test('waiter receipt history is tenant/waiter scoped, date ordered, and keyset paginated', async () => {
  const source = await read('../routes/restaurant.js');
  const orders = source.match(/router\.get\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(orders.includes('waiterId: waiter.id'));
  assert.ok(orders.includes('orderScopeWhere({ tenantId: tenant.id, branchId: waiter.branchId }'));
  assert.ok(orders.includes('cursorOrder.createdAt'));
  assert.ok(orders.includes("orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]"));
  assert.ok(orders.includes('take: limit + 1'));
  assert.ok(orders.includes('hasMore'));
});

test('Bar promotions persist validated recurring and calendar-date schedules without removing legacy dates', async () => {
  const source = await read('../routes/restaurant.js');
  const schema = await read('../src/scripts/ensure-bar-promotion-flex-schema.js');
  assert.ok(source.includes('const slots = rule.scheduleSlots'));
  assert.ok(source.includes("slot.mode === 'date'"));
  assert.ok(source.includes('scheduleSlots }'));
  assert.ok(source.includes('scheduleSlots: req.body.scheduleSlots'));
  assert.ok(schema.includes('"scheduleSlots" JSONB'));
});

test('waiter order submission honors Bar promotions when Restaurant and Bar are both enabled', async () => {
  const source = await read('../routes/restaurant.js');
  const create = source.match(/router\.post\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const quote = source.match(/async function buildWaiterOrderQuote[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(create.includes('buildWaiterOrderQuote'));
  assert.ok(quote.includes("const hasBarItems = menuEntries.some(entry => entry.station === 'bar')"));
  assert.ok(quote.includes("hasBarItems && hasFeatureAccess(features, 'bar.happy_hour') ? 'bar.happy_hour' : 'restaurant.happy_hour'"));
  assert.ok(quote.includes('applyHappyHourToItems(baseOrderItems, happyHourRules'));
});

test('bar queue permission serves bar tickets directly but cannot update restaurant kitchen stages', async () => {
  const source = await read('../routes/restaurant.js');
  const orderStatus = source.match(/router\.put\('\/orders\/:id\/status'[\s\S]*?\n\}\)/)?.[0] || '';
  const itemStatus = source.match(/router\.put\('\/orders\/:id\/items\/:itemId\/status'[\s\S]*?\n\}\)/)?.[0] || '';
  const permissions = await read('../src/utils/permissions.js');
  assert.ok(orderStatus.includes("status !== 'served'"));
  assert.ok(orderStatus.includes("const barQueueOnly = !canManageBarOrder && granted.includes('canUpdateBarQueue')"));
  assert.ok(orderStatus.includes("if (barQueueOnly && !isBarOrder && status !== 'cancelled')"));
  assert.ok(itemStatus.includes("existing.station !== 'bar' || status !== 'served'"));
  assert.ok(permissions.includes("canUpdateBarQueue: { name: 'Serve bar orders'"));
});

test('bar cashiers can see active unpaid bar checks, but can only collect served checks', async () => {
  const source = await read('../routes/restaurant.js');
  const permissions = await read('../src/utils/permissions.js');
  const schema = await read('../prisma/schema.prisma');
  const bootstrap = await read('../src/scripts/ensure-bar-feature.js');
  const list = source.match(/router\.get\('\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const complete = source.match(/router\.post\('\/orders\/:id\/complete'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.match(schema, /canCollectBarPayments\s+Boolean\s+@default\(false\)/);
  assert.ok(bootstrap.includes("'canCollectBarPayments'"));
  assert.ok(permissions.includes("canCollectBarPayments: ['bar', 'restaurant.orders']"));
  assert.ok(permissions.includes('"canCollectBarPayments"'));
  assert.ok(permissions.includes("canCollectBarPayments: 'Collect payment for served, unpaid bar orders using the cashier’s assigned transaction account'"));
  assert.ok(list.includes("paymentStatus: 'unpaid'"));
  assert.ok(list.includes("status: { notIn: ['completed', 'cancelled'] }"));
  assert.ok(list.includes("every: { station: 'bar' }"));
  assert.ok(complete.includes("order.status !== 'served'"));
  assert.ok(complete.includes('canCollectBarPayments'));
  assert.ok(complete.includes("order.paymentStatus !== 'unpaid'"));
  assert.ok(complete.includes("const assignedBarCollector = barOnlyOrder && (granted.includes('*') || granted.includes('canCollectBarPayments'))"));
  assert.ok(complete.includes("cashAccountId: assignedBarCollector ? (req.userCashAccountId || req.user?.cashAccountId)"));
  assert.ok(complete.includes('allowAssignedPaymentCollection: assignedBarCollector'));
  assert.ok(complete.includes('waiterId: assignedBarCollector ? null : (order.waiter?.id || null)'));
  assert.ok(complete.includes('Discounts and tips require an authorized bar manager.'));
});

test('waiter-only order attribution remains additive and schema bootstrap is registered', async () => {
  const schema = await read('../prisma/schema.prisma');
  const bootstrap = await read('../src/scripts/run-locked-schema-bootstrap.js');
  const migration = await read('../src/scripts/ensure-waiter-order-attribution-schema.js');
  assert.match(schema, /userId\s+String\?/);
  assert.ok(bootstrap.includes("'ensure-waiter-order-attribution-schema.js'"));
  assert.ok(migration.includes('DROP NOT NULL'));
  assert.ok(migration.includes('WHERE "code" IS NULL'));
});

test('normal business API authentication rejects waiter-only session tokens', async () => {
  const auth = await read('../middleware/auth.js');
  assert.ok(auth.includes("decoded?.typ === 'restaurant_waiter_only'"));
  assert.ok(auth.includes("code: 'WAITER_PORTAL_ONLY'"));
});
