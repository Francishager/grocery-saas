import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardList,
  GraduationCap, Loader2, Mail, Plus, Receipt, Search, Trash2, Users, Wallet,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appConfirm } from '@/lib/appFeedback'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatCurrency, getTenantCurrency } from '@/lib/utils'

type Row = Record<string, any>
type SchoolSection = 'overview' | 'students' | 'attendance' | 'academics' | 'assessments' | 'fees'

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
const fmtMoney = (value: any) => formatCurrency(Number(value || 0), getTenantCurrency())
const fmtDate = (value: any) => (value ? new Date(value).toLocaleDateString() : '—')

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className={labelClass}>{label}</span>{children}</label>
}

function Select({ value, onChange, children, className = '' }: { value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} className={`${inputClass} w-full ${className}`}>
      {children}
    </select>
  )
}

export default function SchoolManagementPage({ section }: { section: SchoolSection }) {
  const { hasPermission: granted } = useJWTAuth()
  const { isFeatureEnabled, hasFeature } = useFeatureAccess()
  const guardianNotificationsEnabled = isFeatureEnabled('school.notifications')
  const featureOn = useCallback((name: string) => hasFeature(name), [hasFeature])
  const hasPermission = useCallback((key: string | string[]) => {
    const keys = Array.isArray(key) ? key : [key]
    return keys.some(granted)
  }, [granted])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [dashboard, setDashboard] = useState<Row | null>(null)
  const [academics, setAcademics] = useState<{ years: Row[]; terms: Row[]; classes: Row[]; subjects: Row[]; classSubjects: Row[] }>({ years: [], terms: [], classes: [], subjects: [], classSubjects: [] })
  const [students, setStudents] = useState<Row[]>([])
  const [studentDetail, setStudentDetail] = useState<{ student: Row; guardians: Row[]; fees: Row[] } | null>(null)
  const [attendance, setAttendance] = useState<{ className: string; roster: Row[]; marked: number } | null>(null)
  const [assessments, setAssessments] = useState<Row[]>([])
  const [assessmentDetail, setAssessmentDetail] = useState<{ assessment: Row; roster: Row[] } | null>(null)
  const [reportCard, setReportCard] = useState<Row | null>(null)
  const [feeItems, setFeeItems] = useState<Row[]>([])
  const [fees, setFees] = useState<Row[]>([])
  const [notifications, setNotifications] = useState<Row[]>([])
  const [statement, setStatement] = useState<Row | null>(null)

  // selection state
  const [classFilter, setClassFilter] = useState('')
  const [studentQuery, setStudentQuery] = useState('')
  const [attDate, setAttDate] = useState(today())
  const [attClassId, setAttClassId] = useState('')
  const [attMarks, setAttMarks] = useState<Record<string, { status: string; note: string }>>({})
  const [termFilter, setTermFilter] = useState('')
  const [feeStatusFilter, setFeeStatusFilter] = useState('')

  // forms
  const [yearForm, setYearForm] = useState({ name: '', startDate: '', endDate: '', isCurrent: true })
  const [termForm, setTermForm] = useState({ academicYearId: '', name: '', sequence: '1', startDate: '', endDate: '', isCurrent: false })
  const [classForm, setClassForm] = useState({ academicYearId: '', name: '', gradeLevel: '', section: '', stream: '', capacity: '', classTeacherName: '', classTeacherEmployeeId: '' })
  const [bulkForm, setBulkForm] = useState({ classId: '', toClassId: '', action: 'promote' })
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '' })
  const [classSubjectForm, setClassSubjectForm] = useState({ classId: '', subjectId: '', teacherName: '', teacherEmployeeId: '' })
  const [schoolStaff, setSchoolStaff] = useState<Row[]>([])
  const [guardianForm, setGuardianForm] = useState({ name: '', relationship: 'parent', phone: '', email: '', isPrimary: true })
  const [assessmentForm, setAssessmentForm] = useState({ classId: '', subjectId: '', termId: '', name: '', type: 'exam', maxScore: '100', date: '' })
  const [gradeDraft, setGradeDraft] = useState<Record<string, { score: string; remark: string }>>({})
  const [feeItemForm, setFeeItemForm] = useState({ classId: '', termId: '', name: '', amount: '' })
  const [feeForm, setFeeForm] = useState({ studentId: '', description: '', amount: '', dueDate: '', termId: '' })
  const [paymentForm, setPaymentForm] = useState<Record<string, { amount: string; method: string; reference: string; cashAccountId: string }>>({})
  const [cashAccounts, setCashAccounts] = useState<Row[]>([])
  const [generateForm, setGenerateForm] = useState({ termId: '', classId: '' })
  const [reminderClassId, setReminderClassId] = useState('')
  const [reminderTermId, setReminderTermId] = useState('')
  const [reportStudentId, setReportStudentId] = useState('')
  const [reportTermId, setReportTermId] = useState('')
  const [expandedStudentId, setExpandedStudentId] = useState('')
  const [expandedFeeId, setExpandedFeeId] = useState('')
  const [waiveState, setWaiveState] = useState<{ feeId: string; reason: string } | null>(null)

  const canViewStudents = hasPermission('canViewSchoolStudents')
  const canManageStudents = hasPermission('canCreateSchoolStudents') || hasPermission('canEditSchoolStudents') || hasPermission(['canCreateSchoolStudents', 'canEditSchoolStudents'])
  const canViewAcademics = hasPermission('canViewSchoolAcademics')
  const canManageAcademics = hasPermission(['canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canDeleteSchoolAcademics'])
  const canViewAttendance = hasPermission('canViewSchoolAttendance')
  const canManageAttendance = hasPermission(['canCreateSchoolAttendance', 'canEditSchoolAttendance'])
  const canViewAssessments = hasPermission('canViewSchoolAssessments') || hasPermission('canViewSchoolReports')
  const canManageAssessments = hasPermission(['canCreateSchoolAssessments', 'canEditSchoolAssessments', 'canDeleteSchoolAssessments'])
  const canViewFees = hasPermission('canViewSchoolFees')
  const canManageFees = hasPermission(['canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees'])

  const loadAcademics = useCallback(async () => {
    if (!canViewAcademics && !canManageAcademics && !canViewStudents && !canViewAttendance && !canViewAssessments && !canViewFees) return
    const data = await request<any>('/api/school/academics')
    setAcademics({ years: data.years || [], terms: data.terms || [], classes: data.classes || [], subjects: data.subjects || [], classSubjects: data.classSubjects || [] })
    if (canManageAcademics) {
      const staffData = await request<any>('/api/school/staff').catch(() => ({ staff: [] }))
      setSchoolStaff(staffData.staff || [])
    }
  }, [canViewAcademics, canManageAcademics, canViewStudents, canViewAttendance, canViewAssessments, canViewFees])

  const loadStudents = useCallback(async () => {
    if (!featureOn('school.students') || (!canViewStudents && !canManageStudents)) return
    const params = new URLSearchParams()
    if (classFilter) params.set('classId', classFilter)
    if (studentQuery.trim()) params.set('q', studentQuery.trim())
    const data = await request<any>(`/api/school/students?${params}`)
    setStudents(data.students || [])
  }, [featureOn, canViewStudents, canManageStudents, classFilter, studentQuery])

  const loadAttendance = useCallback(async () => {
    if (!featureOn('school.attendance') || (!canViewAttendance && !canManageAttendance)) return
    if (!attClassId || !attDate) return
    const data = await request<any>(`/api/school/attendance?classId=${attClassId}&date=${attDate}`)
    setAttendance(data)
    setAttMarks(Object.fromEntries((data.roster || []).map((s: Row) => [s.id, { status: s.status || 'present', note: s.note || '' }])))
  }, [featureOn, canViewAttendance, canManageAttendance, attClassId, attDate])

  const loadAssessments = useCallback(async () => {
    if (!featureOn('school.assessments') || (!canViewAssessments && !canManageAssessments)) return
    const params = new URLSearchParams()
    if (classFilter) params.set('classId', classFilter)
    if (termFilter) params.set('termId', termFilter)
    const data = await request<any>(`/api/school/assessments?${params}`)
    setAssessments(data.assessments || [])
  }, [featureOn, canViewAssessments, canManageAssessments, classFilter, termFilter])

  const loadFees = useCallback(async () => {
    if (!featureOn('school.fees') || (!canViewFees && !canManageFees)) return
    const params = new URLSearchParams()
    if (feeStatusFilter) params.set('status', feeStatusFilter)
    if (classFilter) params.set('classId', classFilter)
    if (termFilter) params.set('termId', termFilter)
    const data = await request<any>(`/api/school/fees?${params}`)
    setFees(data.fees || [])
    const items = await request<any>('/api/school/fee-items')
    setFeeItems(items.feeItems || [])
    const accounts = await request<any>('/api/expenses/cash-accounts').catch(() => null)
    setCashAccounts(accounts?.accounts || accounts || [])
  }, [featureOn, canViewFees, canManageFees, feeStatusFilter, classFilter, termFilter])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const jobs: Promise<void>[] = []
      if (hasPermission('canViewSchool')) jobs.push(request<any>('/api/school/dashboard').then(setDashboard))
      if (section === 'fees' && guardianNotificationsEnabled && (canViewFees || canManageFees)) jobs.push(request<any>('/api/school/notifications').then(d => setNotifications(d.notifications || [])))
      await Promise.all([loadAcademics(), loadStudents(), loadAttendance(), loadAssessments(), loadFees(), ...jobs])
    } catch (e: any) {
      setError(e.message || 'Could not load school data.')
    } finally { setLoading(false) }
  }, [hasPermission, section, canViewFees, canManageFees, guardianNotificationsEnabled, loadAcademics, loadStudents, loadAttendance, loadAssessments, loadFees])

  useEffect(() => { load() }, [load])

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

  const currentYear = useMemo(() => academics.years.find(y => y.isCurrent) || academics.years[0], [academics.years])
  const currentTerm = useMemo(() => academics.terms.find(t => t.isCurrent) || academics.terms[0], [academics.terms])
  const classes = useMemo(() => academics.classes.filter(c => !currentYear || c.academicYearId === currentYear.id), [academics.classes, currentYear])

  /* ---------------- section: overview ---------------- */
  if (section === 'overview') {
    return (
      <div className="space-y-5">
        <Header title="School Overview" subtitle="Students, attendance, academics and fee collection at a glance" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {dashboard?.features?.students !== false && <Stat icon={<GraduationCap className="h-5 w-5" />} label="Active Students" value={dashboard?.activeStudents ?? '—'} />}
          {dashboard?.features?.academics !== false && <Stat icon={<BookOpen className="h-5 w-5" />} label="Active Classes" value={dashboard?.activeClasses ?? '—'} />}
          {dashboard?.features?.attendance !== false && <Stat icon={<ClipboardList className="h-5 w-5" />} label="Present Today" value={dashboard?.attendanceToday ? `${dashboard.attendanceToday.present}/${dashboard.attendanceToday.marked}` : '—'} hint={dashboard?.attendanceToday?.absent ? `${dashboard.attendanceToday.absent} absent` : undefined} />}
          {dashboard?.features?.fees !== false && <Stat icon={<Wallet className="h-5 w-5" />} label="Fees Outstanding" value={dashboard ? fmtMoney(dashboard.fees.outstanding) : '—'} hint={dashboard ? `${fmtMoney(dashboard.fees.collected)} collected` : undefined} />}
        </div>
        <div className={cardClass}>
          <h3 className="mb-3 text-sm font-semibold">Quick actions</h3>
          <div className="flex flex-wrap gap-2">
            {canManageStudents && <Button size="sm" variant="outline" onClick={() => { window.location.href = '/tenant/school/students' }}><Plus className="mr-1 h-4 w-4" />Register student</Button>}
            {canManageAttendance && <Button size="sm" variant="outline" onClick={() => { window.location.href = '/tenant/school/attendance' }}><CalendarDays className="mr-1 h-4 w-4" />Mark attendance</Button>}
            {canManageFees && <Button size="sm" variant="outline" onClick={() => { window.location.href = '/tenant/school/fees' }}><Wallet className="mr-1 h-4 w-4" />Collect fees</Button>}
          </div>
        </div>
        {canViewAcademics && (
          <div className={cardClass}>
            <h3 className="mb-3 text-sm font-semibold">Academic structure</h3>
            {academics.years.length === 0 ? <p className="text-sm text-muted-foreground">No academic year yet — create one under <b>Academics</b> to start.</p> : (
              <div className="grid gap-3 sm:grid-cols-3">
                <div><div className={labelClass}>Academic year</div><div className="text-sm font-medium">{currentYear?.name || '—'}</div></div>
                <div><div className={labelClass}>Current term</div><div className="text-sm font-medium">{currentTerm?.name || '—'}</div></div>
                <div><div className={labelClass}>Classes</div><div className="text-sm font-medium">{classes.length}</div></div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  /* ---------------- section: students ---------------- */
  if (section === 'students') {
    const openStudent = async (studentId: string) => {
      const data = await request<any>(`/api/school/students/${studentId}`)
      setStudentDetail(data)
    }
    return (
      <div className="space-y-5">
        <Header title="Students & Guardians" subtitle="Register students, link parents/guardians, track class and fee balance" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-1">
            {hasPermission('canCreateSchoolStudents') && (
              <div className={cardClass}>
                <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4" /> Register student</h3>
                <p className="mb-3 text-xs text-muted-foreground">Admissions are captured in a guided 3-step wizard — student details, previous-school background and parent/guardian records with portal login email.</p>
                <Button size="sm" onClick={() => { window.location.href = '/tenant/school/students/new' }}><Plus className="mr-1 h-4 w-4" />Start admission</Button>
              </div>
            )}
            {hasPermission(['canCreateSchoolStudents', 'canEditSchoolStudents']) && (
              <div className={cardClass}>
                <h3 className="mb-1 text-sm font-semibold">Promotion & bulk actions</h3>
                <p className="mb-3 text-xs text-muted-foreground">Move a whole class up a level at year-end, or graduate/transfer/suspend en masse.</p>
                <form className="space-y-2" onSubmit={async e => {
                  e.preventDefault()
                  const res = await run(() => request('/api/school/students/bulk-action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bulkForm) }))
                  if (res) loadStudents()
                }}>
                  <ClassSelect classes={classes} value={bulkForm.classId} onChange={v => setBulkForm({ ...bulkForm, classId: v })} allLabel="From class…" />
                  {bulkForm.action === 'promote' && <ClassSelect classes={classes} value={bulkForm.toClassId} onChange={v => setBulkForm({ ...bulkForm, toClassId: v })} allLabel="To class…" />}
                  <Select value={bulkForm.action} onChange={v => setBulkForm({ ...bulkForm, action: v })} className="w-full">
                    <option value="promote">Promote to next class</option>
                    <option value="graduate">Graduate</option>
                    <option value="transfer">Mark transferred</option>
                    <option value="suspend">Suspend</option>
                    <option value="reactivate">Reactivate</option>
                  </Select>
                  <Button size="sm" type="submit" disabled={saving || !bulkForm.classId || (bulkForm.action === 'promote' && !bulkForm.toClassId)} className="w-full">{saving ? 'Applying…' : 'Apply to class'}</Button>
                </form>
              </div>
            )}
          </div>
          <div className="space-y-4 lg:col-span-2">
            <div className={cardClass}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-52">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input placeholder="Search name or admission no…" className={`${inputClass} pl-9`} value={studentQuery} onChange={e => setStudentQuery(e.target.value)} />
                </div>
                <ClassSelect classes={classes} value={classFilter} onChange={setClassFilter} allLabel="All classes" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Adm No</th><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Class</th><th className="py-2 pr-3">Guardian</th><th className="py-2 pr-3">Fee balance</th><th className="py-2 pr-3">Status</th><th className="py-2" /></tr></thead>
                  <tbody>
                    {students.map(s => (
                      <StudentRow key={s.id} student={s} expanded={expandedStudentId === s.id} onToggle={() => setExpandedStudentId(expandedStudentId === s.id ? '' : s.id)} detail={expandedStudentId === s.id ? studentDetail : null} canEdit={hasPermission('canEditSchoolStudents')} guardianForm={guardianForm} setGuardianForm={setGuardianForm} onAddGuardian={async () => {
                        const res = await run(() => request(`/api/school/students/${s.id}/guardians`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(guardianForm) }), 'Guardian added.')
                        if (res) { setGuardianForm({ name: '', relationship: 'parent', phone: '', email: '', isPrimary: true }); openStudent(s.id) }
                      }} onRemoveGuardian={async linkId => { await run(() => request(`/api/school/students/${s.id}/guardians/${linkId}`, { method: 'DELETE' }), 'Guardian removed.'); openStudent(s.id) }} onStatus={async status => { await run(() => request(`/api/school/students/${s.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }), 'Status updated.'); openStudent(s.id); loadStudents() }} />
                    ))}
                    {!loading && students.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No students found.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ---------------- section: attendance ---------------- */
  if (section === 'attendance') {
    return (
      <div className="space-y-5">
        <Header title="Attendance Registers" subtitle="Daily class registers — present, absent, late, excused" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className={cardClass}>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Class"><ClassSelect classes={classes} value={attClassId} onChange={setAttClassId} allLabel="Select class" /></Field>
            <Field label="Date"><Input type="date" className={inputClass} value={attDate} onChange={e => setAttDate(e.target.value)} /></Field>
            <Button size="sm" variant="outline" onClick={loadAttendance} disabled={!attClassId || !attDate}>Load register</Button>
          </div>
          {attendance && (
            <>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{attendance.className} — {attDate}</h3>
                <span className="text-xs text-muted-foreground">{attendance.marked} marked</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Adm No</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Note</th></tr></thead>
                  <tbody>
                    {attendance.roster.map((s: Row) => {
                      const mark = attMarks[s.id] || { status: 'present', note: '' }
                      return (
                        <tr key={s.id} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-medium">{s.firstName} {s.lastName}</td>
                          <td className="py-2 pr-3 text-muted-foreground">{s.admissionNo}</td>
                          <td className="py-2 pr-3">
                            {canManageAttendance ? (
                              <div className="flex gap-1">
                                {['present', 'absent', 'late', 'excused'].map(st => (
                                  <button key={st} type="button" onClick={() => setAttMarks({ ...attMarks, [s.id]: { ...mark, status: st } })}
                                    className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${mark.status === st ? (st === 'present' ? 'bg-emerald-600 text-white' : st === 'absent' ? 'bg-red-600 text-white' : 'bg-amber-500 text-white') : 'bg-muted text-muted-foreground'}`}>{st}</button>
                                ))}
                              </div>
                            ) : <span className="capitalize">{s.status || 'unmarked'}</span>}
                          </td>
                          <td className="py-2 pr-3"><Input className="h-8 text-xs" placeholder="Note (optional)" value={mark.note} disabled={!canManageAttendance} onChange={e => setAttMarks({ ...attMarks, [s.id]: { ...mark, note: e.target.value } })} /></td>
                        </tr>
                      )
                    })}
                    {attendance.roster.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-muted-foreground">No active students in this class.</td></tr>}
                  </tbody>
                </table>
              </div>
              {canManageAttendance && attendance.roster.length > 0 && (
                <div className="mt-4 flex items-center gap-3">
                  <Button size="sm" disabled={saving} onClick={async () => {
                    const res = await run(() => request('/api/school/attendance/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ classId: attClassId, date: attDate, records: attendance.roster.map((s: Row) => ({ studentId: s.id, status: attMarks[s.id]?.status || 'present', note: attMarks[s.id]?.note || '' })) }) }), 'Attendance saved.')
                    if (res) loadAttendance()
                  }}>{saving ? 'Saving…' : `Save register (${attendance.roster.length})`}</Button>
                  <Button size="sm" variant="outline" onClick={() => setAttMarks(Object.fromEntries(attendance.roster.map((s: Row) => [s.id, { status: 'present', note: '' }]))) }>Mark all present</Button>
                  <span className="text-xs text-muted-foreground">Guardians of students marked absent are notified automatically when the register is saved.</span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    )
  }

  /* ---------------- section: academics ---------------- */
  if (section === 'academics') {
    return (
      <div className="space-y-5">
        <Header title="Academic Structure" subtitle="Years, terms, classes, subjects and class-teacher assignments" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className={cardClass}>
            <h3 className="mb-3 text-sm font-semibold">Academic years</h3>
            {canManageAcademics && (
              <form className="mb-4 space-y-2" onSubmit={async e => {
                e.preventDefault()
                const res = await run(() => request('/api/school/academic-years', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(yearForm) }), 'Academic year created.')
                if (res) setYearForm({ name: '', startDate: '', endDate: '', isCurrent: true })
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <Input required placeholder="e.g. 2026" className={inputClass} value={yearForm.name} onChange={e => setYearForm({ ...yearForm, name: e.target.value })} />
                  <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={yearForm.isCurrent} onChange={e => setYearForm({ ...yearForm, isCurrent: e.target.checked })} /> Current year</label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input required type="date" className={inputClass} value={yearForm.startDate} onChange={e => setYearForm({ ...yearForm, startDate: e.target.value })} />
                  <Input required type="date" className={inputClass} value={yearForm.endDate} onChange={e => setYearForm({ ...yearForm, endDate: e.target.value })} />
                </div>
                <Button size="sm" type="submit" disabled={saving}>Add year</Button>
              </form>
            )}
            <ul className="space-y-1 text-sm">
              {academics.years.map(y => <li key={y.id} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2"><span>{y.name} <span className="text-xs text-muted-foreground">{fmtDate(y.startDate)} → {fmtDate(y.endDate)}</span></span>{y.isCurrent && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">current</span>}</li>)}
              {!academics.years.length && <li className="py-4 text-center text-muted-foreground">No academic years yet.</li>}
            </ul>
          </div>
          <div className={cardClass}>
            <h3 className="mb-3 text-sm font-semibold">Terms</h3>
            {canManageAcademics && (
              <form className="mb-4 space-y-2" onSubmit={async e => {
                e.preventDefault()
                const res = await run(() => request('/api/school/terms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(termForm) }), 'Term created.')
                if (res) setTermForm({ academicYearId: '', name: '', sequence: '1', startDate: '', endDate: '', isCurrent: false })
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={termForm.academicYearId} onChange={v => setTermForm({ ...termForm, academicYearId: v })}><option value="">Academic year…</option>{academics.years.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</Select>
                  <Input required placeholder="e.g. Term 1" className={inputClass} value={termForm.name} onChange={e => setTermForm({ ...termForm, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input required type="number" min="1" placeholder="Seq" className={inputClass} value={termForm.sequence} onChange={e => setTermForm({ ...termForm, sequence: e.target.value })} />
                  <Input required type="date" className={inputClass} value={termForm.startDate} onChange={e => setTermForm({ ...termForm, startDate: e.target.value })} />
                  <Input required type="date" className={inputClass} value={termForm.endDate} onChange={e => setTermForm({ ...termForm, endDate: e.target.value })} />
                </div>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={termForm.isCurrent} onChange={e => setTermForm({ ...termForm, isCurrent: e.target.checked })} /> Current term</label>
                <Button size="sm" type="submit" disabled={saving}>Add term</Button>
              </form>
            )}
            <ul className="space-y-1 text-sm">
              {academics.terms.map(t => <li key={t.id} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2"><span>{t.name} <span className="text-xs text-muted-foreground">{t.yearName} · seq {t.sequence}</span></span>{t.isCurrent && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">current</span>}</li>)}
              {!academics.terms.length && <li className="py-4 text-center text-muted-foreground">No terms yet.</li>}
            </ul>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className={cardClass}>
            <h3 className="mb-3 text-sm font-semibold">Classes</h3>
            {canManageAcademics && (
              <form className="mb-4 space-y-2" onSubmit={async e => {
                e.preventDefault()
                const res = await run(() => request('/api/school/classes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...classForm, capacity: classForm.capacity || undefined, classTeacherEmployeeId: classForm.classTeacherEmployeeId || undefined, classTeacherName: classForm.classTeacherEmployeeId ? undefined : classForm.classTeacherName }) }), 'Class created.')
                if (res) setClassForm({ academicYearId: '', name: '', gradeLevel: '', section: '', stream: '', capacity: '', classTeacherName: '', classTeacherEmployeeId: '' })
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={classForm.academicYearId} onChange={v => setClassForm({ ...classForm, academicYearId: v })}><option value="">Academic year…</option>{academics.years.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</Select>
                  <Input required placeholder="e.g. Primary 4A" className={inputClass} value={classForm.name} onChange={e => setClassForm({ ...classForm, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input placeholder="Grade" className={inputClass} value={classForm.gradeLevel} onChange={e => setClassForm({ ...classForm, gradeLevel: e.target.value })} />
                  <Input placeholder="Section" className={inputClass} value={classForm.section} onChange={e => setClassForm({ ...classForm, section: e.target.value })} />
                  <Input placeholder="Stream" className={inputClass} value={classForm.stream} onChange={e => setClassForm({ ...classForm, stream: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input type="number" min="1" placeholder="Capacity" className={inputClass} value={classForm.capacity} onChange={e => setClassForm({ ...classForm, capacity: e.target.value })} />
                  <Select value={classForm.classTeacherEmployeeId} onChange={v => setClassForm({ ...classForm, classTeacherEmployeeId: v })}><option value="">Class teacher (staff)…</option>{schoolStaff.map(s => <option key={s.id} value={s.id}>{s.name}{s.jobTitle ? ` · ${s.jobTitle}` : ''}</option>)}</Select>
                </div>
                {!classForm.classTeacherEmployeeId && (
                  <Input placeholder="Or external teacher name" className={inputClass} value={classForm.classTeacherName} onChange={e => setClassForm({ ...classForm, classTeacherName: e.target.value })} />
                )}
                <Button size="sm" type="submit" disabled={saving}>Add class</Button>
              </form>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Class</th><th className="py-2 pr-3">Year</th><th className="py-2 pr-3">Teacher</th><th className="py-2 pr-3">Students</th></tr></thead>
                <tbody>
                  {classes.map(c => <tr key={c.id} className="border-b last:border-0"><td className="py-2 pr-3 font-medium">{c.name}{c.section ? ` (${c.section})` : ''}{c.stream ? <span className="ml-1 text-xs text-muted-foreground">· {c.stream}</span> : null}</td><td className="py-2 pr-3 text-muted-foreground">{c.yearName}</td><td className="py-2 pr-3">{c.classTeacherName || '—'}{c.classTeacherEmployeeId ? <span className="ml-1 text-xs text-emerald-600">· staff</span> : null}</td><td className="py-2 pr-3">{c.studentCount ?? 0}</td></tr>)}
                  {!classes.length && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">No classes yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="space-y-4">
            <div className={cardClass}>
              <h3 className="mb-3 text-sm font-semibold">Subjects</h3>
              {canManageAcademics && (
                <form className="mb-3 flex gap-2" onSubmit={async e => {
                  e.preventDefault()
                  const res = await run(() => request('/api/school/subjects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(subjectForm) }), 'Subject created.')
                  if (res) setSubjectForm({ name: '', code: '' })
                }}>
                  <Input required placeholder="Subject name" className={inputClass} value={subjectForm.name} onChange={e => setSubjectForm({ ...subjectForm, name: e.target.value })} />
                  <Input placeholder="Code" className={`${inputClass} w-24`} value={subjectForm.code} onChange={e => setSubjectForm({ ...subjectForm, code: e.target.value })} />
                  <Button size="sm" type="submit" disabled={saving}>Add</Button>
                </form>
              )}
              <div className="flex flex-wrap gap-1.5">
                {academics.subjects.map(s => <span key={s.id} className="rounded-full bg-muted px-2.5 py-1 text-xs">{s.name}{s.code ? ` · ${s.code}` : ''}</span>)}
                {!academics.subjects.length && <span className="text-sm text-muted-foreground">No subjects yet.</span>}
              </div>
            </div>
            <div className={cardClass}>
              <h3 className="mb-3 text-sm font-semibold">Class subjects & teachers</h3>
              {canManageAcademics && (
                <form className="mb-3 space-y-2" onSubmit={async e => {
                  e.preventDefault()
                  if (!classSubjectForm.classId || !classSubjectForm.subjectId) return
                  await run(() => request(`/api/school/classes/${classSubjectForm.classId}/subjects`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subjects: [...academics.classSubjects.filter(cs => cs.classId === classSubjectForm.classId).map(cs => ({ subjectId: cs.subjectId, teacherName: cs.teacherName, teacherEmployeeId: cs.teacherEmployeeId || undefined })), { subjectId: classSubjectForm.subjectId, teacherName: classSubjectForm.teacherEmployeeId ? undefined : classSubjectForm.teacherName, teacherEmployeeId: classSubjectForm.teacherEmployeeId || undefined }] }) }), 'Class subjects updated.')
                  setClassSubjectForm({ classId: '', subjectId: '', teacherName: '', teacherEmployeeId: '' })
                }}>
                  <div className="grid grid-cols-2 gap-2">
                    <ClassSelect classes={classes} value={classSubjectForm.classId} onChange={v => setClassSubjectForm({ ...classSubjectForm, classId: v })} allLabel="Class…" />
                    <Select value={classSubjectForm.subjectId} onChange={v => setClassSubjectForm({ ...classSubjectForm, subjectId: v })}><option value="">Subject…</option>{academics.subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
                  </div>
                  <div className="flex gap-2">
                    <div className="flex-1"><Select value={classSubjectForm.teacherEmployeeId} onChange={v => setClassSubjectForm({ ...classSubjectForm, teacherEmployeeId: v })}><option value="">Subject teacher (staff)…</option>{schoolStaff.map(s => <option key={s.id} value={s.id}>{s.name}{s.jobTitle ? ` · ${s.jobTitle}` : ''}</option>)}</Select></div>
                    {!classSubjectForm.teacherEmployeeId && (
                      <Input placeholder="Or external teacher name" className={inputClass} value={classSubjectForm.teacherName} onChange={e => setClassSubjectForm({ ...classSubjectForm, teacherName: e.target.value })} />
                    )}
                    <Button size="sm" type="submit" disabled={saving}>Assign</Button>
                  </div>
                </form>
              )}
              <ul className="space-y-1 text-sm">
                {academics.classSubjects.map(cs => <li key={cs.id} className="flex justify-between rounded-md bg-muted/50 px-3 py-1.5"><span>{cs.className} — {cs.subjectName}</span><span className="text-xs text-muted-foreground">{cs.teacherName || '—'}{cs.teacherEmployeeId ? ' · staff' : ''}</span></li>)}
                {!academics.classSubjects.length && <li className="py-4 text-center text-muted-foreground">No class-subject assignments yet.</li>}
              </ul>
            </div>
          </div>
        </div>
        <SchoolCalendarPanel canManage={canManageAcademics} />
      </div>
    )
  }

  /* ---------------- section: assessments ---------------- */
  if (section === 'assessments') {
    return (
      <div className="space-y-5">
        <Header title="Assessments & Grades" subtitle="Exams, quizzes and assignments with automatic grading" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-1">
            {canManageAssessments && (
              <div className={cardClass}>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Plus className="h-4 w-4" /> New assessment</h3>
                <form className="space-y-2" onSubmit={async e => {
                  e.preventDefault()
                  const res = await run(() => request('/api/school/assessments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(assessmentForm) }), 'Assessment created.')
                  if (res) setAssessmentForm({ classId: '', subjectId: '', termId: '', name: '', type: 'exam', maxScore: '100', date: '' })
                }}>
                  <ClassSelect classes={classes} value={assessmentForm.classId} onChange={v => setAssessmentForm({ ...assessmentForm, classId: v })} allLabel="Class…" />
                  <div className="grid grid-cols-2 gap-2">
                    <Select value={assessmentForm.subjectId} onChange={v => setAssessmentForm({ ...assessmentForm, subjectId: v })}><option value="">Subject (opt)…</option>{academics.subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
                    <Select value={assessmentForm.termId} onChange={v => setAssessmentForm({ ...assessmentForm, termId: v })}><option value="">Term (opt)…</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input required placeholder="e.g. End of Term Exam" className={inputClass} value={assessmentForm.name} onChange={e => setAssessmentForm({ ...assessmentForm, name: e.target.value })} />
                    <Select value={assessmentForm.type} onChange={v => setAssessmentForm({ ...assessmentForm, type: v })}>{['exam', 'quiz', 'test', 'assignment', 'project'].map(t => <option key={t} value={t} className="capitalize">{t}</option>)}</Select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input required type="number" min="1" step="0.01" placeholder="Max score" className={inputClass} value={assessmentForm.maxScore} onChange={e => setAssessmentForm({ ...assessmentForm, maxScore: e.target.value })} />
                    <Input type="date" className={inputClass} value={assessmentForm.date} onChange={e => setAssessmentForm({ ...assessmentForm, date: e.target.value })} />
                  </div>
                  <Button size="sm" type="submit" disabled={saving}>Create assessment</Button>
                </form>
              </div>
            )}
            <ReportCardPanel students={students} terms={academics.terms} studentId={reportStudentId} setStudentId={setReportStudentId} termId={reportTermId} setTermId={setReportTermId} reportCard={reportCard} setReportCard={setReportCard} />
          </div>
          <div className="space-y-4 lg:col-span-2">
            <div className={cardClass}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <ClassSelect classes={classes} value={classFilter} onChange={setClassFilter} allLabel="All classes" />
                <Select value={termFilter} onChange={setTermFilter} className="w-40"><option value="">All terms</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Assessment</th><th className="py-2 pr-3">Class</th><th className="py-2 pr-3">Subject</th><th className="py-2 pr-3">Term</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Max</th><th className="py-2 pr-3">Date</th><th className="py-2" /></tr></thead>
                  <tbody>
                    {assessments.map(a => (
                      <tr key={a.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 font-medium">{a.name}</td>
                        <td className="py-2 pr-3">{a.className}</td>
                        <td className="py-2 pr-3">{a.subjectName || '—'}</td>
                        <td className="py-2 pr-3">{a.termName || '—'}</td>
                        <td className="py-2 pr-3 capitalize">{a.type}</td>
                        <td className="py-2 pr-3">{a.maxScore}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{fmtDate(a.date)}</td>
                        <td className="py-2"><Button size="sm" variant="outline" onClick={async () => {
                          const data = await request<any>(`/api/school/assessments/${a.id}`)
                          setAssessmentDetail(data)
                          setGradeDraft(Object.fromEntries((data.roster || []).map((s: Row) => [s.id, { score: s.score === null || s.score === undefined ? '' : String(s.score), remark: s.remark || '' }])))
                        }}>Grades</Button></td>
                      </tr>
                    ))}
                    {!assessments.length && <tr><td colSpan={8} className="py-8 text-center text-muted-foreground">No assessments yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            {assessmentDetail && (
              <div className={cardClass}>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">{assessmentDetail.assessment.name} — {assessmentDetail.assessment.className} <span className="text-xs font-normal text-muted-foreground">(max {assessmentDetail.assessment.maxScore})</span></h3>
                  <Button size="sm" variant="ghost" onClick={() => setAssessmentDetail(null)}>Close</Button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Student</th><th className="py-2 pr-3 w-28">Score</th><th className="py-2 pr-3 w-16">Grade</th><th className="py-2 pr-3">Remark</th></tr></thead>
                    <tbody>
                      {assessmentDetail.roster.map((s: Row) => {
                        const draft = gradeDraft[s.id] || { score: '', remark: '' }
                        const pct = draft.score !== '' && Number(assessmentDetail.assessment.maxScore) > 0 ? Math.round((Number(draft.score) / Number(assessmentDetail.assessment.maxScore)) * 100) : null
                        return (
                          <tr key={s.id} className="border-b last:border-0">
                            <td className="py-2 pr-3">{s.firstName} {s.lastName} <span className="text-xs text-muted-foreground">{s.admissionNo}</span></td>
                            <td className="py-2 pr-3"><Input type="number" min="0" max={assessmentDetail.assessment.maxScore} step="0.01" className="h-8 text-sm" disabled={!canManageAssessments} value={draft.score} onChange={e => setGradeDraft({ ...gradeDraft, [s.id]: { ...draft, score: e.target.value } })} /></td>
                            <td className="py-2 pr-3 font-semibold">{s.grade || (pct !== null ? letterGrade(pct) : '—')}</td>
                            <td className="py-2 pr-3"><Input className="h-8 text-sm" disabled={!canManageAssessments} value={draft.remark} onChange={e => setGradeDraft({ ...gradeDraft, [s.id]: { ...draft, remark: e.target.value } })} /></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {canManageAssessments && (
                  <Button size="sm" className="mt-3" disabled={saving} onClick={async () => {
                    const res = await run(() => request(`/api/school/assessments/${assessmentDetail.assessment.id}/grades`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grades: assessmentDetail.roster.map((s: Row) => ({ studentId: s.id, score: gradeDraft[s.id]?.score ?? '', remark: gradeDraft[s.id]?.remark || '' })) }) }), 'Grades saved.')
                    if (res) { const data = await request<any>(`/api/school/assessments/${assessmentDetail.assessment.id}`); setAssessmentDetail(data); setGradeDraft(Object.fromEntries((data.roster || []).map((s: Row) => [s.id, { score: s.score === null || s.score === undefined ? '' : String(s.score), remark: s.remark || '' }]))) }
                  }}>{saving ? 'Saving…' : 'Save grades'}</Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  /* ---------------- section: fees ---------------- */
  if (section === 'fees') {
    return (
      <div className="space-y-5">
        <Header title="School Fees" subtitle="Fee structures, charges, payments, statements and guardian reminders" />
        {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-1">
            {canManageFees && (
              <>
                <div className={cardClass}>
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Plus className="h-4 w-4" /> Fee structure item</h3>
                  <form className="space-y-2" onSubmit={async e => {
                    e.preventDefault()
                    const res = await run(() => request('/api/school/fee-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...feeItemForm, amount: Number(feeItemForm.amount) }) }), 'Fee item created.')
                    if (res) setFeeItemForm({ classId: '', termId: '', name: '', amount: '' })
                  }}>
                    <Input required placeholder="e.g. Tuition, Feeding, Uniform" className={inputClass} value={feeItemForm.name} onChange={e => setFeeItemForm({ ...feeItemForm, name: e.target.value })} />
                    <div className="grid grid-cols-2 gap-2">
                      <Input required type="number" min="0" step="0.01" placeholder="Amount" className={inputClass} value={feeItemForm.amount} onChange={e => setFeeItemForm({ ...feeItemForm, amount: e.target.value })} />
                      <ClassSelect classes={classes} value={feeItemForm.classId} onChange={v => setFeeItemForm({ ...feeItemForm, classId: v })} allLabel="All classes" />
                    </div>
                    <Select value={feeItemForm.termId} onChange={v => setFeeItemForm({ ...feeItemForm, termId: v })} className="w-full"><option value="">Every term (or pick term…)</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                    <Button size="sm" type="submit" disabled={saving}>Add fee item</Button>
                  </form>
                  <ul className="mt-3 space-y-1 text-sm">
                    {feeItems.map(f => <li key={f.id} className="flex justify-between rounded-md bg-muted/50 px-3 py-1.5"><span>{f.name}{f.className ? ` · ${f.className}` : ''}</span><span className="font-medium">{fmtMoney(f.amount)}</span></li>)}
                    {!feeItems.length && <li className="py-3 text-center text-muted-foreground">No fee items yet.</li>}
                  </ul>
                </div>
                <div className={cardClass}>
                  <h3 className="mb-3 text-sm font-semibold">Generate term charges</h3>
                  <form className="space-y-2" onSubmit={async e => {
                    e.preventDefault()
                    await run(() => request('/api/school/fees/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(generateForm) }), 'Fees generated.')
                  }}>
                    <Select value={generateForm.termId} onChange={v => setGenerateForm({ ...generateForm, termId: v })} className="w-full"><option value="">Select term…</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name} ({t.yearName})</option>)}</Select>
                    <ClassSelect classes={classes} value={generateForm.classId} onChange={v => setGenerateForm({ ...generateForm, classId: v })} allLabel="All classes" />
                    <p className="text-xs text-muted-foreground">Creates one charge per active student per matching fee item. Safe to re-run — duplicates are skipped.</p>
                    <Button size="sm" type="submit" disabled={saving || !generateForm.termId}>Generate</Button>
                  </form>
                </div>
                <div className={cardClass}>
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Mail className="h-4 w-4" /> Guardian reminders</h3>
                  {guardianNotificationsEnabled ? (
                  <form className="space-y-2" onSubmit={async e => {
                    e.preventDefault()
                    const res = await run(() => request('/api/school/notifications/fee-reminders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ classId: reminderClassId || undefined, termId: reminderTermId || undefined }) }))
                    if (res) load()
                  }}>
                    <ClassSelect classes={classes} value={reminderClassId} onChange={setReminderClassId} allLabel="All classes" />
                    <Select value={reminderTermId} onChange={setReminderTermId} className="w-full"><option value="">All terms</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                    <p className="text-xs text-muted-foreground">Emails every guardian with a student who has an outstanding balance. SMS-ready — queued for the SMS gateway when configured.</p>
                    <Button size="sm" type="submit" disabled={saving}>Send reminders</Button>
                  </form>
                  ) : (
                    <p className="text-xs text-muted-foreground">Guardian email &amp; SMS reminders are managed by your SaaS administrator and are not enabled on this plan.</p>
                  )}
                  {notifications.length > 0 && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Notification log ({notifications.length})</summary>
                      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
                        {notifications.slice(0, 50).map(n => <li key={n.id} className="flex justify-between gap-2 rounded bg-muted/50 px-2 py-1"><span className="truncate">{n.type} → {n.recipient}</span><span className={n.status === 'sent' ? 'text-emerald-600' : n.status === 'failed' ? 'text-red-600' : 'text-amber-600'}>{n.status}</span></li>)}
                      </ul>
                    </details>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="space-y-4 xl:col-span-2">
            <div className={cardClass}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {canManageFees && (
                  <form className="flex flex-wrap items-center gap-2" onSubmit={async e => {
                    e.preventDefault()
                    const res = await run(() => request('/api/school/fees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...feeForm, amount: Number(feeForm.amount), dueDate: feeForm.dueDate || undefined, termId: feeForm.termId || undefined }) }), 'Fee charge created.')
                    if (res) setFeeForm({ studentId: '', description: '', amount: '', dueDate: '', termId: '' })
                  }}>
                    <Select value={feeForm.studentId} onChange={v => setFeeForm({ ...feeForm, studentId: v })} className="w-52"><option value="">Student…</option>{students.map(s => <option key={s.id} value={s.id}>{s.firstName} {s.lastName} ({s.admissionNo})</option>)}</Select>
                    <Input required placeholder="Description" className={`${inputClass} w-40`} value={feeForm.description} onChange={e => setFeeForm({ ...feeForm, description: e.target.value })} />
                    <Input required type="number" min="0.01" step="0.01" placeholder="Amount" className={`${inputClass} w-28`} value={feeForm.amount} onChange={e => setFeeForm({ ...feeForm, amount: e.target.value })} />
                    <Input type="date" className={`${inputClass} w-36`} value={feeForm.dueDate} onChange={e => setFeeForm({ ...feeForm, dueDate: e.target.value })} />
                    <Button size="sm" type="submit" disabled={saving}>Add charge</Button>
                  </form>
                )}
                <div className="ml-auto flex gap-2">
                  <ClassSelect classes={classes} value={classFilter} onChange={setClassFilter} allLabel="All classes" />
                  <Select value={termFilter} onChange={setTermFilter} className="w-36"><option value="">All terms</option>{academics.terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                  <Select value={feeStatusFilter} onChange={setFeeStatusFilter} className="w-32"><option value="">All status</option><option value="pending">Pending</option><option value="partial">Partial</option><option value="paid">Paid</option><option value="waived">Waived</option></Select>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Student</th><th className="py-2 pr-3">Description</th><th className="py-2 pr-3">Term</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Paid</th><th className="py-2 pr-3">Balance</th><th className="py-2 pr-3">Due</th><th className="py-2 pr-3">Status</th><th className="py-2" /></tr></thead>
                  <tbody>
                    {fees.map(f => {
                      const balance = Number(f.amount) - Number(f.paidAmount)
                      const pay = paymentForm[f.id] || { amount: '', method: 'cash', reference: '', cashAccountId: '' }
                      return (
                        <FeeRow key={f.id} fee={f} balance={balance} expanded={expandedFeeId === f.id} onToggle={() => setExpandedFeeId(expandedFeeId === f.id ? '' : f.id)} canManage={canManageFees} saving={saving} pay={pay} cashAccounts={cashAccounts} setPay={v => setPaymentForm({ ...paymentForm, [f.id]: v })}
                          onPay={async () => { await run(() => request(`/api/school/fees/${f.id}/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: Number(pay.amount), method: pay.method, reference: pay.reference, cashAccountId: pay.cashAccountId || undefined }) }), 'Payment recorded.'); setExpandedFeeId('') }}
                          waiving={waiveState?.feeId === f.id}
                          waiveReason={waiveState?.reason || ''}
                          setWaiveReason={(v: string) => setWaiveState(s => s ? { ...s, reason: v } : s)}
                          onWaive={() => setWaiveState({ feeId: f.id, reason: '' })}
                          onCancelWaive={() => setWaiveState(null)}
                          onConfirmWaive={async () => { const reason = waiveState?.reason || ''; const res = await run(() => request(`/api/school/fees/${f.id}/waive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }), 'Charge waived.'); if (res) setWaiveState(null) }}
                          onStatement={async () => { const data = await request<any>(`/api/school/fees/statement/${f.studentId}`); setStatement(data) }} />
                      )
                    })}
                    {!fees.length && <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">No fee charges match these filters.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            {statement && <StatementPanel statement={statement} onClose={() => setStatement(null)} />}
          </div>
        </div>
      </div>
    )
  }

  return null
}

/* ================= sub-components ================= */

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  )
}
function Alert({ msg }: { msg: string }) { return <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{msg}</div> }
function Notice({ msg }: { msg: string }) { return <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{msg}</div> }
function Stat({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: any; hint?: string }) {
  return <div className={cardClass}><div className="flex items-center gap-2 text-muted-foreground">{icon}<span className="text-xs font-medium">{label}</span></div><div className="mt-2 text-2xl font-semibold">{value}</div>{hint && <div className="text-xs text-muted-foreground">{hint}</div>}</div>
}
function ClassSelect({ classes, value, onChange, allLabel = 'All classes' }: { classes: Row[]; value: string; onChange: (v: string) => void; allLabel?: string }) {
  return <Select value={value} onChange={onChange} className="w-44"><option value="">{allLabel}</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
}
const letterGrade = (pct: number) => { if (pct >= 80) return 'A'; if (pct >= 70) return 'B'; if (pct >= 60) return 'C'; if (pct >= 50) return 'D'; if (pct >= 40) return 'E'; return 'F' }

function StudentRow({ student: s, expanded, onToggle, detail, canEdit, guardianForm, setGuardianForm, onAddGuardian, onRemoveGuardian, onStatus }: any) {
  const balance = Number(s.feeBalance || 0)
  return (
    <>
      <tr className="border-b last:border-0">
        <td className="py-2 pr-3 font-mono text-xs">{s.admissionNo}</td>
        <td className="py-2 pr-3"><div className="font-medium">{s.firstName} {s.lastName}</div><div className="text-xs text-muted-foreground">{s.gender || ''} {s.dateOfBirth ? `· ${new Date(s.dateOfBirth).toLocaleDateString()}` : ''}</div></td>
        <td className="py-2 pr-3">{s.className || '—'}</td>
        <td className="py-2 pr-3 text-xs">{s.primaryGuardian || '—'}{s.guardianPhone ? <div className="text-muted-foreground">{s.guardianPhone}</div> : null}</td>
        <td className="py-2 pr-3">{balance > 0 ? <span className="font-medium text-amber-600">{fmtMoney(balance)}</span> : <span className="text-emerald-600">Clear</span>}</td>
        <td className="py-2 pr-3"><StatusBadge status={s.status} /></td>
        <td className="py-2"><button type="button" onClick={onToggle} className="text-muted-foreground hover:text-foreground">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></td>
      </tr>
      {expanded && (
        <tr className="border-b"><td colSpan={7} className="bg-muted/30 px-4 py-3">
          {detail ? (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-semibold text-muted-foreground">Guardians</div>
                <ul className="space-y-1 text-sm">
                  {detail.guardians.map((g: Row) => <li key={g.linkId} className="flex items-center justify-between rounded bg-background px-2 py-1">{g.name} <span className="text-xs text-muted-foreground">{g.relationship}{g.isPrimary ? ' · primary' : ''} {g.phone || ''}</span>{canEdit && <button type="button" className="text-red-500" onClick={() => onRemoveGuardian(g.linkId)}><Trash2 className="h-3.5 w-3.5" /></button>}</li>)}
                  {!detail.guardians.length && <li className="text-muted-foreground">No guardians linked.</li>}
                </ul>
                {canEdit && (
                  <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); onAddGuardian() }}>
                    <Input placeholder="Name" className="h-8 w-32 text-xs" value={guardianForm.name} onChange={e => setGuardianForm({ ...guardianForm, name: e.target.value })} />
                    <Input placeholder="Phone" className="h-8 w-32 text-xs" value={guardianForm.phone} onChange={e => setGuardianForm({ ...guardianForm, phone: e.target.value })} />
                    <Input placeholder="Email" className="h-8 w-40 text-xs" value={guardianForm.email} onChange={e => setGuardianForm({ ...guardianForm, email: e.target.value })} />
                    <Button size="sm" variant="outline" type="submit">Add</Button>
                  </form>
                )}
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-muted-foreground">Fee history</div>
                <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                  {detail.fees.map((f: Row) => <li key={f.id} className="flex justify-between rounded bg-background px-2 py-1"><span>{f.description}</span><span>{fmtMoney(f.amount - f.paidAmount)} <StatusBadge status={f.status} /></span></li>)}
                  {!detail.fees.length && <li className="text-muted-foreground">No charges yet.</li>}
                </ul>
                {canEdit && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {['active', 'inactive', 'suspended', 'transferred', 'graduated'].filter(st => st !== s.status).map(st => (
                      <button key={st} type="button" onClick={() => onStatus(st)} className="rounded-full border px-2 py-0.5 text-xs capitalize hover:bg-muted">Mark {st}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        </td></tr>
      )}
    </>
  )
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = { active: 'bg-emerald-100 text-emerald-700', paid: 'bg-emerald-100 text-emerald-700', present: 'bg-emerald-100 text-emerald-700', pending: 'bg-amber-100 text-amber-700', partial: 'bg-blue-100 text-blue-700', absent: 'bg-red-100 text-red-700', late: 'bg-amber-100 text-amber-700', excused: 'bg-slate-100 text-slate-600', waived: 'bg-slate-100 text-slate-500', inactive: 'bg-slate-100 text-slate-500', graduated: 'bg-indigo-100 text-indigo-700', transferred: 'bg-slate-100 text-slate-500', suspended: 'bg-red-100 text-red-700', sent: 'bg-emerald-100 text-emerald-700', failed: 'bg-red-100 text-red-700', queued: 'bg-amber-100 text-amber-700' }
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${map[status] || 'bg-muted text-muted-foreground'}`}>{status}</span>
}

function FeeRow({ fee: f, balance, expanded, onToggle, canManage, saving, pay, cashAccounts = [], setPay, onPay, waiving, waiveReason, setWaiveReason, onWaive, onCancelWaive, onConfirmWaive, onStatement }: any) {
  return (
    <>
      <tr className="border-b last:border-0">
        <td className="py-2 pr-3"><div className="font-medium">{f.studentName}</div><div className="text-xs text-muted-foreground">{f.admissionNo} · {f.className || ''}</div></td>
        <td className="py-2 pr-3">{f.description}</td>
        <td className="py-2 pr-3 text-xs">{f.termName || '—'}</td>
        <td className="py-2 pr-3">{fmtMoney(f.amount)}</td>
        <td className="py-2 pr-3 text-emerald-600">{fmtMoney(f.paidAmount)}</td>
        <td className="py-2 pr-3 font-medium">{fmtMoney(balance)}</td>
        <td className="py-2 pr-3 text-xs text-muted-foreground">{fmtDate(f.dueDate)}</td>
        <td className="py-2 pr-3"><StatusBadge status={f.status} /></td>
        <td className="py-2"><button type="button" onClick={onToggle} className="text-muted-foreground hover:text-foreground">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></td>
      </tr>
      {expanded && (
        <tr className="border-b"><td colSpan={9} className="bg-muted/30 px-4 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <Button size="sm" variant="outline" onClick={onStatement}>View statement</Button>
            {canManage && f.status !== 'paid' && f.status !== 'waived' && (
              <>
                <Input type="number" min="0.01" step="0.01" placeholder={`Amount (max ${balance.toFixed(2)})`} className="h-9 w-36 text-sm" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} />
                <Select value={pay.method} onChange={v => setPay({ ...pay, method: v })} className="w-36"><option value="cash">Cash</option><option value="mobile_money">Mobile Money</option><option value="bank">Bank</option><option value="card">Card</option><option value="other">Other</option></Select>
                <Input placeholder="Reference" className="h-9 w-36 text-sm" value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} />
                {cashAccounts.length > 0 && (
                  <Select value={pay.cashAccountId || ''} onChange={v => setPay({ ...pay, cashAccountId: v })} className="w-44">
                    <option value="">Deposit into… (optional)</option>
                    {cashAccounts.map((a: Row) => <option key={a.id} value={a.id}>{a.name}{a.type ? ` (${a.type})` : ''}</option>)}
                  </Select>
                )}
                <Button size="sm" disabled={saving || !pay.amount} onClick={onPay}>{saving ? 'Saving…' : 'Record payment'}</Button>
                {waiving ? (
                  <>
                    <Input placeholder="Reason for waiving (optional)" className="h-9 w-56 text-sm" value={waiveReason} onChange={e => setWaiveReason(e.target.value)} />
                    <Button size="sm" variant="destructive" disabled={saving} onClick={onConfirmWaive}>{saving ? 'Saving…' : 'Confirm waive'}</Button>
                    <Button size="sm" variant="ghost" onClick={onCancelWaive}>Cancel</Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={onWaive}>Waive</Button>
                )}
              </>
            )}
            {f.waivedReason && <span className="text-xs text-muted-foreground">Waived: {f.waivedReason}</span>}
          </div>
        </td></tr>
      )}
    </>
  )
}

const downloadReceipt = async (paymentId: string) => {
  const res = await apiFetch(`/api/school/fees/payments/${paymentId}/receipt`)
  if (!res.ok) return
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `fee-receipt-${paymentId.slice(0, 8)}.pdf`
  a.click()
  URL.revokeObjectURL(url)
}

function StatementPanel({ statement, onClose }: { statement: Row; onClose: () => void }) {
  const s = statement.student
  return (
    <div className={cardClass}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Fee statement — {s.firstName} {s.lastName} ({s.admissionNo})</h3>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-xs font-semibold text-muted-foreground">Charges</div>
          <ul className="max-h-56 space-y-1 overflow-y-auto text-sm">
            {statement.fees.map((f: Row) => <li key={f.id} className="flex justify-between rounded bg-muted/50 px-2 py-1"><span>{f.description} <span className="text-xs text-muted-foreground">{f.termName || ''}</span></span><span>{fmtMoney(f.amount)} · paid {fmtMoney(f.paidAmount)} · <StatusBadge status={f.status} /></span></li>)}
            {!statement.fees.length && <li className="text-muted-foreground">No charges.</li>}
          </ul>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold text-muted-foreground">Payments received</div>
          <ul className="max-h-56 space-y-1 overflow-y-auto text-sm">
            {statement.payments.map((p: Row) => <li key={p.id} className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1"><span>{p.feeDescription} <span className="text-xs text-muted-foreground">{p.method || ''} {p.reference ? `· ${p.reference}` : ''}</span></span><span className="flex items-center gap-2">{fmtMoney(p.amount)} · {fmtDate(p.createdAt)}<button type="button" title="Download receipt" className="text-muted-foreground hover:text-foreground" onClick={() => downloadReceipt(p.id)}><Receipt className="h-3.5 w-3.5" /></button></span></li>)}
            {!statement.payments.length && <li className="text-muted-foreground">No payments yet.</li>}
          </ul>
          <div className="mt-3 flex gap-4 rounded-lg bg-muted/50 p-3 text-sm">
            <span>Billed: <b>{fmtMoney(statement.totals.billed)}</b></span>
            <span>Paid: <b className="text-emerald-600">{fmtMoney(statement.totals.paid)}</b></span>
            <span>Balance: <b className="text-amber-600">{fmtMoney(statement.totals.balance)}</b></span>
          </div>
        </div>
      </div>
    </div>
  )
}

function ReportCardPanel({ students, terms, studentId, setStudentId, termId, setTermId, reportCard, setReportCard }: any) {
  const [loading, setLoading] = useState(false)
  const [pdfLoading, setPdfLoading] = useState(false)
  const downloadPdf = async () => {
    if (!studentId) return
    setPdfLoading(true)
    try {
      const res = await apiFetch(`/api/school/students/${studentId}/report-card/pdf${termId ? `?termId=${termId}` : ''}`)
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || 'Could not generate PDF.') }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `report-card-${studentId}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch { /* surfaced via disabled state; errors are rare for PDF gen */ } finally { setPdfLoading(false) }
  }
  return (
    <div className={cardClass}>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><GraduationCap className="h-4 w-4" /> Report card</h3>
      <div className="mb-3 flex gap-2">
        <Select value={studentId} onChange={setStudentId} className="flex-1"><option value="">Select student…</option>{students.map((s: Row) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName} ({s.admissionNo})</option>)}</Select>
        <Select value={termId} onChange={setTermId} className="w-32"><option value="">All terms</option>{terms.map((t: Row) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Button size="sm" variant="outline" disabled={!studentId || loading} onClick={async () => {
          setLoading(true)
          try {
            const data = await request<any>(`/api/school/students/${studentId}/report-card${termId ? `?termId=${termId}` : ''}`)
            setReportCard(data)
          } finally { setLoading(false) }
        }}>{loading ? '…' : 'View'}</Button>
        <Button size="sm" variant="outline" disabled={!studentId || pdfLoading} onClick={downloadPdf}>{pdfLoading ? '…' : 'PDF'}</Button>
      </div>
      {reportCard && (
        <div className="rounded-lg border border-border p-3 text-sm">
          <div className="mb-2 font-semibold">{reportCard.student.firstName} {reportCard.student.lastName} — {reportCard.student.className || 'No class'} {reportCard.student.yearName ? `· ${reportCard.student.yearName}` : ''}</div>
          <table className="w-full">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1">Subject</th><th className="py-1">Avg %</th><th className="py-1">Grade</th><th className="py-1">Remark</th></tr></thead>
            <tbody>
              {reportCard.subjects.map((sub: Row) => <tr key={sub.subjectName} className="border-b last:border-0"><td className="py-1">{sub.subjectName}</td><td className="py-1">{sub.averageScore ?? '—'}</td><td className="py-1 font-semibold">{sub.grade || '—'}</td><td className="py-1 text-xs text-muted-foreground">{sub.remark || ''}</td></tr>)}
              {!reportCard.subjects.length && <tr><td colSpan={4} className="py-3 text-center text-muted-foreground">No graded assessments yet.</td></tr>}
            </tbody>
          </table>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div>Overall: <b>{reportCard.summary.overallAverage ?? '—'}% {reportCard.summary.overallGrade ? `(${reportCard.summary.overallGrade})` : ''}</b></div>
            <div>Position: <b>{reportCard.summary.position ? `${reportCard.summary.position.rank}/${reportCard.summary.position.outOf}` : '—'}</b></div>
            <div>Attendance: <b>{reportCard.summary.attendanceRate !== null ? `${reportCard.summary.attendanceRate}%` : '—'}</b></div>
            <div>Fee balance: <b className="text-amber-600">{fmtMoney(reportCard.summary.feeBalance)}</b></div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ================= School Calendar ================= */

const CALENDAR_TYPES = ['event', 'holiday', 'exam', 'meeting', 'sports', 'other'] as const

function SchoolCalendarPanel({ canManage }: { canManage: boolean }) {
  const [events, setEvents] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState({ title: '', type: 'event', eventDate: '', endDate: '', startTime: '', endTime: '', location: '', description: '', isPublished: true })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await request<any>('/api/school/calendar/events')
      setEvents(d.events || [])
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setError(''); setNotice('')
    try {
      await request('/api/school/calendar/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      setNotice('Event added to the school calendar.')
      setForm({ title: '', type: 'event', eventDate: '', endDate: '', startTime: '', endTime: '', location: '', description: '', isPublished: true })
      await load()
    } catch (err: any) { setError(err.message) } finally { setSaving(false) }
  }

  const togglePublish = async (ev: Row) => {
    try {
      await request(`/api/school/calendar/events/${ev.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isPublished: !ev.isPublished }) })
      await load()
    } catch (e: any) { setError(e.message) }
  }

  const remove = async (ev: Row) => {
    if (!(await appConfirm(`Delete "${ev.title}"?`))) return
    try {
      await request(`/api/school/calendar/events/${ev.id}`, { method: 'DELETE' })
      await load()
    } catch (e: any) { setError(e.message) }
  }

  const typeTone: Record<string, string> = { holiday: 'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300', exam: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300', meeting: 'bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300', sports: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' }

  return (
    <div className={cardClass}>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4" /> School calendar</h3>
          <p className="text-xs text-muted-foreground">Published events are visible to parents in the parent portal.</p>
        </div>
      </div>
      {error && <Alert msg={error} />}{notice && <Notice msg={notice} />}
      <div className="grid gap-4 lg:grid-cols-5">
        {canManage && (
          <form className="space-y-2 lg:col-span-2" onSubmit={submit}>
            <Input required placeholder="Event title *" className={inputClass} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Select value={form.type} onChange={v => setForm({ ...form, type: v })}>{CALENDAR_TYPES.map(t => <option key={t} value={t} className="capitalize">{t}</option>)}</Select>
              <Input required type="date" className={inputClass} value={form.eventDate} onChange={e => setForm({ ...form, eventDate: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" className={inputClass} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} />
              <Input className={inputClass} placeholder="Location" value={form.location} onChange={e => setForm({ ...form, location: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input type="time" className={inputClass} value={form.startTime} onChange={e => setForm({ ...form, startTime: e.target.value })} />
              <Input type="time" className={inputClass} value={form.endTime} onChange={e => setForm({ ...form, endTime: e.target.value })} />
            </div>
            <Textarea rows={2} placeholder="Description (optional)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.isPublished} onChange={e => setForm({ ...form, isPublished: e.target.checked })} /> Publish to parent portal</label>
            <Button size="sm" type="submit" disabled={saving}><Plus className="mr-1 h-4 w-4" />{saving ? 'Saving…' : 'Add event'}</Button>
          </form>
        )}
        <div className="lg:col-span-3">
          {loading ? <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p> : (
            <ul className="max-h-96 space-y-1 overflow-y-auto text-sm">
              {events.map(ev => (
                <li key={ev.id} className="flex items-start justify-between gap-2 rounded-md bg-muted/50 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">{ev.title} <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize ${typeTone[ev.type] || 'bg-muted text-muted-foreground'}`}>{ev.type}</span></p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDate(ev.eventDate)}{ev.endDate && ev.endDate !== ev.eventDate ? ` → ${fmtDate(ev.endDate)}` : ''}
                      {ev.startTime ? ` · ${String(ev.startTime).slice(0, 5)}` : ''}{ev.endTime ? `–${String(ev.endTime).slice(0, 5)}` : ''}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" onClick={() => togglePublish(ev)} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${ev.isPublished ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
                        {ev.isPublished ? 'published' : 'draft'}
                      </button>
                      <button type="button" onClick={() => remove(ev)} className="text-muted-foreground hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                </li>
              ))}
              {!events.length && <li className="py-6 text-center text-muted-foreground">No calendar events yet.</li>}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
