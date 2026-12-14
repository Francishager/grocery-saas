import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

test('payout is durably recorded before the provider call and retries reuse a unique request key', () => {
  const routes = read('../src/routes/admin.js');
  const schema = read('../prisma/schema.prisma');
  const migration = read('../src/scripts/ensure-billing-withdrawals-schema.js');
  const createRoute = routes.slice(routes.indexOf('router.post("/billing/withdrawals"'), routes.indexOf('router.post("/billing/withdrawals/:id/check-status"'));

  assert.match(createRoute, /findUnique\(\{ where: \{ idempotencyKey \} \}\)/);
  assert.match(createRoute, /idempotencyKey,/);
  assert.match(createRoute, /await prisma\.billingWithdrawal\.create/);
  assert.ok(createRoute.indexOf('await prisma.billingWithdrawal.create') < createRoute.indexOf('await sendMobileMoneyPayment'));
  assert.doesNotMatch(createRoute, /prisma\.\$transaction[\s\S]*sendMobileMoneyPayment/);
  assert.match(createRoute, /status: definitiveFailure \? 'failed' : 'processing'/);
  assert.match(createRoute, /const payoutLimits = \{ UGX: \[500, 5000000\], KES: \[10, 70000\], TZS: \[500, 5000000\] \}/);
  assert.match(schema, /idempotencyKey\s+String\?\s+@unique/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "idempotencyKey"/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "billing_withdrawals_idempotencyKey_key"/);
});

test('uncertain payouts can be reconciled against Relworx history without issuing a second send request', () => {
  const routes = read('../src/routes/admin.js');
  const statusRoute = routes.slice(routes.indexOf('router.post("/billing/withdrawals/:id/check-status"'), routes.indexOf("router.post(\"/billing/pesapal/register-ipn\""));
  assert.match(statusRoute, /findRelworxPayoutByReference\(withdrawal\.reference\)/);
  assert.match(statusRoute, /transaction_type|amountMatches/);
  assert.match(statusRoute, /Relworx transaction history/);
  assert.doesNotMatch(statusRoute, /sendMobileMoneyPayment/);
});
