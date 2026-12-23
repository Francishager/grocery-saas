import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDayKey, businessDayWindow, businessTradingDateRange, normalizeTradingHours, validateTradingHours } from '../src/utils/tradingHours.js'

const TZ = 'Africa/Kampala' // UTC+3, no DST

const barHours = validateTradingHours({
  mon: { open: '18:00', close: '06:00' },
  tue: { open: '18:00', close: '06:00' },
  wed: { open: '18:00', close: '06:00' },
  thu: { open: '18:00', close: '06:00' },
  fri: { open: '18:00', close: '06:00' },
  sat: { open: '18:00', close: '06:00' },
  sun: { closed: true },
})

test('overnight trading window opens on the business date and closes next morning', () => {
  // 2026-01-09 is a Friday.
  const window = businessDayWindow('2026-01-09', barHours, TZ)
  assert.equal(window.start.toISOString(), '2026-01-09T15:00:00.000Z') // 18:00 EAT
  assert.equal(window.endExclusive.toISOString(), '2026-01-10T03:00:00.000Z') // 06:00 EAT Sat
})

test('late-night sales attribute to the business date that opened the previous evening', () => {
  assert.equal(businessDayKey(new Date('2026-01-10T02:00:00+03:00'), barHours, TZ), '2026-01-09')
  assert.equal(businessDayKey(new Date('2026-01-10T20:00:00+03:00'), barHours, TZ), '2026-01-10')
})

test('closed days have no window and sales fall back to the local calendar date', () => {
  assert.equal(businessDayWindow('2026-01-11', barHours, TZ), null) // Sunday closed
  assert.equal(businessDayKey(new Date('2026-01-11T20:00:00+03:00'), barHours, TZ), '2026-01-11')
})

test('business date range spans trading windows instead of calendar midnights', () => {
  const range = businessTradingDateRange('2026-01-09', '2026-01-09', TZ, barHours)
  assert.equal(range.from.toISOString(), '2026-01-09T15:00:00.000Z')
  assert.equal(range.toExclusive.toISOString(), '2026-01-10T03:00:00.000Z')
})

test('missing trading hours keep timezone-correct calendar-day boundaries', () => {
  const range = businessTradingDateRange('2026-01-09', '2026-01-09', TZ, null)
  assert.equal(range.from.toISOString(), '2026-01-08T21:00:00.000Z') // 00:00 EAT
  assert.equal(range.toExclusive.toISOString(), '2026-01-09T21:00:00.000Z')
  assert.equal(businessDayKey(new Date('2026-01-10T02:00:00+03:00'), null, TZ), '2026-01-10')
})

test('equal open and close times mean a 24-hour trading day', () => {
  const hours = validateTradingHours({ mon: { open: '00:00', close: '00:00' } })
  const window = businessDayWindow('2026-01-05', hours, TZ) // Monday
  assert.equal(window.start.toISOString(), '2026-01-04T21:00:00.000Z')
  assert.equal(window.endExclusive.toISOString(), '2026-01-05T21:00:00.000Z')
})

test('normalization fills missing days with full-day defaults', () => {
  const hours = normalizeTradingHours({ fri: { open: '18:00', close: '06:00' } })
  assert.deepEqual(hours.mon, { open: '00:00', close: '24:00', closed: false })
  assert.deepEqual(hours.fri, { open: '18:00', close: '06:00', closed: false })
  assert.equal(normalizeTradingHours(null), null)
  assert.equal(normalizeTradingHours({}), null)
})

test('validation rejects malformed times and non-object payloads', () => {
  assert.throws(() => validateTradingHours({ mon: { open: '25:00', close: '06:00' } }))
  assert.throws(() => validateTradingHours({ mon: { open: '18:00', close: '6pm' } }))
  assert.throws(() => validateTradingHours(['mon']))
  assert.equal(validateTradingHours(null), null)
})
