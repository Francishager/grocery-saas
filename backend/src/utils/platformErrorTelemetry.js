import { randomUUID } from 'node:crypto'
import { auditLog } from './audit.js'

const recentEvents = new Map()
const DEDUPE_WINDOW_MS = 60_000

function safeRoute(req) {
  const route = req.route?.path
  const base = req.baseUrl || ''
  if (typeof route === 'string') return `${base}${route}`.slice(0, 180)
  return String(req.path || '/')
    .split('/')
    .map((part) => (/^(?:c[a-z0-9]{20,}|[0-9a-f-]{24,}|\d+)$/i.test(part) ? ':id' : part))
    .join('/')
    .slice(0, 180)
}

export function apiErrorResponseMiddleware(req, res, next) {
  const requestId = randomUUID()
  req.requestId = requestId
  res.setHeader('X-Request-Id', requestId)
  const json = res.json.bind(res)
  res.json = (body) => res.statusCode >= 500
    ? json({ error: 'Internal server error', requestId })
    : json(body)
  next()
}

export function platformServerErrorTelemetry(req, res, next) {
  res.once('finish', () => {
    if (res.statusCode < 500 || String(req.originalUrl || '').split('?')[0] === '/api/platform/client-errors') return

    const route = safeRoute(req)
    const tenantId = req.user?.tenantId || null
    const userId = req.user?.id || 'system'
    const fingerprint = `${tenantId || 'platform'}:${userId}:${req.method}:${route}:${res.statusCode}`
    const now = Date.now()
    if (now - (recentEvents.get(fingerprint) || 0) < DEDUPE_WINDOW_MS) return
    recentEvents.set(fingerprint, now)
    if (recentEvents.size > 5000) {
      for (const [key, at] of recentEvents) if (now - at > DEDUPE_WINDOW_MS) recentEvents.delete(key)
    }

    void auditLog({
      tenantId: 'platform',
      targetTenantId: tenantId,
      userId,
      userEmail: req.user?.email || '',
      action: 'server_error',
      model: 'BackendRuntimeError',
      statusCode: res.statusCode,
      severity: 'critical',
      ip: req.ip || req.socket?.remoteAddress,
      changes: {
        summary: `API request returned HTTP ${res.statusCode}`,
        method: req.method,
        route,
        requestId: req.requestId || null,
      },
    })
  })
  next()
}
