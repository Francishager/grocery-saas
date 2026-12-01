import { FormEvent, useCallback, useEffect, useState } from 'react'
import { BarChart3, ImagePlus, Megaphone, Pencil, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appConfirm, appNotify } from '@/lib/appFeedback'

type Announcement = { id: string; title: string; message: string; imageUrl: string | null; ctaLabel: string | null; ctaPath: string | null; targetPaths: string[]; active: boolean; startsAt: string | null; endsAt: string | null; frequencyHours: number }
type VisitAnalytics = { total: number; today: number; byPage: Array<{ path: string; views: number }>; byDay: Array<{ date: string; views: number }>; windowDays: number; metric: string }
type HeroSlide = { slot: number; eyebrow: string; title: string; description: string; imageUrl: string }
type FormState = { title: string; message: string; imageUrl: string; ctaLabel: string; ctaPath: string; targetPaths: string; active: boolean; startsAt: string; endsAt: string; frequencyHours: number }
const emptyForm: FormState = { title: '', message: '', imageUrl: '', ctaLabel: '', ctaPath: '', targetPaths: '*', active: false, startsAt: '', endsAt: '', frequencyHours: 24 }
const toLocalInput = (value: string | null) => value ? new Date(value).toISOString().slice(0, 16) : ''

export default function PublicWebsiteToolsPage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [analytics, setAnalytics] = useState<VisitAnalytics | null>(null)
  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>([])
  const [heroBusy, setHeroBusy] = useState<number | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [popupResponse, visitResponse, heroResponse] = await Promise.all([apiFetch('/api/public/announcements/manage'), apiFetch('/api/public/analytics/visits'), apiFetch('/api/public/hero-slides/manage')])
      const popupData = await popupResponse.json().catch(() => ({}))
      const visitData = await visitResponse.json().catch(() => ({}))
      const heroData = await heroResponse.json().catch(() => ({}))
      if (!popupResponse.ok) throw new Error(popupData.error || 'Could not load announcements.')
      if (!visitResponse.ok) throw new Error(visitData.error || 'Could not load site visits.')
      if (!heroResponse.ok) throw new Error(heroData.error || 'Could not load hero slides.')
      setAnnouncements(popupData.announcements || []); setAnalytics(visitData); setHeroSlides(heroData.slides || [])
    } catch (cause) { const message = cause instanceof Error ? cause.message : 'Could not load website tools.'; setError(message); appNotify(message) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const reset = () => { setEditingId(null); setForm(emptyForm) }
  const edit = (item: Announcement) => {
    setEditingId(item.id)
    setForm({ title: item.title, message: item.message, imageUrl: item.imageUrl || '', ctaLabel: item.ctaLabel || '', ctaPath: item.ctaPath || '', targetPaths: (item.targetPaths || ['*']).join('\n'), active: item.active, startsAt: toLocalInput(item.startsAt), endsAt: toLocalInput(item.endsAt), frequencyHours: item.frequencyHours || 24 })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true)
    try {
      const payload = { ...form, startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null, endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null, targetPaths: form.targetPaths.split(/[\n,]+/).map(path => path.trim()).filter(Boolean) }
      const response = await apiFetch(editingId ? `/api/public/announcements/${editingId}` : '/api/public/announcements', { method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save announcement.')
      appNotify(editingId ? 'Announcement updated.' : 'Announcement created.')
      reset(); await load()
    } catch (cause) { appNotify(cause instanceof Error ? cause.message : 'Could not save announcement.') }
    finally { setSaving(false) }
  }
  const remove = async (item: Announcement) => {
    if (!(await appConfirm(`Delete “${item.title}”?`))) return
    try {
      const response = await apiFetch(`/api/public/announcements/${item.id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not delete announcement.')
      setAnnouncements(current => current.filter(row => row.id !== item.id)); if (editingId === item.id) reset(); appNotify('Announcement removed.')
    } catch (cause) { appNotify(cause instanceof Error ? cause.message : 'Could not delete announcement.') }
  }
  const field = (key: keyof FormState, label: string, type = 'text', hint?: string) => <label className="grid gap-1.5 text-sm font-medium">{label}<input type={type} value={String(form[key] ?? '')} onChange={event => setForm(current => ({ ...current, [key]: type === 'number' ? Number(event.target.value) : event.target.value }))} className="h-10 rounded-md border bg-background px-3 font-normal" />{hint && <small className="font-normal text-muted-foreground">{hint}</small>}</label>
  const maxDaily = Math.max(1, ...(analytics?.byDay.map(day => day.views) || []))
  const saveHeroSlide = async (slide: HeroSlide) => {
    setHeroBusy(slide.slot)
    try {
      const response = await apiFetch(`/api/public/hero-slides/${slide.slot}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(slide) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save hero copy.')
      appNotify(`Hero slide ${slide.slot} updated.`)
    } catch (cause) { appNotify(cause instanceof Error ? cause.message : 'Could not save hero copy.') }
    finally { setHeroBusy(null) }
  }
  const uploadHeroImage = async (slide: HeroSlide, file?: File) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 6 * 1024 * 1024) { appNotify('Choose a JPG, PNG or WebP image under 6 MB.'); return }
    setHeroBusy(slide.slot)
    try {
      const payload = new FormData(); payload.append('image', file)
      const response = await apiFetch(`/api/public/hero-slides/${slide.slot}/image`, { method: 'POST', body: payload })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not upload hero image.')
      setHeroSlides(current => current.map(item => item.slot === slide.slot ? { ...item, imageUrl: data.imageUrl } : item))
      appNotify(`Hero image ${slide.slot} replaced.`)
    } catch (cause) { appNotify(cause instanceof Error ? cause.message : 'Could not upload hero image.') }
    finally { setHeroBusy(null) }
  }

  return <section className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-teal-700">Public website</p><h1 className="mt-1 text-2xl font-semibold">Website tools</h1><p className="mt-1 text-sm text-muted-foreground">Review aggregate page views and manage promotional announcements.</p></div><button className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button></header>
    <section className="space-y-4"><div className="flex items-center gap-2"><BarChart3 className="h-5 w-5 text-teal-700" /><h2 className="text-lg font-semibold">Site visits</h2><span className="text-xs text-muted-foreground">Page views · last 30 days</span></div>
      {error && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2"><article className="rounded-md border bg-card p-4"><p className="text-xs text-muted-foreground">Page views, 30 days</p><strong className="mt-1 block text-2xl tabular-nums">{(analytics?.total || 0).toLocaleString()}</strong></article><article className="rounded-md border bg-card p-4"><p className="text-xs text-muted-foreground">Page views today</p><strong className="mt-1 block text-2xl tabular-nums">{(analytics?.today || 0).toLocaleString()}</strong></article></div>
      <div className="grid gap-4 lg:grid-cols-2"><div className="rounded-md border bg-card p-4"><h3 className="text-sm font-semibold">Daily activity</h3><div className="mt-4 flex h-36 items-end gap-1 overflow-x-auto">{(analytics?.byDay || []).map(day => <div key={day.date} className="group flex h-full min-w-3 flex-1 flex-col justify-end" title={`${day.date}: ${day.views} page views`}><div className="min-h-1 rounded-t-sm bg-teal-600" style={{ height: `${Math.max(3, day.views / maxDaily * 100)}%` }} /><span className="sr-only">{day.date}: {day.views}</span></div>)}</div><p className="mt-2 text-xs text-muted-foreground">Daily page views; no visitor names or full IP addresses are stored.</p></div><div className="rounded-md border bg-card p-4"><h3 className="text-sm font-semibold">Most viewed pages</h3><div className="mt-3 divide-y">{(analytics?.byPage || []).slice(0, 8).map(row => <div key={row.path} className="flex justify-between gap-3 py-2 text-sm"><span className="truncate text-muted-foreground">{row.path}</span><strong className="tabular-nums">{row.views.toLocaleString()}</strong></div>)}{!analytics?.byPage.length && <p className="py-6 text-sm text-muted-foreground">No page views counted yet.</p>}</div></div></div>
    </section>
    <section className="space-y-4 border-t pt-6"><div><h2 className="text-lg font-semibold">Homepage hero slides</h2><p className="text-sm text-muted-foreground">Six slides rotate automatically every two seconds. Uploading replaces that slide’s default image; copy and image changes are public immediately.</p></div><div className="grid gap-4 xl:grid-cols-2">{heroSlides.map(slide => <article key={slide.slot} className="grid gap-3 rounded-md border bg-card p-4 sm:grid-cols-[150px_minmax(0,1fr)]"><img src={slide.imageUrl} alt={`Hero slide ${slide.slot} preview`} className="h-28 w-full rounded-md border object-cover sm:h-full" loading="lazy" /><div className="grid min-w-0 gap-2"><strong className="text-sm">Slide {slide.slot}</strong><input aria-label={`Slide ${slide.slot} eyebrow`} maxLength={90} value={slide.eyebrow} onChange={event => setHeroSlides(items => items.map(item => item.slot === slide.slot ? { ...item, eyebrow: event.target.value } : item))} className="h-9 rounded-md border bg-background px-3 text-sm" /><input aria-label={`Slide ${slide.slot} headline`} maxLength={180} value={slide.title} onChange={event => setHeroSlides(items => items.map(item => item.slot === slide.slot ? { ...item, title: event.target.value } : item))} className="h-9 rounded-md border bg-background px-3 text-sm" /><textarea aria-label={`Slide ${slide.slot} description`} maxLength={320} rows={2} value={slide.description} onChange={event => setHeroSlides(items => items.map(item => item.slot === slide.slot ? { ...item, description: event.target.value } : item))} className="resize-y rounded-md border bg-background px-3 py-2 text-sm" /><div className="flex flex-wrap gap-2"><label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted"><ImagePlus className="h-4 w-4" />Replace image<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={heroBusy === slide.slot} onChange={event => { void uploadHeroImage(slide, event.target.files?.[0]); event.currentTarget.value = '' }} /></label><button type="button" onClick={() => void saveHeroSlide(slide)} disabled={heroBusy === slide.slot} className="inline-flex h-9 items-center gap-2 rounded-md bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"><Save className="h-4 w-4" />Save copy</button>{heroBusy === slide.slot && <span className="self-center text-xs text-muted-foreground">Saving…</span>}</div></div></article>)}</div></section>
    <section className="space-y-4 border-t pt-6"><div className="flex items-center gap-2"><Megaphone className="h-5 w-5 text-teal-700" /><div><h2 className="text-lg font-semibold">Announcement popups</h2><p className="text-sm text-muted-foreground">Create timed, page-targeted promotions. Visitors can dismiss them; the cooldown prevents repeated interruptions.</p></div></div>
      <form onSubmit={submit} className="grid gap-4 rounded-md border bg-card p-4 sm:grid-cols-2"><div className="flex items-center justify-between sm:col-span-2"><h3 className="font-semibold">{editingId ? 'Edit announcement' : 'Create announcement'}</h3>{editingId && <button type="button" onClick={reset} className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted"><X className="h-4 w-4" />Cancel edit</button>}</div>
        {field('title', 'Headline')}<label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Message<textarea required maxLength={1000} rows={3} value={form.message} onChange={event => setForm(current => ({ ...current, message: event.target.value }))} className="resize-y rounded-md border bg-background px-3 py-2 font-normal" /></label>
        {field('imageUrl', 'Image URL (optional)', 'url', 'Use an HTTPS image URL.')}<div className="grid gap-3 sm:grid-cols-2">{field('ctaLabel', 'Button label (optional)')}{field('ctaPath', 'Button destination (optional)', 'text', 'Internal path only, such as /book-a-demo.')}</div>
        <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Show on pages<textarea rows={2} value={form.targetPaths} onChange={event => setForm(current => ({ ...current, targetPaths: event.target.value }))} className="resize-y rounded-md border bg-background px-3 py-2 font-normal" placeholder="* for all pages, or one path per line: /, /pricing" /><small className="font-normal text-muted-foreground">Use * for all public pages. Otherwise enter paths such as /, /pricing, or /solutions/hardware.</small></label>
        {field('startsAt', 'Start time (optional)', 'datetime-local')}{field('endsAt', 'End time (optional)', 'datetime-local')}
        {field('frequencyHours', 'Repeat after dismissal (hours)', 'number')}
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.active} onChange={event => setForm(current => ({ ...current, active: event.target.checked }))} />Active when its schedule applies</label>
        <button type="submit" disabled={saving} className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 sm:col-span-2">{saving ? 'Saving…' : editingId ? <><Pencil className="h-4 w-4" />Save changes</> : <><Plus className="h-4 w-4" />Create popup</>}</button>
      </form>
      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading announcements…</p> : announcements.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No announcements created.</p> : <div className="divide-y rounded-md border">{announcements.map(item => <article key={item.id} className="flex flex-wrap items-start justify-between gap-4 p-4"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{item.title}</strong><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${item.active ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground'}`}>{item.active ? 'Active' : 'Paused'}</span></div><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.message}</p><small className="mt-1 block text-xs text-muted-foreground">Pages: {item.targetPaths?.join(', ') || '*'} · Repeat: {item.frequencyHours}h</small></div><div className="flex shrink-0 gap-2"><button onClick={() => edit(item)} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted"><Pencil className="h-4 w-4" />Edit</button><button onClick={() => void remove(item)} aria-label={`Delete ${item.title}`} className="grid h-9 w-9 place-items-center rounded-md border text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></button></div></article>)}</div>}
    </section>
  </section>
}
