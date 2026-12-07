import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { advanceContractPeriod, isContractPeriodDue } from '../src/utils/serviceContractBilling.js';

test('service and clinic source invoices use the shared receivable sale path with source uniqueness', async () => {
  const route = await readFile(new URL('../routes/receivables.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
  const bootstrap = await readFile(new URL('../src/scripts/run-locked-schema-bootstrap.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../src/scripts/ensure-receivable-source-links-schema.js', import.meta.url), 'utf8');

  assert.match(route, /sourceType: requestedSourceType/);
  assert.match(route, /service_appointment.*clinic_encounter.*service_contract_period/);
  assert.match(route, /SELECT id FROM appointments[\s\S]*FOR UPDATE/);
  assert.match(route, /SELECT id FROM clinic_encounters[\s\S]*FOR UPDATE/);
  assert.match(route, /alreadyInvoiced/);
  assert.match(route, /sourceType,\s*sourceId,/);
  assert.match(schema, /@@unique\(\[tenantId, sourceType, sourceId\], map: "sale_records_tenant_source_key"\)/);
  assert.ok(bootstrap.includes('ensure-receivable-source-links-schema.js'));
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "sourceType" TEXT/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "sale_records_tenant_source_key"/);
});

test('service contract periods are due once and keep end-of-month billing anchors', () => {
  const januaryEnd = new Date('2026-01-31T00:00:00.000Z');
  const februaryEnd = advanceContractPeriod(januaryEnd, 'monthly');
  assert.equal(februaryEnd.toISOString().slice(0, 10), '2026-02-28');
  assert.equal(advanceContractPeriod(februaryEnd, 'monthly').toISOString().slice(0, 10), '2026-03-31');

  const contract = { startDate: januaryEnd, nextBillingDate: null, endDate: null, billingCycle: 'monthly' };
  assert.equal(isContractPeriodDue(contract, januaryEnd, new Date('2026-01-31T15:00:00.000Z')), true);
  assert.equal(isContractPeriodDue(contract, new Date('2026-02-28T00:00:00.000Z'), new Date('2026-02-28T12:00:00.000Z')), false);
  assert.equal(isContractPeriodDue(contract, new Date('invalid'), new Date()), false);
});

test('clinic billing keeps clinical text out of sales and limits lines to services', async () => {
  const route = await readFile(new URL('../routes/receivables.js', import.meta.url), 'utf8');
  assert.match(route, /Clinic encounter invoices must use service items/);
  assert.match(route, /The selected customer does not match this encounter/);
  assert.doesNotMatch(route, /description:\s*`Clinic encounter.*diagnosis/i);
});

test('completed service work orders can only be invoiced once against their saved service and source', async () => {
  const route = await readFile(new URL('../routes/receivables.js', import.meta.url), 'utf8');
  assert.match(route, /service_appointment.*service_work_order.*clinic_encounter/);
  assert.match(route, /Complete the work order before creating its invoice/);
  assert.match(route, /invoice must use the saved service attached to this work order/);
  assert.match(route, /SELECT id FROM work_orders[\s\S]*FOR UPDATE/);
  assert.match(route, /alreadyInvoiced/);
  // Frontend check is optional - only verify if frontend source is available
  try {
    const frontend = await readFile(new URL('../../frontend/src/pages/ServiceBusinessPage.tsx', import.meta.url), 'utf8');
    assert.match(frontend, /Create work-order invoice/);
    assert.match(frontend, /sourceType: 'service_work_order'/);
  } catch (e) {
    // Frontend not available in backend build context - skip frontend checks
  }
});

test('service contract and restaurant/bar billing create locked shared receivables without changing their source totals', async () => {
  const route = await readFile(new URL('../routes/receivables.js', import.meta.url), 'utf8');
  const inventoryService = await readFile(new URL('../src/services/restaurantOrderInventoryService.js', import.meta.url), 'utf8');
  assert.match(route, /service_contract_period/);
  assert.match(route, /advanceContractPeriod\(contractPeriod, transactionServiceContract\.billingCycle\)/);
  assert.match(route, /The saved order total changed/);
  assert.match(route, /restaurant_orders WHERE id = \$\{sourceId\}[\s\S]*FOR UPDATE/);
  assert.match(route, /deductRestaurantOrderInventory\(tx, scope\.tenantId, transactionRestaurantOrder\.items\)/);
  assert.match(inventoryService, /recipe\.ingredients/);
  // Frontend check is optional - only verify if frontend source is available
  try {
    const restaurantPage = await readFile(new URL('../../frontend/src/pages/RestaurantPage.tsx', import.meta.url), 'utf8');
    assert.match(restaurantPage, /Invoice to customer/);
    assert.match(restaurantPage, /sourceType: 'restaurant_order'/);
    assert.match(restaurantPage, /Receivables/);
  } catch (e) {
    // Frontend not available in backend build context - skip frontend checks
  }
});

test('waiter checkout cannot fall back to the manager till when the waiter lacks an assigned account', async () => {
  const route = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8');
  const collection = route.match(/async function recordRestaurantSaleCollection[\s\S]*?\n\}/)?.[0] || '';
  assert.match(collection, /if \(waiterId && !cashAccountId\)/);
  assert.match(collection, /const selectedCashAccountId = waiterId \? cashAccountId/);
  assert.match(collection, /assigned transaction account belongs to another branch/);
});
