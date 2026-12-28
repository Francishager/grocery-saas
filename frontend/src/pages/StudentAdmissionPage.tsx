import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, GraduationCap, Loader2, Plus, Trash2, Upload, Users } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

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

const STEPS = ['Admission', 'Background', 'Parent / Guardian']

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return <label className="block"><span className={labelClass}>{label}{required ? ' *' : ''}</span>{children}</label>
}

function Select({ value, onChange, children, disabled }: { value: string; onChange: (v: string) => void; children: React.ReactNode; disabled?: boolean }) {
  return <select value={value} disabled={disabled} onChange={e => onChange(e.target.value)} className={`${inputClass} w-full`}>{children}</select>
}

type ScoreRow = { subject: string; score: string; maxScore: string }
type GuardianForm = {
  enabled: boolean; firstName: string; middleName: string; lastName: string
  nationalId: string; relationship: string; phone: string; email: string
  photoUrl: string; photoName: string; studentIds: string[]; portalAccess: boolean
}
const emptyGuardian = (relationship: string, isPrimary: boolean): GuardianForm => ({
  enabled: isPrimary, firstName: '', middleName: '', lastName: '', nationalId: '',
  relationship, phone: '', email: '', photoUrl: '', photoName: '', studentIds: [], portalAccess: true,
})

function PhotoPicker({ label, value, name, uploading, onPick }: { label: string; value: string; name: string; uploading: boolean; onPick: (file: File) => void }) {
  return (
    <Field label={label}>
      <div className="flex items-center gap-3">
        {value ? <img src={value} alt="Preview" className="h-14 w-14 rounded-full border border-border object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground"><Upload className="h-5 w-5" /></div>}
        <div className="min-w-0 flex-1">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 text-sm hover:bg-muted/50">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{name || 'Choose photo'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploading}
              onChange={e => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = '' }} />
          </label>
          <p className="mt-1 text-xs text-muted-foreground">JPEG, PNG or WebP, max 5 MB</p>
        </div>
      </div>
    </Field>
  )
}

function GuardianCard({ title, guardian, students, onChange, onRemove, required, onPickPhoto, uploading }: {
  title: string; guardian: GuardianForm; students: Row[]
  onChange: (patch: Partial<GuardianForm>) => void; onRemove?: () => void; required?: boolean
  onPickPhoto: (file: File) => void; uploading: boolean
}) {
  const linkedCount = guardian.studentIds.length
  const toggleStudent = (studentId: string) => {
    onChange({ studentIds: guardian.studentIds.includes(studentId) ? guardian.studentIds.filter(id => id !== studentId) : [...guardian.studentIds, studentId] })
  }
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between">
        <legend className="px-1 text-sm font-semibold">{title}{required ? ' (required)' : ''}</legend>
        {onRemove && <Button type="button" variant="ghost" size="sm" onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>}
      </div>
      {!required && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={guardian.enabled} onChange={e => onChange({ enabled: e.target.checked })} />Include this guardian</label>}
      {guardian.enabled && <>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="First name" required={required}><Input required={required} className={inputClass} value={guardian.firstName} onChange={e => onChange({ firstName: e.target.value })} /></Field>
          <Field label="Middle name"><Input className={inputClass} value={guardian.middleName} onChange={e => onChange({ middleName: e.target.value })} /></Field>
          <Field label="Last name" required={required}><Input required={required} className={inputClass} value={guardian.lastName} onChange={e => onChange({ lastName: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="NIN / National ID"><Input className={inputClass} value={guardian.nationalId} onChange={e => onChange({ nationalId: e.target.value })} /></Field>
          <Field label="Phone (MoMo)" required={required}><Input required={required} className={inputClass} value={guardian.phone} onChange={e => onChange({ phone: e.target.value })} /></Field>
          <Field label="Email (parent portal login)" required={required}><Input required={required} type="email" className={inputClass} value={guardian.email} onChange={e => onChange({ email: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Relationship">
            <Select value={guardian.relationship} onChange={v => onChange({ relationship: v })}>
              <option value="parent">Parent</option><option value="guardian">Guardian</option><option value="sponsor">Sponsor</option>
            </Select>
          </Field>
          <PhotoPicker label="Photo" value={guardian.photoUrl} name={guardian.photoName} uploading={uploading} onPick={onPickPhoto} />
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
          <input type="checkbox" className="mt-0.5" checked={guardian.portalAccess} onChange={e => onChange({ portalAccess: e.target.checked })} />
          <span>
            <span className="font-medium">Create parent portal account</span>
            <span className="block text-xs text-muted-foreground">The parent consents to portal access — login credentials are emailed to {guardian.email.trim() || 'their email'} on registration. They can view attendance, transport, pick-ups, sick bay visits and fees, and receive notifications. If this email already has a portal account, this child is linked to it automatically.</span>
          </span>
        </label>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className={labelClass}>Other children in this school ({linkedCount} selected)</span>
          </div>
          <div className="max-h-36 overflow-y-auto rounded-md border border-border">
            {students.length === 0 && <p className="p-3 text-xs text-muted-foreground">No other students enrolled yet.</p>}
            {students.map(s => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-0 hover:bg-muted/40">
                <input type="checkbox" checked={guardian.studentIds.includes(s.id)} onChange={() => toggleStudent(s.id)} />
                <span className="flex-1">{[s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ')} <span className="text-xs text-muted-foreground">· {s.className || 'No class'}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Tick every child this parent/guardian already has enrolled — they will be linked to the same guardian record.</p>
        </div>
      </>}
    </fieldset>
  )
}

export default function StudentAdmissionPage() {
  const navigate = useNavigate()
  const { hasPermission } = useJWTAuth()
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState('')
  const [error, setError] = useState('')
  const [academics, setAcademics] = useState<{ classes: Row[]; subjects: Row[] }>({ classes: [], subjects: [] })
  const [students, setStudents] = useState<Row[]>([])

  const [student, setStudent] = useState({
    admissionNo: '', classId: '', firstName: '', middleName: '', lastName: '',
    nationalId: '', gender: '', dateOfBirth: '', enrollmentDate: today(), photoUrl: '', photoName: '',
  })
  const [background, setBackground] = useState({ previousSchool: '', address: '', backgroundInfo: '', notes: '' })
  const [scores, setScores] = useState<ScoreRow[]>([])
  const [primary, setPrimary] = useState<GuardianForm>(() => emptyGuardian('parent', true))
  const [secondary, setSecondary] = useState<GuardianForm>(() => emptyGuardian('parent', false))
  const [showSecondary, setShowSecondary] = useState(false)

  const canCreate = hasPermission('canCreateSchoolStudents')

  const loadLookups = useCallback(async () => {
    const [acad, studs] = await Promise.all([
      request<any>('/api/school/academics').catch(() => ({ classes: [], subjects: [] })),
      request<any>('/api/school/students').catch(() => ({ students: [] })),
    ])
    setAcademics({ classes: acad.classes || [], subjects: acad.subjects || [] })
    setStudents(studs.students || [])
  }, [])
  useEffect(() => { void loadLookups() }, [loadLookups])

  const uploadPhoto = async (file: File, key: 'student' | 'primary' | 'secondary') => {
    setUploadingPhoto(key); setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await apiFetch('/api/school/uploads/image', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Upload failed.')
      if (key === 'student') setStudent(s => ({ ...s, photoUrl: data.url, photoName: file.name }))
      else if (key === 'primary') setPrimary(g => ({ ...g, photoUrl: data.url, photoName: file.name }))
      else setSecondary(g => ({ ...g, photoUrl: data.url, photoName: file.name }))
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not upload the photo.') }
    finally { setUploadingPhoto('') }
  }

  const stepValid = () => {
    if (step === 0) return !!(student.admissionNo.trim() && student.firstName.trim() && student.lastName.trim())
    if (step === 2) {
      const g = primary
      return !!(g.firstName.trim() && g.lastName.trim() && g.phone.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g.email))
    }
    return true
  }

  const submit = async () => {
    setSaving(true); setError('')
    try {
      const guardians = [primary, ...(showSecondary && secondary.enabled ? [secondary] : [])]
        .filter(g => g.enabled && (g.firstName.trim() || g.lastName.trim() || g.phone.trim() || g.email.trim()))
        .map((g, i) => ({
          firstName: g.firstName, middleName: g.middleName, lastName: g.lastName,
          nationalId: g.nationalId, relationship: g.relationship, phone: g.phone, email: g.email,
          photoUrl: g.photoUrl || undefined, studentIds: g.studentIds, isPrimary: i === 0,
          portalAccess: g.portalAccess !== false,
        }))
      await request('/api/school/students', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          admissionNo: student.admissionNo, classId: student.classId || undefined,
          firstName: student.firstName, middleName: student.middleName, lastName: student.lastName,
          nationalId: student.nationalId, gender: student.gender, dateOfBirth: student.dateOfBirth, enrollmentDate: student.enrollmentDate,
          photoUrl: student.photoUrl || undefined,
          previousSchool: background.previousSchool, address: background.address,
          entranceScores: scores.filter(s => s.subject.trim() && s.score.trim()),
          backgroundInfo: background.backgroundInfo, notes: background.notes,
          guardians,
        }),
      })
      navigate('/tenant/school/students')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not register the student.') }
    finally { setSaving(false) }
  }

  if (!canCreate) {
    return <div className="p-6"><div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">You do not have permission to register students.</div></div>
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-xs font-semibold uppercase text-emerald-700">Student admission</p>
          <h1 className="mt-1 text-2xl font-semibold text-foreground">Register a new student</h1>
          <p className="mt-1 text-sm text-muted-foreground">Three steps: admission details, school background, and parent/guardian records.</p>
        </div>
        <Button variant="outline" onClick={() => navigate('/tenant/school/students')}><ArrowLeft className="mr-2 h-4 w-4" />Back to students</Button>
      </header>

      {/* step indicator */}
      <ol className="flex flex-wrap items-center gap-2">
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-2">
            <button type="button" onClick={() => i < step && setStep(i)} className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${i === step ? 'bg-emerald-600 text-white' : i < step ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground'}`}>
              {i < step ? <Check className="h-4 w-4" /> : i + 1}
            </button>
            <span className={`text-sm ${i === step ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{label}</span>
            {i < STEPS.length - 1 && <span className="mx-1 text-muted-foreground">→</span>}
          </li>
        ))}
      </ol>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* ---------------- step 1: admission ---------------- */}
      {step === 0 && <section className={cardClass + ' space-y-4'}>
        <h2 className="flex items-center gap-2 font-semibold"><GraduationCap className="h-4 w-4" />Admission details</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Admission number" required><Input required className={inputClass} value={student.admissionNo} onChange={e => setStudent({ ...student, admissionNo: e.target.value })} placeholder="e.g. ADM-2026-001" /></Field>
          <Field label="Class"><Select value={student.classId} onChange={v => setStudent({ ...student, classId: v })}><option value="">— Select class —</option>{academics.classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.section ? ` ${c.section}` : ''}{c.stream ? ` (${c.stream})` : ''}</option>)}</Select></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="First name" required><Input required className={inputClass} value={student.firstName} onChange={e => setStudent({ ...student, firstName: e.target.value })} /></Field>
          <Field label="Middle name"><Input className={inputClass} value={student.middleName} onChange={e => setStudent({ ...student, middleName: e.target.value })} /></Field>
          <Field label="Last name" required><Input required className={inputClass} value={student.lastName} onChange={e => setStudent({ ...student, lastName: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="NIN / National ID"><Input className={inputClass} value={student.nationalId} onChange={e => setStudent({ ...student, nationalId: e.target.value })} /></Field>
          <Field label="Gender"><Select value={student.gender} onChange={v => setStudent({ ...student, gender: v })}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></Select></Field>
          <Field label="Date of birth"><Input type="date" className={inputClass} value={student.dateOfBirth} onChange={e => setStudent({ ...student, dateOfBirth: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Enrollment date"><Input type="date" className={inputClass} value={student.enrollmentDate} onChange={e => setStudent({ ...student, enrollmentDate: e.target.value })} /></Field>
          <PhotoPicker label="Student photo" value={student.photoUrl} name={student.photoName} uploading={uploadingPhoto === 'student'} onPick={f => void uploadPhoto(f, 'student')} />
        </div>
      </section>}

      {/* ---------------- step 2: background ---------------- */}
      {step === 1 && <section className={cardClass + ' space-y-4'}>
        <h2 className="font-semibold">Student background</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Previous school"><Input className={inputClass} value={background.previousSchool} onChange={e => setBackground({ ...background, previousSchool: e.target.value })} placeholder="School they came from" /></Field>
          <Field label="Home address"><Input className={inputClass} value={background.address} onChange={e => setBackground({ ...background, address: e.target.value })} /></Field>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className={labelClass}>Entrance scores by subject</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setScores([...scores, { subject: '', score: '', maxScore: '' }])}><Plus className="mr-1 h-3 w-3" />Add subject</Button>
          </div>
          <div className="space-y-2">
            {scores.map((row, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_110px_110px_auto] sm:items-end">
                <Field label={i === 0 ? 'Subject' : ''}>
                  {academics.subjects.length
                    ? <Select value={row.subject} onChange={v => setScores(scores.map((s, j) => j === i ? { ...s, subject: v } : s))}><option value="">Select subject</option>{academics.subjects.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}</Select>
                    : <Input className={inputClass} placeholder="Subject" value={row.subject} onChange={e => setScores(scores.map((s, j) => j === i ? { ...s, subject: e.target.value } : s))} />}
                </Field>
                <Field label={i === 0 ? 'Score' : ''}><Input type="number" className={inputClass} placeholder="e.g. 78" value={row.score} onChange={e => setScores(scores.map((s, j) => j === i ? { ...s, score: e.target.value } : s))} /></Field>
                <Field label={i === 0 ? 'Out of' : ''}><Input type="number" className={inputClass} placeholder="100" value={row.maxScore} onChange={e => setScores(scores.map((s, j) => j === i ? { ...s, maxScore: e.target.value } : s))} /></Field>
                <Button type="button" variant="ghost" size="sm" onClick={() => setScores(scores.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            {!scores.length && <p className="text-xs text-muted-foreground">No entrance scores recorded — optional.</p>}
          </div>
        </div>
        <Field label="Other important information"><Textarea rows={3} className="text-sm" placeholder="Medical notes, scholarships, siblings at the school, remarks from previous school…" value={background.backgroundInfo} onChange={e => setBackground({ ...background, backgroundInfo: e.target.value })} /></Field>
        <Field label="Internal notes"><Textarea rows={2} className="text-sm" value={background.notes} onChange={e => setBackground({ ...background, notes: e.target.value })} /></Field>
      </section>}

      {/* ---------------- step 3: parent / guardian ---------------- */}
      {step === 2 && <div className="space-y-4">
        <section className={cardClass + ' space-y-4'}>
          <h2 className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4" />Primary parent / guardian</h2>
          <GuardianCard title="Primary guardian" guardian={primary} students={students} required uploading={uploadingPhoto === 'primary'} onPickPhoto={f => void uploadPhoto(f, 'primary')} onChange={patch => setPrimary({ ...primary, ...patch })} />
        </section>
        {!showSecondary ? (
          <button type="button" onClick={() => setShowSecondary(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground hover:bg-muted/40">
            <Plus className="h-4 w-4" />Add a secondary parent / guardian (optional)
          </button>
        ) : (
          <section className={cardClass + ' space-y-4'}>
            <h2 className="font-semibold">Secondary parent / guardian</h2>
            <GuardianCard title="Secondary guardian" guardian={secondary} students={students} uploading={uploadingPhoto === 'secondary'} onPickPhoto={f => void uploadPhoto(f, 'secondary')} onRemove={() => { setShowSecondary(false); setSecondary(emptyGuardian('parent', false)) }} onChange={patch => setSecondary({ ...secondary, ...patch })} />
          </section>
        )}
        <p className="text-xs text-muted-foreground">The primary guardian's email is required — it is the login for the parental portal where they can view fees, attendance and report cards.</p>
      </div>}

      {/* nav buttons */}
      <div className="flex items-center justify-between">
        <Button type="button" variant="outline" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        {step < STEPS.length - 1
          ? <Button type="button" disabled={!stepValid()} onClick={() => setStep(step + 1)}>Next<ArrowRight className="ml-2 h-4 w-4" /></Button>
          : <Button type="button" disabled={saving || !stepValid()} onClick={() => void submit()}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{saving ? 'Registering…' : 'Complete admission'}</Button>}
      </div>
    </div>
  )
}
