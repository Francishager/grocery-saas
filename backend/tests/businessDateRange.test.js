import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDateRange, businessMidnightUtc } from '../src/utils/businessDateRange.js'

test('selected business dates map to local midnight and an exclusive next-day boundary', () => {
  const range = businessDateRange('2026-12-19', '2026-12-19', 'Africa/Kampala')
  assert.equal(range.from.toISOString(), '2026-12-18T21:00:00.000Z')
  assert.equal(range.toExclusive.toISOString(), '2026-12-19T21:00:00.000Z')
})

test('local day boundaries account for daylight-saving changes', () => {
  const range = businessDateRange('2026-03-08', '2026-03-08', 'America/New_York')
  assert.equal(range.from.toISOString(), '2026-03-08T05:00:00.000Z')
  assert.equal(range.toExclusive.toISOString(), '2026-03-09T04:00:00.000Z')
})

test('invalid business date strings do not create misleading boundaries', () => {
  assert.equal(businessMidnightUtc('2026-02-30', 'Africa/Kampala'), null)
  assert.equal(businessDateRange('not-a-date', '2026-12-19').from, null)
})
