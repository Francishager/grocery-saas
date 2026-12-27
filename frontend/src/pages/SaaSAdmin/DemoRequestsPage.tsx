import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { appNotify } from '@/lib/appFeedback'
import { RefreshCw, Mail, Phone, Search, Send, X } from 'lucide-react'

type DemoRequest = { id: string; name: string; email: string; businessName: string; phone: string | null; businessType: string | null; message: string | null; status: 'new' | 'contacted' | 'scheduled' | 'closed'; emailStatus: string; notes: string | null; lastEmailedAt: string | null; emailCount: number; createdAt: string }
type SentEmail = { id: string; subject: string; body: string; status: string; error: string | null; createdAt: string }
const statuses = ['new', 'contacted', 'scheduled', 'closed'] as const
const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

const emailTemplate = (row: DemoRequest) => ({
  subject: `Your JibuSales demo for ${row.businessName}`,
  body: `Hi ${row.name.split(' ')[0]},\n\nThanks for requesting a JibuSales demo for ${row.businessName}. I'd love to show you how the platform can fit your workflow.\n\nWould you be available for a short call this week?\n\nWarm regards,\nThe JibuSales team`,
})

export default function DemoRequestsPage() {
  const [requests, setRequests] = useState<DemoRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [saving, setSaving] = useState<string | null>(null)
  const [compose, setCompose] = useState<{ row: DemoRequest; subject: string; body: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [history, setHistory] = useState<Record<string, SentEmail[]>>({})
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({})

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

  const update = async (request: DemoRequest, patch: { status?: DemoRequest['status']; notes?: string | null }) => {
    setSaving(request.id)
    try {
      const response = await apiFetch(`/api/public/demo-requests/${request.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update request.')
      setRequests(current => current.map(row => row.id === request.id ? { ...row, ...data.request, notes: data.request?.notes ?? row.notes } : row))
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not update request.') }
    finally { setSaving(null) }
  }

  const loadHistory = async (id: string) => {
    if (history[id]) return
    try {
      const response = await apiFetch(`/api/public/demo-requests/${id}/emails`)
      const data = await response.json().catch(() => ({}))
      if (response.ok) setHistory(h => ({ ...h, [id]: data.emails || [] }))
    } catch { /* history is best-effort */ }
  }

  const sendEmail = async () => {
    if (!compose) return
    setSending(true)
    try {
      const response = await apiFetch(`/api/public/demo-requests/${compose.row.id}/email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: compose.subject, body: compose.body }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not send email.')
      appNotify('Email sent to ' + compose.row.email)
      setHistory(h => ({ ...h, [compose.row.id]: [{ id: data.email?.id || '', subject: compose.subject, body: compose.body, status: 'sent', error: null, createdAt: new Date().toISOString() }, ...(h[compose.row.id] || [])] }))
      setRequests(current => current.map(row => row.id === compose.row.id ? { ...row, status: row.status === 'new' ? 'contacted' : row.status, lastEmailedAt: new Date().toISOString(), emailCount: (row.emailCount || 0) + 1 } : row))
      setCompose(null)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not send email.') }
    finally { setSending(false) }
  }

  const filtered = requests.filter(row => (filter === 'all' || row.status === filter) && `${row.name} ${row.email} ${row.businessName} ${row.businessType || ''}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-teal-700">Website leads</p><h1 className="mt-1 text-2xl font-semibold">Demo requests</h1><p className="mt-1 text-sm text-muted-foreground">Review inbound prospects, email them and track follow-up.</p></div><button className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button></header>
    <div className="flex flex-col gap-3 border-y py-3 sm:flex-row sm:items-center sm:justify-between"><label className="relative block sm:w-80"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm" placeholder="Search prospects" value={query} onChange={event => setQuery(event.target.value)} /></label><select className="h-10 rounded-md border bg-background px-3 text-sm sm:w-48" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All statuses</option>{statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select></div>
    {loading ? <p className="py-12 text-center text-sm text-muted-foreground">Loading demo requests…</p> : filtered.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">No demo requests found.</p> : <div className="overflow-hidden rounded-md border"><div className="hidden grid-cols-[minmax(190px,1.2fr)_minmax(190px,1fr)_minmax(130px,.8fr)_145px_210px] gap-4 border-b bg-muted/50 px-4 py-3 text-xs font-semibold text-muted-foreground lg:grid"><span>Contact</span><span>Business</span><span>Received</span><span>Last contact</span><span>Status</span></div>{filtered.map(row => <article key={row.id} className="grid gap-4 border-b p-4 last:border-0 lg:grid-cols-[minmax(190px,1.2fr)_minmax(190px,1fr)_minmax(130px,.8fr)_145px_210px] lg:items-center">
      <div className="min-w-0"><strong className="block truncate text-sm">{row.name}</strong><a className="mt-1 flex items-center gap-1.5 break-all text-xs text-teal-700 hover:underline" href={`mailto:${row.email}`}><Mail className="h-3.5 w-3.5 shrink-0" />{row.email}</a>{row.phone && <a className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground hover:underline" href={`tel:${row.phone}`}><Phone className="h-3.5 w-3.5" />{row.phone}</a>}</div>
      <div className="min-w-0"><strong className="block truncate text-sm">{row.businessName}</strong><span className="text-xs text-muted-foreground">{row.businessType || 'Business type not specified'}</span>{row.message && <details className="mt-2" onToggle={event => { if ((event.target as HTMLDetailsElement).open) void loadHistory(row.id) }}><summary className="cursor-pointer text-xs font-medium text-teal-700">Request details &amp; notes</summary><p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">{row.message || 'No message provided.'}</p>{row.notes && <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-teal-800"><strong>Notes:</strong> {row.notes}</p>}<div className="mt-2"><textarea className="min-h-16 w-full rounded-md border bg-background px-2 py-1.5 text-xs" placeholder="Add a note…" value={notesDraft[row.id] ?? row.notes ?? ''} onChange={event => setNotesDraft(d => ({ ...d, [row.id]: event.target.value }))} /><button className="mt-1 h-8 rounded-md border bg-background px-2 text-xs font-medium hover:bg-muted" disabled={saving === row.id} onClick={() => { const notes = notesDraft[row.id] ?? ''; void update(row, { notes: notes || null }).then(() => setNotesDraft(d => { const n = { ...d }; delete n[row.id]; return n })) }}>Save note</button></div>{(history[row.id] || []).length > 0 && <div className="mt-3 space-y-1.5 border-t pt-2">{history[row.id].map(email => <div key={email.id} className="text-xs"><span className={email.status === 'sent' ? 'font-medium text-emerald-700' : 'font-medium text-red-600'}>{email.status === 'sent' ? 'Sent' : 'Failed'}</span> · {dateLabel(email.createdAt)} · {email.subject}</div>)}</div>}</details>}</div>
      <time className="text-xs text-muted-foreground" dateTime={row.createdAt}>{dateLabel(row.createdAt)}</time><div className="text-xs"><span className={row.emailStatus === 'sent' ? 'text-emerald-700' : 'text-amber-700'}>{row.lastEmailedAt ? `Emailed ${dateLabel(row.lastEmailedAt)}` : row.emailStatus === 'sent' ? 'Copy sent' : 'Email needs review'}</span>{row.emailCount > 0 && <span className="ml-1 text-muted-foreground">· {row.emailCount} sent</span>}</div>
      <div className="flex items-center gap-2"><select aria-label={`Update status for ${row.businessName}`} disabled={saving === row.id} className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" value={row.status} onChange={event => void update(row, { status: event.target.value as DemoRequest['status'] })}>{statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select><button className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-teal-700 text-white hover:bg-teal-800" onClick={() => { const t = emailTemplate(row); setCompose({ row, ...t }) }} aria-label={`Email ${row.name}`} title="Send email"><Send className="h-4 w-4" /></button></div>
    </article>)}</div>}

    {compose && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !sending && setCompose(null)}><div className="w-full max-w-lg rounded-lg bg-background p-5 shadow-xl" onClick={event => event.stopPropagation()}>
      <div className="mb-4 flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Email {compose.row.name}</h2><p className="text-sm text-muted-foreground">To: {compose.row.email} · {compose.row.businessName}</p></div><button className="rounded-md p-1 hover:bg-muted" onClick={() => setCompose(null)} disabled={sending} aria-label="Close"><X className="h-4 w-4" /></button></div>
      <div className="space-y-3">
        <input className="h-10 w-full rounded-md border bg-background px-3 text-sm" placeholder="Subject" value={compose.subject} onChange={event => setCompose(c => c && { ...c, subject: event.target.value })} />
        <textarea className="min-h-48 w-full rounded-md border bg-background px-3 py-2 text-sm" placeholder="Message…" value={compose.body} onChange={event => setCompose(c => c && { ...c, body: event.target.value })} />
        <p className="text-xs text-muted-foreground">Sent from the JibuSales mail system with an unsubscribe footer. The email is logged on this prospect's record.</p>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="h-10 rounded-md border bg-background px-4 text-sm font-medium hover:bg-muted" onClick={() => setCompose(null)} disabled={sending}>Cancel</button><button className="inline-flex h-10 items-center gap-2 rounded-md bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60" onClick={() => void sendEmail()} disabled={sending || !compose.subject.trim() || !compose.body.trim()}>{sending ? 'Sending…' : 'Send email'}</button></div>
    </div></div>}
  </section>
}
