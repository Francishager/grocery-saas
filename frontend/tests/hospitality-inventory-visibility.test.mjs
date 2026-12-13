import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const source = readFileSync(fileURLToPath(new URL('../src/pages/InventoryPage.tsx', import.meta.url)), 'utf8');
const backendSource = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend/src/routes/inventory.js'), 'utf8');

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

test('hospitality stock uses menu pricing while retaining inventory cost and stock conversion', () => {
  assert.match(source, /const HOSPITALITY_BUSINESS_TYPES = new Set\(\['restaurant', 'bar', 'restaurant_bar', 'cafe', 'coffee_shop', 'fast_food', 'hotel_restaurant', 'bakery'\]\)/);
  assert.match(source, /const isHospitalityStock = formData\.itemType === 'product' && isHospitalityBusiness/);
  assert.match(source, /!isHospitalityStock && \(!Number\.isFinite\(formData\.unit_price\) \|\| formData\.unit_price <= 0\)/);
  assert.match(source, /!isHospitalityStock && \(\s*<div className="sm:col-span-2 space-y-3 border rounded-lg p-4">/);
  assert.match(source, /contentsPerBaseUnit/);
  assert.match(source, /!hideHospitalityStockPrice && <th[^>]*>Price<\/th>/);
  assert.match(backendSource, /const hospitalityStockProduct = normalizedItemType === "product" && hospitalityBusinessTypes\.has/);
  assert.match(backendSource, /hospitalityStockProduct \? 0 : Number\.NaN/);
  assert.match(backendSource, /!hospitalityStockProduct && priceValue <= 0/);
});

test('hospitality inventory imports may omit selling price, but trade products still require it', () => {
  assert.match(backendSource, /const hospitalityStockProduct = itemType === 'product' && hospitalityStockBusiness/);
  assert.match(backendSource, /const price = hasPrice \? Number\(rawPrice\) : hospitalityStockProduct \? 0 : Number\.NaN/);
  assert.match(backendSource, /!hospitalityStockProduct && price <= 0/);
});
