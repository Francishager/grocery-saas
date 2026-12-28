import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  GraduationCap, LogOut, RefreshCw, Bus, UserCheck, HeartPulse, Wallet,
  ClipboardCheck, LayoutDashboard, Menu, ChevronRight, Bell, Sun, Moon,
  MessageSquare, CalendarDays, Camera, KeyRound, Send,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { buildApiUrl } from '@/lib/apiConfig'
import { formatCurrency, getTenantCurrency } from '@/lib/utils'

const SESSION_KEY = 'jibusales.parent.session'
type Row = Record<string, any>
type Session = { token: string; guardian: Row; tenant: Row; children: Row[] }
type Dashboard = { guardian: Row; tenant: Row; children: Row[]; features?: Record<string, boolean> }
type PortalPage = 'dashboard' | 'attendance' | 'transport' | 'pickups' | 'wellness' | 'fees' | 'calendar' | 'messages'

async function parentRequest(path: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(buildApiUrl(`/api/school/parent${path}`), { ...init, headers })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) {
    const error = new Error(data.error || 'Session expired.') as Error & { expired?: boolean }
    error.expired = true
    throw error
  }
  if (!response.ok) throw new Error(data.error || 'The parent portal is unavailable.')
  return data
}

const fmtDate = (value: any) => (value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')
const fmtDateTime = (value: any) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
const fmtMoney = (value: any) => formatCurrency(Number(value || 0), getTenantCurrency())
const studentName = (s: Row) => [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ')
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || 'P'
const attendanceVariant = (status?: string) => status === 'absent' ? 'destructive' : status === 'present' ? 'default' : 'secondary'

function StatusBadge({ status }: { status?: string }) {
  if (!status) return <Badge variant="outline">Not marked</Badge>
  return <Badge variant={attendanceVariant(status) as any} className="capitalize">{status}</Badge>
}

const NAV_ITEMS: { id: PortalPage; label: string; icon: any; description: string; feature?: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, description: 'Overview of your children' },
  { id: 'attendance', label: 'Attendance', icon: ClipboardCheck, description: 'Class attendance records', feature: 'attendance' },
  { id: 'transport', label: 'Transport', icon: Bus, description: 'Bus & route updates', feature: 'transport' },
  { id: 'pickups', label: 'Pick-ups', icon: UserCheck, description: 'Who collected your child', feature: 'pickups' },
  { id: 'wellness', label: 'Sick Bay', icon: HeartPulse, description: 'Health room visits', feature: 'wellness' },
  { id: 'fees', label: 'Fees', icon: Wallet, description: 'Balances & payments', feature: 'fees' },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays, description: 'School events & holidays', feature: 'academics' },
  { id: 'messages', label: 'Messages', icon: MessageSquare, description: 'Chat with the school office', feature: 'messages' },
]

export default function ParentPortalPage() {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [schoolChoices, setSchoolChoices] = useState<Row[] | null>(null)
  const [schoolSlug, setSchoolSlug] = useState('')

  const loadDashboard = useCallback(async (token: string) => {
    setLoading(true); setError('')
    try {
      const data = await parentRequest('/dashboard', token)
      setDashboard(data)
      setSession(prev => prev ? { ...prev, guardian: data.guardian, tenant: data.tenant, children: data.children } : prev)
    } catch (e: any) {
      if (e.expired) { localStorage.removeItem(SESSION_KEY); setSession(null); setDashboard(null) }
      else setError(e.message || 'Could not load the portal.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY)
      if (raw) {
        const saved = JSON.parse(raw) as Session
        setSession(saved)
        void loadDashboard(saved.token)
      }
    } catch { localStorage.removeItem(SESSION_KEY) }
    setSessionReady(true)
  }, [loadDashboard])

  const signIn = async (event: FormEvent, slug?: string) => {
    event.preventDefault()
    setLoading(true); setError(''); setSchoolChoices(null)
    try {
      const response = await fetch(buildApiUrl('/api/school/parent/login'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, schoolSlug: slug || schoolSlug || undefined }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && Array.isArray(data.schools)) {
        setSchoolChoices(data.schools)
        return
      }
      if (!response.ok) throw new Error(data.error || 'Sign-in failed.')
      const next: Session = { token: data.token, guardian: data.guardian, tenant: data.tenant, children: data.children || [] }
      localStorage.setItem(SESSION_KEY, JSON.stringify(next))
      setSession(next)
      setPassword('')
      void loadDashboard(data.token)
    } catch (e: any) {
      setError(e.message || 'Sign-in failed.')
    } finally { setLoading(false) }
  }

  const signOut = () => {
    localStorage.removeItem(SESSION_KEY)
    setSession(null); setDashboard(null); setSchoolChoices(null)
  }

  if (!sessionReady) return <main className="grid min-h-screen place-items-center bg-background text-muted-foreground">Loading parent portal…</main>

  if (!session) {
    return (
      <main className="grid min-h-screen place-items-center bg-gradient-to-br from-emerald-50 to-slate-100 p-4 dark:from-slate-950 dark:to-slate-900">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-full bg-emerald-600 text-white"><GraduationCap className="h-6 w-6" /></div>
            <CardTitle>Parent Portal</CardTitle>
            <p className="text-sm text-muted-foreground">Sign in with the email your school registered for you.</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={e => void signIn(e)} className="space-y-4">
              <div className="space-y-2"><Label htmlFor="parent-email">Email</Label><Input id="parent-email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></div>
              <div className="space-y-2"><Label htmlFor="parent-password">Password</Label><Input id="parent-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></div>
              {schoolChoices && (
                <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
                  <p className="text-sm font-medium">This email is linked to more than one school — pick yours:</p>
                  {schoolChoices.map(s => (
                    <Button key={s.tenantId} type="button" variant="outline" size="sm" className="w-full justify-start" onClick={e => { setSchoolSlug(s.slug); void signIn(e as unknown as FormEvent, s.slug) }}>{s.name}</Button>
                  ))}
                </div>
              )}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button className="w-full" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</Button>
            </form>
            <p className="mt-4 text-center text-xs text-muted-foreground">Credentials were emailed to you when your child was registered. Contact the school office if you need them reset.</p>
          </CardContent>
        </Card>
      </main>
    )
  }

  return (
    <PortalShell
      session={session}
      dashboard={dashboard}
      loading={loading}
      error={error}
      onRefresh={() => void loadDashboard(session.token)}
      onSignOut={signOut}
      onSessionPatch={(patch) => {
        setSession(prev => {
          if (!prev) return prev
          const next = { ...prev, ...patch }
          localStorage.setItem(SESSION_KEY, JSON.stringify(next))
          return next
        })
      }}
    />
  )
}

/* ================= Portal shell: sidebar + pages ================= */

function PortalShell({ session, dashboard, loading, error, onRefresh, onSignOut, onSessionPatch }: { session: Session; dashboard: Dashboard | null; loading: boolean; error: string; onRefresh: () => void; onSignOut: () => void; onSessionPatch: (patch: Partial<Session>) => void }) {
  const [page, setPage] = useState<PortalPage>('dashboard')
  const [childId, setChildId] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [bellOpen, setBellOpen] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (typeof localStorage !== 'undefined' && localStorage.getItem('app-theme:parent') === 'dark' ? 'dark' : 'light'))
  const [resetOpen, setResetOpen] = useState(false)

  const children = dashboard?.children || session.children || []
  const activeChild = useMemo(() => children.find(c => c.id === childId) || children[0] || null, [children, childId])
  const tenant = dashboard?.tenant || session.tenant
  const guardian = dashboard?.guardian || session.guardian
  const features = dashboard?.features || {}
  const featureOn = useCallback((key?: string) => !key || features[key] !== false, [features])
  const visibleNav = NAV_ITEMS.filter(item => featureOn(item.feature))
  const activePage: PortalPage = visibleNav.some(i => i.id === page) ? page : 'dashboard'
  const messagesEnabled = featureOn('messages')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('app-theme:parent', theme)
  }, [theme])

  const navButton = (item: typeof NAV_ITEMS[number]) => {
    const Icon = item.icon
    const active = page === item.id
    return (
      <button key={item.id} type="button"
        onClick={() => { setPage(item.id); setSidebarOpen(false) }}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
          active ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:text-slate-300 dark:hover:bg-white/5'
        }`}>
        <Icon className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">{item.label}</span>
        {active && <ChevronRight className="h-3.5 w-3.5" />}
      </button>
    )
  }

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-4">
        {tenant?.logo ? <img src={tenant.logo} alt="" className="h-9 w-9 rounded object-contain" /> : <div className="grid h-9 w-9 place-items-center rounded bg-emerald-600 text-white"><GraduationCap className="h-5 w-5" /></div>}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{tenant?.name || 'School'}</p>
          <p className="truncate text-xs text-muted-foreground">{guardian?.name}</p>
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        <nav className="space-y-1">
          {visibleNav.map(item => navButton(item))}
        </nav>
      </div>
      <div className="space-y-1 border-t border-border p-3">
        <Button variant="ghost" size="sm" className="w-full justify-start" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh
        </Button>
        <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={onSignOut}>
          <LogOut className="mr-2 h-4 w-4" />Sign out
        </Button>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-muted/30">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-card lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setSidebarOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-card shadow-xl">{sidebarContent}</aside>
        </div>
      )}

      <div className="flex min-h-screen flex-1 flex-col lg:pl-64">
        {/* Top navbar */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b bg-background/95 px-4 py-2.5 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setSidebarOpen(true)} className="rounded-md p-2 hover:bg-muted lg:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold lg:hidden">{tenant?.name || 'Parent Portal'}</p>
              <p className="hidden truncate text-sm font-semibold lg:block">{NAV_ITEMS.find(i => i.id === activePage)?.label}</p>
              <p className="hidden truncate text-xs text-muted-foreground lg:block">{NAV_ITEMS.find(i => i.id === activePage)?.description}{activeChild && activePage !== 'dashboard' ? ` — ${studentName(activeChild)}` : ''}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <NotificationsBell session={session} messagesEnabled={messagesEnabled} onOpenMessages={() => setPage('messages')} open={bellOpen} setOpen={setBellOpen} />
            <button type="button" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')} className="rounded-md p-2 text-muted-foreground hover:bg-muted" aria-label="Toggle theme">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <ProfileMenu
              guardian={guardian} children={children} activeChild={activeChild} onSelectChild={setChildId}
              open={profileOpen} setOpen={setProfileOpen} onSignOut={onSignOut}
              onResetPassword={() => setResetOpen(true)} session={session} onSessionPatch={onSessionPatch}
            />
          </div>
        </header>

        {/* Desktop child pills */}
        {children.length > 1 && activePage !== 'dashboard' && (
          <div className="hidden items-center gap-2 border-b bg-card px-6 py-2 lg:flex">
            <span className="text-xs text-muted-foreground">Viewing:</span>
            {children.map(c => (
              <button key={c.id} type="button" onClick={() => setChildId(c.id)}
                className={`rounded-lg px-3 py-1 text-sm ${activeChild?.id === c.id ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/70'}`}>
                {studentName(c)}
              </button>
            ))}
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6">
          {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</div>}
          {loading && !dashboard && <div className="py-10 text-center text-sm text-muted-foreground">Loading your children's information…</div>}

          {children.length === 0 && !loading && (
            <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No children are linked to your account yet. Contact the school office if this is unexpected.</CardContent></Card>
          )}

          {activePage === 'dashboard' && children.map(child => <ChildOverviewCard key={child.id} child={child} />)}
          {activePage === 'attendance' && (activeChild ? <AttendancePage child={activeChild} /> : null)}
          {activePage === 'transport' && (activeChild ? <TransportPage child={activeChild} /> : null)}
          {activePage === 'pickups' && (activeChild ? <PickupsPage child={activeChild} /> : null)}
          {activePage === 'wellness' && (activeChild ? <WellnessPage child={activeChild} /> : null)}
          {activePage === 'fees' && (activeChild ? <FeesPage child={activeChild} /> : null)}
          {activePage === 'calendar' && <CalendarPage session={session} />}
          {activePage === 'messages' && <MessagesPage session={session} />}
          {activePage !== 'dashboard' && activePage !== 'calendar' && activePage !== 'messages' && children.length > 1 && !activeChild && <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">Select a child above.</CardContent></Card>}
        </main>
      </div>

      {resetOpen && <ResetPasswordDialog session={session} onClose={() => setResetOpen(false)} onDone={() => setResetOpen(false)} />}
    </div>
  )
}

/* ================= Dashboard ================= */

function ChildOverviewCard({ child }: { child: Row }) {
  const counts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const row of child.attendanceSummary?.counts || []) map[row.status] = row.count
    return map
  }, [child])
  const latestTransport = child.transportEvents?.[0]
  const latestPickup = child.pickupEvents?.[0]
  const latestVisit = child.medicalVisits?.[0]
  return (
    <Card className="mb-4">
      <CardContent className="py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{studentName(child)}</h2>
            <p className="text-sm text-muted-foreground">{child.admissionNo} · {child.className || 'No class'}{child.isPrimary ? ' · primary' : ''}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Today:</span>
            <StatusBadge status={child.attendanceToday?.status} />
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Present (30d)</p><p className="text-lg font-semibold text-emerald-600">{counts.present || 0}</p></div>
          <div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Absent (30d)</p><p className="text-lg font-semibold text-red-600">{counts.absent || 0}</p></div>
          <div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Fee balance</p><p className={`text-lg font-semibold ${Number(child.fees?.outstanding) > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{fmtMoney(child.fees?.outstanding)}</p></div>
          <div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Sick bay visits</p><p className="text-lg font-semibold">{(child.medicalVisits || []).length}</p></div>
        </div>
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          {latestTransport && <p>Last transport: {String(latestTransport.eventType).replace(/_/g, ' ')} · {fmtDateTime(latestTransport.eventTime)}</p>}
          {latestPickup && <p>Last pick-up: {latestPickup.personName} · {fmtDateTime(latestPickup.eventAt)}</p>}
          {latestVisit && <p>Last sick bay visit: {fmtDate(latestVisit.visitDate)} · {String(latestVisit.status).replace(/_/g, ' ')}</p>}
          {!latestTransport && !latestPickup && !latestVisit && <p>No recent activity yet.</p>}
        </div>
      </CardContent>
    </Card>
  )
}

/* ================= Attendance ================= */

function AttendancePage({ child }: { child: Row }) {
  const counts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const row of child.attendanceSummary?.counts || []) map[row.status] = row.count
    return map
  }, [child])
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Last 30 days</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {['present', 'absent', 'late', 'excused'].map(s => <Badge key={s} variant={s === 'absent' ? 'destructive' : 'secondary'} className="capitalize">{s}: {counts[s] || 0}</Badge>)}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Recent records</CardTitle></CardHeader>
        <CardContent>
          <div className="divide-y">
            {(child.attendanceSummary?.recent || []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No attendance records yet.</p>}
            {(child.attendanceSummary?.recent || []).map((r: Row, i: number) => (
              <div key={i} className="flex items-center justify-between py-2.5 text-sm">
                <span className="font-medium">{fmtDate(r.sessionDate)}</span>
                <span className="flex items-center gap-2"><StatusBadge status={r.status} />{r.note && <span className="text-xs text-muted-foreground">{r.note}</span>}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

/* ================= Transport ================= */

function TransportPage({ child }: { child: Row }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Transport events</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2">
          {(child.transportEvents || []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No transport events yet.</p>}
          {(child.transportEvents || []).map((e: Row, i: number) => (
            <div key={i} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium capitalize">{String(e.eventType || '').replace(/_/g, ' ')}</span>
                <span className="text-xs text-muted-foreground">{fmtDateTime(e.eventTime)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{[e.vehicleType ? `${e.vehicleType} · ${e.vehicleName || ''}`.trim() : e.vehicleName, e.routeName, e.stopName].filter(Boolean).join(' · ')}{e.notes ? ` — ${e.notes}` : ''}</p>
              {(e.driverName || e.conductorName) && (
                <div className="mt-2 flex items-center gap-2 border-t border-border/60 pt-2">
                  {e.driverPhoto ? <img src={e.driverPhoto} alt="" className="h-7 w-7 rounded-full object-cover" /> : <Bus className="h-4 w-4 text-muted-foreground" />}
                  <p className="text-xs text-muted-foreground">
                    {e.driverName && <span>Driver: <span className="font-medium text-foreground">{e.driverName}</span></span>}
                    {e.driverName && e.conductorName && ' · '}
                    {e.conductorName && <span>Conductor: <span className="font-medium text-foreground">{e.conductorName}</span></span>}
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/* ================= Pick-ups ================= */

function PickupsPage({ child }: { child: Row }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Pick-up &amp; drop-off events</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2">
          {(child.pickupEvents || []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No pick-up events yet.</p>}
          {(child.pickupEvents || []).map((e: Row, i: number) => (
            <div key={i} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium capitalize">{String(e.eventType || '').replace(/_/g, ' ')}</span>
                <span className="flex items-center gap-2">
                  {e.authorized === false && <Badge variant="destructive" className="text-[10px]">unauthorized</Badge>}
                  <span className="text-xs text-muted-foreground">{fmtDateTime(e.eventAt)}</span>
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {e.personName}{e.relationship ? ` (${e.relationship})` : ''}
                {[e.vehicleType, e.vehiclePlate ? `plate ${e.vehiclePlate}` : null, e.permitNumber ? `permit ${e.permitNumber}` : null].filter(Boolean).length ? ` · ${[e.vehicleType, e.vehiclePlate ? `plate ${e.vehiclePlate}` : null, e.permitNumber ? `permit ${e.permitNumber}` : null].filter(Boolean).join(' ')}` : ''}
                {e.staffName ? ` · staff: ${e.staffName}` : ''}
                {e.notes ? ` — ${e.notes}` : ''}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/* ================= Sick bay ================= */

function WellnessPage({ child }: { child: Row }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Sick bay visits</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2">
          {(child.medicalVisits || []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No sick bay visits recorded.</p>}
          {(child.medicalVisits || []).map((v: Row, i: number) => (
            <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <div>
                <span className="font-medium">{fmtDate(v.visitDate)}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {[v.temperature ? `${v.temperature}°C` : null, v.symptoms, v.diagnosis ? `assessment: ${v.diagnosis}` : null, v.treatment ? `treated: ${v.treatment}` : null].filter(Boolean).join(' · ')}
                </span>
              </div>
              <Badge variant={v.status === 'in_bay' ? 'secondary' : v.status === 'referred' ? 'destructive' : 'outline'} className="capitalize">{String(v.status || '').replace(/_/g, ' ')}</Badge>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/* ================= Fees ================= */

function FeesPage({ child }: { child: Row }) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <p className="text-sm text-muted-foreground">Outstanding balance</p>
            <p className={`text-2xl font-semibold ${Number(child.fees?.outstanding) > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{fmtMoney(child.fees?.outstanding)}</p>
          </div>
          <div className="text-sm text-muted-foreground">{child.fees?.pendingCount || 0} pending item(s)</div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Fee items</CardTitle></CardHeader>
        <CardContent>
          <div className="divide-y">
            {(child.fees?.items || []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No fee items.</p>}
            {(child.fees?.items || []).map((f: Row, i: number) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>{f.description}{f.dueDate ? <span className="text-xs text-muted-foreground"> · due {fmtDate(f.dueDate)}</span> : null}</span>
                <span className="flex items-center gap-2">
                  <Badge variant={f.status === 'paid' ? 'default' : f.status === 'partial' ? 'secondary' : 'outline'} className="capitalize">{f.status}</Badge>
                  <span className="tabular-nums font-medium">{fmtMoney(f.amount)}</span>
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

/* ================= Calendar ================= */

function CalendarPage({ session }: { session: Session }) {
  const [events, setEvents] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    parentRequest('/calendar', session.token)
      .then(d => { if (!cancelled) setEvents(d.events || []) })
      .catch(e => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [session.token])

  const grouped = useMemo(() => {
    const map = new Map<string, Row[]>()
    for (const ev of events) {
      const key = ev.eventDate ? new Date(ev.eventDate).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'Undated'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(ev)
    }
    return [...map.entries()]
  }, [events])

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</div>}
      {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading calendar…</p>}
      {!loading && events.length === 0 && <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No upcoming school events.</CardContent></Card>}
      {grouped.map(([month, items]) => (
        <div key={month}>
          <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{month}</h3>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map(ev => (
              <Card key={ev.id} className="overflow-hidden">
                <div className={`h-1.5 ${ev.eventType === 'holiday' ? 'bg-sky-500' : ev.eventType === 'exam' ? 'bg-amber-500' : ev.eventType === 'meeting' ? 'bg-violet-500' : 'bg-emerald-500'}`} />
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium leading-snug">{ev.title}</p>
                    <Badge variant="outline" className="shrink-0 capitalize">{(ev.eventType || 'event').replace(/_/g, ' ')}</Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {fmtDate(ev.eventDate)}{ev.startTime ? ` · ${String(ev.startTime).slice(0, 5)}` : ''}{ev.endTime ? `–${String(ev.endTime).slice(0, 5)}` : ''}
                  </p>
                  {ev.location && <p className="mt-1 text-xs text-muted-foreground">{ev.location}</p>}
                  {ev.description && <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{ev.description}</p>}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/* ================= Messages ================= */

function MessagesPage({ session }: { session: Session }) {
  const [threads, setThreads] = useState<Row[]>([])
  const [activeId, setActiveId] = useState('')
  const [messages, setMessages] = useState<Row[]>([])
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)

  const loadThreads = useCallback(() => {
    return parentRequest('/threads', session.token)
      .then(d => {
        const list = d.threads || []
        setThreads(list)
        setActiveId(prev => prev || list[0]?.id || '')
        return list
      })
      .catch(e => setError(e.message))
  }, [session.token])

  useEffect(() => { setLoading(true); void loadThreads().finally(() => setLoading(false)) }, [loadThreads])

  useEffect(() => {
    if (!activeId) { setMessages([]); return }
    parentRequest(`/threads/${activeId}/messages`, session.token)
      .then(d => setMessages(d.messages || []))
      .catch(e => setError(e.message))
  }, [activeId, session.token])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages.length])

  const send = async () => {
    const body = reply.trim()
    if (!body || sending) return
    setSending(true); setError('')
    try {
      const data = await parentRequest('/threads', session.token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeId ? { threadId: activeId, body } : { body }),
      })
      setReply('')
      const threadId = data.threadId || activeId
      if (threadId) setActiveId(threadId)
      await loadThreads()
      const msgs = await parentRequest(`/threads/${threadId}/messages`, session.token)
      setMessages(msgs.messages || [])
    } catch (e: any) { setError(e.message) } finally { setSending(false) }
  }

  const threadPreview = (t: Row) => t.lastMessage || 'No messages yet'

  return (
    <div className="flex h-[calc(100vh-12rem)] min-h-[420px] gap-4">
      {/* Thread list */}
      <div className={`w-full shrink-0 flex-col rounded-lg border bg-card sm:w-64 ${activeId ? 'hidden sm:flex' : 'flex'}`}>
        <div className="border-b px-4 py-3 text-sm font-semibold">Conversations</div>
        <div className="flex-1 overflow-y-auto">
          {threads.length === 0 && !loading && <p className="p-4 text-center text-xs text-muted-foreground">No conversations yet — send a message to start one.</p>}
          {threads.map(t => (
            <button key={t.id} type="button" onClick={() => setActiveId(t.id)}
              className={`flex w-full items-start gap-2 border-b px-3 py-3 text-left text-sm hover:bg-muted/50 ${activeId === t.id ? 'bg-emerald-50 dark:bg-emerald-950/30' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{t.subject || 'Message to school'}</p>
                <p className="truncate text-xs text-muted-foreground">{threadPreview(t)}</p>
              </div>
              {(t.parentUnreadCount || 0) > 0 && <span className="mt-1 grid h-5 min-w-5 place-items-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">{t.parentUnreadCount}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Conversation */}
      <div className={`min-w-0 flex-1 flex-col rounded-lg border bg-card ${activeId ? 'flex' : 'hidden sm:flex'}`}>
        {!activeId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
            <MessageSquare className="h-8 w-8" />
            <p>Send a message to the school office. Staff with messaging permission will reply here — only the school can see this conversation.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <button type="button" onClick={() => setActiveId('')} className="rounded p-1 hover:bg-muted sm:hidden"><ChevronRight className="h-4 w-4 rotate-180" /></button>
              <p className="truncate text-sm font-semibold">{threads.find(t => t.id === activeId)?.subject || 'Message to school'}</p>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {messages.map(m => {
                const mine = m.senderType === 'parent'
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'bg-emerald-600 text-white' : 'bg-muted'}`}>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      <p className={`mt-1 text-[10px] ${mine ? 'text-emerald-100' : 'text-muted-foreground'}`}>
                        {mine ? 'You' : (m.senderName || 'School')} · {fmtDateTime(m.createdAt)}
                      </p>
                    </div>
                  </div>
                )
              })}
              {messages.length === 0 && <p className="py-8 text-center text-xs text-muted-foreground">No messages in this conversation yet.</p>}
              <div ref={bottomRef} />
            </div>
            <div className="border-t p-3">
              {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
              <div className="flex gap-2">
                <Input value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} placeholder="Type a message to the school…" className="flex-1" />
                <Button onClick={() => void send()} disabled={sending || !reply.trim()} size="icon" aria-label="Send"><Send className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/* ================= Navbar pieces ================= */

function NotificationsBell({ session, messagesEnabled = true, onOpenMessages, open, setOpen }: { session: Session; messagesEnabled?: boolean; onOpenMessages: () => void; open: boolean; setOpen: (v: boolean) => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!open || loaded) return
    parentRequest('/notifications', session.token).then(d => { setData(d); setLoaded(true) }).catch(() => setLoaded(true))
  }, [open, loaded, session.token])

  const unread = messagesEnabled ? (data?.unreadMessages || 0) : 0
  const items = data?.notifications || []

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} className="relative rounded-md p-2 text-muted-foreground hover:bg-muted" aria-label="Notifications">
        <Bell className="h-4 w-4" />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-1 w-80 max-w-[90vw] rounded-lg border bg-card shadow-lg">
            <div className="border-b px-4 py-2.5 text-sm font-semibold">Notifications</div>
            <div className="max-h-80 overflow-y-auto">
              {unread > 0 && (
                <button type="button" onClick={() => { setOpen(false); onOpenMessages() }} className="flex w-full items-center gap-2 border-b bg-emerald-50 px-4 py-2.5 text-left text-sm hover:bg-emerald-100 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50">
                  <MessageSquare className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="flex-1">You have {unread} unread school {unread === 1 ? 'message' : 'messages'}</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </button>
              )}
              {items.length === 0 && !loaded && <p className="p-4 text-center text-xs text-muted-foreground">Loading…</p>}
              {items.length === 0 && loaded && <p className="p-4 text-center text-xs text-muted-foreground">No recent notifications.</p>}
              {items.map((n: Row) => (
                <div key={n.id} className="border-b px-4 py-2.5 text-sm last:border-0">
                  <p className="font-medium">{n.studentName ? `${n.studentName} — ` : ''}{n.subject}</p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</p>}
                  <p className="mt-1 text-[10px] uppercase text-muted-foreground">{n.channel}{n.status ? ` · ${n.status}` : ''} · {fmtDateTime(n.sentAt || n.createdAt)}</p>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function ProfileMenu({ guardian, children, activeChild, onSelectChild, open, setOpen, onSignOut, onResetPassword, session, onSessionPatch }: {
  guardian: Row | null; children: Row[]; activeChild: Row | null
  onSelectChild: (id: string) => void; open: boolean; setOpen: (v: boolean) => void
  onSignOut: () => void; onResetPassword: () => void; session: Session; onSessionPatch: (p: Partial<Session>) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const name = guardian?.name || 'Parent'
  const photo = guardian?.photoUrl

  const uploadPhoto = async (file: File) => {
    setUploading(true); setUploadError('')
    try {
      const form = new FormData()
      form.append('file', file)
      const data = await parentRequest('/profile/photo', session.token, { method: 'POST', body: form })
      onSessionPatch({ guardian: { ...guardian, photoUrl: data.url } })
    } catch (e: any) { setUploadError(e.message) } finally { setUploading(false) }
  }

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-2 rounded-full p-1 hover:bg-muted" aria-label="Profile">
        {photo ? <img src={photo} alt="" className="h-8 w-8 rounded-full object-cover" /> : <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-600 text-xs font-bold text-white">{initials(name)}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-1 w-64 rounded-lg border bg-card shadow-lg">
            <div className="border-b px-4 py-3">
              <p className="truncate text-sm font-semibold">{name}</p>
              <p className="truncate text-xs text-muted-foreground">{guardian?.email}</p>
            </div>
            {children.length > 0 && (
              <div className="border-b px-2 py-2">
                <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">My children</p>
                {children.map(c => (
                  <button key={c.id} type="button" onClick={() => { onSelectChild(c.id); setOpen(false) }}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${activeChild?.id === c.id ? 'font-medium text-emerald-700 dark:text-emerald-300' : ''}`}>
                    <span className="truncate">{studentName(c)}</span>
                    <span className="text-xs text-muted-foreground">{c.className || ''}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="p-1.5">
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted disabled:opacity-50">
                <Camera className="h-4 w-4" /> {uploading ? 'Uploading…' : 'Change photo'}
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void uploadPhoto(f); e.target.value = '' }} />
              {uploadError && <p className="px-2 py-1 text-xs text-red-600">{uploadError}</p>}
              <button type="button" onClick={() => { setOpen(false); onResetPassword() }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                <KeyRound className="h-4 w-4" /> Reset password
              </button>
              <button type="button" onClick={onSignOut} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function ResetPasswordDialog({ session, onClose, onDone }: { session: Session; onClose: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (next !== confirm) { setError('New passwords do not match.'); return }
    setBusy(true); setError('')
    try {
      await parentRequest('/profile/password', session.token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      })
      setDone(true)
      setTimeout(onDone, 1200)
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-lg bg-card p-5 shadow-xl" onClick={e => e.stopPropagation()}>
        <h3 className="text-base font-semibold">Reset password</h3>
        {done ? <p className="mt-3 text-sm text-emerald-600">Password updated.</p> : (
          <form onSubmit={submit} className="mt-3 space-y-3">
            <div><Label>Current password</Label><Input type="password" value={current} onChange={e => setCurrent(e.target.value)} required /></div>
            <div><Label>New password</Label><Input type="password" value={next} onChange={e => setNext(e.target.value)} minLength={8} required /></div>
            <div><Label>Confirm new password</Label><Input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} minLength={8} required /></div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Update'}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
