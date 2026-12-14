import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../src/pages/SaaSAdmin/PayoutsPage.tsx', import.meta.url), 'utf8')
const apiRoute = readFileSync(new URL('../../backend/src/routes/admin.js', import.meta.url), 'utf8')

test('SaaS payout form ties the displayed balance to the payout currency and validates its country code', () => {
  assert.match(page, /loadBalance\(form\.currency\)/)
  assert.match(page, /CURRENCY_PREFIXES/)
  assert.match(page, /The mobile network is determined by the recipient number/)
  assert.doesNotMatch(page, /<label[^>]*>Network<\/label>/)
})

test('SaaS payout retries carry a stable key and uncertain requests remain actionable in history', () => {
  assert.match(page, /idempotencyKeyRef\.current \|\|=/)
  assert.match(page, /idempotencyKey: idempotencyKeyRef\.current/)
  assert.match(page, /\['pending', 'processing'\]\.includes\(withdrawal\.status\)/)
  assert.match(apiRoute, /status: \{ in: \['pending', 'processing'\] \}/)
  assert.match(apiRoute, /findRelworxPayoutByReference\(withdrawal\.reference\)/)
})
