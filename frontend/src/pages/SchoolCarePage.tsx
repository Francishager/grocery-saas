import { useCallback, useEffect, useState } from 'react'
import {
  Ambulance, Bus, Camera, Loader2, MessageSquare, Plus, Search, Send, Trash2, UserCheck,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Row = Record<string, any>
type CareTab = 'wellness' | 'transport' | 'pickups' | 'messages'
type TransportSubTab = 'setup' | 'staff' | 'assignments' | 'events'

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

export default function SchoolCarePage() {
  const { hasPermission: granted } = useJWTAuth()
  const { hasFeature } = useFeatureAccess()
  const featureOn = useCallback((name: string) => hasFeature(name), [hasFeature])
  const hasPermission = useCallback((key: string | string[]) => {
    const keys = Array.isArray(key) ? key : [key]
    return keys.some(granted)
  }, [granted])

  const canViewWellness = featureOn('school.wellness') && hasPermission(['canViewSchoolWellness', 'canCreateSchoolWellness', 'canEditSchoolWellness'])
  const canManageWellness = featureOn('school.wellness') && hasPermission(['canCreateSchoolWellness', 'canEditSchoolWellness'])
  const canViewTransport = featureOn('school.transport') && hasPermission(['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport'])
  const canManageTransport = featureOn('school.transport') && hasPermission(['canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport'])
  const canViewPickups = featureOn('school.pickups') && hasPermission(['canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups'])
  const canManagePickups = featureOn('school.pickups') && hasPermission(['canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups'])
  const canViewMessages = featureOn('school.messages') && hasPermission(['canViewSchoolParentMessages', 'canCreateSchoolParentMessages'])
  const canManageMessages = featureOn('school.messages') && hasPermission('canCreateSchoolParentMessages')

  const [tab, setTab] = useState<CareTab>(canViewWellness ? 'wellness' : canViewTransport ? 'transport' : canViewPickups ? 'pickups' : 'messages')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [students, setStudents] = useState<Row[]>([])
  const [classes, setClasses] = useState<Row[]>([])

  // wellness
  const [wellness, setWellness] = useState<{ visits: Row[]; active: Row[] }>({ visits: [], active: [] })
  const [wellnessQuery, setWellnessQuery] = useState('')
  const [wellnessStatus, setWellnessStatus] = useState('')
  const [checkInForm, setCheckInForm] = useState({ studentId: '', symptoms: '', temperature: '', notes: '' })
  const [visitEdit, setVisitEdit] = useState<Record<string, { diagnosis: string; treatment: string; notes: string }>>({})
  const [expandedVisitId, setExpandedVisitId] = useState('')

  // transport
  const [transport, setTransport] = useState<{ vehicles: Row[]; routes: Row[]; stops: Row[]; assignments: Row[]; events: Row[]; students: Row[]; staff: Row[] }>({ vehicles: [], routes: [], stops: [], assignments: [], events: [], students: [], staff: [] })
  const [transportSub, setTransportSub] = useState<TransportSubTab>('setup')
  const [eventsDate, setEventsDate] = useState(today())
  const [vehicleForm, setVehicleForm] = useState({ name: '', registrationNo: '', capacity: '', vehicleType: 'other', driverId: '', conductorId: '' })
  const [routeForm, setRouteForm] = useState({ name: '', vehicleId: '', description: '' })
  const [stopForm, setStopForm] = useState({ routeId: '', name: '', landmark: '', sequence: '' })
  const [assignForm, setAssignForm] = useState({ studentId: '', routeId: '', stopId: '', direction: 'both' })
  const [eventForm, setEventForm] = useState({ studentId: '', eventType: 'picked_up', routeId: '', vehicleId: '', driverId: '', conductorId: '', stopName: '', notes: '' })
  const [staffForm, setStaffForm] = useState({ name: '', role: 'driver', phone: '', email: '', licenseNo: '', nationalId: '', notes: '' })

  // pickups
  const [pickups, setPickups] = useState<{ authorized: Row[]; events: Row[]; students: Row[] }>({ authorized: [], events: [], students: [] })
  const [authForm, setAuthForm] = useState({ studentId: '', name: '', relationship: '', phone: '', idNumber: '', permitNumber: '', vehiclePlate: '', vehicleType: '', isPrimary: false, notes: '' })
  const [eventPickForm, setEventPickForm] = useState({ studentId: '', pickupPersonId: '', personName: '', phone: '', relationship: '', permitNumber: '', vehiclePlate: '', vehicleType: '', staffName: '', eventType: 'picked_up', notes: '' })
  const [expandedAuthId, setExpandedAuthId] = useState('')

  const loadWellness = useCallback(async () => {
    if (!canViewWellness) return
    const params = new URLSearchParams()
    if (wellnessQuery.trim()) params.set('q', wellnessQuery.trim())
    if (wellnessStatus) params.set('status', wellnessStatus)
    const data = await request<any>(`/api/school/wellness?${params}`)
    setWellness({ visits: data.visits || [], active: data.active || [] })
  }, [canViewWellness, wellnessQuery, wellnessStatus])

  const loadTransport = useCallback(async () => {
    if (!canViewTransport) return
    const data = await request<any>(`/api/school/transport?date=${eventsDate}`)
    setTransport({ vehicles: data.vehicles || [], routes: data.routes || [], stops: data.stops || [], assignments: data.assignments || [], events: data.events || [], students: data.students || [], staff: data.staff || [] })
  }, [canViewTransport, eventsDate])

  const loadPickups = useCallback(async () => {
    if (!canViewPickups) return
    const data = await request<any>('/api/school/pickups')
    setPickups({ authorized: data.authorized || [], events: data.events || [], students: data.students || [] })
  }, [canViewPickups])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const jobs: Promise<void>[] = [loadWellness(), loadTransport(), loadPickups()]
      jobs.push(request<any>('/api/school/academics').then(d => setClasses(d.classes || [])).catch(() => {}))
      // students for wellness dropdown — prefer transport list, else fetch students endpoint
      jobs.push((async () => {
        if (transport.students.length) { setStudents(transport.students); return }
        const data = await request<any>('/api/school/students').catch(() => null)
        if (data?.students) setStudents(data.students)
      })())
      await Promise.all(jobs)
    } catch (e: any) {
      setError(e.message || 'Could not load school care data.')
    } finally { setLoading(false) }
  }, [loadWellness, loadTransport, loadPickups])

  useEffect(() => { load() }, [load])
  useEffect(() => { if (students.length === 0 && transport.students.length) setStudents(transport.students) }, [transport.students, students.length])

  const run = async (fn: () => Promise<any>, okMessage?: string) => {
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
  }

  const post = (path: string, body: any, method = 'POST') => request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const patch = (path: string, body: any) => post(path, body, 'PATCH')
  const del = (path: string) => request(path, { method: 'DELETE' })

  const studentOptions = students.length ? students : transport.students
  const stopsForRoute = (routeId: string) => transport.stops.filter(s => s.routeId === routeId).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
  const authorizedForStudent = (studentId: string) => pickups.authorized.filter(p => p.studentId === studentId && p.isActive)

  if (loading) return <div className="flex items-center gap-2 p-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading school care…</div>

  const tabs: { id: CareTab; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'wellness', label: 'Sick Bay', icon: <Ambulance className="h-4 w-4" />, show: canViewWellness },
    { id: 'transport', label: 'Transport', icon: <Bus className="h-4 w-4" />, show: canViewTransport },
    { id: 'pickups', label: 'Pick-ups & Drop-offs', icon: <UserCheck className="h-4 w-4" />, show: canViewPickups },
    { id: 'messages', label: 'Parent Messages', icon: <MessageSquare className="h-4 w-4" />, show: canViewMessages },
  ]
  const visibleTabs = tabs.filter(t => t.show)

  return (
    <div className="space-y-5">
      <Header title="School Care & Transport" subtitle="Sick bay visits, school transport and authorized pick-ups with parent notifications" />
      {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        {visibleTabs.map(t => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${tab === t.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {tab === 'wellness' && canViewWellness && (
        <WellnessTab
          data={wellness} query={wellnessQuery} setQuery={setWellnessQuery} status={wellnessStatus} setStatus={setWellnessStatus}
          students={studentOptions} classes={classes} checkInForm={checkInForm} setCheckInForm={setCheckInForm}
          visitEdit={visitEdit} setVisitEdit={setVisitEdit} expandedVisitId={expandedVisitId} setExpandedVisitId={setExpandedVisitId}
          canManage={canManageWellness} saving={saving}
          onSearch={() => run(loadWellness)} onCheckIn={() => run(() => post('/api/school/wellness', checkInForm).then(() => setCheckInForm({ studentId: '', symptoms: '', temperature: '', notes: '' })), 'Student checked into the sick bay.')}
          onUpdate={(visitId: string, status: string) => {
            const edit = visitEdit[visitId] || { diagnosis: '', treatment: '', notes: '' }
            return run(() => patch(`/api/school/wellness/${visitId}`, { status, ...edit }), 'Visit updated.')
          }}
        />
      )}

      {tab === 'transport' && canViewTransport && (
        <TransportTab
          data={transport} sub={transportSub} setSub={setTransportSub} eventsDate={eventsDate} setEventsDate={setEventsDate}
          vehicleForm={vehicleForm} setVehicleForm={setVehicleForm} routeForm={routeForm} setRouteForm={setRouteForm}
          stopForm={stopForm} setStopForm={setStopForm} assignForm={assignForm} setAssignForm={setAssignForm}
          eventForm={eventForm} setEventForm={setEventForm}
          canManage={canManageTransport} saving={saving}
          stopsForRoute={stopsForRoute}
          onAddVehicle={() => run(() => post('/api/school/transport/vehicles', vehicleForm).then(() => setVehicleForm({ name: '', registrationNo: '', capacity: '', vehicleType: 'other', driverId: '', conductorId: '' })), 'Vehicle saved.')}
          onAddRoute={() => run(() => post('/api/school/transport/routes', routeForm).then(() => setRouteForm({ name: '', vehicleId: '', description: '' })), 'Route saved.')}
          onAddStop={() => run(() => post('/api/school/transport/stops', stopForm).then(() => setStopForm({ routeId: '', name: '', landmark: '', sequence: '' })), 'Stop saved.')}
          onRemoveStop={(stopId: string) => run(() => del(`/api/school/transport/stops/${stopId}`), 'Stop removed.')}
          onAssign={() => run(() => post('/api/school/transport/assignments', assignForm), 'Student assigned to route.')}
          onRemoveAssignment={(id: string) => run(() => del(`/api/school/transport/assignments/${id}`), 'Assignment removed.')}
          onEvent={() => run(() => post('/api/school/transport/events', eventForm), 'Transport event recorded — parents notified.')}
          staffForm={staffForm} setStaffForm={setStaffForm}
          onAddStaff={() => run(() => post('/api/school/transport/staff', staffForm).then(() => setStaffForm({ name: '', role: 'driver', phone: '', email: '', licenseNo: '', nationalId: '', notes: '' })), 'Staff member registered.')}
          onRemoveStaff={(staffId: string) => run(() => del(`/api/school/transport/staff/${staffId}`), 'Staff member removed.')}
          onUploadStaffPhoto={async (staffId: string, file: File) => {
            setSaving(true); setError(''); setNotice('')
            try {
              const form = new FormData(); form.append('file', file)
              const res = await apiFetch(`/api/school/transport/staff/${staffId}/photo`, { method: 'POST', body: form })
              const data = await res.json().catch(() => ({}))
              if (!res.ok) throw new Error(data.error || 'Upload failed.')
              setNotice('Photo uploaded.')
              await load()
            } catch (e: any) { setError(e.message || 'Upload failed.') } finally { setSaving(false) }
          }}
        />
      )}

      {tab === 'pickups' && canViewPickups && (
        <PickupsTab
          data={pickups} authForm={authForm} setAuthForm={setAuthForm}
          eventForm={eventPickForm} setEventForm={setEventPickForm}
          expandedAuthId={expandedAuthId} setExpandedAuthId={setExpandedAuthId}
          canManage={canManagePickups} saving={saving}
          authorizedForStudent={authorizedForStudent}
          onAddAuth={() => run(() => post('/api/school/pickups/authorized', authForm).then(() => setAuthForm({ studentId: '', name: '', relationship: '', phone: '', idNumber: '', permitNumber: '', vehiclePlate: '', vehicleType: '', isPrimary: false, notes: '' })), 'Authorized pickup person saved.')}
          onRemoveAuth={(id: string) => run(() => del(`/api/school/pickups/authorized/${id}`), 'Pickup person removed.')}
          onEvent={() => run(() => post('/api/school/pickups/events', eventPickForm), 'Pick-up event recorded — parents notified.')}
        />
      )}

      {tab === 'messages' && canViewMessages && <MessagesTab canManage={canManageMessages} />}
    </div>
  )
}

/* ================= Parent Messages ================= */

function MessagesTab({ canManage }: { canManage: boolean }) {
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
              <button type="button" onClick={() => setActiveId('')} className="rounded p-1 hover:bg-muted sm:hidden"><Search className="hidden" /><span className="text-xs">← Back</span></button>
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

/* ================= Sick Bay ================= */
function WellnessTab({ data, query, setQuery, status, setStatus, students, checkInForm, setCheckInForm, visitEdit, setVisitEdit, expandedVisitId, setExpandedVisitId, canManage, saving, onSearch, onCheckIn, onUpdate }: any) {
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

/* ================= Transport ================= */
function TransportTab(props: any) {
  const { data, sub, setSub, eventsDate, setEventsDate, canManage, saving } = props
  const subs: { id: TransportSubTab; label: string }[] = [
    { id: 'setup', label: 'Vehicles, Routes & Stops' },
    { id: 'staff', label: `Drivers & Conductors (${data.staff.length})` },
    { id: 'assignments', label: `Student Assignments (${data.assignments.length})` },
    { id: 'events', label: `Trip Events (${data.events.length})` },
  ]
  const driverOptions = data.staff.filter((s: Row) => s.isActive && ['driver', 'driver_conductor'].includes(s.role))
  const conductorOptions = data.staff.filter((s: Row) => s.isActive && ['conductor', 'driver_conductor'].includes(s.role))
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {subs.map(s => <button key={s.id} type="button" onClick={() => setSub(s.id)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${sub === s.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{s.label}</button>)}
      </div>

      {sub === 'setup' && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className={cardClass}>
            <h3 className="mb-3 text-sm font-semibold">Vehicles</h3>
            {canManage && (
              <div className="mb-4 space-y-2">
                <Input className={inputClass} placeholder="Vehicle name *" value={props.vehicleForm.name} onChange={e => props.setVehicleForm({ ...props.vehicleForm, name: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <Select value={props.vehicleForm.vehicleType} onChange={v => props.setVehicleForm({ ...props.vehicleForm, vehicleType: v })}>
                    <option value="van">Van</option><option value="bus">Bus</option><option value="minibus">Minibus</option><option value="car">Car</option><option value="other">Other</option>
                  </Select>
                  <Input type="number" className={inputClass} placeholder="Capacity" value={props.vehicleForm.capacity} onChange={e => props.setVehicleForm({ ...props.vehicleForm, capacity: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={props.vehicleForm.driverId} onChange={v => props.setVehicleForm({ ...props.vehicleForm, driverId: v })}>
                    <option value="">Driver</option>
                    {driverOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                  <Select value={props.vehicleForm.conductorId} onChange={v => props.setVehicleForm({ ...props.vehicleForm, conductorId: v })}>
                    <option value="">Conductor</option>
                    {conductorOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </div>
                <Button size="sm" disabled={saving || !props.vehicleForm.name} onClick={props.onAddVehicle}><Plus className="mr-1 h-4 w-4" />Add vehicle</Button>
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
                <Input className={inputClass} placeholder="Route name *" value={props.routeForm.name} onChange={e => props.setRouteForm({ ...props.routeForm, name: e.target.value })} />
                <Select value={props.routeForm.vehicleId} onChange={v => props.setRouteForm({ ...props.routeForm, vehicleId: v })}>
                  <option value="">Assign vehicle (optional)</option>
                  {data.vehicles.map((v: Row) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
                <Input className={inputClass} placeholder="Description" value={props.routeForm.description} onChange={e => props.setRouteForm({ ...props.routeForm, description: e.target.value })} />
                <Button size="sm" disabled={saving || !props.routeForm.name} onClick={props.onAddRoute}><Plus className="mr-1 h-4 w-4" />Add route</Button>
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
                <Select value={props.stopForm.routeId} onChange={v => props.setStopForm({ ...props.stopForm, routeId: v })}>
                  <option value="">Select route *</option>
                  {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
                <Input className={inputClass} placeholder="Stop name *" value={props.stopForm.name} onChange={e => props.setStopForm({ ...props.stopForm, name: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <Input className={inputClass} placeholder="Landmark" value={props.stopForm.landmark} onChange={e => props.setStopForm({ ...props.stopForm, landmark: e.target.value })} />
                  <Input type="number" className={inputClass} placeholder="Sequence" value={props.stopForm.sequence} onChange={e => props.setStopForm({ ...props.stopForm, sequence: e.target.value })} />
                </div>
                <Button size="sm" disabled={saving || !props.stopForm.routeId || !props.stopForm.name} onClick={props.onAddStop}><Plus className="mr-1 h-4 w-4" />Add stop</Button>
              </div>
            )}
            <ul className="space-y-1 text-sm">
              {data.routes.map((r: Row) => {
                const stops = props.stopsForRoute(r.id)
                if (!stops.length) return null
                return (
                  <li key={r.id}>
                    <div className="text-xs font-semibold text-muted-foreground">{r.name}</div>
                    {stops.map((s: Row) => (
                      <div key={s.id} className="flex items-center justify-between py-1 pl-3">
                        <span>{s.sequence ? `${s.sequence}. ` : ''}{s.name}{s.landmark ? <span className="text-muted-foreground"> — {s.landmark}</span> : null}</span>
                        {canManage && <button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => props.onRemoveStop(s.id)}><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    ))}
                  </li>
                )
              })}
              {data.stops.length === 0 && <li className="text-muted-foreground">No stops yet.</li>}
            </ul>
          </div>
        </div>
      )}

      {sub === 'staff' && (
        <div className="grid gap-5 lg:grid-cols-5">
          {canManage && (
            <div className={`${cardClass} lg:col-span-2`}>
              <h3 className="mb-3 text-sm font-semibold">Register driver / conductor</h3>
              <div className="space-y-2">
                <Input className={inputClass} placeholder="Full name *" value={props.staffForm.name} onChange={e => props.setStaffForm({ ...props.staffForm, name: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <Select value={props.staffForm.role} onChange={v => props.setStaffForm({ ...props.staffForm, role: v })}>
                    <option value="driver">Driver</option><option value="conductor">Conductor</option><option value="driver_conductor">Driver & conductor</option>
                  </Select>
                  <Input className={inputClass} placeholder="Phone" value={props.staffForm.phone} onChange={e => props.setStaffForm({ ...props.staffForm, phone: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input className={inputClass} placeholder="License / permit no." value={props.staffForm.licenseNo} onChange={e => props.setStaffForm({ ...props.staffForm, licenseNo: e.target.value })} />
                  <Input className={inputClass} placeholder="National ID" value={props.staffForm.nationalId} onChange={e => props.setStaffForm({ ...props.staffForm, nationalId: e.target.value })} />
                </div>
                <Input className={inputClass} placeholder="Email (optional)" value={props.staffForm.email} onChange={e => props.setStaffForm({ ...props.staffForm, email: e.target.value })} />
                <Input className={inputClass} placeholder="Notes (optional)" value={props.staffForm.notes} onChange={e => props.setStaffForm({ ...props.staffForm, notes: e.target.value })} />
                <Button size="sm" disabled={saving || !props.staffForm.name} onClick={props.onAddStaff}><Plus className="mr-1 h-4 w-4" />Register</Button>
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
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <label className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Upload photo">
                        <Camera className="h-4 w-4" />
                        <input type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) props.onUploadStaffPhoto(s.id, f); e.target.value = '' }} />
                      </label>
                      <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-red-600" onClick={() => props.onRemoveStaff(s.id)} title="Remove"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}
                </li>
              ))}
              {data.staff.length === 0 && <li className="text-muted-foreground">No drivers or conductors registered yet.</li>}
            </ul>
          </div>
        </div>
      )}

      {sub === 'assignments' && (
        <div className="space-y-5">
          {canManage && (
            <div className={cardClass}>
              <h3 className="mb-3 text-sm font-semibold">Assign student to route</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Field label="Student">
                  <Select value={props.assignForm.studentId} onChange={v => props.setAssignForm({ ...props.assignForm, studentId: v, stopId: '' })}>
                    <option value="">Select student</option>
                    {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}{s.admissionNo ? ` (${s.admissionNo})` : ''}</option>)}
                  </Select>
                </Field>
                <Field label="Route">
                  <Select value={props.assignForm.routeId} onChange={v => props.setAssignForm({ ...props.assignForm, routeId: v, stopId: '' })}>
                    <option value="">Select route</option>
                    {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </Field>
                <Field label="Stop">
                  <Select value={props.assignForm.stopId} onChange={v => props.setAssignForm({ ...props.assignForm, stopId: v })}>
                    <option value="">School / no stop</option>
                    {props.stopsForRoute(props.assignForm.routeId).map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
                <Field label="Direction">
                  <Select value={props.assignForm.direction} onChange={v => props.setAssignForm({ ...props.assignForm, direction: v })}>
                    <option value="both">Pickup & drop-off</option><option value="pickup">Pickup only</option><option value="dropoff">Drop-off only</option>
                  </Select>
                </Field>
                <div className="flex items-end"><Button size="sm" disabled={saving || !props.assignForm.studentId || !props.assignForm.routeId} onClick={props.onAssign}><Plus className="mr-1 h-4 w-4" />Assign</Button></div>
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
                      {canManage && <td className="py-2 pr-3"><button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => props.onRemoveAssignment(a.id)}><Trash2 className="h-4 w-4" /></button></td>}
                    </tr>
                  ))}
                  {data.assignments.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No transport assignments yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {sub === 'events' && (
        <div className="space-y-5">
          <div className={cardClass}>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <Field label="Event date"><Input type="date" className={inputClass} value={eventsDate} onChange={e => setEventsDate(e.target.value)} /></Field>
              <p className="pb-2 text-xs text-muted-foreground">Parents are notified by SMS and email for every event recorded.</p>
            </div>
            {canManage && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Student">
                  <Select value={props.eventForm.studentId} onChange={v => props.setEventForm({ ...props.eventForm, studentId: v })}>
                    <option value="">Select student</option>
                    {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
                  </Select>
                </Field>
                <Field label="Event">
                  <Select value={props.eventForm.eventType} onChange={v => props.setEventForm({ ...props.eventForm, eventType: v })}>
                    <option value="picked_up">Picked up (from school)</option><option value="dropped_off">Dropped off (to school)</option><option value="no_show">Did not board</option>
                  </Select>
                </Field>
                <Field label="Route">
                  <Select value={props.eventForm.routeId} onChange={v => props.setEventForm({ ...props.eventForm, routeId: v })}>
                    <option value="">Select route</option>
                    {data.routes.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </Field>
                <Field label="Vehicle">
                  <Select value={props.eventForm.vehicleId} onChange={v => {
                    const veh = data.vehicles.find((x: Row) => x.id === v)
                    props.setEventForm({ ...props.eventForm, vehicleId: v, driverId: veh?.driverId || props.eventForm.driverId, conductorId: veh?.conductorId || props.eventForm.conductorId })
                  }}>
                    <option value="">Select vehicle</option>
                    {data.vehicles.map((v: Row) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </Select>
                </Field>
                <Field label="Driver">
                  <Select value={props.eventForm.driverId} onChange={v => props.setEventForm({ ...props.eventForm, driverId: v })}>
                    <option value="">Auto (vehicle driver)</option>
                    {driverOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
                <Field label="Conductor">
                  <Select value={props.eventForm.conductorId} onChange={v => props.setEventForm({ ...props.eventForm, conductorId: v })}>
                    <option value="">None</option>
                    {conductorOptions.map((s: Row) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
                <Field label="Stop / landmark"><Input className={inputClass} value={props.eventForm.stopName} onChange={e => props.setEventForm({ ...props.eventForm, stopName: e.target.value })} /></Field>
                <Field label="Notes"><Input className={inputClass} value={props.eventForm.notes} onChange={e => props.setEventForm({ ...props.eventForm, notes: e.target.value })} /></Field>
                <div className="flex items-end"><Button size="sm" disabled={saving || !props.eventForm.studentId} onClick={props.onEvent}><Plus className="mr-1 h-4 w-4" />Record event</Button></div>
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
      )}
    </div>
  )
}

/* ================= Pick-ups & Drop-offs ================= */
function PickupsTab(props: any) {
  const { data, canManage, saving } = props
  const [sub, setSub] = useState<'authorized' | 'events'>('authorized')
  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <button type="button" onClick={() => setSub('authorized')} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${sub === 'authorized' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>Authorized persons ({data.authorized.filter((p: Row) => p.isActive).length})</button>
        <button type="button" onClick={() => setSub('events')} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${sub === 'events' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>Gate events ({data.events.length})</button>
      </div>

      {sub === 'authorized' && (
        <div className="space-y-5">
          {canManage && (
            <div className={cardClass}>
              <h3 className="mb-3 text-sm font-semibold">Add authorized pickup person</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Student">
                  <Select value={props.authForm.studentId} onChange={v => props.setAuthForm({ ...props.authForm, studentId: v })}>
                    <option value="">Select student</option>
                    {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
                  </Select>
                </Field>
                <Field label="Full name *"><Input className={inputClass} value={props.authForm.name} onChange={e => props.setAuthForm({ ...props.authForm, name: e.target.value })} /></Field>
                <Field label="Relationship"><Input className={inputClass} placeholder="Aunt, driver, grandparent…" value={props.authForm.relationship} onChange={e => props.setAuthForm({ ...props.authForm, relationship: e.target.value })} /></Field>
                <Field label="Phone"><Input className={inputClass} value={props.authForm.phone} onChange={e => props.setAuthForm({ ...props.authForm, phone: e.target.value })} /></Field>
                <Field label="ID number"><Input className={inputClass} value={props.authForm.idNumber} onChange={e => props.setAuthForm({ ...props.authForm, idNumber: e.target.value })} /></Field>
                <Field label="Driver permit no."><Input className={inputClass} value={props.authForm.permitNumber} onChange={e => props.setAuthForm({ ...props.authForm, permitNumber: e.target.value })} /></Field>
                <Field label="Vehicle type"><Input className={inputClass} placeholder="Car, van, bus…" value={props.authForm.vehicleType} onChange={e => props.setAuthForm({ ...props.authForm, vehicleType: e.target.value })} /></Field>
                <Field label="Vehicle plate"><Input className={inputClass} value={props.authForm.vehiclePlate} onChange={e => props.setAuthForm({ ...props.authForm, vehiclePlate: e.target.value })} /></Field>
                <Field label="Notes"><Input className={inputClass} value={props.authForm.notes} onChange={e => props.setAuthForm({ ...props.authForm, notes: e.target.value })} /></Field>
                <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={props.authForm.isPrimary} onChange={e => props.setAuthForm({ ...props.authForm, isPrimary: e.target.checked })} />Primary contact</label>
                <div className="flex items-end"><Button size="sm" disabled={saving || !props.authForm.studentId || !props.authForm.name} onClick={props.onAddAuth}><Plus className="mr-1 h-4 w-4" />Add person</Button></div>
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
                      {canManage && <td className="py-2 pr-3"><button type="button" className="text-muted-foreground hover:text-red-600" onClick={() => props.onRemoveAuth(p.id)}><Trash2 className="h-4 w-4" /></button></td>}
                    </tr>
                  ))}
                  {data.authorized.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No authorized pickup persons yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {sub === 'events' && (
        <div className="space-y-5">
          {canManage && (
            <div className={cardClass}>
              <h3 className="mb-3 text-sm font-semibold">Record pick-up / drop-off</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Student">
                  <Select value={props.eventForm.studentId} onChange={v => props.setEventForm({ ...props.eventForm, studentId: v, pickupPersonId: '', personName: '', phone: '', relationship: '', permitNumber: '', vehiclePlate: '', vehicleType: '', staffName: '' })}>
                    <option value="">Select student</option>
                    {data.students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}
                  </Select>
                </Field>
                <Field label="Authorized person">
                  <Select value={props.eventForm.pickupPersonId} onChange={v => {
                    const person = props.authorizedForStudent(props.eventForm.studentId).find((p: Row) => p.id === v)
                    props.setEventForm({ ...props.eventForm, pickupPersonId: v, personName: person?.name || props.eventForm.personName, phone: person?.phone || props.eventForm.phone, relationship: person?.relationship || props.eventForm.relationship, permitNumber: person?.permitNumber || props.eventForm.permitNumber, vehiclePlate: person?.vehiclePlate || props.eventForm.vehiclePlate, vehicleType: person?.vehicleType || props.eventForm.vehicleType })
                  }}>
                    <option value="">Other / walk-in person</option>
                    {props.authorizedForStudent(props.eventForm.studentId).map((p: Row) => <option key={p.id} value={p.id}>{p.name}{p.relationship ? ` (${p.relationship})` : ''}</option>)}
                  </Select>
                </Field>
                <Field label="Person name *"><Input className={inputClass} value={props.eventForm.personName} onChange={e => props.setEventForm({ ...props.eventForm, personName: e.target.value, pickupPersonId: '' })} /></Field>
                <Field label="Relationship"><Input className={inputClass} value={props.eventForm.relationship} onChange={e => props.setEventForm({ ...props.eventForm, relationship: e.target.value })} /></Field>
                <Field label="Phone"><Input className={inputClass} value={props.eventForm.phone} onChange={e => props.setEventForm({ ...props.eventForm, phone: e.target.value })} /></Field>
                <Field label="Driver permit no."><Input className={inputClass} value={props.eventForm.permitNumber} onChange={e => props.setEventForm({ ...props.eventForm, permitNumber: e.target.value })} /></Field>
                <Field label="Vehicle type"><Input className={inputClass} placeholder="Car, van, bus…" value={props.eventForm.vehicleType} onChange={e => props.setEventForm({ ...props.eventForm, vehicleType: e.target.value })} /></Field>
                <Field label="Vehicle plate"><Input className={inputClass} value={props.eventForm.vehiclePlate} onChange={e => props.setEventForm({ ...props.eventForm, vehiclePlate: e.target.value })} /></Field>
                <Field label="Teacher / conductor"><Input className={inputClass} placeholder="Staff supervising" value={props.eventForm.staffName} onChange={e => props.setEventForm({ ...props.eventForm, staffName: e.target.value })} /></Field>
                <Field label="Event">
                  <Select value={props.eventForm.eventType} onChange={v => props.setEventForm({ ...props.eventForm, eventType: v })}>
                    <option value="picked_up">Picked up (leaving school)</option><option value="dropped_off">Dropped off (arriving school)</option>
                  </Select>
                </Field>
                <Field label="Notes"><Input className={inputClass} value={props.eventForm.notes} onChange={e => props.setEventForm({ ...props.eventForm, notes: e.target.value })} /></Field>
                <div className="flex items-end"><Button size="sm" disabled={saving || !props.eventForm.studentId || !props.eventForm.personName} onClick={props.onEvent}><Plus className="mr-1 h-4 w-4" />Record event</Button></div>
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
      )}
    </div>
  )
}
