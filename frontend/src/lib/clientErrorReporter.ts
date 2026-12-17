import { api, getAuthToken } from './api'

type ClientErrorSource = 'react-boundary' | 'window-error' | 'unhandled-rejection' | 'console-error'

const reported = new Map<string, number>()
const REDACT_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~-]+/gi,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  /\b(?:\+?\d[\d ()-]{7,}\d)\b/g,
  /(?:password|token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi,
]

function clean(value: unknown, limit: number): string {
  let text = typeof value === 'string' ? value : value instanceof Error ? `${value.name}: ${value.message}\n${value.stack || ''}` : ''
  text = text.replace(/[\r\n\t]+/g, ' ').replace(/https?:\/\/[^\s)]+/g, (url) => {
    try {
      const parsed = new URL(url)
      return `${parsed.origin}${parsed.pathname}`
    } catch { return '[url]' }
  })
  for (const pattern of REDACT_PATTERNS) text = text.replace(pattern, '[redacted]')
  return text.slice(0, limit)
}

function routeLabel(): string {
  return window.location.pathname
    .split('/')
    .map((part) => (/^(?:c[a-z0-9]{20,}|[0-9a-f-]{24,})$/i.test(part) ? ':id' : part))
    .join('/')
    .slice(0, 160)
}

export function reportClientError(error: unknown, source: ClientErrorSource, componentStack?: string | null): void {
  try { if (!getAuthToken()) return } catch { return }
  const summary = clean(error, 600)
  if (!summary) return
  const fingerprint = `${source}:${summary.slice(0, 180)}`
  const now = Date.now()
  if (now - (reported.get(fingerprint) || 0) < 60_000) return
  reported.set(fingerprint, now)
  if (reported.size > 100) {
    for (const [key, at] of reported) if (now - at > 60_000) reported.delete(key)
  }

  void api.post('/api/platform/client-errors', {
    body: {
      source,
      route: routeLabel(),
      summary,
      stack: clean(componentStack || (error instanceof Error ? error.stack : ''), 4000),
      fingerprint: clean(fingerprint, 220),
    },
  }).catch(() => undefined)
}

export function installClientErrorReporting(): void {
  if (window.__jibuErrorReportingInstalled) return
  window.__jibuErrorReportingInstalled = true

  console.error = (...args: unknown[]) => {
    const message = args.map((value) => value instanceof Error ? clean(value, 1200) : typeof value === 'string' ? clean(value, 600) : '').filter(Boolean).join(' | ')
    if (message) reportClientError(message, 'console-error')
  }

  const previousOnError = window.onerror
  window.onerror = (message, sourceUrl, line, column, error) => {
    if (error) {
      reportClientError(error, 'window-error')
      if (typeof previousOnError === 'function') {
        try { previousOnError.call(window, message, sourceUrl, line, column, error) } catch { /* Keep the user console clear. */ }
      }
      return true
    }
    return typeof previousOnError === 'function'
      ? previousOnError.call(window, message, sourceUrl, line, column, error)
      : false
  }

  window.addEventListener('error', (event) => {
    if (!(event instanceof ErrorEvent) || !event.error) return
    reportClientError(event.error, 'window-error')
    event.preventDefault()
  })

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason, 'unhandled-rejection')
    event.preventDefault()
  })
}

declare global {
  interface Window { __jibuErrorReportingInstalled?: boolean }
}
