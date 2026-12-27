import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useFeatureAccess } from '@/services/featureAccessService'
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
  CheckCircle2, Clock, AlertTriangle, Search, ArrowRight, ArrowDownLeft, ArrowUpRight, ArrowLeftRight, ReceiptText,
} from 'lucide-react'

type Provider = { id: string; name: string; category: string; network?: string | null; country: string; reference?: string | null; notes?: string | null; active?: boolean; dailyLimit?: string | number | null; commissionType?: string | null; commissionValue?: string | null; chargeType?: string | null; chargeValue?: string | null; transactionCount?: number; lastActivity?: string | null; volumes?: { currency: string; amount: number }[]; floatCount?: number }
type Customer = { id: string; name: string; phone?: string | null; email?: string | null; idNumber?: string | null; currency: string; walletBalance: string; active?: boolean; transactionCount?: number }
type Reconciliation = { id: string; providerName: string; periodStart: string; periodEnd: string; registerTotal: string; statementTotal: string; difference: string; status: string; notes?: string | null; createdAt: string }
type FloatAccount = { id: string; name: string; network: string; accountNo?: string | null; currency: string; providerId?: string | null; providerName?: string | null; merchantAccountId?: string | null; merchantAccountLabel?: string | null; merchantAccountStatus?: string | null; openingBalance: string | number; openingDate?: string | null; balance: string | number; dailyLimit?: string | number | null; active?: boolean; notes?: string | null }
type DayClose = { id: string; businessDate: string; status: string; variances?: { floatAccountId: string; name: string; expected: number; counted: number | null; variance: number | null }[] | null; notes?: string | null; createdAt: string }
type CommissionRow = { userId: string; userName: string; recordCount: number; pending: number; settled: number }
type RecordRow = {
  id: string; reference: string; kind: string; businessDate: string; currency: string
  amount: string; reportCurrency: string; reportAmount: string; exchangeRate: string
  providerName?: string; providerId?: string; description?: string | null; journalId?: string | null
  postingStatus?: string; postedAt?: string | null; createdAt?: string
  customerId?: string | null; customerName?: string | null; floatAccountId?: string | null
  counterpartyRef?: string | null; executionMode?: string; executionStatus?: string | null; paymentId?: string | null
  entryMode?: string | null; transactionCount?: number | null
  reversedAt?: string | null; reversalOfId?: string | null; reversalReason?: string | null
}

const VALID_SECTIONS = new Set(['overview', 'providers', 'transactions', 'customers', 'reconciliation', 'float', 'dayclose', 'commissions'])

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
const NETWORK_LABELS: Record<string, string> = {
  mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', mpesa: 'M-Pesa',
  mixx: 'Mixx by Yas', halopesa: 'Halo Pesa', orange_money: 'Orange Money',
  bank: 'Bank', cash: 'Cash', other: 'Other',
}
const NETWORKS = Object.keys(NETWORK_LABELS)
const netLabel = (n?: string | null) => (n && NETWORK_LABELS[n]) || title(n || '')
const CUSTOMER_FUNDS_KINDS = new Set(['deposit', 'withdrawal', 'bill_payment'])
// Agent-facing action names — the register keeps the accounting labels.
const AGENT_KIND_LABELS: Record<string, string> = {
  deposit: 'Cash In',
  withdrawal: 'Cash Out',
  transfer: 'Send Money',
  bill_payment: 'Pay Bill',
  commission: 'Commission',
  income: 'Other Income',
}
// Expenses are recorded through Accounting → Expenses so they post through the
// standard expense journal; the register only accepts agent-banking movements.
// Commissions are auto-posted from the provider's percent/fixed settings, so
// they are not offered as a manual entry kind — only viewed/filtered.
const RECORD_KIND_OPTIONS = Object.entries(KIND_LABELS).filter(([k]) => k !== 'expense' && k !== 'commission')
// Kinds that can be captured as an end-of-day aggregate (mirrors backend summaryKinds).
const SUMMARY_KINDS = ['deposit', 'withdrawal', 'bill_payment', 'income']
// Each record kind maps to its own create permission — no bundled grant.
const RECORD_KIND_PERMISSION: Record<string, string> = {
  deposit: 'canCreateFinancialServiceDeposit',
  withdrawal: 'canCreateFinancialServiceWithdrawal',
  transfer: 'canCreateFinancialServiceTransfer',
  bill_payment: 'canCreateFinancialServiceBillPayment',
  commission: 'canCreateFinancialServiceCommission',
  income: 'canCreateFinancialServiceIncome',
}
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

const EXECUTION_STYLES: Record<string, string> = {
  initiating: 'border-sky-500/30 bg-sky-500/10 text-sky-600',
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-600',
  successful: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600',
  failed: 'border-rose-500/30 bg-rose-500/10 text-rose-600',
}
function executionBadge(status?: string | null) {
  if (!status) return null
  return <Badge variant="outline" className={cn('font-medium', EXECUTION_STYLES[status] || '')}>{title(status)}</Badge>
}

export default function FinancialServicesPage() {
  const { section: rawSection } = useParams()
  const section = VALID_SECTIONS.has(rawSection || '') ? rawSection! : 'overview'
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { hasPermission } = useAuth()
  const { canAccessFeature } = useFeatureAccess()
  const { toast } = useToast()
  const canViewProviders = hasPermission('canViewFinancialServiceProviders')
  const canViewRecords = hasPermission('canViewFinancialServiceRecords')
  const canViewCustomers = hasPermission('canViewFinancialServiceCustomers')
  const canViewFloats = hasPermission('canViewFinancialServiceFloatAccounts')
  const canViewReports = hasPermission('canViewFinancialServiceReports')
  const canCreateProvider = hasPermission('canCreateFinancialProvider')
  const canEditProvider = hasPermission('canEditFinancialProvider')
  const canEditRecord = hasPermission('canEditFinancialServiceRecord')
  const canReverseRecord = hasPermission('canReverseFinancialServiceRecord')
  const canPostRecords = hasPermission('canPostFinancialServiceRecords')
  const canCloseDay = hasPermission('canCloseFinancialServiceDay')
  const canSettleCommissions = hasPermission('canSettleFinancialServiceCommissions')
  const canCreateCustomer = hasPermission('canCreateFinancialServiceCustomer')
  const canEditCustomer = hasPermission('canEditFinancialServiceCustomer')
  const canCreateFloat = hasPermission('canCreateFinancialServiceFloat')
  const canEditFloat = hasPermission('canEditFinancialServiceFloat')
  const canCreateRecon = hasPermission('canCreateFinancialServiceReconciliation')
  const canAccessLive = canAccessFeature('financial_services.live')
  const permittedRecordKinds = RECORD_KIND_OPTIONS.filter(([k]) => hasPermission(RECORD_KIND_PERMISSION[k]))
  const canCreateAnyRecord = permittedRecordKinds.length > 0
  const canCreateKind = (kind: string) => permittedRecordKinds.some(([k]) => k === kind)

  const [providers, setProviders] = useState<Provider[]>([])
  const [records, setRecords] = useState<RecordRow[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([])
  const [floatAccounts, setFloatAccounts] = useState<FloatAccount[]>([])
  const [overview, setOverview] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [postingAll, setPostingAll] = useState(false)
  const [dialog, setDialog] = useState<'provider' | 'record' | 'customer' | 'float' | null>(null)
  const [viewCustomer, setViewCustomer] = useState<Customer | null>(null)
  const [customerTxns, setCustomerTxns] = useState<RecordRow[]>([])
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [editingFloat, setEditingFloat] = useState<FloatAccount | null>(null)
  const [provider, setProvider] = useState({ name: '', category: 'mobile_money', network: '', country: 'UG', reference: '', notes: '', dailyLimit: '', commissionType: 'none', commissionValue: '', chargeType: 'none', chargeValue: '' })
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', idNumber: '', notes: '' })
  const [floatForm, setFloatForm] = useState({ name: '', network: 'mtn_momo', accountNo: '', currency: 'UGX', providerId: '', merchantAccountId: '', openingBalance: '', openingDate: today(), dailyLimit: '', notes: '' })
  const [dayCloseDate, setDayCloseDate] = useState(today())
  const [dayClosePreview, setDayClosePreview] = useState<{ id: string; name: string; currency: string; expected: number }[] | null>(null)
  const [dayCloseCounts, setDayCloseCounts] = useState<Record<string, string>>({})
  const [postAdjustments, setPostAdjustments] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [summarySaving, setSummarySaving] = useState(false)
  const [summaryForm, setSummaryForm] = useState<{ businessDate: string; floatAccountId: string; providerId: string; notes: string; entries: Record<string, { count: string; amount: string }> }>({ businessDate: today(), floatAccountId: '', providerId: '', notes: '', entries: {} })
  const [dayCloses, setDayCloses] = useState<DayClose[]>([])
  const [commissions, setCommissions] = useState<CommissionRow[]>([])
  const [merchantAccounts, setMerchantAccounts] = useState<any[]>([])
  const [recon, setRecon] = useState({ providerId: '', periodStart: '', periodEnd: '', statementTotal: '', notes: '' })
  const [record, setRecord] = useState({ reference: '', kind: 'deposit', businessDate: today(), currency: 'UGX', reportCurrency: 'UGX', exchangeRate: '1', rateDate: today(), amount: '', providerId: '', customerId: '', floatAccountId: '', counterpartyRef: '', live: false, description: '' })
  const [filters, setFilters] = useState({ q: '', kind: 'all', providerId: searchParams.get('providerId') || 'all', status: 'all' })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    let failed = false
    const jobs: Promise<unknown>[] = []
    const loadInto = (promise: Promise<any>, apply: (data: any) => void, empty: any) => {
      jobs.push(promise.then(apply).catch(() => { failed = true; apply(empty) }))
    }
    if (canViewProviders) loadInto(request('/providers'), d => setProviders(Array.isArray(d) ? d : []), [])
    if (canViewRecords) loadInto(request('/records'), d => setRecords(Array.isArray(d) ? d : []), [])
    if (canViewReports) loadInto(request('/overview'), d => setOverview(d || null), null)
    if (canViewCustomers) loadInto(request('/customers'), d => setCustomers(Array.isArray(d) ? d : []), [])
    if (canViewFloats) loadInto(request('/float-accounts'), d => setFloatAccounts(Array.isArray(d) ? d : []), [])
    await Promise.all(jobs)
    if (failed) setError('Some Financial Services data could not be loaded — check your permissions.')
    setLoading(false)
  }, [canViewProviders, canViewRecords, canViewReports, canViewCustomers, canViewFloats])

  const loadReconciliations = useCallback(async () => {
    try { setReconciliations(await request('/reconciliations') || []) } catch { setReconciliations([]) }
  }, [])

  const loadDayCloses = useCallback(async () => {
    try { setDayCloses(await request('/day-close') || []) } catch { setDayCloses([]) }
  }, [])

  const loadCommissions = useCallback(async () => {
    try { setCommissions(await request('/commissions') || []) } catch { setCommissions([]) }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (section === 'reconciliation' && canViewReports) void loadReconciliations() }, [section, canViewReports, loadReconciliations])
  useEffect(() => { if (section === 'dayclose' && canViewReports) { void loadDayCloses(); void previewDayClose(dayCloseDate) } }, [section, canViewReports, loadDayCloses]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (section === 'commissions' && canViewReports) void loadCommissions() }, [section, canViewReports, loadCommissions])
  // Live payment executions and ledger posting change asynchronously — refresh
  // the register and dashboard automatically instead of relying on manual reloads.
  useEffect(() => {
    if (section !== 'transactions' && section !== 'overview') return
    const id = setInterval(() => { void load() }, 30000)
    return () => clearInterval(id)
  }, [section, load])

  function openProviderDialog(p?: Provider) {
    setEditingProvider(p || null)
    setProvider(p ? {
      name: p.name, category: p.category, network: p.network || '', country: p.country, reference: p.reference || '', notes: p.notes || '',
      commissionType: p.commissionType || 'none', commissionValue: p.commissionValue || '',
      chargeType: p.chargeType || 'none', chargeValue: p.chargeValue || '',
      dailyLimit: p.dailyLimit == null ? '' : String(p.dailyLimit),
    } : { name: '', category: 'mobile_money', network: '', country: 'UG', reference: '', notes: '', dailyLimit: '', commissionType: 'none', commissionValue: '', chargeType: 'none', chargeValue: '' })
    setDialog('provider')
  }

  function openCustomerDialog(c?: Customer) {
    setEditingCustomer(c || null)
    setCustomer(c ? { name: c.name, phone: c.phone || '', email: c.email || '', idNumber: c.idNumber || '', notes: '' } : { name: '', phone: '', email: '', idNumber: '', notes: '' })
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
        network: provider.network || undefined,
        commissionType: provider.commissionType === 'none' ? null : provider.commissionType,
        commissionValue: provider.commissionType === 'none' ? null : provider.commissionValue,
        chargeType: provider.chargeType === 'none' ? null : provider.chargeType,
        chargeValue: provider.chargeType === 'none' ? null : provider.chargeValue,
        dailyLimit: provider.dailyLimit === '' ? null : provider.dailyLimit,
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

  const [customerQuery, setCustomerQuery] = useState('')

  function openRecordDialog(kind?: string) {
    const nextKind = kind || (canCreateKind(record.kind) ? record.kind : permittedRecordKinds[0]?.[0])
    if (nextKind) setRecord(r => ({ ...r, kind: nextKind }))
    setCustomerQuery('')
    setDialog('record')
  }

  async function saveRecord(e: FormEvent) {
    e.preventDefault()
    if (!canCreateKind(record.kind)) return
    setSaving(true)
    setError('')
    try {
      const live = record.live && CUSTOMER_FUNDS_KINDS.has(record.kind) && Boolean(record.customerId)
      const result = await request('/records', post({
        ...record,
        providerId: record.providerId || undefined,
        customerId: record.customerId || undefined,
        floatAccountId: record.floatAccountId || undefined,
        executionMode: live ? 'live' : 'manual',
        exchangeRate: record.currency === record.reportCurrency ? '1' : record.exchangeRate,
        rateDate: record.currency === record.reportCurrency ? record.businessDate : record.rateDate,
      }))
      setDialog(null)
      setRecord(r => ({ ...r, reference: '', amount: '', description: '', customerId: '', counterpartyRef: '', live: false }))
      await load()
      toast({
        title: result?.executionStatus === 'failed' ? 'Recorded — live execution failed' : 'Transaction recorded',
        description: result?.warning || (result?.executionStatus ? `Live payment ${result.executionStatus} — journal posts on confirmation.` : result?.postingStatus === 'posted' ? 'Posted to the ledger automatically.' : result?.postingStatus === 'not_applicable' ? 'Internal transfer — not posted to the ledger.' : 'Saved — pending ledger posting.'),
        variant: result?.executionStatus === 'failed' ? 'destructive' : undefined,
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

  async function syncExecution(id: string) {
    try {
      const result = await request(`/records/${id}/sync-execution`, post({}))
      await load()
      toast({ title: `Execution: ${result.executionStatus || 'unknown'}`, description: result.postingStatus === 'posted' ? 'Journal posted.' : undefined })
    } catch (e) { toast({ variant: 'destructive', title: 'Sync failed', description: e instanceof Error ? e.message : undefined }) }
  }

  const [reverseTarget, setReverseTarget] = useState<RecordRow | null>(null)
  const [reverseReason, setReverseReason] = useState('')

  function askReverse(r: RecordRow) {
    setReverseReason('')
    setReverseTarget(r)
  }

  async function confirmReverse() {
    if (!reverseTarget) return
    setSaving(true)
    setError('')
    try {
      await request(`/records/${reverseTarget.id}/reverse`, post({ reason: reverseReason || undefined }))
      setReverseTarget(null)
      await load()
      toast({ title: 'Transaction reversed', description: `${reverseTarget.reference} was mirrored by a reversal entry.` })
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to reverse.') }
    finally { setSaving(false) }
  }

  async function previewDayClose(day: string) {
    setDayCloseDate(day)
    setDayCloseCounts({})
    try {
      const data = await request(`/day-close/preview?date=${encodeURIComponent(day)}`)
      setDayClosePreview(Array.isArray(data?.floats) ? data.floats : [])
    } catch { setDayClosePreview([]) }
  }

  async function closeDay() {
    setSaving(true)
    setError('')
    try {
      const counts = (dayClosePreview || []).map(f => ({ floatAccountId: f.id, countedBalance: dayCloseCounts[f.id] ?? '' })).filter(c => c.countedBalance !== '')
      const result = await request('/day-close', post({ businessDate: dayCloseDate, counts, postAdjustments }))
      const variances = result?.variances || []
      const off = variances.filter((v: any) => v.variance !== null && Math.abs(v.variance) > 0.005)
      toast({ title: 'Day closed', description: `${off.length ? `${off.length} float${off.length === 1 ? '' : 's'} showed a variance` : 'All counted floats matched'}${result?.adjustmentsPosted ? ' — variance adjustments posted to the ledger.' : '.'}`, variant: off.length ? 'destructive' : undefined })
      setDayClosePreview(null)
      setDayCloseCounts({})
      setPostAdjustments(false)
      await loadDayCloses()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to close the day.') }
    finally { setSaving(false) }
  }

  function openSummaryDialog() {
    setSummaryForm({
      businessDate: today(),
      floatAccountId: floatAccounts.find(f => f.active !== false)?.id || '',
      providerId: '', notes: '', entries: {},
    })
    setSummaryOpen(true)
  }

  function setSummaryEntry(kind: string, field: 'count' | 'amount', value: string) {
    setSummaryForm(f => ({ ...f, entries: { ...f.entries, [kind]: { count: f.entries[kind]?.count || '', amount: f.entries[kind]?.amount || '', [field]: value } } }))
  }

  async function submitSummary() {
    if (summaryBlockReason) { setError(summaryBlockReason); return }
    const entries = Object.entries(summaryForm.entries)
      .map(([kind, v]) => ({ kind, transactionCount: Number(v.count), amount: v.amount }))
      .filter(e => e.amount !== '' && Number(e.amount) > 0)
    if (!summaryForm.floatAccountId) { setError('Select the float account these totals belong to.'); return }
    if (!entries.length) { setError('Enter a total for at least one transaction type.'); return }
    setSummarySaving(true)
    setError('')
    try {
      const result = await request('/records/summary', post({
        businessDate: summaryForm.businessDate,
        floatAccountId: summaryForm.floatAccountId,
        providerId: summaryForm.providerId || undefined,
        notes: summaryForm.notes || undefined,
        entries,
      }))
      const n = result?.records?.length || 0
      toast({ title: 'Day summary recorded', description: `${n} aggregated entr${n === 1 ? 'y' : 'ies'} posted for ${summaryForm.businessDate}.` })
      setSummaryOpen(false)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to record the summary.') }
    finally { setSummarySaving(false) }
  }

  async function downloadStatement(f: FloatAccount) {
    try {
      const branchId = selectedBranchId()
      const url = '/api/financial-services/float-accounts/' + f.id + '/statement?format=csv' + (branchId ? '&branchId=' + encodeURIComponent(branchId) : '')
      const res = await apiFetch(url)
      if (!res.ok) throw new Error('Statement download failed.')
      const blob = await res.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `float-statement-${f.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) { toast({ variant: 'destructive', title: 'Statement failed', description: e instanceof Error ? e.message : undefined }) }
  }

  async function settleCommissions() {
    setSaving(true)
    setError('')
    try {
      const result = await request('/commissions/settle', post({}))
      toast({ title: 'Commissions settled', description: `${result.settledCount} entries — ${formatCurrency(result.settledAmount, 'UGX')} marked settled.` })
      await loadCommissions()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to settle commissions.') }
    finally { setSaving(false) }
  }

  function openFloatDialog(f?: FloatAccount) {
    setEditingFloat(f || null)
    setFloatForm(f ? {
      name: f.name, network: f.network, accountNo: f.accountNo || '', currency: f.currency,
      providerId: f.providerId || '', merchantAccountId: f.merchantAccountId || '', openingBalance: '', openingDate: today(),
      dailyLimit: f.dailyLimit == null ? '' : String(f.dailyLimit), notes: f.notes || '',
    } : { name: '', network: 'mtn_momo', accountNo: '', currency: 'UGX', providerId: '', merchantAccountId: '', openingBalance: '', openingDate: today(), dailyLimit: '', notes: '' })
    setDialog('float')
    if (!merchantAccounts.length) {
      request('/payment-accounts').then(d => setMerchantAccounts(Array.isArray(d) ? d : [])).catch(() => {})
    }
  }

  async function saveFloat(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const body = {
        name: floatForm.name, network: floatForm.network, accountNo: floatForm.accountNo || undefined,
        currency: floatForm.currency, providerId: floatForm.providerId || undefined,
        merchantAccountId: floatForm.merchantAccountId || null, notes: floatForm.notes || undefined,
        dailyLimit: floatForm.dailyLimit === '' ? null : floatForm.dailyLimit,
        ...(editingFloat ? {} : { openingBalance: floatForm.openingBalance || '0', openingDate: floatForm.openingDate || undefined }),
      }
      if (editingFloat) await request(`/float-accounts/${editingFloat.id}`, patch(body))
      else await request('/float-accounts', post(body))
      setDialog(null)
      setEditingFloat(null)
      await load()
      toast({ title: editingFloat ? 'Float account updated' : 'Float registered' })
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.') }
    finally { setSaving(false) }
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

  // Rail-aware form helpers — the form adapts to how the money actually moves.
  const selectedProvider = providers.find(p => p.id === record.providerId)
  const providerCategory = selectedProvider?.category || ''
  const selectedFloat = floatAccounts.find(f => f.id === record.floatAccountId)
  const liveEffective = record.live && CUSTOMER_FUNDS_KINDS.has(record.kind) && Boolean(record.customerId)
  const estReportAmount = (Number(record.amount) || 0) * (Number(record.exchangeRate) || 1)
  // Mirror of the backend floatMovementSign: on digital rails the agent float
  // moves opposite to the customer wallet — deposits disburse e-money (float
  // down), withdrawals collect it (float up). Live execution and cash tills
  // flip deposit/withdrawal.
  const floatSign = (kind: string, network?: string, live?: boolean) => {
    const digital = network !== 'cash'
    if (kind === 'deposit') return digital ? (live ? 1 : -1) : 1
    if (kind === 'withdrawal') return digital ? (live ? -1 : 1) : -1
    if (kind === 'bill_payment' || kind === 'expense') return -1
    if (kind === 'commission' || kind === 'income') return 1
    return 0
  }
  const floatDelta = selectedFloat ? floatSign(record.kind, selectedFloat.network, liveEffective) * estReportAmount : 0
  const floatShort = Boolean(selectedFloat && selectedFloat.currency === record.reportCurrency && record.amount && floatDelta < 0 && Math.abs(floatDelta) > Number(selectedFloat.balance) + 0.005)
  const crossNetwork = Boolean(selectedFloat?.network && selectedProvider?.network && selectedFloat.network !== selectedProvider.network && !['cash', 'other'].includes(selectedFloat.network) && !['cash', 'other'].includes(selectedProvider.network))
  const counterpartyMeta: Record<string, { label: string; placeholder: string; hint: string }> = {
    mobile_money: { label: 'Customer MoMo number', placeholder: 'e.g. 2567…', hint: 'Mobile money prompt goes to this number.' },
    bank: { label: 'Customer bank account', placeholder: 'Account number', hint: 'The bank account the money moves to or from.' },
    transfer: { label: 'Destination account / wallet', placeholder: 'Account or wallet number', hint: 'Where the transferred money lands.' },
    bill_payment: { label: 'Biller account / reference', placeholder: 'Account or bill reference', hint: 'The biller\u2019s account or payment reference.' },
  }
  const counterpartyInfo = counterpartyMeta[providerCategory] || { label: 'Customer reference / account', placeholder: 'Optional', hint: 'Any reference that identifies the other side of this transaction.' }
  const customerQueryNorm = customerQuery.trim().toLowerCase()
  const customerOptions = customers.filter(c => c.active !== false && (!customerQueryNorm || c.name.toLowerCase().includes(customerQueryNorm) || (c.phone || '').includes(customerQueryNorm)))

  const titles: Record<string, { title: string; subtitle: string }> = {
    overview: { title: 'Financial Services', subtitle: 'Agent banking & mobile money — float, commissions and ledger posting' },
    providers: { title: 'Providers', subtitle: 'Banks, mobile money operators and agent networks you work with' },
    transactions: { title: 'Transactions', subtitle: 'Every agent banking movement, in transaction and reporting currency' },
    customers: { title: 'Customers', subtitle: 'Shared customer directory — agent banking deposits credit the wallet, withdrawals and bill payments debit it' },
    reconciliation: { title: 'Reconciliation', subtitle: 'Match register activity against provider statements' },
    float: { title: 'Float Accounts', subtitle: 'Register the mobile money, bank and cash pools that hold your agent float' },
    dayclose: { title: 'End-of-Day Closing', subtitle: 'Count each float against the expected balance and close the business day' },
    commissions: { title: 'Commission Settlement', subtitle: 'Track commissions earned per agent and mark them settled' },
  }
  const heading = titles[section]
  const sectionCanView: Record<string, boolean> = {
    overview: canViewReports || canViewRecords || canViewFloats,
    providers: canViewProviders,
    transactions: canViewRecords,
    customers: canViewCustomers,
    reconciliation: canViewReports,
    float: canViewFloats,
    dayclose: canViewReports,
    commissions: canViewReports,
  }
  const canReverse = canReverseRecord && canAccessFeature('financial_services.reversals')
  const summaryKindsPermitted = SUMMARY_KINDS.some(k => permittedRecordKinds.some(([pk]) => pk === k))
  const summaryBlockReason = !summaryKindsPermitted
    ? 'You need permission to create at least one summarizable transaction type (deposit, withdrawal, bill payment or income).'
    : !floatAccounts.some(f => f.active !== false)
      ? 'Create an active float account first — day summaries post against a float.'
      : null

  return (
    <div className="space-y-5 p-3 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{heading.title}</h1>
          <p className="text-sm text-muted-foreground">{heading.subtitle}</p>
        </div>
        {section === 'transactions' && canCreateAnyRecord && <Button size="sm" onClick={() => openRecordDialog()}><Plus className="mr-1.5 h-4 w-4" />New Transaction</Button>}
        {section === 'float' && canCreateFloat && <Button size="sm" onClick={() => openFloatDialog()}><Plus className="mr-1.5 h-4 w-4" />Register float</Button>}
      </header>

      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}

      {!sectionCanView[section] ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">You don't have permission to view this section. Contact your administrator.</CardContent></Card>
      ) : loading && !overview ? <div className="flex h-48 items-center justify-center text-muted-foreground">Loading…</div> : <>
        {section === 'overview' && <OverviewSection overview={overview} pendingCount={pendingCount} records={filteredRecords.slice(0, 8)} floats={floatAccounts} livePending={records.filter(r => r.executionMode === 'live' && ['initiating', 'pending'].includes(r.executionStatus || '')).length} canCreateKinds={permittedRecordKinds.map(([k]) => k)} onNewTransaction={openRecordDialog} canPostRecords={canPostRecords} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={canPostRecords ? postRecord : undefined} onSyncExecution={canEditRecord ? syncExecution : undefined} onReverse={canReverse ? askReverse : undefined} onDaySummary={openSummaryDialog} />}
        {section === 'providers' && <ProvidersSection providers={providers} canCreate={canCreateProvider} canEdit={canEditProvider} onAdd={() => openProviderDialog()} onEdit={openProviderDialog} onViewActivity={(p: Provider) => navigate(`/tenant/financial-services/transactions?providerId=${p.id}`)} />}
        {section === 'transactions' && <TransactionsSection records={filteredRecords} providers={providers} filters={filters} setFilters={setFilters} pendingCount={pendingCount} canPostRecords={canPostRecords} onPostPending={postAllPending} postingAll={postingAll} onPostRecord={canPostRecords ? postRecord : undefined} onSyncExecution={canEditRecord ? syncExecution : undefined} onReverse={canReverse ? askReverse : undefined} summaryBlockReason={summaryBlockReason} onOpenSummary={openSummaryDialog} />}
        {section === 'customers' && <CustomersSection customers={customers} canCreate={canCreateCustomer} canEdit={canEditCustomer} onAdd={() => openCustomerDialog()} onEdit={openCustomerDialog} onView={viewCustomerTransactions} />}
        {section === 'reconciliation' && <ReconciliationSection reconciliations={reconciliations} providers={providers} recon={recon} setRecon={setRecon} saving={saving} canManage={canCreateRecon} onSave={saveReconciliation} />}
        {section === 'float' && <FloatAccountsSection floats={floatAccounts} canEdit={canEditFloat} onEdit={openFloatDialog} onStatement={canViewFloats && canAccessFeature('financial_services.statements') ? downloadStatement : undefined} />}
        {section === 'dayclose' && <DayCloseSection preview={dayClosePreview} counts={dayCloseCounts} setCounts={setDayCloseCounts} closes={dayCloses} date={dayCloseDate} onDateChange={previewDayClose} saving={saving} canClose={canCloseDay && canAccessFeature('financial_services.day_close')} onClose={closeDay} postAdjustments={postAdjustments} setPostAdjustments={setPostAdjustments} />}
        {section === 'commissions' && <CommissionsSection rows={commissions} saving={saving} canSettle={canSettleCommissions && canAccessFeature('financial_services.settlements')} onSettle={settleCommissions} />}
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
            <div className="space-y-1.5"><Label>Network</Label>
              <Select value={provider.network || 'none'} onValueChange={v => setProvider(p => ({ ...p, network: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="Any / not specified" /></SelectTrigger>
                <SelectContent><SelectItem value="none">Any / not specified</SelectItem>{NETWORKS.map(n => <SelectItem key={n} value={n}>{netLabel(n)}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Set this when the provider is a specific network (e.g. MTN vs Airtel) — it powers cross-network agent transactions.</p>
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
            <div className="space-y-1.5"><Label htmlFor="pdlimit">Daily limit (optional)</Label><Input id="pdlimit" type="number" min="0" step="any" value={provider.dailyLimit} onChange={e => setProvider(p => ({ ...p, dailyLimit: e.target.value }))} placeholder="Max register volume per day" /><p className="text-xs text-muted-foreground">Caps the day's transaction volume on this provider — enforced when the limits feature is on.</p></div>
            <div className="space-y-1.5"><Label htmlFor="pref">Reference / agent ID (optional)</Label><Input id="pref" value={provider.reference} onChange={e => setProvider(p => ({ ...p, reference: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="pnotes">Notes (optional)</Label><Input id="pnotes" value={provider.notes} onChange={e => setProvider(p => ({ ...p, notes: e.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingProvider ? 'Save changes' : 'Add provider'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'customer'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingCustomer ? 'Edit Customer' : 'Add Customer'}</DialogTitle><DialogDescription>Shared customer directory — the wallet activates on the first agent banking transaction. Wallets use the business currency.</DialogDescription></DialogHeader>
          <form onSubmit={saveCustomer} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="cname">Full name *</Label><Input id="cname" required value={customer.name} onChange={e => setCustomer(c => ({ ...c, name: e.target.value }))} placeholder="Customer name" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="cphone">Phone</Label><Input id="cphone" value={customer.phone} onChange={e => setCustomer(c => ({ ...c, phone: e.target.value }))} placeholder="+256…" /></div>
              <div className="space-y-1.5"><Label htmlFor="cemail">Email</Label><Input id="cemail" type="email" value={customer.email} onChange={e => setCustomer(c => ({ ...c, email: e.target.value }))} /></div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="cidnum">ID number</Label><Input id="cidnum" value={customer.idNumber} onChange={e => setCustomer(c => ({ ...c, idNumber: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="cnotes">Notes (optional)</Label><Input id="cnotes" value={customer.notes} onChange={e => setCustomer(c => ({ ...c, notes: e.target.value }))} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingCustomer ? 'Save changes' : 'Add customer'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'float'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editingFloat ? 'Edit Float Account' : 'Register Float'}</DialogTitle><DialogDescription>Declare a pool of agent money — a MoMo merchant wallet, bank account, till or cash float. Optionally link a connected mobile money or bank account for live execution and balance checks.</DialogDescription></DialogHeader>
          <form onSubmit={saveFloat} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="fname">Float name *</Label><Input id="fname" required value={floatForm.name} onChange={e => setFloatForm(f => ({ ...f, name: e.target.value }))} placeholder="MTN MoMo Merchant Wallet" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Network</Label>
                <Select value={floatForm.network} onValueChange={v => setFloatForm(f => ({ ...f, network: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{NETWORKS.map(n => <SelectItem key={n} value={n}>{netLabel(n)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="facct">Account / till / wallet no.</Label><Input id="facct" value={floatForm.accountNo} onChange={e => setFloatForm(f => ({ ...f, accountNo: e.target.value }))} placeholder="2567…" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Provider</Label>
                <Select value={floatForm.providerId || 'none'} onValueChange={v => setFloatForm(f => ({ ...f, providerId: v === 'none' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">None</SelectItem>{providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Currency</Label><Input maxLength={3} value={floatForm.currency} onChange={e => setFloatForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))} /></div>
            </div>
            <div className="space-y-1.5"><Label>Connected payment account</Label>
              <Select value={floatForm.merchantAccountId || 'none'} onValueChange={v => setFloatForm(f => ({ ...f, merchantAccountId: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="None — manual float only" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None — manual float only</SelectItem>
                  {merchantAccounts.filter((a: any) => a.status === 'active').map((a: any) => <SelectItem key={a.id} value={a.id}>{a.label} · {a.provider}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Linking enables live execution — real mobile money prompts and payouts — plus provider balance checks.</p>
            </div>
            {!editingFloat && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="fopen">Opening float</Label><Input id="fopen" type="number" min="0" step="any" value={floatForm.openingBalance} onChange={e => setFloatForm(f => ({ ...f, openingBalance: e.target.value }))} placeholder="0" /></div>
                <div className="space-y-1.5"><Label htmlFor="fopendate">As of</Label><Input id="fopendate" type="date" value={floatForm.openingDate} onChange={e => setFloatForm(f => ({ ...f, openingDate: e.target.value }))} /></div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="fdlimit">Daily limit (optional)</Label><Input id="fdlimit" type="number" min="0" step="any" value={floatForm.dailyLimit} onChange={e => setFloatForm(f => ({ ...f, dailyLimit: e.target.value }))} placeholder="Max volume per day" /></div>
              <div className="space-y-1.5"><Label htmlFor="fnotes">Notes</Label><Input id="fnotes" value={floatForm.notes} onChange={e => setFloatForm(f => ({ ...f, notes: e.target.value }))} /></div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingFloat ? 'Save changes' : 'Register float'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(viewCustomer)} onOpenChange={o => !o && setViewCustomer(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{viewCustomer?.name} — Wallet</DialogTitle><DialogDescription>Balance {viewCustomer ? formatCurrency(Number(viewCustomer.walletBalance), viewCustomer.currency) : ''} · recent transactions</DialogDescription></DialogHeader>
          <RecordsTable records={customerTxns} showPosting={false} />
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(reverseTarget)} onOpenChange={o => !o && setReverseTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse transaction</DialogTitle>
            <DialogDescription>
              {reverseTarget ? `${reverseTarget.reference} — ${KIND_LABELS[reverseTarget.kind] || reverseTarget.kind} ${formatCurrency(Number(reverseTarget.reportAmount), reverseTarget.reportCurrency)}` : ''}
              {' '}This mirrors the customer wallet, float and ledger entries. Live records can only be reversed after the provider confirms.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reversal-reason">Reason (optional)</Label>
            <Input id="reversal-reason" value={reverseReason} onChange={e => setReverseReason(e.target.value)} placeholder="e.g. Wrong amount keyed in" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={confirmReverse} disabled={saving}>{saving ? 'Reversing…' : 'Reverse transaction'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'record'} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Transaction</DialogTitle><DialogDescription>{KIND_HINTS[record.kind]}</DialogDescription></DialogHeader>
          <form onSubmit={saveRecord} className="space-y-4">
            <div className="space-y-1.5"><Label>Action</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {RECORD_KIND_OPTIONS.filter(([k]) => canCreateKind(k)).map(([k, l]) => (
                  <button type="button" key={k} onClick={() => setRecord(r => ({ ...r, kind: k }))}
                    className={cn('rounded-lg border px-2 py-2.5 text-sm font-medium transition-colors', record.kind === k ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}>
                    {AGENT_KIND_LABELS[k] || l}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5"><Label>Provider / network</Label>
              <Select value={record.providerId || 'none'} onValueChange={v => {
                const cat = v === 'none' ? '' : providers.find(p => p.id === v)?.category || ''
                const cust = customers.find(c => c.id === record.customerId)
                setRecord(r => ({ ...r, providerId: v === 'none' ? '' : v, counterpartyRef: r.counterpartyRef || (cat === 'mobile_money' ? cust?.phone || '' : '') }))
              }}>
                <SelectTrigger><SelectValue placeholder="Select provider" /></SelectTrigger>
                <SelectContent><SelectItem value="none">No provider</SelectItem>{providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name} · {title(p.category)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {CUSTOMER_FUNDS_KINDS.has(record.kind) && (
              <div className="space-y-1.5">
                <Label>Customer</Label>
                <Input placeholder="Search customer by name or phone…" value={customerQuery} onChange={e => setCustomerQuery(e.target.value)} />
                <Select value={record.customerId || 'none'} onValueChange={v => {
                  const cust = customers.find(c => c.id === v)
                  setRecord(r => ({ ...r, customerId: v === 'none' ? '' : v, live: v === 'none' ? false : r.live, counterpartyRef: r.counterpartyRef || (providerCategory === 'mobile_money' ? cust?.phone || '' : '') }))
                }}>
                  <SelectTrigger><SelectValue placeholder="Select customer (optional)" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No customer (walk-in)</SelectItem>{customerOptions.map(c => <SelectItem key={c.id} value={c.id}>{c.name} · {c.phone || 'no phone'} · {formatCurrency(Number(c.walletBalance), c.currency)}</SelectItem>)}</SelectContent>
                </Select>
                {customerQueryNorm && <p className="text-xs text-muted-foreground">{customerOptions.length} match{customerOptions.length === 1 ? '' : 'es'} — pick the customer or leave as walk-in.</p>}
                <p className="text-xs text-muted-foreground">{record.kind === 'deposit' ? 'Credits the customer wallet.' : 'Debits the customer wallet — insufficient balance is rejected.'} Provider commission &amp; charge are recorded automatically.</p>
              </div>
            )}
            {CUSTOMER_FUNDS_KINDS.has(record.kind) && (
              <div className="space-y-1.5">
                <Label htmlFor="rcp">{counterpartyInfo.label}</Label>
                <Input id="rcp" value={record.counterpartyRef} onChange={e => setRecord(r => ({ ...r, counterpartyRef: e.target.value }))} placeholder={counterpartyInfo.placeholder} />
                <p className="text-xs text-muted-foreground">
                  {counterpartyInfo.hint}
                  {providerCategory === 'mobile_money' && record.customerId && customers.find(c => c.id === record.customerId)?.phone && !record.counterpartyRef && ` Using the customer's number on file.`}
                </p>
              </div>
            )}
            <div className="space-y-1.5"><Label>Float account</Label>
              <Select value={record.floatAccountId || 'none'} onValueChange={v => setRecord(r => ({ ...r, floatAccountId: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="General float (optional)" /></SelectTrigger>
                <SelectContent><SelectItem value="none">General float</SelectItem>{floatAccounts.filter(f => f.active !== false).map(f => <SelectItem key={f.id} value={f.id}>{f.name} · {formatCurrency(Number(f.balance), f.currency)}</SelectItem>)}</SelectContent>
              </Select>
              <p className={cn('text-xs', floatShort ? 'font-medium text-rose-600' : 'text-muted-foreground')}>
                {selectedFloat
                  ? `Available: ${formatCurrency(Number(selectedFloat.balance), selectedFloat.currency)} → after this: ${formatCurrency(Number(selectedFloat.balance) + (selectedFloat.currency === record.reportCurrency ? floatDelta : 0), selectedFloat.currency)}`
                  : 'The MoMo/bank/cash pool this movement hits — powers per-float balances and daily float reports.'}
                {floatShort && ' Insufficient float — this would overdraw the pool.'}
                {crossNetwork && ` Cross-network: customer on ${netLabel(selectedProvider!.network)} rail, funded from your ${netLabel(selectedFloat!.network)} float.`}
              </p>
            </div>
            {record.customerId && CUSTOMER_FUNDS_KINDS.has(record.kind) && canAccessLive && (
              <label className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">
                <input type="checkbox" className="mt-0.5" checked={record.live} onChange={e => setRecord(r => ({ ...r, live: e.target.checked }))} />
                <span>
                  <span className="font-medium">Execute live — send a real mobile money prompt</span>
                  <span className="block text-xs text-muted-foreground">
                    {record.kind === 'deposit'
                      ? 'Sends a mobile money collection request to the MoMo number above — the journal posts when the provider confirms.'
                      : 'Sends a mobile money payout to the MoMo number above — the journal posts when the provider confirms.'}
                  </span>
                </span>
              </label>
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
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" disabled={saving || floatShort}>{saving ? 'Saving…' : floatShort ? 'Insufficient float' : 'Record transaction'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* End-of-day summary — for agents too busy to key in every transaction */}
      <Dialog open={summaryOpen} onOpenChange={setSummaryOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>End-of-day summary</DialogTitle>
            <DialogDescription>
              Too busy to record each transaction? Enter the day's totals per type — the system posts one aggregated entry per type, so float balances and reports stay accurate without per-customer detail.
            </DialogDescription>
          </DialogHeader>
          {summaryBlockReason && (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{summaryBlockReason}</span>
              {!floatAccounts.some(f => f.active !== false) && canCreateFloat && (
                <Button size="sm" variant="outline" onClick={() => { setSummaryOpen(false); openFloatDialog() }}>Create float account</Button>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Business date</Label><Input type="date" value={summaryForm.businessDate} onChange={e => setSummaryForm(f => ({ ...f, businessDate: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Float account *</Label>
              <Select value={summaryForm.floatAccountId} onValueChange={v => setSummaryForm(f => ({ ...f, floatAccountId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select float" /></SelectTrigger>
                <SelectContent>{floatAccounts.filter(f => f.active !== false).map(f => <SelectItem key={f.id} value={f.id}>{f.name} ({f.currency})</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Provider (optional)</Label>
              <Select value={summaryForm.providerId || 'none'} onValueChange={v => setSummaryForm(f => ({ ...f, providerId: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="All providers" /></SelectTrigger>
                <SelectContent><SelectItem value="none">All providers</SelectItem>{providers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Note (optional)</Label><Input value={summaryForm.notes} onChange={e => setSummaryForm(f => ({ ...f, notes: e.target.value }))} placeholder="e.g. missed morning rush" /></div>
          </div>
          <div className="space-y-2">
            <Label>Day totals — transactions &amp; amount per type</Label>
            <div className="rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead>Type</TableHead><TableHead className="w-32 text-right"># Transactions</TableHead><TableHead className="w-40 text-right">Total amount</TableHead></TableRow></TableHeader>
                <TableBody>
                  {SUMMARY_KINDS.filter(k => permittedRecordKinds.some(([pk]) => pk === k)).map(k => {
                    const entry = summaryForm.entries[k] || { count: '', amount: '' }
                    return (
                      <TableRow key={k}>
                        <TableCell className="text-sm">{KIND_LABELS[k]}</TableCell>
                        <TableCell><Input className="h-8 text-right" type="number" min="0" step="1" placeholder="0" value={entry.count} onChange={e => setSummaryEntry(k, 'count', e.target.value)} /></TableCell>
                        <TableCell><Input className="h-8 text-right" type="number" min="0" step="any" placeholder="0.00" value={entry.amount} onChange={e => setSummaryEntry(k, 'amount', e.target.value)} /></TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">Amounts are totals in the float's currency. One summary per type per float per day — to fix a mistake, reverse the summary entry first.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSummaryOpen(false)}>Cancel</Button>
            <Button onClick={submitSummary} disabled={summarySaving || Boolean(summaryBlockReason)}>{summarySaving ? 'Posting…' : 'Record summary'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Section components ───

function OverviewSection({ overview, pendingCount, records, floats = [], livePending = 0, canCreateKinds = [], onNewTransaction, onDaySummary, canPostRecords, onPostPending, postingAll, onPostRecord, onSyncExecution, onReverse }: any) {
  const o = overview || {}
  const byKind = new Map<string, number>()
  const customerFunds = new Map<string, number>()
  const todayTotals = new Map<string, number>()
  for (const t of o.totals || []) {
    byKind.set(t.kind + '|' + t.currency, Number(t.amount))
    if (CUSTOMER_FUNDS_KINDS.has(t.kind)) {
      const sign = t.kind === 'deposit' ? 1 : -1
      customerFunds.set(t.currency, (customerFunds.get(t.currency) || 0) + sign * Number(t.amount))
    }
  }
  for (const d of o.byDay || []) {
    if (d.day !== today()) continue
    const amt = Number(d.amount) || 0
    todayTotals.set(d.kind + '|' + d.currency, (todayTotals.get(d.kind + '|' + d.currency) || 0) + amt)
  }
  const todayList = (kinds: string[]) => [...todayTotals.entries()]
    .filter(([k]) => kinds.includes(k.split('|')[0]))
    .map(([k, v]) => ({ currency: k.split('|')[1], amount: v }))
  const activeFloats = (floats as FloatAccount[]).filter(f => f.active !== false)
  const quickActions: [string, string][] = ([['deposit', 'Cash In'], ['withdrawal', 'Cash Out'], ['transfer', 'Send Money'], ['bill_payment', 'Pay Bill']] as [string, string][]).filter(([k]) => canCreateKinds.includes(k))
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
      {pendingCount > 0 && canPostRecords && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4" />
            {pendingCount} transaction{pendingCount === 1 ? '' : 's'} not yet posted to the ledger.
          </div>
          <Button size="sm" variant="outline" onClick={onPostPending} disabled={postingAll}>{postingAll ? 'Posting…' : 'Post all to ledger'}</Button>
        </div>
      )}
      {livePending > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-sky-700 dark:text-sky-400">
            <Clock className="h-4 w-4" />
            {livePending} live payment{livePending === 1 ? '' : 's'} awaiting provider confirmation.
          </div>
        </div>
      )}
      {activeFloats.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {activeFloats.map(f => (
            <Card key={f.id} className="border-l-4" >
              <CardHeader className="pb-1"><CardTitle className="flex items-center justify-between text-sm font-medium text-muted-foreground"><span className="truncate">{f.name}</span><Badge variant="outline" className="text-[10px]">{netLabel(f.network)}</Badge></CardTitle></CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{formatCurrency(Number(f.balance), f.currency)}</div>
                <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{f.merchantAccountId ? 'Linked · live' : 'Manual float'}</span>
                  <span>opened {formatCurrency(Number(f.openingBalance), f.currency)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {quickActions.length > 0 && (
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {quickActions.map(([kind, label]) => (
            <Button key={kind} variant="default" className="h-auto min-h-24 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-lg px-4 py-3 text-left shadow-sm transition-colors" onClick={() => onNewTransaction(kind)}>
              <span className="flex w-full items-center gap-2">
                {kind === 'deposit' ? <ArrowDownLeft className="h-5 w-5 shrink-0" /> : kind === 'withdrawal' ? <ArrowUpRight className="h-5 w-5 shrink-0" /> : kind === 'transfer' ? <ArrowLeftRight className="h-5 w-5 shrink-0" /> : <ReceiptText className="h-5 w-5 shrink-0" />}
                <span className="min-w-0 break-words text-sm font-semibold">{label}</span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0" />
              </span>
              <span className="w-full break-words text-xs font-normal leading-relaxed text-primary-foreground/85">{KIND_HINTS[kind]}</span>
            </Button>
          ))}
          {onDaySummary && (
            <Button variant="default" className="h-auto min-h-24 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-lg px-4 py-3 text-left shadow-sm transition-colors" onClick={onDaySummary}>
              <span className="flex w-full items-center gap-2">
                <ReceiptText className="h-5 w-5 shrink-0" />
                <span className="min-w-0 break-words text-sm font-semibold">Day summary</span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0" />
              </span>
              <span className="w-full break-words text-xs font-normal leading-relaxed text-primary-foreground/85">Too busy? Post the day's totals per type in one go.</span>
            </Button>
          )}
        </div>
      )}
      {quickActions.length === 0 && onDaySummary && (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={onDaySummary}><ReceiptText className="mr-1.5 h-4 w-4" />Day summary</Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Today's deposits</CardTitle></CardHeader><CardContent className="space-y-1">{todayList(['deposit']).length ? todayList(['deposit']).map(v => <div key={v.currency} className="text-xl font-bold">{formatCurrency(v.amount, v.currency)}</div>) : <div className="text-xl font-bold text-muted-foreground">—</div>}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Today's withdrawals</CardTitle></CardHeader><CardContent className="space-y-1">{todayList(['withdrawal']).length ? todayList(['withdrawal']).map(v => <div key={v.currency} className="text-xl font-bold">{formatCurrency(v.amount, v.currency)}</div>) : <div className="text-xl font-bold text-muted-foreground">—</div>}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Today's commissions</CardTitle></CardHeader><CardContent className="space-y-1">{todayList(['commission']).length ? todayList(['commission']).map(v => <div key={v.currency} className="text-xl font-bold">{formatCurrency(v.amount, v.currency)}</div>) : <div className="text-xl font-bold text-muted-foreground">—</div>}</CardContent></Card>
      </div>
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
          <RecordsTable records={records} showPosting onPostRecord={onPostRecord} onSyncExecution={onSyncExecution} onReverse={onReverse} />
        </CardContent>
      </Card>
    </div>
  )
}

function ProvidersSection({ providers, canCreate, canEdit, onAdd, onEdit, onViewActivity }: any) {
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
        <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Category</TableHead><TableHead>Country</TableHead><TableHead>Commission</TableHead><TableHead>Charge</TableHead><TableHead className="text-right">Transactions</TableHead><TableHead className="text-right">Volume</TableHead><TableHead className="text-right">Floats</TableHead><TableHead>Status</TableHead><TableHead>{" "}</TableHead></TableRow></TableHeader>
          <TableBody>
            {providers.length === 0 && <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">No providers yet — add your first mobile money or bank provider.</TableCell></TableRow>}
            {providers.map((p: Provider) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.name}{p.reference && <div className="text-xs text-muted-foreground">{p.reference}</div>}</TableCell>
                <TableCell>{title(p.category)}{p.network && <div className="text-xs text-muted-foreground">{netLabel(p.network)}</div>}</TableCell>
                <TableCell>{p.country}</TableCell>
                <TableCell>{feeLabel(p.commissionType, p.commissionValue)}</TableCell>
                <TableCell>{feeLabel(p.chargeType, p.chargeValue)}</TableCell>
                <TableCell className="text-right">
                  {p.transactionCount ?? 0}
                  {p.lastActivity && <div className="text-xs text-muted-foreground">last {fmtDate(p.lastActivity)}</div>}
                </TableCell>
                <TableCell className="text-right">
                  {(p.volumes || []).length
                    ? p.volumes!.map(v => <div key={v.currency}>{formatCurrency(v.amount, v.currency)}</div>)
                    : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right">{p.floatCount ?? 0}</TableCell>
                <TableCell>{p.active === false ? <Badge variant="secondary">Inactive</Badge> : <Badge className="bg-emerald-600 hover:bg-emerald-600">Active</Badge>}</TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onViewActivity(p)}>Activity</Button>
                    {canEdit && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onEdit(p)}>Edit</Button>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      </CardContent>
    </Card>
  )
}

function RecordsTable({ records, showPosting, onPostRecord, onSyncExecution, onReverse }: any) {
  return (
    <div className="overflow-x-auto">
    <Table>
      <TableHeader><TableRow>
        <TableHead>Date</TableHead><TableHead>Reference</TableHead><TableHead>Type</TableHead><TableHead>Provider</TableHead>
        <TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Report ccy</TableHead>
        {showPosting && <TableHead>Ledger</TableHead>}
      </TableRow></TableHeader>
      <TableBody>
        {records.length === 0 && <TableRow><TableCell colSpan={showPosting ? 7 : 6} className="py-10 text-center text-muted-foreground">No transactions found.</TableCell></TableRow>}
        {records.map((r: RecordRow) => (
          <TableRow key={r.id} className={r.reversedAt ? 'opacity-60' : undefined}>
            <TableCell className="whitespace-nowrap">{fmtDate(r.businessDate)}</TableCell>
            <TableCell><div className="font-medium">{r.reference}</div>{r.counterpartyRef && <div className="text-xs text-muted-foreground">{r.counterpartyRef}</div>}{r.description && <div className="max-w-48 truncate text-xs text-muted-foreground">{r.description}</div>}{r.reversedAt && <Badge variant="outline" className="mt-1 border-rose-500/30 bg-rose-500/10 text-[10px] text-rose-600">Reversed</Badge>}{r.reversalOfId && <Badge variant="outline" className="mt-1 border-sky-500/30 bg-sky-500/10 text-[10px] text-sky-600">Reversal</Badge>}{r.entryMode === 'summary' && <Badge variant="outline" className="mt-1 border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600">Summary{r.transactionCount ? ` ×${r.transactionCount}` : ''}</Badge>}{r.entryMode === 'adjustment' && <Badge variant="outline" className="mt-1 border-violet-500/30 bg-violet-500/10 text-[10px] text-violet-600">Day-close adj.</Badge>}</TableCell>
            <TableCell>{kindBadge(r.kind)}</TableCell>
            <TableCell>{r.providerName || '—'}</TableCell>
            <TableCell className="text-right font-medium">{formatCurrency(Number(r.amount), r.currency)}</TableCell>
            <TableCell className="text-right">{formatCurrency(Number(r.reportAmount), r.reportCurrency)}</TableCell>
            {showPosting && <TableCell>
              <div className="flex flex-wrap items-center gap-2">
                {postingBadge(r.postingStatus)}
                {executionBadge(r.executionStatus)}
                {r.executionMode === 'live' && ['initiating', 'pending'].includes(r.executionStatus || '') && onSyncExecution &&
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onSyncExecution(r.id)}>Sync</Button>}
                {r.postingStatus === 'unposted' && !r.paymentId && onPostRecord && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onPostRecord(r.id)}>Post</Button>}
                {onReverse && !r.reversedAt && !r.reversalOfId &&
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" onClick={() => onReverse(r)}>Reverse</Button>}
              </div>
            </TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>
  )
}

function TransactionsSection({ records, providers, filters, setFilters, pendingCount, canPostRecords, onPostPending, postingAll, onPostRecord, onSyncExecution, onReverse, summaryBlockReason, onOpenSummary }: any) {
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div><CardTitle className="text-base">Transaction Register</CardTitle><p className="text-sm text-muted-foreground">Every agent banking movement, in transaction and reporting currency.</p></div>
          <div className="flex gap-2">
            <Button variant="default" size="sm" onClick={onOpenSummary} title={summaryBlockReason || undefined} className="shadow-sm"><ReceiptText className="mr-1.5 h-4 w-4" />Day summary</Button>
            {canPostRecords && pendingCount > 0 && <Button variant="outline" size="sm" onClick={onPostPending} disabled={postingAll}><Landmark className="mr-1.5 h-4 w-4" />{postingAll ? 'Posting…' : `Post ${pendingCount} pending`}</Button>}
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
        <RecordsTable records={records} showPosting onPostRecord={onPostRecord} onSyncExecution={onSyncExecution} onReverse={onReverse} />
      </CardContent>
    </Card>
  )
}

function CustomersSection({ customers, canCreate, canEdit, onAdd, onEdit, onView }: any) {
  const totalBalance = customers.reduce((sum: number, c: Customer) => sum + Number(c.walletBalance || 0), 0)
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle className="text-base">Customer Wallets</CardTitle><p className="text-sm text-muted-foreground">{customers.length} customer{customers.length === 1 ? '' : 's'} · total balance {formatCurrency(totalBalance, customers[0]?.currency || 'UGX')}</p></div>
        {canCreate && <Button size="sm" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />Add customer</Button>}
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Phone</TableHead><TableHead>ID</TableHead><TableHead className="text-right">Wallet Balance</TableHead><TableHead className="text-right">Transactions</TableHead><TableHead>Status</TableHead><TableHead>{" "}</TableHead></TableRow></TableHeader>
          <TableBody>
            {customers.length === 0 && <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">No customers yet — add your first wallet customer.</TableCell></TableRow>}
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
                  {canEdit && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onEdit(c)}>Edit</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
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
          <div className="overflow-x-auto">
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
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function FloatAccountsSection({ floats, canEdit, onEdit, onStatement }: any) {
  const { toast } = useToast()
  const showActions = canEdit || Boolean(onStatement) || floats.some((f: FloatAccount) => f.merchantAccountId)
  const [checking, setChecking] = useState<string | null>(null)

  async function checkProviderBalance(f: FloatAccount) {
    setChecking(f.id)
    try {
      const r = await request(`/float-accounts/${f.id}/provider-balance`)
      toast({ title: `${f.name}: ${formatCurrency(Number(r.balance), r.currency || f.currency)}`, description: 'Live balance from the connected payment account.' })
    } catch (e) { toast({ variant: 'destructive', title: 'Balance check failed', description: e instanceof Error ? e.message : undefined }) }
    finally { setChecking(null) }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div><CardTitle className="text-base">Float Accounts</CardTitle><p className="text-sm text-muted-foreground">Pools of agent money — mobile money wallets, bank accounts, tills and cash floats. Balance = opening float plus register movement.</p></div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Float</TableHead><TableHead>Network</TableHead><TableHead>Account No.</TableHead><TableHead>Provider</TableHead><TableHead>Live link</TableHead><TableHead className="text-right">Opening</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Status</TableHead>{showActions && <TableHead>{' '}</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {floats.length === 0 && <TableRow><TableCell colSpan={showActions ? 9 : 8} className="py-10 text-center text-muted-foreground">No float accounts yet — register the MoMo wallets, bank accounts or tills you operate.</TableCell></TableRow>}
            {floats.map((f: FloatAccount) => (
              <TableRow key={f.id}>
                <TableCell className="font-medium">{f.name}{f.notes && <div className="max-w-48 truncate text-xs text-muted-foreground">{f.notes}</div>}</TableCell>
                <TableCell>{netLabel(f.network)}</TableCell>
                <TableCell className="text-muted-foreground">{f.accountNo || '—'}</TableCell>
                <TableCell>{f.providerName || '—'}</TableCell>
                <TableCell>
                  {f.merchantAccountId
                    ? <Badge variant="outline" className={f.merchantAccountStatus === 'active' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600' : 'border-amber-500/30 bg-amber-500/10 text-amber-600'}>{f.merchantAccountLabel || 'Linked'}{f.merchantAccountStatus !== 'active' ? ' (inactive)' : ''}</Badge>
                    : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right">{formatCurrency(Number(f.openingBalance), f.currency)}</TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(Number(f.balance), f.currency)}</TableCell>
                <TableCell>{f.active === false ? <Badge variant="secondary">Inactive</Badge> : <Badge className="bg-emerald-600 hover:bg-emerald-600">Active</Badge>}</TableCell>
                {showActions && <TableCell>
                  <div className="flex gap-1">
                    {onStatement && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onStatement(f)}>Statement</Button>}
                    {f.merchantAccountId && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={checking === f.id} onClick={() => void checkProviderBalance(f)}>{checking === f.id ? 'Checking…' : 'Balance'}</Button>}
                    {canEdit && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onEdit(f)}>Edit</Button>}
                  </div>
                </TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      </CardContent>
    </Card>
  )
}
function DayCloseSection({ preview, counts, setCounts, closes, date, onDateChange, saving, canClose, onClose, postAdjustments, setPostAdjustments }: any) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader><CardTitle className="text-base">Close the day</CardTitle><p className="text-sm text-muted-foreground">Count each float against its expected end-of-day balance. Variances flag mismatches to investigate before closing.</p></CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>Business date</Label><Input type="date" value={date} onChange={e => onDateChange(e.target.value)} /></div>
          {preview === null ? <p className="text-sm text-muted-foreground">Pick a date to load expected float balances.</p> : preview.length === 0 ? <p className="text-sm text-muted-foreground">No float accounts registered for this branch.</p> : (
            <div className="space-y-2">
              {preview.map((f: any) => {
                const counted = counts[f.id]
                const variance = counted === undefined || counted === '' ? null : Math.round((Number(counted) - f.expected) * 100) / 100
                return (
                  <div key={f.id} className="rounded-lg border p-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium">{f.name}</span>
                      <Badge variant="outline" className="text-[10px]">{netLabel(f.network)}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">Expected {formatCurrency(f.expected, f.currency)}</div>
                    <Input className="mt-2 h-8" type="number" min="0" step="any" placeholder="Counted balance" value={counted ?? ''} onChange={e => setCounts((c: any) => ({ ...c, [f.id]: e.target.value }))} />
                    {variance !== null && <div className={cn('mt-1 text-xs font-medium', Math.abs(variance) > 0.005 ? 'text-rose-600' : 'text-emerald-600')}>{variance === 0 ? 'Matches' : `Variance ${formatCurrency(variance, f.currency)}`}</div>}
                  </div>
                )
              })}
            </div>
          )}
          {canClose && preview !== null && preview.length > 0 && (
            <div className="space-y-2">
              <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={postAdjustments} onChange={e => setPostAdjustments(e.target.checked)} />
                <span>Post variance adjustments — bring each float's books in line with the physical count (surplus → income, shortage → expense).</span>
              </label>
              <Button className="w-full" onClick={onClose} disabled={saving}>{saving ? 'Closing…' : 'Close this day'}</Button>
            </div>
          )}
          {!canClose && <p className="text-xs text-muted-foreground">Closing requires the accounts permission and the day-close feature.</p>}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle className="text-base">Closed days</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead>Variances</TableHead><TableHead>Notes</TableHead><TableHead>Closed</TableHead></TableRow></TableHeader>
            <TableBody>
              {closes.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No days closed yet.</TableCell></TableRow>}
              {closes.map((c: DayClose) => {
                const vs = (c.variances || []).filter(v => v.variance !== null && Math.abs(v.variance) > 0.005)
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{fmtDate(c.businessDate)}</TableCell>
                    <TableCell><Badge className="bg-emerald-600 hover:bg-emerald-600">{title(c.status)}</Badge></TableCell>
                    <TableCell>{vs.length ? <span className="text-rose-600">{vs.length} float{vs.length === 1 ? '' : 's'} off</span> : <span className="text-emerald-600">All matched</span>}</TableCell>
                    <TableCell className="max-w-40 truncate text-muted-foreground">{c.notes || '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{fmtDate(c.createdAt)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function CommissionsSection({ rows, saving, canSettle, onSettle }: any) {
  const pending = rows.reduce((s: number, r: CommissionRow) => s + r.pending, 0)
  const settled = rows.reduce((s: number, r: CommissionRow) => s + r.settled, 0)
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader><CardTitle className="text-base">Settle commissions</CardTitle><p className="text-sm text-muted-foreground">Mark pending commission earnings as paid out to each agent.</p></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Pending</div><div className="text-lg font-bold">{formatCurrency(pending, 'UGX')}</div></CardContent></Card>
            <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Settled</div><div className="text-lg font-bold text-emerald-600">{formatCurrency(settled, 'UGX')}</div></CardContent></Card>
          </div>
          {canSettle
            ? <Button className="w-full" onClick={onSettle} disabled={saving || pending <= 0}>{saving ? 'Settling…' : 'Settle all pending'}</Button>
            : <p className="text-xs text-muted-foreground">Settling requires the accounts permission and the commission-settlement feature.</p>}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle className="text-base">Per-agent commissions</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Agent</TableHead><TableHead className="text-right">Entries</TableHead><TableHead className="text-right">Pending</TableHead><TableHead className="text-right">Settled</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={4} className="py-10 text-center text-muted-foreground">No commission entries yet.</TableCell></TableRow>}
              {rows.map((r: CommissionRow) => (
                <TableRow key={r.userId || 'unknown'}>
                  <TableCell className="font-medium">{r.userName}</TableCell>
                  <TableCell className="text-right">{r.recordCount}</TableCell>
                  <TableCell className="text-right">{formatCurrency(r.pending, 'UGX')}</TableCell>
                  <TableCell className="text-right text-emerald-600">{formatCurrency(r.settled, 'UGX')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
