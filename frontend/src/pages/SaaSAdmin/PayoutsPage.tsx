import { useCallback, useEffect, useRef, useState } from 'react'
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

const CURRENCY_PREFIXES: Record<string, string> = { UGX: '+256', KES: '+254', TZS: '+255' }
const CURRENCIES = Object.keys(CURRENCY_PREFIXES)
const PAYOUT_LIMITS: Record<string, [number, number]> = { UGX: [500, 5000000], KES: [10, 70000], TZS: [500, 5000000] }

export default function PayoutsPage() {
  const [balance, setBalance] = useState<number | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [balanceError, setBalanceError] = useState('')
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [form, setForm] = useState({ amount: '', msisdn: '', currency: 'UGX', notes: '' })
  const [submitting, setSubmitting] = useState(false)
  const idempotencyKeyRef = useRef<string | null>(null)

  const fmt = (value: number | string, currency = 'UGX') =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0 }).format(Number(value))
  const fmtDateTime = (value?: string | null) =>
    value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

  const statusBadge = (status: string) => {
    const styles: Record<string, string> = {
      completed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      pending: 'bg-amber-100 text-amber-800 border-amber-200',
      processing: 'bg-blue-100 text-blue-800 border-blue-200',
      failed: 'bg-red-100 text-red-800 border-red-200',
      cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
    }
    return <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status] || styles.pending}`}>{status}</span>
  }

  const loadBalance = useCallback(async (currency: string) => {
    setBalanceLoading(true)
    setBalanceError('')
    try {
      const res = await apiFetch(`/api/admin/billing/wallet-balance?currency=${encodeURIComponent(currency)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error([data?.error || 'Could not load wallet balance', data?.missing?.length ? `Missing: ${data.missing.join(', ')}` : ''].filter(Boolean).join(' · '))
      setBalance(Number(data?.balance ?? 0))
    } catch (error: any) {
      setBalance(null)
      setBalanceError(error?.message || 'Could not load wallet balance')
    } finally {
      setBalanceLoading(false)
    }
  }, [])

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

  useEffect(() => { void loadBalance(form.currency) }, [form.currency, loadBalance])
  useEffect(() => { void loadWithdrawals() }, [])

  const handleSubmit = async () => {
    const amount = Number(form.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      appNotify('Enter a valid payout amount.')
      return
    }
    const [minimumAmount, maximumAmount] = PAYOUT_LIMITS[form.currency]
    if (amount < minimumAmount || amount > maximumAmount) {
      appNotify(`${form.currency} payouts must be between ${fmt(minimumAmount, form.currency)} and ${fmt(maximumAmount, form.currency)}.`)
      return
    }
    if (!form.msisdn.trim()) {
      appNotify('Enter the mobile money number to receive the payout.')
      return
    }
    const recipientNumber = form.msisdn.replace(/[\s()-]/g, '')
    const recipientE164 = recipientNumber.startsWith('+') ? recipientNumber : `+${recipientNumber}`
    if (!recipientE164.startsWith(CURRENCY_PREFIXES[form.currency])) {
      appNotify(`Enter the recipient number with the ${CURRENCY_PREFIXES[form.currency]} country code.`)
      return
    }
    const confirmed = await appConfirm(
      `Send ${fmt(amount, form.currency)} to ${form.msisdn.trim()}? The mobile network is determined by the recipient number. This payout cannot be undone once Relworx accepts it.`
    )
    if (!confirmed) return

    setSubmitting(true)
    try {
      idempotencyKeyRef.current ||= globalThis.crypto?.randomUUID?.() || `payout-${Date.now()}-${Math.random().toString(36).slice(2)}`
      const res = await apiFetch('/api/admin/billing/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          amount,
          msisdn: form.msisdn.trim(),
          currency: form.currency,
          notes: form.notes.trim() || undefined,
          idempotencyKey: idempotencyKeyRef.current,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 400 || res.status === 409 || data?.withdrawal?.status === 'failed') idempotencyKeyRef.current = null
        if (res.status === 409 && data?.existingReference) {
          appNotify(`${data?.error || 'A matching payout is still unsettled.'} Ref: ${data.existingReference}`)
          await loadWithdrawals()
          return
        }
        throw new Error(data?.error || 'Payout request failed')
      }
      idempotencyKeyRef.current = null
      appNotify(data?.message || 'Payout request sent.')
      setForm(current => ({ ...current, amount: '', msisdn: '', notes: '' }))
      await Promise.all([loadWithdrawals(), loadBalance(form.currency)])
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
      appNotify(data?.message || `Payout status: ${data?.withdrawal?.status || 'unknown'}`)
      await Promise.all([loadWithdrawals(), loadBalance(form.currency)])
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
              <span className="rounded-md border px-2 py-1 text-sm font-medium">{form.currency}</span>
            </div>
            {balanceLoading ? (
              <div className="flex items-center gap-2 py-4 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking balance…</div>
            ) : balanceError ? (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{balanceError}</span>
              </div>
            ) : (
              <p className="text-3xl font-bold">{fmt(balance ?? 0, form.currency)}</p>
            )}
            <p className="mt-2 text-xs text-gray-500">Live Relworx account balance in the selected payout currency.</p>
          </div>

          <div className="rounded-lg border bg-white p-6">
            <div className="mb-4 flex items-center gap-2">
              <Send className="h-5 w-5 text-emerald-600" />
              <h2 className="font-semibold">New payout</h2>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Amount ({form.currency})</label>
                <input
                  type="number"
                  min={PAYOUT_LIMITS[form.currency][0]}
                  max={PAYOUT_LIMITS[form.currency][1]}
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={e => setForm({ ...form, amount: e.target.value })}
                  placeholder="0.00"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                />
                <p className="mt-1 text-xs text-gray-500">Allowed range: {fmt(PAYOUT_LIMITS[form.currency][0], form.currency)}–{fmt(PAYOUT_LIMITS[form.currency][1], form.currency)}.</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-500">Payout currency</label>
                <select
                  value={form.currency}
                  onChange={e => setForm(current => ({ ...current, currency: e.target.value, msisdn: '' }))}
                  className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                >
                  {CURRENCIES.map(currency => <option key={currency} value={currency}>{currency}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Recipient number (include country code)</label>
                  <input
                    type="tel"
                    value={form.msisdn}
                    onChange={e => setForm({ ...form, msisdn: e.target.value })}
                    placeholder={`${CURRENCY_PREFIXES[form.currency]}700000000`}
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                  />
                  <p className="mt-1 text-xs text-gray-500">Use a {CURRENCY_PREFIXES[form.currency]} number. Relworx determines the mobile network.</p>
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
              <p className="text-xs text-gray-500">The payout is sent through Relworx and confirmed asynchronously. If the request outcome is uncertain, check its status before trying again.</p>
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
                    {['pending', 'processing'].includes(withdrawal.status) && (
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
