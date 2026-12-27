import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appConfirm } from '@/lib/appFeedback'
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
const NEXT: Record<string, string[]> = { draft: ['submitted'], submitted: ['approved', 'rejected'], approved: ['partially_paid', 'paid'], partially_paid: ['paid'], rejected: ['appealed'], appealed: ['submitted'], paid: [] }

export default function InsuranceClaimsPage() {
  const { hasPermission } = useJWTAuth()
  const can = (key: string | string[]) => (Array.isArray(key) ? key : [key]).some(hasPermission)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [claims, setClaims] = useState<Row[]>([])
  const [patients, setPatients] = useState<Row[]>([])
  const [encounters, setEncounters] = useState<Row[]>([])
  const [detail, setDetail] = useState<{ claim: Row; items: Row[]; events: Row[] } | null>(null)
  const [form, setForm] = useState({ customerId: '', encounterId: '', insurerName: '', policyNumber: '', memberNumber: '', amount: '', currency: '', notes: '' })
  const [itemForm, setItemForm] = useState({ description: '', quantity: '1', unitPrice: '' })

  const load = useCallback(async () => {
    setLoading(true); setError('')
    const jobs: Promise<void>[] = []
    if (can('canViewInsuranceClaims')) jobs.push(request<any>('/api/hospital/claims').then(d => setClaims(d.claims || [])))
    if (can(['canCreateInsuranceClaims', 'canCreateClinicPatients'])) jobs.push(request<any>('/api/clinic/patients').then(d => setPatients(d.patients || [])).catch(() => {}))
    if (can('canViewClinicEncounters')) jobs.push(request<any>('/api/clinic/encounters').then(d => setEncounters(d.encounters || [])).catch(() => {}))
    const results = await Promise.allSettled(jobs)
    if (results.some(r => r.status === 'rejected')) setError('Some claim records could not be refreshed.')
    setLoading(false)
  }, [hasPermission])

  useEffect(() => { void load() }, [load])

  const openDetail = async (claimId: string) => {
    try { setDetail(await request<any>(`/api/hospital/claims/${claimId}`)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load claim.') }
  }

  const run = async (path: string, body: unknown, method = 'POST', success = 'Saved.') => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      setNotice(success); await load(); if (detail) await openDetail(detail.claim.id); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); return false }
    finally { setSaving(false) }
  }

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div>
        <p className="text-xs font-semibold uppercase text-emerald-700">Revenue cycle</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">Insurance Claims</h1>
        <p className="mt-1 text-sm text-muted-foreground">Claims raised from patient encounters through to settlement.</p>
      </div>
      <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
    </header>
    {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading claims</div> : <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
      <section className="min-w-0 overflow-hidden rounded-md border border-border">
        <div className="border-b border-border px-4 py-3 font-semibold">Claims register</div>
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">Claim</th><th className="p-3">Patient</th><th className="p-3">Insurer</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Created</th></tr></thead>
          <tbody>{claims.map(c => <tr key={c.id} className="cursor-pointer border-t border-border hover:bg-muted/40" onClick={() => void openDetail(c.id)}>
            <td className="p-3 font-medium">{c.claimNo}</td><td className="p-3">{c.patientName}</td><td className="p-3">{c.insurerName}</td>
            <td className="p-3">{Number(c.amount || 0).toLocaleString()} {c.currency || ''}</td>
            <td className="p-3"><Badge variant={c.status === 'paid' ? 'default' : c.status === 'rejected' ? 'destructive' : 'secondary'}>{c.status.replace(/_/g, ' ')}</Badge></td>
            <td className="p-3 text-muted-foreground">{new Date(c.createdAt).toLocaleDateString()}</td>
          </tr>)}
          {!claims.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No insurance claims recorded.</td></tr>}
        </tbody></table></div>
      </section>
      <div className="space-y-4">
        {can('canCreateInsuranceClaims') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={async e => { e.preventDefault(); if (await run('/api/hospital/claims', { ...form, amount: form.amount === '' ? undefined : Number(form.amount), encounterId: form.encounterId || null }, 'POST', 'Claim created.')) setForm({ customerId: '', encounterId: '', insurerName: '', policyNumber: '', memberNumber: '', amount: '', currency: '', notes: '' }) }}>
          <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" />New claim</h2>
          <select required className={inputClass + ' w-full'} value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value, encounterId: '' })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select>
          <select className={inputClass + ' w-full'} value={form.encounterId} onChange={e => setForm({ ...form, encounterId: e.target.value })}><option value="">Link encounter (optional)</option>{encounters.filter(e => e.customerId === form.customerId).map(e => <option key={e.id} value={e.id}>{new Date(e.createdAt).toLocaleDateString()} · {e.chiefComplaint?.slice(0, 40)}</option>)}</select>
          <Input required placeholder="Insurer name" value={form.insurerName} onChange={e => setForm({ ...form, insurerName: e.target.value })} />
          <div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Policy number" value={form.policyNumber} onChange={e => setForm({ ...form, policyNumber: e.target.value })} /><Input placeholder="Member number" value={form.memberNumber} onChange={e => setForm({ ...form, memberNumber: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2"><Input type="number" min="0" step="0.01" placeholder="Amount" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /><Input placeholder="Currency" value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })} /></div>
          <Input placeholder="Notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
          <Button className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />Create claim</Button>
        </form>}
        {detail && <section className="space-y-3 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="font-semibold">{detail.claim.claimNo} · {detail.claim.patientName}</h2>
              <p className="text-sm text-muted-foreground">{detail.claim.insurerName}{detail.claim.policyNumber ? ` · Policy ${detail.claim.policyNumber}` : ''}{detail.claim.memberNumber ? ` · Member ${detail.claim.memberNumber}` : ''}</p></div>
            <Badge variant={detail.claim.status === 'paid' ? 'default' : 'secondary'}>{detail.claim.status.replace(/_/g, ' ')}</Badge>
          </div>
          <p className="text-sm">Claimed amount: <strong>{Number(detail.claim.amount || 0).toLocaleString()} {detail.claim.currency || ''}</strong>{detail.claim.chiefComplaint ? ` · Encounter: ${detail.claim.chiefComplaint}` : ''}</p>
          <div className="space-y-1">{detail.items.map(i => <div key={i.id} className="flex justify-between rounded-md border border-border px-3 py-2 text-sm"><span>{i.description} × {Number(i.quantity)}</span><span>{Number(i.total).toLocaleString()}</span></div>)}{!detail.items.length && <p className="text-sm text-muted-foreground">No claim lines yet.</p>}</div>
          {can('canEditInsuranceClaims') && detail.claim.status !== 'paid' && <form className="flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); if (await run(`/api/hospital/claims/${detail.claim.id}/items`, itemForm, 'POST', 'Claim line added.')) setItemForm({ description: '', quantity: '1', unitPrice: '' }) }}>
            <Input className="min-w-40 flex-1" required placeholder="Service description" value={itemForm.description} onChange={e => setItemForm({ ...itemForm, description: e.target.value })} />
            <Input className="w-20" type="number" min="0" step="any" placeholder="Qty" value={itemForm.quantity} onChange={e => setItemForm({ ...itemForm, quantity: e.target.value })} />
            <Input className="w-28" type="number" min="0" step="0.01" placeholder="Unit price" value={itemForm.unitPrice} onChange={e => setItemForm({ ...itemForm, unitPrice: e.target.value })} />
            <Button type="submit" variant="outline" size="sm" disabled={saving}>Add line</Button>
          </form>}
          {can('canEditInsuranceClaims') && (NEXT[detail.claim.status] || []).length > 0 && <div className="flex flex-wrap gap-2">
            {(NEXT[detail.claim.status] || []).map(s => <Button key={s} type="button" variant="outline" size="sm" disabled={saving} onClick={async () => { if (!await appConfirm(`Mark claim ${detail.claim.claimNo} as ${s.replace(/_/g, ' ')}?`)) return; await run(`/api/hospital/claims/${detail.claim.id}/status`, { status: s }, 'PATCH', `Claim marked ${s.replace(/_/g, ' ')}.`) }}>{s === 'no_show' ? s : `Mark ${s.replace(/_/g, ' ')}`}</Button>)}
          </div>}
          <div className="space-y-1 border-t border-border pt-3">{detail.events.map(e => <p key={e.id} className="text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleString()} · {e.event.replace(/_/g, ' ')}{e.fromStatus ? ` (${e.fromStatus} → ${e.toStatus})` : e.toStatus ? ` → ${e.toStatus}` : ''}{e.userName ? ` · ${e.userName}` : ''}{e.note ? ` · ${e.note}` : ''}</p>)}</div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setDetail(null)}>Close</Button>
        </section>}
      </div>
    </div>}
  </main>
}
