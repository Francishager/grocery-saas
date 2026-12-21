import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { NavLink, useParams } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn, formatCurrency } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import {
  LayoutDashboard, Building2, ArrowLeftRight, FileBarChart, Settings2,
  Plus, RefreshCw, Wallet, TrendingUp, TrendingDown, Landmark,
  CheckCircle2, Clock, AlertTriangle, Search,
} from 'lucide-react'

type Provider = { id: string; name: string; category: string; country: string; reference?: string | null; notes?: string | null; active?: boolean }
type RecordRow = {
  id: string; reference: string; kind: string; businessDate: string; currency: string
  amount: string; reportCurrency: string; reportAmount: string; exchangeRate: string
  providerName?: string; providerId?: string; description?: string | null; journalId?: string | null
  postingStatus?: string; postedAt?: string | null; createdAt?: string
}
type Account = { id: string; code: string; name: string; type: string; subType?: string | null; balance?: number }
type FsConfig = {
  floatAccountId?: string | null; customerFundsAccountId?: string | null
  commissionIncomeAccountId?: string | null; otherIncomeAccountId?: string | null
  expenseAccountId?: string | null; isEnabled?: boolean
} | null

const sections = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'providers', label: 'Providers', icon: Building2 },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'reports', label: 'Reports', icon: FileBarChart },
  { id: 'settings', label: 'Accounts & Posting', icon: Settings2 },
] as const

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
const title = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
const today = () => new Date().toLocaleDateString('en-CA')
const fmtDate = (d?: string | null) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const fmtDateTime = (d?: string | null) => d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'

async function request(path: string, init?: RequestInit) {
  const res = await apiFetch('/api/financial-services' + path, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Unable to complete request.')
  return data
}
const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const put = (body: object) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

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
  const { section = 'overview' } = useParams()
  const { hasPermission } = useAuth()
  const { toast } = useToast()
  const canCreateProvider = hasPermission('canCreateFinancialProvider')
  const canCreateRecord = hasPermission('canCreateFinancialServiceRecord')
  const canManageAccounts = hasPermission('canManageFinancialServicesAccounts')

  const [providers, setProviders] = useState<Provider[]>([])
  const [records, setRecords] = useState<RecordRow[]>([])
  const [overview, setOverview] = useState<any>(null)
  const [report, setReport] = useState<any>(null)
  const [configData, setConfigData] = useState<{ config: FsConfig; accounts: Account[] }>({ config: null, accounts: [] })
  const [accounts, setAccounts] = useState<Account[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [postingAll, setPostingAll] = useState(false)
  const [dialog, setDialog] = useState<'provider' | 'record' | null>(null)
  const [provider, setProvider] = useState({ name: '', category: 'mobile_money', country: 'UG', reference: '', notes: '' })
  const [record, setRecord] = useState({ reference: '', kind: 'deposit', businessDate: today(), currency: 'UGX', reportCurrency: 'UGX', exchangeRate: '1', rateDate: today(), amount: '', providerId: '', description: '' })
  const [filters, setFilters] = useState({ q: '', kind: 'all', providerId: 'all', status: 'all' })
  const [reportFilters, setReportFilters] = useState({ from: '', to: '', providerId: 'all', kind: 'all' })
  const [fsConfig, setFsConfig] = useState<Record<string, string>>({})
  const [autoPost, setAutoPost] = useState(false)

  const loadCore = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [p, r, o] = await Promise.all([
        request('/providers'),
        request('/records'),
        request('/overview'),
      ])
      setProviders(Array.isArray(p) ? p : [])
      setRecords(Array.isArray(r) ? r : [])
      setOverview(o || null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load records.') }
    finally { setLoading(false) }
  }, [])

  const loadSection = useCallback(async () => {
    try {
      if (section === 'reports') {
        const params = new URLSearchParams()
        if (reportFilters.from) params.set('from', reportFilters.from)
        if (reportFilters.to) params.set('to', reportFilters.to)
        if (reportFilters.providerId !== 'all') params.set('providerId', reportFilters.providerId)
        if (reportFilters.kind !== 'all') params.set('kind', reportFilters.kind)
        setReport(await request('/reports?' + params.toString()))
      } else if (section === 'settings') {
        const data = await request('/accounting-config')
        setConfigData(data)
        setAccounts(data.accounts || [])
        const c = data.config || {}
        setFsConfig({
          floatAccountId: c.floatAccountId || '',
          customerFundsAccountId: c.customerFundsAccountId || '',
          commissionIncomeAccountId: c.commissionIncomeAccountId || '',
          otherIncomeAccountId: c.otherIncomeAccountId || '',
          expenseAccountId: c.expenseAccountId || '',
        })
        setAutoPost(Boolean(c.isEnabled))
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load section.') }
  }, [section, reportFilters])

  useEffect(() => { void loadCore() }, [loadCore])
  useEffect(() => { void loadSection() }, [loadSection])

  async function saveProvider(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await request('/providers', post(provider))
      setDialog(null)
      setProvider({ name: '', category: 'mobile_money', country: 'UG', reference: '', notes: '' })
      await loadCore()
      toast({ title: 'Provider added' })
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.') }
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
        exchangeRate: record.currency === record.reportCurrency ? '1' : record.exchangeRate,
        rateDate: record.currency === record.reportCurrency ? record.businessDate : record.rateDate,
      }))
      setDialog(null)
      setRecord(r => ({ ...r, reference: '', amount: '', description: '' }))
      await loadCore()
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
      await loadCore()
      toast({ title: 'Posted to ledger' })
    } catch (e) { toast({ variant: 'destructive', title: 'Post failed', description: e instanceof Error ? e.message : undefined }) }
  }

  async function postAllPending() {
    setPostingAll(true)
    try {
      const result = await request('/records/post-pending', post({}))
      await loadCore()
      toast({
        title: `Posted ${result.posted} record${result.posted === 1 ? '' : 's'}`,
        description: result.failed ? `${result.failed} could not be posted — check account mappings.` : undefined,
        variant: result.failed ? 'destructive' : undefined,
      })
    } catch (e) { toast({ variant: 'destructive', title: 'Bulk post failed', description: e instanceof Error ? e.message : undefined }) }
    finally { setPostingAll(false) }
  }

  async function saveConfig(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await request('/accounting-config', put({ ...fsConfig, isEnabled: autoPost }))
      toast({ title: autoPost ? 'Auto-posting enabled' : 'Account mapping saved' })
      await loadSection()
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save mapping.') }
    finally { setSaving(false) }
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

  return (
    <div className="space-y-5 p-3 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Financial Services</h1>
          <p className="text-sm text-muted-foreground">Agent banking &amp; mobile money — float, commissions and ledger posting</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadCore()} disabled={loading}>
            <RefreshCw className={cn('mr-1.5 h-4 w-4', loading && 'animate-spin')} />Refresh
          </Button>
          {canCreateRecord && <Button size="sm" onClick={() => setDialog('record')}><Plus className="mr-1.5 h-4 w-4" />New Transaction</Button>}
        </div>
      </header>

      <nav className="flex flex-wrap gap-2">
        {sections.map(s => (
          <NavLink key={s.id} to={`/tenant/financial-services/${s.id}`}
            className={({ isActive }) => cn('flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors', isActive ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
            <s.icon className="h-4 w-4" />{s.label}
          </NavLink>
        ))}
      </nav>

      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}

      {loading && !overview ? <div className="flex h-48 items-center justify-center text-muted-foreground">Loading…</div> : <>
        {section === 'overview' && <OverviewSection overview={overview} pendingCount={pendingCount} records={filteredRecords.slice(0, 8)} canManageAccounts={canManageAccounts} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={postRecord} />}
        {section === 'providers' && <ProvidersSection providers={providers} canCreate={canCreateProvider} onAdd={() => setDialog('provider')} onRefresh={loadCore} />}
        {section === 'transactions' && <TransactionsSection records={filteredRecords} providers={providers} filters={filters} setFilters={setFilters} canCreate={canCreateRecord} onAdd={() => setDialog('record')} pendingCount={pendingCount} canManageAccounts={canManageAccounts} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={postRecord} />}
        {section === 'reports' && <ReportsSection report={report} filters={reportFilters} setFilters={setReportFilters} providers={providers} />}
        {section === 'settings' && <SettingsSection config={configData.config} accounts={accounts} fsConfig={fsConfig} setFsConfig={setFsConfig} autoPost={autoPost} setAutoPost={setAutoPost} saving={saving} canManage={canManageAccounts} onSave={saveConfig} />}
      </>}

      <Dialog open={dialog === 'provider'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Provider</DialogTitle><DialogDescription>Register a bank, mobile money operator or agent-network provider.</DialogDescription></DialogHeader>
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
            <div className="space-y-1.5"><Label htmlFor="pref">Reference / agent ID (optional)</Label><Input id="pref" value={provider.reference} onChange={e => setProvider(p => ({ ...p, reference: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="pnotes">Notes (optional)</Label><Input id="pnotes" value={provider.notes} onChange={e => setProvider(p => ({ ...p, notes: e.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Add provider'}</Button></DialogFooter>
          </form>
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
                  <SelectContent>{Object.entries(KIND_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Provider</Label>
                <Select value={record.providerId || 'none'} onValueChange={v => setRecord(r => ({ ...r, providerId: v === 'none' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="Select provider" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No provider</SelectItem>{providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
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

function ProvidersSection({ providers, canCreate, onAdd, onRefresh }: any) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle className="text-base">Providers</CardTitle><p className="text-sm text-muted-foreground">Banks, mobile money operators and agent networks you work with.</p></div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh}><RefreshCw className="mr-1.5 h-4 w-4" />Refresh</Button>
          {canCreate && <Button size="sm" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />Add provider</Button>}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Category</TableHead><TableHead>Country</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {providers.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No providers yet — add your first mobile money or bank provider.</TableCell></TableRow>}
            {providers.map((p: Provider) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.name}</TableCell>
                <TableCell>{title(p.category)}</TableCell>
                <TableCell>{p.country}</TableCell>
                <TableCell className="text-muted-foreground">{p.reference || '—'}</TableCell>
                <TableCell>{p.active === false ? <Badge variant="secondary">Inactive</Badge> : <Badge className="bg-emerald-600 hover:bg-emerald-600">Active</Badge>}</TableCell>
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

function TransactionsSection({ records, providers, filters, setFilters, canCreate, onAdd, pendingCount, canManageAccounts, onPostPending, postingAll, onPostRecord }: any) {
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div><CardTitle className="text-base">Transaction Register</CardTitle><p className="text-sm text-muted-foreground">Every agent banking movement, in transaction and reporting currency.</p></div>
          <div className="flex gap-2">
            {canManageAccounts && pendingCount > 0 && <Button variant="outline" size="sm" onClick={onPostPending} disabled={postingAll}><Landmark className="mr-1.5 h-4 w-4" />{postingAll ? 'Posting…' : `Post ${pendingCount} pending`}</Button>}
            {canCreate && <Button size="sm" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />New transaction</Button>}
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

function ReportsSection({ report, filters, setFilters, providers }: any) {
  const r = report || {}
  const summaryByKind = new Map<string, { count: number; amount: number; currency: string }>()
  for (const row of r.summary || []) {
    const key = row.kind + '|' + row.currency
    const cur = summaryByKind.get(key) || { count: 0, amount: 0, currency: row.currency }
    cur.count += row.count
    cur.amount += row.amount
    summaryByKind.set(key, cur)
  }
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="space-y-3">
          <CardTitle className="text-base">Financial Services Report</CardTitle>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={filters.from} onChange={e => setFilters((f: any) => ({ ...f, from: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={filters.to} onChange={e => setFilters((f: any) => ({ ...f, to: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs">Provider</Label>
              <Select value={filters.providerId} onValueChange={v => setFilters((f: any) => ({ ...f, providerId: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All providers</SelectItem>{providers.map((p: Provider) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Type</Label>
              <Select value={filters.kind} onValueChange={v => setFilters((f: any) => ({ ...f, kind: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All types</SelectItem>{Object.entries(KIND_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[...summaryByKind.entries()].map(([key, v]) => {
          const kind = key.split('|')[0]
          return (
            <Card key={key}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{KIND_LABELS[kind] || title(kind)}</CardTitle>
                {kindBadge(kind)}
              </CardHeader>
              <CardContent>
                <div className="text-xl font-bold">{formatCurrency(v.amount, v.currency)}</div>
                <p className="text-xs text-muted-foreground">{v.count} transaction{v.count === 1 ? '' : 's'}</p>
              </CardContent>
            </Card>
          )
        })}
        {summaryByKind.size === 0 && <Card className="sm:col-span-2 lg:col-span-4"><CardContent className="py-10 text-center text-muted-foreground">No data for the selected filters.</CardContent></Card>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">By provider</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead className="text-right">Count</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {(r.byProvider || []).length === 0 && <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">No provider activity.</TableCell></TableRow>}
                {(r.byProvider || []).map((p: any, i: number) => (
                  <TableRow key={i}><TableCell className="font-medium">{p.provider}</TableCell><TableCell className="text-right">{p.count}</TableCell><TableCell className="text-right font-medium">{formatCurrency(p.amount, p.currency)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Daily activity</CardTitle></CardHeader>
          <CardContent className="p-0 max-h-96 overflow-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Count</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {(r.byDay || []).length === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No activity in range.</TableCell></TableRow>}
                {(r.byDay || []).map((d: any, i: number) => (
                  <TableRow key={i}><TableCell className="whitespace-nowrap">{fmtDate(d.day)}</TableCell><TableCell>{kindBadge(d.kind)}</TableCell><TableCell className="text-right">{d.count}</TableCell><TableCell className="text-right font-medium">{formatCurrency(d.amount, d.currency)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

const CONFIG_ROLES = [
  { key: 'floatAccountId', label: 'Agent float / cash account', hint: 'Asset account holding your mobile money float and cash', type: 'asset' },
  { key: 'customerFundsAccountId', label: 'Customer funds held', hint: 'Liability account for money held on behalf of customers', type: 'liability' },
  { key: 'commissionIncomeAccountId', label: 'Commission income', hint: 'Revenue account for provider commissions', type: 'revenue' },
  { key: 'otherIncomeAccountId', label: 'Other income', hint: 'Revenue account for non-commission income', type: 'revenue' },
  { key: 'expenseAccountId', label: 'Operating expenses', hint: 'Expense account for agent running costs', type: 'expense' },
] as const

function SettingsSection({ config, accounts, fsConfig, setFsConfig, autoPost, setAutoPost, saving, canManage, onSave }: any) {
  const accountsFor = (type: string) => accounts.filter(a => String(a.type).toLowerCase() === type || (type === 'expense' && String(a.type).toLowerCase() === 'expenses'))
  const mapped = CONFIG_ROLES.every(r => fsConfig[r.key])
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Ledger account mapping</CardTitle>
          <p className="text-sm text-muted-foreground">Choose which chart-of-accounts accounts receive Financial Services postings. Deposits credit customer funds; withdrawals, bill payments and expenses draw down float; commissions and other income credit revenue.</p>
        </CardHeader>
        <CardContent>
          {canManage ? (
            <form onSubmit={onSave} className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">Auto-post transactions to the ledger</p>
                  <p className="text-xs text-muted-foreground">New transactions post a journal entry immediately. Internal transfers are never posted.</p>
                </div>
                <Switch checked={autoPost} onCheckedChange={setAutoPost} disabled={!mapped} />
              </div>
              {!mapped && <p className="text-xs text-amber-600">Map all five accounts to enable auto-posting.</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                {CONFIG_ROLES.map(role => (
                  <div key={role.key} className="space-y-1.5">
                    <Label>{role.label}</Label>
                    <Select value={fsConfig[role.key] || 'none'} onValueChange={v => setFsConfig((f: any) => ({ ...f, [role.key]: v === 'none' ? '' : v }))}>
                      <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">— Select —</SelectItem>
                        {accountsFor(role.type).map(a => <SelectItem key={a.id} value={a.id}>{a.code} · {a.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">{role.hint}</p>
                  </div>
                ))}
              </div>
              <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save mapping'}</Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">You need the "Manage Financial Services Accounts" permission to change ledger mappings.</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">How posting works</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p><span className="font-medium text-foreground">Deposit</span> — Dr Float, Cr Customer funds held</p>
          <p><span className="font-medium text-foreground">Withdrawal / Bill payment</span> — Dr Customer funds held, Cr Float</p>
          <p><span className="font-medium text-foreground">Commission / Other income</span> — Dr Float, Cr Income</p>
          <p><span className="font-medium text-foreground">Expense</span> — Dr Expense, Cr Float</p>
          <p><span className="font-medium text-foreground">Transfer</span> — internal movement, never posted</p>
          <p className="pt-2 text-xs">Amounts post in the transaction's reporting currency. Existing unposted records can be posted in bulk from the Transactions or Dashboard tabs.</p>
        </CardContent>
      </Card>
    </div>
  )
}
