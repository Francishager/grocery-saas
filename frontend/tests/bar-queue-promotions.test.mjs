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
})
