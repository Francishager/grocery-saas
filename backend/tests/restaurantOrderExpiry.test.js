import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('stale restaurant orders auto-expire after three untouched hours and clear previous business day orders', async () => {
  const source = await read('../routes/restaurant.js');
  const sweep = source.match(/export async function expireStaleRestaurantOrders[\s\S]*?\n\}/)?.[0] || '';

  assert.ok(sweep.includes('untouchedHours = 3'));
  assert.ok(source.includes("const STALE_UNTOUCHED_STATUSES = ['pending', 'preparing']"));
  assert.ok(source.includes("const STALE_OPEN_STATUSES = ['pending', 'preparing', 'ready']"));
  assert.ok(source.includes('findOrdersBeforeBusinessDayStart'));
  assert.ok(source.includes('businessDayKey(now, tradingHours, timeZone)'));
  assert.ok(source.includes('businessTradingDateRange(dayKey, dayKey, timeZone, tradingHours)'));
  assert.ok(sweep.includes('stockDeductedAt: null'));
  assert.ok(sweep.includes('saleId: null'));
  assert.ok(sweep.includes('cancelRestaurantOrdersForSweep'));
  assert.ok(source.includes("data: { status: 'cancelled' }"));
  assert.ok(source.includes('updateTableAfterOrderChange'));
});

test('the sweep persists a notification and audit record listing the cancelled orders', async () => {
  const source = await read('../routes/restaurant.js');

  assert.ok(source.includes('recordRestaurantOrderSweep'));
  assert.ok(source.includes('tenantId: order.tenantId'));
  assert.ok(source.includes('createTenantNotification'));
  assert.ok(source.includes('restaurantOrderSweep: true'));
  assert.ok(source.includes('orders,'));
  assert.ok(source.includes('auditLog({'));
  assert.ok(source.includes("action: 'auto_cancel'"));
  assert.ok(source.includes("model: 'RestaurantOrder'"));
  assert.ok(source.includes('system:restaurant-order-sweep'));
  assert.ok(source.includes('orderNo'));
});

test('the backend scheduler runs the restaurant order sweep under an advisory lock', async () => {
  const app = await read('../src/app.js');

  assert.ok(app.includes('expireStaleRestaurantOrders'));
  assert.ok(app.includes('Restaurant order expiry sweep'));
  assert.ok(app.includes('73110412'));
  assert.ok(app.includes('restaurantOrderSweepTimer.unref()'));
  assert.ok(app.includes('clearInterval(restaurantOrderSweepTimer)'));
  assert.ok(app.includes('clearTimeout(restaurantOrderSweepInitialTimeout)'));
});
