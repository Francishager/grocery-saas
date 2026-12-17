import { apiFetch } from '../../lib/api'
import { PlatformAuditAnalytics } from './PlatformAuditAnalytics'
import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Activity, Search, Loader2, RefreshCw, ChevronLeft, ChevronRight, Clock3, Eye, ShieldCheck, Server, Database, Gauge, CircleAlert, CheckCircle2, TrendingDown, TrendingUp, ExternalLink } from 'lucide-react'

interface AuditLog {
  id: string
  tenantId: string | null
  targetTenantId?: string | null
  businessId?: string | null
  tenantName: string
  actor?: string
  userEmail?: string
  subjectEmail?: string | null
  branchId?: string | null
  branchName?: string | null
  ip: string | null
  engagement: { activeMs: number; interactionCount: number; maxScrollDepth: number; kind: string } | null
  action: string
  model: string
  statusCode: number
  severity: string
  changes?: { source?: string; route?: string; summary?: string; stack?: string; method?: string; requestId?: string } | null
  createdAt: string
}

interface Pagination { page: number; limit: number; total: number; pages: number }
interface AuditInsights {
  totalEvents: number
  sampledEvents?: number
  byBranch: Array<{ tenantId: string; tenantName: string; branchId: string | null; branchName: string; eventCount: number; pageViews: number; activeMs: number; interactionCount: number; inferredEventCount: number }>
  byFeature: Array<{ feature: string; count: number; activeMs: number; interactionCount: number; maxScrollDepth: number }>
  byHour: Array<{ hour: number; count: number; pageViews: number; activeMs: number; interactionCount: number; topPages: Array<{ page: string; views: number }> }>
  byPage: Array<{ page: string; views: number }>
  byBusiness: Array<{ tenantId: string; tenantName: string; activeMs: number; interactionCount: number; features: Array<{ feature: string; count: number; activeMs: number; interactionCount: number; maxScrollDepth: number }> }>
  byUser: Array<{ userId: string; userEmail: string; actionCount: number; activeMs: number; lastAction: string; lastActionAt: string }>
  byAction: Array<{ action: string; count: number; severity: string }>
  bySeverity: Array<{ severity: string; count: number }>
  featureRankingRule: string
  truncated?: boolean
  refreshedAt: string
}

interface RuntimeHealth {
  sampledAt: string
  scope: string
  instanceId: string
  nodeVersion: string
  uptimeSeconds: number
  status: 'healthy' | 'degraded' | 'awaiting-traffic'
  database: { status: string; latencyMs: number | null }
  traffic: { requests: number; clientErrors: number; serverErrors: number; serverErrorRatePercent: number; averageMs: number; p95Ms: number; slowRoutes: Array<{ route: string; requests: number; averageMs: number; p95Ms: number }> }
  process: { rssMb: number; heapUsedMb: number; heapLimitMb: number; heapUsedPercent: number; eventLoopUtilizationPercent: number }
  alerts: Array<{ level: string; key: string; message: string }>
  limitations: string[]
}

interface RailwayStatus {
  status: 'operational' | 'degraded' | 'unavailable'
  description: string
  checkedAt: string
  stale: boolean
  incidents: Array<{ name: string; status: string; impact: string; updatedAt: string | null; components: string[] }>
  affectedComponents: Array<{ name: string; status: string }>
  scheduledMaintenances: Array<{ name: string; status: string; startsAt: string | null; endsAt: string | null }>
  sourceUrl: string
}

interface CloudflareStatus {
  status: 'operational' | 'degraded' | 'unavailable'
  description: string
  checkedAt: string
  stale: boolean
  incidents: Array<{ name: string; status: string; impact: string; updatedAt: string | null; components: string[] }>
  affectedComponents: Array<{ name: string; status: string }>
  scheduledMaintenances: Array<{ name: string; status: string; startsAt: string | null; endsAt: string | null }>
  frontend: { status: 'reachable' | 'unreachable'; httpStatus: number | null; latencyMs: number | null; url: string }
  sourceUrl: string
}

const emptyPagination: Pagination = { page: 1, limit: 25, total: 0, pages: 0 }

export const PlatformAuditPage: React.FC = () => {
  const navigate = useNavigate()
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [pagination, setPagination] = useState<Pagination>(emptyPagination)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [insights, setInsights] = useState<AuditInsights | null>(null)
  const [refreshedAt, setRefreshedAt] = useState('')
  const [page, setPage] = useState(1)
  const [insightDays, setInsightDays] = useState(30)
  const [view, setView] = useState<'live' | 'analytics'>('live')
  const [selectedHour, setSelectedHour] = useState<number | null>(null)
  const [filters, setFilters] = useState({ search: '', tenantId: '', branchId: '', action: '', model: '', severity: '', userId: '', from: '', to: '' })
  const [appliedFilters, setAppliedFilters] = useState({ search: '', tenantId: '', branchId: '', action: '', model: '', severity: '', userId: '', from: '', to: '' })
  const [runtimeHealth, setRuntimeHealth] = useState<RuntimeHealth | null>(null)
  const [runtimeError, setRuntimeError] = useState('')
  const [railwayStatus, setRailwayStatus] = useState<RailwayStatus | null>(null)
  const [cloudflareStatus, setCloudflareStatus] = useState<CloudflareStatus | null>(null)

  const fetchRuntimeHealth = useCallback(async () => {
    try {
      const response = await apiFetch('/api/platform/runtime-health')
      if (!response.ok) throw new Error('Unable to load platform health')
      setRuntimeHealth(await response.json())
      setRuntimeError('')
    } catch (err) {
      setRuntimeError(err instanceof Error ? err.message : 'Unable to load platform health')
    }
  }, [])

  const fetchRailwayStatus = useCallback(async () => {
    try {
      const response = await apiFetch('/api/platform/railway-status')
      if (!response.ok) throw new Error('Unable to load Railway platform status')
      setRailwayStatus(await response.json())
    } catch {
      setRailwayStatus(current => current || {
        status: 'unavailable', description: 'Railway status could not be checked right now.',
        checkedAt: new Date().toISOString(), stale: true, incidents: [], affectedComponents: [],
        scheduledMaintenances: [], sourceUrl: 'https://status.railway.com/',
      })
    }
  }, [])

  const fetchCloudflareStatus = useCallback(async () => {
    try {
      const response = await apiFetch('/api/platform/cloudflare-status')
      if (!response.ok) throw new Error('Unable to load Cloudflare status')
      setCloudflareStatus(await response.json())
    } catch {
      setCloudflareStatus(current => current || {
        status: 'unavailable', description: 'Cloudflare status could not be checked right now.',
        checkedAt: new Date().toISOString(), stale: true, incidents: [], affectedComponents: [],
        scheduledMaintenances: [], frontend: { status: 'unreachable', httpStatus: null, latencyMs: null, url: '' },
        sourceUrl: 'https://www.cloudflarestatus.com/',
      })
    }
  }, [])

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' })
      if (appliedFilters.search) params.set('search', appliedFilters.search)
      if (appliedFilters.tenantId) params.set('tenantId', appliedFilters.tenantId)
      if (appliedFilters.branchId) params.set('branchId', appliedFilters.branchId)
      if (appliedFilters.action) params.set('action', appliedFilters.action)
      if (appliedFilters.model) params.set('model', appliedFilters.model)
      if (appliedFilters.severity) params.set('severity', appliedFilters.severity)
      if (appliedFilters.userId) params.set('userId', appliedFilters.userId)
      if (appliedFilters.from) params.set('from', appliedFilters.from)
      if (appliedFilters.to) params.set('to', appliedFilters.to)

      const [response, insightsResponse] = await Promise.all([
        apiFetch(`/api/platform/audit?${params}`),
        apiFetch(`/api/platform/audit/insights?days=${insightDays}`),
      ])
      if (!response.ok) throw new Error('Unable to load platform activity')
      const data = await response.json()
      setLogs(Array.isArray(data?.logs) ? data.logs : [])
      setPagination(data?.pagination || emptyPagination)
      setRefreshedAt(data?.refreshedAt || '')
      if (insightsResponse.ok) setInsights(await insightsResponse.json())
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform activity')
    } finally {
      setLoading(false)
    }
  }, [page, appliedFilters, insightDays])

  useEffect(() => { void fetchLogs() }, [fetchLogs])
  useEffect(() => {
    void fetchRuntimeHealth()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchRuntimeHealth()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [fetchRuntimeHealth])
  useEffect(() => {
    void fetchRailwayStatus()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchRailwayStatus()
    }, 5 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [fetchRailwayStatus])
  useEffect(() => {
    void fetchCloudflareStatus()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchCloudflareStatus()
    }, 5 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [fetchCloudflareStatus])
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchLogs()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [fetchLogs])

  const handleSearch = () => {
    setPage(1)
    setAppliedFilters(filters)
  }

  const handleClear = () => {
    const cleared = { search: '', tenantId: '', branchId: '', action: '', model: '', severity: '', userId: '', from: '', to: '' }
    setFilters(cleared)
    setAppliedFilters(cleared)
    setPage(1)
  }

  const fmtDateTime = (value: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Kampala', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(new Date(value))
  const actionLabel = (action: string) => ({
    create: 'Created', update: 'Updated', delete: 'Deleted', view: 'Opened page', engagement: 'Active use', staff_account_created: 'Staff account created', user_account_created: 'User account created',
    create_sensitive: 'Created (sensitive)', update_sensitive: 'Updated (sensitive)', delete_sensitive: 'Deleted (sensitive)',
    login: 'Signed in', login_failed: 'Sign-in failed', login_requires_reset: 'Password reset required', login_blocked_subscription: 'Sign-in blocked · subscription', login_blocked_schedule: 'Sign-in blocked · schedule',
    client_error: 'Client-side error', server_error: 'API server error',
  }[action] || action.replace(/_/g, ' '))
  const mostUsed = insights?.byFeature?.[0]
  const hourValue = (item: AuditInsights['byHour'][number]) => item.pageViews
  const busiestHour = insights?.byHour?.reduce((best, item) => hourValue(item) > (best ? hourValue(best) : 0) ? item : best, null as AuditInsights['byHour'][number] | null)
  const selectedHourData = selectedHour == null ? null : insights?.byHour?.find(item => item.hour === selectedHour) || null
  const peakHourCount = busiestHour ? hourValue(busiestHour) : 0
  const peakHours = insights?.byHour?.filter(item => hourValue(item) === peakHourCount && peakHourCount > 0) || []
  const displayedHour = selectedHourData || busiestHour
  const hasFeatureTime = Boolean(insights?.byFeature?.some(item => item.activeMs > 0))
  const hasFeatureInteractions = Boolean(insights?.byFeature?.some(item => item.interactionCount > 0))
  const featureMetric = hasFeatureTime ? 'activeMs' : hasFeatureInteractions ? 'interactionCount' : 'count'
  const maxHourValue = Math.max(1, ...(insights?.byHour || []).map(hourValue))
  const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00–${String((hour + 1) % 24).padStart(2, '0')}:00`
  const formatDuration = (milliseconds: number) => {
    const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000)
    if (milliseconds === 0) return 'Not measured'
    if (totalSeconds === 0) return '<1s'
    if (totalSeconds >= 3600) return `${Math.floor(totalSeconds / 3600)}h ${Math.floor((totalSeconds % 3600) / 60)}m`
    if (totalSeconds >= 60) return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`
    return `${totalSeconds}s`
  }
  const hourMetricLabel = 'Page opens'
  const formatHourValue = (item: AuditInsights['byHour'][number]) => `${hourValue(item).toLocaleString()} page opens`
  const uptimeLabel = (seconds: number) => {
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    return [days ? `${days}d` : '', `${hours}h`, `${minutes}m`].filter(Boolean).join(' ')
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Activity size={24} /> Platform Audit</h1>
          <p className="mt-1 text-sm text-gray-500">Live operational activity and feature usage · Kampala time</p>
        </div>
        <div className="flex items-center gap-3">
          {refreshedAt && <span className="hidden text-xs text-gray-500 sm:inline">Updated {fmtDateTime(refreshedAt)}</span>}
          <button onClick={() => { void fetchLogs(); void fetchRuntimeHealth(); void fetchRailwayStatus(); void fetchCloudflareStatus() }} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-gray-50" title="Refresh activity and platform health">
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border bg-white p-1">
          {([['live', 'Live activity'], ['analytics', 'Analytics']] as const).map(([key, label]) => (
            <button key={key} onClick={() => setView(key)} className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${view === key ? 'bg-teal-700 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{label}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-gray-600">Include last
          <select value={insightDays} onChange={event => { setInsightDays(Number(event.target.value)); setSelectedHour(null) }} className="h-9 rounded-md border bg-white px-2 text-sm text-gray-900">
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
          </select>
        </label>
      </div>

      {view === 'analytics' ? <PlatformAuditAnalytics days={insightDays} /> : <>

      <section className="space-y-3" aria-label="Platform health and capacity">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="text-sm font-semibold">Platform health</h2><p className="mt-1 text-xs text-gray-500">API and database signals · refreshes every 15 seconds</p></div>
          {runtimeHealth && <div className="text-right text-[11px] text-gray-500">Instance {runtimeHealth.instanceId} · up {uptimeLabel(runtimeHealth.uptimeSeconds)} · Node {runtimeHealth.nodeVersion}</div>}
        </div>
        {runtimeError && <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{runtimeError}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Server size={15} /> API status</div>
            <div className={`mt-2 flex items-center gap-2 text-lg font-semibold ${runtimeHealth?.status === 'degraded' ? 'text-red-700' : runtimeHealth?.status === 'awaiting-traffic' ? 'text-amber-700' : 'text-emerald-700'}`}>{runtimeHealth ? runtimeHealth.status === 'degraded' ? <><CircleAlert size={17} /> Degraded</> : runtimeHealth.status === 'awaiting-traffic' ? 'Awaiting sample' : <><CheckCircle2 size={17} /> Healthy</> : 'Loading'}</div>
            <div className="mt-1 text-xs text-gray-500">{runtimeHealth?.traffic.requests.toLocaleString() ?? '—'} API requests in 5 min</div>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Gauge size={15} /> API latency · 5 min</div>
            <div className="mt-2 text-lg font-semibold tabular-nums">{runtimeHealth && runtimeHealth.traffic.requests >= 20 ? `${runtimeHealth.traffic.p95Ms} ms` : '—'}</div>
            <div className="mt-1 text-xs text-gray-500">p95 · average {runtimeHealth?.traffic.averageMs ?? '—'} ms</div>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Activity size={15} /> API 5xx rate · 5 min</div>
            <div className={`mt-2 text-lg font-semibold tabular-nums ${(runtimeHealth?.traffic.serverErrorRatePercent || 0) >= 2 ? 'text-red-700' : 'text-emerald-700'}`}>{runtimeHealth && runtimeHealth.traffic.requests >= 20 ? `${runtimeHealth.traffic.serverErrorRatePercent}%` : '—'}</div>
            <div className="mt-1 text-xs text-gray-500">{runtimeHealth?.traffic.serverErrors ?? '—'} server errors · {runtimeHealth?.traffic.clientErrors ?? '—'} client errors</div>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Database size={15} /> Database</div>
            <div className={`mt-2 text-lg font-semibold ${runtimeHealth?.database.status === 'connected' ? 'text-emerald-700' : 'text-red-700'}`}>{runtimeHealth?.database.status === 'connected' ? 'Connected' : runtimeHealth ? 'Unavailable' : 'Loading'}</div>
            <div className="mt-1 text-xs text-gray-500">Health query {runtimeHealth?.database.latencyMs == null ? '—' : `${runtimeHealth.database.latencyMs} ms`}</div>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Server size={15} /> Process memory</div>
            <div className="mt-2 text-lg font-semibold tabular-nums">{runtimeHealth ? `${runtimeHealth.process.heapUsedPercent}% heap` : '—'}</div>
            <div className="mt-1 text-xs text-gray-500">{runtimeHealth ? `${runtimeHealth.process.rssMb} MB RSS · ${runtimeHealth.process.heapUsedMb}/${runtimeHealth.process.heapLimitMb} MB heap` : 'Node.js process'}</div>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Server size={15} /> Railway platform</div>
            <div className={`mt-2 flex items-center gap-2 text-lg font-semibold ${railwayStatus?.status === 'degraded' ? 'text-red-700' : railwayStatus?.status === 'unavailable' ? 'text-amber-700' : 'text-emerald-700'}`}>
              {railwayStatus?.status === 'operational' ? <><CheckCircle2 size={17} /> Operational</> : railwayStatus?.status === 'degraded' ? <><CircleAlert size={17} /> Degraded</> : railwayStatus?.status === 'unavailable' ? 'Status unavailable' : 'Checking status'}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {railwayStatus?.incidents.length ? `${railwayStatus.incidents.length} active incident${railwayStatus.incidents.length === 1 ? '' : 's'}` : railwayStatus?.affectedComponents.length ? `${railwayStatus.affectedComponents.length} affected component${railwayStatus.affectedComponents.length === 1 ? '' : 's'}` : railwayStatus?.scheduledMaintenances.length ? `${railwayStatus.scheduledMaintenances.length} upcoming maintenance item${railwayStatus.scheduledMaintenances.length === 1 ? '' : 's'}` : railwayStatus?.description || 'Public platform status'}
              {railwayStatus?.stale ? ' · last known status' : ''}
            </div>
            {railwayStatus?.incidents.slice(0, 2).map((incident, index) => <div key={`${incident.name}-${index}`} className="mt-2 truncate text-xs text-gray-700" title={incident.name}>{incident.name}</div>)}
            {railwayStatus?.affectedComponents.slice(0, 2).map(component => <div key={component.name} className="mt-2 truncate text-xs text-amber-800" title={`${component.name}: ${component.status}`}>{component.name}: {component.status.replace(/_/g, ' ')}</div>)}
            <a href="https://status.railway.com/" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-teal-800 hover:underline">Railway status page <ExternalLink size={12} /></a>
          </div>
          <div className="rounded-md border bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-gray-500"><Server size={15} /> Cloudflare frontend</div>
            <div className={`mt-2 flex items-center gap-2 text-lg font-semibold ${cloudflareStatus?.status === 'degraded' ? 'text-red-700' : cloudflareStatus?.status === 'unavailable' ? 'text-amber-700' : 'text-emerald-700'}`}>
              {cloudflareStatus?.status === 'operational' ? <><CheckCircle2 size={17} /> Operational</> : cloudflareStatus?.status === 'degraded' ? <><CircleAlert size={17} /> Degraded</> : cloudflareStatus?.status === 'unavailable' ? 'Status unavailable' : 'Checking status'}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {cloudflareStatus?.frontend.status === 'reachable' ? `Frontend reachable · HTTP ${cloudflareStatus.frontend.httpStatus} · ${cloudflareStatus.frontend.latencyMs} ms` : cloudflareStatus?.frontend.status === 'unreachable' ? 'Frontend check failed' : cloudflareStatus?.description || 'Checking Cloudflare'}
              {cloudflareStatus?.stale ? ' · last known status' : ''}
            </div>
            {cloudflareStatus && (cloudflareStatus.incidents.length || cloudflareStatus.affectedComponents.length) ? <div className="mt-2 space-y-1 text-xs text-amber-800">
              {cloudflareStatus.incidents.slice(0, 2).map((incident, index) => <div key={`${incident.name}-${index}`} className="truncate" title={incident.name}>{incident.name}</div>)}
              {cloudflareStatus.affectedComponents.slice(0, 2).map(component => <div key={component.name} className="truncate" title={`${component.name}: ${component.status}`}>{component.name}: {component.status.replace(/_/g, ' ')}</div>)}
            </div> : <div className="mt-2 text-xs text-gray-500">{cloudflareStatus?.description || 'Cloudflare platform status'}</div>}
            <a href="https://www.cloudflarestatus.com/" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-teal-800 hover:underline">Cloudflare status page <ExternalLink size={12} /></a>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded-md border bg-white p-4">
            <h3 className="text-sm font-semibold">Signals</h3>
            {runtimeHealth?.alerts.length ? <ul className="mt-2 space-y-2">{runtimeHealth.alerts.map(alert => <li key={alert.key} className={`flex items-start gap-2 text-sm ${alert.level === 'critical' ? 'text-red-700' : 'text-amber-800'}`}><CircleAlert size={15} className="mt-0.5 shrink-0" /><span>{alert.message}</span></li>)}</ul> : runtimeHealth?.status === 'awaiting-traffic' ? <p className="mt-2 text-sm text-amber-800">Not enough requests yet to assess API latency and error rates. Database connectivity is still checked.</p> : <p className="mt-2 flex items-center gap-2 text-sm text-emerald-700"><TrendingUp size={15} /> No current warning thresholds exceeded.</p>}
            <p className="mt-3 text-[11px] text-gray-500">Event-loop utilization: {runtimeHealth ? `${runtimeHealth.process.eventLoopUtilizationPercent}% since process start` : '—'}</p>
          </div>
          <div className="rounded-md border bg-white p-4">
            <h3 className="text-sm font-semibold">Slowest route templates · p95</h3>
            {!runtimeHealth?.traffic.slowRoutes.length ? <p className="mt-2 text-sm text-gray-500">No API requests recorded in the last five minutes.</p> : <div className="mt-2 space-y-2">{runtimeHealth.traffic.slowRoutes.map(item => <div key={item.route} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-xs last:border-0 last:pb-0"><code className="min-w-0 break-all text-gray-700">{item.route}</code><span className="shrink-0 tabular-nums text-gray-600">{item.p95Ms} ms · {item.requests} req</span></div>)}</div>}
          </div>
        </div>
        {runtimeHealth?.limitations.map((limitation, index) => <p key={index} className="flex items-start gap-2 text-[11px] text-gray-500"><TrendingDown size={13} className="mt-px shrink-0" />{limitation}</p>)}
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Platform usage overview">
        <div className="rounded-md border bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><Activity size={15} /> Recorded events · {insightDays} days</div>
          <div className="mt-2 text-2xl font-semibold tabular-nums">{insights?.totalEvents?.toLocaleString() ?? '—'}</div>
          {insights?.truncated && <p className="mt-1 text-xs text-amber-800">Usage breakdown uses the latest {insights.sampledEvents?.toLocaleString()} events.</p>}
        </div>
        <div className="rounded-md border bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><Eye size={15} /> Most-used feature · {insightDays} days</div>
          <div className="mt-2 text-lg font-semibold">{mostUsed?.feature || 'No usage yet'}</div>
          {mostUsed && <div className="text-xs text-gray-500">{formatDuration(mostUsed.activeMs)} active · {mostUsed.interactionCount.toLocaleString()} interactions</div>}
        </div>
        <button type="button" disabled={!peakHourCount} onClick={() => { if (!busiestHour || !peakHourCount) return; setSelectedHour(busiestHour.hour); document.getElementById('platform-usage-by-hour')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} className="rounded-md border bg-white p-4 text-left transition-colors hover:bg-teal-50 disabled:cursor-default disabled:hover:bg-white">
          <div className="flex items-center gap-2 text-xs text-gray-500"><Clock3 size={15} /> Busiest hour · {hourMetricLabel} · Kampala · {insightDays} days</div>
          <div className="mt-2 text-lg font-semibold">{peakHours.length > 1 ? `${peakHours.length} tied peak hours` : peakHourCount ? hourLabel(busiestHour!.hour) : 'No tracked activity yet'}</div>
          {peakHourCount > 0 && <div className="text-xs text-gray-500">{formatHourValue(busiestHour!)}{peakHours.length > 1 ? ` in each peak hour (${peakHours.map(item => hourLabel(item.hour).slice(0, 5)).join(', ')})` : ''}</div>}
          {busiestHour?.topPages?.length ? <div className="mt-2 space-y-1 text-xs text-gray-600">{busiestHour.topPages.slice(0, 3).map(item => <div key={item.page} className="flex justify-between gap-3"><span className="truncate">{item.page}</span><span className="shrink-0 tabular-nums">{item.views} opens</span></div>)}</div> : null}
          {peakHourCount > 0 && <div className="mt-1 text-[11px] text-teal-800">Open this hour in the chart</div>}
        </button>
      </section>

      <section className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3" aria-label="User and action analytics">
        <div className="rounded-md border bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Top users by activity</h2>
            <span className="text-xs text-gray-500">{insightDays} days</span>
          </div>
          <div className="space-y-2">
            {(insights?.byUser || []).slice(0, 5).map((user, index) => (
              <div key={user.userId} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-gray-700">{index + 1}.</span>
                  <span className="text-gray-600 truncate max-w-[150px]">{user.userEmail}</span>
                </div>
                <span className="font-medium tabular-nums">{user.actionCount.toLocaleString()} actions</span>
              </div>
            ))}
            {!insights?.byUser?.length && <p className="text-xs text-gray-500">No user activity recorded</p>}
          </div>
        </div>
        <div className="rounded-md border bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Actions by type</h2>
            <span className="text-xs text-gray-500">{insightDays} days</span>
          </div>
          <div className="space-y-2">
            {(insights?.byAction || []).slice(0, 5).map((action) => (
              <div key={action.action} className="flex items-center justify-between text-xs">
                <span className="text-gray-600">{actionLabel(action.action)}</span>
                <span className={`font-medium tabular-nums ${action.severity === 'critical' ? 'text-red-700' : action.severity === 'warning' ? 'text-amber-700' : 'text-gray-700'}`}>{action.count.toLocaleString()}</span>
              </div>
            ))}
            {!insights?.byAction?.length && <p className="text-xs text-gray-500">No actions recorded</p>}
          </div>
        </div>
        <div className="rounded-md border bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Events by severity</h2>
            <span className="text-xs text-gray-500">{insightDays} days</span>
          </div>
          <div className="space-y-2">
            {(insights?.bySeverity || []).map((severity) => (
              <div key={severity.severity} className="flex items-center justify-between text-xs">
                <span className={`font-medium ${severity.severity === 'critical' ? 'text-red-700' : severity.severity === 'warning' ? 'text-amber-700' : 'text-gray-700'}`}>{severity.severity}</span>
                <span className="font-medium tabular-nums">{severity.count.toLocaleString()}</span>
              </div>
            ))}
            {!insights?.bySeverity?.length && <p className="text-xs text-gray-500">No severity data</p>}
          </div>
        </div>
      </section>

      <section className="rounded-md border bg-white p-4" aria-label="Branch activity summary">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="text-sm font-semibold">Activity by business branch</h2><p className="mt-1 text-xs text-gray-500">Missing branch IDs are matched to the actor’s primary or sole assigned branch when possible.</p></div>
          {insights?.truncated && <span className="text-xs text-amber-800">Latest {insights.sampledEvents?.toLocaleString()} events only</span>}
        </div>
        {!insights?.byBranch?.length ? <p className="text-sm text-gray-500">No business activity recorded in this period.</p> : <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left">
            <thead className="border-b text-xs text-gray-500"><tr><th className="py-2 pr-3 font-medium">Business</th><th className="py-2 pr-3 font-medium">Branch</th><th className="py-2 pr-3 text-right font-medium">Events</th><th className="py-2 pr-3 text-right font-medium">Page opens</th><th className="py-2 text-right font-medium">Active time</th></tr></thead>
            <tbody className="divide-y">{insights.byBranch.slice(0, 100).map(item => <tr key={`${item.tenantId}-${item.branchId || 'unassigned'}`}>
              <td className="py-2 pr-3 text-sm">{item.tenantName}</td>
              <td className="py-2 pr-3 text-sm">{item.branchName}{item.branchId && <span className="ml-2 font-mono text-[10px] text-gray-500">{item.branchId}</span>}{item.inferredEventCount > 0 && <div className="text-[10px] text-gray-500">{item.inferredEventCount.toLocaleString()} matched to actor’s assigned branch</div>}</td>
              <td className="py-2 pr-3 text-right text-sm tabular-nums">{item.eventCount.toLocaleString()}</td>
              <td className="py-2 pr-3 text-right text-sm tabular-nums">{item.pageViews.toLocaleString()}</td>
              <td className="py-2 text-right text-sm tabular-nums">{formatDuration(item.activeMs)}</td>
            </tr>)}</tbody>
          </table>
          {insights.byBranch.length > 100 && <p className="mt-2 text-xs text-gray-500">Showing the 100 most active business-branch pairs.</p>}
        </div>}
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Feature usage analysis">
        <div className="rounded-md border bg-white p-4">
          <h2 className="text-sm font-semibold">Most-used features</h2>
          <p className="mb-3 mt-1 text-xs text-gray-500">{insights?.featureRankingRule || 'All features, including Dashboard, rank by active time; interactions and distinct business-user-days break ties.'}</p>
          {!insights?.byBusiness?.length ? <p className="text-sm text-gray-500">No business feature activity recorded yet.</p> : <div className="max-h-[420px] space-y-4 overflow-y-auto pr-1">
            {insights.byBusiness.map(business => {
              const maxBusinessFeature = Math.max(1, ...business.features.map(item => featureMetric === 'activeMs' ? item.activeMs : featureMetric === 'interactionCount' ? item.interactionCount : item.count))
              return <div key={business.tenantId} className="border-b pb-3 last:border-0 last:pb-0">
                <div className="mb-2 flex items-center justify-between gap-3"><button type="button" onClick={() => navigate(`/saas/businesses/${business.tenantId}`)} className="truncate text-left text-sm font-medium text-blue-700 hover:underline">{business.tenantName}</button><span className="shrink-0 text-[11px] text-gray-500">{formatDuration(business.activeMs)} active</span></div>
                <div className="space-y-2">{business.features.map(item => {
                  const value = featureMetric === 'activeMs' ? item.activeMs : featureMetric === 'interactionCount' ? item.interactionCount : item.count
                  return <div key={`${business.tenantId}-${item.feature}`}>
                    <div className="mb-1 flex justify-between gap-3 text-xs"><span className="truncate">{item.feature}</span><span className="tabular-nums text-gray-500">{featureMetric === 'activeMs' ? formatDuration(item.activeMs) : featureMetric === 'interactionCount' ? `${item.interactionCount} interactions` : `${item.count} active days`}</span></div>
                    <div className="h-1.5 overflow-hidden rounded bg-gray-100"><div className="h-full bg-teal-600" style={{ width: `${Math.max(3, value / maxBusinessFeature * 100)}%` }} /></div>
                  </div>
                })}</div>
              </div>
            })}
          </div>}
        </div>
        <div id="platform-usage-by-hour" className="rounded-md border bg-white p-4">
          <div className="mb-1 flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-sm font-semibold">Usage by hour · Kampala</h2><p className="mt-1 text-xs text-gray-500">Page opens · automatically refreshes every 15 seconds · {insightDays}-day window</p></div>{insights?.truncated && <span className="text-xs text-amber-700">Showing a capped sample</span>}</div>
          <div className="flex h-32 items-end gap-1" aria-label="Interactive activity counts by hour in Kampala time">
            {(insights?.byHour || Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0, pageViews: 0, activeMs: 0, interactionCount: 0, topPages: [] }))).map(item => <button key={item.hour} type="button" aria-label={`${hourLabel(item.hour)}: ${formatHourValue(item)}`} aria-pressed={selectedHour === item.hour} className="flex h-full min-w-0 flex-1 items-end rounded-t-sm px-px outline-none hover:bg-teal-50 focus-visible:ring-2 focus-visible:ring-teal-700" title={`${hourLabel(item.hour)} · ${formatHourValue(item)}`} onClick={() => setSelectedHour(selectedHour === item.hour ? null : item.hour)}>
              <span className={`w-full rounded-t-sm transition-colors ${selectedHour === item.hour ? 'bg-amber-500' : hourValue(item) === peakHourCount && peakHourCount > 0 ? 'bg-teal-800' : 'bg-teal-600/80'}`} style={{ height: `${hourValue(item) ? Math.max(5, hourValue(item) / maxHourValue * 100) : 2}%` }} />
            </button>)}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-gray-500"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>
          <div aria-live="polite" className="mt-3 border-t pt-3 text-sm">{displayedHour ? <><div><span className="font-semibold">{hourLabel(displayedHour.hour)}</span><span className="ml-2 tabular-nums text-gray-600">{formatHourValue(displayedHour)}</span>{hourValue(displayedHour) === peakHourCount && peakHourCount > 0 && <span className="ml-2 text-xs font-medium text-teal-800">Peak for this window</span>}</div>
            {displayedHour.topPages.length ? <div className="mt-2"><p className="text-xs font-medium text-gray-600">Pages opened in this hour</p><div className="mt-1 flex flex-wrap gap-2">{displayedHour.topPages.map(item => <span key={item.page} className="rounded border bg-gray-50 px-2 py-1 text-xs text-gray-700">{item.page} <span className="ml-1 font-semibold tabular-nums">{item.views}</span></span>)}</div></div> : <p className="mt-1 text-xs text-gray-500">No page opens recorded in this hour.</p>}
          </> : <span className="text-xs text-gray-500">No tracked activity in this period for this measure.</span>}</div>
        </div>
      </section>

      <section className="rounded-md border bg-white p-4" aria-label="Activity filters">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <label className="text-xs font-medium text-gray-500">Search
            <input value={filters.search} onChange={e => setFilters(p => ({ ...p, search: e.target.value }))} onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Business, email, IP, feature, action" className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">Tenant ID
            <input value={filters.tenantId} onChange={e => setFilters(p => ({ ...p, tenantId: e.target.value }))} onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Filter by tenant ID" className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">Branch ID
            <input value={filters.branchId} onChange={e => setFilters(p => ({ ...p, branchId: e.target.value }))} onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Filter by branch ID" className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">User ID
            <input value={filters.userId} onChange={e => setFilters(p => ({ ...p, userId: e.target.value }))} onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Filter by user ID" className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">Action
            <select value={filters.action} onChange={e => setFilters(p => ({ ...p, action: e.target.value }))} className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900">
              <option value="">All actions</option><option value="create">Create</option><option value="update">Update</option><option value="delete">Delete</option><option value="view">Feature view</option><option value="engagement">Active use</option><option value="login">Sign-in events</option><option value="logout">Sign-out events</option>
            </select>
          </label>
          <label className="text-xs font-medium text-gray-500">Model / feature
            <input value={filters.model} onChange={e => setFilters(p => ({ ...p, model: e.target.value }))} onKeyDown={e => e.key === 'Enter' && handleSearch()} placeholder="Sales, Inventory, HR..." className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">Severity
            <select value={filters.severity} onChange={e => setFilters(p => ({ ...p, severity: e.target.value }))} className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900">
              <option value="">All severities</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option>
            </select>
          </label>
          <label className="text-xs font-medium text-gray-500">From date
            <input type="date" value={filters.from} onChange={e => setFilters(p => ({ ...p, from: e.target.value }))} className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
          <label className="text-xs font-medium text-gray-500">To date
            <input type="date" value={filters.to} onChange={e => setFilters(p => ({ ...p, to: e.target.value }))} className="mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-900" />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button onClick={handleSearch} className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"><Search size={15} /> Search</button>
          <button onClick={handleClear} className="rounded-md border px-4 py-2 text-sm hover:bg-gray-50">Clear</button>
        </div>
      </section>

      <section className="overflow-hidden rounded-md border bg-white" aria-label="Live activity feed">
        {loading ? <div className="flex items-center justify-center py-12"><Loader2 className="h-7 w-7 animate-spin text-blue-600" /></div> : error ? <div className="p-8 text-center text-sm text-red-700">{error}</div> : <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px]">
              <thead className="border-b bg-gray-50 text-left">
                <tr><th className="px-4 py-3 text-xs font-medium text-gray-500">Business</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Action</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Model / feature</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Actor</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Affected user / branch</th><th className="px-4 py-3 text-xs font-medium text-gray-500">IP address</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Engagement</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Outcome</th><th className="px-4 py-3 text-xs font-medium text-gray-500">Date & time</th></tr>
              </thead>
              <tbody className="divide-y">
                {!logs.length ? <tr><td colSpan={9} className="py-8 text-center text-sm text-gray-500">No activity found for these filters</td></tr> : logs.map(log => <tr key={log.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">{(log.businessId || log.targetTenantId || log.tenantId) && (log.businessId || log.targetTenantId || log.tenantId) !== 'platform' ? <button onClick={() => navigate(`/saas/businesses/${log.businessId || log.targetTenantId || log.tenantId}`)} className="text-left text-sm text-blue-700 hover:underline">{log.tenantName}</button> : <span className="text-sm">{log.tenantName}</span>}</td>
                  <td className="px-4 py-3"><span className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-800">{actionLabel(log.action)}</span></td>
                  <td className="px-4 py-3 text-sm text-gray-700">
                    {log.model || 'Other'}
                    {(log.changes?.summary || log.changes?.route || log.changes?.requestId || log.changes?.stack) && <details className="mt-1 max-w-sm text-xs text-gray-600">
                      <summary className="cursor-pointer text-blue-700">Error details</summary>
                      {log.changes.summary && <p className="mt-1 break-words">{log.changes.summary}</p>}
                      {log.changes.route && <p className="mt-1 font-mono">{log.changes.method ? `${log.changes.method} ` : ''}{log.changes.route}</p>}
                      {log.changes.requestId && <p className="mt-1">Request ID: <span className="font-mono">{log.changes.requestId}</span></p>}
                      {log.changes.stack && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-50 p-2 font-mono">{log.changes.stack}</pre>}
                    </details>}
                  </td>
                  <td className="max-w-[220px] break-all px-4 py-3 text-sm text-gray-700">{log.userEmail || log.actor || (log.action === 'login_failed' ? 'Unidentified sign-in attempt' : 'Email not captured')}</td>
                  <td className="max-w-[240px] break-all px-4 py-3 text-sm text-gray-700">{log.subjectEmail || log.branchName || log.branchId ? <><div>{log.subjectEmail || '—'}</div>{(log.branchName || log.branchId) && <div className="mt-0.5 text-xs text-gray-500">{log.branchName || 'Branch'}{log.branchId ? ` · ${log.branchId}` : ''}</div>}</> : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-gray-700">{log.ip || 'IP not captured'}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{log.engagement ? <span>{formatDuration(log.engagement.activeMs)} active · {log.engagement.interactionCount.toLocaleString()} interactions · {log.engagement.maxScrollDepth}% scroll</span> : '—'}</td>
                  <td className="px-4 py-3"><span className={`inline-flex items-center gap-1 text-xs ${log.statusCode >= 400 ? 'text-red-700' : 'text-emerald-700'}`}><ShieldCheck size={13} />{log.statusCode >= 400 ? `Failed (${log.statusCode})` : 'Success'}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm tabular-nums text-gray-500">{fmtDateTime(log.createdAt)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
          {pagination.pages > 1 && <div className="flex items-center justify-between border-t px-4 py-3">
            <span className="text-xs text-gray-500">Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}</span>
            <div className="flex items-center gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="rounded-md border p-1.5 disabled:opacity-40" aria-label="Previous page"><ChevronLeft size={16} /></button>
              <span className="text-xs text-gray-500">Page {pagination.page} of {pagination.pages}</span>
              <button onClick={() => setPage(p => Math.min(pagination.pages, p + 1))} disabled={page === pagination.pages} className="rounded-md border p-1.5 disabled:opacity-40" aria-label="Next page"><ChevronRight size={16} /></button>
            </div>
          </div>}
        </>}
      </section>
      </>}
    </div>
  )
}

export default PlatformAuditPage
