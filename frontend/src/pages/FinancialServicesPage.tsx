import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { NavLink, useParams } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { Plus } from 'lucide-react'

type Provider = { id: string; name: string; category: string; country: string }
type RecordRow = { id: string; reference: string; kind: string; businessDate: string; currency: string; amount: string; reportCurrency: string; reportAmount: string; providerName?: string; journalId?: string }
const sections = ['overview', 'providers', 'transactions', 'reports']
const kinds = ['deposit', 'withdrawal', 'transfer', 'bill_payment', 'commission', 'income', 'expense']
const categories = ['bank', 'mobile_money', 'transfer', 'bill_payment', 'other']
const title = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
const today = () => new Date().toLocaleDateString('en-CA')
async function request(path: string, init?: RequestInit) {
  const res = await apiFetch('/api/financial-services' + path, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Unable to complete request.')
  return data
}
const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export default function FinancialServicesPage() {
  const { section = 'overview' } = useParams()
  const [providers, setProviders] = useState<Provider[]>([])
  const [records, setRecords] = useState<RecordRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dialog, setDialog] = useState<'provider' | 'record' | null>(null)
  const [provider, setProvider] = useState({ name: '', category: 'mobile_money', country: 'UG', reference: '' })
  const [record, setRecord] = useState({ reference: '', kind: 'deposit', businessDate: today(), currency: 'UGX', reportCurrency: 'UGX', exchangeRate: '1', rateDate: today(), amount: '', providerId: '', description: '' })
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [p, r] = await Promise.all([request('/providers'), request('/records')])
      setProviders(Array.isArray(p) ? p : [])
      setRecords(Array.isArray(r) ? r : [])
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load records.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  async function save(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      if (dialog === 'provider') await request('/providers', post(provider))
      else await request('/records', post(record))
      setDialog(null)
      setProvider({ name: '', category: 'mobile_money', country: 'UG', reference: '' })
      setRecord(r => ({ ...r, reference: '', amount: '', description: '' }))
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save.') }
    finally { setSaving(false) }
  }
  const totals = new Map<string, number>()
  for (const r of records.filter(r => ['commission', 'income', 'expense'].includes(r.kind))) {
    const key = r.kind + ' ' + r.reportCurrency
    totals.set(key, (totals.get(key) || 0) + Number(r.reportAmount))
  }
  return <main className="space-y-5 p-3 md:p-6">
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold">Financial Services</h1>
      <p className="text-sm text-muted-foreground">Provider and transaction registers for financial service agents.</p>
    </header>
    <nav className="flex flex-wrap gap-2">
      {sections.map(s => <NavLink key={s} to={'/tenant/financial-services/' + s} className={({ isActive }) => cn('rounded-md border px-3 py-2 text-sm', isActive && 'bg-primary text-primary-foreground')}>{title(s)}</NavLink>)}
    </nav>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p>Loading...</p> : <>
      {section === 'overview' && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Card><CardHeader><CardTitle>Providers</CardTitle></CardHeader><CardContent className="text-2xl">{providers.length}</CardContent></Card>
        <Card><CardHeader><CardTitle>Recent records</CardTitle></CardHeader><CardContent className="text-2xl">{records.length}</CardContent></Card>
        {[...totals].map(([key, value]) => <Card key={key}><CardHeader><CardTitle>{title(key)}</CardTitle></CardHeader><CardContent className="text-xl">{value.toLocaleString()}</CardContent></Card>)}
      </div>}
      {section === 'providers' && <section className="space-y-3">
        <Button onClick={() => setDialog('provider')}><Plus className="mr-2 h-4 w-4" />Add provider</Button>
        {providers.length ? providers.map(p => <Card key={p.id}><CardContent className="flex flex-wrap justify-between gap-2 p-4"><strong>{p.name}</strong><span>{title(p.category)} · {p.country}</span></CardContent></Card>) : <p>No providers recorded.</p>}
      </section>}
      {['transactions', 'reports', 'overview'].includes(section) && <section className="space-y-3">
        {section === 'transactions' && <Button onClick={() => setDialog('record')}><Plus className="mr-2 h-4 w-4" />Record transaction</Button>}
        <h2 className="text-lg font-semibold">{section === 'reports' ? 'Register report' : 'Transaction register'}</h2>
        <p className="text-sm text-muted-foreground">Customer transaction principal is not revenue. Register entries are not yet posted to the general ledger. Showing up to 500 records.</p>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr className="border-b">{['Date', 'Reference', 'Type', 'Provider', 'Amount', 'Posting'].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{records.map(r => <tr key={r.id} className="border-b"><td className="p-2">{r.businessDate.slice(0, 10)}</td><td className="p-2">{r.reference}</td><td className="p-2">{title(r.kind)}</td><td className="p-2">{r.providerName || '-'}</td><td className="p-2">{r.currency} {r.amount}</td><td className="p-2">{r.journalId ? 'Posted' : 'Unposted'}</td></tr>)}</tbody>
        </table>{!records.length && <p className="p-2">No records found.</p>}</div>
      </section>}
    </>}
    <Dialog open={dialog !== null} onOpenChange={open => { if (!open && !saving) { setDialog(null); setError('') } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{dialog === 'provider' ? 'Add provider' : 'Record transaction'}</DialogTitle><DialogDescription>Enter the details for this branch.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          {dialog === 'provider' ? <>
            <div><Label>Provider name</Label><Input required value={provider.name} onChange={e => setProvider({ ...provider, name: e.target.value })} /></div>
            <div><Label>Category</Label><select className="w-full rounded-md border bg-background p-2" value={provider.category} onChange={e => setProvider({ ...provider, category: e.target.value })}>{categories.map(c => <option key={c} value={c}>{title(c)}</option>)}</select></div>
            <div><Label>Country code</Label><Input required maxLength={2} value={provider.country} onChange={e => setProvider({ ...provider, country: e.target.value.toUpperCase() })} /></div>
            <div><Label>Provider reference</Label><Input value={provider.reference} onChange={e => setProvider({ ...provider, reference: e.target.value })} /></div>
          </> : <>
            <div><Label>Reference</Label><Input required value={record.reference} onChange={e => setRecord({ ...record, reference: e.target.value })} /></div>
            <div><Label>Type</Label><select className="w-full rounded-md border bg-background p-2" value={record.kind} onChange={e => setRecord({ ...record, kind: e.target.value })}>{kinds.map(k => <option key={k} value={k}>{title(k)}</option>)}</select></div>
            <div><Label>Provider</Label><select className="w-full rounded-md border bg-background p-2" value={record.providerId} onChange={e => setRecord({ ...record, providerId: e.target.value })}><option value="">None</option>{providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            {(['businessDate', 'amount', 'currency', 'reportCurrency', 'exchangeRate', 'rateDate', 'description'] as const).map(k => <div key={k}><Label>{title(k.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()))}</Label><Input required={k !== 'description'} type={k.endsWith('Date') ? 'date' : 'text'} value={record[k]} onChange={e => setRecord({ ...record, [k]: e.target.value })} /></div>)}
          </>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </main>
}
