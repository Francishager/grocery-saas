import { useCallback, useEffect, useState } from 'react'
import {
  Camera, Loader2, MessageSquare, Plus, Search, Send, Trash2,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Row = Record<string, any>

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Request failed.')
  return data as T
}

const inputClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground'
const cardClass = 'rounded-xl border border-border bg-card p-5 shadow-sm'
const labelClass = 'mb-1 block text-xs font-medium text-muted-foreground'
const today = () => new Date().toISOString().slice(0, 10)
const fmtDateTime = (value: any) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
const fmtDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-GB') : '—')

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className={labelClass}>{label}</span>{children}</label>
}
function Select({ value, onChange, children, className = '' }: { value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string }) {
  return <select value={value} onChange={e => onChange(e.target.value)} className={`${inputClass} w-full ${className}`}>{children}</select>
}
function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return <div><h1 className="text-xl font-semibold">{title}</h1><p className="text-sm text-muted-foreground">{subtitle}</p></div>
}
function Alert({ msg }: { msg: string }) { return <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{msg}</div> }
function Notice({ msg }: { msg: string }) { return <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{msg}</div> }
function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const tones = { slate: 'bg-muted text-muted-foreground', green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300', red: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300', amber: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300', blue: 'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300' }
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>
}
const wellnessTone = (s: string) => s === 'in_bay' ? 'amber' : s === 'sent_home' ? 'blue' : s === 'referred' ? 'red' : 'green'

/* ================= Shared hooks ================= */

// Granular per-area permissions: each school sub-page checks its own feature
// flag plus the view/create/edit/delete permissions for that domain.
function useSchoolPerms() {
  const { hasPermission: granted } = useJWTAuth()
  const { hasFeature } = useFeatureAccess()
  const featureOn = useCallback((name: string) => hasFeature(name), [hasFeature])
  const hasPermission = useCallback((key: string | string[]) => {
    const keys = Array.isArray(key) ? key : [key]
    return keys.some(granted)
  }, [granted])
  return {
    featureOn, hasPermission,
    canViewWellness: featureOn('school.wellness') && hasPermission(['canViewSchoolWellness', 'canCreateSchoolWellness', 'canEditSchoolWellness']),
    canManageWellness: featureOn('school.wellness') && hasPermission(['canCreateSchoolWellness', 'canEditSchoolWellness']),
    canViewTransport: featureOn('school.transport') && hasPermission(['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']),
    canManageTransport: featureOn('school.transport') && hasPermission(['canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']),
    canViewPickups: featureOn('school.pickups') && hasPermission(['canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups']),
    canManagePickups: featureOn('school.pickups') && hasPermission(['canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups']),
    canViewMessages: featureOn('school.messages') && hasPermission(['canViewSchoolParentMessages', 'canCreateSchoolParentMessages']),
    canManageMessages: featureOn('school.messages') && hasPermission('canCreateSchoolParentMessages'),
  }
}

// Shared action runner: saving flag, error/notice banners, reload after mutation.
function useFeedback(load: () => Promise<void>) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const run = useCallback(async (fn: () => Promise<any>, okMessage?: string) => {
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await fn()
      if (okMessage) setNotice(typeof result?.message === 'string' ? result.message : okMessage)
      await load()
      return result
    } catch (e: any) {
      setError(e.message || 'Request failed.')
      return null
    } finally { setSaving(false) }
  }, [load])
  const post = useCallback((path: string, body: any, method = 'POST') => request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), [])
  const patch = useCallback((path: string, body: any) => post(path, body, 'PATCH'), [post])
  const del = useCallback((path: string) => request(path, { method: 'DELETE' }), [])
  return { saving, error, notice, setError, setNotice, run, post, patch, del }
}

function PageAlerts({ error, notice }: { error: string; notice: string }) {
  return <>{error && <Alert msg={error} />}{notice && <Notice msg={notice} />}</>
}

/* ================= Sick Bay ================= */

export function SchoolSickBayPage() {
  const perms = useSchoolPerms()
  const { canViewWellness, canManageWellness } = perms
  const [loading, setLoading] = useState(true)
  const [students, setStudents] = useState<Row[]>([])
  const [wellness, setWellness] = useState<{ visits: Row[]; active: Row[] }>({ visits: [], active: [] })
  const [wellnessQuery, setWellnessQuery] = useState('')
  const [wellnessStatus, setWellnessStatus] = useState('')
  const [checkInForm, setCheckInForm] = useState({ studentId: '', symptoms: '', temperature: '', notes: '' })
  const [visitEdit, setVisitEdit] = useState<Record<string, { diagnosis: string; treatment: string; notes: string }>>({})
  const [expandedVisitId, setExpandedVisitId] = useState('')

  const loadWellness = useCallback(async () => {
    const params = new URLSearchParams()
    if (wellnessQuery.trim()) params.set('q', wellnessQuery.trim())
    if (wellnessStatus) params.set('status', wellnessStatus)
    const data = await request<any>(`/api/school/wellness?${params}`)
    setWellness({ visits: data.visits || [], active: data.active || [] })
  }, [wellnessQuery, wellnessStatus])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const jobs: Promise<void>[] = [loadWellness()]
      jobs.push(request<any>('/api/school/students').then(d => setStudents(d.students || [])).catch(() => {}))
      await Promise.all(jobs)
    } finally { setLoading(false) }
  }, [loadWellness])
  useEffect(() => { if (canViewWellness) void load() }, [load, canViewWellness])
  const fb = useFeedback(load)

  if (loading) return <div className="flex items-center gap-2 p-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading sick bay…</div>
  if (!canViewWellness) return <Header title="Sick Bay" subtitle="Not available on your plan" />

  return (
    <div className="space-y-5">
      <Header title="Sick Bay" subtitle="Student health room visits with parent notification on discharge" />
      <PageAlerts error={fb.error} notice={fb.notice} />
      <WellnessSection
        data={wellness} query={wellnessQuery} setQuery={setWellnessQuery} status={wellnessStatus} setStatus={setWellnessStatus}
        students={students} checkInForm={checkInForm} setCheckInForm={setCheckInForm}
        visitEdit={visitEdit} setVisitEdit={setVisitEdit} expandedVisitId={expandedVisitId} setExpandedVisitId={setExpandedVisitId}
        canManage={canManageWellness} saving={fb.saving}
        onSearch={() => fb.run(loadWellness)}
        onCheckIn={() => fb.run(() => fb.post('/api/school/wellness', checkInForm).then(() => setCheckInForm({ studentId: '', symptoms: '', temperature: '', notes: '' })), 'Student checked into the sick bay.')}
        onUpdate={(visitId: string, status: string) => {
          const edit = visitEdit[visitId] || { diagnosis: '', treatment: '', notes: '' }
          return fb.run(() => fb.patch(`/api/school/wellness/${visitId}`, { status, ...edit }), 'Visit updated.')
        }}
      />
    </div>
  )
}

function WellnessSection({ data, query, setQuery, status, setStatus, students, checkInForm, setCheckInForm, visitEdit, setVisitEdit, expandedVisitId, setExpandedVisitId, canManage, saving, onSearch, onCheckIn, onUpdate }: any) {
  const active = data.active || []
  const visits = data.visits || []
  return (
    <div className="space-y-5">
      {canManage && (
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold">Check student into sick bay</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="Student">
              <Select value={checkInForm.studentId} onChange={v => setCheckInForm({ ...checkInForm, studentId: v })}>
                <option value="">Select student</option>
                {students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}{s.admissionNo ? ` (${s.admissionNo})` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Symptoms"><Input className={inputClass} placeholder="e.g. fever, headache" value={checkInForm.symptoms} onChange={e => setCheckInForm({ ...checkInForm, symptoms: e.target.value })} /></Field>
            <Field label="Temperature (°C)"><Input type="number" step="0.1" className={inputClass} placeholder="36.5" value={checkInForm.temperature} onChange={e => setCheckInForm({ ...checkInForm, temperature: e.target.value })} /></Field>
            <Field label="Notes"><Input className={inputClass} value={checkInForm.notes} onChange={e => setCheckInForm({ ...checkInForm, notes: e.target.value })} /></Field>
            <div className="flex items-end"><Button size="sm" disabled={saving || !checkInForm.studentId} onClick={onCheckIn}><Plus className="mr-1 h-4 w-4" />Check in</Button></div>
          </div>
        </div>
      )}

      {active.length > 0 && (
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold text-amber-600">Currently in sick bay ({active.length})</h3>
          <div className="space-y-3">
            {active.map((v: Row) => {
              const edit = visitEdit[v.id] || { diagnosis: '', treatment: '', notes: '' }
              const expanded = expandedVisitId === v.id
              return (
                <div key={v.id} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium">{v.studentName}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{v.className || ''} · {v.admissionNo || ''}</span>
                      <div className="text-xs text-muted-foreground">In since {fmtDateTime(v.timeIn)}{v.temperature ? ` · ${v.temperature}°C` : ''}{v.symptoms ? ` · ${v.symptoms}` : ''}</div>
                    </div>
                    {canManage && (
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => setExpandedVisitId(expanded ? '' : v.id)}>{expanded ? 'Close' : 'Update & discharge'}</Button>
                      </div>
                    )}
                  </div>
                  {expanded && canManage && (
                    <div className="mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-3">
                      <Field label="Diagnosis / assessment"><Input className={inputClass} value={edit.diagnosis} onChange={e => setVisitEdit({ ...visitEdit, [v.id]: { ...edit, diagnosis: e.target.value } })} /></Field>
                      <Field label="Treatment given"><Input className={inputClass} value={edit.treatment} onChange={e => setVisitEdit({ ...visitEdit, [v.id]: { ...edit, treatment: e.target.value } })} /></Field>
                      <Field label="Notes"><Input className={inputClass} value={edit.notes} onChange={e => setVisitEdit({ ...visitEdit, [v.id]: { ...edit, notes: e.target.value } })} /></Field>
                      <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => onUpdate(v.id, 'sent_home')}>Sent home (notify parent)</Button>
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => onUpdate(v.id, 'referred')}>Referred (notify parent)</Button>
                        <Button size="sm" disabled={saving} onClick={() => onUpdate(v.id, 'discharged')}>Discharged</Button>
                      </div>
                      <p className="text-xs text-muted-foreground sm:col-span-3">Parent notification is sent when the visit is sent home or referred, if enabled on the visit record.</p>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className={cardClass}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Search student"><div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input className={`${inputClass} pl-8 w-56`} placeholder="Name or adm no" value={query} onChange={e => setQuery(e.target.value)} /></div></Field>
          <Field label="Status">
            <Select value={status} onChange={setStatus} className="w-40"><option value="">All</option><option value="in_bay">In bay</option><option value="sent_home">Sent home</option><option value="referred">Referred</option><option value="discharged">Discharged</option></Select>
          </Field>
          <Button size="sm" variant="outline" onClick={onSearch}>Search</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Class</th><th className="py-2 pr-3">Symptoms</th><th className="py-2 pr-3">Assessment</th><th className="py-2 pr-3">Treatment</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Parent notified</th></tr></thead>
            <tbody>
              {visits.map((v: Row) => (
                <tr key={v.id} className="border-b last:border-0 align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(v.visitDate)}<div className="text-xs text-muted-foreground">{v.timeIn ? fmtDateTime(v.timeIn).split(',')[1] : ''}</div></td>
                  <td className="py-2 pr-3 font-medium">{v.studentName}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{v.className || '—'}</td>
                  <td className="py-2 pr-3 text-xs">{v.symptoms || '—'}{v.temperature ? ` · ${v.temperature}°C` : ''}</td>
                  <td className="py-2 pr-3 text-xs">{v.diagnosis || '—'}</td>
                  <td className="py-2 pr-3 text-xs">{v.treatment || '—'}</td>
                  <td className="py-2 pr-3"><Badge tone={wellnessTone(v.status)}>{v.status?.replace('_', ' ')}</Badge></td>
                  <td className="py-2 pr-3 text-xs">{v.parentNotifiedAt ? <span className="text-emerald-600">Yes {fmtDateTime(v.parentNotifiedAt)}</span> : <span className="text-muted-foreground">No</span>}</td>
                </tr>
              ))}
              {visits.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-muted-foreground">No sick bay visits found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/* ================= Transport pages ================= */

type TransportView = 'fleet' | 'staff' | 'assignments' | 'events'

function useTransportPage() {
  const perms = useSchoolPerms()
  const { canViewTransport } = perms
  const [loading, setLoading] = useState(true)
  const [transport, setTransport] = useState<{ vehicles: Row[]; routes: Row[]; stops: Row[]; assignments: Row[]; events: Row[]; students: Row[]; staff: Row[] }>({ vehicles: [], routes: [], stops: [], assignments: [], events: [], students: [], staff: [] })
  const [eventsDate, setEventsDate] = useState(today())
  const [vehicleForm, setVehicleForm] = useState({ name: '', registrationNo: '', capacity: '', vehicleType: 'other', driverId: '', conductorId: '' })
  const [routeForm, setRouteForm] = useState({ name: '', vehicleId: '', description: '' })
  const [stopForm, setStopForm] = useState({ routeId: '', name: '', landmark: '', sequence: '' })
  const [assignForm, setAssignForm] = useState({ studentId: '', routeId: '', stopId: '', direction: 'both' })
  const [eventForm, setEventForm] = useState({ studentId: '', eventType: 'picked_up', routeId: '', vehicleId: '', driverId: '', conductorId: '', stopName: '', notes: '' })
  const [staffForm, setStaffForm] = useState({ name: '', role: 'driver', phone: '', email: '', licenseNo: '', nationalId: '', experience: '', employeeId: '', notes: '' })

  const load = useCallback(async () => {
    if (!canViewTransport) { setLoading(false); return }
    setLoading(true)
    try {
      const data = await request<any>(`/api/school/transport?date=${eventsDate}`)
      setTransport({ vehicles: data.vehicles || [], routes: data.routes || [], stops: data.stops || [], assignments: data.assignments || [], events: data.events || [], students: data.students || [], staff: data.staff || [] })
    } finally { setLoading(false) }
  }, [canViewTransport, eventsDate])
  useEffect(() => { void load() }, [load])
  const fb = useFeedback(load)
  const stopsForRoute = useCallback((routeId: string) => transport.stops.filter(s => s.routeId === routeId).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)), [transport.stops])
  return { perms, loading, transport, eventsDate, setEventsDate, vehicleForm, setVehicleForm, routeForm, setRouteForm, stopForm, setStopForm, assignForm, setAssignForm, eventForm, setEventForm, staffForm, setStaffForm, load, stopsForRoute, ...fb }
}

function TransportFrame({ view, title, subtitle }: { view: TransportView; title: string; subtitle: string }) {
  const t = useTransportPage()
  if (t.loading) return <div className="flex items-center gap-2 p-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading transport…</div>
  if (!t.perms.canViewTransport) return <Header title={title} subtitle="Not available on your plan" />
  const canManage = t.perms.canManageTransport
  const data = t.transport
  const driverOptions = data.staff.filter((s: Row) => s.isActive && ['driver', 'driver_conductor'].includes(s.role))
  const conductorOptions = data.staff.filter((s: Row) => s.isActive && ['conductor', 'driver_conductor'].includes(s.role))
  return (
    <div className="space-y-5">
      <Header title={title} subtitle={subtitle} />
      <PageAlerts error={t.error} notice={t.notice} />
      {view === 'fleet' && <FleetSection t={t} data={data} canManage={canManage} driverOptions={driverOptions} conductorOptions={conductorOptions} />}
      {view === 'staff' && <StaffSection t={t} data={data} canManage={canManage} />}
      {view === 'assignments' && <AssignmentsSection t={t} data={data} canManage={canManage} />}
      {view === 'events' && <EventsSection t={t} data={data} canManage={canManage} driverOptions={driverOptions} conductorOptions={conductorOptions} />}
    </div>
  )
}

export function SchoolTransportFleetPage() {
  return <TransportFrame view="fleet" title="Vehicles & Routes" subtitle="School vans, buses and routes with stops — assign drivers and conductors from the staff registry" />
}
export function SchoolTransportStaffPage() {
  return <TransportFrame view="staff" title="Drivers & Conductors" subtitle="Transport staff registry with photos — assign them to vehicles, routes and trip events" />
}
export function SchoolTransportAssignmentsPage() {
  return <TransportFrame view="assignments" title="Route Assignments" subtitle="Assign students to bus routes and stops" />
}
export function SchoolTransportEventsPage() {
  return <TransportFrame view="events" title="Trip Events" subtitle="Record pick-ups, drop-offs and no-shows — parents are notified by SMS and email" />
}

function FleetSection({ t, data, canManage, driverOptions, conductorOptions }: any) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className={cardClass}>
        <h3 className="mb-3 text-sm font-semibold">Vehicles</h3>
        {canManage && (
          <div className="mb-4 space-y-2">
            <Input className={inputClass} placeholder="Vehicle name *" value={t.vehicleForm.name} onChange={e => t.setVehicleForm({ ...t.vehicleForm, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Select value={t.vehicleForm.vehicleType} onChange={v => t.setVehicleForm({ ...t.vehicleForm, vehicleType: v })}>
                <option value="van">Van</option><option value="bus">Bus</option><option value="minibus">Minibus</option><option value="car">Car</option><option value="other">Other</option>
              </Select>
              <Input type="number" className={inputClass} placeholder="Capacity" value={t.vehicleForm.capacity} onChange={e => t.setVehicleForm({ ...t.vehicleForm, capacity: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Select value={t.vehicleForm.driverId} onChange={v => t.setVehicleForm({ ...t.vehicleForm, driverId: v })}>
                <option value="">Driver</option>
                {driverOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <Select value={t.vehicleForm.conductorId} onChange={v => t.setVehicleForm({ ...t.vehicleForm, conductorId: v })}>
                <option value="">Conductor</option>
                {conductorOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <Button size="sm" disabled={t.saving || !t.vehicleForm.name} onClick={() => t.run(() => t.post('/api/school/transport/vehicles', t.vehicleForm).then(() => t.setVehicleForm({ name: '', registrationNo: '', capacity: '', vehicleType: 'other', driverId: '', conductorId: '' })), 'Vehicle saved.')}><Plus className="mr-1 h-4 w-4" />Add vehicle</Button>
          </div>
        )}
        <ul className="space-y-2 text-sm">
          {data.vehicles.map((v: Row) => <li key={v.id} className="flex items-center justify-between border-b border-border pb-2 last:border-0"><span className="font-medium">{v.name} <span className="text-xs font-normal text-muted-foreground capitalize">({v.vehicleType || 'other'})</span></span><span className="text-xs text-muted-foreground">{v.registrationNo || ''}{v.assignedDriverName || v.driverName ? ` · ${v.assignedDriverName || v.driverName}` : ''}{v.assignedConductorName ? ` · C: ${v.assignedConductorName}` : ''}{v.capacity ? ` · cap ${v.capacity}` : ''}</span></li>)}
          {data.vehicles.length === 0 && <li className="text-muted-foreground">No vehicles yet.</li>}
        </ul>
      </div>

      <div className={cardClass}>
        <h3 className="mb-3 text-sm font-semibold">Routes</h3>
        {canManage && (
          <div className="mb-4 space-y-2">
            <Input className={inputClass} placeholder="Route name *" value={t.routeForm.name} onChange={e => t.setRouteForm({ ...t.routeForm, name: e.target.value })} />
            <Select value={t.routeForm.vehicleId} onChange={v => t.setRouteForm({ ...t.routeForm, vehicleId: v })}>
              <option value="">Assign vehicle (optional)</option>
              {data.vehicles.map((v: Row) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
            <Input className={inputClass} placeholder="Description" value={t.routeForm.description} onChange={e => t.setRouteForm({ ...t.routeForm, description: e.target.value })} />
            <Button size="sm" disabled={t.saving || !t.routeForm.name} onClick={() => t.run(() => t.post('/api/school/transport/routes', t.routeForm).then(() => t.setRouteForm({ name: '', vehicleId: '', description: '' })), 'Route saved.')}><Plus className="mr-1 h-4 w-4" />Add route</Button>
          </div>
        )}
        <ul className="space-y-2 text-sm">
          {data.routes.map((r: Row) => (
            <li key={r.id} className="border-b border-border pb-2 last:border-0">
              <div className="flex items-center justify-between"><span className="font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{r.vehicleName || 'No vehicle'}</span></div>
              {r.description && <div className="text-xs text-muted-foreground">{r.description}</div>}
            </li>
          ))}
          {data.routes.length === 0 && <li className="text-muted-foreground">No routes yet.</li>}
        </ul>
      </div>

      <div className={cardClass}>
        <h3 className="mb-3 text-sm font-semibold">Stops</h3>
        {canManage && (
          <div className="mb-4 space-y-2">
            <Select value={t.stopForm.routeId} onChange={v => t.setStopForm({ ...t.stopForm, routeId: v })}>
              <option value="">Select route *</option>
              {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
            <Input className={inputClass} placeholder="Stop name *" value={t.stopForm.name} onChange={e => t.setStopForm({ ...t.stopForm, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Input className={inputClass} placeholder="Landmark" value={t.stopForm.landmark} onChange={e => t.setStopForm({ ...t.stopForm, landmark: e.target.value })} />
              <Input type="number" className={inputClass} placeholder="Sequence" value={t.stopForm.sequence} onChange={e => t.setStopForm({ ...t.stopForm, sequence: e.target.value })} />
            </div>
            <Button size="sm" disabled={t.saving || !t.stopForm.routeId || !t.stopForm.name} onClick={() => t.run(() => t.post('/api/school/transport/stops', t.stopForm).then(() => t.setStopForm({ routeId: '', name: '', landmark: '', sequence: '' })), 'Stop saved.')}><Plus className="mr-1 h-4 w-4" />Add stop</Button>
          </div>
        )}
        <ul className="space-y-1 text-sm">
          {data.routes.map((r: Row) => {
            const stops = t.stopsForRoute(r.id)
            if (!stops.length) return null
            return (
              <li key={r.id}>
                <div className="text-xs font-semibold text-muted-foreground">{r.name}</div>
                {stops.map((s: Row) => (
                  <div key={s.id} className="flex items-center justify-between py-1 pl-3">
                    <span>{s.sequence ? `${s.sequence}. ` : ''}{s.name}{s.landmark ? <span className="text-muted-foreground"> — {s.landmark}</span> : null}</span>
                    {canManage && <button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => t.run(() => t.del(`/api/school/transport/stops/${s.id}`), 'Stop removed.')}><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                ))}
              </li>
            )
          })}
          {data.stops.length === 0 && <li className="text-muted-foreground">No stops yet.</li>}
        </ul>
      </div>
    </div>
  )
}

function StaffSection({ t, data, canManage }: any) {
  const [employees, setEmployees] = useState<Row[]>([])
  useEffect(() => {
    if (!canManage) return
    request<any>('/api/school/staff').then(d => setEmployees(d.staff || [])).catch(() => {})
  }, [canManage])
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      {canManage && (
        <div className={`${cardClass} lg:col-span-2`}>
          <h3 className="mb-3 text-sm font-semibold">Register driver / conductor</h3>
          <div className="space-y-2">
            <Input className={inputClass} placeholder="Full name *" value={t.staffForm.name} onChange={e => t.setStaffForm({ ...t.staffForm, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Select value={t.staffForm.role} onChange={v => t.setStaffForm({ ...t.staffForm, role: v })}>
                <option value="driver">Driver</option><option value="conductor">Conductor</option><option value="driver_conductor">Driver & conductor</option>
              </Select>
              <Input className={inputClass} placeholder="Phone" value={t.staffForm.phone} onChange={e => t.setStaffForm({ ...t.staffForm, phone: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input className={inputClass} placeholder="License / permit no." value={t.staffForm.licenseNo} onChange={e => t.setStaffForm({ ...t.staffForm, licenseNo: e.target.value })} />
              <Input className={inputClass} placeholder="National ID" value={t.staffForm.nationalId} onChange={e => t.setStaffForm({ ...t.staffForm, nationalId: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input className={inputClass} placeholder="Experience (e.g. 5 yrs, defensive driving)" value={t.staffForm.experience} onChange={e => t.setStaffForm({ ...t.staffForm, experience: e.target.value })} />
              <Select value={t.staffForm.employeeId} onChange={v => {
                const emp = employees.find((x: Row) => x.id === v)
                t.setStaffForm({ ...t.staffForm, employeeId: v, name: emp ? (emp.name || `${emp.firstName || ''} ${emp.lastName || ''}`.trim()) : t.staffForm.name })
              }}>
                <option value="">Not linked to staff</option>
                {employees.map((s: Row) => <option key={s.id} value={s.id}>{s.name}{s.jobTitle ? ` — ${s.jobTitle}` : ''}</option>)}
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">Link a teacher/staff member (e.g. a conductor who is also a teacher) — their name auto-fills and the link shows in the staff list.</p>
            <Input className={inputClass} placeholder="Email (optional)" value={t.staffForm.email} onChange={e => t.setStaffForm({ ...t.staffForm, email: e.target.value })} />
            <Input className={inputClass} placeholder="Notes (optional)" value={t.staffForm.notes} onChange={e => t.setStaffForm({ ...t.staffForm, notes: e.target.value })} />
            <Button size="sm" disabled={t.saving || !t.staffForm.name} onClick={() => t.run(() => t.post('/api/school/transport/staff', t.staffForm).then(() => t.setStaffForm({ name: '', role: 'driver', phone: '', email: '', licenseNo: '', nationalId: '', experience: '', employeeId: '', notes: '' })), 'Staff member registered.')}><Plus className="mr-1 h-4 w-4" />Register</Button>
            <p className="text-xs text-muted-foreground">Upload a photo/passport-style image from the staff list after registering.</p>
          </div>
        </div>
      )}
      <div className={`${cardClass} ${canManage ? 'lg:col-span-3' : 'lg:col-span-5'}`}>
        <h3 className="mb-3 text-sm font-semibold">Registered staff ({data.staff.length})</h3>
        <ul className="space-y-2 text-sm">
          {data.staff.map((s: Row) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-border pb-2 last:border-0">
              {s.photoUrl ? <img src={s.photoUrl} alt="" className="h-9 w-9 rounded-full object-cover" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-muted text-xs font-bold text-muted-foreground">{s.name.split(/\s+/).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase()}</span>}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.name} {!s.isActive && <span className="text-xs text-muted-foreground">(inactive)</span>}</p>
                <p className="text-xs text-muted-foreground">
                  {s.role === 'driver_conductor' ? 'Driver & conductor' : s.role}{s.phone ? ` · ${s.phone}` : ''}{s.licenseNo ? ` · Lic: ${s.licenseNo}` : ''}
                  {s.experience ? ` · ${s.experience}` : ''}
                </p>
                {s.employeeId && (
                  <p className="mt-0.5 text-xs text-emerald-600">
                    Staff: {[s.employeeFirstName, s.employeeLastName].filter(Boolean).join(' ') || s.employeeNumber || 'linked'}{s.employeeJobTitle ? ` · ${s.employeeJobTitle}` : ''}
                  </p>
                )}
              </div>
              {canManage && (
                <div className="flex items-center gap-1">
                  <label className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Upload photo">
                    <Camera className="h-4 w-4" />
                    <input type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void uploadStaffPhoto(t, s.id, f); e.target.value = '' }} />
                  </label>
                  <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-red-600" onClick={() => t.run(() => t.del(`/api/school/transport/staff/${s.id}`), 'Staff member removed.')} title="Remove"><Trash2 className="h-4 w-4" /></button>
                </div>
              )}
            </li>
          ))}
          {data.staff.length === 0 && <li className="text-muted-foreground">No drivers or conductors registered yet.</li>}
        </ul>
      </div>
    </div>
  )
}

async function uploadStaffPhoto(t: any, staffId: string, file: File) {
  t.setSaving(true); t.setError(''); t.setNotice('')
  try {
    const form = new FormData(); form.append('file', file)
    const res = await apiFetch(`/api/school/transport/staff/${staffId}/photo`, { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Upload failed.')
    t.setNotice('Photo uploaded.')
    await t.load()
  } catch (e: any) { t.setError(e.message || 'Upload failed.') } finally { t.setSaving(false) }
}

function AssignmentsSection({ t, data, canManage }: any) {
  return (
    <div className="space-y-5">
      {canManage && (
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold">Assign student to route</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="Student">
              <Select value={t.assignForm.studentId} onChange={v => t.setAssignForm({ ...t.assignForm, studentId: v, stopId: '' })}>
                <option value="">Select student</option>
                {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}{s.admissionNo ? ` (${s.admissionNo})` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Route">
              <Select value={t.assignForm.routeId} onChange={v => t.setAssignForm({ ...t.assignForm, routeId: v, stopId: '' })}>
                <option value="">Select route</option>
                {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            </Field>
            <Field label="Stop">
              <Select value={t.assignForm.stopId} onChange={v => t.setAssignForm({ ...t.assignForm, stopId: v })}>
                <option value="">School / no stop</option>
                {t.stopsForRoute(t.assignForm.routeId).map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Direction">
              <Select value={t.assignForm.direction} onChange={v => t.setAssignForm({ ...t.assignForm, direction: v })}>
                <option value="both">Pickup & drop-off</option><option value="pickup">Pickup only</option><option value="dropoff">Drop-off only</option>
              </Select>
            </Field>
            <div className="flex items-end"><Button size="sm" disabled={t.saving || !t.assignForm.studentId || !t.assignForm.routeId} onClick={() => t.run(() => t.post('/api/school/transport/assignments', t.assignForm), 'Student assigned to route.')}><Plus className="mr-1 h-4 w-4" />Assign</Button></div>
          </div>
        </div>
      )}
      <div className={cardClass}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Route</th><th className="py-2 pr-3">Stop</th><th className="py-2 pr-3">Direction</th><th className="py-2 pr-3">Status</th>{canManage && <th className="py-2 pr-3"></th>}</tr></thead>
            <tbody>
              {data.assignments.map((a: Row) => (
                <tr key={a.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{a.studentName}<div className="text-xs text-muted-foreground">{a.admissionNo}</div></td>
                  <td className="py-2 pr-3">{a.routeName}</td>
                  <td className="py-2 pr-3">{a.stopName || '—'}</td>
                  <td className="py-2 pr-3 capitalize">{a.direction?.replace('_', '-') || 'both'}</td>
                  <td className="py-2 pr-3">{a.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  {canManage && <td className="py-2 pr-3"><button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => t.run(() => t.del(`/api/school/transport/assignments/${a.id}`), 'Assignment removed.')}><Trash2 className="h-4 w-4" /></button></td>}
                </tr>
              ))}
              {data.assignments.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No transport assignments yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function EventsSection({ t, data, canManage, driverOptions, conductorOptions }: any) {
  return (
    <div className="space-y-5">
      <div className={cardClass}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Event date"><Input type="date" className={inputClass} value={t.eventsDate} onChange={e => t.setEventsDate(e.target.value)} /></Field>
          <p className="pb-2 text-xs text-muted-foreground">Parents are notified by SMS and email for every event recorded.</p>
        </div>
        {canManage && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Student">
              <Select value={t.eventForm.studentId} onChange={v => t.setEventForm({ ...t.eventForm, studentId: v })}>
                <option value="">Select student</option>
                {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
              </Select>
            </Field>
            <Field label="Event">
              <Select value={t.eventForm.eventType} onChange={v => t.setEventForm({ ...t.eventForm, eventType: v })}>
                <option value="picked_up">Picked up (from school)</option><option value="dropped_off">Dropped off (to school)</option><option value="no_show">Did not board</option>
              </Select>
            </Field>
            <Field label="Route">
              <Select value={t.eventForm.routeId} onChange={v => t.setEventForm({ ...t.eventForm, routeId: v })}>
                <option value="">Select route</option>
                {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            </Field>
            <Field label="Vehicle">
              <Select value={t.eventForm.vehicleId} onChange={v => {
                const veh = data.vehicles.find((x: Row) => x.id === v)
                t.setEventForm({ ...t.eventForm, vehicleId: v, driverId: veh?.driverId || t.eventForm.driverId, conductorId: veh?.conductorId || t.eventForm.conductorId })
              }}>
                <option value="">Select vehicle</option>
                {data.vehicles.map((v: Row) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </Field>
            <Field label="Driver">
              <Select value={t.eventForm.driverId} onChange={v => t.setEventForm({ ...t.eventForm, driverId: v })}>
                <option value="">Auto (vehicle driver)</option>
                {driverOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Conductor">
              <Select value={t.eventForm.conductorId} onChange={v => t.setEventForm({ ...t.eventForm, conductorId: v })}>
                <option value="">None</option>
                {conductorOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Stop / landmark"><Input className={inputClass} value={t.eventForm.stopName} onChange={e => t.setEventForm({ ...t.eventForm, stopName: e.target.value })} /></Field>
            <Field label="Notes"><Input className={inputClass} value={t.eventForm.notes} onChange={e => t.setEventForm({ ...t.eventForm, notes: e.target.value })} /></Field>
            <div className="flex items-end"><Button size="sm" disabled={t.saving || !t.eventForm.studentId} onClick={() => t.run(() => t.post('/api/school/transport/events', t.eventForm), 'Transport event recorded — parents notified.')}><Plus className="mr-1 h-4 w-4" />Record event</Button></div>
          </div>
        )}
      </div>
      <div className={cardClass}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Time</th><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Event</th><th className="py-2 pr-3">Route / Vehicle</th><th className="py-2 pr-3">Driver / Conductor</th><th className="py-2 pr-3">Stop</th><th className="py-2 pr-3">Notified</th></tr></thead>
            <tbody>
              {data.events.map((e: Row) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{fmtDateTime(e.eventTime)}</td>
                  <td className="py-2 pr-3 font-medium">{e.studentName}<div className="text-xs text-muted-foreground">{e.admissionNo}</div></td>
                  <td className="py-2 pr-3"><Badge tone={e.eventType === 'picked_up' ? 'blue' : e.eventType === 'dropped_off' ? 'green' : 'red'}>{e.eventType?.replace('_', ' ')}</Badge></td>
                  <td className="py-2 pr-3 text-xs">{[e.vehicleType ? `${e.vehicleType} · ${e.vehicleName || ''}`.trim() : e.vehicleName, e.routeName].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="py-2 pr-3 text-xs">
                    {[e.driverName, e.conductorName].filter(Boolean).length ? (
                      <span className="flex items-center gap-1.5">
                        {e.driverPhoto && <img src={e.driverPhoto} alt="" className="h-5 w-5 rounded-full object-cover" />}
                        <span>{[e.driverName ? `D: ${e.driverName}` : null, e.conductorName ? `C: ${e.conductorName}` : null].filter(Boolean).join(' · ')}</span>
                      </span>
                    ) : '—'}
                  </td>
                  <td className="py-2 pr-3 text-xs">{e.stopName || '—'}{e.notes ? <div className="text-muted-foreground">{e.notes}</div> : null}</td>
                  <td className="py-2 pr-3 text-xs">{e.notifiedChannels ? <span className="text-emerald-600">{[e.notifiedChannels.email ? 'email' : null, e.notifiedChannels.sms ? 'SMS' : null].filter(Boolean).join(' + ') || 'attempted'}</span> : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              ))}
              {data.events.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No transport events for this date.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/* ================= Pick-ups & Drop-offs ================= */

export function SchoolPickupsPage() {
  const perms = useSchoolPerms()
  const { canViewPickups, canManagePickups } = perms
  const [loading, setLoading] = useState(true)
  const [pickups, setPickups] = useState<{ authorized: Row[]; events: Row[]; students: Row[] }>({ authorized: [], events: [], students: [] })
  const [authForm, setAuthForm] = useState({ studentId: '', name: '', relationship: '', phone: '', idNumber: '', permitNumber: '', vehiclePlate: '', vehicleType: '', isPrimary: false, notes: '' })
  const [eventForm, setEventForm] = useState({ studentId: '', pickupPersonId: '', personName: '', phone: '', relationship: '', permitNumber: '', vehiclePlate: '', vehicleType: '', staffName: '', eventType: 'picked_up', notes: '' })

  const load = useCallback(async () => {
    if (!canViewPickups) { setLoading(false); return }
    setLoading(true)
    try {
      const data = await request<any>('/api/school/pickups')
      setPickups({ authorized: data.authorized || [], events: data.events || [], students: data.students || [] })
    } finally { setLoading(false) }
  }, [canViewPickups])
  useEffect(() => { void load() }, [load])
  const fb = useFeedback(load)

  if (loading) return <div className="flex items-center gap-2 p-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading pick-ups…</div>
  if (!canViewPickups) return <Header title="Pick-ups & Drop-offs" subtitle="Not available on your plan" />

  const authorizedForStudent = (studentId: string) => pickups.authorized.filter(p => p.studentId === studentId && p.isActive)
  const emptyAuth = { studentId: '', name: '', relationship: '', phone: '', idNumber: '', permitNumber: '', vehiclePlate: '', vehicleType: '', isPrimary: false, notes: '' }
  const emptyEvent = { studentId: '', pickupPersonId: '', personName: '', phone: '', relationship: '', permitNumber: '', vehiclePlate: '', vehicleType: '', staffName: '', eventType: 'picked_up', notes: '' }

  return (
    <div className="space-y-5">
      <Header title="Pick-ups & Drop-offs" subtitle="Authorized collectors and gate events — parents are notified by SMS and email" />
      <PageAlerts error={fb.error} notice={fb.notice} />
      <AuthorizedSection
        data={pickups} form={authForm} setForm={setAuthForm} canManage={canManagePickups} saving={fb.saving}
        onAdd={() => fb.run(() => fb.post('/api/school/pickups/authorized', authForm).then(() => setAuthForm(emptyAuth)), 'Authorized pickup person saved.')}
        onRemove={(id: string) => fb.run(() => fb.del(`/api/school/pickups/authorized/${id}`), 'Pickup person removed.')}
      />
      <GateEventsSection
        data={pickups} form={eventForm} setForm={setEventForm} canManage={canManagePickups} saving={fb.saving}
        authorizedForStudent={authorizedForStudent}
        onEvent={() => fb.run(() => fb.post('/api/school/pickups/events', eventForm).then(() => setEventForm(emptyEvent)), 'Pick-up event recorded — parents notified.')}
      />
    </div>
  )
}

function AuthorizedSection({ data, form, setForm, canManage, saving, onAdd, onRemove }: any) {
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">Authorized persons ({data.authorized.filter((p: Row) => p.isActive).length})</h2>
      {canManage && (
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold">Add authorized pickup person</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Student">
              <Select value={form.studentId} onChange={v => setForm({ ...form, studentId: v })}>
                <option value="">Select student</option>
                {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
              </Select>
            </Field>
            <Field label="Full name *"><Input className={inputClass} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Relationship"><Input className={inputClass} placeholder="Aunt, driver, grandparent…" value={form.relationship} onChange={e => setForm({ ...form, relationship: e.target.value })} /></Field>
            <Field label="Phone"><Input className={inputClass} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="ID number"><Input className={inputClass} value={form.idNumber} onChange={e => setForm({ ...form, idNumber: e.target.value })} /></Field>
            <Field label="Driver permit no."><Input className={inputClass} value={form.permitNumber} onChange={e => setForm({ ...form, permitNumber: e.target.value })} /></Field>
            <Field label="Vehicle type"><Input className={inputClass} placeholder="Car, van, bus…" value={form.vehicleType} onChange={e => setForm({ ...form, vehicleType: e.target.value })} /></Field>
            <Field label="Vehicle plate"><Input className={inputClass} value={form.vehiclePlate} onChange={e => setForm({ ...form, vehiclePlate: e.target.value })} /></Field>
            <Field label="Notes"><Input className={inputClass} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={form.isPrimary} onChange={e => setForm({ ...form, isPrimary: e.target.checked })} />Primary contact</label>
            <div className="flex items-end"><Button size="sm" disabled={saving || !form.studentId || !form.name} onClick={onAdd}><Plus className="mr-1 h-4 w-4" />Add person</Button></div>
          </div>
        </div>
      )}
      <div className={cardClass}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Relationship</th><th className="py-2 pr-3">Phone</th><th className="py-2 pr-3">ID</th><th className="py-2 pr-3">Status</th>{canManage && <th className="py-2 pr-3"></th>}</tr></thead>
            <tbody>
              {data.authorized.map((p: Row) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{p.studentName}<div className="text-xs text-muted-foreground">{p.className || ''}</div></td>
                  <td className="py-2 pr-3">{p.name}{p.isPrimary && <Badge tone="blue">primary</Badge>}{(p.vehiclePlate || p.vehicleType) && <div className="text-xs text-muted-foreground">{[p.vehicleType, p.vehiclePlate].filter(Boolean).join(' · ')}{p.permitNumber ? ` · permit ${p.permitNumber}` : ''}</div>}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{p.relationship || '—'}</td>
                  <td className="py-2 pr-3">{p.phone || '—'}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{p.idNumber || '—'}</td>
                  <td className="py-2 pr-3">{p.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  {canManage && <td className="py-2 pr-3"><button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => onRemove(p.id)}><Trash2 className="h-4 w-4" /></button></td>}
                </tr>
              ))}
              {data.authorized.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No authorized pickup persons yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function GateEventsSection({ data, form, setForm, canManage, saving, authorizedForStudent, onEvent }: any) {
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">Gate events ({data.events.length})</h2>
      {canManage && (
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold">Record pick-up / drop-off</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Student">
              <Select value={form.studentId} onChange={v => setForm({ ...form, studentId: v, pickupPersonId: '', personName: '', phone: '', relationship: '', permitNumber: '', vehiclePlate: '', vehicleType: '', staffName: '' })}>
                <option value="">Select student</option>
                {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
              </Select>
            </Field>
            <Field label="Authorized person">
              <Select value={form.pickupPersonId} onChange={v => {
                const person = authorizedForStudent(form.studentId).find((p: Row) => p.id === v)
                setForm({ ...form, pickupPersonId: v, personName: person?.name || form.personName, phone: person?.phone || form.phone, relationship: person?.relationship || form.relationship, permitNumber: person?.permitNumber || form.permitNumber, vehiclePlate: person?.vehiclePlate || form.vehiclePlate, vehicleType: person?.vehicleType || form.vehicleType })
              }}>
                <option value="">Other / walk-in person</option>
                {authorizedForStudent(form.studentId).map((p: Row) => <option key={p.id} value={p.id}>{p.name}{p.relationship ? ` (${p.relationship})` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Person name *"><Input className={inputClass} value={form.personName} onChange={e => setForm({ ...form, personName: e.target.value, pickupPersonId: '' })} /></Field>
            <Field label="Relationship"><Input className={inputClass} value={form.relationship} onChange={e => setForm({ ...form, relationship: e.target.value })} /></Field>
            <Field label="Phone"><Input className={inputClass} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="Driver permit no."><Input className={inputClass} value={form.permitNumber} onChange={e => setForm({ ...form, permitNumber: e.target.value })} /></Field>
            <Field label="Vehicle type"><Input className={inputClass} placeholder="Car, van, bus…" value={form.vehicleType} onChange={e => setForm({ ...form, vehicleType: e.target.value })} /></Field>
            <Field label="Vehicle plate"><Input className={inputClass} value={form.vehiclePlate} onChange={e => setForm({ ...form, vehiclePlate: e.target.value })} /></Field>
            <Field label="Teacher / conductor"><Input className={inputClass} placeholder="Staff supervising" value={form.staffName} onChange={e => setForm({ ...form, staffName: e.target.value })} /></Field>
            <Field label="Event">
              <Select value={form.eventType} onChange={v => setForm({ ...form, eventType: v })}>
                <option value="picked_up">Picked up (leaving school)</option><option value="dropped_off">Dropped off (arriving school)</option>
              </Select>
            </Field>
            <Field label="Notes"><Input className={inputClass} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
            <div className="flex items-end"><Button size="sm" disabled={saving || !form.studentId || !form.personName} onClick={onEvent}><Plus className="mr-1 h-4 w-4" />Record event</Button></div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Selecting an authorized person auto-fills their details (including vehicle permit and plate) and marks the event as authorized. Record the driver name, permit number, vehicle plate and accompanying teacher/conductor for every pick-up. Parents are notified by SMS and email.</p>
        </div>
      )}
      <div className={cardClass}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Time</th><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Event</th><th className="py-2 pr-3">Person</th><th className="py-2 pr-3">Authorized</th><th className="py-2 pr-3">Notes</th></tr></thead>
            <tbody>
              {data.events.map((e: Row) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{fmtDateTime(e.eventAt)}</td>
                  <td className="py-2 pr-3 font-medium">{e.studentName}<div className="text-xs text-muted-foreground">{e.admissionNo}</div></td>
                  <td className="py-2 pr-3"><Badge tone={e.eventType === 'picked_up' ? 'blue' : 'green'}>{e.eventType?.replace('_', ' ')}</Badge></td>
                  <td className="py-2 pr-3">{e.personName}{e.relationship ? <span className="text-muted-foreground"> · {e.relationship}</span> : null}{e.phone ? <div className="text-xs text-muted-foreground">{e.phone}</div> : null}
                    {(e.vehiclePlate || e.vehicleType || e.permitNumber) && <div className="text-xs text-muted-foreground">{[e.vehicleType, e.vehiclePlate ? `plate ${e.vehiclePlate}` : null, e.permitNumber ? `permit ${e.permitNumber}` : null].filter(Boolean).join(' · ')}</div>}
                    {e.staffName && <div className="text-xs text-muted-foreground">Staff: {e.staffName}</div>}</td>
                  <td className="py-2 pr-3">{e.authorized ? <Badge tone="green">Yes</Badge> : <Badge tone="red">No</Badge>}</td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{e.notes || '—'}</td>
                </tr>
              ))}
              {data.events.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No pick-up events recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/* ================= Parent Messages ================= */

export function SchoolParentMessagesPage() {
  const perms = useSchoolPerms()
  return (
    <div className="space-y-5">
      <Header title="Parent Messages" subtitle="Inbox for messages sent by parents from the parent portal" />
      {!perms.canViewMessages
        ? <Header title="" subtitle="Not available on your plan" />
        : <MessagesSection canManage={perms.canManageMessages} />}
    </div>
  )
}

function MessagesSection({ canManage }: { canManage: boolean }) {
  const [threads, setThreads] = useState<Row[]>([])
  const [activeId, setActiveId] = useState('')
  const [messages, setMessages] = useState<Row[]>([])
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const loadThreads = useCallback(() => {
    return request<any>('/api/school/messages/threads')
      .then(d => {
        const list = d.threads || []
        setThreads(list)
        setActiveId(prev => prev || list[0]?.id || '')
      })
      .catch(e => setError(e.message))
  }, [])

  useEffect(() => { setLoading(true); void loadThreads().finally(() => setLoading(false)) }, [loadThreads])

  useEffect(() => {
    if (!activeId) { setMessages([]); return }
    request<any>(`/api/school/messages/threads/${activeId}/messages`)
      .then(d => setMessages(d.messages || []))
      .catch(e => setError(e.message))
  }, [activeId])

  const send = async () => {
    const body = reply.trim()
    if (!body || !activeId || sending) return
    setSending(true); setError('')
    try {
      await request(`/api/school/messages/threads/${activeId}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
      })
      setReply('')
      const d = await request<any>(`/api/school/messages/threads/${activeId}/messages`)
      setMessages(d.messages || [])
      await loadThreads()
    } catch (e: any) { setError(e.message) } finally { setSending(false) }
  }

  const threadLabel = (t: Row) => `${t.guardianName || 'Parent'}${t.studentName ? ` — ${t.studentName}` : ''}`

  return (
    <div className="flex h-[calc(100vh-13rem)] min-h-[420px] gap-4">
      <div className={`w-full shrink-0 flex-col rounded-xl border border-border bg-card sm:w-72 ${activeId ? 'hidden sm:flex' : 'flex'}`}>
        <div className="border-b border-border px-4 py-3 text-sm font-semibold">Parent conversations</div>
        <div className="flex-1 overflow-y-auto">
          {loading && <p className="p-4 text-center text-xs text-muted-foreground">Loading…</p>}
          {!loading && threads.length === 0 && <p className="p-4 text-center text-xs text-muted-foreground">No parent messages yet.</p>}
          {threads.map(t => (
            <button key={t.id} type="button" onClick={() => setActiveId(t.id)}
              className={`flex w-full items-start gap-2 border-b border-border px-3 py-3 text-left text-sm hover:bg-muted/50 ${activeId === t.id ? 'bg-primary/5' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{threadLabel(t)}</p>
                <p className="truncate text-xs text-muted-foreground">{t.lastMessage || 'No messages yet'}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{fmtDateTime(t.lastMessageAt || t.createdAt)}</p>
              </div>
              {(t.staffUnreadCount || 0) > 0 && <span className="mt-1 grid h-5 min-w-5 place-items-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">{t.staffUnreadCount}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className={`min-w-0 flex-1 flex-col rounded-xl border border-border bg-card ${activeId ? 'flex' : 'hidden sm:flex'}`}>
        {!activeId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
            <MessageSquare className="h-8 w-8" />
            <p>Select a conversation. Parents message the school only — they cannot see each other's threads.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <button type="button" onClick={() => setActiveId('')} className="rounded p-1 hover:bg-muted sm:hidden"><span className="text-xs">← Back</span></button>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{threadLabel(threads.find(t => t.id === activeId) || {})}</p>
                <p className="truncate text-xs text-muted-foreground">{threads.find(t => t.id === activeId)?.guardianEmail}</p>
              </div>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {messages.map(m => {
                const mine = m.senderType === 'staff'
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      <p className={`mt-1 text-[10px] ${mine ? 'opacity-70' : 'text-muted-foreground'}`}>
                        {mine ? 'You' : (m.senderName || 'Parent')} · {fmtDateTime(m.createdAt)}
                      </p>
                    </div>
                  </div>
                )
              })}
              {messages.length === 0 && <p className="py-8 text-center text-xs text-muted-foreground">No messages in this conversation yet.</p>}
            </div>
            <div className="border-t border-border p-3">
              {!canManage ? (
                <p className="py-1 text-center text-xs text-muted-foreground">You have view-only access — ask an administrator for the manage permission to reply.</p>
              ) : (
                <>
                  {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
                  <div className="flex gap-2">
                    <Input value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} placeholder="Reply to parent…" className="flex-1" />
                    <Button onClick={() => void send()} disabled={sending || !reply.trim()} size="icon" aria-label="Send reply"><Send className="h-4 w-4" /></Button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
