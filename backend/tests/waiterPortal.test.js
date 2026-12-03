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
  const page = await read('../../frontend/src/pages/auth/WaiterPortalPage.tsx');
  assert.ok(!page.includes('businessSlug'));
  assert.ok(page.includes('JSON.stringify({ code: code.trim(), pin })'));
  assert.ok(!page.includes('Business URL / slug'));
});

test('waiter data endpoints are restricted to the waiter and cannot finalize payments or edit menu prices', async () => {
  const source = await read('../routes/restaurant.js');
  const orders = source.match(/router\.get\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const create = source.match(/router\.post\('\/waiter-session\/orders'[\s\S]*?\n\}\)/)?.[0] || '';
  const served = source.match(/router\.post\('\/waiter-session\/orders\/:id\/served'[\s\S]*?\n\}\)/)?.[0] || '';
  assert.ok(orders.includes('waiterSessionRequired'));
  assert.ok(orders.includes('waiterId: waiter.id'));
  assert.ok(create.includes('waiterId: waiter.id, userId: null'));
  assert.ok(create.includes('price: Number(entry.price)'));
  assert.ok(served.includes("order.status !== 'ready'"));
  assert.ok(!source.includes("router.post('/waiter-session/orders/:id/complete'"));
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
