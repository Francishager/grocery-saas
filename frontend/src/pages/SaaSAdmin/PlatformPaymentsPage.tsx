import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { platformPaymentsApi, type PaymentTransactionRecord } from '@/lib/api'
import { formatCurrency, formatDisplayDate } from '@/lib/utils'
import { CreditCard, RefreshCw, ShieldAlert } from 'lucide-react'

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

export default function PlatformPaymentsPage() {
  const [overview, setOverview] = useState<any>(null)
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ status: '', method: '', provider: '', search: '', tenantId: '' })
  const [accounts, setAccounts] = useState<any[]>([])
  const [webhooks, setWebhooks] = useState<any[]>([])
  const [settlements, setSettlements] = useState<any[]>([])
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

  const tenants = [...new Map(transactions.map((t: any) => [t.tenantId, t.tenant?.name || t.tenantId])).entries()]

  return (
    <div className="container mx-auto py-6 px-4 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><CreditCard className="h-6 w-6" /> JibuSales Pay — Platform</h1>
          <p className="text-sm text-muted-foreground">Cross-tenant payment acceptance activity across all businesses.</p>
        </div>
        <Button variant="outline" onClick={loadAll}><RefreshCw className="h-4 w-4 mr-2" /> Refresh</Button>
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
                  <TableHeader><TableRow><TableHead>Business</TableHead><TableHead>Provider</TableHead><TableHead>Label</TableHead><TableHead>Country</TableHead><TableHead>Currency</TableHead><TableHead>Methods</TableHead><TableHead>Transactions</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {accounts.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No payment accounts connected yet.</TableCell></TableRow>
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
    </div>
  )
}
