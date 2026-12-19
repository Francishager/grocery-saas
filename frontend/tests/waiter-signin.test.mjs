import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('waiter sign-in requests only the waiter code and PIN', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.ok(!page.includes('businessSlug'))
  assert.ok(page.includes('JSON.stringify({ code: code.trim(), pin })'))
  assert.ok(!page.includes('Business URL / slug'))
})

test('waiter menu and order item names wrap instead of being truncated', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /<p className="col-span-2 min-w-0 break-words whitespace-normal text-base font-semibold leading-snug">\{entry\.product\.name\}/)
  assert.match(page, /className="min-w-0 break-words">\{item\.quantity\} × \{item\.product\.name\}/)
  assert.doesNotMatch(page, /className="truncate font-medium">\{entry\.product\.name\}/)
})

test('waiter portal pins the new-order panel and groups paged receipts by business date', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /orders\?limit=30/)
  assert.match(page, /cursor=\$\{encodeURIComponent\(cursor\)\}/)
  assert.match(page, /groupedOrders\.map\(\(group, groupIndex\)/)
  assert.match(page, /<details key=\{group\.day\} open=\{groupIndex === 0\}/)
  assert.match(page, /Load older receipts/)
  assert.match(page, /sticky top-\[4\.5rem\].*New order/)
  assert.match(page, /lg:sticky lg:top-\[4\.75rem\].*lg:h-\[calc\(100vh-5\.5rem\)\]/)
  assert.match(page, /overflow-y-auto overscroll-contain/)
})
