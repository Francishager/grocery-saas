import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const page = readFileSync(fileURLToPath(new URL('../src/pages/RestaurantPage.tsx', import.meta.url)), 'utf8');

test('bar menu offers starter categories and retains categories already used by bar items', () => {
  for (const category of ['Beer & Cider', 'Cocktails', 'Food & Snacks', 'Hot Drinks', 'Spirits', 'Soft Drinks', 'Water & Mixers', 'Wine']) {
    assert.ok(page.includes(`'${category}'`), `missing starter category ${category}`);
  }
  assert.match(page, /barMenuCategoryOptions[\s\S]*menuEntries\.filter\(entry => entry\.station === 'bar'\)/);
  assert.match(page, /options=\{\(barWorkspace \? barMenuCategoryOptions/);
});

test('custom bar categories do not create global inventory categories', () => {
  assert.match(page, /if \(barWorkspace\) \{\s*setMenuForm\(current => \(\{ \.\.\.current, category: name \}\)\)/);
  assert.match(page, /const result = await categoriesApi\.create\(\{ name, categoryType: 'product' \}\)/);
  assert.match(page, /barWorkspace \? `Use “\$\{categorySearch\.trim\(\)\}”` : `Create “\$\{categorySearch\.trim\(\)\}”`/);
});

test('menu item action dropdown is not clipped by the card while its photo stays framed', () => {
  assert.match(page, /visibleMenuEntries\.map\(entry => <Card key=\{entry\.id\} className=\{`overflow-visible/);
  assert.match(page, /aspect-\[4\/3\] overflow-hidden rounded-t-md bg-muted/);
  assert.match(page, /alt=\{entry\.product\.name\} className="h-full w-full object-contain p-2"/);
  assert.match(page, /Actions for \$\{entry\.product\.name\}[\s\S]*Menu item actions/);
});
