import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useToast } from '@/hooks/use-toast'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Bell, CalendarClock, CalendarDays, Copy, ExternalLink, Loader2, Package, Plus, Trash2 } from 'lucide-react'

type Stylist = { id: string; name: string; role?: string | null; isActive?: boolean }
type WorkingHours = { id: string; dayOfWeek: number; startTime: string; endTime: string; breakStart?: string | null; breakEnd?: string | null }
type TimeOff = { id: string; startDate: string; endDate: string; reason?: string | null; technician?: { id: string; name: string } }
type BookingSettings = { onlineBookingEnabled: boolean; bookingWindowDays: number; slotIntervalMinutes: number; minAdvanceMinutes: number; allowStylistChoice: boolean; autoAssignChair: boolean; bookingInstructions?: string | null; bookingUrl?: string | null }
type WaitlistEntry = { id: string; customerName: string; customerPhone?: string | null; customerEmail?: string | null; preferredDate?: string | null; preferredTime?: string | null; notes?: string | null; status: string; source: string; product?: { id: string; name: string } | null; createdAt: string }
type SalonService = { id: string; product_name: string; unit_price: number; description?: string }
type SalonPackage = { id: string; name: string; description?: string | null; sessionsTotal: number; price: number; validityDays?: number | null; isActive: boolean; product?: { id: string; name: string; price: number } | null; branch?: { id: string; name: string } | null; _count?: { purchases: number } }
type PackagePurchase = { id: string; customerName: string; customerPhone?: string | null; sessionsTotal: number; sessionsRemaining: number; price: number; paymentMethod?: string | null; paymentStatus?: string; status: string; purchasedAt: string; expiresAt?: string | null; package?: { id: string; name: string; product?: { name: string } | null } | null; customer?: { id: string; name: string; phone?: string | null } | null }
type CustomerOption = { id: string; name: string; phone?: string | null }
type PerformanceRow = { technicianId: string; name: string; role?: string | null; appointments: number; completed: number; revenue: number; tips: number; averageTicket: number; commissions: number }
type ChairRow = { chairId: string; name: string; code?: string | null; branch?: string | null; appointments: number; completed: number; bookedMinutes: number; bookedHours: number; averageMinutesPerDay: number }
type Overview = { appointments: number; statusCounts: Record<string, number>; revenue: number; tips: number; waitlistWaiting: number; activePackages: number; sessionsRemaining: number }
type ReminderAppointment = { id: string; customerName: string; customerEmail?: string | null; title?: string | null; scheduledDate: string; scheduledTime?: string | null; status: string; reminderSent?: boolean; reminderSentAt?: string | null; product?: { name: string } | null; salonStylist?: { name: string } | null }

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WAITLIST_STATUSES = ['waiting', 'offered', 'booked', 'cancelled'] as const

async function request(path: string, init?: RequestInit) {
  const response = await apiFetch(path, init)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Request failed')
  return body
}
const json = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export default function SalonAdvancedPage({ section }: { section: 'schedule' | 'booking' | 'packages' | 'reports' | 'reminders' }) {
  const { hasPermission } = useJWTAuth()
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // schedule
  const [stylists, setStylists] = useState<Stylist[]>([])
  const [selectedTech, setSelectedTech] = useState('')
  const [scheduleLoading, setScheduleLoading] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const scheduleLoadId = useRef(0)
  const [timeOffs, setTimeOffs] = useState<TimeOff[]>([])
  const [dayDrafts, setDayDrafts] = useState<Record<number, { enabled: boolean; startTime: string; endTime: string; breakStart: string; breakEnd: string }>>({})
  const [timeOffForm, setTimeOffForm] = useState({ startDate: '', endDate: '', reason: '' })

  // booking
  const [settings, setSettings] = useState<BookingSettings | null>(null)
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([])
  const [waitlistStatus, setWaitlistStatus] = useState('waiting')

  // packages
  const [packages, setPackages] = useState<SalonPackage[]>([])
  const [purchases, setPurchases] = useState<PackagePurchase[]>([])
  const [services, setServices] = useState<SalonService[]>([])
  const [packageForm, setPackageForm] = useState({ name: '', productId: '', sessionsTotal: '10', price: '', validityDays: '', description: '' })
  const [editingPackage, setEditingPackage] = useState<SalonPackage | null>(null)
  const [packageDialogOpen, setPackageDialogOpen] = useState(false)
  const [sellOpen, setSellOpen] = useState(false)
  const [sellForm, setSellForm] = useState({ packageId: '', customerId: '', customerName: '', customerPhone: '', customerEmail: '', paymentMethod: 'cash', paymentStatus: 'paid', price: '', notes: '' })
  const [customerOptions, setCustomerOptions] = useState<CustomerOption[]>([])
  const [customerSearch, setCustomerSearch] = useState('')

  // reports
  const [range, setRange] = useState(() => { const to = new Date(); const from = new Date(Date.now() - 30 * 86400000); return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) } })
  const [overview, setOverview] = useState<Overview | null>(null)
  const [performance, setPerformance] = useState<PerformanceRow[]>([])
  const [chairsReport, setChairsReport] = useState<ChairRow[]>([])
  const [reportTab, setReportTab] = useState<'performance' | 'chairs'>('performance')
  const [reminderAppointments, setReminderAppointments] = useState<ReminderAppointment[]>([])

  const selectedTeamMember = stylists.find(person => person.id === selectedTech)
  const canEditSchedule = hasPermission(/(assistant|shampoo|wash|washer|massage)/i.test(selectedTeamMember?.role || '') ? 'canEditSalonAssistant' : 'canEditSalonStylist')
  const canManagePackages = hasPermission(['canCreateSalonPackages', 'canEditSalonPackages', 'canRecordSalonPackagePurchase', 'canCancelSalonPackagePurchase'])

  const loadSchedule = useCallback(async (techId: string) => {
    const loadId = ++scheduleLoadId.current
    setScheduleLoading(true)
    setScheduleError('')
    try {
      const data = await request(`/api/salon/technicians/${techId}/schedule`)
      if (loadId !== scheduleLoadId.current) return
      setTimeOffs(data.timeOffs || [])
      const drafts: Record<number, { enabled: boolean; startTime: string; endTime: string; breakStart: string; breakEnd: string }> = {}
      for (let day = 0; day < 7; day++) {
        const row = (data.workingHours || []).find((w: WorkingHours) => w.dayOfWeek === day)
        drafts[day] = row
          ? { enabled: true, startTime: row.startTime, endTime: row.endTime, breakStart: row.breakStart || '', breakEnd: row.breakEnd || '' }
          : { enabled: false, startTime: '09:00', endTime: '18:00', breakStart: '', breakEnd: '' }
      }
      setDayDrafts(drafts)
    } catch (error) {
      if (loadId !== scheduleLoadId.current) return
      const message = error instanceof Error ? error.message : 'Could not load team schedule.'
      setScheduleError(message)
      setTimeOffs([])
      setDayDrafts({})
      throw error
    } finally {
      if (loadId === scheduleLoadId.current) setScheduleLoading(false)
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      if (section === 'schedule') {
        const data = await request('/api/salon/stylists')
        const list: Stylist[] = (Array.isArray(data) ? data : []).filter((person: Stylist) => person.isActive !== false)
        setStylists(list)
        setSelectedTech(current => list.some(person => person.id === current) ? current : list[0]?.id || '')
        if (!list.length) { setTimeOffs([]); setDayDrafts({}); setScheduleError('') }
      } else if (section === 'booking') {
        const [settingsData, waitlistData] = await Promise.all([
          request('/api/salon/booking-settings').catch(() => null),
          request(`/api/salon/waitlist?status=${waitlistStatus}`).catch(() => []),
        ])
        setSettings(settingsData)
        setWaitlist(Array.isArray(waitlistData) ? waitlistData : [])
      } else if (section === 'packages') {
        const [data, catalog] = await Promise.all([
          request('/api/salon/packages').catch(() => ({ packages: [], purchases: [] })),
          request('/api/service/catalog').catch(() => []),
        ])
        setPackages(data.packages || [])
        setPurchases(data.purchases || [])
        setServices(Array.isArray(catalog) ? catalog : catalog?.services || [])
      } else if (section === 'reminders') {
        const data = await request('/api/service/appointments')
        const rows: ReminderAppointment[] = Array.isArray(data) ? data : data?.appointments || data?.data || []
        setReminderAppointments(rows.filter(a => ['scheduled', 'confirmed'].includes(String(a.status).toLowerCase())))
      } else {
        const qs = `from=${range.from}&to=${range.to}`
        const [ov, perf, ch] = await Promise.all([
          request(`/api/salon/reports/overview?${qs}`),
          request(`/api/salon/reports/performance?${qs}`),
          request(`/api/salon/reports/chairs?${qs}`),
        ])
        setOverview(ov); setPerformance(perf.performance || []); setChairsReport(ch.chairs || [])
      }
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to load Salon & Spa data' })
    } finally { setLoading(false) }
  }, [section, waitlistStatus, range, toast])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (section !== 'schedule' || !selectedTech) return
    void loadSchedule(selectedTech).catch(error => toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not load team schedule' }))
  }, [section, selectedTech, loadSchedule, toast])

  // ---------- schedule ----------
  const saveWorkingHours = async () => {
    if (!selectedTech) return
    setSaving(true)
    try {
      const days = Object.entries(dayDrafts).filter(([, d]) => d.enabled).map(([day, d]) => ({
        dayOfWeek: Number(day), startTime: d.startTime, endTime: d.endTime,
        ...(d.breakStart && d.breakEnd ? { breakStart: d.breakStart, breakEnd: d.breakEnd } : {}),
      }))
      await request(`/api/salon/technicians/${selectedTech}/working-hours`, { method: 'PUT', ...json({ days }) })
      toast({ title: 'Working hours saved' })
      await loadSchedule(selectedTech)
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not save working hours' }) }
    finally { setSaving(false) }
  }

  const addTimeOff = async () => {
    if (!selectedTech || !timeOffForm.startDate) return toast({ variant: 'destructive', title: 'Choose a start date' })
    setSaving(true)
    try {
      await request('/api/salon/time-off', { method: 'POST', ...json({ technicianId: selectedTech, ...timeOffForm }) })
      setTimeOffForm({ startDate: '', endDate: '', reason: '' })
      toast({ title: 'Time off added' })
      await loadSchedule(selectedTech)
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not add time off' }) }
    finally { setSaving(false) }
  }

  const removeTimeOff = async (id: string) => {
    setSaving(true)
    try { await request(`/api/salon/time-off/${id}`, { method: 'DELETE' }); toast({ title: 'Time off removed' }); await loadSchedule(selectedTech) }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not remove time off' }) }
    finally { setSaving(false) }
  }

  // ---------- booking ----------
  const saveSettings = async () => {
    if (!settings) return
    setSaving(true)
    try {
      await request('/api/salon/booking-settings', { method: 'PUT', ...json(settings) })
      toast({ title: 'Booking settings saved' })
      await load()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not save booking settings' }) }
    finally { setSaving(false) }
  }

  const updateWaitlist = async (entry: WaitlistEntry, status: string) => {
    setSaving(true)
    try { await request(`/api/salon/waitlist/${entry.id}`, { method: 'PUT', ...json({ status }) }); toast({ title: 'Waitlist updated' }); await load() }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update waitlist entry' }) }
    finally { setSaving(false) }
  }

  const copyBookingLink = async () => {
    if (!settings?.bookingUrl) return
    const url = `${window.location.origin}${settings.bookingUrl}`
    try { await navigator.clipboard.writeText(url); toast({ title: 'Booking link copied' }) }
    catch { toast({ title: url }) }
  }

  // ---------- packages ----------
  const openPackageForm = (pkg?: SalonPackage) => {
    setEditingPackage(pkg || null)
    setPackageDialogOpen(true)
    setPackageForm(pkg
      ? { name: pkg.name, productId: pkg.product?.id || '', sessionsTotal: String(pkg.sessionsTotal), price: String(pkg.price), validityDays: pkg.validityDays ? String(pkg.validityDays) : '', description: pkg.description || '' }
      : { name: '', productId: '', sessionsTotal: '10', price: '', validityDays: '', description: '' })
  }

  const savePackage = async () => {
    if (!packageForm.name.trim() || !packageForm.productId) return toast({ variant: 'destructive', title: 'Name and service are required' })
    setSaving(true)
    try {
      const payload = { name: packageForm.name, productId: packageForm.productId, sessionsTotal: Number(packageForm.sessionsTotal), price: Number(packageForm.price), validityDays: packageForm.validityDays ? Number(packageForm.validityDays) : null, description: packageForm.description }
      await request(editingPackage ? `/api/salon/packages/${editingPackage.id}` : '/api/salon/packages', { method: editingPackage ? 'PUT' : 'POST', ...json(payload) })
      toast({ title: editingPackage ? 'Package updated' : 'Package created' })
      setPackageDialogOpen(false)
      setEditingPackage(null)
      await load()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not save package' }) }
    finally { setSaving(false) }
  }

  const deactivatePackage = async (pkg: SalonPackage) => {
    setSaving(true)
    try { await request(`/api/salon/packages/${pkg.id}/deactivate`, { method: 'POST' }); toast({ title: 'Package deactivated' }); await load() }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not deactivate package' }) }
    finally { setSaving(false) }
  }

  const searchCustomers = useCallback(async (term: string) => {
    if (term.trim().length < 2) { setCustomerOptions([]); return }
    try {
      const data = await request(`/api/receivables/customers?search=${encodeURIComponent(term)}&limit=8`)
      const rows = Array.isArray(data) ? data : data?.customers || data?.data || []
      setCustomerOptions(rows.map((c: any) => ({ id: c.id, name: c.name, phone: c.phone })))
    } catch { setCustomerOptions([]) }
  }, [])

  useEffect(() => {
    if (section === 'packages' && sellOpen) void searchCustomers(customerSearch)
  }, [customerSearch, sellOpen, section, searchCustomers])

  const openSell = (pkg?: SalonPackage) => {
    setSellForm({ packageId: pkg?.id || '', customerId: '', customerName: '', customerPhone: '', customerEmail: '', paymentMethod: 'cash', paymentStatus: 'paid', price: pkg ? String(pkg.price) : '', notes: '' })
    setCustomerSearch('')
    setCustomerOptions([])
    setSellOpen(true)
  }

  const sellPackage = async () => {
    if (!sellForm.packageId || !sellForm.customerName.trim()) return toast({ variant: 'destructive', title: 'Choose a package and enter the customer name' })
    setSaving(true)
    try {
      await request('/api/salon/package-purchases', { method: 'POST', ...json({
        packageId: sellForm.packageId, customerId: sellForm.customerId || undefined,
        customerName: sellForm.customerName, customerPhone: sellForm.customerPhone || undefined, customerEmail: sellForm.customerEmail || undefined,
        paymentMethod: sellForm.paymentMethod, paymentStatus: sellForm.paymentStatus,
        price: sellForm.price ? Number(sellForm.price) : undefined, notes: sellForm.notes || undefined,
      }) })
      toast({ title: 'Package sold' })
      setSellOpen(false)
      await load()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not record the purchase' }) }
    finally { setSaving(false) }
  }

  const cancelPurchase = async (purchase: PackagePurchase) => {
    setSaving(true)
    try { await request(`/api/salon/package-purchases/${purchase.id}/cancel`, { method: 'POST' }); toast({ title: 'Purchase cancelled' }); await load() }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not cancel purchase' }) }
    finally { setSaving(false) }
  }

  const titles: Record<string, { title: string; subtitle: string; icon: typeof CalendarClock }> = {
    schedule: { title: 'Team Schedules', subtitle: 'Set weekly working hours and time off so online booking only offers real availability.', icon: CalendarClock },
    booking: { title: 'Online Booking', subtitle: 'Configure the public booking page, share its link and manage the waitlist.', icon: CalendarDays },
    reminders: { title: 'Booking Reminders', subtitle: 'Review upcoming salon visits and automatic customer email reminders.', icon: Bell },
    packages: { title: 'Service Packages', subtitle: 'Sell prepaid session packages and track remaining sessions per customer.', icon: Package },
    reports: { title: 'Salon Reports', subtitle: 'Track stylist performance, tips and chair utilization over any date range.', icon: CalendarDays },
  }
  const meta = titles[section]
  const money = (value: number) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })

  return <div className="mx-auto w-full max-w-[1440px] space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-200"><meta.icon className="h-5 w-5" /></div><div><h1 className="text-xl font-semibold">{meta.title}</h1><p className="text-sm text-muted-foreground">{meta.subtitle}</p></div></div>
    </header>

    {loading ? <div className="flex min-h-40 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading…</div> : section === 'schedule' ? (
      <div className="grid min-w-0 gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Team member</CardTitle></CardHeader><CardContent className="max-h-72 space-y-2 overflow-y-auto lg:max-h-[calc(100vh-16rem)]">
          {stylists.map(person => <button key={person.id} onClick={() => setSelectedTech(person.id)} className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${selectedTech === person.id ? 'border-pink-500 bg-pink-50 font-medium dark:bg-pink-950/40' : 'hover:bg-muted/50'}`} aria-pressed={selectedTech === person.id}>{person.name}<span className="ml-2 text-xs text-muted-foreground">{person.role || 'stylist'}</span></button>)}
          {stylists.length === 0 && <p className="text-sm text-muted-foreground">No salon team profiles yet.</p>}
        </CardContent></Card>
        {selectedTech && <div className="min-w-0 space-y-5">
          <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Weekly working hours</CardTitle></CardHeader><CardContent>
            {scheduleLoading ? <div className="flex min-h-32 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading schedule…</div> : scheduleError ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{scheduleError}</p> : <>
            <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[560px] text-sm">
              <thead className="bg-muted/60 text-left"><tr><th className="p-2">Day</th><th className="p-2">Working</th><th className="p-2">Start</th><th className="p-2">End</th><th className="p-2">Break</th><th className="p-2">Break end</th></tr></thead>
              <tbody>{DAY_NAMES.map((name, day) => { const draft = dayDrafts[day] || { enabled: false, startTime: '09:00', endTime: '18:00', breakStart: '', breakEnd: '' }; return <tr key={day} className="border-t">
                <td className="p-2 font-medium">{name}</td>
                <td className="p-2"><input type="checkbox" checked={draft.enabled} disabled={!canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, enabled: e.target.checked } }))} /></td>
                <td className="p-2"><Input type="time" className="w-28" value={draft.startTime} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, startTime: e.target.value } }))} /></td>
                <td className="p-2"><Input type="time" className="w-28" value={draft.endTime} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, endTime: e.target.value } }))} /></td>
                <td className="p-2"><Input type="time" className="w-28" value={draft.breakStart} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, breakStart: e.target.value } }))} /></td>
                <td className="p-2"><Input type="time" className="w-28" value={draft.breakEnd} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, breakEnd: e.target.value } }))} /></td>
              </tr> })}</tbody>
            </table></div>
            <div className="space-y-3 md:hidden">{DAY_NAMES.map((name, day) => { const draft = dayDrafts[day] || { enabled: false, startTime: '09:00', endTime: '18:00', breakStart: '', breakEnd: '' }; return <div key={day} className="rounded-md border p-3">
              <div className="mb-3 flex items-center justify-between gap-3"><span className="font-medium">{name}</span><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} disabled={!canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, enabled: e.target.checked } }))} />Working</label></div>
              <div className="grid grid-cols-2 gap-3"><div><Label className="text-xs">Start</Label><Input type="time" value={draft.startTime} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, startTime: e.target.value } }))} /></div><div><Label className="text-xs">End</Label><Input type="time" value={draft.endTime} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, endTime: e.target.value } }))} /></div><div><Label className="text-xs">Break starts</Label><Input type="time" value={draft.breakStart} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, breakStart: e.target.value } }))} /></div><div><Label className="text-xs">Break ends</Label><Input type="time" value={draft.breakEnd} disabled={!draft.enabled || !canEditSchedule} onChange={e => setDayDrafts(v => ({ ...v, [day]: { ...draft, breakEnd: e.target.value } }))} /></div></div>
            </div> })}</div>
            </>}
            {canEditSchedule && !scheduleError && !scheduleLoading && <div className="mt-4"><Button onClick={() => void saveWorkingHours()} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Save working hours</Button></div>}
            {!canEditSchedule && <p className="mt-3 text-xs text-muted-foreground">You have view-only access to schedules.</p>}
          </CardContent></Card>
          <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Upcoming time off</CardTitle></CardHeader><CardContent className="space-y-4">
            {canEditSchedule && <div className="grid gap-3 sm:grid-cols-[160px_160px_1fr_auto]">
              <div><Label>From</Label><Input type="date" value={timeOffForm.startDate} onChange={e => setTimeOffForm(v => ({ ...v, startDate: e.target.value }))} /></div>
              <div><Label>To</Label><Input type="date" value={timeOffForm.endDate} onChange={e => setTimeOffForm(v => ({ ...v, endDate: e.target.value }))} /></div>
              <div><Label>Reason</Label><Input value={timeOffForm.reason} onChange={e => setTimeOffForm(v => ({ ...v, reason: e.target.value }))} placeholder="Leave, appointment…" /></div>
              <div className="flex items-end"><Button variant="outline" onClick={() => void addTimeOff()} disabled={saving}>Add</Button></div>
            </div>}
            <div className="hidden overflow-x-auto md:block"><table className="w-full text-sm">
              <thead className="bg-muted/60 text-left"><tr><th className="p-2">Dates</th><th className="p-2">Reason</th><th className="p-2 text-right">Actions</th></tr></thead>
              <tbody>{timeOffs.map(off => <tr key={off.id} className="border-t"><td className="p-2">{new Date(off.startDate).toLocaleDateString()} – {new Date(off.endDate).toLocaleDateString()}</td><td className="p-2">{off.reason || '—'}</td><td className="p-2 text-right">{canEditSchedule && <Button variant="ghost" size="sm" onClick={() => void removeTimeOff(off.id)} disabled={saving}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</td></tr>)}</tbody>
            </table></div>
            <div className="space-y-2 md:hidden">{timeOffs.map(off => <div key={off.id} className="flex items-start justify-between gap-3 rounded-md border p-3"><div className="min-w-0"><div className="text-sm font-medium">{new Date(off.startDate).toLocaleDateString()} – {new Date(off.endDate).toLocaleDateString()}</div><div className="break-words text-sm text-muted-foreground">{off.reason || 'No reason provided'}</div></div>{canEditSchedule && <Button variant="ghost" size="sm" aria-label="Remove time off" onClick={() => void removeTimeOff(off.id)} disabled={saving}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</div>)}</div>
            {timeOffs.length === 0 && <p className="p-4 text-sm text-muted-foreground">No upcoming time off.</p>}
          </CardContent></Card>
        </div>}
      </div>
    ) : section === 'booking' ? (
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Booking page settings</CardTitle></CardHeader><CardContent className="space-y-4">
          {settings ? <>
            <label className="flex items-center justify-between rounded-lg border p-3 text-sm"><span><span className="font-medium">Enable online booking</span><span className="block text-xs text-muted-foreground">Customers can book through your public link.</span></span><input type="checkbox" className="h-5 w-5 accent-pink-600" checked={settings.onlineBookingEnabled} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, onlineBookingEnabled: e.target.checked })} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label>Booking window (days)</Label><Input type="number" min={1} max={365} value={settings.bookingWindowDays} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, bookingWindowDays: Number(e.target.value) })} /></div>
              <div><Label>Slot interval (minutes)</Label><Input type="number" min={5} max={240} step={5} value={settings.slotIntervalMinutes} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, slotIntervalMinutes: Number(e.target.value) })} /></div>
              <div><Label>Minimum advance (minutes)</Label><Input type="number" min={0} max={10080} value={settings.minAdvanceMinutes} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, minAdvanceMinutes: Number(e.target.value) })} /></div>
            </div>
            <label className="flex items-center justify-between rounded-lg border p-3 text-sm"><span><span className="font-medium">Let customers choose a team member</span><span className="block text-xs text-muted-foreground">Off = first available stylist is assigned automatically.</span></span><input type="checkbox" className="h-5 w-5 accent-pink-600" checked={settings.allowStylistChoice} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, allowStylistChoice: e.target.checked })} /></label>
            <label className="flex items-center justify-between rounded-lg border p-3 text-sm"><span><span className="font-medium">Auto-assign a chair</span><span className="block text-xs text-muted-foreground">Requires Chair Scheduling to be enabled.</span></span><input type="checkbox" className="h-5 w-5 accent-pink-600" checked={settings.autoAssignChair} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, autoAssignChair: e.target.checked })} /></label>
            <div><Label>Booking instructions shown to customers</Label><Textarea rows={3} value={settings.bookingInstructions || ''} disabled={!canEditSchedule} onChange={e => setSettings(v => v && { ...v, bookingInstructions: e.target.value })} placeholder="e.g. Please arrive 10 minutes early. Patch tests required for colour services." /></div>
            {canEditSchedule && <Button onClick={() => void saveSettings()} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Save settings</Button>}
          </> : <p className="text-sm text-muted-foreground">Booking settings are unavailable.</p>}
        </CardContent></Card>
        <div className="space-y-5">
          <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Share your booking link</CardTitle></CardHeader><CardContent>
            {settings?.bookingUrl ? <div className="flex gap-2">
              <Input readOnly value={`${window.location.origin}${settings.bookingUrl}`} className="font-mono text-xs" />
              <Button variant="outline" onClick={() => void copyBookingLink()}><Copy className="mr-2 h-4 w-4" />Copy</Button>
              <Button variant="outline" asChild><a href={settings.bookingUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /></a></Button>
            </div> : <p className="text-sm text-muted-foreground">Save your booking settings to generate the link.</p>}
            <p className="mt-3 text-xs text-muted-foreground">Share this link on WhatsApp, Instagram or your website. New bookings appear under Service → Appointments.</p>
          </CardContent></Card>
          <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Waitlist</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="flex gap-2">{WAITLIST_STATUSES.map(s => <button key={s} onClick={() => setWaitlistStatus(s)} className={`rounded-full border px-3 py-1 text-xs font-medium capitalize ${waitlistStatus === s ? 'border-pink-600 bg-pink-600 text-white' : 'border-slate-300 text-slate-600'}`}>{s}</button>)}</div>
            <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
              <thead className="bg-muted/60 text-left"><tr><th className="p-2">Customer</th><th className="p-2">Preferred</th><th className="p-2">Service</th><th className="p-2">Source</th><th className="p-2 text-right">Status</th></tr></thead>
              <tbody>{waitlist.map(entry => <tr key={entry.id} className="border-t">
                <td className="p-2"><div className="font-medium">{entry.customerName}</div><div className="text-xs text-muted-foreground">{[entry.customerPhone, entry.customerEmail].filter(Boolean).join(' · ') || '—'}</div></td>
                <td className="p-2">{entry.preferredDate ? `${new Date(entry.preferredDate).toLocaleDateString()}${entry.preferredTime ? ` ${entry.preferredTime}` : ''}` : 'Any time'}</td>
                <td className="p-2">{entry.product?.name || '—'}</td>
                <td className="p-2"><Badge variant="secondary">{entry.source}</Badge></td>
                <td className="p-2 text-right"><select className="h-8 rounded-md border bg-background px-2 text-xs" value={entry.status} disabled={saving} onChange={e => void updateWaitlist(entry, e.target.value)}>{WAITLIST_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></td>
              </tr>)}</tbody>
            </table>{waitlist.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No {waitlistStatus} entries.</p>}</div>
          </CardContent></Card>
        </div>
      </div>
    ) : section === 'reminders' ? (
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Upcoming appointments</div><div className="text-2xl font-semibold">{reminderAppointments.filter(a => new Date(a.scheduledDate).getTime() >= Date.now()).length}</div></CardContent></Card>
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Reminders sent</div><div className="text-2xl font-semibold">{reminderAppointments.filter(a => a.reminderSent).length}</div></CardContent></Card>
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Customer email missing</div><div className="text-2xl font-semibold">{reminderAppointments.filter(a => !a.customerEmail).length}</div></CardContent></Card>
        </div>
        <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Appointment reminder activity</CardTitle></CardHeader><CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">Email reminders are sent automatically before eligible appointments. Customers need an email address on the appointment; delivery timing is managed by the system.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Appointment</th><th className="p-3">Customer</th><th className="p-3">Team member</th><th className="p-3">Reminder</th><th className="p-3">Appointment status</th></tr></thead><tbody>
            {[...reminderAppointments].sort((a, b) => new Date(a.scheduledDate).getTime() - new Date(b.scheduledDate).getTime()).map(appointment => <tr key={appointment.id} className="border-t">
              <td className="p-3"><div className="font-medium">{appointment.title || appointment.product?.name || 'Salon appointment'}</div><div className="text-xs text-muted-foreground">{new Date(appointment.scheduledDate).toLocaleDateString()}{appointment.scheduledTime ? ` · ${appointment.scheduledTime}` : ''}</div></td>
              <td className="p-3"><div className="font-medium">{appointment.customerName}</div><div className="text-xs text-muted-foreground">{appointment.customerEmail || 'No email address'}</div></td>
              <td className="p-3">{appointment.salonStylist?.name || 'Not assigned'}</td>
              <td className="p-3">{appointment.reminderSent ? <><Badge>Sent</Badge>{appointment.reminderSentAt && <div className="mt-1 text-xs text-muted-foreground">{new Date(appointment.reminderSentAt).toLocaleString()}</div>}</> : <Badge variant="secondary">{appointment.customerEmail ? 'Pending automatic send' : 'Email required'}</Badge>}</td>
              <td className="p-3"><Badge variant="outline">{appointment.status}</Badge></td>
            </tr>)}
          </tbody></table>{reminderAppointments.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No scheduled or confirmed appointments to display.</p>}</div>
        </CardContent></Card>
      </div>
    ) : section === 'packages' ? (
      <div className="space-y-5">
        {canManagePackages && <Card className="rounded-md"><CardHeader className="flex-row items-center justify-between"><CardTitle className="text-base">Service packages</CardTitle><Button size="sm" onClick={() => openPackageForm()}><Plus className="mr-2 h-4 w-4" />New package</Button></CardHeader><CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Package</th><th className="p-3">Service</th><th className="p-3 text-right">Sessions</th><th className="p-3 text-right">Price</th><th className="p-3">Validity</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
          <tbody>{packages.map(pkg => <tr key={pkg.id} className="border-t"><td className="p-3 font-medium">{pkg.name}<div className="text-xs text-muted-foreground">{pkg._count?.purchases || 0} sold</div></td><td className="p-3">{pkg.product?.name || '—'}</td><td className="p-3 text-right tabular-nums">{pkg.sessionsTotal}</td><td className="p-3 text-right tabular-nums">{money(pkg.price)}</td><td className="p-3">{pkg.validityDays ? `${pkg.validityDays} days` : 'No expiry'}</td><td className="p-3"><Badge variant={pkg.isActive ? 'default' : 'secondary'}>{pkg.isActive ? 'Active' : 'Inactive'}</Badge></td><td className="p-3 text-right"><div className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => openSell(pkg)}>Sell</Button><Button size="sm" variant="ghost" onClick={() => openPackageForm(pkg)}>Edit</Button>{pkg.isActive && <Button size="sm" variant="ghost" onClick={() => void deactivatePackage(pkg)}>Deactivate</Button>}</div></td></tr>)}</tbody></table>
          {packages.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No packages yet. Create one to start selling prepaid sessions.</p>}
        </CardContent></Card>}
        <Card className="rounded-md"><CardHeader className="flex-row items-center justify-between"><CardTitle className="text-base">Purchases</CardTitle>{canManagePackages && <Button size="sm" variant="outline" onClick={() => openSell()}>Sell package</Button>}</CardHeader><CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[760px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Customer</th><th className="p-3">Package</th><th className="p-3 text-right">Sessions left</th><th className="p-3 text-right">Price</th><th className="p-3">Payment</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
          <tbody>{purchases.map(p => <tr key={p.id} className="border-t"><td className="p-3"><div className="font-medium">{p.customerName}</div><div className="text-xs text-muted-foreground">{[p.customerPhone, p.customer?.phone].filter(Boolean)[0] || ''}</div></td><td className="p-3">{p.package?.name || '—'}</td><td className="p-3 text-right tabular-nums">{p.sessionsRemaining} / {p.sessionsTotal}</td><td className="p-3 text-right tabular-nums">{money(p.price)}</td><td className="p-3">{p.paymentMethod || '—'}{p.paymentStatus === 'credit' ? ' · credit' : ''}</td><td className="p-3"><Badge variant={p.status === 'active' ? 'default' : p.status === 'exhausted' ? 'secondary' : 'outline'}>{p.status}</Badge>{p.expiresAt && p.status === 'active' && <div className="text-xs text-muted-foreground">expires {new Date(p.expiresAt).toLocaleDateString()}</div>}</td><td className="p-3 text-right">{p.status === 'active' && canManagePackages && <Button size="sm" variant="ghost" onClick={() => void cancelPurchase(p)} disabled={saving}>Cancel</Button>}</td></tr>)}</tbody></table>
          {purchases.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No package purchases yet.</p>}
        </CardContent></Card>
      </div>
    ) : (
      <div className="space-y-5">
        {overview && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Appointments</div><div className="text-2xl font-bold">{overview.appointments}</div><div className="text-xs text-muted-foreground">{overview.statusCounts.completed || 0} completed</div></CardContent></Card>
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Service revenue</div><div className="text-2xl font-bold">{money(overview.revenue)}</div><div className="text-xs text-muted-foreground">completed visits</div></CardContent></Card>
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Tips collected</div><div className="text-2xl font-bold">{money(overview.tips)}</div></CardContent></Card>
          <Card className="rounded-md"><CardContent className="p-4"><div className="text-sm text-muted-foreground">Packages & waitlist</div><div className="text-2xl font-bold">{overview.sessionsRemaining} <span className="text-sm font-normal text-muted-foreground">sessions left</span></div><div className="text-xs text-muted-foreground">{overview.waitlistWaiting} on waitlist</div></CardContent></Card>
        </div>}
        <Card className="rounded-md"><CardHeader className="flex-row flex-wrap items-center justify-between gap-3"><CardTitle className="text-base">Date range</CardTitle><div className="flex items-center gap-2">
          <Input type="date" value={range.from} onChange={e => setRange(v => ({ ...v, from: e.target.value }))} className="w-40" />
          <span className="text-sm text-muted-foreground">to</span>
          <Input type="date" value={range.to} onChange={e => setRange(v => ({ ...v, to: e.target.value }))} className="w-40" />
          <div className="flex rounded-md border"><button onClick={() => setReportTab('performance')} className={`px-3 py-1.5 text-sm ${reportTab === 'performance' ? 'bg-pink-600 text-white' : ''}`}>Team</button><button onClick={() => setReportTab('chairs')} className={`px-3 py-1.5 text-sm ${reportTab === 'chairs' ? 'bg-pink-600 text-white' : ''}`}>Chairs</button></div>
        </div></CardHeader><CardContent className="overflow-x-auto p-0">
          {reportTab === 'performance' ? <table className="w-full min-w-[720px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Team member</th><th className="p-3 text-right">Visits</th><th className="p-3 text-right">Completed</th><th className="p-3 text-right">Revenue</th><th className="p-3 text-right">Avg ticket</th><th className="p-3 text-right">Tips</th><th className="p-3 text-right">Commissions</th></tr></thead>
          <tbody>{performance.map(row => <tr key={row.technicianId} className="border-t"><td className="p-3 font-medium">{row.name}<div className="text-xs text-muted-foreground">{row.role || ''}</div></td><td className="p-3 text-right tabular-nums">{row.appointments}</td><td className="p-3 text-right tabular-nums">{row.completed}</td><td className="p-3 text-right tabular-nums">{money(row.revenue)}</td><td className="p-3 text-right tabular-nums">{money(row.averageTicket)}</td><td className="p-3 text-right tabular-nums">{money(row.tips)}</td><td className="p-3 text-right tabular-nums">{money(row.commissions)}</td></tr>)}</tbody></table>
          : <table className="w-full min-w-[640px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Chair</th><th className="p-3">Branch</th><th className="p-3 text-right">Appointments</th><th className="p-3 text-right">Completed</th><th className="p-3 text-right">Booked time</th><th className="p-3 text-right">Avg / day</th></tr></thead>
          <tbody>{chairsReport.map(row => <tr key={row.chairId} className="border-t"><td className="p-3 font-medium">{row.name}{row.code ? <span className="ml-2 text-xs text-muted-foreground">{row.code}</span> : null}</td><td className="p-3">{row.branch || 'All branches'}</td><td className="p-3 text-right tabular-nums">{row.appointments}</td><td className="p-3 text-right tabular-nums">{row.completed}</td><td className="p-3 text-right tabular-nums">{row.bookedHours}h</td><td className="p-3 text-right tabular-nums">{row.averageMinutesPerDay} min</td></tr>)}</tbody></table>}
          {((reportTab === 'performance' && performance.length === 0) || (reportTab === 'chairs' && chairsReport.length === 0)) && <p className="p-8 text-center text-sm text-muted-foreground">No salon activity in this period.</p>}
        </CardContent></Card>
      </div>
    )}

    <Dialog open={packageDialogOpen} onOpenChange={open => { if (!open) { setPackageDialogOpen(false); setEditingPackage(null) } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editingPackage ? 'Edit package' : 'New service package'}</DialogTitle><DialogDescription>Packages let customers prepay for a set number of sessions of one service.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div><Label>Name</Label><Input value={packageForm.name} onChange={e => setPackageForm(v => ({ ...v, name: e.target.value }))} /></div>
          <div><Label>Service covered</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={packageForm.productId} onChange={e => setPackageForm(v => ({ ...v, productId: e.target.value }))}><option value="">Choose a service</option>{services.map(s => <option key={s.id} value={s.id}>{s.product_name} · {money(s.unit_price)}</option>)}</select></div>
          <div className="grid grid-cols-2 gap-3"><div><Label>Sessions</Label><Input type="number" min={1} max={500} value={packageForm.sessionsTotal} onChange={e => setPackageForm(v => ({ ...v, sessionsTotal: e.target.value }))} /></div><div><Label>Price</Label><Input type="number" min={0} step="0.01" value={packageForm.price} onChange={e => setPackageForm(v => ({ ...v, price: e.target.value }))} /></div></div>
          <div><Label>Validity (days, empty = no expiry)</Label><Input type="number" min={1} value={packageForm.validityDays} onChange={e => setPackageForm(v => ({ ...v, validityDays: e.target.value }))} /></div>
          <div><Label>Description</Label><Textarea rows={2} value={packageForm.description} onChange={e => setPackageForm(v => ({ ...v, description: e.target.value }))} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => { setPackageDialogOpen(false); setEditingPackage(null) }}>Cancel</Button><Button onClick={() => void savePackage()} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save package</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={sellOpen} onOpenChange={open => { if (!open) setSellOpen(false) }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Sell service package</DialogTitle><DialogDescription>Record a package purchase. Sessions are redeemed automatically when the matching service is completed.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div><Label>Package</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={sellForm.packageId} onChange={e => { const pkg = packages.find(p => p.id === e.target.value); setSellForm(v => ({ ...v, packageId: e.target.value, price: pkg ? String(pkg.price) : v.price })) }}><option value="">Choose a package</option>{packages.filter(p => p.isActive).map(p => <option key={p.id} value={p.id}>{p.name} · {p.sessionsTotal} sessions · {money(p.price)}</option>)}</select></div>
          <div><Label>Find customer (optional)</Label><Input value={customerSearch} onChange={e => setCustomerSearch(e.target.value)} placeholder="Search by name, phone or email" />
            {customerOptions.length > 0 && <div className="mt-1 max-h-32 overflow-y-auto rounded-md border">{customerOptions.map(c => <button key={c.id} type="button" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted" onClick={() => { setSellForm(v => ({ ...v, customerId: c.id, customerName: c.name, customerPhone: c.phone || v.customerPhone })); setCustomerOptions([]); setCustomerSearch('') }}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</button>)}</div>}
          </div>
          <div className="grid grid-cols-2 gap-3"><div><Label>Customer name *</Label><Input value={sellForm.customerName} onChange={e => setSellForm(v => ({ ...v, customerName: e.target.value, customerId: '' }))} /></div><div><Label>Phone</Label><Input value={sellForm.customerPhone} onChange={e => setSellForm(v => ({ ...v, customerPhone: e.target.value, customerId: '' }))} /></div></div>
          <div className="grid grid-cols-3 gap-3"><div><Label>Email</Label><Input value={sellForm.customerEmail} onChange={e => setSellForm(v => ({ ...v, customerEmail: e.target.value }))} /></div><div><Label>Paid with</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={sellForm.paymentMethod} onChange={e => setSellForm(v => ({ ...v, paymentMethod: e.target.value }))}><option value="cash">Cash</option><option value="mobile_money">Mobile money</option><option value="card">Card</option><option value="bank">Bank</option><option value="credit">On credit</option></select></div><div><Label>Amount</Label><Input type="number" min={0} step="0.01" value={sellForm.price} onChange={e => setSellForm(v => ({ ...v, price: e.target.value }))} /></div></div>
          {sellForm.paymentMethod === 'credit' && <p className="text-xs text-amber-600">Credit sales are recorded as package credit — collect payment through your normal receivables flow.</p>}
          <div><Label>Notes</Label><Input value={sellForm.notes} onChange={e => setSellForm(v => ({ ...v, notes: e.target.value }))} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setSellOpen(false)}>Cancel</Button><Button onClick={() => void sellPackage()} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Record sale</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
