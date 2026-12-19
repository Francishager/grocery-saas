import test from 'node:test'
import assert from 'node:assert/strict'
import { annotateHappyHourEntries, applyHappyHourToItems, happyHourSaving, isHappyHourActive } from '../src/utils/happyHourPricing.js'

const rule = overrides => ({
  id: 'rule-1', productId: 'drink-1', name: 'Weekday offer', isActive: true,
  startTime: '16:00', endTime: '18:00', daysOfWeek: '1,2,3,4,5',
  discountType: 'percentage', discountValue: 20, ...overrides,
})

test('happy-hour schedules use the business timezone and only run within the configured days and window', () => {
  assert.equal(isHappyHourActive(rule(), new Date('2026-12-14T13:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(rule(), new Date('2026-12-14T15:30:00.000Z'), 'Africa/Kampala'), false)
  assert.equal(isHappyHourActive(rule(), new Date('2026-12-13T14:00:00.000Z'), 'Africa/Kampala'), false)
})

test('overnight schedule attributes after-midnight time to the previous configured day', () => {
  const overnight = rule({ startTime: '22:00', endTime: '02:00', daysOfWeek: '5' })
  assert.equal(isHappyHourActive(overnight, new Date('2026-12-11T22:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(overnight, new Date('2026-12-11T23:30:00.000Z'), 'Africa/Kampala'), false)
})

test('weekend days are selectable and an empty day list means every day', () => {
  const weekend = rule({ daysOfWeek: '0,6' })
  assert.equal(isHappyHourActive(weekend, new Date('2026-12-13T14:00:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(weekend, new Date('2026-12-12T14:00:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(rule({ daysOfWeek: '' }), new Date('2026-12-13T14:00:00.000Z'), 'Africa/Kampala'), true)
})

test('one promotion can run separate weekly windows for Friday and Saturday year-round', () => {
  const scheduled = rule({ scheduleSlots: [
    { mode: 'weekly', daysOfWeek: '5', startTime: '19:00', endTime: '23:00' },
    { mode: 'weekly', daysOfWeek: '6', startTime: '20:00', endTime: '23:30' },
  ] })
  assert.equal(isHappyHourActive(scheduled, new Date('2026-12-11T16:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(scheduled, new Date('2026-12-12T17:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(scheduled, new Date('2026-12-13T17:30:00.000Z'), 'Africa/Kampala'), false)
  assert.equal(isHappyHourActive(scheduled, new Date('2027-12-10T16:30:00.000Z'), 'Africa/Kampala'), true)
})

test('one-off promotion dates and recurrence date windows are enforced independently', () => {
  const oneOff = rule({ scheduleSlots: [{ mode: 'date', date: '2026-12-13', startTime: '20:00', endTime: '22:00' }] })
  assert.equal(isHappyHourActive(oneOff, new Date('2026-12-13T17:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(oneOff, new Date('2026-12-20T17:30:00.000Z'), 'Africa/Kampala'), false)

  const limitedWeekly = rule({ scheduleSlots: [{ mode: 'weekly', daysOfWeek: '5', startTime: '19:00', endTime: '23:00', startDate: '2026-12-01', endDate: '2026-12-31' }] })
  assert.equal(isHappyHourActive(limitedWeekly, new Date('2026-12-11T16:30:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(limitedWeekly, new Date('2027-01-01T16:30:00.000Z'), 'Africa/Kampala'), false)
})

test('percentage and fixed discounts are capped at the item line total', () => {
  assert.equal(happyHourSaving(10000, 2, rule()), 4000)
  assert.equal(happyHourSaving(100, 1, rule({ discountType: 'fixed', discountValue: 150 })), 100)
})

test('order lines snapshot the best matching promotion without changing the menu price', () => {
  const items = applyHappyHourToItems([{ productId: 'drink-1', station: 'bar', price: 10000, quantity: 2, discount: 0, total: 20000 }], [rule()])
  assert.deepEqual(items[0], { productId: 'drink-1', station: 'bar', price: 10000, quantity: 2, discount: 4000, total: 16000, promotionName: 'Weekday offer' })
})

test('server menu annotations expose only active bar item offers', () => {
  const entries = annotateHappyHourEntries([
    { productId: 'drink-1', station: 'bar', price: 10000 },
    { productId: 'food-1', station: 'kitchen', price: 10000 },
  ], [rule()])
  assert.equal(entries[0].effectivePrice, 8000)
  assert.equal(entries[0].activePromotion.name, 'Weekday offer')
  assert.equal(entries[1].activePromotion, undefined)
})

test('waiter menu quote applies deal unit price, percentage off, and amount off per deal unit', () => {
  const product = { baseUnit: 'Bottle', units: [] }
  const productById = new Map([['drink-1', product]])
  const cases = [
    [rule({ promoType: 'price_override', promoPrice: 700, promoUnit: 'Bottle' }), 1400],
    [rule({ promoType: 'percent_off', discountPercent: 20, promoUnit: 'Bottle' }), 1600],
    [rule({ promoType: 'fixed_off', discountValue: 100, promoUnit: 'Bottle' }), 1800],
  ]

  for (const [promotion, expectedTotal] of cases) {
    const menu = annotateHappyHourEntries([
      { productId: 'drink-1', station: 'bar', price: 1000, product },
    ], [promotion])[0]
    assert.equal(menu.activePromotions[0].promoType, promotion.promoType)

    const [quoted] = applyHappyHourToItems([{
      productId: 'drink-1', station: 'bar', price: 1000, quantity: 2, discount: 0, total: 2000,
    }], [promotion], productById)
    assert.equal(quoted.total, expectedTotal)
    assert.equal(quoted.discount, 2000 - expectedTotal)
    assert.equal(quoted.promotionName, promotion.name)
  }
})

test('bar promotions do not discount food or other non-bar order lines', () => {
  const items = applyHappyHourToItems([
    { productId: 'drink-1', station: 'bar', price: 10000, quantity: 1, discount: 0, total: 10000 },
    { productId: 'food-1', station: 'kitchen', price: 10000, quantity: 1, discount: 0, total: 10000 },
  ], [rule({ productId: null })])
  assert.equal(items[0].total, 8000)
  assert.equal(items[1].total, 10000)
})

test('all-product bar promotions apply only to bar lines', () => {
  const items = applyHappyHourToItems([
    { productId: 'drink-1', station: 'bar', price: 10000, quantity: 1, discount: 0, total: 10000 },
    { productId: 'drink-2', station: 'bar', price: 5000, quantity: 1, discount: 0, total: 5000 },
    { productId: 'food-1', station: 'kitchen', price: 10000, quantity: 1, discount: 0, total: 10000 },
  ], [rule({ productId: null })])
  assert.equal(items[0].total, 8000)
  assert.equal(items[1].total, 4000)
  assert.equal(items[2].total, 10000)
})

test('all-product Bar bundles combine different products and leave extras at regular price', () => {
  const bundle = rule({ productId: null, promoType: 'bulk_price', bundleSize: 3, bundlePrice: 2500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200 },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000 },
    { productId: 'drink-c', station: 'bar', price: 800, quantity: 1, discount: 0, total: 800 },
    { productId: 'drink-d', station: 'bar', price: 700, quantity: 1, discount: 0, total: 700 },
  ], [bundle])

  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 3200)
  assert.equal(items.reduce((sum, item) => sum + item.discount, 0), 500)
  assert.deepEqual(items.map(item => item.promotionName || null), [bundle.name, bundle.name, bundle.name, null])
})

test('mixed Bar bundle honors each line offer choice and only counts eligible quantities toward its target', () => {
  const bundle = rule({ id: 'mix-three', productId: null, promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200, promotionId: bundle.id },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000 },
    { productId: 'drink-c', station: 'bar', price: 800, quantity: 1, discount: 0, total: 800, promotionId: 'another-offer' },
  ], [bundle])

  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 2300)
  assert.equal(items[0].promotionName, bundle.name)
  assert.equal(items[1].promotionName, bundle.name)
  assert.equal(items[2].promotionName, undefined)
})

test('mixed Bar bundle applies only to explicitly selected lines when no line is in automatic mode', () => {
  const bundle = rule({ id: 'mix-three', productId: null, promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200, promotionId: bundle.id },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000, promotionId: 'another-offer' },
  ], [bundle])

  assert.equal(items[0].total, 1200)
  assert.equal(items[1].total, 1000)
  assert.equal(items.some(item => item.promotionName === bundle.name), false)
})

test('selected-item Bar bundle mixes only its selected promotional menu items', () => {
  const bundle = rule({ id: 'selected-mix', productId: null, eligibleProductIds: ['drink-a', 'drink-b'], promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200 },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000 },
    { productId: 'drink-c', station: 'bar', price: 800, quantity: 1, discount: 0, total: 800 },
  ], [bundle])

  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 2300)
  assert.deepEqual(items.map(item => item.promotionName || null), [bundle.name, bundle.name, null])
})

test('selected-item Bar bundle replaces overlapping item discounts on bundled units instead of stacking', () => {
  const bundle = rule({ id: 'selected-mix', productId: null, eligibleProductIds: ['drink-a', 'drink-b'], promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 })
  const itemOffers = [
    rule({ id: 'offer-a', productId: 'drink-a', promoType: 'percent_off', discountPercent: 10 }),
    rule({ id: 'offer-b', productId: 'drink-b', promoType: 'percent_off', discountPercent: 10 }),
  ]
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200 },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000 },
  ], [bundle, ...itemOffers])

  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 1500)
  assert.deepEqual(items.map(item => item.promotionName), [bundle.name, bundle.name])
})

test('unselected Bar products cannot complete a selected-item promotion target', () => {
  const bundle = rule({ id: 'selected-mix', productId: null, eligibleProductIds: ['drink-a', 'drink-b'], promoType: 'bulk_price', bundleSize: 2, bundlePrice: 1500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200 },
    { productId: 'drink-c', station: 'bar', price: 800, quantity: 1, discount: 0, total: 800 },
  ], [bundle])

  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 2000)
  assert.ok(items.every(item => !item.promotionName))
})

test('all-product Bar bundles do not discount a mixed basket below the configured bundle size', () => {
  const bundle = rule({ productId: null, promoType: 'bulk_price', bundleSize: 3, bundlePrice: 2500, minQuantity: 1 })
  const items = applyHappyHourToItems([
    { productId: 'drink-a', station: 'bar', price: 1200, quantity: 1, discount: 0, total: 1200 },
    { productId: 'drink-b', station: 'bar', price: 1000, quantity: 1, discount: 0, total: 1000 },
  ], [bundle])
  assert.equal(items.reduce((sum, item) => sum + item.total, 0), 2200)
  assert.equal(items.reduce((sum, item) => sum + item.discount, 0), 0)
})

test('Bar unit-price promotions convert package quantity into the configured inner deal unit', () => {
  const product = { baseUnit: 'Case', contentsUnit: 'Bottle', contentsPerBaseUnit: 24, units: [{ unitName: 'Bottle', conversionFactor: 1 / 24 }] }
  const saved = happyHourSaving(2400, 1, { promoType: 'price_override', promoUnit: 'Bottle', promoPrice: 80, minQuantity: 1 }, product)
  assert.equal(saved, 480)
})

test('Bar bundle promotions support fractional package conversions and cap discounts at line total', () => {
  const product = { baseUnit: 'Case', units: [{ unitName: 'Bottle', conversionFactor: 1 / 24 }] }
  const saved = happyHourSaving(2400, 1, { promoType: 'bulk_price', promoUnit: 'Bottle', bundleSize: 6, bundlePrice: 450, minQuantity: 1 }, product)
  assert.equal(saved, 600)
  assert.equal(happyHourSaving(2400, 1, { promoType: 'fixed_off', promoUnit: 'Bottle', discountValue: 200, minQuantity: 1 }, product), 2400)
})

test('bundle offers remain visible below threshold and discount complete bundles only', () => {
  const bundle = rule({
    promoType: 'bulk_price', promoUnit: 'Bottle', bundleSize: 6, bundlePrice: 5000,
    minQuantity: 1, discountType: 'fixed', discountValue: 0,
  })
  const product = { baseUnit: 'Bottle', units: [] }
  const annotated = annotateHappyHourEntries([
    { productId: 'drink-1', station: 'bar', price: 1000, product },
  ], [bundle])[0]

  assert.equal(annotated.activePromotion.name, bundle.name)
  assert.equal(annotated.activePromotions.length, 1)
  assert.equal(annotated.effectivePrice, 1000)

  const lineFor = quantity => applyHappyHourToItems([{
    productId: 'drink-1', station: 'bar', price: 1000, quantity, discount: 0, total: quantity * 1000,
  }], [bundle], new Map([['drink-1', product]]))[0]
  assert.equal(lineFor(5).total, 5000)
  assert.equal(lineFor(6).total, 5000)
  assert.equal(lineFor(7).total, 6000)
})

test('Bar promotion date windows are inclusive on their selected local dates', () => {
  const dated = rule({ daysOfWeek: '0,1', startDate: new Date('2026-12-13T00:00:00.000Z'), endDate: new Date('2026-12-14T00:00:00.000Z') })
  assert.equal(isHappyHourActive(dated, new Date('2026-12-13T14:00:00.000Z'), 'Africa/Kampala'), true)
  assert.equal(isHappyHourActive(dated, new Date('2026-12-15T14:00:00.000Z'), 'Africa/Kampala'), false)
})
