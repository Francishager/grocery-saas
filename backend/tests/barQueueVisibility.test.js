import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const routes = await readFile(new URL('../routes/restaurant.js', import.meta.url), 'utf8')

test('Bar queue query is tenant/branch scoped and returns active bar tickets only', () => {
  const route = routes.match(/router\.get\('\/bar\/orders'[\s\S]*?\n\}\)/)?.[0]
  assert.ok(route)
  assert.match(route, /scopedWhere\(scope\)/)
  assert.match(route, /status: \{ in: \['pending', 'preparing', 'ready'\] \}/)
  assert.match(route, /station: 'bar'/)
  assert.match(route, /res\.json\(orders\.filter\(o => o\.items\.length > 0\)\)/)
})

test('staff who can view Bar orders or queue can read Bar menus and promotions', () => {
  const menuRoute = routes.match(/router\.get\('\/menu'[\s\S]*?\n\}\)/)?.[0]
  const promotionRoute = routes.match(/router\.get\('\/happy-hour'[\s\S]*?\n\}\)/)?.[0]
  assert.ok(menuRoute)
  assert.ok(promotionRoute)
  for (const permission of ['canViewBarOrders', 'canViewBarQueue']) {
    assert.ok(menuRoute.includes(permission), `menu access should include ${permission}`)
    assert.ok(promotionRoute.includes(permission), `promotion access should include ${permission}`)
  }
})
