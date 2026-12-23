import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('Bar queue tab loads and refreshes its queue data', async () => {
  const page = await read('../src/pages/RestaurantPage.tsx')
  assert.match(page, /tab === 'kitchen' \|\| tab === 'bar'\) fetchKitchen\(\)/)
  assert.match(page, /if \(tab !== 'kitchen' && tab !== 'bar'\) return[\s\S]*?setInterval\(\(\) => void fetchKitchen\(\), 10000\)/)
  assert.match(page, /if \(tab === 'kitchen' \|\| tab === 'bar'\) fetchKitchen\(\)/)
})

test('creating or editing a promotion refreshes the menu, and open Bar menus poll for active offers', async () => {
  const page = await read('../src/pages/RestaurantPage.tsx')
  assert.match(page, /toast\(\{ title: 'Bar promotion created' \}\)[\s\S]*?void refreshMenuOffers\(\)/)
  assert.match(page, /happy-hour\/\$\{id\}[\s\S]*?void refreshMenuOffers\(\)/)
  assert.match(page, /\['menu', 'orders'\]\.includes\(tab\)[\s\S]*?setInterval\(\(\) => void refreshMenuOffers\(\), 10000\)/)
  const waiterPage = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(waiterPage, /portal\?\.happyHourEnabled[\s\S]*?setInterval\([\s\S]*?10000\)/)
  assert.match(waiterPage, /calculateBarLineTotal\(Number\(entry\.price\), quantity, entry\.product, itemPromotions\)/)
  assert.match(waiterPage, /const displayedUnitPrice = quantity > 0 && quotedItem[\s\S]*?lineTotal \/ quantity/)
  assert.match(waiterPage, /const lineDiscount = quotedItem\?\.discount/)
  assert.match(waiterPage, /quotedItem=\{orderQuote\?\.items\.find\(item => item\.productId === entry\.productId\)\}/)
  assert.match(waiterPage, /Selected \{quantity\} · \{lineTotal\.toLocaleString\(\)\} UGX/)
})

test('selecting tracked inventory for a Bar menu auto-fills its product category', async () => {
  const page = await read('../src/pages/RestaurantPage.tsx')
  assert.match(page, /const productCategory = String\(product\?\.category\?\.name \|\| product\?\.categoryName \|\| ''\)\.trim\(\)/)
  assert.match(page, /barWorkspace && productCategory \? \{ category: productCategory \} : \{\}/)
})

test('waiter cart requests an authoritative promotion quote and displays quoted item totals', async () => {
  const waiterPage = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(waiterPage, /waiterRequest\('\/quote'/)
  assert.match(waiterPage, /orderQuote\?\.items\.map/)
  assert.match(waiterPage, /quoteLoading \? 'Updating price…'/)
  assert.match(waiterPage, /mix items listed under the same offer[\s\S]*?Only that offer’s eligible items count/)
  const route = await read('../../backend/routes/restaurant.js')
  assert.match(route, /router\.post\('\/waiter-session\/quote',[\s\S]*?buildWaiterOrderQuote/)
  assert.match(route, /router\.post\('\/waiter-session\/orders',[\s\S]*?buildWaiterOrderQuote/)
})

test('waiter selected menu items show the server-quoted deal price and savings', async () => {
  const waiterPage = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(waiterPage, /quotedItem\?\.total \?\? localLineTotal/)
  assert.match(waiterPage, /Number\(item\.discount\) > 0[\s\S]*?Save \{Number\(item\.discount\)\.toLocaleString\(\)\} UGX/)
  assert.match(waiterPage, /Number\(item\.price\) \* Number\(item\.quantity\)/)
  assert.match(waiterPage, /line-through/)
})

test('waiter receipts and owner reprints preserve the saved Bar order timestamp', async () => {
  const waiterPage = await read('../src/pages/auth/WaiterPortalPage.tsx')
  const ownerPage = await read('../src/pages/RestaurantPage.tsx')
  assert.match(waiterPage, /createdAt: order\.createdAt/)
  assert.match(waiterPage, /label: 'Order date & time', value: new Date\(order\.createdAt\)\.toLocaleString\('en-GB'/)
  assert.match(ownerPage, /const printPaidReceipt = async \(saleId: string, barOrderCreatedAt\?: string\)/)
  assert.match(ownerPage, /label: 'Bar order date & time', value: new Date\(barOrderCreatedAt\)\.toLocaleString\(\)/)
  assert.match(ownerPage, /printPaidReceipt\(o\.saleId!, o\.items\.some\(item => item\.station === 'bar'\) \? o\.createdAt : undefined\)/)
})

test('Bar order cart stays below the app header and moves to a sticky right rail on wide screens', async () => {
  const page = await read('../src/pages/RestaurantPage.tsx')
  assert.match(page, /barWorkspace && canCreateOrder && orderItems\.length > 0 \? 'grid gap-5 xl:grid-cols-\[minmax\(0,1fr\)_20rem\]/)
  assert.match(page, /<aside className="sticky top-16 z-20 order-first[^\"]*xl:col-start-2 xl:row-start-1/)
  assert.ok(page.indexOf('Current order ·') < page.indexOf('{visibleMenuEntries.length === 0'))
  assert.match(page, /xl:grid-cols-2 2xl:grid-cols-3/)
  assert.match(page, /onClick=\{\(\) => \{ setOrderForm\(\{ tableId: '', waiterId: activeWaiterId, orderType: 'bar'/)
  assert.match(page, /!barWorkspace && canCreateRestaurant && orderItems\.length > 0/)
})
