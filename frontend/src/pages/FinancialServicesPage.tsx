import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn, formatCurrency } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import {
  Plus, Wallet, TrendingUp, TrendingDown, Landmark,
  CheckCircle2, Clock, AlertTriangle, Search,
} from 'lucide-react'

type Provider = { id: string; name: string; category: string; country: string; reference?: string | null; notes?: string | null; active?: boolean; commissionType?: string | null; commissionValue?: string | null; chargeType?: string | null; chargeValue?: string | null }
type Customer = { id: string; name: string; phone?: string | null; email?: string | null; idNumber?: string | null; currency: string; walletBalance: string; active?: boolean; transactionCount?: number }
type Reconciliation = { id: string; providerName: string; periodStart: string; periodEnd: string; registerTotal: string; statementTotal: string; difference: string; status: string; notes?: string | null; createdAt: string }
type RecordRow = {
  id: string; reference: string; kind: string; businessDate: string; currency: string
  amount: string; reportCurrency: string; reportAmount: string; exchangeRate: string
  providerName?: string; providerId?: string; description?: string | null; journalId?: string | null
  postingStatus?: string; postedAt?: string | null; createdAt?: string
}

const VALID_SECTIONS = new Set(['overview', 'providers', 'transactions', 'customers', 'reconciliation'])

const KIND_LABELS: Record<string, string> = {
  deposit: 'Cash Deposit',
  withdrawal: 'Cash Withdrawal',
  transfer: 'Wallet Transfer',
  bill_payment: 'Bill Payment',
  commission: 'Commission',
  income: 'Other Income',
  expense: 'Expense',
}
const KIND_HINTS: Record<string, string> = {
  deposit: 'Customer gives cash — you credit their wallet/float',
  withdrawal: 'Customer redeems float for cash',
  transfer: 'Move money between your own wallets/providers',
  bill_payment: 'Pay a bill on a customer\u2019s behalf',
  commission: 'Commission earned from the provider',
  income: 'Other money earned',
  expense: 'Operating cost paid from float',
}
const CUSTOMER_FUNDS_KINDS = new Set(['deposit', 'withdrawal', 'bill_payment'])
// Expenses are recorded through Accounting → Expenses so they post through the
// standard expense journal; the register only accepts agent-banking movements.
const RECORD_KIND_OPTIONS = Object.entries(KIND_LABELS).filter(([k]) => k !== 'expense')
const title = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
const today = () => new Date().toLocaleDateString('en-CA')
const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

function selectedBranchId(): string | null {
  const id = localStorage.getItem('selectedBranchId')
  return id && id !== 'all' ? id : null
}

async function request(path: string, init?: RequestInit) {
  const branchId = selectedBranchId()
  const method = (init?.method || 'GET').toUpperCase()
  let url = '/api/financial-services' + path
  if (method === 'GET' && branchId) url += (path.includes('?') ? '&' : '?') + 'branchId=' + encodeURIComponent(branchId)
  const res = await apiFetch(url, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Unable to complete request.')
  return data
}
const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, branchId: selectedBranchId() || undefined }) })
const patch = (body: object) => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, branchId: selectedBranchId() || undefined }) })

function kindBadge(kind: string) {
  const styles: Record<string, string> = {
    deposit: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
    withdrawal: 'bg-amber-500/10 text-amber-600 border-amber-500/20',
    transfer: 'bg-sky-500/10 text-sky-600 border-sky-500/20',
    bill_payment: 'bg-violet-500/10 text-violet-600 border-violet-500/20',
    commission: 'bg-green-500/10 text-green-600 border-green-500/20',
    income: 'bg-teal-500/10 text-teal-600 border-teal-500/20',
    expense: 'bg-rose-500/10 text-rose-600 border-rose-500/20',
  }
  return <Badge variant="outline" className={cn('font-medium', styles[kind] || '')}>{KIND_LABELS[kind] || title(kind)}</Badge>
}

function postingBadge(status?: string) {
  if (status === 'posted') return <Badge className="bg-emerald-600 hover:bg-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" />Posted</Badge>
  if (status === 'not_applicable') return <Badge variant="secondary"><Clock className="mr-1 h-3 w-3" />Internal</Badge>
  return <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-600"><Clock className="mr-1 h-3 w-3" />Unposted</Badge>
}

export default function FinancialServicesPage() {
  const { section: rawSection } = useParams()
  const section = VALID_SECTIONS.has(rawSection || '') ? rawSection! : 'overview'
  const { hasPermission } = useAuth()
  const { toast } = useToast()
  const canCreateProvider = hasPermission('canCreateFinancialProvider')
  const canCreateRecord = hasPermission('canCreateFinancialServiceRecord')
  const canManageAccounts = hasPermission('canManageFinancialServicesAccounts')

  const [providers, setProviders] = useState<Provider[]>([])
  const [records, setRecords] = useState<RecordRow[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([])
  const [overview, setOverview] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [postingAll, setPostingAll] = useState(false)
  const [dialog, setDialog] = useState<'provider' | 'record' | 'customer' | null>(null)
  const [viewCustomer, setViewCustomer] = useState<Customer | null>(null)
  const [customerTxns, setCustomerTxns] = useState<RecordRow[]>([])
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [provider, setProvider] = useState({ name: '', category: 'mobile_money', country: 'UG', reference: '', notes: '', commissionType: 'none', commissionValue: '', chargeType: 'none', chargeValue: '' })
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', idNumber: '', currency: 'UGX', notes: '' })
  const [recon, setRecon] = useState({ providerId: '', periodStart: '', periodEnd: '', statementTotal: '', notes: '' })
  const [record, setRecord] = useState({ reference: '', kind: 'deposit', businessDate: today(), currency: 'UGX', reportCurrency: 'UGX', exchangeRate: '1', rateDate: today(), amount: '', providerId: '', customerId: '', description: '' })
  const [filters, setFilters] = useState({ q: '', kind: 'all', providerId: 'all', status: 'all' })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [p, r, o, c] = await Promise.all([
        request('/providers'),
        request('/records'),
        request('/overview'),
        request('/customers'),
      ])
      setProviders(Array.isArray(p) ? p : [])
      setRecords(Array.isArray(r) ? r : [])
      setOverview(o || null)
      setCustomers(Array.isArray(c) ? c : [])
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load records.') }
    finally { setLoading(false) }
  }, [])

  const loadReconciliations = useCallback(async () => {
    try { setReconciliations(await request('/reconciliations') || []) } catch { setReconciliations([]) }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (section === 'reconciliation') void loadReconciliations() }, [section, loadReconciliations])

  function openProviderDialog(p?: Provider) {
    setEditingProvider(p || null)
    setProvider(p ? {
      name: p.name, category: p.category, country: p.country, reference: p.reference || '', notes: p.notes || '',
      commissionType: p.commissionType || 'none', commissionValue: p.commissionValue || '',
      chargeType: p.chargeType || 'none', chargeValue: p.chargeValue || '',
    } : { name: '', category: 'mobile_money', country: 'UG', reference: '', notes: '', commissionType: 'none', commissionValue: '', chargeType: 'none', chargeValue: '' })
    setDialog('provider')
  }

  function openCustomerDialog(c?: Customer) {
    setEditingCustomer(c || null)
    setCustomer(c ? { name: c.name, phone: c.phone || '', email: c.email || '', idNumber: c.idNumber || '', currency: c.currency, notes: '' } : { name: '', phone: '', email: '', idNumber: '', currency: 'UGX', notes: '' })
    setDialog('customer')
  }

  async function viewCustomerTransactions(c: Customer) {
    setViewCustomer(c)
    setCustomerTxns([])
    try { setCustomerTxns(await request(`/customers/${c.id}/transactions`) || []) } catch { setCustomerTxns([]) }
  }

  async function saveProvider(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const body = {
        ...provider,
        commissionType: provider.commissionType === 'none' ? null : provider.commissionType,
        commissionValue: provider.commissionType === 'none' ? null : provider.commissionValue,
        chargeType: provider.chargeType === 'none' ? null : provider.chargeType,
        chargeValue: provider.chargeType === 'none' ? null : provider.chargeValue,
      }
      if (editingProvider) await request(`/providers/${editingProvider.id}`, patch(body))
      else await request('/providers', post(body))
      setDialog(null)
      setEditingProvider(null)
      await load()
      toast({ title: editingProvider ? 'Provider updated' : 'Provider added' })
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.') }
    finally { setSaving(false) }
  }

  async function saveCustomer(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      if (editingCustomer) await request(`/customers/${editingCustomer.id}`, patch(customer))
      else await request('/customers', post(customer))
      setDialog(null)
      setEditingCustomer(null)
      await load()
      toast({ title: editingCustomer ? 'Customer updated' : 'Customer added' })
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.') }
    finally { setSaving(false) }
  }

  async function saveReconciliation(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await request('/reconciliations', post(recon))
      toast({ title: result.status === 'matched' ? 'Reconciliation matched' : 'Variance found', description: `Register ${result.registerTotal} vs statement — difference ${result.difference}` })
      setRecon({ providerId: '', periodStart: '', periodEnd: '', statementTotal: '', notes: '' })
      await loadReconciliations()
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save reconciliation.') }
    finally { setSaving(false) }
  }

  async function saveRecord(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await request('/records', post({
        ...record,
        providerId: record.providerId || undefined,
        customerId: record.customerId || undefined,
        exchangeRate: record.currency === record.reportCurrency ? '1' : record.exchangeRate,
        rateDate: record.currency === record.reportCurrency ? record.businessDate : record.rateDate,
      }))
      setDialog(null)
      setRecord(r => ({ ...r, reference: '', amount: '', description: '', customerId: '' }))
      await load()
      toast({
        title: 'Transaction recorded',
        description: result?.postingStatus === 'posted' ? 'Posted to the ledger automatically.' : result?.postingStatus === 'not_applicable' ? 'Internal transfer — not posted to the ledger.' : 'Saved — pending ledger posting.',
      })
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.') }
    finally { setSaving(false) }
  }

  async function postRecord(id: string) {
    try {
      await request(`/records/${id}/post`, post({}))
      await load()
      toast({ title: 'Posted to ledger' })
    } catch (e) { toast({ variant: 'destructive', title: 'Post failed', description: e instanceof Error ? e.message : undefined }) }
  }

  async function postAllPending() {
    setPostingAll(true)
    try {
      const result = await request('/records/post-pending', post({}))
      await load()
      toast({
        title: `Posted ${result.posted} record${result.posted === 1 ? '' : 's'}`,
        description: result.failed ? `${result.failed} could not be posted — check account mappings.` : undefined,
        variant: result.failed ? 'destructive' : undefined,
      })
    } catch (e) { toast({ variant: 'destructive', title: 'Bulk post failed', description: e instanceof Error ? e.message : undefined }) }
    finally { setPostingAll(false) }
  }

  const filteredRecords = useMemo(() => records.filter(r => {
    if (filters.kind !== 'all' && r.kind !== filters.kind) return false
    if (filters.providerId !== 'all' && r.providerId !== filters.providerId) return false
    if (filters.status !== 'all' && (r.postingStatus || 'unposted') !== filters.status) return false
    if (filters.q) {
      const q = filters.q.toLowerCase()
      if (![r.reference, r.description, r.providerName].some(v => (v || '').toLowerCase().includes(q))) return false
    }
    return true
  }), [records, filters])

  const pendingCount = records.filter(r => r.postingStatus === 'unposted').length

  const titles: Record<string, { title: string; subtitle: string }> = {
    overview: { title: 'Financial Services', subtitle: 'Agent banking & mobile money — float, commissions and ledger posting' },
    providers: { title: 'Providers', subtitle: 'Banks, mobile money operators and agent networks you work with' },
    transactions: { title: 'Transactions', subtitle: 'Every agent banking movement, in transaction and reporting currency' },
    customers: { title: 'Customers', subtitle: 'Customer wallets — deposits credit float, withdrawals and bill payments debit it' },
    reconciliation: { title: 'Reconciliation', subtitle: 'Match register activity against provider statements' },
  }
  const heading = titles[section]

  return (
    <div className="space-y-5 p-3 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{heading.title}</h1>
          <p className="text-sm text-muted-foreground">{heading.subtitle}</p>
        </div>
        {section === 'transactions' && canCreateRecord && <Button size="sm" onClick={() => setDialog('record')}><Plus className="mr-1.5 h-4 w-4" />New Transaction</Button>}
      </header>

      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}

      {loading && !overview ? <div className="flex h-48 items-center justify-center text-muted-foreground">Loading…</div> : <>
        {section === 'overview' && <OverviewSection overview={overview} pendingCount={pendingCount} records={filteredRecords.slice(0, 8)} canManageAccounts={canManageAccounts} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={postRecord} />}
        {section === 'providers' && <ProvidersSection providers={providers} canCreate={canCreateProvider} onAdd={() => openProviderDialog()} onEdit={openProviderDialog} />}
        {section === 'transactions' && <TransactionsSection records={filteredRecords} providers={providers} filters={filters} setFilters={setFilters} pendingCount={pendingCount} canManageAccounts={canManageAccounts} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={postRecord} />}
        {section === 'customers' && <CustomersSection customers={customers} canCreate={canCreateRecord} onAdd={() => openCustomerDialog()} onEdit={openCustomerDialog} onView={viewCustomerTransactions} />}
        {section === 'reconciliation' && <ReconciliationSection reconciliations={reconciliations} providers={providers} recon={recon} setRecon={setRecon} saving={saving} canManage={canManageAccounts} onSave={saveReconciliation} />}
      </>}

      <Dialog open={dialog === 'provider'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editingProvider ? 'Edit Provider' : 'Add Provider'}</DialogTitle><DialogDescription>Register a bank, mobile money operator or agent-network provider.</DialogDescription></DialogHeader>
          <form onSubmit={saveProvider} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="pname">Provider name</Label><Input id="pname" required value={provider.name} onChange={e => setProvider(p => ({ ...p, name: e.target.value }))} placeholder="MTN Mobile Money" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Category</Label>
                <Select value={provider.category} onValueChange={v => setProvider(p => ({ ...p, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{['bank', 'mobile_money', 'transfer', 'bill_payment', 'other'].map(c => <SelectItem key={c} value={c}>{title(c)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="pcountry">Country code</Label><Input id="pcountry" required maxLength={2} value={provider.country} onChange={e => setProvider(p => ({ ...p, country: e.target.value.toUpperCase() }))} placeholder="UG" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Commission</Label>
                <div className="flex gap-2">
                  <Select value={provider.commissionType} onValueChange={v => setProvider(p => ({ ...p, commissionType: v }))}>
                    <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">None</SelectItem><SelectItem value="percent">%</SelectItem><SelectItem value="fixed">Fixed</SelectItem></SelectContent>
                  </Select>
                  <Input type="number" min="0" step="any" disabled={provider.commissionType === 'none'} value={provider.commissionValue} onChange={e => setProvider(p => ({ ...p, commissionValue: e.target.value }))} placeholder={provider.commissionType === 'percent' ? 'e.g. 1.5' : 'Amount'} />
                </div>
              </div>
              <div className="space-y-1.5"><Label>Customer charge</Label>
                <div className="flex gap-2">
                  <Select value={provider.chargeType} onValueChange={v => setProvider(p => ({ ...p, chargeType: v }))}>
                    <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">None</SelectItem><SelectItem value="percent">%</SelectItem><SelectItem value="fixed">Fixed</SelectItem></SelectContent>
                  </Select>
                  <Input type="number" min="0" step="any" disabled={provider.chargeType === 'none'} value={provider.chargeValue} onChange={e => setProvider(p => ({ ...p, chargeValue: e.target.value }))} placeholder={provider.chargeType === 'percent' ? 'e.g. 1' : 'Amount'} />
                </div>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Commission is what the provider pays you; charge is the fee added to customer transactions. Both apply to deposits, withdrawals and bill payments.</p>
            <div className="space-y-1.5"><Label htmlFor="pref">Reference / agent ID (optional)</Label><Input id="pref" value={provider.reference} onChange={e => setProvider(p => ({ ...p, reference: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="pnotes">Notes (optional)</Label><Input id="pnotes" value={provider.notes} onChange={e => setProvider(p => ({ ...p, notes: e.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingProvider ? 'Save changes' : 'Add provider'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'customer'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingCustomer ? 'Edit Customer' : 'Add Customer'}</DialogTitle><DialogDescription>Customer wallet for agent banking — deposits credit it, withdrawals and bill payments debit it.</DialogDescription></DialogHeader>
          <form onSubmit={saveCustomer} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="cname">Full name *</Label><Input id="cname" required value={customer.name} onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))} placeholder="Customer name" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="cphone">Phone</Label><Input id="cphone" value={customer.phone} onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))} placeholder="+256…" /></div>
              <div className="space-y-1.5"><Label htmlFor="ccurrency">Wallet currency</Label><Input id="ccurrency" maxLength={3} value={customer.currency} onChange={e => setCustomer(c => ({ ...c, currency: e.target.value.toUpperCase() }))} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="cidnum">ID number</Label><Input id="cidnum" value={customer.idNumber} onChange={e => setCustomer(c => ({ ...c, idNumber: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label htmlFor="cemail">Email</Label><Input id="cemail" type="email" value={customer.email} onChange={e => setCustomer(c => ({ ...c, email: e.target.value }))} /></div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="cnotes">Notes (optional)</Label><Input id="cnotes" value={customer.notes} onChange={e => setCustomer(c => ({ ...c, notes: e.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingCustomer ? 'Save changes' : 'Add customer'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(viewCustomer)} onOpenChange={o => !o && setViewCustomer(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{viewCustomer?.name} — Wallet</DialogTitle><DialogDescription>Balance {viewCustomer ? formatCurrency(Number(viewCustomer.walletBalance), viewCustomer.currency) : ''} · recent transactions</DialogDescription></DialogHeader>
          <RecordsTable records={customerTxns} showPosting={false} />
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'record'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Transaction</DialogTitle><DialogDescription>{KIND_HINTS[record.kind]}</DialogDescription></DialogHeader>
          <form onSubmit={saveRecord} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Type</Label>
                <Select value={record.kind} onValueChange={v => setRecord(r => ({ ...r, kind: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{RECORD_KIND_OPTIONS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Provider</Label>
                <Select value={record.providerId || 'none'} onValueChange={v => setRecord(r => ({ ...r, providerId: v === 'none' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="Select provider" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No provider</SelectItem>{providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            {CUSTOMER_FUNDS_KINDS.has(record.kind) && (
              <div className="space-y-1.5"><Label>Customer wallet</Label>
                <Select value={record.customerId || 'none'} onValueChange={v => setRecord(r => ({ ...r, customerId: v === 'none' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="Select customer (optional)" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No customer</SelectItem>{customers.filter(c => c.active !== false).map(c => <SelectItem key={c.id} value={c.id}>{c.name} · {formatCurrency(Number(c.walletBalance), c.currency)}</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{record.kind === 'deposit' ? 'Credits the customer wallet.' : 'Debits the customer wallet — insufficient balance is rejected.'} Provider commission &amp; charge are recorded automatically.</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="rref">Reference *</Label><Input id="rref" required value={record.reference} onChange={e => setRecord(r => ({ ...r, reference: e.target.value }))} placeholder="TXN-0001" /></div>
              <div className="space-y-1.5"><Label htmlFor="rdate">Business date</Label><Input id="rdate" type="date" required value={record.businessDate} onChange={e => setRecord(r => ({ ...r, businessDate: e.target.value }))} /></div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5"><Label htmlFor="ramt">Amount *</Label><Input id="ramt" type="number" min="0.000001" step="any" required value={record.amount} onChange={e => setRecord(r => ({ ...r, amount: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>Currency</Label><Input value={record.currency} onChange={e => setRecord(r => ({ ...r, currency: e.target.value.toUpperCase() }))} maxLength={3} /></div>
              <div className="space-y-1.5"><Label>Report ccy</Label><Input value={record.reportCurrency} onChange={e => setRecord(r => ({ ...r, reportCurrency: e.target.value.toUpperCase() }))} maxLength={3} /></div>
            </div>
            {record.currency !== record.reportCurrency && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="rrate">Exchange rate *</Label><Input id="rrate" type="number" min="0" step="any" required value={record.exchangeRate} onChange={e => setRecord(r => ({ ...r, exchangeRate: e.target.value }))} /></div>
                <div className="space-y-1.5"><Label htmlFor="rratedate">Rate date</Label><Input id="rratedate" type="date" required value={record.rateDate} onChange={e => setRecord(r => ({ ...r, rateDate: e.target.value }))} /></div>
              </div>
            )}
            <div className="space-y-1.5"><Label htmlFor="rdesc">Description</Label><Input id="rdesc" value={record.description} onChange={e => setRecord(r => ({ ...r, description: e.target.value }))} placeholder="Customer name, biller, notes…" /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Record transaction'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Section components ───

function OverviewSection({ overview, totals, pendingCount, records, canManageAccounts, onPostPending, postingAll, onPostRecord }: any) {
  const o = overview || {}
  const byKind = new Map<string, number>()
  const customerFunds = new Map<string, number>()
  for (const t of o.totals || []) {
    byKind.set(t.kind + '|' + t.currency, Number(t.amount))
    if (CUSTOMER_FUNDS_KINDS.has(t.kind)) {
      const sign = t.kind === 'deposit' ? 1 : -1
      customerFunds.set(t.currency, (customerFunds.get(t.currency) || 0) + sign * Number(t.amount))
    }
  }
  const commission = [...byKind.entries()].filter(([k]) => k.startsWith('commission|')).map(([k, v]) => ({ currency: k.split('|')[1], amount: v }))
  const income = [...byKind.entries()].filter(([k]) => k.startsWith('income|')).map(([k, v]) => ({ currency: k.split('|')[1], amount: v }))
  const expenses = [...byKind.entries()].filter(([k]) => k.startsWith('expense|')).map(([k, v]) => ({ currency: k.split('|')[1], amount: v }))

  const kpi = (label: string, values: { currency: string; amount: number }[], Icon: any, tone = 'default') => (
    <Card key={label}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <Icon className={cn('h-4 w-4', tone === 'good' ? 'text-emerald-500' : tone === 'bad' ? 'text-rose-500' : 'text-muted-foreground')} />
      </CardHeader>
      <CardContent className="space-y-1">
        {values.length ? values.map(v => <div key={v.currency} className="text-xl font-bold">{formatCurrency(v.amount, v.currency)}</div>) : <div className="text-xl font-bold text-muted-foreground">—</div>}
      </CardContent>
    </Card>
  )

  return (
    <div className="space-y-5">
      {pendingCount > 0 && canManageAccounts && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4" />
            {pendingCount} transaction{pendingCount === 1 ? '' : 's'} not yet posted to the ledger.
          </div>
          <Button size="sm" variant="outline" onClick={onPostPending} disabled={postingAll}>{postingAll ? 'Posting…' : 'Post all to ledger'}</Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpi('Customer Float Held', [...customerFunds.entries()].map(([currency, amount]) => ({ currency, amount })), Wallet, 'good')}
        {kpi('Commission Earned', commission, TrendingUp, 'good')}
        {kpi('Other Income', income, Landmark)}
        {kpi('Expenses', expenses, TrendingDown, 'bad')}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Providers</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{o.providers ?? '—'}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Transactions (30d)</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{(o.byDay || []).reduce((s: number, d: any) => s + (d.count || 0), 0) || '—'}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Unposted</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{pendingCount}</CardContent></Card>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-base">Recent transactions</CardTitle></CardHeader>
        <CardContent className="p-0">
          <RecordsTable records={records} showPosting onPostRecord={onPostRecord} />
        </CardContent>
      </Card>
    </div>
  )
}

function ProvidersSection({ providers, canCreate, onAdd, onEdit }: any) {
  const feeLabel = (type?: string | null, value?: string | null) => {
    if (!type || !value) return '—'
    return type === 'percent' ? `${value}%` : Number(value).toLocaleString()
  }
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle className="text-base">Providers</CardTitle><p className="text-sm text-muted-foreground">Banks, mobile money operators and agent networks you work with.</p></div>
        {canCreate && <Button size="sm" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />Add provider</Button>}
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Category</TableHead><TableHead>Country</TableHead><TableHead>Commission</TableHead><TableHead>Charge</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead>{canCreate && <TableHead>{" "}</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {providers.length === 0 && <TableRow><TableCell colSpan={canCreate ? 8 : 7} className="py-10 text-center text-muted-foreground">No providers yet — add your first mobile money or bank provider.</TableCell></TableRow>}
            {providers.map((p: Provider) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.name}</TableCell>
                <TableCell>{title(p.category)}</TableCell>
                <TableCell>{p.country}</TableCell>
                <TableCell>{feeLabel(p.commissionType, p.commissionValue)}</TableCell>
                <TableCell>{feeLabel(p.chargeType, p.chargeValue)}</TableCell>
                <TableCell className="text-muted-foreground">{p.reference || '—'}</TableCell>
                <TableCell>{p.active === false ? <Badge variant="secondary">Inactive</Badge> : <Badge className="bg-emerald-600 hover:bg-emerald-600">Active</Badge>}</TableCell>
                {canCreate && <TableCell><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onEdit(p)}>Edit</Button></TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function RecordsTable({ records, showPosting, onPostRecord }: any) {
  return (
    <Table>
      <TableHeader><TableRow>
        <TableHead>Date</TableHead><TableHead>Reference</TableHead><TableHead>Type</TableHead><TableHead>Provider</TableHead>
        <TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Report ccy</TableHead>
        {showPosting && <TableHead>Ledger</TableHead>}
      </TableRow></TableHeader>
      <TableBody>
        {records.length === 0 && <TableRow><TableCell colSpan={showPosting ? 7 : 6} className="py-10 text-center text-muted-foreground">No transactions found.</TableCell></TableRow>}
        {records.map((r: RecordRow) => (
          <TableRow key={r.id}>
            <TableCell className="whitespace-nowrap">{fmtDate(r.businessDate)}</TableCell>
            <TableCell><div className="font-medium">{r.reference}</div>{r.description && <div className="max-w-48 truncate text-xs text-muted-foreground">{r.description}</div>}</TableCell>
            <TableCell>{kindBadge(r.kind)}</TableCell>
            <TableCell>{r.providerName || '—'}</TableCell>
            <TableCell className="text-right font-medium">{formatCurrency(Number(r.amount), r.currency)}</TableCell>
            <TableCell className="text-right">{formatCurrency(Number(r.reportAmount), r.reportCurrency)}</TableCell>
            {showPosting && <TableCell>
              <div className="flex items-center gap-2">{postingBadge(r.postingStatus)}
                {r.postingStatus === 'unposted' && onPostRecord && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onPostRecord(r.id)}>Post</Button>}
              </div>
            </TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function TransactionsSection({ records, providers, filters, setFilters, pendingCount, canManageAccounts, onPostPending, postingAll, onPostRecord }: any) {
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div><CardTitle className="text-base">Transaction Register</CardTitle><p className="text-sm text-muted-foreground">Every agent banking movement, in transaction and reporting currency.</p></div>
          <div className="flex gap-2">
            {canManageAccounts && pendingCount > 0 && <Button variant="outline" size="sm" onClick={onPostPending} disabled={postingAll}><Landmark className="mr-1.5 h-4 w-4" />{postingAll ? 'Posting…' : `Post ${pendingCount} pending`}</Button>}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-8" placeholder="Search reference, provider…" value={filters.q} onChange={e => setFilters((f: any) => ({ ...f, q: e.target.value }))} /></div>
          <Select value={filters.kind} onValueChange={v => setFilters((f: any) => ({ ...f, kind: v }))}>
            <SelectTrigger><SelectValue placeholder="All types" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All types</SelectItem>{Object.entries(KIND_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={filters.providerId} onValueChange={v => setFilters((f: any) => ({ ...f, providerId: v }))}>
            <SelectTrigger><SelectValue placeholder="All providers" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All providers</SelectItem>{providers.map((p: Provider) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={filters.status} onValueChange={v => setFilters((f: any) => ({ ...f, status: v }))}>
            <SelectTrigger><SelectValue placeholder="Ledger status" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All ledger states</SelectItem><SelectItem value="posted">Posted</SelectItem><SelectItem value="unposted">Unposted</SelectItem><SelectItem value="not_applicable">Internal</SelectItem></SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <RecordsTable records={records} showPosting onPostRecord={onPostRecord} />
      </CardContent>
    </Card>
  )
}

function CustomersSection({ customers, canCreate, onAdd, onEdit, onView }: any) {
  const totalBalance = customers.reduce((sum: number, c: Customer) => sum + Number(c.walletBalance || 0), 0)
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle className="text-base">Customer Wallets</CardTitle><p className="text-sm text-muted-foreground">{customers.length} customer{customers.length === 1 ? '' : 's'} · total balance {formatCurrency(totalBalance, customers[0]?.currency || 'UGX')}</p></div>
        {canCreate && <Button size="sm" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />Add customer</Button>}
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Phone</TableHead><TableHead>ID</TableHead><TableHead className="text-right">Wallet Balance</TableHead><TableHead className="text-right">Transactions</TableHead><TableHead>Status</TableHead>{canCreate && <TableHead>{" "}</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {customers.length === 0 && <TableRow><TableCell colSpan={canCreate ? 7 : 6} className="py-10 text-center text-muted-foreground">No customers yet — add your first wallet customer.</TableCell></TableRow>}
            {customers.map((c: Customer) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell>{c.phone || '—'}</TableCell>
                <TableCell className="text-muted-foreground">{c.idNumber || '—'}</TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(Number(c.walletBalance), c.currency)}</TableCell>
                <TableCell className="text-right">{c.transactionCount ?? 0}</TableCell>
                <TableCell>{c.active === false ? <Badge variant="secondary">Inactive</Badge> : <Badge className="bg-emerald-600 hover:bg-emerald-600">Active</Badge>}</TableCell>
                <TableCell className="space-x-1 text-right">
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onView(c)}>View</Button>
                  {canCreate && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onEdit(c)}>Edit</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function ReconciliationSection({ reconciliations, providers, recon, setRecon, saving, canManage, onSave }: any) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader><CardTitle className="text-base">New reconciliation</CardTitle><p className="text-sm text-muted-foreground">Compare register activity for a provider against their statement for a period.</p></CardHeader>
        <CardContent>
          {canManage ? (
            <form onSubmit={onSave} className="space-y-3">
              <div className="space-y-1.5"><Label>Provider</Label>
                <Select value={recon.providerId} onValueChange={v => setRecon((f: any) => ({ ...f, providerId: v }))}>
                  <SelectTrigger><SelectValue placeholder="Select provider" /></SelectTrigger>
                  <SelectContent>{providers.filter((p: Provider) => p.active !== false).map((p: Provider) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5"><Label>From</Label><Input type="date" required value={recon.periodStart} onChange={e => setRecon((f: any) => ({ ...f, periodStart: e.target.value }))} /></div>
                <div className="space-y-1.5"><Label>To</Label><Input type="date" required value={recon.periodEnd} onChange={e => setRecon((f: any) => ({ ...f, periodEnd: e.target.value }))} /></div>
              </div>
              <div className="space-y-1.5"><Label>Statement total</Label><Input type="number" min="0" step="any" required value={recon.statementTotal} onChange={e => setRecon((f: any) => ({ ...f, statementTotal: e.target.value }))} placeholder="What the provider reports" /></div>
              <div className="space-y-1.5"><Label>Notes</Label><Input value={recon.notes} onChange={e => setRecon((f: any) => ({ ...f, notes: e.target.value }))} /></div>
              <Button type="submit" className="w-full" disabled={saving || !recon.providerId}>{saving ? 'Checking…' : 'Run reconciliation'}</Button>
            </form>
          ) : <p className="text-sm text-muted-foreground">You need the accounts permission to run reconciliations.</p>}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle className="text-base">Reconciliation history</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Period</TableHead><TableHead className="text-right">Register</TableHead><TableHead className="text-right">Statement</TableHead><TableHead className="text-right">Difference</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {reconciliations.length === 0 && <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">No reconciliations yet.</TableCell></TableRow>}
              {reconciliations.map((r: Reconciliation) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.providerName}</TableCell>
                  <TableCell className="whitespace-nowrap">{fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(Number(r.registerTotal), 'UGX')}</TableCell>
                  <TableCell className="text-right">{formatCurrency(Number(r.statementTotal), 'UGX')}</TableCell>
                  <TableCell className={cn('text-right font-medium', Math.abs(Number(r.difference)) > 0.01 && 'text-rose-600')}>{formatCurrency(Number(r.difference), 'UGX')}</TableCell>
                  <TableCell>{r.status === 'matched' ? <Badge className="bg-emerald-600 hover:bg-emerald-600">Matched</Badge> : <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-600">Variance</Badge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
