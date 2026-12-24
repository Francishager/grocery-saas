import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('restaurant order completion posts assigned collections through shared cash and receivables accounting', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const completion = source.match(/router\.post\('\/orders\/:id\/complete'[\s\S]*?\n\}\)/)?.[0] || '';
  const collection = source.match(/async function recordRestaurantSaleCollection[\s\S]*?\n\}/)?.[0] || '';

  assert.ok(completion.includes('loadUserPermissions'));
  assert.ok(completion.includes('recordRestaurantSaleCollection(tx, req'));
  assert.ok(collection.includes('tx.cashAccount.update'));
  assert.ok(collection.includes('tx.cashTransaction.create'));
  assert.ok(collection.includes('ensureTransactionAccounts'));
  assert.ok(collection.includes('cashSaleRecognitionLines'));
  assert.ok(collection.includes('postReceivablesJournal'));
  assert.ok(collection.includes('canUseTransactionAccountForPayment'));
});

test('waiter-only portal still cannot finalize an order or collect a payment', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  assert.ok(!source.includes("router.post('/waiter-session/orders/:id/complete'"));
});

test('served orders recognize the sale and consume stock once, with payment settling the recorded sale instead of reposting revenue', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const served = source.match(/async function recognizeServedOrder[\s\S]*?\n\}/)?.[0] || '';
  const status = source.match(/router\.put\('\/orders\/:id\/status'[\s\S]*?\n\}\)/)?.[0] || '';
  const completion = source.match(/router\.post\('\/orders\/:id\/complete'[\s\S]*?\n\}\)/)?.[0] || '';
  const collection = source.match(/async function recordRestaurantSaleCollection[\s\S]*?\n\}/)?.[0] || '';

  assert.match(status, /status === 'served' && isBarOrder/);
  assert.match(status, /FOR UPDATE/);
  // Every station now recognizes the unpaid sale at serve time, not only Bar.
  assert.match(status, /recognizeServedOrder\(tx, req\.user, current\)/);
  assert.match(status, /recognizeServedOrder\(tx, req\.user, refreshed\)/);
  assert.match(served, /if \(order\.saleId\) return/);
  assert.match(served, /paymentMethod: 'waiter_due'/);
  assert.match(served, /deductRestaurantOrderInventory/);
  assert.match(served, /RESTAURANT_SERVED_SALE_SOURCE_TYPE/);
  assert.match(served, /BAR_SERVED_SALE_SOURCE_TYPE/);
  assert.match(source, /barWaiterOrderReceivableAccountId/);
  assert.match(completion, /settleWaiterDue: waiterDueJournalPosted/);
  assert.match(completion, /if \(settlingServedSale\)[\s\S]*?else if \(!order\.stockDeductedAt\) \{\s*await deductRestaurantOrderInventory/);
  assert.match(collection, /sourceType: 'BAR_WAITER_DUE_SETTLEMENT'/);
  assert.match(status, /already been served and its stock or sale recorded/);
});

test('waiter Serve checks and records stock inside the locked transaction', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const serve = source.match(/router\.post\('\/waiter-session\/orders\/:id\/served'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.match(serve, /FOR UPDATE/);
  assert.match(serve, /!order\.stockDeductedAt && !order\.saleId/);
  assert.match(serve, /await deductRestaurantOrderInventory/);
  assert.match(serve, /stockDeductedAt: new Date\(\)/);
  assert.match(serve, /isolationLevel: 'Serializable'/);
});

test('splitting an unsettled served sale voids it first and cannot deduct inventory again', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const split = source.match(/router\.post\('\/orders\/:id\/split'[\s\S]*?\n\}\)/)?.[0] || '';
  const guard = split.indexOf('if (order.saleId)');
  const settledGuard = split.indexOf('if (!unsettled) throw');
  assert.ok(guard >= 0);
  assert.ok(settledGuard > guard);
  assert.ok(settledGuard < split.indexOf('tx.sale.create'));
  assert.ok(settledGuard < split.indexOf('deductRestaurantOrderInventory'));
  assert.ok(split.includes("status: 'cancelled'"));
  assert.ok(split.includes('reverseReceivablesJournal'));
});

test('waiter checkout uses its assigned server account while Bar cashiers use their assigned staff account', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const completion = source.match(/router\.post\('\/orders\/:id\/complete'[\s\S]*?\n\}\)/)?.[0] || '';
  const split = source.match(/router\.post\('\/orders\/:id\/split'[\s\S]*?\n\}\)/)?.[0] || '';
  const collection = source.match(/async function recordRestaurantSaleCollection[\s\S]*?\n\}/)?.[0] || '';

  assert.ok(collection.includes('COLLECTION_ACCOUNT_REQUIRED'));
  assert.ok(completion.includes('order.waiter ? order.waiter.cashAccountId'));
  assert.ok(split.includes('order.waiter ? order.waiter.cashAccountId'));
  assert.ok(completion.includes("const assignedBarCollector = barOnlyOrder && (granted.includes('*') || granted.includes('canCollectBarPayments'))"));
  assert.ok(completion.includes('cashAccountId: assignedBarCollector ? (req.userCashAccountId || req.user?.cashAccountId)'));
  assert.ok(completion.includes('waiterId: assignedBarCollector ? null : (order.waiter?.id || null)'));
  assert.ok(completion.includes('allowAssignedPaymentCollection: assignedBarCollector'));
  assert.ok(split.includes('waiterId: order.waiter?.id'));
  assert.ok(split.includes('recordRestaurantSaleCollection(tx, req'));
});

test('waiter collection accounts can only be assigned from active permitted branch accounts', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const validator = source.match(/async function validateWaiterCashAccount[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(validator.includes('tenantId: scope.tenantId'));
  assert.ok(validator.includes('isActive: true'));
  assert.ok(validator.includes('scope.branchId'));
  assert.ok(validator.includes('canUseTransactionAccountForPayment'));
});

test('scheduled Happy Hour is recalculated by the server and retained as order-line discount data', async () => {
  const source = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const orderCreate = source.match(/router\.post\('\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const waiterPricing = source.match(/async function buildWaiterOrderQuote[\s\S]*?\n\}/)?.[0] || '';
  const waiterOrderCreate = source.match(/router\.post\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const completion = source.match(/router\.post\('\/orders\/:id\/complete'[\s\S]*?\n\}\)/)?.[0] || '';

  assert.ok(orderCreate.includes('loadActiveHappyHourRules'));
  assert.ok(orderCreate.includes('applyHappyHourToItems'));
  assert.ok(waiterOrderCreate.includes('buildWaiterOrderQuote'));
  assert.ok(waiterPricing.includes('loadActiveHappyHourRules'));
  assert.ok(waiterPricing.includes('applyHappyHourToItems'));
  assert.ok(completion.includes('promotionDiscount'));
});
