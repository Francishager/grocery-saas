import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const reportsPage = readFileSync(path.join(root, 'frontend/src/pages/ReportsPage.tsx'), 'utf8');
const restaurantPage = readFileSync(path.join(root, 'frontend/src/pages/RestaurantPage.tsx'), 'utf8');
const tenantLayout = readFileSync(path.join(root, 'frontend/src/components/layout/TenantLayout.tsx'), 'utf8');
const app = readFileSync(path.join(root, 'frontend/src/App.tsx'), 'utf8');
const restaurantRoutes = readFileSync(path.join(root, 'backend/routes/restaurant.js'), 'utf8');

test('Bar report entitlement opens the Reports page and exposes the Bar report category', () => {
  assert.match(app, /feature=\{\['reports', 'restaurant\.reports', 'bar\.reports'/);
  assert.match(tenantLayout, /feature: \['reports', 'restaurant\.reports', 'bar\.reports'\]/);
  assert.match(tenantLayout, /feature: \['restaurant\.reports', 'bar\.reports'\]/);
});

test('Bar-only report requests send module scope and backend filters summaries to Bar order lines', () => {
  assert.match(reportsPage, /params\.module = 'bar'[\s\S]*params\.barOnly = true/);
  assert.match(restaurantRoutes, /const barOnly = isBarModuleRequest\(req\) \|\| req\.query\.barOnly/);
  assert.match(restaurantRoutes, /const barOrderFilter = barOnly \? \{ items: \{ some: \{ station: 'bar' \} \} \} : \{\}/);
  assert.match(restaurantRoutes, /const barLineFilterSql = barOnly \? Prisma\.sql`AND i\.station = 'bar'`/);
  assert.match(restaurantRoutes, /items: \{ where: barOnly \? \{ station: 'bar' \} : \{\}/);
});

test('hospitality waiter lookups are tenant-scoped and Bar does not duplicate the general daily sales report', () => {
  assert.match(restaurantRoutes, /prisma\.user\.findMany\(\{ where: \{ tenantId: scope\.tenantId, id: \{ in: userIds \} \}/);
  assert.match(restaurantRoutes, /prisma\.waiter\.findMany\(\{ where: \{ tenantId: scope\.tenantId, id: \{ in: waiterIds \} \}/);
  assert.doesNotMatch(reportsPage, /hospitalitySalesByDay/);
  assert.doesNotMatch(tenantLayout, /hospitalitySalesByDay/);
});

test('Bar waiter reports expose an individual waiter filter backed by the scoped waiterId query', () => {
  assert.match(reportsPage, /id: 'hospitalityOrdersByWaiter'[\s\S]*waiterFilter: true/);
  assert.match(reportsPage, /id: 'hospitalityWaiterSummary'[\s\S]*waiterFilter: true/);
  assert.match(reportsPage, /if \(currentReport\.waiterFilter && selectedWaiterId\) params\.waiterId = selectedWaiterId/);
  assert.match(reportsPage, /<Label className="text-xs">Waiter \/ Server<\/Label>[\s\S]*waiterList\.map/);
  assert.match(reportsPage, /currencyCol\('amountDue', 'Outstanding with Waiter'\)/);
  assert.match(restaurantRoutes, /\.\.\.\(waiterId \? \{ waiterId \} : \{\}\)/);
  assert.match(restaurantRoutes, /waiterDueGroups[\s\S]*status: 'served', paymentStatus: \{ not: 'paid' \}/);
  assert.match(restaurantPage, /o\.status === 'served' && o\.paymentStatus === 'unpaid' && o\.saleId && <Badge variant="outline">Waiter balance due<\/Badge>/);
});
