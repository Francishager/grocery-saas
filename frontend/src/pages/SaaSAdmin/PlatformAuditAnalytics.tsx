import React, { useCallback, useEffect, useState } from 'react'
import {
  AreaChart, Area, BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, ComposedChart,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts'
import { apiFetch } from '../../lib/api'
import { Activity, Building2, Clock3, ShieldAlert, Users, Zap } from 'lucide-react'

interface DailyPoint {
  date: string; events: number; pageViews: number; activeMinutes: number
  interactions: number; users: number; tenants: number; logins: number; failedLogins: number; deletes: number; errors: number
}
interface AnalyticsData {
  meta: { days: number; sampledEvents: number; totalEvents: number; truncated: boolean; scoreRule: string; generatedAt: string }
  totals: { events: number; pageViews: number; activeMinutes: number; tenants: number; users: number }
  daily: DailyPoint[]
  heatmap: number[][]
  dayLabels: string[]
  actionMix: Array<{ category: string; count: number; share: number }>
  severity: Array<{ severity: string; count: number }>
  tenants: Array<{
    tenantId: string; tenantName: string; events: number; pageViews: number; activeMinutes: number
    interactions: number; users: number; featuresUsed: number; logins: number; failedLogins: number
    deletes: number; sensitiveActions: number; lastActiveAt: string | null; engagementScore: number; activityZScore: number
  }>
  features: Array<{ feature: string; events: number; activeMinutes: number; interactions: number; tenants: number; users: number; lastUsedAt: string | null }>
  users: Array<{ userId: string; userEmail: string; tenantId: string; tenantName: string; events: number; activeMinutes: number; lastActionAt: string | null; lastAction?: string }>
  anomalies: Array<{ tenantId: string; tenantName: string; kind: string; zScore?: number; events?: number; failedLogins?: number; sensitiveActions?: number }>
  authMetrics: { logins: number; failedLogins: number; uniqueUsers: number; failureRate: number; topFailedIps: Array<{ ip: string; count: number }> }
}

const ACTION_COLORS: Record<string, string> = {
  engagement: '#0d9488', creates: '#2563eb', updates: '#d97706', deletes: '#dc2626',
  signins: '#16a34a', failedSignins: '#ea580c', blockedSignins: '#9333ea', other: '#64748b',
}
const SEVERITY_COLORS: Record<string, string> = { info: '#0d9488', warning: '#d97706', error: '#dc2626', critical: '#7f1d1d' }
const PIE_COLORS = ['#0d9488', '#2563eb', '#d97706', '#dc2626', '#9333ea', '#0891b2', '#65a30d', '#db2777']

const actionLabel = (category: string) => ({
  engagement: 'Page engagement', creates: 'Creates', updates: 'Updates', deletes: 'Deletes',
  signins: 'Sign-ins', failedSignins: 'Failed sign-ins', blockedSignins: 'Blocked sign-ins', other: 'Other',
}[category] || category)

const anomalyLabel = (kind: string) => ({
  activity_spike: 'Activity spike', failed_login_surge: 'Failed-login surge', sensitive_action_volume: 'High sensitive-action volume',
}[kind] || kind.replace(/_/g, ' '))

const fmtDateTime = (value: string | null) => value ? new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Kampala', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(value)) : '—'

const Card: React.FC<{ title: string; subtitle?: string; children: React.ReactNode; className?: string }> = ({ title, subtitle, children, className = '' }) => (
  <div className={`rounded-md border bg-white p-4 ${className}`}>
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="text-sm font-semibold">{title}</h3>{subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}</div>
    </div>
    {children}
  </div>
)

export const PlatformAuditAnalytics: React.FC<{ days: number }> = ({ days }) => {
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const fetchAnalytics = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiFetch(`/api/platform/audit/analytics?days=${days}`)
      if (!response.ok) throw new Error('Unable to load analytics')
      setData(await response.json())
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load analytics')
    } finally {
      setLoading(false)
    }
  }, [days])

  useEffect(() => { void fetchAnalytics() }, [fetchAnalytics])

  if (loading && !data) return <div className="flex items-center justify-center rounded-md border bg-white p-10 text-sm text-gray-500">Computing analytics…</div>
  if (error) return <div role="status" className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
  if (!data) return null

  const maxHeat = Math.max(1, ...data.heatmap.flat())
  const dailyChart = data.daily.map(d => ({ ...d, label: d.date.slice(5) }))
  const tenantChart = data.tenants.slice(0, 12).map(t => ({ name: t.tenantName.length > 18 ? `${t.tenantName.slice(0, 17)}…` : t.tenantName, score: t.engagementScore, activeMinutes: t.activeMinutes, events: t.events }))

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { icon: Activity, label: 'Events', value: data.totals.events.toLocaleString() },
          { icon: Clock3, label: 'Active time', value: `${data.totals.activeMinutes.toLocaleString()}m` },
          { icon: Building2, label: 'Active businesses', value: data.totals.tenants.toLocaleString() },
          { icon: Users, label: 'Active users', value: data.totals.users.toLocaleString() },
          { icon: Zap, label: 'Sign-in failure rate', value: `${data.authMetrics.failureRate}%` },
          { icon: ShieldAlert, label: 'Flagged anomalies', value: data.anomalies.length.toLocaleString() },
        ].map(({ icon: Icon, label, value }) => (
          <div key={label} className="rounded-md border bg-white p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-gray-500"><Icon size={13} />{label}</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </section>
      {data.meta.truncated && <p className="text-xs text-amber-800">Analytics computed from the latest {data.meta.sampledEvents.toLocaleString()} of {data.meta.totalEvents.toLocaleString()} events.</p>}

      {/* Daily activity */}
      <Card title="Daily activity trend" subtitle={`${data.meta.days} days · events, engagement and active time`}>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={dailyChart} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
              <YAxis yAxisId="left" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="left" dataKey="events" name="Events" fill="#0d9488" radius={[3, 3, 0, 0]} />
              <Line yAxisId="right" dataKey="activeMinutes" name="Active minutes" stroke="#2563eb" strokeWidth={2} dot={false} />
              <Line yAxisId="left" dataKey="failedLogins" name="Failed sign-ins" stroke="#dc2626" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Action mix */}
        <Card title="Action mix" subtitle="Share of all recorded events">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.actionMix} dataKey="count" nameKey="category" innerRadius={45} outerRadius={75} paddingAngle={2}>
                    {data.actionMix.map(item => <Cell key={item.category} fill={ACTION_COLORS[item.category] || '#64748b'} />)}
                  </Pie>
                  <Tooltip formatter={(value: number, name: string) => [`${value.toLocaleString()} (${data.actionMix.find(a => actionLabel(a.category) === name || a.category === name)?.share ?? 0}%)`, actionLabel(name)]} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1.5">
              {data.actionMix.map(item => (
                <div key={item.category} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-gray-600"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: ACTION_COLORS[item.category] || '#64748b' }} />{actionLabel(item.category)}</span>
                  <span className="font-medium tabular-nums">{item.count.toLocaleString()} · {item.share}%</span>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Engagement heatmap */}
        <Card title="Activity heatmap" subtitle="Events by day of week and hour (UTC)">
          <div className="overflow-x-auto">
            <div className="min-w-[560px]">
              <div className="mb-1 grid grid-cols-[44px_repeat(24,1fr)] gap-[2px] text-[9px] text-gray-400">
                <span />{Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center">{h % 3 === 0 ? `${String(h).padStart(2, '0')}` : ''}</span>)}
              </div>
              {data.dayLabels.map((label, dow) => (
                <div key={label} className="mb-[2px] grid grid-cols-[44px_repeat(24,1fr)] gap-[2px] items-center">
                  <span className="text-[10px] text-gray-500">{label}</span>
                  {data.heatmap[dow].map((count, hour) => (
                    <div key={hour} title={`${label} ${String(hour).padStart(2, '0')}:00 — ${count.toLocaleString()} events`}
                      className="h-4 rounded-[2px]" style={{ background: count === 0 ? '#f3f4f6' : `rgba(13,148,136,${0.15 + 0.85 * (count / maxHeat)})` }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Tenant leaderboard */}
      <Card title="Business engagement leaderboard" subtitle={`Score: ${data.meta.scoreRule} · sorted by score`}>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={tenantChart} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 10 }} />
              <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10 }} />
              <Tooltip formatter={(value: number, name: string) => [name === 'score' ? `${value}/100` : value.toLocaleString(), name === 'score' ? 'Engagement score' : name === 'activeMinutes' ? 'Active minutes' : 'Events']} />
              <Bar dataKey="score" name="score" fill="#0d9488" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-xs">
            <thead><tr className="border-b text-left text-gray-500">
              <th className="py-1.5 pr-3 font-medium">Business</th><th className="py-1.5 pr-3 font-medium text-right">Score</th>
              <th className="py-1.5 pr-3 font-medium text-right">Events</th><th className="py-1.5 pr-3 font-medium text-right">Active</th>
              <th className="py-1.5 pr-3 font-medium text-right">Users</th><th className="py-1.5 pr-3 font-medium text-right">Features</th>
              <th className="py-1.5 pr-3 font-medium text-right">Failed logins</th><th className="py-1.5 pr-3 font-medium text-right">Deletes</th>
              <th className="py-1.5 font-medium text-right">Last active</th>
            </tr></thead>
            <tbody>
              {data.tenants.map(t => (
                <tr key={t.tenantId} className="border-b last:border-0 hover:bg-gray-50">
                  <td className="max-w-[180px] truncate py-1.5 pr-3 font-medium text-gray-800">{t.tenantName}</td>
                  <td className="py-1.5 pr-3 text-right"><span className={`inline-block rounded px-1.5 py-0.5 font-semibold tabular-nums ${t.engagementScore >= 60 ? 'bg-emerald-100 text-emerald-800' : t.engagementScore >= 30 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>{t.engagementScore}</span></td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.events.toLocaleString()}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.activeMinutes}m</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.users}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.featuresUsed}</td>
                  <td className={`py-1.5 pr-3 text-right tabular-nums ${t.failedLogins > 0 ? 'text-red-600 font-medium' : ''}`}>{t.failedLogins}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.deletes}</td>
                  <td className="py-1.5 text-right text-gray-500">{fmtDateTime(t.lastActiveAt)}</td>
                </tr>
              ))}
              {!data.tenants.length && <tr><td colSpan={9} className="py-4 text-center text-gray-500">No tenant activity in this window</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Feature adoption */}
        <Card title="Feature adoption" subtitle="Ranked by measured active time">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.features.slice(0, 12).map(f => ({ name: f.feature.length > 20 ? `${f.feature.slice(0, 19)}…` : f.feature, activeMinutes: f.activeMinutes, tenants: f.tenants }))} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="activeMinutes" name="Active minutes" fill="#2563eb" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 max-h-56 overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-2 font-medium">Feature</th><th className="py-1 pr-2 font-medium text-right">Active</th><th className="py-1 pr-2 font-medium text-right">Events</th><th className="py-1 pr-2 font-medium text-right">Businesses</th><th className="py-1 font-medium text-right">Last used</th></tr></thead>
              <tbody>
                {data.features.map(f => (
                  <tr key={f.feature} className="border-b last:border-0">
                    <td className="max-w-[160px] truncate py-1 pr-2 font-medium text-gray-700">{f.feature}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{f.activeMinutes}m</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{f.events.toLocaleString()}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{f.tenants}</td>
                    <td className="py-1 text-right text-gray-500">{fmtDateTime(f.lastUsedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Anomalies + auth */}
        <div className="space-y-4">
          <Card title="Detected anomalies" subtitle="Statistical outliers in the window">
            {!data.anomalies.length ? <p className="text-sm text-gray-500">No anomalies detected — activity looks normal.</p> : (
              <div className="space-y-2">
                {data.anomalies.slice(0, 12).map((a, i) => (
                  <div key={`${a.tenantId}-${a.kind}-${i}`} className="flex items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-amber-900">{anomalyLabel(a.kind)}</span>
                      <span className="ml-2 truncate text-amber-800">{a.tenantName}</span>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-amber-900">
                      {a.kind === 'activity_spike' ? `z=${a.zScore}` : a.kind === 'failed_login_surge' ? `${a.failedLogins} fails` : `${a.sensitiveActions} actions`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Authentication metrics" subtitle={`${data.meta.days} days`}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div><div className="text-[11px] text-gray-500">Successful sign-ins</div><div className="text-lg font-semibold tabular-nums">{data.authMetrics.logins.toLocaleString()}</div></div>
              <div><div className="text-[11px] text-gray-500">Failed sign-ins</div><div className="text-lg font-semibold tabular-nums text-red-600">{data.authMetrics.failedLogins.toLocaleString()}</div></div>
              <div><div className="text-[11px] text-gray-500">Failure rate</div><div className="text-lg font-semibold tabular-nums">{data.authMetrics.failureRate}%</div></div>
              <div><div className="text-[11px] text-gray-500">Unique users</div><div className="text-lg font-semibold tabular-nums">{data.authMetrics.uniqueUsers.toLocaleString()}</div></div>
            </div>
            {data.authMetrics.topFailedIps.length > 0 && (
              <div className="mt-3">
                <div className="mb-1 text-[11px] font-medium text-gray-500">Top IPs with failed sign-ins</div>
                <div className="space-y-1">
                  {data.authMetrics.topFailedIps.slice(0, 5).map(item => (
                    <div key={item.ip} className="flex justify-between text-xs"><code className="text-gray-600">{item.ip}</code><span className="tabular-nums text-red-600">{item.count}</span></div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Severity trend + top users */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Events by severity" subtitle="All recorded severities in window">
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.daily.map(d => ({ label: d.date.slice(5), errors: d.errors, deletes: d.deletes }))} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line dataKey="errors" name="Non-info events" stroke="#dc2626" strokeWidth={2} dot={false} />
                <Line dataKey="deletes" name="Deletes" stroke="#9333ea" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Most active users" subtitle="Top 20 by recorded events">
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-2 font-medium">User</th><th className="py-1 pr-2 font-medium">Business</th><th className="py-1 pr-2 font-medium text-right">Events</th><th className="py-1 pr-2 font-medium text-right">Active</th><th className="py-1 font-medium text-right">Last action</th></tr></thead>
              <tbody>
                {data.users.map(u => (
                  <tr key={u.userId || u.userEmail} className="border-b last:border-0">
                    <td className="max-w-[170px] truncate py-1 pr-2 font-medium text-gray-700">{u.userEmail || u.userId || 'system'}</td>
                    <td className="max-w-[120px] truncate py-1 pr-2 text-gray-500">{u.tenantName}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{u.events.toLocaleString()}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{u.activeMinutes}m</td>
                    <td className="py-1 text-right text-gray-500">{u.lastAction ? `${u.lastAction.replace(/_/g, ' ')} · ${fmtDateTime(u.lastActionAt)}` : '—'}</td>
                  </tr>
                ))}
                {!data.users.length && <tr><td colSpan={5} className="py-4 text-center text-gray-500">No user activity</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Engagement distribution */}
      <Card title="Engagement distribution" subtitle="How businesses cluster by score">
        {(() => {
          const buckets = [
            { label: 'Power users', test: (s: number) => s >= 70, cls: 'bg-emerald-50 border-emerald-200 text-emerald-800' },
            { label: 'Active', test: (s: number) => s >= 45 && s < 70, cls: 'bg-teal-50 border-teal-200 text-teal-800' },
            { label: 'Moderate', test: (s: number) => s >= 25 && s < 45, cls: 'bg-amber-50 border-amber-200 text-amber-800' },
            { label: 'Low', test: (s: number) => s >= 10 && s < 25, cls: 'bg-orange-50 border-orange-200 text-orange-800' },
            { label: 'Minimal', test: (s: number) => s >= 1 && s < 10, cls: 'bg-gray-50 border-gray-200 text-gray-600' },
            { label: 'Dormant', test: (s: number) => s === 0, cls: 'bg-red-50 border-red-200 text-red-700' },
          ]
          return (
            <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-3 lg:grid-cols-6">
              {buckets.map(bucket => {
                const count = data.tenants.filter(t => bucket.test(t.engagementScore)).length
                return (
                  <div key={bucket.label} className={`rounded-md border px-2 py-3 ${bucket.cls}`}>
                    <div className="text-xl font-bold tabular-nums">{count}</div>
                    <div className="mt-0.5">{bucket.label}</div>
                  </div>
                )
              })}
            </div>
          )
        })()}
      </Card>
    </div>
  )
}
