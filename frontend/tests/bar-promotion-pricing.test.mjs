import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/barPromotionPricing.ts', import.meta.url), 'utf8')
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

test('threshold wording explains both the minimum and regular-price remainder', () => {
  const note = pricing.barPromotionThresholdNote({ promoType: 'bulk_price', bundleSize: 6, promoUnit: 'Bottle' })
  assert.match(note, /complete bundle of 6 Bottle/)
  assert.match(note, /Extra items stay at regular price/)
})
