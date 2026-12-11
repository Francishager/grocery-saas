import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveUniqueSku, buildSkuBase } from '../src/routes/inventory.js';

class FakePrisma {
  constructor(existingSkus = [], archivedSkuPrefixes = []) {
    this.existingSkus = new Set(existingSkus);
    this.archivedSkuPrefixes = new Set(archivedSkuPrefixes);
  }

  product = {
    findFirst: async ({ where }) => {
      assert.equal(where?.isActive, true, 'identifier lookups only reserve active catalog items');
      const sku = where?.sku;
      return this.existingSkus.has(sku) || (!where?.isActive && this.archivedSkuPrefixes.has(String(sku).slice(0, 3)))
        ? { id: 'existing' }
        : null;
    },
  };
}

test('buildSkuBase returns a category-based prefix when category is present', () => {
  assert.equal(buildSkuBase('Milk Powder', { name: 'Beverages', slug: 'beverages' }), 'BEV');
});

test('resolveUniqueSku generates a dynamic SKU that is not a static 0001 fallback', async () => {
  const prisma = new FakePrisma([]);
  const sku = await resolveUniqueSku(prisma, 'tenant-a', 'branch-a', 'Organic Milk', 'product', { name: 'Food', slug: 'food' });

  assert.match(sku, /^FOO-\d{6}-\d{4}$/);
  assert.notEqual(sku, 'FOO-0001');
});

test('archived products do not reserve their old SKU for a new active item', async () => {
  const prisma = new FakePrisma([], ['FOO']);
  const sku = await resolveUniqueSku(prisma, 'tenant-a', 'branch-a', 'Organic Milk', 'product', { name: 'Food', slug: 'food' });
  assert.match(sku, /^FOO-\d{6}-\d{4}$/);
});
