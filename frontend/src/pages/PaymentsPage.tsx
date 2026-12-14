import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { paymentsApi, type PaymentTransactionRecord, type PaymentInvoiceRecord, type MerchantPaymentAccountRecord, type PaymentSummary } from '@/lib/api'
import { formatCurrency, formatDisplayDate, getTenantCountry, getTenantCurrency } from '@/lib/utils'
import QRCode from 'qrcode'
import {
  CreditCard, Smartphone, QrCode, Banknote, RefreshCw, Plus, XCircle,
  Undo2, Settings2, AlertTriangle, Clock, ExternalLink,
} from 'lucide-react'

const STATUS_STYLES: Record<string, string> = {
  CREATED: 'bg-slate-100 text-slate-700',
  PENDING: 'bg-amber-100 text-amber-800',
  CUSTOMER_ACTION_REQUIRED: 'bg-amber-100 text-amber-800',
  PROCESSING: 'bg-blue-100 text-blue-800',
  AUTHORIZED: 'bg-blue-100 text-blue-800',
  SUCCESSFUL: 'bg-emerald-100 text-emerald-800',
  SETTLED: 'bg-emerald-200 text-emerald-900',
  FAILED: 'bg-red-100 text-red-800',
  EXPIRED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-200 text-slate-700',
  REVERSED: 'bg-orange-100 text-orange-800',
  PARTIALLY_REFUNDED: 'bg-orange-100 text-orange-800',
  REFUNDED: 'bg-purple-100 text-purple-800',
  DISPUTED: 'bg-red-100 text-red-800',
}

const METHOD_LABELS: Record<string, string> = {
  mobile_money: 'Mobile Money',
  card: 'Bank Card',
  qr: 'QR Payment',
  bank_transfer: 'Bank Transfer',
}

function StatusBadge({ status }: { status: string }) {
  return <Badge className={STATUS_STYLES[status] || 'bg-slate-100 text-slate-700'}>{status.replace(/_/g, ' ')}</Badge>
}

function methodIcon(method: string) {
  if (method === 'mobile_money') return <Smartphone className="h-4 w-4" />
  if (method === 'card') return <CreditCard className="h-4 w-4" />
  if (method === 'qr') return <QrCode className="h-4 w-4" />
  return <Banknote className="h-4 w-4" />
}

export default function PaymentsPage() {
  const { toast } = useToast()
  const { hasPermission } = useAuth()
  const canView = hasPermission('canViewPayments') || hasPermission('*')
  const canCreate = hasPermission('canCreatePayments') || hasPermission('*')
  const canRefund = hasPermission('canRefundPayments') || hasPermission('*')
  const canManageAccounts = hasPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']) || hasPermission('*')
  const canViewSettlements = hasPermission('canViewPaymentSettlements') || hasPermission('*')

  const [summary, setSummary] = useState<PaymentSummary | null>(null)
  const [payments, setPayments] = useState<PaymentTransactionRecord[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ status: '', method: '', search: '' })
  const [accounts, setAccounts] = useState<MerchantPaymentAccountRecord[]>([])
  const [adapters, setAdapters] = useState<any[]>([])
  const [devices, setDevices] = useState<any[]>([])
  const [settlements, setSettlements] = useState<any[]>([])
  const [reconciliation, setReconciliation] = useState<any>(null)
  const [invoices, setInvoices] = useState<PaymentInvoiceRecord[]>([])
  const [invoiceTotal, setInvoiceTotal] = useState(0)
  const [invoicePage, setInvoicePage] = useState(1)
  const [invoiceFilters, setInvoiceFilters] = useState({ status: '', search: '' })
  const [invoiceSummary, setInvoiceSummary] = useState<any>(null)
  const [selectedInvoice, setSelectedInvoice] = useState<{ invoice: PaymentInvoiceRecord; items: PaymentTransactionRecord[]; total: number } | null>(null)
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [collectInvoice, setCollectInvoice] = useState<PaymentInvoiceRecord | null>(null)
  const [intentResult, setIntentResult] = useState<{ payment: PaymentTransactionRecord; softPosIntent?: any; callbackToken?: string; remainingBefore?: number } | null>(null)
  const [loading, setLoading] = useState(true)

  const [detail, setDetail] = useState<{ payment: PaymentTransactionRecord; events: any[]; refunds: any[] } | null>(null)
  const [qrFor, setQrFor] = useState<{ payment: PaymentTransactionRecord; dataUrl: string; payload: string } | null>(null)
  const [initiateOpen, setInitiateOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [refundFor, setRefundFor] = useState<PaymentTransactionRecord | null>(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundReason, setRefundReason] = useState('')

  const [initForm, setInitForm] = useState({ method: 'mobile_money', amount: '', msisdn: '', customerName: '', description: '', accountId: '' })
  const [accountForm, setAccountForm] = useState({ adapter: 'relworx', label: '', country: getTenantCountry(), currency: getTenantCurrency(), accountNo: '', apiKey: '', consumerKey: '', consumerSecret: '', secretKey: '', publicKey: '', webhookSecret: '', merchantId: '', appPackage: '', appAction: '', returnScheme: '', environment: 'live', settlementAccount: '', methods: ['mobile_money'] as string[], status: 'active' })
  const [invoiceForm, setInvoiceForm] = useState({ invoiceNo: '', customerId: '', totalAmount: '', currency: getTenantCurrency(), country: getTenantCountry(), description: '', dueDate: '', status: 'unpaid' })
  const [collectForm, setCollectForm] = useState({ method: 'mobile_money', amount: '', msisdn: '', customerName: '', customerPhone: '', customerEmail: '', accountId: '', description: '' })

  const loadOverview = useCallback(async () => {
    try {
      const [sum, prov] = await Promise.all([
        paymentsApi.summary(),
        paymentsApi.providers(),
      ])
      setSummary(sum)
      setAccounts(prov.accounts || [])
      setAdapters(prov.adapters || [])
    } catch { /* feature may be disabled */ }
  }, [])

  const loadPayments = useCallback(async () => {
    try {
      const res = await paymentsApi.list({
        status: filters.status || undefined,
        method: filters.method || undefined,
        search: filters.search || undefined,
        page,
        pageSize: 25,
      })
      setPayments(res.items || [])
      setTotal(res.total || 0)
    } catch (err: any) {
      toast({ title: 'Failed to load payments', description: err?.message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [filters, page, toast])

  const loadInvoices = useCallback(async () => {
    try {
      const [list, summary] = await Promise.all([
        paymentsApi.invoices({ status: invoiceFilters.status || undefined, search: invoiceFilters.search || undefined, page: invoicePage, pageSize: 25 }),
        paymentsApi.invoiceSummary().catch(() => null),
      ])
      setInvoices(list.items || [])
      setInvoiceTotal(list.total || 0)
      setInvoiceSummary(summary)
    } catch { /* invoices optional until schema is migrated */ }
  }, [invoiceFilters, invoicePage])

  const loadExtra = useCallback(async () => {
    try {
      const [dev, setl, recon] = await Promise.all([
        paymentsApi.devices().catch(() => ({ devices: [] })),
        canViewSettlements ? paymentsApi.settlements().catch(() => ({ settlements: [] })) : Promise.resolve({ settlements: [] }),
        canViewSettlements ? paymentsApi.reconciliation().catch(() => null) : Promise.resolve(null),
      ])
      setDevices(dev.devices || [])
      setSettlements(setl.settlements || [])
      setReconciliation(recon)
    } catch { /* optional sections */ }
  }, [canViewSettlements])

  useEffect(() => { loadOverview(); loadPayments(); loadInvoices(); loadExtra() }, [loadOverview, loadPayments, loadInvoices, loadExtra])

  const refreshPayment = async (id: string) => {
    try {
      await paymentsApi.status(id)
      await loadPayments()
      if (detail?.payment.id === id) {
        const full = await paymentsApi.get(id)
        setDetail(full)
      }
    } catch { /* ignore */ }
  }

  const openQr = async (payment: PaymentTransactionRecord) => {
    try {
      const res = await paymentsApi.qr(payment.id)
      const dataUrl = await QRCode.toDataURL(res.payload, { width: 260, margin: 1 })
      setQrFor({ payment, dataUrl, payload: res.payload })
    } catch (err: any) {
      toast({ title: 'Could not build QR code', description: err?.message, variant: 'destructive' })
    }
  }

  const submitInitiate = async () => {
    const amount = Number(initForm.amount)
    if (!amount || amount <= 0) {
      toast({ title: 'Enter a valid amount', variant: 'destructive' })
      return
    }
    try {
      const { payment } = await paymentsApi.initiate({
        method: initForm.method,
        amount,
        msisdn: initForm.msisdn || undefined,
        customerName: initForm.customerName || undefined,
        description: initForm.description || undefined,
        accountId: initForm.accountId || undefined,
        idempotencyKey: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      })
      toast({ title: 'Payment request created', description: `${payment.reference} — ${payment.status}` })
      setInitiateOpen(false)
      setInitForm({ method: 'mobile_money', amount: '', msisdn: '', customerName: '', description: '', accountId: '' })
      await loadPayments()
      await loadOverview()
      if (payment.channel === 'qr') openQr(payment)
    } catch (err: any) {
      toast({ title: 'Could not initiate payment', description: err?.message, variant: 'destructive' })
    }
  }

  const openInvoice = async (invoice: PaymentInvoiceRecord) => {
    try {
      const res = await paymentsApi.invoiceIntents(invoice.id, { page: 1, pageSize: 50 })
      setSelectedInvoice(res)
    } catch (err: any) {
      toast({ title: 'Could not load invoice', description: err?.message, variant: 'destructive' })
    }
  }

  const submitInvoice = async () => {
    const totalAmount = Number(invoiceForm.totalAmount)
    if (!totalAmount || totalAmount <= 0) {
      toast({ title: 'Enter a valid invoice total', variant: 'destructive' })
      return
    }
    try {
      await paymentsApi.createInvoice({
        invoiceNo: invoiceForm.invoiceNo || undefined,
        customerId: invoiceForm.customerId || undefined,
        totalAmount,
        currency: invoiceForm.currency || undefined,
        country: invoiceForm.country || undefined,
        description: invoiceForm.description || undefined,
        dueDate: invoiceForm.dueDate || undefined,
        status: invoiceForm.status || 'unpaid',
      })
      toast({ title: 'Payment invoice created' })
      setInvoiceOpen(false)
      setInvoiceForm({ invoiceNo: '', customerId: '', totalAmount: '', currency: getTenantCurrency(), country: getTenantCountry(), description: '', dueDate: '', status: 'unpaid' })
      await loadInvoices()
    } catch (err: any) {
      toast({ title: 'Could not create invoice', description: err?.message, variant: 'destructive' })
    }
  }

  const openCollectInvoice = (invoice: PaymentInvoiceRecord) => {
    setCollectInvoice(invoice)
    setCollectForm({
      method: enabledMethods[0] || 'mobile_money',
      amount: String(Number(invoice.balanceDue) || ''),
      msisdn: '',
      customerName: invoice.customer?.name || '',
      customerPhone: invoice.customer?.phone || '',
      customerEmail: invoice.customer?.email || '',
      accountId: '',
      description: `Payment for ${invoice.invoiceNo}`,
    })
  }

  const submitCollectInvoice = async () => {
    if (!collectInvoice) return
    const amount = Number(collectForm.amount)
    if (!amount || amount <= 0) {
      toast({ title: 'Enter a valid amount', variant: 'destructive' })
      return
    }
    try {
      const res = await paymentsApi.initiateInvoicePayment(collectInvoice.id, {
        method: collectForm.method,
        amount,
        accountId: collectForm.accountId || undefined,
        msisdn: collectForm.msisdn || undefined,
        customerName: collectForm.customerName || undefined,
        customerPhone: collectForm.customerPhone || undefined,
        customerEmail: collectForm.customerEmail || undefined,
        description: collectForm.description || undefined,
        idempotencyKey: `invoice-${collectInvoice.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      })
      setIntentResult({ payment: res.payment, softPosIntent: res.softPosIntent, callbackToken: res.callbackToken, remainingBefore: res.remainingBefore })
      toast({ title: 'Payment intent created', description: `${res.payment.reference} — ${res.payment.status}` })
      setCollectInvoice(null)
      await loadInvoices()
      await loadPayments()
      await loadOverview()
    } catch (err: any) {
      toast({ title: 'Could not collect invoice payment', description: err?.message, variant: 'destructive' })
    }
  }

  const voidInvoice = async (invoice: PaymentInvoiceRecord) => {
    try {
      await paymentsApi.updateInvoiceStatus(invoice.id, { status: 'void', reason: 'Voided from payments dashboard' })
      toast({ title: 'Invoice voided' })
      await loadInvoices()
      if (selectedInvoice?.invoice.id === invoice.id) setSelectedInvoice(null)
    } catch (err: any) {
      toast({ title: 'Could not void invoice', description: err?.message, variant: 'destructive' })
    }
  }

  const submitAccount = async () => {
    try {
      const credentials: Record<string, string> = {}
      const config: Record<string, unknown> = { environment: accountForm.environment || 'live' }
      if (accountForm.apiKey) credentials.apiKey = accountForm.apiKey
      if (accountForm.accountNo) credentials.accountNo = accountForm.accountNo
      if (accountForm.consumerKey) credentials.consumerKey = accountForm.consumerKey
      if (accountForm.consumerSecret) credentials.consumerSecret = accountForm.consumerSecret
      if (accountForm.secretKey) credentials.secretKey = accountForm.secretKey
      if (accountForm.publicKey) credentials.publicKey = accountForm.publicKey
      if (accountForm.webhookSecret) credentials.webhookSecret = accountForm.webhookSecret
      if (accountForm.merchantId) credentials.merchantId = accountForm.merchantId
      if (accountForm.adapter === 'softpos') {
        if (accountForm.appPackage) config.appPackage = accountForm.appPackage
        if (accountForm.appAction) config.appAction = accountForm.appAction
        if (accountForm.returnScheme) config.returnScheme = accountForm.returnScheme
      }
      await paymentsApi.createAccount({
        adapter: accountForm.adapter,
        provider: accountForm.adapter,
        label: accountForm.label || undefined,
        country: accountForm.country,
        currency: accountForm.currency,
        accountNo: accountForm.accountNo || accountForm.merchantId || undefined,
        credentials,
        methods: accountForm.methods,
        settlementAccount: accountForm.settlementAccount || undefined,
        config,
        status: accountForm.status,
      })
      toast({ title: 'Payment account saved' })
      setAccountOpen(false)
      await loadOverview()
    } catch (err: any) {
      toast({ title: 'Could not save account', description: err?.message, variant: 'destructive' })
    }
  }

  const submitRefund = async () => {
    if (!refundFor) return
    try {
      await paymentsApi.refund(refundFor.id, {
        amount: refundAmount ? Number(refundAmount) : undefined,
        reason: refundReason || undefined,
      })
      toast({ title: 'Refund processed' })
      setRefundFor(null)
      setRefundAmount('')
      setRefundReason('')
      await loadPayments()
      await loadOverview()
    } catch (err: any) {
      toast({ title: 'Refund failed', description: err?.message, variant: 'destructive' })
    }
  }

  const activeAccounts = useMemo(() => accounts.filter((a) => a.isActive && a.status === 'active'), [accounts])
  const enabledMethods = useMemo(() => {
    const set = new Set<string>()
    activeAccounts.forEach((a) => (a.methods || []).forEach((m) => set.add(m)))
    return [...set]
  }, [activeAccounts])

  if (!canView) {
    return (
      <div className="container mx-auto py-8 px-4">
        <Card><CardContent className="py-10 text-center text-muted-foreground">You do not have permission to view JibuSales Pay.</CardContent></Card>
      </div>
    )
  }

  return (
    <div className="container mx-auto py-6 px-4 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><CreditCard className="h-6 w-6" /> JibuSales Pay</h1>
          <p className="text-sm text-muted-foreground">Accept mobile money, cards and QR payments — every shilling reconciled.</p>
        </div>
        <div className="flex gap-2">
          {canManageAccounts && <Button variant="outline" onClick={() => setAccountOpen(true)}><Settings2 className="h-4 w-4 mr-2" /> Payment Methods</Button>}
          {canCreate && <Button onClick={() => setInitiateOpen(true)}><Plus className="h-4 w-4 mr-2" /> Collect Payment</Button>}
        </div>
      </div>

      {/* Overview cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Successful volume</p>
          <p className="text-2xl font-bold">{formatCurrency(summary?.successful?.volume || 0)}</p>
          <p className="text-xs text-muted-foreground">{summary?.successful?.count || 0} payments</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Pending</p>
          <p className="text-2xl font-bold text-amber-600">{summary?.pendingCount || 0}</p>
          <p className="text-xs text-muted-foreground">awaiting customer/provider</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Failed / expired</p>
          <p className="text-2xl font-bold text-red-600">{summary?.failedCount || 0}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Refunded</p>
          <p className="text-2xl font-bold text-purple-600">{formatCurrency(summary?.refunded || 0)}</p>
        </CardContent></Card>
      </div>

      <Tabs defaultValue="transactions">
        <TabsList>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="accounts">Payment Methods</TabsTrigger>
          <TabsTrigger value="devices">Devices</TabsTrigger>
          {canViewSettlements && <TabsTrigger value="settlements">Settlements & Reconciliation</TabsTrigger>}
        </TabsList>

        <TabsContent value="invoices" className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Invoiced</p><p className="text-2xl font-bold">{formatCurrency(Number(invoiceSummary?.totals?.invoiced || 0))}</p></CardContent></Card>
            <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Collected</p><p className="text-2xl font-bold text-emerald-600">{formatCurrency(Number(invoiceSummary?.totals?.collected || 0))}</p></CardContent></Card>
            <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Outstanding</p><p className="text-2xl font-bold text-amber-600">{formatCurrency(Number(invoiceSummary?.totals?.outstanding || 0))}</p></CardContent></Card>
            <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Invoices</p><p className="text-2xl font-bold">{invoiceSummary?.totals?.count || 0}</p></CardContent></Card>
          </div>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div><CardTitle>Payment Invoices</CardTitle><CardDescription>Collect against an invoice across mobile money, checkout links, QR or SoftPOS intents.</CardDescription></div>
              {canCreate && <Button size="sm" onClick={() => setInvoiceOpen(true)}><Plus className="h-4 w-4 mr-2" /> New Invoice</Button>}
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-3 mb-4">
                <Select value={invoiceFilters.status || 'all'} onValueChange={(v) => { setInvoiceFilters((f) => ({ ...f, status: v === 'all' ? '' : v })); setInvoicePage(1) }}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {['draft', 'unpaid', 'partially_paid', 'paid', 'overpaid', 'void'].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input className="w-64" placeholder="Search invoice, customer…" value={invoiceFilters.search} onChange={(e) => { setInvoiceFilters((f) => ({ ...f, search: e.target.value })); setInvoicePage(1) }} />
              </div>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Customer</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {invoices.length === 0 ? (
                      <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No payment invoices yet.</TableCell></TableRow>
                    ) : invoices.map((invoice) => (
                      <TableRow key={invoice.id}>
                        <TableCell><div className="font-mono text-xs">{invoice.invoiceNo}</div><div className="text-xs text-muted-foreground">{invoice._count?.intents || 0} intent{(invoice._count?.intents || 0) === 1 ? '' : 's'}</div></TableCell>
                        <TableCell>{invoice.customer?.name || invoice.customer?.phone || '—'}</TableCell>
                        <TableCell className="text-right">{formatCurrency(Number(invoice.totalAmount), invoice.currency)}</TableCell>
                        <TableCell className="text-right text-emerald-600">{formatCurrency(Number(invoice.amountPaid), invoice.currency)}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(Number(invoice.balanceDue), invoice.currency)}</TableCell>
                        <TableCell><Badge className={invoice.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : invoice.status === 'void' ? 'bg-slate-200 text-slate-700' : invoice.status === 'overpaid' ? 'bg-purple-100 text-purple-800' : 'bg-amber-100 text-amber-800'}>{invoice.status.replace(/_/g, ' ')}</Badge></TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button size="sm" variant="ghost" onClick={() => openInvoice(invoice)}>View</Button>
                          {canCreate && ['unpaid', 'partially_paid', 'draft'].includes(invoice.status) && Number(invoice.balanceDue) > 0 && <Button size="sm" variant="ghost" onClick={() => openCollectInvoice(invoice)}>Collect</Button>}
                          {canCreate && ['unpaid', 'draft', 'partially_paid'].includes(invoice.status) && <Button size="sm" variant="ghost" onClick={() => voidInvoice(invoice)}><XCircle className="h-3.5 w-3.5" /></Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between mt-4 text-sm text-muted-foreground">
                <span>{invoiceTotal} invoice{invoiceTotal === 1 ? '' : 's'}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={invoicePage <= 1} onClick={() => setInvoicePage((p) => p - 1)}>Previous</Button>
                  <Button size="sm" variant="outline" disabled={invoices.length < 25} onClick={() => setInvoicePage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="transactions" className="space-y-4">
          <Card>
            <CardContent className="pt-6">
              <div className="flex flex-wrap gap-3 mb-4">
                <Select value={filters.status || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, status: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filters.method || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, method: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Method" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All methods</SelectItem>
                    {Object.entries(METHOD_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input className="w-64" placeholder="Search reference, name, phone…" value={filters.search} onChange={(e) => { setFilters((f) => ({ ...f, search: e.target.value })); setPage(1) }} />
              </div>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Provider</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">Loading…</TableCell></TableRow>
                    ) : payments.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No payments yet. Collect your first payment to see it here.</TableCell></TableRow>
                    ) : payments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-mono text-xs">{p.reference}</TableCell>
                        <TableCell>{p.customerName || p.customerPhone || p.msisdn || '—'}</TableCell>
                        <TableCell><span className="flex items-center gap-1.5">{methodIcon(p.method)}{METHOD_LABELS[p.method] || p.method}</span></TableCell>
                        <TableCell className="capitalize">{p.provider}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(Number(p.amount), p.currency)}</TableCell>
                        <TableCell><StatusBadge status={p.status} /></TableCell>
                        <TableCell className="text-xs text-muted-foreground">{formatDisplayDate(p.createdAt)}</TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button size="sm" variant="ghost" onClick={async () => { const full = await paymentsApi.get(p.id).catch(() => null); if (full) setDetail(full) }}>View</Button>
                          {['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING'].includes(p.status) && (
                            <Button size="sm" variant="ghost" onClick={() => refreshPayment(p.id)} title="Check provider status"><RefreshCw className="h-3.5 w-3.5" /></Button>
                          )}
                          {p.channel === 'qr' && <Button size="sm" variant="ghost" onClick={() => openQr(p)} title="Show QR"><QrCode className="h-3.5 w-3.5" /></Button>}
                          {p.checkoutUrl && <a href={p.checkoutUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" title="Open checkout"><ExternalLink className="h-3.5 w-3.5" /></Button></a>}
                          {canRefund && ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'].includes(p.status) && (
                            <Button size="sm" variant="ghost" onClick={() => setRefundFor(p)} title="Refund"><Undo2 className="h-3.5 w-3.5" /></Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between mt-4 text-sm text-muted-foreground">
                <span>{total} payment{total === 1 ? '' : 's'}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                  <Button size="sm" variant="outline" disabled={payments.length < 25} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="accounts">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Connected Payment Methods</CardTitle>
                <CardDescription>Provider accounts that can collect payments for this business.</CardDescription>
              </div>
              {canManageAccounts && <Button size="sm" onClick={() => setAccountOpen(true)}><Plus className="h-4 w-4 mr-2" /> Connect Provider</Button>}
            </CardHeader>
            <CardContent>
              {accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground py-6 text-center">No payment providers connected yet. Connect Relworx for mobile money or Pesapal for cards & mobile money checkout.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {accounts.map((a) => (
                    <Card key={a.id} className="border">
                      <CardContent className="pt-4 flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium capitalize">{a.provider} <span className="text-muted-foreground font-normal">· {a.label}</span></p>
                          <p className="text-xs text-muted-foreground">{a.country} · {a.currency} · {(a.methods || []).join(', ') || 'no methods'}</p>
                          <p className="text-xs text-muted-foreground mt-1">{a.accountNo ? `Account ${a.accountNo}` : 'No account number'} · credentials {a.hasCredentials ? 'stored' : 'missing'}</p>
                        </div>
                        <Badge className={a.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}>{a.status}</Badge>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="devices">
          <Card>
            <CardHeader><CardTitle>Payment Devices</CardTitle><CardDescription>Terminals and SoftPOS devices registered to this business.</CardDescription></CardHeader>
            <CardContent>
              {devices.length === 0 ? (
                <p className="text-sm text-muted-foreground py-6 text-center">No devices registered. Dedicated terminal support arrives with certified provider integrations.</p>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Provider</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {devices.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>{d.name}</TableCell>
                        <TableCell className="capitalize">{d.provider}</TableCell>
                        <TableCell className="font-mono text-xs">{d.deviceRef || '—'}</TableCell>
                        <TableCell><Badge>{d.status}</Badge></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {canViewSettlements && (
          <TabsContent value="settlements" className="space-y-4">
            {reconciliation && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Stale pending</p><p className="text-2xl font-bold text-amber-600">{reconciliation.stalePending?.length || 0}</p></CardContent></Card>
                <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Missing provider ref</p><p className="text-2xl font-bold">{reconciliation.missingProviderRefCount || 0}</p></CardContent></Card>
                <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Awaiting settlement</p><p className="text-2xl font-bold">{reconciliation.successfulAwaitingSettlement?.length || 0}</p></CardContent></Card>
                <Card><CardContent className="pt-6"><p className="text-xs text-muted-foreground">Invalid webhooks (24h)</p><p className="text-2xl font-bold text-red-600">{reconciliation.invalidWebhooks24h || 0}</p></CardContent></Card>
              </div>
            )}
            <Card>
              <CardHeader><CardTitle>Settlements</CardTitle><CardDescription>Provider settlement batches reported for this business.</CardDescription></CardHeader>
              <CardContent>
                {settlements.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">No settlements reported yet. Settlement imports arrive with provider statement integrations.</p>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Reference</TableHead><TableHead>Provider</TableHead><TableHead className="text-right">Gross</TableHead><TableHead className="text-right">Fees</TableHead><TableHead className="text-right">Net</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {settlements.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="font-mono text-xs">{s.settlementRef}</TableCell>
                          <TableCell className="capitalize">{s.provider}</TableCell>
                          <TableCell className="text-right">{formatCurrency(Number(s.grossAmount), s.currency)}</TableCell>
                          <TableCell className="text-right">{formatCurrency(Number(s.feeAmount || 0), s.currency)}</TableCell>
                          <TableCell className="text-right font-medium">{formatCurrency(Number(s.netAmount), s.currency)}</TableCell>
                          <TableCell><Badge>{s.status}</Badge></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      {/* Payment invoice detail */}
      <Dialog open={Boolean(selectedInvoice)} onOpenChange={(open) => !open && setSelectedInvoice(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Invoice {selectedInvoice?.invoice.invoiceNo}</DialogTitle></DialogHeader>
          {selectedInvoice && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <div><span className="text-muted-foreground">Status:</span> <Badge>{selectedInvoice.invoice.status.replace(/_/g, ' ')}</Badge></div>
                <div><span className="text-muted-foreground">Total:</span> {formatCurrency(Number(selectedInvoice.invoice.totalAmount), selectedInvoice.invoice.currency)}</div>
                <div><span className="text-muted-foreground">Paid:</span> {formatCurrency(Number(selectedInvoice.invoice.amountPaid), selectedInvoice.invoice.currency)}</div>
                <div><span className="text-muted-foreground">Balance:</span> {formatCurrency(Number(selectedInvoice.invoice.balanceDue), selectedInvoice.invoice.currency)}</div>
              </div>
              {selectedInvoice.invoice.description && <p className="text-sm text-muted-foreground">{selectedInvoice.invoice.description}</p>}
              <div>
                <p className="text-sm font-medium mb-2">Payment intents</p>
                <div className="rounded-md border">
                  <Table>
                    <TableHeader><TableRow><TableHead>Reference</TableHead><TableHead>Rail</TableHead><TableHead>Provider</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {selectedInvoice.items.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center py-6 text-muted-foreground">No intents yet.</TableCell></TableRow> : selectedInvoice.items.map((intent) => (
                        <TableRow key={intent.id}>
                          <TableCell className="font-mono text-xs">{intent.reference}</TableCell>
                          <TableCell className="text-xs">{intent.railType || intent.channel}</TableCell>
                          <TableCell className="capitalize text-xs">{intent.provider}</TableCell>
                          <TableCell className="text-right">{formatCurrency(Number(intent.amount), intent.currency)}</TableCell>
                          <TableCell><StatusBadge status={intent.status} /></TableCell>
                          <TableCell className="text-xs text-muted-foreground">{formatDisplayDate(intent.createdAt)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* New payment invoice */}
      <Dialog open={invoiceOpen} onOpenChange={setInvoiceOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>New Payment Invoice</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Invoice no (optional)</Label><Input value={invoiceForm.invoiceNo} onChange={(e) => setInvoiceForm((f) => ({ ...f, invoiceNo: e.target.value }))} placeholder="Auto-generated" /></div>
              <div><Label>Status</Label>
                <Select value={invoiceForm.status} onValueChange={(v) => setInvoiceForm((f) => ({ ...f, status: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="unpaid">Unpaid</SelectItem><SelectItem value="draft">Draft</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Customer ID (optional)</Label><Input value={invoiceForm.customerId} onChange={(e) => setInvoiceForm((f) => ({ ...f, customerId: e.target.value }))} placeholder="Existing customer id" /></div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-1"><Label>Total</Label><Input type="number" min="0" step="any" value={invoiceForm.totalAmount} onChange={(e) => setInvoiceForm((f) => ({ ...f, totalAmount: e.target.value }))} /></div>
              <div><Label>Currency</Label><Input value={invoiceForm.currency} onChange={(e) => setInvoiceForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} maxLength={3} /></div>
              <div><Label>Country</Label><Input value={invoiceForm.country} onChange={(e) => setInvoiceForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} maxLength={2} /></div>
            </div>
            <div><Label>Description</Label><Input value={invoiceForm.description} onChange={(e) => setInvoiceForm((f) => ({ ...f, description: e.target.value }))} /></div>
            <div><Label>Due date (optional)</Label><Input type="date" value={invoiceForm.dueDate} onChange={(e) => setInvoiceForm((f) => ({ ...f, dueDate: e.target.value }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInvoiceOpen(false)}>Cancel</Button>
            <Button onClick={submitInvoice}>Create Invoice</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Collect against invoice */}
      <Dialog open={Boolean(collectInvoice)} onOpenChange={(open) => !open && setCollectInvoice(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Collect {collectInvoice?.invoiceNo}</DialogTitle></DialogHeader>
          {collectInvoice && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Balance due: <span className="font-medium text-foreground">{formatCurrency(Number(collectInvoice.balanceDue), collectInvoice.currency)}</span>. Split payments across rails are supported.</p>
              <div>
                <Label>Method</Label>
                <Select value={collectForm.method} onValueChange={(v) => setCollectForm((f) => ({ ...f, method: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{enabledMethods.length === 0 ? <SelectItem value="mobile_money">Mobile Money</SelectItem> : enabledMethods.map((m) => <SelectItem key={m} value={m}>{METHOD_LABELS[m] || m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Amount ({collectInvoice.currency})</Label><Input type="number" min="0" step="any" value={collectForm.amount} onChange={(e) => setCollectForm((f) => ({ ...f, amount: e.target.value }))} /></div>
              {collectForm.method === 'mobile_money' && <div><Label>Customer phone (MoMo)</Label><Input value={collectForm.msisdn} onChange={(e) => setCollectForm((f) => ({ ...f, msisdn: e.target.value }))} placeholder="e.g. 0772123456" /></div>}
              <div className="grid grid-cols-2 gap-3">
                <div><Label>Customer name</Label><Input value={collectForm.customerName} onChange={(e) => setCollectForm((f) => ({ ...f, customerName: e.target.value }))} /></div>
                <div><Label>Customer phone</Label><Input value={collectForm.customerPhone} onChange={(e) => setCollectForm((f) => ({ ...f, customerPhone: e.target.value }))} /></div>
              </div>
              <div><Label>Customer email (optional)</Label><Input value={collectForm.customerEmail} onChange={(e) => setCollectForm((f) => ({ ...f, customerEmail: e.target.value }))} /></div>
              <div>
                <Label>Payment account</Label>
                <Select value={collectForm.accountId || 'auto'} onValueChange={(v) => setCollectForm((f) => ({ ...f, accountId: v === 'auto' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="Auto-select" /></SelectTrigger>
                  <SelectContent><SelectItem value="auto">Auto-select best account</SelectItem>{activeAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.label} ({a.provider})</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCollectInvoice(null)}>Cancel</Button>
            <Button onClick={submitCollectInvoice} disabled={activeAccounts.length === 0}>Create Payment Intent</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SoftPOS / intent result */}
      <Dialog open={Boolean(intentResult)} onOpenChange={(open) => !open && setIntentResult(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Payment intent {intentResult?.payment.reference}</DialogTitle></DialogHeader>
          {intentResult && (
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={intentResult.payment.status} /></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Amount</span><span>{formatCurrency(Number(intentResult.payment.amount), intentResult.payment.currency)}</span></div>
              {intentResult.softPosIntent && (
                <div className="rounded border bg-slate-50 p-3">
                  <p className="font-medium mb-1">Android app intent</p>
                  <pre className="text-xs overflow-auto max-h-48">{JSON.stringify(intentResult.softPosIntent, null, 2)}</pre>
                  {intentResult.callbackToken && <p className="text-xs text-muted-foreground mt-2">Callback token issued to the mobile app: <span className="font-mono">{intentResult.callbackToken}</span></p>}
                </div>
              )}
              {intentResult.payment.checkoutUrl && <a href={intentResult.payment.checkoutUrl} target="_blank" rel="noreferrer" className="text-blue-600 inline-flex items-center gap-1"><ExternalLink className="h-3.5 w-3.5" /> Open checkout</a>}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Payment detail dialog */}
      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Payment {detail?.payment.reference}</DialogTitle></DialogHeader>
          {detail && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-muted-foreground">Status:</span> <StatusBadge status={detail.payment.status} /></div>
                <div><span className="text-muted-foreground">Amount:</span> {formatCurrency(Number(detail.payment.amount), detail.payment.currency)}</div>
                <div><span className="text-muted-foreground">Method:</span> {METHOD_LABELS[detail.payment.method] || detail.payment.method} · {detail.payment.channel}</div>
                <div><span className="text-muted-foreground">Provider:</span> {detail.payment.provider}{detail.payment.providerPaymentId ? ` · ${detail.payment.providerPaymentId}` : ''}</div>
                {detail.payment.msisdn && <div><span className="text-muted-foreground">Phone:</span> {detail.payment.msisdn}</div>}
                {detail.payment.failureReason && <div className="col-span-2 text-red-600"><AlertTriangle className="inline h-4 w-4 mr-1" />{detail.payment.failureReason}</div>}
              </div>
              {detail.payment.checkoutUrl && (
                <a href={detail.payment.checkoutUrl} target="_blank" rel="noreferrer" className="text-sm text-blue-600 inline-flex items-center gap-1"><ExternalLink className="h-3.5 w-3.5" /> Open provider checkout</a>
              )}
              {detail.payment.channel === 'qr' && <Button variant="outline" size="sm" onClick={() => openQr(detail.payment)}><QrCode className="h-4 w-4 mr-2" /> Show QR code</Button>}
              <div>
                <p className="text-sm font-medium mb-2">Timeline</p>
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {detail.events.map((e) => (
                    <div key={e.id} className="text-xs flex items-center gap-2">
                      <Clock className="h-3 w-3 text-muted-foreground" />
                      <span className="text-muted-foreground">{formatDisplayDate(e.createdAt)}</span>
                      <span>{e.fromStatus ? `${e.fromStatus} → ` : ''}{e.toStatus || e.type}</span>
                      <span className="text-muted-foreground">({e.source})</span>
                    </div>
                  ))}
                </div>
              </div>
              {detail.refunds.length > 0 && (
                <div>
                  <p className="text-sm font-medium mb-2">Refunds</p>
                  {detail.refunds.map((r) => (
                    <div key={r.id} className="text-xs flex justify-between border rounded px-2 py-1 mb-1">
                      <span>{formatCurrency(Number(r.amount), r.currency)} — {r.status}</span>
                      <span className="text-muted-foreground">{r.reason || ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* QR dialog */}
      <Dialog open={Boolean(qrFor)} onOpenChange={(open) => !open && setQrFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Customer QR — {qrFor?.payment.reference}</DialogTitle></DialogHeader>
          {qrFor && (
            <div className="flex flex-col items-center gap-3 py-4">
              <img src={qrFor.dataUrl} alt="Payment QR" className="rounded border" />
              <p className="text-lg font-bold">{formatCurrency(Number(qrFor.payment.amount), qrFor.payment.currency)}</p>
              <p className="text-xs text-muted-foreground text-center">Ask the customer to scan with their mobile money or banking app. Status updates automatically once the provider confirms.</p>
              <Button variant="outline" size="sm" onClick={() => refreshPayment(qrFor.payment.id)}><RefreshCw className="h-4 w-4 mr-2" /> Check status</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Collect payment dialog */}
      <Dialog open={initiateOpen} onOpenChange={setInitiateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Collect Payment</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Method</Label>
              <Select value={initForm.method} onValueChange={(v) => setInitForm((f) => ({ ...f, method: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {enabledMethods.length === 0 ? (
                    <SelectItem value="mobile_money">Mobile Money</SelectItem>
                  ) : enabledMethods.map((m) => <SelectItem key={m} value={m}>{METHOD_LABELS[m] || m}</SelectItem>)}
                </SelectContent>
              </Select>
              {activeAccounts.length === 0 && <p className="text-xs text-amber-600 mt-1">No active payment accounts — connect a provider under Payment Methods first.</p>}
            </div>
            <div>
              <Label>Amount ({activeAccounts[0]?.currency || getTenantCurrency()})</Label>
              <Input type="number" min="0" step="any" value={initForm.amount} onChange={(e) => setInitForm((f) => ({ ...f, amount: e.target.value }))} placeholder="0" />
            </div>
            {initForm.method === 'mobile_money' && (
              <div>
                <Label>Customer phone (MoMo)</Label>
                <Input value={initForm.msisdn} onChange={(e) => setInitForm((f) => ({ ...f, msisdn: e.target.value }))} placeholder="e.g. 0772123456" />
              </div>
            )}
            <div>
              <Label>Customer name (optional)</Label>
              <Input value={initForm.customerName} onChange={(e) => setInitForm((f) => ({ ...f, customerName: e.target.value }))} />
            </div>
            <div>
              <Label>Description (optional)</Label>
              <Input value={initForm.description} onChange={(e) => setInitForm((f) => ({ ...f, description: e.target.value }))} placeholder="e.g. Invoice #123" />
            </div>
            <div>
              <Label>Payment account (optional)</Label>
              <Select value={initForm.accountId || 'auto'} onValueChange={(v) => setInitForm((f) => ({ ...f, accountId: v === 'auto' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="Auto-select" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto-select best account</SelectItem>
                  {activeAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.label} ({a.provider})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInitiateOpen(false)}>Cancel</Button>
            <Button onClick={submitInitiate} disabled={activeAccounts.length === 0}>Send Payment Request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect provider dialog */}
      <Dialog open={accountOpen} onOpenChange={setAccountOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Connect Payment Provider</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Provider</Label>
              <Select value={accountForm.adapter} onValueChange={(v) => setAccountForm((f) => ({ ...f, adapter: v, methods: v === 'softpos' ? ['softpos', 'card'] : ['pesapal', 'paystack'].includes(v) ? ['mobile_money', 'card'] : ['mobile_money'] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {adapters.map((a) => <SelectItem key={a.key} value={a.key}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Label</Label>
              <Input value={accountForm.label} onChange={(e) => setAccountForm((f) => ({ ...f, label: e.target.value }))} placeholder="e.g. MTN MoMo — Main till" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Country</Label>
                <Input value={accountForm.country} onChange={(e) => setAccountForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} maxLength={2} />
              </div>
              <div>
                <Label>Currency</Label>
                <Input value={accountForm.currency} onChange={(e) => setAccountForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} maxLength={3} />
              </div>
            </div>
            {accountForm.adapter === 'relworx' && (
              <>
                <div><Label>Relworx API key</Label><Input type="password" value={accountForm.apiKey} onChange={(e) => setAccountForm((f) => ({ ...f, apiKey: e.target.value }))} /></div>
                <div><Label>Relworx account number</Label><Input value={accountForm.accountNo} onChange={(e) => setAccountForm((f) => ({ ...f, accountNo: e.target.value }))} /></div>
                <div><Label>Webhook signing key (optional)</Label><Input type="password" value={accountForm.webhookSecret} onChange={(e) => setAccountForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
              </>
            )}
            {accountForm.adapter === 'pesapal' && (
              <>
                <div><Label>Pesapal consumer key</Label><Input type="password" value={accountForm.consumerKey} onChange={(e) => setAccountForm((f) => ({ ...f, consumerKey: e.target.value }))} /></div>
                <div><Label>Pesapal consumer secret</Label><Input type="password" value={accountForm.consumerSecret} onChange={(e) => setAccountForm((f) => ({ ...f, consumerSecret: e.target.value }))} /></div>
              </>
            )}
            {accountForm.adapter === 'paystack' && (
              <>
                <div><Label>Paystack secret key</Label><Input type="password" value={accountForm.secretKey} onChange={(e) => setAccountForm((f) => ({ ...f, secretKey: e.target.value }))} /></div>
                <div><Label>Paystack public key</Label><Input type="password" value={accountForm.publicKey} onChange={(e) => setAccountForm((f) => ({ ...f, publicKey: e.target.value }))} /></div>
              </>
            )}
            {accountForm.adapter === 'hubtel' && (
              <>
                <div><Label>Hubtel merchant account id</Label><Input value={accountForm.merchantId} onChange={(e) => setAccountForm((f) => ({ ...f, merchantId: e.target.value }))} /></div>
                <div><Label>Hubtel API key</Label><Input type="password" value={accountForm.apiKey} onChange={(e) => setAccountForm((f) => ({ ...f, apiKey: e.target.value }))} /></div>
                <div><Label>Hubtel client id (optional)</Label><Input value={accountForm.consumerKey} onChange={(e) => setAccountForm((f) => ({ ...f, consumerKey: e.target.value }))} /></div>
                <div><Label>Webhook secret (optional)</Label><Input type="password" value={accountForm.webhookSecret} onChange={(e) => setAccountForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
              </>
            )}
            {accountForm.adapter === 'softpos' && (
              <>
                <div><Label>SoftPOS app package name</Label><Input value={accountForm.appPackage} onChange={(e) => setAccountForm((f) => ({ ...f, appPackage: e.target.value }))} placeholder="com.bank.softpos" /></div>
                <div><Label>Merchant / till id</Label><Input value={accountForm.merchantId} onChange={(e) => setAccountForm((f) => ({ ...f, merchantId: e.target.value }))} /></div>
                <div><Label>Android action (optional)</Label><Input value={accountForm.appAction} onChange={(e) => setAccountForm((f) => ({ ...f, appAction: e.target.value }))} /></div>
                <div><Label>Callback scheme (optional)</Label><Input value={accountForm.returnScheme} onChange={(e) => setAccountForm((f) => ({ ...f, returnScheme: e.target.value }))} placeholder="jibusales" /></div>
                <div><Label>Callback secret / webhook key (optional)</Label><Input type="password" value={accountForm.webhookSecret} onChange={(e) => setAccountForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
              </>
            )}
            <div>
              <Label>Environment</Label>
              <Select value={accountForm.environment} onValueChange={(v) => setAccountForm((f) => ({ ...f, environment: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="sandbox">Sandbox</SelectItem><SelectItem value="live">Live</SelectItem></SelectContent>
              </Select>
            </div>
            <div>
              <Label>Accepted methods</Label>
              <div className="flex flex-wrap gap-3 pt-1">
                {['mobile_money', 'card', 'qr', 'bank_transfer', 'softpos'].map((m) => (
                  <label key={m} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={accountForm.methods.includes(m)} onChange={(e) => setAccountForm((f) => ({ ...f, methods: e.target.checked ? [...f.methods, m] : f.methods.filter((x) => x !== m) }))} />
                    {m.replace(/_/g, ' ')}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <Label>Settlement account reference (optional)</Label>
              <Input value={accountForm.settlementAccount} onChange={(e) => setAccountForm((f) => ({ ...f, settlementAccount: e.target.value }))} placeholder="Merchant bank account / wallet reference" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAccountOpen(false)}>Cancel</Button>
            <Button onClick={submitAccount}>Save Account</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund dialog */}
      <Dialog open={Boolean(refundFor)} onOpenChange={(open) => !open && setRefundFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Refund {refundFor?.reference}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Amount (leave empty for full remaining)</Label>
              <Input type="number" min="0" step="any" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} placeholder={refundFor ? String(Number(refundFor.amount)) : ''} />
            </div>
            <div>
              <Label>Reason</Label>
              <Input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefundFor(null)}>Cancel</Button>
            <Button variant="destructive" onClick={submitRefund}>Issue Refund</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
