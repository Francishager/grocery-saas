import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, Loader2, Plus, ShieldAlert, ShieldCheck } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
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
const severityBadge: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = { critical: 'destructive', error: 'destructive', severe: 'destructive', life_threatening: 'destructive', warning: 'secondary', moderate: 'secondary', mild: 'outline', info: 'outline' }

export default function ClinicalSafetyPage({ section = 'patient' }: { section?: 'patient' | 'rules' }) {
  const { hasPermission } = useJWTAuth()
  const can = (key: string | string[]) => (Array.isArray(key) ? key : [key]).some(hasPermission)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [patients, setPatients] = useState<Row[]>([])
  const [customerId, setCustomerId] = useState('')
  const [allergies, setAllergies] = useState<Row[]>([])
  const [problems, setProblems] = useState<Row[]>([])
  const [vitals, setVitals] = useState<Row[]>([])
  const [medicines, setMedicines] = useState<Row[]>([])
  const [rules, setRules] = useState<Row[]>([])
  const [allergyForm, setAllergyForm] = useState({ substance: '', reaction: '', severity: 'moderate', notes: '' })
  const [problemForm, setProblemForm] = useState({ label: '', icdCode: '', onsetDate: '', notes: '' })
  const [ruleForm, setRuleForm] = useState({ substanceA: '', substanceB: '', drugClass: '', severity: 'warning', message: '' })
  const [checkProductIds, setCheckProductIds] = useState<string[]>([])
  const [checkResult, setCheckResult] = useState<{ alerts: Row[]; allergyCount: number; activeProblems: number } | null>(null)
  const [checking, setChecking] = useState(false)

  const loadPatient = useCallback(async () => {
    if (!customerId) { setAllergies([]); setProblems([]); setVitals([]); setCheckResult(null); return }
    const jobs: Promise<void>[] = [
      request<any>(`/api/hospital/patients/${customerId}/allergies`).then(d => setAllergies(d.allergies || [])).catch(() => setAllergies([])),
      request<any>(`/api/hospital/patients/${customerId}/problems`).then(d => setProblems(d.problems || [])).catch(() => setProblems([])),
      request<any>(`/api/hospital/patients/${customerId}/vitals`).then(d => setVitals(d.vitals || [])).catch(() => setVitals([])),
    ]
    await Promise.all(jobs)
  }, [customerId])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    const jobs: Promise<void>[] = []
    if (section === 'rules') {
      if (can('canManageClinicalSafety')) jobs.push(request<any>('/api/hospital/safety-rules').then(d => setRules(d.rules || [])).catch(() => {}))
    } else {
      jobs.push(request<any>('/api/clinic/patients').then(d => setPatients(d.patients || [])).catch(() => {}))
      if (can(['canViewClinicPrescriptions', 'canCreateClinicPrescriptions'])) jobs.push(request<any>('/api/clinic/catalogue').then(d => setMedicines(d.medicines || [])).catch(() => {}))
    }
    await Promise.allSettled(jobs)
    setLoading(false)
  }, [hasPermission, section])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadPatient() }, [loadPatient])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  const run = async (path: string, body: unknown, method = 'POST', success = 'Saved.') => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      setNotice(success); await loadPatient(); await load(); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); return false }
    finally { setSaving(false) }
  }

  const runCheck = async () => {
    if (!customerId || !checkProductIds.length) return
    setChecking(true); setCheckResult(null); setError('')
    try { setCheckResult(await request<any>('/api/hospital/prescriptions/safety-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId, productIds: checkProductIds }) })) }
    catch (e) { setError(e instanceof Error ? e.message : 'Safety check failed.') }
    finally { setChecking(false) }
  }

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div>
        <p className="text-xs font-semibold uppercase text-emerald-700">Patient safety</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">{section === 'rules' ? 'Safety Rules' : 'Clinical Safety'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{section === 'rules' ? 'Tenant interaction rules applied by the medication safety check.' : 'Allergies, problem lists, interaction rules and vitals trends.'}</p>
      </div>

    </header>
    {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {section === 'patient' && <>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="grid gap-1 text-sm font-medium">Patient<select className={inputClass + ' w-full'} value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">Select patient…</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select></label>
    </div>
    {!customerId ? <div className="rounded-md border border-border p-8 text-center text-muted-foreground">Select a patient to review their safety record.</div> : loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading safety record</div> : <>
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="rounded-md border border-border p-4">
          <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4 text-red-600" />Allergies</h2>
          <div className="mt-3 space-y-2">{allergies.map(a => <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <div><span className="font-medium">{a.substance}</span>{a.reaction ? <span className="ml-2 text-muted-foreground">{a.reaction}</span> : null}{a.notes ? <p className="text-xs text-muted-foreground">{a.notes}</p> : null}</div>
            <div className="flex items-center gap-2"><Badge variant={severityBadge[a.severity] || 'secondary'}>{a.severity?.replace(/_/g, ' ')}</Badge>{can('canManageClinicalSafety') && <><Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/allergies/${a.id}`, { severity: a.severity === 'severe' ? 'moderate' : 'severe' }, 'PATCH', 'Allergy severity updated.')}>{a.severity === 'severe' ? 'Downgrade' : 'Escalate'}</Button><Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/allergies/${a.id}`, {}, 'DELETE', 'Allergy removed.')}>Remove</Button></>}</div>
          </div>)}{!allergies.length && <p className="text-sm text-muted-foreground">No structured allergies recorded.</p>}</div>
          {can('canManageClinicalSafety') && <form className="mt-4 space-y-2" onSubmit={async e => { e.preventDefault(); if (await run(`/api/hospital/patients/${customerId}/allergies`, allergyForm, 'POST', 'Allergy recorded.')) setAllergyForm({ substance: '', reaction: '', severity: 'moderate', notes: '' }) }}>
            <div className="grid gap-2 sm:grid-cols-2"><Input required placeholder="Substance (e.g. Penicillin)" value={allergyForm.substance} onChange={e => setAllergyForm({ ...allergyForm, substance: e.target.value })} /><select className={inputClass + ' w-full'} value={allergyForm.severity} onChange={e => setAllergyForm({ ...allergyForm, severity: e.target.value })}>{['mild', 'moderate', 'severe', 'life_threatening'].map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></div>
            <Input placeholder="Reaction (e.g. rash, anaphylaxis)" value={allergyForm.reaction} onChange={e => setAllergyForm({ ...allergyForm, reaction: e.target.value })} />
            <Button className="w-full" variant="outline" size="sm" disabled={saving}><Plus className="mr-1 h-3 w-3" />Add allergy</Button>
          </form>}
        </section>
        <section className="rounded-md border border-border p-4">
          <h2 className="font-semibold">Problem list</h2>
          <div className="mt-3 space-y-2">{problems.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <div><span className="font-medium">{p.label}</span>{p.icdCode ? <span className="ml-2 text-xs text-muted-foreground">{p.icdCode}</span> : null}{p.onsetDate ? <p className="text-xs text-muted-foreground">Onset {new Date(p.onsetDate).toLocaleDateString()}{p.resolvedDate ? ` · resolved ${new Date(p.resolvedDate).toLocaleDateString()}` : ''}</p> : null}</div>
            <div className="flex items-center gap-2"><Badge variant={p.status === 'active' ? 'default' : 'secondary'}>{p.status}</Badge>{can('canManageClinicalSafety') && p.status === 'active' && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/problems/${p.id}`, { status: 'resolved' }, 'PATCH', 'Problem resolved.')}>Resolve</Button>}</div>
          </div>)}{!problems.length && <p className="text-sm text-muted-foreground">No problems on the active list.</p>}</div>
          {can('canManageClinicalSafety') && <form className="mt-4 space-y-2" onSubmit={async e => { e.preventDefault(); if (await run(`/api/hospital/patients/${customerId}/problems`, problemForm, 'POST', 'Problem added.')) setProblemForm({ label: '', icdCode: '', onsetDate: '', notes: '' }) }}>
            <div className="grid gap-2 sm:grid-cols-2"><Input required placeholder="Problem / diagnosis" value={problemForm.label} onChange={e => setProblemForm({ ...problemForm, label: e.target.value })} /><Input placeholder="ICD code (e.g. E11)" value={problemForm.icdCode} onChange={e => setProblemForm({ ...problemForm, icdCode: e.target.value })} /></div>
            <Input type="date" aria-label="Onset date" value={problemForm.onsetDate} onChange={e => setProblemForm({ ...problemForm, onsetDate: e.target.value })} />
            <Button className="w-full" variant="outline" size="sm" disabled={saving}><Plus className="mr-1 h-3 w-3" />Add problem</Button>
          </form>}
        </section>
        <section className="rounded-md border border-border p-4 xl:col-span-2">
          <h2 className="flex items-center gap-2 font-semibold"><Activity className="h-4 w-4" />Vitals history</h2>
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-muted-foreground"><tr><th className="p-2">Date</th><th className="p-2">BP</th><th className="p-2">Temp °C</th><th className="p-2">Pulse</th><th className="p-2">RR</th><th className="p-2">SpO₂</th><th className="p-2">Weight kg</th><th className="p-2">Height cm</th></tr></thead>
            <tbody>{vitals.map(v => <tr key={v.id} className="border-t border-border"><td className="p-2">{new Date(v.createdAt).toLocaleString()}</td><td className="p-2">{v.bpSystolic || v.bpDiastolic ? `${v.bpSystolic || '—'}/${v.bpDiastolic || '—'}` : '—'}</td><td className="p-2">{v.temperature ?? '—'}</td><td className="p-2">{v.pulse ?? '—'}</td><td className="p-2">{v.respiratoryRate ?? '—'}</td><td className="p-2">{v.spo2 ?? '—'}</td><td className="p-2">{v.weightKg ?? '—'}</td><td className="p-2">{v.heightCm ?? '—'}</td></tr>)}
            {!vitals.length && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">No vitals recorded yet — capture them on a clinical encounter.</td></tr>}</tbody>
          </table></div>
        </section>
        <section className="rounded-md border border-border p-4 xl:col-span-2">
          <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" />Medication safety check</h2>
          <p className="mt-1 text-xs text-muted-foreground">Pick medicines to check against this patient's allergies, active problems and tenant interaction rules.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {medicines.slice(0, 60).map(m => <label key={m.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"><input type="checkbox" checked={checkProductIds.includes(m.id)} onChange={e => setCheckProductIds(e.target.checked ? [...checkProductIds, m.id] : checkProductIds.filter(x => x !== m.id))} />{m.name}</label>)}
          </div>
          <Button className="mt-3" variant="outline" disabled={checking || !checkProductIds.length} onClick={() => void runCheck()}>{checking ? 'Checking…' : 'Run safety check'}</Button>
          {checkResult && <div className="mt-3 space-y-2">
            {checkResult.alerts.map((a, i) => <div key={i} className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${a.severity === 'critical' || a.severity === 'error' ? 'text-red-600' : 'text-amber-600'}`} />
              <div><Badge variant={severityBadge[a.severity] || 'secondary'} className="mr-2">{a.severity}</Badge>{a.message}{a.detail ? <p className="text-xs text-muted-foreground">{a.detail}</p> : null}</div>
            </div>)}
            {!checkResult.alerts.length && <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">No alerts — selected medicines look safe for this patient's recorded allergies and rules.</p>}
          </div>}
        </section>
      </div>
    </>}
    </>}
    {section === 'rules' && <>
      {loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading safety rules</div> : !can('canManageClinicalSafety') ? <div className="rounded-md border border-border p-8 text-center text-muted-foreground">You do not have permission to manage safety rules.</div> : <section className="max-w-4xl rounded-md border border-border p-4">
          <h2 className="font-semibold">Interaction rules</h2>
          <p className="mt-1 text-xs text-muted-foreground">Tenant-specific rules applied by the safety check. Platform-wide defaults appear alongside these.</p>
          <div className="mt-3 space-y-2">{rules.filter(r => r.tenantId).map(r => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <div><span className="font-medium">{r.substanceA}{r.substanceB ? ` + ${r.substanceB}` : ''}</span>{r.drugClass ? <span className="ml-2 text-xs text-muted-foreground">{r.drugClass}</span> : null}<p className="text-xs text-muted-foreground">{r.message}</p></div>
            <div className="flex items-center gap-2"><Badge variant={severityBadge[r.severity] || 'secondary'}>{r.severity}</Badge><Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/safety-rules/${r.id}`, { isActive: false }, 'PATCH', 'Rule deactivated.')}>Deactivate</Button></div>
          </div>)}{!rules.some(r => r.tenantId) && <p className="text-sm text-muted-foreground">No tenant rules yet.</p>}</div>
          <form className="mt-4 space-y-2" onSubmit={async e => { e.preventDefault(); if (await run('/api/hospital/safety-rules', ruleForm, 'POST', 'Rule created.')) setRuleForm({ substanceA: '', substanceB: '', drugClass: '', severity: 'warning', message: '' }) }}>
            <div className="grid gap-2 sm:grid-cols-3"><Input required placeholder="Substance A" value={ruleForm.substanceA} onChange={e => setRuleForm({ ...ruleForm, substanceA: e.target.value })} /><Input placeholder="Substance B (optional)" value={ruleForm.substanceB} onChange={e => setRuleForm({ ...ruleForm, substanceB: e.target.value })} /><Input placeholder="Drug class" value={ruleForm.drugClass} onChange={e => setRuleForm({ ...ruleForm, drugClass: e.target.value })} /></div>
            <div className="grid gap-2 sm:grid-cols-[160px_1fr_auto]"><select className={inputClass + ' w-full'} value={ruleForm.severity} onChange={e => setRuleForm({ ...ruleForm, severity: e.target.value })}>{['info', 'warning', 'error', 'critical'].map(s => <option key={s} value={s}>{s}</option>)}</select><Input required placeholder="Alert message shown to clinicians" value={ruleForm.message} onChange={e => setRuleForm({ ...ruleForm, message: e.target.value })} /><Button type="submit" variant="outline" size="sm" disabled={saving}><Plus className="mr-1 h-3 w-3" />Add rule</Button></div>
          </form>
      </section>}
    </>}
  </main>
}
