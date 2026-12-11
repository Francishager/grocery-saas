import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('../src/pages/InventoryPage.tsx', import.meta.url)), 'utf8');

test('menu or recipe lookup failures never filter valid inventory rows out of the product table', () => {
  assert.match(source, /const classificationsAvailable = menuResponse\.ok && \(!canLoadRecipes \|\| Boolean\(recipesResponse\?\.ok\)\)/);
  assert.match(source, /setHospitalityClassificationError\(!classificationsAvailable\)/);
  assert.match(source, /hospitalityView !== 'all' && hospitalityClassificationsLoaded && !hospitalityClassificationError/);
  assert.match(source, /all inventory items are shown instead of hiding stock/);
});

test('the inventory API request still uses the selected type and branch without module-specific exclusions', () => {
  assert.match(source, /inventoryApi\.listWithDailyMovements\([\s\S]*branchFilter \|\| undefined,[\s\S]*typeFilter/);
  assert.match(source, /return sortAlphabetically\(result, \(item\) => item\.product_name\)/);
});
