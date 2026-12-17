import test from 'node:test'
import assert from 'node:assert/strict'
import { apiErrorResponseMiddleware } from '../src/utils/platformErrorTelemetry.js'

function responseWithStatus(statusCode) {
  return {
    statusCode,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value },
    json(body) { this.body = body; return body },
  }
}

test('500 JSON responses hide internal detail and include a support request id', () => {
  const req = {}
  const res = responseWithStatus(500)
  let continued = false

  apiErrorResponseMiddleware(req, res, () => { continued = true })
  res.json({ error: 'Prisma failed at /app/src/routes/private.js', stack: 'secret stack' })

  assert.equal(continued, true)
  assert.match(res.headers['X-Request-Id'], /^[0-9a-f-]{36}$/i)
  assert.deepEqual(res.body, { error: 'Internal server error', requestId: req.requestId })
})

test('4xx JSON validation details are preserved', () => {
  const res = responseWithStatus(400)
  apiErrorResponseMiddleware({}, res, () => {})
  res.json({ error: 'Amount must be greater than zero' })
  assert.deepEqual(res.body, { error: 'Amount must be greater than zero' })
})
