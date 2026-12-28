import { useCallback, useEffect, useState } from 'react'
import { Activity, CalendarDays, ClipboardList, Download, FilePlus2, FlaskConical, Loader2, MoreHorizontal, Plus, Syringe, Users } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

type Row = Record<string, any>
const tabs = ['Patients', 'Appointments', 'Encounters', 'Prescriptions', 'Laboratory', 'Lab catalog', 'Immunizations'] as const
type Tab = typeof tabs[number] | 'Overview'
type ClinicSection = 'patients' | 'appointments' | 'encounters' | 'prescriptions' | 'labs' | 'labCatalog' | 'immunizations'
const sectionTabs: Record<ClinicSection, Tab> = {
  patients: 'Patients',
  appointments: 'Appointments',
  encounters: 'Encounters',
  prescriptions: 'Prescriptions',
  labs: 'Laboratory',
  labCatalog: 'Lab catalog',
  immunizations: 'Immunizations',
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Request failed.')
  return data as T
}

const inputClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground'
const emptyPrescriptionLine = () => ({ productId: '', quantity: '1', dosage: '', frequency: '', durationDays: '', instructions: '' })

export default function ClinicManagementPage({ section }: { section: ClinicSection }) {
  const { hasPermission: granted } = useJWTAuth()
  const { canAccessFeature } = useFeatureAccess()
  const hasPermission = useCallback((key: string | string[]) => {
    const keys = Array.isArray(key) ? key : [key]
    return keys.some(granted)
  }, [granted])
  const tab = sectionTabs[section]
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [summary, setSummary] = useState({ patients: 0, appointmentsToday: 0, encountersToday: 0, openPrescriptions: 0, followUpsDue: 0, pendingLabOrders: 0 })
  const [patients, setPatients] = useState<Row[]>([])
  const [appointments, setAppointments] = useState<Row[]>([])
  const [encounters, setEncounters] = useState<Row[]>([])
  const [billingServices, setBillingServices] = useState<Row[]>([])
  const [linkedInvoices, setLinkedInvoices] = useState<Record<string, Row>>({})
  const [billingEncounterId, setBillingEncounterId] = useState('')
  const [billingDraft, setBillingDraft] = useState({ productId: '', price: '' })
  const [billingRules, setBillingRules] = useState<Row>({})
  const [prescriptions, setPrescriptions] = useState<Row[]>([])
  const [labOrders, setLabOrders] = useState<Row[]>([])
  const [immunizations, setImmunizations] = useState<Row[]>([])
  const [clinicalHistory, setClinicalHistory] = useState<Row | null>(null)
  const [clinicalHistoryLoading, setClinicalHistoryLoading] = useState(false)
  const [editingEncounterId, setEditingEncounterId] = useState('')
  const [selectedPatientId, setSelectedPatientId] = useState('')
  const [patientMedicationHistory, setPatientMedicationHistory] = useState<Row[]>([])
  const [medicationHistoryLoading, setMedicationHistoryLoading] = useState(false)
  const [medicines, setMedicines] = useState<Row[]>([])
  const emptyPatientForm = { name: '', phone: '', email: '', address: '', medicalRecordNo: '', dateOfBirth: '', gender: '', bloodGroup: '', allergies: '', emergencyContact: '', emergencyPhone: '', nationalId: '', insuranceProvider: '', insuranceNumber: '', chronicConditions: '', branchId: '' }
  const [patientForm, setPatientForm] = useState(emptyPatientForm)
  const [branches, setBranches] = useState<Row[]>([])
  const [editingPatientId, setEditingPatientId] = useState('')
  const [appointmentForm, setAppointmentForm] = useState({ customerId: '', startsAt: '', providerName: '', reason: '', notes: '' })
  const emptyVitals = { bpSystolic: '', bpDiastolic: '', temperature: '', pulse: '', respiratoryRate: '', spo2: '', weightKg: '', heightCm: '', followUpDate: '' }
  const [encounterForm, setEncounterForm] = useState({ customerId: '', appointmentId: '', clinicianName: '', chiefComplaint: '', assessment: '', diagnosis: '', treatmentPlan: '', notes: '', ...emptyVitals })
  const [prescriptionForm, setPrescriptionForm] = useState({ customerId: '', encounterId: '', prescriberName: '', items: [emptyPrescriptionLine()], notes: '' })
  const [safetyAlerts, setSafetyAlerts] = useState<Row[] | null>(null)
  const [safetyChecking, setSafetyChecking] = useState(false)
  const [labForm, setLabForm] = useState({ customerId: '', encounterId: '', catalogId: '', testName: '', category: '', notes: '' })
  const [labResultDraft, setLabResultDraft] = useState<Record<string, string>>({})
  const [labCatalog, setLabCatalog] = useState<Row[]>([])
  const [labResultForms, setLabResultForms] = useState<Record<string, Row[]>>({})
  const [labOrderResults, setLabOrderResults] = useState<Record<string, Row[]>>({})
  const emptyCatalogForm = { code: '', name: '', category: '', specimenType: '', method: '', unit: '', referenceLow: '', referenceHigh: '', criticalLow: '', criticalHigh: '', price: '' }
  const [labCatalogForm, setLabCatalogForm] = useState(emptyCatalogForm)
  const [immunizationForm, setImmunizationForm] = useState({ customerId: '', vaccine: '', dose: '', givenAt: '', nextDueDate: '', batchNumber: '', administeredBy: '', notes: '' })

  const load = useCallback(async () => {
    setLoading(true); setError('')
    const jobs: Array<Promise<void>> = []
    let loadedEncounters: Row[] = []
    const canLoadPatients = hasPermission('canViewClinicPatients') || hasPermission('canEditClinicPatients')
    if (section === 'patients' && canLoadPatients) jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
    if (section === 'patients' && hasPermission('canCreateClinicPatients')) jobs.push(request<any>('/api/branches/options').then(data => setBranches(data.branches || [])).catch(() => {}))
    if (section === 'appointments') {
      if (hasPermission('canViewClinicAppointments')) jobs.push(request<any>('/api/clinic/appointments').then(data => setAppointments(data.appointments || [])))
      if (canLoadPatients && hasPermission('canCreateClinicAppointments')) jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
    }
    if (section === 'encounters') {
      if (hasPermission('canViewClinicEncounters')) jobs.push(request<any>('/api/clinic/encounters').then(data => { loadedEncounters = data.encounters || []; setEncounters(loadedEncounters) }))
      if (canLoadPatients && hasPermission('canCreateClinicEncounters')) jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
    }
    if (section === 'prescriptions') {
      if (hasPermission('canViewClinicPrescriptions')) jobs.push(request<any>('/api/clinic/prescriptions').then(data => setPrescriptions(data.prescriptions || [])))
      if (canLoadPatients && hasPermission('canCreateClinicPrescriptions')) jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
      if (hasPermission('canCreateClinicPrescriptions')) jobs.push(request<any>('/api/clinic/catalogue').then(data => setMedicines(data.medicines || [])).catch(() => {}))
    }
    if (section === 'labs' || section === 'labCatalog') {
      if (section === 'labs' && hasPermission('canViewClinicEncounters')) jobs.push(request<any>('/api/clinic/lab-orders').then(data => setLabOrders(data.labOrders || [])))
      if (canLoadPatients && hasPermission(['canCreateClinicEncounters', 'canEditClinicEncounters']) && section === 'labs') jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
      if (canLoadPatients && hasPermission('canCreateClinicEncounters') && section === 'labs') jobs.push(request<any>('/api/clinic/encounters').then(data => setEncounters(data.encounters || [])).catch(() => {}))
      jobs.push(request<any>('/api/hospital/lab-catalog').then(data => setLabCatalog(data.tests || [])).catch(() => {}))
    }
    if (section === 'immunizations') {
      if (hasPermission(['canViewClinicPatients', 'canViewClinicEncounters'])) jobs.push(request<any>('/api/clinic/immunizations').then(data => setImmunizations(data.immunizations || [])))
      if (canLoadPatients && hasPermission('canCreateClinicPatients')) jobs.push(request<any>('/api/clinic/patients').then(data => setPatients(data.patients || [])))
    }
    const results = await Promise.allSettled(jobs)
    const failed = results.some(result => result.status === 'rejected')
    if (failed) setError('Some clinic records could not be refreshed. Check this user’s clinic permissions and retry.')
    if (section === 'encounters' && canAccessFeature('receivables') && hasPermission('canCreateReceivable')) {
      const [servicesResult, invoicesResult] = await Promise.allSettled([
        request<any>('/api/clinic/billing-services'),
        loadedEncounters.length
          ? request<any>(`/api/receivables/source-invoices?sourceType=clinic_encounter&sourceIds=${loadedEncounters.map(row => row.id).join(',')}`)
          : Promise.resolve({ invoices: [] }),
      ])
      if (servicesResult.status === 'fulfilled') setBillingServices(servicesResult.value.services || [])
      if (invoicesResult.status === 'fulfilled') {
        setLinkedInvoices(Object.fromEntries((invoicesResult.value.invoices || []).map((invoice: Row) => [invoice.sourceId, invoice])))
      } else setError('Clinic records loaded, but invoice status could not be refreshed.')
    }
    if (section === 'encounters') {
      request<any>('/api/hospital/billing/rules').then(data => setBillingRules(data.rules || {})).catch(() => {})
    } else {
      setBillingServices([])
      setLinkedInvoices({})
    }
    setLoading(false)
  }, [canAccessFeature, hasPermission, section])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!branches.length) return
    setPatientForm(form => {
      if (form.branchId) return form
      const preferred = localStorage.getItem('selectedBranchId')
      const branchId = branches.some(b => b.id === preferred) ? preferred : branches[0].id
      return { ...form, branchId }
    })
  }, [branches])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  const save = async (path: string, body: unknown, success: string) => {
    setSaving(true); setError(''); setNotice('')
    try { await request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); setNotice(success); await load(); return true }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save this record.'); return false }
    finally { setSaving(false) }
  }
  const createClinicInvoice = async (encounter: Row) => {
    const price = Number(billingDraft.price)
    if (!billingDraft.productId || !Number.isFinite(price) || price <= 0) {
      setError('Select a clinic service and enter a charge greater than zero.')
      return
    }
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await request<any>('/api/receivables/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: encounter.customerId,
          branchId: localStorage.getItem('selectedBranchId') || undefined,
          items: [{ productId: billingDraft.productId, quantity: 1, price }],
          paymentMethod: 'credit',
          amountPaid: 0,
          notes: `Clinic service charge for encounter ${encounter.id}`,
          sourceType: 'clinic_encounter',
          sourceId: encounter.id,
        }),
      })
      setLinkedInvoices(current => ({ ...current, [encounter.id]: result }))
      setBillingEncounterId('')
      setBillingDraft({ productId: '', price: '' })
      setNotice(`Invoice ${result.receiptNo} created and added to ${encounter.patientName}’s receivables.`)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create the clinic invoice.') }
    finally { setSaving(false) }
  }
  const savePrescription = async (event: React.FormEvent) => {
    event.preventDefault()
    const saved = await save('/api/clinic/prescriptions', {
      ...prescriptionForm,
      items: prescriptionForm.items.map(item => ({ ...item, quantity: Number(item.quantity), durationDays: item.durationDays ? Number(item.durationDays) : null })),
    }, 'Prescription created.')
    if (saved) setPrescriptionForm({ customerId: '', encounterId: '', prescriberName: '', items: [emptyPrescriptionLine()], notes: '' })
  }
  const savePatient = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('')
    try {
      const path = editingPatientId ? `/api/clinic/patients/${editingPatientId}` : '/api/clinic/patients'
      await request(path, { method: editingPatientId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patientForm) })
      setNotice(editingPatientId ? 'Patient profile updated.' : 'Patient profile created.')
      setEditingPatientId('')
      setPatientForm(emptyPatientForm)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save patient profile.') }
    finally { setSaving(false) }
  }
  const openPatientMedicationHistory = async (customerId: string) => {
    setSelectedPatientId(customerId); setMedicationHistoryLoading(true); setError('')
    try {
      const result = await request<any>(`/api/clinic/patients/${customerId}/medication-history`)
      setPatientMedicationHistory(result.prescriptions || [])
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load patient medication history.') }
    finally { setMedicationHistoryLoading(false) }
  }
  const openClinicalHistory = async (customerId: string) => {
    setClinicalHistoryLoading(true); setError('')
    try {
      const result = await request<any>(`/api/clinic/patients/${customerId}/clinical-history`)
      setClinicalHistory(result)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the patient clinical record.'); setClinicalHistory(null) }
    finally { setClinicalHistoryLoading(false) }
  }
  const saveEncounter = async (event: React.FormEvent) => {
    event.preventDefault()
    const payload = {
      ...encounterForm,
      appointmentId: encounterForm.appointmentId || null,
      bpSystolic: encounterForm.bpSystolic === '' ? null : Number(encounterForm.bpSystolic),
      bpDiastolic: encounterForm.bpDiastolic === '' ? null : Number(encounterForm.bpDiastolic),
      temperature: encounterForm.temperature === '' ? null : Number(encounterForm.temperature),
      pulse: encounterForm.pulse === '' ? null : Number(encounterForm.pulse),
      respiratoryRate: encounterForm.respiratoryRate === '' ? null : Number(encounterForm.respiratoryRate),
      spo2: encounterForm.spo2 === '' ? null : Number(encounterForm.spo2),
      weightKg: encounterForm.weightKg === '' ? null : Number(encounterForm.weightKg),
      heightCm: encounterForm.heightCm === '' ? null : Number(encounterForm.heightCm),
      followUpDate: encounterForm.followUpDate || null,
    }
    if (editingEncounterId) {
      setSaving(true); setError(''); setNotice('')
      try {
        await request(`/api/clinic/encounters/${editingEncounterId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        setNotice('Clinical encounter updated.')
        setEditingEncounterId('')
        setEncounterForm({ customerId: '', appointmentId: '', clinicianName: '', chiefComplaint: '', assessment: '', diagnosis: '', treatmentPlan: '', notes: '', ...emptyVitals })
        await load()
      } catch (e) { setError(e instanceof Error ? e.message : 'Could not update the encounter.') }
      finally { setSaving(false) }
      return
    }
    const saved = await save('/api/clinic/encounters', payload, 'Clinical encounter saved.')
    if (saved) setEncounterForm({ customerId: '', appointmentId: '', clinicianName: '', chiefComplaint: '', assessment: '', diagnosis: '', treatmentPlan: '', notes: '', ...emptyVitals })
  }
  const startEditEncounter = (e: Row) => {
    setEditingEncounterId(e.id)
    setEncounterForm({
      customerId: e.customerId || '', appointmentId: e.appointmentId || '', clinicianName: e.clinicianName || '', chiefComplaint: e.chiefComplaint || '',
      assessment: e.assessment || '', diagnosis: e.diagnosis || '', treatmentPlan: e.treatmentPlan || '', notes: e.notes || '',
      bpSystolic: e.bpSystolic ?? '', bpDiastolic: e.bpDiastolic ?? '', temperature: e.temperature ?? '', pulse: e.pulse ?? '',
      respiratoryRate: e.respiratoryRate ?? '', spo2: e.spo2 ?? '', weightKg: e.weightKg ?? '', heightCm: e.heightCm ?? '',
      followUpDate: e.followUpDate ? String(e.followUpDate).slice(0, 10) : '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const saveLabOrder = async (event: React.FormEvent) => {
    event.preventDefault()
    const saved = await save('/api/clinic/lab-orders', { ...labForm, catalogId: labForm.catalogId || null, encounterId: labForm.encounterId || null }, 'Laboratory order created.')
    if (saved) setLabForm({ customerId: '', encounterId: '', catalogId: '', testName: '', category: '', notes: '' })
  }
  const saveLabCatalogTest = async (event: React.FormEvent) => {
    event.preventDefault()
    const body = { ...labCatalogForm }
    for (const key of ['referenceLow', 'referenceHigh', 'criticalLow', 'criticalHigh', 'price']) body[key] = body[key] === '' ? null : Number(body[key])
    const saved = await save('/api/hospital/lab-catalog', body, 'Laboratory test added to the catalog.')
    if (saved) { setLabCatalogForm(emptyCatalogForm); request<any>('/api/hospital/lab-catalog').then(data => setLabCatalog(data.tests || [])).catch(() => {}) }
  }
  const submitLabResults = async (order: Row) => {
    const rows = (labResultForms[order.id] || []).filter(r => r.component.trim() && (r.valueNumeric !== '' || r.valueText.trim()))
    if (!rows.length) { setError('Enter at least one result component with a value.'); return }
    setSaving(true); setError(''); setNotice('')
    try {
      const result = await request<any>(`/api/hospital/lab-orders/${order.id}/results`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ results: rows.map(r => ({ component: r.component, valueNumeric: r.valueNumeric === '' ? null : Number(r.valueNumeric), valueText: r.valueText, unit: r.unit, notes: r.notes })) }) })
      setNotice(result.criticalCount ? `Results recorded — ${result.criticalCount} critical value(s) flagged and clinicians notified.` : 'Laboratory results recorded.')
      setLabResultForms({ ...labResultForms, [order.id]: [] })
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not record laboratory results.') }
    finally { setSaving(false) }
  }
  const loadLabResults = async (orderId: string) => {
    if (labOrderResults[orderId]) { setLabOrderResults({ ...labOrderResults, [orderId]: null }); return }
    try {
      const data = await request<any>(`/api/hospital/lab-orders/${orderId}/results`)
      setLabOrderResults({ ...labOrderResults, [orderId]: data.results || [] })
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load laboratory results.') }
  }
  const updateLabOrder = async (order: Row, body: Row) => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(`/api/clinic/lab-orders/${order.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      setNotice('Laboratory order updated.')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update the laboratory order.') }
    finally { setSaving(false) }
  }
  const saveImmunization = async (event: React.FormEvent) => {
    event.preventDefault()
    const saved = await save('/api/clinic/immunizations', immunizationForm, 'Immunization recorded.')
    if (saved) setImmunizationForm({ customerId: '', vaccine: '', dose: '', givenAt: '', nextDueDate: '', batchNumber: '', administeredBy: '', notes: '' })
  }
  const removeImmunization = async (id: string) => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(`/api/clinic/immunizations/${id}`, { method: 'DELETE' })
      setNotice('Immunization record removed.')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not remove the immunization record.') }
    finally { setSaving(false) }
  }
  const chargeConsultation = async (encounter: Row) => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request('/api/hospital/billing/charges', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: encounter.customerId, encounterId: encounter.id, chargeType: 'consultation', description: 'Consultation fee', quantity: 1, unitPrice: Number(billingRules.consultationFee) }) })
      setNotice('Consultation fee added to the patient bill.')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not charge the consultation fee.') }
    finally { setSaving(false) }
  }
  const downloadVisitSummary = async (encounterId: string) => {
    try {
      const res = await apiFetch(`/api/clinic/encounters/${encounterId}/summary.pdf`)
      if (!res.ok) throw new Error('Could not generate the visit summary.')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `visit-summary-${encounterId.slice(0, 8)}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not download the visit summary.') }
  }
  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div><p className="text-xs font-semibold uppercase text-emerald-700">Care operations</p><h1 className="mt-1 text-2xl font-semibold text-foreground">Clinic Management</h1><p className="mt-1 text-sm text-muted-foreground">Patient records, appointments, clinical encounters and prescriptions.</p></div>

    </header>
    {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading clinic records</div> : <>
      {tab === 'Overview' && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">{[
        ['Registered patients', summary.patients, Users], ['Appointments today', summary.appointmentsToday, CalendarDays], ['Encounters today', summary.encountersToday, Activity], ['Open prescriptions', summary.openPrescriptions, ClipboardList], ['Follow-ups due (7d)', summary.followUpsDue, CalendarDays], ['Pending lab orders', summary.pendingLabOrders, FlaskConical],
      ].map(([label, value, Icon]: any) => <div key={label} className="rounded-md border border-border bg-card p-4"><div className="flex items-center justify-between"><span className="text-sm text-muted-foreground">{label}</span><Icon className="h-4 w-4 text-emerald-700" /></div><p className="mt-3 text-2xl font-semibold text-foreground">{value}</p></div>)}
        <div className="col-span-full rounded-md border border-border p-4 text-sm text-muted-foreground">Clinic charges are recorded through the existing Sales/POS workflow. That is where receipts, stock, tax, cash/receivables and general-ledger entries are created.</div>
      </section>}
      {tab === 'Patients' && <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {(hasPermission('canCreateClinicPatients') || hasPermission('canEditClinicPatients')) && <form className="order-1 space-y-3 rounded-md border border-border p-4 xl:order-2" onSubmit={savePatient}><h2 className="font-semibold text-foreground">{editingPatientId ? 'Edit patient' : 'Register patient'}</h2><Input required placeholder="Patient full name" value={patientForm.name} onChange={e => setPatientForm({ ...patientForm, name: e.target.value })} /><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Phone" value={patientForm.phone} onChange={e => setPatientForm({ ...patientForm, phone: e.target.value })} /><Input type="email" placeholder="Email" value={patientForm.email} onChange={e => setPatientForm({ ...patientForm, email: e.target.value })} /></div><Input placeholder="Address" value={patientForm.address} onChange={e => setPatientForm({ ...patientForm, address: e.target.value })} /><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Medical record number (auto-generated if blank)" value={patientForm.medicalRecordNo} onChange={e => setPatientForm({ ...patientForm, medicalRecordNo: e.target.value })} /><Input type="date" aria-label="Date of birth" value={patientForm.dateOfBirth} onChange={e => setPatientForm({ ...patientForm, dateOfBirth: e.target.value })} /></div><div className="grid gap-3 sm:grid-cols-2"><select className={inputClass + ' w-full'} value={patientForm.gender} onChange={e => setPatientForm({ ...patientForm, gender: e.target.value })}><option value="">Gender (optional)</option><option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option></select><Input placeholder="Blood group (optional)" value={patientForm.bloodGroup} onChange={e => setPatientForm({ ...patientForm, bloodGroup: e.target.value })} /></div><Textarea placeholder="Allergies / clinical alerts" value={patientForm.allergies} onChange={e => setPatientForm({ ...patientForm, allergies: e.target.value })} /><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Emergency contact" value={patientForm.emergencyContact} onChange={e => setPatientForm({ ...patientForm, emergencyContact: e.target.value })} /><Input placeholder="Emergency phone" value={patientForm.emergencyPhone} onChange={e => setPatientForm({ ...patientForm, emergencyPhone: e.target.value })} /></div><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="National ID / NHIF no. (max 30 chars)" maxLength={30} value={patientForm.nationalId} onChange={e => setPatientForm({ ...patientForm, nationalId: e.target.value })} /><Input placeholder="Insurance provider" value={patientForm.insuranceProvider} onChange={e => setPatientForm({ ...patientForm, insuranceProvider: e.target.value })} /></div><Input placeholder="Insurance policy / member no." value={patientForm.insuranceNumber} onChange={e => setPatientForm({ ...patientForm, insuranceNumber: e.target.value })} /><Textarea placeholder="Chronic conditions / medical history" value={patientForm.chronicConditions} onChange={e => setPatientForm({ ...patientForm, chronicConditions: e.target.value })} />{!editingPatientId && branches.length > 0 && <label className="grid gap-1 text-sm font-medium">Branch<select className={inputClass + ' w-full'} value={patientForm.branchId} onChange={e => setPatientForm({ ...patientForm, branchId: e.target.value })}>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}<Button className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />{editingPatientId ? 'Save patient changes' : 'Save patient'}</Button>{editingPatientId && <Button type="button" variant="outline" className="w-full" onClick={() => { setEditingPatientId(''); setPatientForm(emptyPatientForm) }}>Cancel edit</Button>}</form>}
        <div className="min-w-0 overflow-hidden rounded-md border border-border"><div className="border-b border-border px-4 py-3 font-semibold text-foreground">Patient register</div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">Patient</th><th className="p-3">Record no.</th><th className="p-3">Phone</th><th className="p-3">Date of birth</th><th className="p-3">Alerts</th>{(hasPermission(['canEditClinicPatients', 'canViewClinicPrescriptions', 'canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicAppointments'])) && <th className="p-3">Action</th>}</tr></thead><tbody>{patients.map(p => <tr key={p.id} className="border-t border-border"><td className="p-3 font-medium text-foreground">{p.name}</td><td className="p-3">{p.medicalRecordNo}</td><td className="p-3">{p.phone || '—'}</td><td className="p-3">{p.dateOfBirth ? new Date(p.dateOfBirth).toLocaleDateString() : '—'}</td><td className="max-w-48 truncate p-3">{p.allergies || '—'}</td>{(hasPermission(['canEditClinicPatients', 'canViewClinicPrescriptions', 'canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicAppointments'])) && <td className="p-3 text-right"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${p.name}`} title="Patient actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{hasPermission('canEditClinicPatients') && <DropdownMenuItem onClick={() => { setEditingPatientId(p.customerId); setPatientForm({ name: p.name || '', phone: p.phone || '', email: p.email || '', address: p.address || '', medicalRecordNo: p.medicalRecordNo || '', dateOfBirth: p.dateOfBirth ? new Date(p.dateOfBirth).toISOString().slice(0, 10) : '', gender: p.gender || '', bloodGroup: p.bloodGroup || '', allergies: p.allergies || '', emergencyContact: p.emergencyContact || '', emergencyPhone: p.emergencyPhone || '', nationalId: p.nationalId || '', insuranceProvider: p.insuranceProvider || '', insuranceNumber: p.insuranceNumber || '', chronicConditions: p.chronicConditions || '', branchId: '' }) }}>Edit patient</DropdownMenuItem>}{hasPermission(['canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicAppointments']) && <DropdownMenuItem onClick={() => void openClinicalHistory(p.customerId)}>Clinical record</DropdownMenuItem>}{hasPermission('canViewClinicPrescriptions') && <DropdownMenuItem onClick={() => void openPatientMedicationHistory(p.customerId)}>Medication record</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></td>}</tr>)}{!patients.length && <tr><td colSpan={hasPermission('canEditClinicPatients') || hasPermission('canViewClinicPrescriptions') ? 6 : 5} className="p-8 text-center text-muted-foreground">No clinic patients available to this account.</td></tr>}</tbody></table></div></div>
      </div>
      {selectedPatientId && <section className="space-y-3 rounded-md border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Patient medication record</h2><p className="text-sm text-muted-foreground">Prescription fulfillment updates from Pharmacy Management, including quantities supplied and items not supplied.</p></div><Button type="button" variant="outline" onClick={() => setSelectedPatientId('')}>Close</Button></div>{medicationHistoryLoading ? <p className="text-sm text-muted-foreground">Refreshing patient medication record…</p> : patientMedicationHistory.map(rx => <article key={rx.id} className="rounded-md border border-border p-3"><p className="font-medium">{rx.reference} · {new Date(rx.createdAt).toLocaleString()} · {String(rx.status).replace(/_/g, ' ')}</p>{rx.items?.map((item: Row) => <div key={item.id} className="mt-2 border-t border-border pt-2 text-sm"><p><strong>{item.productName}</strong> · prescribed {item.quantity} {item.baseUnit || ''} · supplied {item.dispensedQuantity} · remaining {item.remainingQuantity}</p>{item.fulfillmentHistory?.map((event: Row) => <p key={event.id} className="text-xs text-muted-foreground">{event.outcome === 'dispensed' ? `Supplied ${event.quantityDispensed}` : `Not supplied (${event.outcome.replace(/_/g, ' ')})`}{event.reason ? `: ${event.reason}` : ''}{event.pharmacistName ? ` · ${event.pharmacistName}` : ''} · {new Date(event.createdAt).toLocaleString()}</p>)}{item.legacyDispenses?.map((event: Row) => <p key={event.id} className="text-xs text-muted-foreground">Previously dispensed {event.quantity}{event.pharmacistName ? ` · ${event.pharmacistName}` : ''} · {new Date(event.createdAt).toLocaleString()}</p>)}</div>)}</article>)}{!medicationHistoryLoading && !patientMedicationHistory.length && <p className="text-sm text-muted-foreground">No prescriptions have been recorded for this patient.</p>}</section>}
      {clinicalHistory && <section className="space-y-3 rounded-md border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Clinical record · {clinicalHistory.patient?.name}</h2><p className="text-sm text-muted-foreground">Longitudinal patient file — encounters, vitals, laboratory orders, immunizations and appointments.</p></div><Button type="button" variant="outline" onClick={() => setClinicalHistory(null)}>Close</Button></div>
        {clinicalHistoryLoading ? <p className="text-sm text-muted-foreground">Loading clinical record…</p> : <>
          <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4"><p><strong>Record no:</strong> {clinicalHistory.patient?.medicalRecordNo || '—'}</p><p><strong>DOB:</strong> {clinicalHistory.patient?.dateOfBirth ? new Date(clinicalHistory.patient.dateOfBirth).toLocaleDateString() : '—'}</p><p><strong>Blood group:</strong> {clinicalHistory.patient?.bloodGroup || '—'}</p><p><strong>Insurance:</strong> {[clinicalHistory.patient?.insuranceProvider, clinicalHistory.patient?.insuranceNumber].filter(Boolean).join(' · ') || '—'}</p></div>
          {(clinicalHistory.patient?.allergies || clinicalHistory.patient?.chronicConditions) && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p><strong>Allergies:</strong> {clinicalHistory.patient?.allergies || 'None recorded'}</p><p className="mt-1"><strong>Chronic conditions:</strong> {clinicalHistory.patient?.chronicConditions || 'None recorded'}</p></div>}
          <div className="space-y-2">{(clinicalHistory.encounters || []).map((e: Row) => <article key={e.id} className="rounded-md border border-border p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{new Date(e.createdAt).toLocaleString()} · {e.clinicianName || 'Clinician'}{e.followUpDate ? <span className="ml-2 text-xs text-emerald-700">Follow-up {new Date(`${String(e.followUpDate).slice(0, 10)}T00:00:00`).toLocaleDateString()}</span> : null}</p><Button type="button" variant="ghost" size="sm" onClick={() => void downloadVisitSummary(e.id)}><Download className="mr-1 h-3 w-3" />Summary PDF</Button></div><p className="mt-1"><strong>Complaint:</strong> {e.chiefComplaint}</p><p><strong>Assessment:</strong> {e.assessment || '—'}</p><p><strong>Diagnosis:</strong> {e.diagnosis || '—'}</p><p><strong>Plan:</strong> {e.treatmentPlan || '—'}</p>{(e.bpSystolic || e.bpDiastolic || e.temperature || e.pulse || e.spo2 || e.weightKg) && <p className="mt-1 text-xs text-muted-foreground">Vitals: {[
            e.bpSystolic || e.bpDiastolic ? `BP ${e.bpSystolic || '?'}/${e.bpDiastolic || '?'} mmHg` : null,
            e.temperature ? `Temp ${e.temperature}°C` : null, e.pulse ? `Pulse ${e.pulse}` : null, e.respiratoryRate ? `RR ${e.respiratoryRate}` : null, e.spo2 ? `SpO2 ${e.spo2}%` : null,
            e.weightKg ? `Wt ${e.weightKg}kg` : null, e.heightCm ? `Ht ${e.heightCm}cm` : null].filter(Boolean).join(' · ')}</p>}</article>)}
            {!clinicalHistory.encounters?.length && <p className="text-sm text-muted-foreground">No encounters recorded.</p>}</div>
          {(clinicalHistory.labOrders || []).length > 0 && <div className="space-y-2"><h3 className="text-sm font-semibold">Laboratory</h3>{clinicalHistory.labOrders.map((o: Row) => <article key={o.id} className="rounded-md border border-border p-3 text-sm"><p className="font-medium">{o.testName}{o.category ? ` · ${o.category}` : ''} <Badge variant="secondary" className="ml-2">{String(o.status).replace(/_/g, ' ')}</Badge></p>{o.result && <p className="mt-1 text-muted-foreground">Result: {o.result}</p>}</article>)}</div>}
          {(clinicalHistory.immunizations || []).length > 0 && <div className="space-y-2"><h3 className="text-sm font-semibold">Immunizations</h3>{clinicalHistory.immunizations.map((i: Row) => <article key={i.id} className="rounded-md border border-border p-3 text-sm"><p className="font-medium">{i.vaccine}{i.dose ? ` · ${i.dose}` : ''}</p><p className="text-muted-foreground">Given {i.givenAt ? new Date(i.givenAt).toLocaleDateString() : '—'}{i.nextDueDate ? ` · next due ${new Date(i.nextDueDate).toLocaleDateString()}` : ''}{i.batchNumber ? ` · batch ${i.batchNumber}` : ''}</p></article>)}</div>}
        </>}
      </section>}
      </>}
      {tab === 'Appointments' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.75fr)]">
        {hasPermission('canCreateClinicAppointments') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={e => { e.preventDefault(); void save('/api/clinic/appointments', appointmentForm, 'Appointment scheduled.') }}><h2 className="font-semibold">Schedule appointment</h2><select required className={inputClass + ' w-full'} value={appointmentForm.customerId} onChange={e => setAppointmentForm({ ...appointmentForm, customerId: e.target.value })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select><Input required type="datetime-local" value={appointmentForm.startsAt} onChange={e => setAppointmentForm({ ...appointmentForm, startsAt: e.target.value })} /><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Clinician" value={appointmentForm.providerName} onChange={e => setAppointmentForm({ ...appointmentForm, providerName: e.target.value })} /><Input required placeholder="Visit reason" value={appointmentForm.reason} onChange={e => setAppointmentForm({ ...appointmentForm, reason: e.target.value })} /></div><Textarea placeholder="Scheduling note" value={appointmentForm.notes} onChange={e => setAppointmentForm({ ...appointmentForm, notes: e.target.value })} /><Button className="w-full" disabled={saving}>Schedule</Button></form>}
        <div className="space-y-2">{appointments.map(a => <article key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-4"><div><p className="font-medium">{a.patientName} <span className="font-normal text-muted-foreground">· {a.reason}</span></p><p className="mt-1 text-sm text-muted-foreground">{new Date(a.startsAt).toLocaleString()} · {a.providerName || 'Unassigned clinician'}</p></div><div className="flex items-center gap-2"><Badge variant="secondary">{a.status.replace(/_/g, ' ')}</Badge>{hasPermission('canEditClinicAppointments') && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${a.patientName}'s appointment`} title="Appointment actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{(['scheduled', 'arrived', 'completed', 'cancelled', 'no_show'] as const).filter(status => status !== a.status).map(status => <DropdownMenuItem key={status} onClick={async () => { try { await request(`/api/clinic/appointments/${a.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); await load() } catch (err) { setError(err instanceof Error ? err.message : 'Could not update appointment.') } }}>{status === 'no_show' ? 'Mark no-show' : `Mark ${status}`}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>}</div></article>)}{!appointments.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No appointments recorded.</div>}</div>
      </div>}
      {tab === 'Encounters' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {(hasPermission('canCreateClinicEncounters') || hasPermission('canEditClinicEncounters')) && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={saveEncounter}><h2 className="font-semibold">{editingEncounterId ? 'Edit encounter' : 'Record encounter'}</h2><select required disabled={!!editingEncounterId} className={inputClass + ' w-full'} value={encounterForm.customerId} onChange={e => setEncounterForm({ ...encounterForm, customerId: e.target.value })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name}</option>)}</select><Input placeholder="Clinician" value={encounterForm.clinicianName} onChange={e => setEncounterForm({ ...encounterForm, clinicianName: e.target.value })} /><Input required placeholder="Chief complaint" value={encounterForm.chiefComplaint} onChange={e => setEncounterForm({ ...encounterForm, chiefComplaint: e.target.value })} /><Textarea placeholder="Assessment" value={encounterForm.assessment} onChange={e => setEncounterForm({ ...encounterForm, assessment: e.target.value })} /><Textarea placeholder="Diagnosis" value={encounterForm.diagnosis} onChange={e => setEncounterForm({ ...encounterForm, diagnosis: e.target.value })} /><Textarea placeholder="Treatment plan" value={encounterForm.treatmentPlan} onChange={e => setEncounterForm({ ...encounterForm, treatmentPlan: e.target.value })} /><Textarea placeholder="Clinical note" value={encounterForm.notes} onChange={e => setEncounterForm({ ...encounterForm, notes: e.target.value })} />
          <fieldset className="space-y-2 rounded-md border border-border p-3"><legend className="px-1 text-sm font-semibold">Vitals & follow-up</legend><div className="grid gap-3 sm:grid-cols-3"><Input aria-label="Systolic blood pressure" type="number" placeholder="BP systolic" value={encounterForm.bpSystolic} onChange={e => setEncounterForm({ ...encounterForm, bpSystolic: e.target.value })} /><Input aria-label="Diastolic blood pressure" type="number" placeholder="BP diastolic" value={encounterForm.bpDiastolic} onChange={e => setEncounterForm({ ...encounterForm, bpDiastolic: e.target.value })} /><Input aria-label="Temperature" type="number" step="0.1" placeholder="Temp °C" value={encounterForm.temperature} onChange={e => setEncounterForm({ ...encounterForm, temperature: e.target.value })} /><Input aria-label="Pulse" type="number" placeholder="Pulse bpm" value={encounterForm.pulse} onChange={e => setEncounterForm({ ...encounterForm, pulse: e.target.value })} /><Input aria-label="Respiratory rate" type="number" placeholder="Resp rate /min" value={encounterForm.respiratoryRate} onChange={e => setEncounterForm({ ...encounterForm, respiratoryRate: e.target.value })} /><Input aria-label="Blood oxygen saturation" type="number" placeholder="SpO2 %" value={encounterForm.spo2} onChange={e => setEncounterForm({ ...encounterForm, spo2: e.target.value })} /><Input aria-label="Weight" type="number" step="0.1" placeholder="Weight kg" value={encounterForm.weightKg} onChange={e => setEncounterForm({ ...encounterForm, weightKg: e.target.value })} /><Input aria-label="Height" type="number" step="0.1" placeholder="Height cm" value={encounterForm.heightCm} onChange={e => setEncounterForm({ ...encounterForm, heightCm: e.target.value })} /><Input aria-label="Follow-up date" type="date" value={encounterForm.followUpDate} onChange={e => setEncounterForm({ ...encounterForm, followUpDate: e.target.value })} /></div></fieldset>
          <Button className="w-full" disabled={saving}><FilePlus2 className="mr-2 h-4 w-4" />{editingEncounterId ? 'Save encounter changes' : 'Save encounter'}</Button>{editingEncounterId && <Button type="button" variant="outline" className="w-full" onClick={() => { setEditingEncounterId(''); setEncounterForm({ customerId: '', appointmentId: '', clinicianName: '', chiefComplaint: '', assessment: '', diagnosis: '', treatmentPlan: '', notes: '', ...emptyVitals }) }}>Cancel edit</Button>}</form>}
        <div className="space-y-2">{encounters.map(e => <article key={e.id} className="rounded-md border border-border p-4"><div className="flex justify-between gap-3"><div><p className="font-semibold">{e.patientName} <span className="font-normal text-muted-foreground">· {e.medicalRecordNo}</span></p><p className="mt-1 text-sm">{e.chiefComplaint}</p>{e.clinicianName && <p className="mt-0.5 text-xs text-muted-foreground">Seen by {e.clinicianName}</p>}</div><div className="flex shrink-0 items-center gap-2"><time className="text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleString()}</time><Button type="button" variant="ghost" size="sm" onClick={() => void downloadVisitSummary(e.id)} title="Download visit summary PDF"><Download className="h-4 w-4" /></Button></div></div><p className="mt-3 text-sm"><strong>Assessment:</strong> {e.assessment || '—'}</p><p className="mt-1 text-sm"><strong>Diagnosis:</strong> {e.diagnosis || '—'}</p><p className="mt-1 text-sm"><strong>Plan:</strong> {e.treatmentPlan || '—'}</p>
          {(e.bpSystolic || e.bpDiastolic || e.temperature || e.pulse || e.respiratoryRate || e.spo2 || e.weightKg || e.heightCm) && <p className="mt-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Vitals: {[
            e.bpSystolic || e.bpDiastolic ? `BP ${e.bpSystolic || '?'}/${e.bpDiastolic || '?'} mmHg` : null,
            e.temperature ? `Temp ${e.temperature}°C` : null, e.pulse ? `Pulse ${e.pulse} bpm` : null,
            e.respiratoryRate ? `RR ${e.respiratoryRate}/min` : null, e.spo2 ? `SpO2 ${e.spo2}%` : null,
            e.weightKg ? `Wt ${e.weightKg} kg` : null, e.heightCm ? `Ht ${e.heightCm} cm` : null].filter(Boolean).join(' · ')}{e.weightKg && e.heightCm ? ` · BMI ${(Number(e.weightKg) / Math.pow(Number(e.heightCm) / 100, 2)).toFixed(1)}` : ''}</p>}
          {e.followUpDate && <p className="mt-1 text-xs font-medium text-emerald-700">Follow-up scheduled {new Date(`${String(e.followUpDate).slice(0, 10)}T00:00:00`).toLocaleDateString()}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {e.consultationChargeStatus && <Badge variant={e.consultationChargeStatus === 'pending' ? 'secondary' : 'outline'}>Consultation fee · {String(e.consultationChargeStatus)}</Badge>}
            {!e.consultationChargeStatus && hasPermission('canCreateHospitalBilling') && Number(billingRules.consultationFee) > 0 && <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void chargeConsultation(e)}>Consultation fee {Number(billingRules.consultationFee).toLocaleString()}</Button>}
            {hasPermission('canEditClinicEncounters') && <Button type="button" variant="outline" size="sm" onClick={() => startEditEncounter(e)}>Edit encounter</Button>}
          </div>
          {linkedInvoices[e.id] ? <div className="mt-3 rounded-md border border-border bg-muted/30 p-3 text-sm"><strong>Invoice {linkedInvoices[e.id].receiptNo}</strong><span className="ml-2 text-muted-foreground">{linkedInvoices[e.id].paymentStatus} · Balance {Number(linkedInvoices[e.id].balance || 0).toLocaleString()}</span></div> : canAccessFeature('receivables') && hasPermission('canCreateReceivable') && <div className="mt-3">
            {billingEncounterId === e.id ? <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto_auto] sm:items-end"><label className="grid gap-1 text-xs font-medium">Clinic service<select className={inputClass} value={billingDraft.productId} onChange={event => { const service = billingServices.find(row => row.id === event.target.value); setBillingDraft({ productId: event.target.value, price: service ? String(service.price) : '' }) }}><option value="">Select service</option>{billingServices.map(service => <option key={service.id} value={service.id}>{service.name}{service.category?.name ? ` · ${service.category.name}` : ''}</option>)}</select></label><label className="grid gap-1 text-xs font-medium">Charge amount<Input type="number" min="0.01" step="0.01" value={billingDraft.price} onChange={event => setBillingDraft(current => ({ ...current, price: event.target.value }))} /></label><Button disabled={saving || !billingServices.length} onClick={() => void createClinicInvoice(e)}>{saving ? 'Creating…' : 'Create invoice'}</Button><Button type="button" variant="outline" disabled={saving} onClick={() => setBillingEncounterId('')}>Cancel</Button></div> : <Button size="sm" variant="outline" onClick={() => { setBillingEncounterId(e.id); setBillingDraft({ productId: '', price: '' }) }}><FilePlus2 className="mr-2 h-4 w-4" />Create customer invoice</Button>}
            {billingEncounterId === e.id && !billingServices.length && <p className="mt-2 text-xs text-muted-foreground">Add a service item to the service catalogue before invoicing this encounter.</p>}
          </div>}
        </article>)}{!encounters.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No clinical encounters recorded.</div>}</div>
      </div>}
      {tab === 'Prescriptions' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {hasPermission('canCreateClinicPrescriptions') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={savePrescription}>
          <h2 className="font-semibold">Create prescription</h2>
          <select required className={inputClass + ' w-full'} value={prescriptionForm.customerId} onChange={e => setPrescriptionForm({ ...prescriptionForm, customerId: e.target.value })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name}</option>)}</select>
          <Input placeholder="Prescriber" value={prescriptionForm.prescriberName} onChange={e => setPrescriptionForm({ ...prescriptionForm, prescriberName: e.target.value })} />
          <div className="space-y-3">
            {prescriptionForm.items.map((item, index) => <fieldset key={index} className="space-y-3 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-3"><legend className="text-sm font-semibold">Medicine {index + 1}</legend>{prescriptionForm.items.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.filter((_, rowIndex) => rowIndex !== index) })}>Remove</Button>}</div>
              <select required className={inputClass + ' w-full'} value={item.productId} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, productId: e.target.value } : row) })}><option value="">Select medicine in inventory</option>{medicines.map(m => <option key={m.id} value={m.id}>{m.name} · stock {Number(m.quantity)} {m.baseUnit}</option>)}</select>
              <div className="grid gap-3 sm:grid-cols-2"><Input required aria-label={`Quantity for medicine ${index + 1}`} type="number" min="0.000001" step="any" value={item.quantity} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: e.target.value } : row) })} /><Input aria-label={`Dose for medicine ${index + 1}`} placeholder="Dose (e.g. 1 tablet)" value={item.dosage} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, dosage: e.target.value } : row) })} /></div>
              <div className="grid gap-3 sm:grid-cols-2"><Input aria-label={`Frequency for medicine ${index + 1}`} placeholder="Frequency" value={item.frequency} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, frequency: e.target.value } : row) })} /><Input aria-label={`Duration for medicine ${index + 1}`} type="number" min="1" placeholder="Days" value={item.durationDays} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, durationDays: e.target.value } : row) })} /></div>
              <Textarea aria-label={`Directions for medicine ${index + 1}`} placeholder="Directions for this medicine" value={item.instructions} onChange={e => setPrescriptionForm({ ...prescriptionForm, items: prescriptionForm.items.map((row, rowIndex) => rowIndex === index ? { ...row, instructions: e.target.value } : row) })} />
            </fieldset>)}
          </div>
          <Button type="button" variant="outline" className="w-full" onClick={() => setPrescriptionForm({ ...prescriptionForm, items: [...prescriptionForm.items, emptyPrescriptionLine()] })}><Plus className="mr-2 h-4 w-4" />Add another medicine</Button>
          <Textarea placeholder="Prescription note" value={prescriptionForm.notes} onChange={e => setPrescriptionForm({ ...prescriptionForm, notes: e.target.value })} />
          {safetyAlerts !== null && <div className="space-y-2 rounded-md border border-border p-3">
            <p className="text-xs font-semibold uppercase text-muted-foreground">Medication safety check</p>
            {safetyAlerts.map((a, i) => <p key={i} className="text-sm"><Badge variant={a.severity === 'critical' || a.severity === 'error' ? 'destructive' : 'secondary'} className="mr-2">{a.severity}</Badge>{a.message}</p>)}
            {!safetyAlerts.length && <p className="text-sm text-emerald-700">No allergy or interaction alerts for this combination.</p>}
          </div>}
          <div className="flex gap-2"><Button type="button" variant="outline" className="flex-1" disabled={safetyChecking || !prescriptionForm.customerId || !prescriptionForm.items.some(i => i.productId)} onClick={async () => { setSafetyChecking(true); setError(''); try { const result = await request<any>('/api/hospital/prescriptions/safety-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: prescriptionForm.customerId, productIds: prescriptionForm.items.map(i => i.productId).filter(Boolean) }) }); setSafetyAlerts(result.alerts || []) } catch (e) { setError(e instanceof Error ? e.message : 'Safety check failed.') } finally { setSafetyChecking(false) } }}>{safetyChecking ? 'Checking…' : 'Check medication safety'}</Button><Button className="flex-1" disabled={saving}><Plus className="mr-2 h-4 w-4" />Create prescription</Button></div>
        </form>}
        <div className="space-y-2">{prescriptions.map(p => <article key={p.id} className="rounded-md border border-border p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{p.reference} · {p.patientName}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(p.createdAt).toLocaleString()} · {p.status}</p></div></div><div className="mt-3 divide-y divide-border">{p.items?.map((item: Row) => <div key={item.id} className="py-2 text-sm"><span className="font-medium">{item.productName}</span> · {item.quantity} · {item.dosage || 'Dose not specified'} · {item.frequency || 'Frequency not specified'} {item.durationDays ? `· ${item.durationDays} days` : ''}</div>)}</div>{p.notes && <p className="mt-2 text-sm text-muted-foreground">{p.notes}</p>}</article>)}{!prescriptions.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No prescriptions recorded.</div>}</div>
      </div>}
      {tab === 'Laboratory' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {hasPermission('canCreateClinicEncounters') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={saveLabOrder}><h2 className="flex items-center gap-2 font-semibold"><FlaskConical className="h-4 w-4" />Order laboratory test</h2><select required className={inputClass + ' w-full'} value={labForm.customerId} onChange={e => setLabForm({ ...labForm, customerId: e.target.value, encounterId: '' })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select><select className={inputClass + ' w-full'} value={labForm.encounterId} onChange={e => setLabForm({ ...labForm, encounterId: e.target.value })}><option value="">Link to encounter (optional)</option>{encounters.filter(e => e.customerId === labForm.customerId).map(e => <option key={e.id} value={e.id}>{new Date(e.createdAt).toLocaleDateString()} · {e.chiefComplaint?.slice(0, 40)}</option>)}</select>{labCatalog.length > 0 && <select className={inputClass + ' w-full'} value={labForm.catalogId} onChange={e => { const test = labCatalog.find(t => t.id === e.target.value); setLabForm({ ...labForm, catalogId: e.target.value, testName: test ? test.name : labForm.testName, category: test ? test.category || '' : labForm.category }) }}><option value="">Catalog test (optional — enables structured results)</option>{labCatalog.filter(t => t.isActive).map(t => <option key={t.id} value={t.id}>{t.name}{t.category ? ` · ${t.category}` : ''}</option>)}</select>}<Input required={!labForm.catalogId} placeholder="Test or panel name (e.g. Full blood count, Malaria RDT, HbA1c)" value={labForm.testName} onChange={e => setLabForm({ ...labForm, testName: e.target.value })} /><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Category (e.g. Haematology, Biochemistry)" value={labForm.category} onChange={e => setLabForm({ ...labForm, category: e.target.value })} /><Input placeholder="Clinical notes for lab" value={labForm.notes} onChange={e => setLabForm({ ...labForm, notes: e.target.value })} /></div><Button className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />Create lab order</Button></form>}
        <div className="space-y-2">{labOrders.map(o => <article key={o.id} className="rounded-md border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold">{o.testName}{o.category ? <span className="ml-2 text-xs font-normal text-muted-foreground">{o.category}</span> : null}</p><p className="mt-1 text-sm text-muted-foreground">{o.patientName} · {o.medicalRecordNo} · ordered {new Date(o.createdAt).toLocaleString()}</p></div><div className="flex items-center gap-2">{o.labChargeStatus && <Badge variant="outline">Lab fee · {String(o.labChargeStatus)}</Badge>}<Badge variant="secondary">{String(o.status).replace(/_/g, ' ')}</Badge></div></div>{o.result && <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-sm"><strong>Result:</strong> {o.result}</p>}{hasPermission('canEditClinicEncounters') && <div className="mt-3 flex flex-wrap items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={saving} onClick={async () => { const next = o.status === 'ordered' ? 'sample_collected' : o.status === 'sample_collected' ? 'resulted' : null; if (next) await updateLabOrder(o, next === 'resulted' ? { status: 'resulted', result: labResultDraft[o.id] || o.result || '' } : { status: next }) }}>{o.status === 'ordered' ? 'Mark sample collected' : o.status === 'sample_collected' ? 'Record result' : '—'}</Button>{o.status === 'sample_collected' && <Input className="min-w-48 flex-1" placeholder="Enter result value" value={labResultDraft[o.id] || ''} onChange={e => setLabResultDraft({ ...labResultDraft, [o.id]: e.target.value })} />}{o.status !== 'cancelled' && o.status !== 'resulted' && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void updateLabOrder(o, { status: 'cancelled' })}>Cancel order</Button>}</div>}{o.status === 'sample_collected' && hasPermission('canResultLabOrders') && <div className="mt-3 space-y-2 rounded-md border border-border p-3">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Structured result{o.catalogId ? ' (flagged against catalog reference ranges)' : ''}</p>
          {(labResultForms[o.id] || []).map((row, index) => <div key={index} className="flex flex-wrap items-center gap-2">
            <Input className="min-w-36 flex-1" placeholder="Component (e.g. Haemoglobin)" value={row.component} onChange={e => setLabResultForms({ ...labResultForms, [o.id]: (labResultForms[o.id] || []).map((r, i) => i === index ? { ...r, component: e.target.value } : r) })} />
            <Input className="w-28" type="number" step="any" placeholder="Value" value={row.valueNumeric} onChange={e => setLabResultForms({ ...labResultForms, [o.id]: (labResultForms[o.id] || []).map((r, i) => i === index ? { ...r, valueNumeric: e.target.value } : r) })} />
            <Input className="w-32" placeholder="Text value" value={row.valueText} onChange={e => setLabResultForms({ ...labResultForms, [o.id]: (labResultForms[o.id] || []).map((r, i) => i === index ? { ...r, valueText: e.target.value } : r) })} />
            <Input className="w-24" placeholder="Unit" value={row.unit} onChange={e => setLabResultForms({ ...labResultForms, [o.id]: (labResultForms[o.id] || []).map((r, i) => i === index ? { ...r, unit: e.target.value } : r) })} />
            <Button type="button" variant="ghost" size="sm" onClick={() => setLabResultForms({ ...labResultForms, [o.id]: (labResultForms[o.id] || []).filter((_, i) => i !== index) })}>×</Button>
          </div>)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setLabResultForms({ ...labResultForms, [o.id]: [...(labResultForms[o.id] || []), { component: '', valueNumeric: '', valueText: '', unit: '', notes: '' }] })}><Plus className="mr-1 h-3 w-3" />Add component</Button>
            <Button type="button" size="sm" disabled={saving || !(labResultForms[o.id] || []).length} onClick={() => void submitLabResults(o)}>Submit structured results</Button>
          </div>
        </div>}{o.catalogId && <div className="mt-2"><Button type="button" variant="ghost" size="sm" onClick={() => void loadLabResults(o.id)}>{labOrderResults[o.id] ? 'Hide results' : 'View structured results'}</Button>{labOrderResults[o.id] && <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-muted-foreground"><tr><th className="p-2">Component</th><th className="p-2">Value</th><th className="p-2">Unit</th><th className="p-2">Flag</th></tr></thead><tbody>{labOrderResults[o.id].map(r => <tr key={r.id} className="border-t border-border"><td className="p-2">{r.component}</td><td className="p-2 font-medium">{r.valueNumeric ?? r.valueText ?? '—'}</td><td className="p-2">{r.unit || '—'}</td><td className="p-2"><Badge variant={r.flag === 'normal' ? 'secondary' : 'destructive'}>{String(r.flag).replace(/_/g, ' ')}</Badge></td></tr>)}</tbody></table></div>}</div>}</article>)}{!labOrders.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No laboratory orders recorded.</div>}</div>
      </div>}
      {tab === 'Lab catalog' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        <div className="overflow-hidden rounded-md border border-border"><div className="border-b border-border px-4 py-3 font-semibold">Configured tests</div><div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">Code</th><th className="p-3">Test</th><th className="p-3">Category</th><th className="p-3">Reference range</th><th className="p-3">Critical range</th><th className="p-3">Price</th><th className="p-3">Unit</th><th className="p-3">Status</th>{hasPermission('canManageLabCatalog') && <th className="p-3"></th>}</tr></thead><tbody>{labCatalog.map(t => <tr key={t.id} className="border-t border-border"><td className="p-3 font-mono text-xs">{t.code}</td><td className="p-3 font-medium">{t.name}</td><td className="p-3">{t.category || '—'}</td><td className="p-3">{t.referenceLow ?? '—'} – {t.referenceHigh ?? '—'}</td><td className="p-3">{t.criticalLow ?? '—'} – {t.criticalHigh ?? '—'}</td><td className="p-3">{hasPermission('canManageLabCatalog') ? <Input className="h-8 w-24" type="number" min="0" step="0.01" defaultValue={t.price ?? ''} placeholder="—" onBlur={async e => { const raw = e.target.value; const value = raw === '' ? null : Number(raw); if (value !== null && !Number.isFinite(value)) return; const current = t.price === null || t.price === undefined || t.price === '' ? null : Number(t.price); if (value !== current) { setSaving(true); try { await request(`/api/hospital/lab-catalog/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ price: value }) }); await load() } catch (err) { setError(err instanceof Error ? err.message : 'Could not update price.') } finally { setSaving(false) } } }} /> : (t.price !== null && t.price !== undefined ? Number(t.price).toLocaleString() : '—')}</td><td className="p-3">{t.unit || '—'}</td><td className="p-3"><Badge variant={t.isActive ? 'secondary' : 'outline'}>{t.isActive ? 'Active' : 'Inactive'}</Badge></td>{hasPermission('canManageLabCatalog') && <td className="p-3"><Button type="button" variant="ghost" size="sm" disabled={saving} onClick={async () => { setSaving(true); try { await request(`/api/hospital/lab-catalog/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !t.isActive }) }); await load() } catch (e) { setError(e instanceof Error ? e.message : 'Could not update test.') } finally { setSaving(false) } }}>{t.isActive ? 'Deactivate' : 'Activate'}</Button></td>}</tr>)}{!labCatalog.length && <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">No catalog tests defined yet.</td></tr>}</tbody></table></div></div>
        {hasPermission('canManageLabCatalog') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={saveLabCatalogTest}>
          <h2 className="font-semibold">Add laboratory test</h2>
          <p className="text-xs text-muted-foreground">Define tests with reference and critical ranges — results entered against a catalog test are flagged automatically and critical values alert clinicians.</p>
          <div className="grid gap-3 sm:grid-cols-3"><Input required placeholder="Test code (e.g. CBC)" value={labCatalogForm.code} onChange={e => setLabCatalogForm({ ...labCatalogForm, code: e.target.value })} /><Input required placeholder="Test name" value={labCatalogForm.name} onChange={e => setLabCatalogForm({ ...labCatalogForm, name: e.target.value })} /><Input placeholder="Category" value={labCatalogForm.category} onChange={e => setLabCatalogForm({ ...labCatalogForm, category: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-4"><Input placeholder="Specimen" value={labCatalogForm.specimenType} onChange={e => setLabCatalogForm({ ...labCatalogForm, specimenType: e.target.value })} /><Input placeholder="Method" value={labCatalogForm.method} onChange={e => setLabCatalogForm({ ...labCatalogForm, method: e.target.value })} /><Input placeholder="Unit" value={labCatalogForm.unit} onChange={e => setLabCatalogForm({ ...labCatalogForm, unit: e.target.value })} /><span /></div>
          <div className="grid gap-3 sm:grid-cols-4"><Input type="number" step="any" placeholder="Ref low" value={labCatalogForm.referenceLow} onChange={e => setLabCatalogForm({ ...labCatalogForm, referenceLow: e.target.value })} /><Input type="number" step="any" placeholder="Ref high" value={labCatalogForm.referenceHigh} onChange={e => setLabCatalogForm({ ...labCatalogForm, referenceHigh: e.target.value })} /><Input type="number" step="any" placeholder="Critical low" value={labCatalogForm.criticalLow} onChange={e => setLabCatalogForm({ ...labCatalogForm, criticalLow: e.target.value })} /><Input type="number" step="any" placeholder="Critical high" value={labCatalogForm.criticalHigh} onChange={e => setLabCatalogForm({ ...labCatalogForm, criticalHigh: e.target.value })} /><Input type="number" min="0" step="0.01" placeholder="Price (auto-charged on order)" value={labCatalogForm.price} onChange={e => setLabCatalogForm({ ...labCatalogForm, price: e.target.value })} /></div>
          <Button variant="outline" size="sm" disabled={saving}><Plus className="mr-1 h-3 w-3" />Add catalog test</Button>
        </form>}
      </div>}
      {tab === 'Immunizations' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {hasPermission('canCreateClinicPatients') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={saveImmunization}><h2 className="flex items-center gap-2 font-semibold"><Syringe className="h-4 w-4" />Record immunization</h2><select required className={inputClass + ' w-full'} value={immunizationForm.customerId} onChange={e => setImmunizationForm({ ...immunizationForm, customerId: e.target.value })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select><div className="grid gap-3 sm:grid-cols-2"><Input required placeholder="Vaccine (e.g. COVID-19, Hepatitis B, Tetanus)" value={immunizationForm.vaccine} onChange={e => setImmunizationForm({ ...immunizationForm, vaccine: e.target.value })} /><Input placeholder="Dose / series (e.g. Dose 2 of 3)" value={immunizationForm.dose} onChange={e => setImmunizationForm({ ...immunizationForm, dose: e.target.value })} /></div><div className="grid gap-3 sm:grid-cols-2"><Input required type="date" aria-label="Date administered" value={immunizationForm.givenAt} onChange={e => setImmunizationForm({ ...immunizationForm, givenAt: e.target.value })} /><Input type="date" aria-label="Next dose due date" value={immunizationForm.nextDueDate} onChange={e => setImmunizationForm({ ...immunizationForm, nextDueDate: e.target.value })} /></div><div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Batch / lot number" value={immunizationForm.batchNumber} onChange={e => setImmunizationForm({ ...immunizationForm, batchNumber: e.target.value })} /><Input placeholder="Administered by" value={immunizationForm.administeredBy} onChange={e => setImmunizationForm({ ...immunizationForm, administeredBy: e.target.value })} /></div><Textarea placeholder="Notes (site, reaction observed, consent)" value={immunizationForm.notes} onChange={e => setImmunizationForm({ ...immunizationForm, notes: e.target.value })} /><Button className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />Record immunization</Button></form>}
        <div className="space-y-2">{immunizations.map(i => <article key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-4"><div><p className="font-medium">{i.vaccine}{i.dose ? <span className="font-normal text-muted-foreground"> · {i.dose}</span> : null}</p><p className="mt-1 text-sm text-muted-foreground">{i.patientName} · {i.medicalRecordNo}</p><p className="mt-1 text-xs text-muted-foreground">Given {i.givenAt ? new Date(i.givenAt).toLocaleDateString() : '—'}{i.nextDueDate ? ` · next due ${new Date(i.nextDueDate).toLocaleDateString()}` : ''}{i.batchNumber ? ` · batch ${i.batchNumber}` : ''}{i.administeredBy ? ` · by ${i.administeredBy}` : ''}</p>{i.notes && <p className="mt-1 text-xs text-muted-foreground">{i.notes}</p>}</div>{hasPermission('canEditClinicPatients') && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void removeImmunization(i.id)}>Remove</Button>}</article>)}{!immunizations.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No immunization records.</div>}</div>
      </div>}
    </>}
  </main>
}
