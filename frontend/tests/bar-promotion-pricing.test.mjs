import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/barPromotionPricing.ts', import.meta.url), 'utf8')
const promotionPage = await readFile(new URL('../src/pages/RestaurantPage.tsx', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const pricing = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

test('bundle estimate charges regular price below threshold and on leftover units', () => {
  const promo = { name: 'Six for 5,000', promoType: 'bulk_price', bundleSize: 6, bundlePrice: 5000 }
  assert.equal(pricing.calculateBarLineTotal(1000, 5, {}, [promo]), 5000)
  assert.equal(pricing.calculateBarLineTotal(1000, 6, {}, [promo]), 5000)
  assert.equal(pricing.calculateBarLineTotal(1000, 7, {}, [promo]), 6000)
})

test('bundle unit conversions use the configured selling-unit factor', () => {
  const product = { baseUnit: 'Case', units: [{ unitName: 'Bottle', conversionFactor: 1 / 24 }] }
  const promo = { name: 'Six bottles', promoType: 'bulk_price', promoUnit: 'Bottle', bundleSize: 6, bundlePrice: 450 }
  assert.equal(pricing.calculateBarLineTotal(2400, 1, product, [promo]), 1800)
})

test('waiter menu prices honor each single-item deal type at its configured deal-unit quantity', () => {
  const product = { baseUnit: 'Bottle', units: [] }
  const quantity = 2
  const cases = [
    [{ promoType: 'price_override', promoPrice: 700, promoUnit: 'Bottle', minQuantity: 1 }, 1400],
    [{ promoType: 'percent_off', discountPercent: 20, promoUnit: 'Bottle', minQuantity: 1 }, 1600],
    [{ promoType: 'fixed_off', discountValue: 100, promoUnit: 'Bottle', minQuantity: 1 }, 1800],
  ]
  for (const [promotion, expected] of cases) {
    assert.equal(pricing.calculateBarLineTotal(1000, quantity, product, [promotion]), expected)
  }
})

test('all-products bundle estimate pools mixed menu items and charges leftover items normally', () => {
  const promotion = { id: 'mix-bundle', name: 'Mix 3 for 2,500', productId: null, promoType: 'bulk_price', bundleSize: 3, bundlePrice: 2500, minQuantity: 1 }
  const lines = [1200, 1000, 800, 700].map((price, index) => ({
    price,
    quantity: 1,
    promotions: index < 3 || index === 3 ? [promotion] : [],
  }))
  assert.equal(pricing.calculateBarOrderTotal(lines), 3200)
  assert.equal(pricing.calculateBarOrderTotal(lines.slice(0, 2)), 2200)
})

test('selected-item bundle estimate mixes only the chosen promotional Bar items', () => {
  const promotion = { id: 'selected-mix', name: 'Selected mix 2 for 1,500', productId: null, eligibleProductIds: ['drink-a', 'drink-b'], promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 }
  const lines = [
    { productId: 'drink-a', price: 1200, quantity: 1, promotions: [promotion] },
    { productId: 'drink-b', price: 1000, quantity: 1, promotions: [promotion] },
    { productId: 'drink-c', price: 800, quantity: 1, promotions: [] },
  ]
  assert.equal(pricing.calculateBarOrderTotal(lines), 2300)
  assert.equal(pricing.calculateBarOrderTotal([lines[0], lines[2]]), 2000)
})

test('promotion schedules support multiple weekday windows, daily repeats, and one-off dates', () => {
  assert.match(promotionPage, /scheduleSlots: \[\{ mode: 'daily'/)
  assert.match(promotionPage, /Add schedule/)
  assert.match(promotionPage, /<SelectItem value="weekly">Selected days each week<\/SelectItem>/)
  assert.match(promotionPage, /<SelectItem value="date">One calendar date<\/SelectItem>/)
  assert.match(promotionPage, /scheduleSlots, discountPercent/)
  assert.match(promotionPage, /Ends on \(optional\)/)
  assert.match(promotionPage, /happyHourScheduleLabel\(h\.scheduleSlots, h\)/)
})

test('selected-item bundle replaces overlapping item offers for its bundled units', () => {
  const bundle = { id: 'selected-mix', name: 'Selected mix 2 for 1,500', productId: null, eligibleProductIds: ['drink-a', 'drink-b'], promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 }
  const lines = [
    { productId: 'drink-a', price: 1200, quantity: 1, promotions: [bundle, { id: 'offer-a', productId: 'drink-a', name: '10% off', promoType: 'percent_off', discountPercent: 10 }] },
    { productId: 'drink-b', price: 1000, quantity: 1, promotions: [bundle, { id: 'offer-b', productId: 'drink-b', name: '10% off', promoType: 'percent_off', discountPercent: 10 }] },
  ]
  assert.equal(pricing.calculateBarOrderTotal(lines), 1500)
})

test('threshold wording explains both the minimum and regular-price remainder', () => {
  const note = pricing.barPromotionThresholdNote({ productId: 'drink-1', promoType: 'bulk_price', bundleSize: 6, promoUnit: 'Bottle' })
  assert.match(note, /complete bundle of 6 Bottle/)
  assert.match(note, /Extra items stay at regular price/)
})

test('all-products bundle wording explains mixed menu item counting', () => {
  const note = pricing.barPromotionThresholdNote({ productId: null, promoType: 'bulk_price', bundleSize: 3 })
  assert.match(note, /Mix eligible Bar items/)
  assert.match(note, /bundle of 3 items/)
})
