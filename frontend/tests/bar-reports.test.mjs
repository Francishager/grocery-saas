import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const reportsPage = readFileSync(path.join(root, 'frontend/src/pages/ReportsPage.tsx'), 'utf8');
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
