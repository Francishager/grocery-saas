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

test('waiter account changes clear prior orders and ignore responses from the previous session', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /activeTokenRef\.current = data\.token[\s\S]*?setOrders\(\[\]\)[\s\S]*?ordersInitialized\.current = false[\s\S]*?setToken\(data\.token\)/)
  assert.match(page, /activeTokenRef\.current !== sessionToken\) return/)
  assert.match(page, /activeTokenRef\.current === token \? mergeWaiterOrders/)
})

test('waiter portal bootstrap avoids a separate identity request', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  const route = await read('../../backend/routes/restaurant.js')
  assert.match(page, /const \[menuData, orderData\] = await Promise\.all\(/)
  assert.doesNotMatch(page, /waiterRequest\('\/me'/)
  assert.match(route, /waiter: \{ id: waiter\.id, name: waiter\.name, canManageTables: waiter\.canManageTables \}/)
})

test('waiter menu and order item names wrap instead of being truncated', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /<p className="col-span-2 min-w-0 break-words whitespace-normal text-base font-semibold leading-snug">\{entry\.product\.name\}/)
  assert.match(page, /className="min-w-0 break-words">\{item\.quantity\} × \{item\.product\.name\}/)
  assert.doesNotMatch(page, /className="truncate font-medium">\{entry\.product\.name\}/)
})

test('waiter portal pauses background polls on hidden tabs and times out stalled requests', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /WAITER_REQUEST_TIMEOUT_MS = 20000/)
  assert.match(page, /timeout\.abort\(new Error\('The waiter service is taking too long/)
  assert.match(page, /document\.visibilityState === 'visible' && navigator\.onLine !== false/)
  assert.match(page, /document\.addEventListener\('visibilitychange', refreshWhenVisible\)/)
  assert.match(page, /window\.addEventListener\('online', refreshWhenVisible\)/)
  assert.match(page, /\[token, portalReady, selectedItems, orderType\]/)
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
