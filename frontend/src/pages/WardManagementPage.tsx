import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BedDouble, Building2, Loader2, Plus, Receipt, UserPlus } from 'lucide-react'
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
const statusBadge: Record<string, string> = { available: 'Available', occupied: 'Occupied', maintenance: 'Maintenance', reserved: 'Reserved' }

export default function WardManagementPage({ section = 'wards' }: { section?: 'wards' | 'admissions' }) {
  const { hasPermission } = useJWTAuth()
  const can = (key: string | string[]) => (Array.isArray(key) ? key : [key]).some(hasPermission)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [overview, setOverview] = useState<{ wards: Row[]; totals: Row } | null>(null)
  const [wards, setWards] = useState<Row[]>([])
  const [admissions, setAdmissions] = useState<Row[]>([])
  const [patients, setPatients] = useState<Row[]>([])
  const [wardForm, setWardForm] = useState({ name: '', wardType: '', description: '', dayRate: '' })
  const [bedDrafts, setBedDrafts] = useState<Record<string, string>>({})
  const [admitForm, setAdmitForm] = useState({ customerId: '', wardId: '', bedId: '', consultantName: '', diagnosis: '', notes: '' })
  const [transferDraft, setTransferDraft] = useState<Record<string, { wardId: string; bedId: string; note: string }>>({})

  const load = useCallback(async () => {
    setLoading(true); setError('')
    const jobs: Promise<void>[] = []
    const canSeeWards = can('canViewWards') || (section === 'admissions' && can(['canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions']))
    if (canSeeWards) {
      jobs.push(request<any>('/api/hospital/wards').then(d => setWards(d.wards || [])))
      if (section === 'wards') jobs.push(request<any>('/api/hospital/wards/overview').then(d => setOverview(d)))
    }
    if (section === 'admissions') {
      if (can('canViewAdmissions')) jobs.push(request<any>('/api/hospital/admissions').then(d => setAdmissions(d.admissions || [])))
      if (can(['canCreateAdmissions', 'canViewAdmissions'])) jobs.push(request<any>('/api/clinic/patients').then(d => setPatients(d.patients || [])).catch(() => {}))
    }
    const results = await Promise.allSettled(jobs)
    if (results.some(r => r.status === 'rejected')) setError('Some ward records could not be refreshed.')
    setLoading(false)
  }, [hasPermission, section])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  const run = async (path: string, body: unknown, method = 'POST', success = 'Saved.') => {
    setSaving(true); setError(''); setNotice('')
    try {
      await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      setNotice(success); await load(); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); return false }
    finally { setSaving(false) }
  }

  const availableBeds = wards.flatMap(w => (w.beds || []).filter((b: Row) => b.status === 'available' && b.isActive).map((b: Row) => ({ ...b, wardId: w.id, wardName: w.name })))
  const wardBeds = (wardId: string) => (wards.find(w => w.id === wardId)?.beds || []).filter((b: Row) => b.isActive)

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div>
        <p className="text-xs font-semibold uppercase text-emerald-700">Inpatient care</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">{section === 'wards' ? 'Wards & Beds' : 'Admissions'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{section === 'wards' ? 'Bed occupancy and ward configuration.' : 'Admit, transfer and discharge inpatients.'}</p>
      </div>

    </header>
    {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {loading ? <div className="flex min-h-48 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading wards</div> : <>
      {overview && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[['Total beds', overview.totals?.beds || 0], ['Occupied', overview.totals?.occupied || 0], ['Available', overview.totals?.available || 0], ['Active admissions', overview.totals?.admissions || 0]].map(([label, value]) =>
          <div key={label as string} className="rounded-md border border-border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold text-foreground">{value}</p></div>)}
      </section>}
      {section === 'wards' && <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        <div className="space-y-4">
          {can('canViewWards') && wards.map(ward => {
            const beds = wardBeds(ward.id)
            const occupied = beds.filter(b => b.status === 'occupied').length
            return <section key={ward.id} className="rounded-md border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h2 className="font-semibold text-foreground">{ward.name}{ward.wardType ? <span className="ml-2 text-xs font-normal text-muted-foreground">{ward.wardType}</span> : null}</h2>
                  <p className="text-xs text-muted-foreground">{beds.length} beds · {occupied} occupied{ward.dayRate ? ` · ${Number(ward.dayRate).toLocaleString()}/day` : ''}{ward.description ? ` · ${ward.description}` : ''}</p></div>
                <Badge variant={occupied ? 'default' : 'secondary'}>{beds.length ? `${Math.round((occupied / beds.length) * 100)}% full` : 'No beds'}</Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {beds.map(bed => <div key={bed.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                  <BedDouble className="h-4 w-4 text-muted-foreground" />
                  <span className="font-medium">{bed.label}</span>
                  {bed.bedType && <span className="text-xs text-muted-foreground">{bed.bedType}</span>}
                  <Badge variant="secondary" className="text-[10px]">{statusBadge[bed.status] || bed.status}</Badge>
                  {can('canEditWards') && bed.status !== 'occupied' && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/beds/${bed.id}`, { status: bed.status === 'maintenance' ? 'available' : 'maintenance' }, 'PATCH', bed.status === 'maintenance' ? 'Bed returned to service.' : 'Bed marked for maintenance.')}>{bed.status === 'maintenance' ? 'Release' : 'Maintenance'}</Button>}
                  {can('canEditWards') && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void run(`/api/hospital/beds/${bed.id}`, {}, 'DELETE', 'Bed removed.')}>Remove</Button>}
                </div>)}
                {!beds.length && <p className="text-sm text-muted-foreground">No beds configured yet.</p>}
              </div>
              {can('canEditWards') && <div className="mt-3 flex flex-wrap items-center gap-2">
                <Input className="h-9 w-36" type="number" min="0" step="0.01" placeholder="Daily bed rate" defaultValue={ward.dayRate ?? ''} onBlur={async e => { const value = e.target.value === '' ? null : Number(e.target.value); if (value !== null && !Number.isFinite(value)) return; const current = ward.dayRate === null || ward.dayRate === undefined || ward.dayRate === '' ? null : Number(ward.dayRate); if (value !== current) await run(`/api/hospital/wards/${ward.id}`, { dayRate: value }, 'PATCH', 'Ward rate updated.') }} />
                <span className="text-xs text-muted-foreground">per day · billed at discharge</span>
              </div>}
              {can('canEditWards') && <div className="mt-3 flex gap-2">
                <Input className="h-9 max-w-40" placeholder="Bed label (e.g. A1)" value={bedDrafts[ward.id] || ''} onChange={e => setBedDrafts({ ...bedDrafts, [ward.id]: e.target.value })} />
                <Button type="button" variant="outline" size="sm" disabled={saving || !bedDrafts[ward.id]?.trim()} onClick={async () => { if (await run(`/api/hospital/wards/${ward.id}/beds`, { label: bedDrafts[ward.id] }, 'POST', 'Bed added.')) setBedDrafts({ ...bedDrafts, [ward.id]: '' }) }}><Plus className="mr-1 h-3 w-3" />Add bed</Button>
              </div>}
            </section>
          })}
          {!wards.length && <div className="rounded-md border border-border p-8 text-center text-muted-foreground">No wards configured. Create one to start admitting patients.</div>}
        </div>
        <div className="space-y-4">
          {can('canCreateWards') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={async e => { e.preventDefault(); if (await run('/api/hospital/wards', { ...wardForm, dayRate: wardForm.dayRate === '' ? null : Number(wardForm.dayRate) }, 'POST', 'Ward created.')) setWardForm({ name: '', wardType: '', description: '', dayRate: '' }) }}>
            <h2 className="flex items-center gap-2 font-semibold"><Building2 className="h-4 w-4" />New ward</h2>
            <Input required placeholder="Ward name (e.g. General Ward)" value={wardForm.name} onChange={e => setWardForm({ ...wardForm, name: e.target.value })} />
            <div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Type (e.g. General, ICU, Maternity)" value={wardForm.wardType} onChange={e => setWardForm({ ...wardForm, wardType: e.target.value })} /><Input placeholder="Description" value={wardForm.description} onChange={e => setWardForm({ ...wardForm, description: e.target.value })} /></div>
            <Input type="number" min="0" step="0.01" placeholder="Daily bed rate (charged at discharge)" value={wardForm.dayRate} onChange={e => setWardForm({ ...wardForm, dayRate: e.target.value })} />
            <Button className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />Create ward</Button>
          </form>}
        </div>
      </div>}
      {section === 'admissions' && <div className="grid gap-5 xl:grid-cols-[minmax(340px,0.8fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {can('canCreateAdmissions') && <form className="space-y-3 rounded-md border border-border p-4" onSubmit={async e => { e.preventDefault(); if (await run('/api/hospital/admissions', admitForm, 'POST', 'Patient admitted.')) setAdmitForm({ customerId: '', wardId: '', bedId: '', consultantName: '', diagnosis: '', notes: '' }) }}>
            <h2 className="flex items-center gap-2 font-semibold"><UserPlus className="h-4 w-4" />Admit patient</h2>
            <select required className={inputClass + ' w-full'} value={admitForm.customerId} onChange={e => setAdmitForm({ ...admitForm, customerId: e.target.value })}><option value="">Select patient</option>{patients.map(p => <option key={p.customerId} value={p.customerId}>{p.name} · {p.medicalRecordNo}</option>)}</select>
            <div className="grid gap-3 sm:grid-cols-2">
              <select required className={inputClass + ' w-full'} value={admitForm.wardId} onChange={e => setAdmitForm({ ...admitForm, wardId: e.target.value, bedId: '' })}><option value="">Ward</option>{wards.filter(w => w.isActive).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
              <select required className={inputClass + ' w-full'} value={admitForm.bedId} onChange={e => setAdmitForm({ ...admitForm, bedId: e.target.value })}><option value="">Available bed</option>{wardBeds(admitForm.wardId).filter(b => b.status === 'available').map(b => <option key={b.id} value={b.id}>{b.label}{b.bedType ? ` · ${b.bedType}` : ''}</option>)}</select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2"><Input placeholder="Consultant" value={admitForm.consultantName} onChange={e => setAdmitForm({ ...admitForm, consultantName: e.target.value })} /><Input placeholder="Admission diagnosis" value={admitForm.diagnosis} onChange={e => setAdmitForm({ ...admitForm, diagnosis: e.target.value })} /></div>
            <Input placeholder="Notes" value={admitForm.notes} onChange={e => setAdmitForm({ ...admitForm, notes: e.target.value })} />
            <Button className="w-full" disabled={saving || !availableBeds.length}><UserPlus className="mr-2 h-4 w-4" />Admit</Button>
          </form>}
        </div>
        <div className="space-y-4">
          {can('canViewAdmissions') && <section className="rounded-md border border-border">
            <div className="border-b border-border px-4 py-3 font-semibold">Admissions</div>
            <div className="divide-y divide-border">
              {admissions.map(a => {
                const draft = transferDraft[a.id] || { wardId: '', bedId: '', note: '' }
                const targetBeds = wardBeds(draft.wardId).filter(b => b.status === 'available' && b.id !== a.bedId)
                return <article key={a.id} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><p className="font-medium">{a.patientName} <span className="font-normal text-muted-foreground">· {a.medicalRecordNo}</span></p>
                      <p className="mt-1 text-sm text-muted-foreground">{a.wardName} · Bed {a.bedLabel} · admitted {new Date(a.admittedAt).toLocaleString()}{a.consultantName ? ` · ${a.consultantName}` : ''}</p>
                      {a.diagnosis && <p className="mt-1 text-xs text-muted-foreground">Dx: {a.diagnosis}</p>}</div>
                    <div className="flex items-center gap-2">
                      <Badge variant={a.status === 'admitted' ? 'default' : 'secondary'}>{a.status}</Badge>
                      {Number(a.pendingCharges || 0) > 0 && <Link to={`/tenant/clinic/billing?customerId=${a.customerId}`} className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"><Receipt className="h-3 w-3" />{Number(a.pendingCharges).toLocaleString()} pending</Link>}
                    </div>
                  </div>
                  {a.status === 'admitted' && can('canEditAdmissions') && <div className="mt-3 space-y-2 rounded-md bg-muted/40 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select className={inputClass + ' h-9 flex-1 min-w-36'} value={draft.wardId} onChange={e => setTransferDraft({ ...transferDraft, [a.id]: { ...draft, wardId: e.target.value, bedId: '' } })}><option value="">Transfer to ward…</option>{wards.filter(w => w.isActive && w.id !== a.wardId).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                      {draft.wardId && <select className={inputClass + ' h-9 flex-1 min-w-36'} value={draft.bedId} onChange={e => setTransferDraft({ ...transferDraft, [a.id]: { ...draft, bedId: e.target.value } })}><option value="">Available bed…</option>{targetBeds.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {draft.wardId && draft.bedId && <Button type="button" variant="outline" size="sm" disabled={saving} onClick={async () => { if (await run(`/api/hospital/admissions/${a.id}/transfer`, { toWardId: draft.wardId, toBedId: draft.bedId, note: draft.note }, 'POST', 'Patient transferred.')) setTransferDraft({ ...transferDraft, [a.id]: { wardId: '', bedId: '', note: '' } }) }}>Transfer</Button>}
                      <Button type="button" variant="outline" size="sm" disabled={saving} onClick={async () => { if (!await appConfirm(`Discharge ${a.patientName} and free bed ${a.bedLabel}?`)) return; await run(`/api/hospital/admissions/${a.id}/discharge`, {}, 'POST', 'Patient discharged.') }}>Discharge</Button>
                    </div>
                  </div>}
                  {a.status === 'discharged' && <p className="mt-2 text-xs text-muted-foreground">Discharged {a.dischargedAt ? new Date(a.dischargedAt).toLocaleString() : ''}{a.notes ? ` · ${a.notes}` : ''}</p>}
                </article>
              })}
              {!admissions.length && <p className="p-6 text-center text-sm text-muted-foreground">No admissions recorded.</p>}
            </div>
          </section>}
        </div>
      </div>}
    </>}
  </main>
}
