import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FilePlus2, Loader2, Plus, Receipt, ShieldAlert, Wallet } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Row { [key: string]: any }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Request failed.')
  return data as T
}

const inputClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground'
const money = (value: unknown) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const CHARGE_TYPES = [
  ['consultation', 'Consultation'],
  ['admission_fee', 'Admission fee'],
  ['admission_deposit', 'Admission deposit'],
  ['ward_days', 'Ward days'],
  ['lab_test', 'Laboratory test'],
  ['procedure', 'Procedure'],
  ['other', 'Other'],
] as const
const statusBadge: Record<string, string> = { pending: 'Pending', invoiced: 'Invoiced', waived: 'Waived' }

const BILLING_VIEW = ['canViewWards', 'canViewAdmissions', 'canViewClinicEncounters', 'canResultLabOrders', 'canViewLabCatalog', 'canViewHospitalBilling', 'canCreateHospitalBilling', 'canEditHospitalBilling', 'canCreateReceivable', 'canViewReceivable']

export default function HospitalBillingPage({ section = 'bills' }: { section?: 'rules' | 'bills' }) {
  const { hasPermission } = useJWTAuth()
  const { canAccessFeature } = useFeatureAccess()
  const [searchParams, setSearchParams] = useSearchParams()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // ------------------------------------------------------------ billing rules
  const [rules, setRules] = useState<Row>({})
  const [rulesForm, setRulesForm] = useState<Row>({})

  // ------------------------------------------------------------ patient bills
  const [patients, setPatients] = useState<Row[]>([])
  const [customerId, setCustomerId] = useState(searchParams.get('customerId') || '')
  const [customerName, setCustomerName] = useState('')
  const [charges, setCharges] = useState<Row[]>([])
  const [recentCharges, setRecentCharges] = useState<Row[]>([])
  const [invoices, setInvoices] = useState<Row[]>([])
  const [selectedCharges, setSelectedCharges] = useState<Set<string>>(new Set())
  const [chargeForm, setChargeForm] = useState({ chargeType: 'other', description: '', quantity: '1', unitPrice: '' })
  const [paymentDraft, setPaymentDraft] = useState({ saleId: '', amount: '', paymentMethod: 'cash', reference: '', mobileProvider: '', phoneNumber: '', transactionId: '' })

  const loadRules = useCallback(async () => {
    const data = await request<any>('/api/hospital/billing/rules')
    setRules(data.rules || {})
    setRulesForm({
      consultationFee: data.rules?.consultationFee ?? '',
      chargeConsultationOnEncounter: data.rules?.chargeConsultationOnEncounter !== false,
      requireConsultationPayment: Boolean(data.rules?.requireConsultationPayment),
      admissionFee: data.rules?.admissionFee ?? '',
      admissionDeposit: data.rules?.admissionDeposit ?? '',
      requireAdmissionDeposit: Boolean(data.rules?.requireAdmissionDeposit),
      billWardDaysOnDischarge: data.rules?.billWardDaysOnDischarge !== false,
      autoLabCharges: data.rules?.autoLabCharges !== false,
    })
  }, [])

  const loadBills = useCallback(async () => {
    const jobs: Promise<void>[] = []
    jobs.push(request<any>('/api/hospital/billing/charges?status=pending').then(d => setRecentCharges(d.charges || [])).catch(() => {}))
    if (hasPermission(['canViewClinicPatients', 'canEditClinicPatients', 'canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions'])) {
      jobs.push(request<any>('/api/clinic/patients').then(d => setPatients(d.patients || [])).catch(() => {}))
    }
    if (customerId) {
      jobs.push(request<any>(`/api/hospital/billing/charges?customerId=${customerId}`).then(d => setCharges(d.charges || [])))
      if (canAccessFeature('receivables') && hasPermission('canViewReceivable')) {
        jobs.push(request<any>(`/api/receivables/sales?customerId=${customerId}&limit=50`).then(d => setInvoices(d.sales || d.data || [])).catch(() => setInvoices([])))
      }
    } else {
      setCharges([]); setInvoices([])
    }
    const results = await Promise.allSettled(jobs)
    if (results.some(r => r.status === 'rejected' && r.reason?.message !== 'Request failed.')) setError('Some billing records could not be refreshed.')
  }, [customerId, canAccessFeature, hasPermission])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      if (section === 'rules') await loadRules()
      else { await loadRules().catch(() => {}); await loadBills() }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load billing data.') }
    finally { setLoading(false) }
  }, [section, loadRules, loadBills])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => { setSelectedCharges(new Set()) }, [customerId])

  const run = async (path: string, body: unknown, method = 'POST', success = 'Saved.') => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      setNotice(success); await load(); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); return false }
    finally { setSaving(false) }
  }

  const saveRules = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('')
    try {
      const result = await request<any>('/api/hospital/billing/rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        consultationFee: rulesForm.consultationFee === '' ? null : Number(rulesForm.consultationFee),
        chargeConsultationOnEncounter: Boolean(rulesForm.chargeConsultationOnEncounter),
        requireConsultationPayment: Boolean(rulesForm.requireConsultationPayment),
        admissionFee: rulesForm.admissionFee === '' ? null : Number(rulesForm.admissionFee),
        admissionDeposit: rulesForm.admissionDeposit === '' ? null : Number(rulesForm.admissionDeposit),
        requireAdmissionDeposit: Boolean(rulesForm.requireAdmissionDeposit),
        billWardDaysOnDischarge: Boolean(rulesForm.billWardDaysOnDischarge),
        autoLabCharges: Boolean(rulesForm.autoLabCharges),
      }) })
      setRules(result.rules || {}); setNotice('Billing rules saved.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save billing rules.') }
    finally { setSaving(false) }
  }

  const selectPatient = (id: string) => {
    setCustomerId(id)
    const patient = patients.find(p => (p.customerId || p.id) === id)
    setCustomerName(patient?.name || '')
    if (id) setSearchParams({ customerId: id }, { replace: true })
    else setSearchParams({}, { replace: true })
  }

  const pendingCharges = charges.filter(c => c.status === 'pending')
  const pendingTotal = pendingCharges.reduce((sum, c) => sum + Number(c.amount || 0), 0)
  const toggleCharge = (id: string) => setSelectedCharges(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })

  const createInvoice = async () => {
    const picked = pendingCharges.filter(c => selectedCharges.has(c.id))
    if (!picked.length || !customerId) return
    setSaving(true); setError(''); setNotice('')
    try {
      const sale = await request<any>('/api/receivables/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        customerId,
        branchId: localStorage.getItem('selectedBranchId') || undefined,
        items: picked.map(c => ({ name: c.description, quantity: Number(c.quantity) || 1, price: Number(c.unitPrice) || 0 })),
        paymentMethod: 'credit',
        amountPaid: 0,
        notes: `Hospital charges for ${customerName || 'patient'}`,
        sourceType: 'hospital_charges',
        sourceId: picked[0].id,
      }) })
      const saleId = sale.id || sale.sale?.id
      if (!saleId) throw new Error('Invoice was created but its reference could not be read.')
      await request('/api/hospital/billing/charges/mark-invoiced', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ saleId, chargeIds: picked.map(c => c.id) }) })
      setNotice(`Invoice ${sale.receiptNo || saleId} created — ${picked.length} charge(s) linked.`)
      setSelectedCharges(new Set()); await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create the invoice.') }
    finally { setSaving(false) }
  }

  const addCharge = async (event: React.FormEvent) => {
    event.preventDefault()
    const ok = await run('/api/hospital/billing/charges', { ...chargeForm, customerId, quantity: Number(chargeForm.quantity) || 1, unitPrice: Number(chargeForm.unitPrice) }, 'POST', 'Charge added.')
    if (ok) setChargeForm({ chargeType: 'other', description: '', quantity: '1', unitPrice: '' })
  }

  const recordPayment = async (event: React.FormEvent) => {
    event.preventDefault()
    const body: Row = { customerId, saleId: paymentDraft.saleId, amount: Number(paymentDraft.amount), paymentMethod: paymentDraft.paymentMethod, reference: paymentDraft.reference || undefined }
    if (paymentDraft.paymentMethod === 'mobile_money') Object.assign(body, { mobileProvider: paymentDraft.mobileProvider, phoneNumber: paymentDraft.phoneNumber, transactionId: paymentDraft.transactionId })
    const ok = await run('/api/receivables/payments', body, 'POST', 'Payment recorded.')
    if (ok) setPaymentDraft({ saleId: '', amount: '', paymentMethod: 'cash', reference: '', mobileProvider: '', phoneNumber: '', transactionId: '' })
  }

  const canInvoice = canAccessFeature('receivables') && hasPermission('canCreateReceivable')
  const canRecordPayment = canAccessFeature('receivables') && hasPermission('canRecordCustomerPayment')
  const canCreateCharges = hasPermission('canCreateHospitalBilling')
  const canEditCharges = hasPermission('canEditHospitalBilling')

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div>
        <p className="text-xs font-semibold uppercase text-emerald-700">Hospital billing</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">{section === 'rules' ? 'Billing Rules' : 'Patient Bills'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{section === 'rules' ? 'Configure fees and automatic charge rules for the hospital.' : 'Review charges, raise customer invoices and record payments.'}</p>
      </div>
    </header>
    {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading billing</div> : section === 'rules' ? (
      <form className="max-w-3xl space-y-5 rounded-md border border-border p-5" onSubmit={saveRules}>
        <div>
          <h2 className="font-semibold">Automatic charges</h2>
          <p className="mt-1 text-sm text-muted-foreground">Charges are added to the patient’s bill automatically. Outstanding charges are invoiced through Receivables — deposits and ward-day rates come from these rules and ward settings.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-medium">Consultation fee<Input type="number" min="0" step="0.01" placeholder="0.00" value={rulesForm.consultationFee ?? ''} onChange={e => setRulesForm({ ...rulesForm, consultationFee: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-medium">Admission fee<Input type="number" min="0" step="0.01" placeholder="0.00" value={rulesForm.admissionFee ?? ''} onChange={e => setRulesForm({ ...rulesForm, admissionFee: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-medium">Admission deposit<Input type="number" min="0" step="0.01" placeholder="0.00" value={rulesForm.admissionDeposit ?? ''} onChange={e => setRulesForm({ ...rulesForm, admissionDeposit: e.target.value })} /></label>
        </div>
        {[
          ['chargeConsultationOnEncounter', 'Charge consultation fee on every encounter'],
          ['requireConsultationPayment', 'Require consultation payment before the visit (advisory flag)'],
          ['requireAdmissionDeposit', 'Require admission deposit before admitting (advisory flag)'],
          ['billWardDaysOnDischarge', 'Bill ward days automatically at discharge'],
          ['autoLabCharges', 'Charge catalog lab tests automatically on order'],
        ].map(([key, label]) => <label key={key} className="flex items-center gap-3 rounded-md border border-border p-3 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={Boolean(rulesForm[key])} onChange={e => setRulesForm({ ...rulesForm, [key]: e.target.checked })} />
          {label}
        </label>)}
        <p className="text-xs text-muted-foreground">Ward-day charges use each ward’s daily rate (set on the Wards &amp; Beds page). Lab test prices come from the Lab Catalog. Advisory flags mark charges as due-up-front on patient bills but do not block clinical workflow.</p>
        {canEditCharges && <Button disabled={saving}>{saving ? 'Saving…' : 'Save billing rules'}</Button>}
      </form>
    ) : (
      <div className="space-y-5">
        <div className="grid gap-5 xl:grid-cols-[minmax(300px,0.7fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <section className="rounded-md border border-border p-4">
              <h2 className="font-semibold">Patient</h2>
              <select className={inputClass + ' mt-3 w-full'} value={customerId} onChange={e => selectPatient(e.target.value)}>
                <option value="">Select a clinic patient…</option>
                {patients.map(p => <option key={p.customerId || p.id} value={p.customerId || p.id}>{p.name} · {p.medicalRecordNo}</option>)}
              </select>
              {!patients.length && <p className="mt-2 text-xs text-muted-foreground">Patient list unavailable — pick a patient from the pending charges below.</p>}
            </section>
            {customerId && <>
              {pendingCharges.length > 0 && <section className="rounded-md border border-border p-4">
                <div className="flex items-center justify-between"><h2 className="font-semibold">Unbilled charges</h2><Badge variant="secondary">{money(pendingTotal)}</Badge></div>
                <div className="mt-3 space-y-2">
                  {pendingCharges.map(c => <label key={c.id} className="flex items-start gap-2 rounded-md border border-border p-2 text-sm">
                    <input type="checkbox" className="mt-1 h-4 w-4" checked={selectedCharges.has(c.id)} onChange={() => toggleCharge(c.id)} />
                    <span className="flex-1"><span className="font-medium">{c.description}</span><span className="block text-xs text-muted-foreground">{CHARGE_TYPES.find(t => t[0] === c.chargeType)?.[1] || c.chargeType}{c.wardName ? ` · ${c.wardName}` : ''} · {Number(c.quantity)} × {money(c.unitPrice)}</span></span>
                    <span className="font-medium">{money(c.amount)}</span>
                  </label>)}
                </div>
                {canInvoice && <Button className="mt-3 w-full" disabled={saving || !selectedCharges.size} onClick={() => void createInvoice()}><FilePlus2 className="mr-2 h-4 w-4" />{selectedCharges.size ? `Create invoice for ${selectedCharges.size} charge(s)` : 'Select charges to invoice'}</Button>}
              </section>}
              {canCreateCharges && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={addCharge}>
                <h2 className="flex items-center gap-2 font-semibold"><Plus className="h-4 w-4" />Add charge</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <select className={inputClass + ' w-full'} value={chargeForm.chargeType} onChange={e => {
                    const chargeType = e.target.value
                    const preset = chargeType === 'consultation' ? rules.consultationFee : chargeType === 'admission_fee' ? rules.admissionFee : chargeType === 'admission_deposit' ? rules.admissionDeposit : null
                    setChargeForm({ ...chargeForm, chargeType, unitPrice: preset !== null && preset !== undefined && preset !== '' ? String(preset) : chargeForm.unitPrice })
                  }}>{CHARGE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  <Input required placeholder="Description" value={chargeForm.description} onChange={e => setChargeForm({ ...chargeForm, description: e.target.value })} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2"><Input type="number" min="0.0001" step="any" placeholder="Quantity" value={chargeForm.quantity} onChange={e => setChargeForm({ ...chargeForm, quantity: e.target.value })} /><Input required type="number" min="0.01" step="0.01" placeholder="Unit price" value={chargeForm.unitPrice} onChange={e => setChargeForm({ ...chargeForm, unitPrice: e.target.value })} /></div>
                <Button variant="outline" className="w-full" disabled={saving}>Add charge</Button>
              </form>}
            </>}
          </div>
          <div className="space-y-5">
            {!customerId && <section className="rounded-md border border-border">
              <div className="border-b border-border px-4 py-3 font-semibold">Pending charges across patients</div>
              <div className="divide-y divide-border">
                {recentCharges.slice(0, 50).map(c => <button key={c.id} type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-muted/40" onClick={() => selectPatient(c.customerId)}>
                  <span><span className="font-medium">{c.patientName}</span><span className="block text-xs text-muted-foreground">{c.description} · {CHARGE_TYPES.find(t => t[0] === c.chargeType)?.[1] || c.chargeType} · {new Date(c.createdAt).toLocaleString()}</span></span>
                  <span className="font-medium">{money(c.amount)}</span>
                </button>)}
                {!recentCharges.length && <p className="p-6 text-center text-sm text-muted-foreground">No pending charges.</p>}
              </div>
            </section>}
            {customerId && <section className="rounded-md border border-border">
              <div className="border-b border-border px-4 py-3 font-semibold">Charge history{customerName ? ` · ${customerName}` : ''}</div>
              <div className="divide-y divide-border">
                {charges.map(c => <article key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div><p className="font-medium">{c.description}</p><p className="text-xs text-muted-foreground">{CHARGE_TYPES.find(t => t[0] === c.chargeType)?.[1] || c.chargeType}{c.wardName ? ` · ${c.wardName}` : ''} · {Number(c.quantity)} × {money(c.unitPrice)} · {new Date(c.createdAt).toLocaleString()}{c.invoiceSaleId ? ` · invoice ${String(c.invoiceSaleId).slice(0, 8)}` : ''}{c.waivedReason ? ` · waived: ${c.waivedReason}` : ''}</p></div>
                  <div className="flex items-center gap-2"><span className="font-medium">{money(c.amount)}</span><Badge variant={c.status === 'pending' ? 'secondary' : c.status === 'invoiced' ? 'default' : 'outline'}>{statusBadge[c.status] || c.status}</Badge>
                    {c.status === 'pending' && canEditCharges && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/billing/charges/${c.id}/waive`, { reason: 'Waived by billing' }, 'POST', 'Charge waived.')}>Waive</Button>}
                  </div>
                </article>)}
                {!charges.length && <p className="p-6 text-center text-sm text-muted-foreground">No charges recorded for this patient.</p>}
              </div>
            </section>}
            {customerId && canInvoice && invoices.length > 0 && <section className="rounded-md border border-border">
              <div className="flex items-center gap-2 border-b border-border px-4 py-3 font-semibold"><Receipt className="h-4 w-4" />Invoices</div>
              <div className="divide-y divide-border">
                {invoices.map(inv => <article key={inv.id} className="p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><p className="font-medium">{inv.receiptNo || inv.invoiceNo || inv.id.slice(0, 8)} · {inv.paymentStatus || inv.status}</p><p className="text-xs text-muted-foreground">{new Date(inv.createdAt).toLocaleString()} · Total {money(inv.total ?? inv.grandTotal)} · Balance {money(inv.balance ?? inv.amountDue)}</p></div>
                    {canRecordPayment && Number(inv.balance ?? inv.amountDue ?? 0) > 0 && <Button type="button" variant="outline" size="sm" onClick={() => setPaymentDraft({ ...paymentDraft, saleId: inv.id, amount: String(inv.balance ?? inv.amountDue ?? '') })}><Wallet className="mr-1 h-3 w-3" />Record payment</Button>}
                  </div>
                  {paymentDraft.saleId === inv.id && <form className="mt-3 grid gap-2 rounded-md bg-muted/40 p-3 sm:grid-cols-[140px_140px_1fr_auto] sm:items-end" onSubmit={recordPayment}>
                    <label className="grid gap-1 text-xs font-medium">Method<select className={inputClass + ' h-9 w-full'} value={paymentDraft.paymentMethod} onChange={e => setPaymentDraft({ ...paymentDraft, paymentMethod: e.target.value })}><option value="cash">Cash</option><option value="mobile_money">Mobile money</option><option value="bank_transfer">Bank transfer</option></select></label>
                    <label className="grid gap-1 text-xs font-medium">Amount<Input type="number" min="0.01" step="0.01" required value={paymentDraft.amount} onChange={e => setPaymentDraft({ ...paymentDraft, amount: e.target.value })} /></label>
                    <label className="grid gap-1 text-xs font-medium">Reference<Input placeholder="Receipt / transaction ref" value={paymentDraft.reference} onChange={e => setPaymentDraft({ ...paymentDraft, reference: e.target.value })} /></label>
                    <div className="flex gap-2"><Button size="sm" disabled={saving}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => setPaymentDraft({ saleId: '', amount: '', paymentMethod: 'cash', reference: '', mobileProvider: '', phoneNumber: '', transactionId: '' })}>Cancel</Button></div>
                    {paymentDraft.paymentMethod === 'mobile_money' && <div className="grid gap-2 sm:col-span-4 sm:grid-cols-3">
                      <Input placeholder="Provider (e.g. MTN)" value={paymentDraft.mobileProvider} onChange={e => setPaymentDraft({ ...paymentDraft, mobileProvider: e.target.value })} />
                      <Input placeholder="Phone number" value={paymentDraft.phoneNumber} onChange={e => setPaymentDraft({ ...paymentDraft, phoneNumber: e.target.value })} />
                      <Input placeholder="Transaction ID" value={paymentDraft.transactionId} onChange={e => setPaymentDraft({ ...paymentDraft, transactionId: e.target.value })} />
                    </div>}
                  </form>}
                </article>)}
              </div>
            </section>}
            {customerId && rules.requireConsultationPayment && <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>Billing rules mark the consultation fee as due before the visit. Check the charge history above and collect via an invoice payment.</span></div>}
          </div>
        </div>
      </div>
    )}
  </main>
}
