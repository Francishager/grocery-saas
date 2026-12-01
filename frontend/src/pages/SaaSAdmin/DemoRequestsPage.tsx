import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { appNotify } from '@/lib/appFeedback'
import { RefreshCw, ExternalLink, Mail, Phone, Search } from 'lucide-react'

type DemoRequest = { id: string; name: string; email: string; businessName: string; phone: string | null; businessType: string | null; message: string | null; status: 'new' | 'contacted' | 'scheduled' | 'closed'; emailStatus: string; createdAt: string }
const statuses = ['new', 'contacted', 'scheduled', 'closed'] as const
const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

export default function DemoRequestsPage() {
  const [requests, setRequests] = useState<DemoRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [saving, setSaving] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiFetch('/api/public/demo-requests')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not load demo requests.')
      setRequests(data.requests || [])
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load demo requests.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const update = async (request: DemoRequest, status: DemoRequest['status']) => {
    setSaving(request.id)
    try {
      const response = await apiFetch(`/api/public/demo-requests/${request.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update request.')
      setRequests(current => current.map(row => row.id === request.id ? { ...row, status } : row))
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not update request.') }
    finally { setSaving(null) }
  }
  const filtered = requests.filter(row => (filter === 'all' || row.status === filter) && `${row.name} ${row.email} ${row.businessName} ${row.businessType || ''}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-teal-700">Website leads</p><h1 className="mt-1 text-2xl font-semibold">Demo requests</h1><p className="mt-1 text-sm text-muted-foreground">Review inbound requests and track follow-up.</p></div><button className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button></header>
    <div className="flex flex-col gap-3 border-y py-3 sm:flex-row sm:items-center sm:justify-between"><label className="relative block sm:w-80"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm" placeholder="Search requests" value={query} onChange={event => setQuery(event.target.value)} /></label><select className="h-10 rounded-md border bg-background px-3 text-sm sm:w-48" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All statuses</option>{statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select></div>
    {loading ? <p className="py-12 text-center text-sm text-muted-foreground">Loading demo requests…</p> : filtered.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">No demo requests found.</p> : <div className="overflow-hidden rounded-md border"><div className="hidden grid-cols-[minmax(190px,1.2fr)_minmax(190px,1fr)_minmax(130px,.8fr)_145px_160px] gap-4 border-b bg-muted/50 px-4 py-3 text-xs font-semibold text-muted-foreground lg:grid"><span>Contact</span><span>Business</span><span>Received</span><span>Email notice</span><span>Status</span></div>{filtered.map(row => <article key={row.id} className="grid gap-4 border-b p-4 last:border-0 lg:grid-cols-[minmax(190px,1.2fr)_minmax(190px,1fr)_minmax(130px,.8fr)_145px_160px] lg:items-center">
      <div className="min-w-0"><strong className="block truncate text-sm">{row.name}</strong><a className="mt-1 flex items-center gap-1.5 break-all text-xs text-teal-700 hover:underline" href={`mailto:${row.email}`}><Mail className="h-3.5 w-3.5 shrink-0" />{row.email}</a>{row.phone && <a className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground hover:underline" href={`tel:${row.phone}`}><Phone className="h-3.5 w-3.5" />{row.phone}</a>}</div>
      <div className="min-w-0"><strong className="block truncate text-sm">{row.businessName}</strong><span className="text-xs text-muted-foreground">{row.businessType || 'Business type not specified'}</span>{row.message && <details className="mt-2"><summary className="cursor-pointer text-xs font-medium text-teal-700">Request details</summary><p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">{row.message}</p></details>}</div>
      <time className="text-xs text-muted-foreground" dateTime={row.createdAt}>{dateLabel(row.createdAt)}</time><div className="text-xs"><span className={row.emailStatus === 'sent' ? 'text-emerald-700' : 'text-amber-700'}>{row.emailStatus === 'sent' ? 'Copy sent' : 'Email needs review'}</span></div>
      <div className="flex items-center gap-2"><select aria-label={`Update status for ${row.businessName}`} disabled={saving === row.id} className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" value={row.status} onChange={event => void update(row, event.target.value as DemoRequest['status'])}>{statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select><a className="grid h-9 w-9 shrink-0 place-items-center rounded-md border hover:bg-muted" href={`mailto:${row.email}?subject=${encodeURIComponent('JibuSales demo for ' + row.businessName)}`} aria-label={`Email ${row.name}`}><ExternalLink className="h-4 w-4" /></a></div>
    </article>)}</div>}
  </section>
}
