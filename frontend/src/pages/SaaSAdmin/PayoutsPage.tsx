import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../../lib/api'
import { appConfirm, appNotify } from '../../lib/appFeedback'
import { AlertCircle, ArrowDownToLine, Loader2, RefreshCw, Send, Wallet } from 'lucide-react'

interface Withdrawal {
  id: string
  amount: string
  currency: string
  msisdn: string
  networkProvider: string | null
  reference: string
  internalReference: string | null
  status: string
  failureReason: string | null
  notes: string | null
  requestedByEmail: string | null
  createdAt: string
  completedAt: string | null
}

const CURRENCIES = ['UGX', 'KES', 'TZS']

export default function PayoutsPage() {
  const [balance, setBalance] = useState<number | null>(null)
  const [balanceCurrency, setBalanceCurrency] = useState('UGX')
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [balanceError, setBalanceError] = useState('')
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [form, setForm] = useState({ amount: '', msisdn: '', currency: 'UGX', networkProvider: 'MTN', notes: '' })
  const [submitting, setSubmitting] = useState(false)

  const fmt = (value: number | string, currency = 'UGX') =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0 }).format(Number(value))
  const fmtDateTime = (value?: string | null) =>
    value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

  const statusBadge = (status: string) => {
    const styles: Record<string, string> = {
      completed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      pending: 'bg-amber-100 text-amber-800 border-amber-200',
      failed: 'bg-red-100 text-red-800 border-red-200',
      cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
    }
    return <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status] || styles.pending}`}>{status}</span>
  }

  const loadBalance = useCallback(async (currency = balanceCurrency) => {
    setBalanceLoading(true)
    setBalanceError('')
    try {
      const res = await apiFetch(`/api/admin/billing/wallet-balance?currency=${encodeURIComponent(currency)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Could not load wallet balance')
      setBalance(Number(data?.balance ?? 0))
    } catch (error: any) {
      setBalance(null)
      setBalanceError(error?.message || 'Could not load wallet balance')
    } finally {
      setBalanceLoading(false)
    }
  }, [balanceCurrency])

  const loadWithdrawals = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await apiFetch('/api/admin/billing/withdrawals')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Could not load withdrawals')
      setWithdrawals(data?.withdrawals || [])
    } catch (error: any) {
      setLoadError(error?.message || 'Could not load withdrawals')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadBalance() }, [balanceCurrency])
  useEffect(() => { void loadWithdrawals() }, [])

  const handleSubmit = async () => {
    const amount = Number(form.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      appNotify('Enter a valid payout amount.')
      return
    }
    if (!form.msisdn.trim()) {
      appNotify('Enter the mobile money number to receive the payout.')
      return
    }
    const confirmed = await appConfirm(
      `Send ${fmt(amount, form.currency)} to ${form.msisdn.trim()}${form.networkProvider ? ` (${form.networkProvider})` : ''}? This payout cannot be undone once the provider accepts it.`
    )
    if (!confirmed) return

    setSubmitting(true)
    try {
      const res = await apiFetch('/api/admin/billing/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          amount,
          msisdn: form.msisdn.trim(),
          currency: form.currency,
          networkProvider: form.networkProvider || undefined,
          notes: form.notes.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Payout request failed')
      appNotify(data?.message || 'Payout request sent.')
      setForm({ amount: '', msisdn: '', currency: 'UGX', networkProvider: 'MTN', notes: '' })
      await Promise.all([loadWithdrawals(), loadBalance()])
    } catch (error: any) {
      appNotify(error?.message || 'Payout request failed.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleCheckStatus = async (withdrawal: Withdrawal) => {
    setCheckingId(withdrawal.id)
    try {
      const res = await apiFetch(`/api/admin/billing/withdrawals/${withdrawal.id}/check-status`, { method: 'POST', body: JSON.stringify({}) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Could not verify payout status')
      appNotify(`Payout status: ${data?.withdrawal?.status || 'unknown'}`)
      await loadWithdrawals()
    } catch (error: any) {
      appNotify(error?.message || 'Could not verify payout status.')
    } finally {
      setCheckingId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">Payouts</h1>
          <p className="text-gray-500">Withdraw collected subscription funds to a mobile money wallet</p>
        </div>
        <button onClick={() => { void loadBalance(); void loadWithdrawals() }} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50">
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-6">
          <div className="rounded-lg border bg-white p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="h-5 w-5 text-blue-600" />
                <h2 className="font-semibold">Collection wallet balance</h2>
              </div>
              <select
                value={balanceCurrency}
                onChange={e => setBalanceCurrency(e.target.value)}
                className="rounded-md border px-2 py-1 text-sm"
              >
                {CURRENCIES.map(currency => <option key={currency} value={currency}>{currency}</option>)}
              </select>
            </div>
            {balanceLoading ? (
              <div className="flex items-center gap-2 py-4 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking balance…</div>
            ) : balanceError ? (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{balanceError}</span>
              </div>
            ) : (
              <p className="text-3xl font-bold">{fmt(balance ?? 0, balanceCurrency)}</p>
            )}
            <p className="mt-2 text-xs text-gray-500">Available balance in the mobile money collection account.</p>
          </div>

          <div className="rounded-lg border bg-white p-6">
            <div className="mb-4 flex items-center gap-2">
              <Send className="h-5 w-5 text-emerald-600" />
              <h2 className="font-semibold">New payout</h2>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Amount</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={e => setForm({ ...form, amount: e.target.value })}
                  placeholder="0.00"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Recipient mobile number</label>
                  <input
                    type="tel"
                    value={form.msisdn}
                    onChange={e => setForm({ ...form, msisdn: e.target.value })}
                    placeholder="+256700000000"
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Network</label>
                  <select
                    value={form.networkProvider}
                    onChange={e => setForm({ ...form, networkProvider: e.target.value })}
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                  >
                    <option value="MTN">MTN</option>
                    <option value="Airtel">Airtel</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Notes (optional)</label>
                <input
                  type="text"
                  maxLength={500}
                  value={form.notes}
                  onChange={e => setForm({ ...form, notes: e.target.value })}
                  placeholder="e.g. October collections payout"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting || !form.amount || !form.msisdn.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {submitting ? <Loader2 size={16} className="animate-spin" /> : <ArrowDownToLine size={16} />}
                Send payout
              </button>
              <p className="text-xs text-gray-500">The payout is sent to the mobile money wallet and confirmed asynchronously. Check the status below if it stays pending.</p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-white">
          <div className="border-b px-6 py-4">
            <h2 className="font-semibold">Payout history</h2>
            <p className="text-xs text-gray-500">Latest 100 payout requests</p>
          </div>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading payouts…</div>
          ) : loadError ? (
            <div className="p-6">
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{loadError}</span>
              </div>
            </div>
          ) : withdrawals.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-500">No payouts recorded yet.</p>
          ) : (
            <div className="max-h-[32rem] divide-y overflow-y-auto">
              {withdrawals.map(withdrawal => (
                <div key={withdrawal.id} className="px-6 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{fmt(withdrawal.amount, withdrawal.currency)}</span>
                        {statusBadge(withdrawal.status)}
                      </div>
                      <div className="mt-0.5 text-xs text-gray-500">
                        {withdrawal.msisdn}{withdrawal.networkProvider ? ` · ${withdrawal.networkProvider}` : ''} · {fmtDateTime(withdrawal.createdAt)}
                        {withdrawal.requestedByEmail ? ` · by ${withdrawal.requestedByEmail}` : ''}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-gray-400">Ref: {withdrawal.reference}</div>
                      {withdrawal.notes && <div className="mt-0.5 text-xs text-gray-500">{withdrawal.notes}</div>}
                      {withdrawal.status === 'failed' && withdrawal.failureReason && <div className="mt-1 text-xs text-red-700">{withdrawal.failureReason}</div>}
                    </div>
                    {withdrawal.status === 'pending' && withdrawal.internalReference && (
                      <button
                        type="button"
                        onClick={() => void handleCheckStatus(withdrawal)}
                        disabled={checkingId === withdrawal.id}
                        className="shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        {checkingId === withdrawal.id ? <Loader2 size={12} className="animate-spin" /> : 'Check status'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
