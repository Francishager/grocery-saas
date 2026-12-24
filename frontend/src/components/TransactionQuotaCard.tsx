import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowUpCircle, Loader2, ShoppingCart } from 'lucide-react'
import { transactionQuotaApi } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { appNotify } from '@/lib/appFeedback'
import { SupportContactLinks } from '@/components/SupportContactLinks'

interface QuotaModule {
  label: string
  count: number
  error?: boolean
}

interface TransactionQuota {
  limit: number
  baseLimit: number
  topUpUnits: number
  used: number
  remaining: number | null
  unlimited: boolean
  warn: boolean
  exceeded: boolean
  byModule: Record<string, QuotaModule>
  windowDays: number
  topUpUnitSize: number
  topUpUnitPrice: number
  currency: string
}

interface TopUp {
  id: string
  units: number
  amount: number
  currency: string
  status: string
  createdAt: string
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  active: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-800',
  refunded: 'bg-gray-100 text-gray-700',
}

export function TransactionQuotaCard() {
  const [quota, setQuota] = useState<TransactionQuota | null>(null)
  const [topUps, setTopUps] = useState<TopUp[]>([])
  const [loading, setLoading] = useState(true)
  const [units, setUnits] = useState(100)
  const [buying, setBuying] = useState(false)

  const load = useCallback(async () => {
    try {
      const [quotaData, topUpData] = await Promise.all([
        transactionQuotaApi.get(),
        transactionQuotaApi.listTopUps(),
      ])
      if (quotaData) setQuota(quotaData)
      setTopUps(Array.isArray(topUpData?.topUps) ? topUpData.topUps : [])
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => { void load() }, [load])

  if (loading || !quota) return null
  if (quota.unlimited && quota.used === 0 && topUps.length === 0) return null

  const money = (n: number, c?: string) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: c || quota.currency || 'UGX', minimumFractionDigits: 0 }).format(n)

  const blocks = Math.max(1, Math.ceil(units / Math.max(1, quota.topUpUnitSize)))
  const granted = blocks * quota.topUpUnitSize
  const cost = blocks * quota.topUpUnitPrice
  const canBuy = !quota.unlimited && quota.topUpUnitPrice > 0

  const buy = async () => {
    setBuying(true)
    try {
      await transactionQuotaApi.createTopUp(units)
      await load()
      appNotify('Top-up request sent. It activates after JibuSales confirms your payment.')
    } catch (err: any) {
      appNotify(err?.message || 'Could not create top-up request')
    } finally {
      setBuying(false)
    }
  }

  const pct = quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0

  return (
    <section className="space-y-4 rounded-lg border p-4" aria-label="Transaction usage">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold flex items-center gap-2">
            <ShoppingCart className="h-4 w-4" /> Transactions (last {quota.windowDays} days)
          </h3>
          <p className="text-sm text-muted-foreground">
            {quota.unlimited
              ? `${quota.used.toLocaleString()} transactions — unlimited on your plan`
              : `${quota.used.toLocaleString()} of ${quota.limit.toLocaleString()} used`}
            {quota.topUpUnits > 0 && ` · includes ${quota.topUpUnits.toLocaleString()} top-up units`}
          </p>
        </div>
        {!quota.unlimited && (
          <span className={`text-sm font-semibold ${quota.exceeded ? 'text-red-600' : quota.warn ? 'text-amber-600' : 'text-muted-foreground'}`}>{pct}%</span>
        )}
      </div>

      {!quota.unlimited && (
        <div className="h-2 rounded-full bg-muted overflow-hidden">
          <div
            className={`h-full transition-all ${quota.exceeded ? 'bg-red-500' : quota.warn ? 'bg-amber-500' : 'bg-blue-500'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {Object.keys(quota.byModule || {}).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(quota.byModule).map(([key, mod]) => (
            mod.count > 0 && (
              <span key={key} className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {mod.label}: {mod.count.toLocaleString()}
              </span>
            )
          ))}
        </div>
      )}

      {quota.exceeded && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Transaction limit reached</p>
            <p>New sales, orders, bookings and payments are paused until quota frees up or you add more. Existing data is safe.</p>
          </div>
        </div>
      )}
      {!quota.exceeded && quota.warn && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Approaching your transaction limit — {quota.remaining?.toLocaleString()} remaining in the next {quota.windowDays} days.
        </p>
      )}

      {canBuy && (
        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="text-sm font-medium flex items-center gap-2"><ArrowUpCircle className="h-4 w-4" /> Need more transactions?</p>
          <p className="text-xs text-muted-foreground">
            Buy a top-up of {quota.topUpUnitSize.toLocaleString()} transactions for {money(quota.topUpUnitPrice, quota.currency)} each — no plan change needed.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="topup-units" className="text-xs">Transactions</Label>
              <Input
                id="topup-units"
                type="number"
                min={1}
                max={100000}
                value={units}
                onChange={(e) => setUnits(Math.max(1, Math.trunc(Number(e.target.value) || 0)))}
                className="w-32"
              />
            </div>
            <Button size="sm" onClick={buy} disabled={buying || units < 1}>
              {buying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Request top-up · {money(cost, quota.currency)}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Activates after JibuSales confirms payment. You can also upgrade your plan for a higher included quota.</p>
        </div>
      )}

      {topUps.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Top-up requests</p>
          {topUps.slice(0, 5).map((t) => (
            <div key={t.id} className="flex items-center justify-between text-xs">
              <span>{t.units.toLocaleString()} transactions · {money(t.amount, t.currency)}</span>
              <span className={`rounded px-2 py-0.5 font-medium ${STATUS_STYLE[t.status] || 'bg-gray-100 text-gray-700'}`}>{t.status}</span>
            </div>
          ))}
        </div>
      )}

      {quota.exceeded && <SupportContactLinks compact className="mt-1" message="Hello JibuSales Support Team, our business has reached its transaction limit and would like to buy a top-up or upgrade." />}
    </section>
  )
}
