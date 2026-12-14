import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { adminApi, platformPaymentsApi, type PaymentTransactionRecord } from '@/lib/api'
import { formatCurrency, formatDisplayDate } from '@/lib/utils'
import { CreditCard, Plus, RefreshCw, ShieldAlert, CheckCircle2 } from 'lucide-react'

const STATUS_STYLES: Record<string, string> = {
  SUCCESSFUL: 'bg-emerald-100 text-emerald-800',
  SETTLED: 'bg-emerald-200 text-emerald-900',
  PENDING: 'bg-amber-100 text-amber-800',
  CUSTOMER_ACTION_REQUIRED: 'bg-amber-100 text-amber-800',
  PROCESSING: 'bg-blue-100 text-blue-800',
  AUTHORIZED: 'bg-blue-100 text-blue-800',
  CREATED: 'bg-slate-100 text-slate-700',
  FAILED: 'bg-red-100 text-red-800',
  EXPIRED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-200 text-slate-700',
  REVERSED: 'bg-orange-100 text-orange-800',
  PARTIALLY_REFUNDED: 'bg-orange-100 text-orange-800',
  REFUNDED: 'bg-purple-100 text-purple-800',
  DISPUTED: 'bg-red-100 text-red-800',
}

const EMPTY_CONNECT_FORM = {
  tenantId: '', adapter: 'relworx', label: '', country: 'UG', currency: 'UGX',
  accountNo: '', apiKey: '', consumerKey: '', consumerSecret: '', secretKey: '',
  publicKey: '', webhookSecret: '', merchantId: '', appPackage: '', appAction: '',
  returnScheme: '', environment: 'live', settlementAccount: '',
  methods: ['mobile_money'] as string[], status: 'active',
}

export default function PlatformPaymentsPage() {
  const { toast } = useToast()
  const [overview, setOverview] = useState<any>(null)
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ status: '', method: '', provider: '', search: '', tenantId: '' })
  const [accounts, setAccounts] = useState<any[]>([])
  const [webhooks, setWebhooks] = useState<any[]>([])
  const [settlements, setSettlements] = useState<any[]>([])
  const [businesses, setBusinesses] = useState<any[]>([])
  const [adapters, setAdapters] = useState<any[]>([])
  const [connectOpen, setConnectOpen] = useState(false)
  const [connectForm, setConnectForm] = useState(EMPTY_CONNECT_FORM)
  const [connectResult, setConnectResult] = useState<any>(null)
  const [connecting, setConnecting] = useState(false)
  const [validatingId, setValidatingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [ov, tx, ac, wh, st] = await Promise.all([
        platformPaymentsApi.overview().catch(() => null),
        platformPaymentsApi.transactions({
          status: filters.status || undefined,
          method: filters.method || undefined,
          provider: filters.provider || undefined,
          tenantId: filters.tenantId || undefined,
          search: filters.search || undefined,
          page,
          pageSize: 50,
        }).catch(() => ({ items: [], total: 0, page: 1, pageSize: 50 })),
        platformPaymentsApi.accounts().catch(() => ({ accounts: [] })),
        platformPaymentsApi.webhooks(50).catch(() => ({ logs: [] })),
        platformPaymentsApi.settlements().catch(() => ({ settlements: [] })),
      ])
      setOverview(ov)
      setTransactions(tx.items || [])
      setTotal(tx.total || 0)
      setAccounts(ac.accounts || [])
      setWebhooks(wh.logs || [])
      setSettlements(st.settlements || [])
    } finally {
      setLoading(false)
    }
  }, [filters, page])

  useEffect(() => { loadAll() }, [loadAll])

  useEffect(() => {
    adminApi.getBusinesses().then((data: any) => setBusinesses(Array.isArray(data) ? data : [])).catch(() => {})
    platformPaymentsApi.adapters().then((data) => setAdapters(data.adapters || [])).catch(() => {})
  }, [])

  const openConnect = () => {
    setConnectForm({ ...EMPTY_CONNECT_FORM, tenantId: filters.tenantId || '' })
    setConnectResult(null)
    setConnectOpen(true)
  }

  const submitConnect = async () => {
    if (!connectForm.tenantId) {
      toast({ title: 'Choose a business', variant: 'destructive' })
      return
    }
    setConnecting(true)
    try {
      const credentials: Record<string, string> = {}
      const config: Record<string, unknown> = { environment: connectForm.environment || 'live' }
      if (connectForm.apiKey) credentials.apiKey = connectForm.apiKey
      if (connectForm.accountNo) credentials.accountNo = connectForm.accountNo
      if (connectForm.consumerKey) credentials.consumerKey = connectForm.consumerKey
      if (connectForm.consumerSecret) credentials.consumerSecret = connectForm.consumerSecret
      if (connectForm.secretKey) credentials.secretKey = connectForm.secretKey
      if (connectForm.publicKey) credentials.publicKey = connectForm.publicKey
      if (connectForm.webhookSecret) credentials.webhookSecret = connectForm.webhookSecret
      if (connectForm.merchantId) credentials.merchantId = connectForm.merchantId
      if (connectForm.adapter === 'softpos') {
        if (connectForm.appPackage) config.appPackage = connectForm.appPackage
        if (connectForm.appAction) config.appAction = connectForm.appAction
        if (connectForm.returnScheme) config.returnScheme = connectForm.returnScheme
      }
      const res = await platformPaymentsApi.createTenantAccount(connectForm.tenantId, {
        adapter: connectForm.adapter,
        provider: connectForm.adapter,
        label: connectForm.label || undefined,
        country: connectForm.country,
        currency: connectForm.currency,
        accountNo: connectForm.accountNo || connectForm.merchantId || undefined,
        credentials,
        methods: connectForm.methods,
        settlementAccount: connectForm.settlementAccount || undefined,
        config,
        status: connectForm.status,
      })
      setConnectResult(res.account)
      toast({ title: 'Payment account connected', description: res.account?.label || res.account?.provider })
      await loadAll()
    } catch (err: any) {
      toast({ title: 'Could not connect gateway', description: err?.message, variant: 'destructive' })
    } finally {
      setConnecting(false)
    }
  }

  const validateAccount = async (account: any) => {
    setValidatingId(account.id)
    try {
      const result = await platformPaymentsApi.validateTenantAccount(account.tenantId, account.id)
      const ok = result.valid ?? result.configured
      toast({
        title: ok ? 'Credentials look valid' : 'Credential check failed',
        description: ok ? undefined : `Missing: ${(result.missing || []).join(', ') || 'unknown'}`,
        variant: ok ? 'default' : 'destructive',
      })
    } catch (err: any) {
      toast({ title: 'Validation failed', description: err?.message, variant: 'destructive' })
    } finally {
      setValidatingId(null)
    }
  }

  const tenants = [...new Map(transactions.map((t: any) => [t.tenantId, t.tenant?.name || t.tenantId])).entries()]

  return (
    <div className="container mx-auto py-6 px-4 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><CreditCard className="h-6 w-6" /> JibuSales Pay — Platform</h1>
          <p className="text-sm text-muted-foreground">Cross-tenant payment acceptance activity across all businesses.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={openConnect}><Plus className="h-4 w-4 mr-2" /> Connect Gateway</Button>
          <Button variant="outline" onClick={loadAll}><RefreshCw className="h-4 w-4 mr-2" /> Refresh</Button>
        </div>
      </div>

      {/* Overview */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Collected today</p>
          <p className="text-2xl font-bold text-emerald-700">{formatCurrency(overview?.today?.volume || 0)}</p>
          <p className="text-xs text-muted-foreground">{overview?.today?.count || 0} payments · fees {formatCurrency(overview?.today?.fees || 0)}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Collected this month</p>
          <p className="text-2xl font-bold">{formatCurrency(overview?.month?.volume || 0)}</p>
          <p className="text-xs text-muted-foreground">{overview?.month?.count || 0} payments</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Active provider accounts</p>
          <p className="text-2xl font-bold">{(overview?.accounts || []).reduce((s: number, a: any) => s + (a.status === 'active' ? a.count : 0), 0)}</p>
          <p className="text-xs text-muted-foreground">{overview?.tenantsWithPayments || 0} businesses transacting</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <p className="text-xs text-muted-foreground">Invalid webhooks (24h)</p>
          <p className={`text-2xl font-bold ${(overview?.invalidWebhooks24h || 0) > 0 ? 'text-red-600' : ''}`}>{overview?.invalidWebhooks24h || 0}</p>
          <p className="text-xs text-muted-foreground">{overview?.activeDevices || 0} active devices</p>
        </CardContent></Card>
      </div>

      <Tabs defaultValue="transactions">
        <TabsList>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="accounts">Merchant Accounts</TabsTrigger>
          <TabsTrigger value="settlements">Settlements</TabsTrigger>
          <TabsTrigger value="webhooks">Webhook Log</TabsTrigger>
        </TabsList>

        <TabsContent value="transactions">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex flex-wrap gap-3">
                <Select value={filters.status || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, status: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {['PENDING', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'].map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filters.method || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, method: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-40"><SelectValue placeholder="Method" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All methods</SelectItem>
                    {['mobile_money', 'card', 'qr', 'bank_transfer'].map((m) => <SelectItem key={m} value={m}>{m.replace(/_/g, ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filters.provider || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, provider: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-40"><SelectValue placeholder="Provider" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All providers</SelectItem>
                    {[...new Set((overview?.byProvider || []).map((p: any) => p.provider))].map((p: any) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filters.tenantId || 'all'} onValueChange={(v) => { setFilters((f) => ({ ...f, tenantId: v === 'all' ? '' : v })); setPage(1) }}>
                  <SelectTrigger className="w-52"><SelectValue placeholder="Business" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All businesses</SelectItem>
                    {tenants.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input className="w-64" placeholder="Search reference, customer, phone…" value={filters.search} onChange={(e) => { setFilters((f) => ({ ...f, search: e.target.value })); setPage(1) }} />
              </div>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Business</TableHead>
                      <TableHead>Reference</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Provider</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">Loading…</TableCell></TableRow>
                    ) : transactions.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No payment transactions yet.</TableCell></TableRow>
                    ) : transactions.map((p: any) => (
                      <TableRow key={p.id}>
                        <TableCell className="text-sm">{p.tenant?.name || p.tenantId}</TableCell>
                        <TableCell className="font-mono text-xs">{p.reference}</TableCell>
                        <TableCell>{p.customerName || p.customerPhone || p.msisdn || '—'}</TableCell>
                        <TableCell className="capitalize">{String(p.method).replace(/_/g, ' ')}</TableCell>
                        <TableCell className="capitalize">{p.provider}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(Number(p.amount), p.currency)}</TableCell>
                        <TableCell><Badge className={STATUS_STYLES[p.status] || 'bg-slate-100'}>{p.status.replace(/_/g, ' ')}</Badge></TableCell>
                        <TableCell className="text-xs text-muted-foreground">{formatDisplayDate(p.createdAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{total} transactions</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                  <Button size="sm" variant="outline" disabled={transactions.length < 50} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="accounts">
          <Card>
            <CardHeader><CardTitle>Merchant Payment Accounts</CardTitle><CardDescription>Provider accounts connected by businesses. Credentials are never exposed.</CardDescription></CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>Business</TableHead><TableHead>Provider</TableHead><TableHead>Label</TableHead><TableHead>Country</TableHead><TableHead>Currency</TableHead><TableHead>Methods</TableHead><TableHead>Transactions</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {accounts.length === 0 ? (
                      <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">No payment accounts connected yet.</TableCell></TableRow>
                    ) : accounts.map((a: any) => (
                      <TableRow key={a.id}>
                        <TableCell className="text-sm">{a.tenant?.name || a.tenantId}</TableCell>
                        <TableCell className="capitalize">{a.provider}</TableCell>
                        <TableCell>{a.label}</TableCell>
                        <TableCell>{a.country}</TableCell>
                        <TableCell>{a.currency}</TableCell>
                        <TableCell className="text-xs">{(a.methods || []).join(', ') || '—'}</TableCell>
                        <TableCell>{a._count?.transactions ?? '—'}</TableCell>
                        <TableCell><Badge className={a.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100'}>{a.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="ghost" disabled={validatingId === a.id} onClick={() => validateAccount(a)}>
                            {validatingId === a.id ? 'Checking…' : 'Validate'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="settlements">
          <Card>
            <CardHeader><CardTitle>Settlements</CardTitle><CardDescription>Provider settlement batches across all businesses.</CardDescription></CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>Business</TableHead><TableHead>Reference</TableHead><TableHead>Provider</TableHead><TableHead className="text-right">Gross</TableHead><TableHead className="text-right">Fees</TableHead><TableHead className="text-right">Net</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {settlements.length === 0 ? (
                      <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No settlements reported yet.</TableCell></TableRow>
                    ) : settlements.map((s: any) => (
                      <TableRow key={s.id}>
                        <TableCell className="text-sm">{s.tenant?.name || s.tenantId}</TableCell>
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
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="webhooks">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" /> Provider Webhook Log</CardTitle>
              <CardDescription>Recent inbound payment provider callbacks. Invalid signatures are flagged.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow><TableHead>Received</TableHead><TableHead>Provider</TableHead><TableHead>Signature</TableHead><TableHead>Processed</TableHead><TableHead>Payload</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {webhooks.length === 0 ? (
                      <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No webhooks received yet.</TableCell></TableRow>
                    ) : webhooks.map((w: any) => (
                      <TableRow key={w.id}>
                        <TableCell className="text-xs text-muted-foreground">{formatDisplayDate(w.receivedAt)}</TableCell>
                        <TableCell className="capitalize">{w.provider}</TableCell>
                        <TableCell><Badge className={w.signatureValid ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}>{w.signatureValid ? 'valid' : 'INVALID'}</Badge></TableCell>
                        <TableCell>{w.processed ? 'yes' : 'no'}</TableCell>
                        <TableCell className="font-mono text-xs max-w-md truncate">{JSON.stringify(w.payload).slice(0, 120)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Connect gateway for a business (admin-assisted BYOG onboarding) */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Connect Payment Gateway</DialogTitle></DialogHeader>
          {connectResult ? (
            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-2 text-emerald-700"><CheckCircle2 className="h-5 w-5" /> Account saved for {connectResult.label || connectResult.provider}</div>
              {connectResult.webhookUrl && (
                <div className="rounded border bg-slate-50 p-3">
                  <p className="font-medium mb-1">Webhook URL — give this to the merchant's gateway dashboard</p>
                  <p className="font-mono text-xs break-all">{connectResult.webhookUrl}</p>
                </div>
              )}
              {connectResult.credentialHints && Object.keys(connectResult.credentialHints).length > 0 && (
                <div className="rounded border p-3">
                  <p className="font-medium mb-1">Stored credentials (masked)</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(connectResult.credentialHints).map(([k, v]) => <Badge key={k} variant="outline" className="font-mono text-xs">{k}: {String(v)}</Badge>)}
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Credentials are encrypted at rest and never shown again. The business can manage this account from their own Payments → Payment Methods page.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <Label>Business</Label>
                <Select value={connectForm.tenantId} onValueChange={(v) => setConnectForm((f) => ({ ...f, tenantId: v }))}>
                  <SelectTrigger><SelectValue placeholder="Select business" /></SelectTrigger>
                  <SelectContent>
                    {businesses.map((b: any) => <SelectItem key={b.id} value={String(b.id)}>{b.name} ({b.status || 'active'})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Provider</Label>
                  <Select value={connectForm.adapter} onValueChange={(v) => setConnectForm((f) => ({ ...f, adapter: v, methods: v === 'softpos' ? ['softpos', 'card'] : ['pesapal', 'paystack'].includes(v) ? ['mobile_money', 'card'] : ['mobile_money'] }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{adapters.map((a: any) => <SelectItem key={a.key} value={a.key}>{a.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label>Label</Label><Input value={connectForm.label} onChange={(e) => setConnectForm((f) => ({ ...f, label: e.target.value }))} placeholder="e.g. MTN MoMo — Main till" /></div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div><Label>Country</Label><Input value={connectForm.country} onChange={(e) => setConnectForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} maxLength={2} /></div>
                <div><Label>Currency</Label><Input value={connectForm.currency} onChange={(e) => setConnectForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} maxLength={3} /></div>
                <div><Label>Environment</Label>
                  <Select value={connectForm.environment} onValueChange={(v) => setConnectForm((f) => ({ ...f, environment: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="sandbox">Sandbox</SelectItem><SelectItem value="live">Live</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
              {connectForm.adapter === 'relworx' && (
                <>
                  <div><Label>Relworx API key</Label><Input type="password" value={connectForm.apiKey} onChange={(e) => setConnectForm((f) => ({ ...f, apiKey: e.target.value }))} /></div>
                  <div><Label>Relworx account number</Label><Input value={connectForm.accountNo} onChange={(e) => setConnectForm((f) => ({ ...f, accountNo: e.target.value }))} /></div>
                  <div><Label>Webhook signing key</Label><Input type="password" value={connectForm.webhookSecret} onChange={(e) => setConnectForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
                </>
              )}
              {connectForm.adapter === 'pesapal' && (
                <>
                  <div><Label>Pesapal consumer key</Label><Input type="password" value={connectForm.consumerKey} onChange={(e) => setConnectForm((f) => ({ ...f, consumerKey: e.target.value }))} /></div>
                  <div><Label>Pesapal consumer secret</Label><Input type="password" value={connectForm.consumerSecret} onChange={(e) => setConnectForm((f) => ({ ...f, consumerSecret: e.target.value }))} /></div>
                </>
              )}
              {connectForm.adapter === 'paystack' && (
                <>
                  <div><Label>Paystack secret key</Label><Input type="password" value={connectForm.secretKey} onChange={(e) => setConnectForm((f) => ({ ...f, secretKey: e.target.value }))} /></div>
                  <div><Label>Paystack public key</Label><Input type="password" value={connectForm.publicKey} onChange={(e) => setConnectForm((f) => ({ ...f, publicKey: e.target.value }))} /></div>
                </>
              )}
              {connectForm.adapter === 'hubtel' && (
                <>
                  <div><Label>Hubtel merchant account id</Label><Input value={connectForm.merchantId} onChange={(e) => setConnectForm((f) => ({ ...f, merchantId: e.target.value }))} /></div>
                  <div><Label>Hubtel API key</Label><Input type="password" value={connectForm.apiKey} onChange={(e) => setConnectForm((f) => ({ ...f, apiKey: e.target.value }))} /></div>
                  <div><Label>Hubtel client id (optional)</Label><Input value={connectForm.consumerKey} onChange={(e) => setConnectForm((f) => ({ ...f, consumerKey: e.target.value }))} /></div>
                  <div><Label>Webhook secret (optional)</Label><Input type="password" value={connectForm.webhookSecret} onChange={(e) => setConnectForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
                </>
              )}
              {connectForm.adapter === 'softpos' && (
                <>
                  <div><Label>SoftPOS app package name</Label><Input value={connectForm.appPackage} onChange={(e) => setConnectForm((f) => ({ ...f, appPackage: e.target.value }))} placeholder="com.bank.softpos" /></div>
                  <div><Label>Merchant / till id</Label><Input value={connectForm.merchantId} onChange={(e) => setConnectForm((f) => ({ ...f, merchantId: e.target.value }))} /></div>
                  <div><Label>Android action (optional)</Label><Input value={connectForm.appAction} onChange={(e) => setConnectForm((f) => ({ ...f, appAction: e.target.value }))} /></div>
                  <div><Label>Callback scheme (optional)</Label><Input value={connectForm.returnScheme} onChange={(e) => setConnectForm((f) => ({ ...f, returnScheme: e.target.value }))} /></div>
                  <div><Label>Callback secret / webhook key (optional)</Label><Input type="password" value={connectForm.webhookSecret} onChange={(e) => setConnectForm((f) => ({ ...f, webhookSecret: e.target.value }))} /></div>
                </>
              )}
              <div>
                <Label>Accepted methods</Label>
                <div className="flex flex-wrap gap-3 pt-1">
                  {['mobile_money', 'card', 'qr', 'bank_transfer', 'softpos'].map((m) => (
                    <label key={m} className="flex items-center gap-1.5 text-sm">
                      <input type="checkbox" checked={connectForm.methods.includes(m)} onChange={(e) => setConnectForm((f) => ({ ...f, methods: e.target.checked ? [...f.methods, m] : f.methods.filter((x) => x !== m) }))} />
                      {m.replace(/_/g, ' ')}
                    </label>
                  ))}
                </div>
              </div>
              <div><Label>Settlement account reference (optional)</Label><Input value={connectForm.settlementAccount} onChange={(e) => setConnectForm((f) => ({ ...f, settlementAccount: e.target.value }))} placeholder="Merchant bank account / wallet reference" /></div>
            </div>
          )}
          <DialogFooter>
            {connectResult ? (
              <Button onClick={() => { setConnectOpen(false); setConnectResult(null) }}>Done</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setConnectOpen(false)}>Cancel</Button>
                <Button onClick={submitConnect} disabled={connecting || !connectForm.tenantId}>{connecting ? 'Saving…' : 'Save Account'}</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
