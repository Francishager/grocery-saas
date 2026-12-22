import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CreditCard, Receipt } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { apiFetch } from '@/lib/api'
import { SupportContactLinks } from '@/components/SupportContactLinks'

type BillingReminder = {
  currency?: string
  planName?: string
  billingShared?: boolean
  billingBusinessName?: string | null
  amountDue?: number
  paidToDate?: number
  subscriptionAmount?: number
  daysRemaining?: number | null
  dueDate?: string | null
  trialEndsAt?: string | null
  isTrial?: boolean
  isTrialActive?: boolean
  isTrialExpired?: boolean
  isTrialEndingSoon?: boolean
  trialReminderDays?: number | null
  isPartiallyPaid?: boolean
  isAnnualPartialPayment?: boolean
  isAnnualPartialReminderWindow?: boolean
  partialPaymentReminderCycleKey?: string | null
  isDueSoon?: boolean
  isGracePeriodActive?: boolean
  isOverdue?: boolean
  paymentStatus?: string
  accessMode?: 'full' | 'read_only' | 'suspended' | string
  readOnlyUntil?: string | null
}

function formatAmount(value: unknown, currency: string) {
  const amount = Number(value)
  if (!Number.isFinite(amount)) return null
  try {
    return new Intl.NumberFormat('en-UG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
  } catch {
    return `${currency} ${amount.toLocaleString('en-UG')}`
  }
}

function formatDate(value?: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('en-GB').format(date)
}

export function SubscriptionBillingReminder() {
  const { user, tokens, hasPermission } = useJWTAuth()
  const navigate = useNavigate()
  const [reminder, setReminder] = useState<BillingReminder | null>(null)
  const [open, setOpen] = useState(false)

  const canPay = user?.role === 'owner' || hasPermission('canPaySubscriptionInvoice')
  const tenantId = user?.tenantId
  const authenticated = Boolean(tokens?.accessToken)

  useEffect(() => {
    if (!tenantId || !authenticated) {
      setReminder(null)
      setOpen(false)
      return
    }

    let active = true
    let previousNeedsAttention: boolean | null = null
    const refresh = async () => {
      try {
        const response = await apiFetch('/api/tenants/me/billing-reminder')
        if (!response.ok) return
        const data = await response.json() as BillingReminder
        if (!active) return
        const needsAttention = Boolean(
          data.isTrialExpired || data.isTrialEndingSoon || (canPay && data.paymentStatus !== 'paid' &&
          (!data.isAnnualPartialPayment || data.isAnnualPartialReminderWindow) && (
            data.isPartiallyPaid || data.isDueSoon || data.isGracePeriodActive || data.isOverdue
          ))
        )
        setReminder(needsAttention ? data : null)
        const shouldAutoOpen = previousNeedsAttention === null || (!previousNeedsAttention && needsAttention)
        if (needsAttention && data.isAnnualPartialPayment && data.partialPaymentReminderCycleKey) {
          const seenKey = `annual-partial-billing-reminder:${tenantId}:${user?.id}:${data.partialPaymentReminderCycleKey}`
          let alreadyShown = false
          try { alreadyShown = localStorage.getItem(seenKey) === 'shown' } catch { /* session can continue without persistent reminder state */ }
          const shouldOpen = shouldAutoOpen && !alreadyShown
          setOpen(current => shouldOpen ? true : current && needsAttention)
          if (shouldOpen) {
            try { localStorage.setItem(seenKey, 'shown') } catch { /* modal remains dismissible for this session */ }
          }
        } else {
          setOpen(current => shouldAutoOpen ? needsAttention : current && needsAttention)
        }
        previousNeedsAttention = needsAttention
      } catch { /* retain the last confirmed billing state while offline */ }
    }
    void refresh()
    const interval = window.setInterval(() => void refresh(), 30000)
    window.addEventListener('focus', refresh)
    window.addEventListener('subscription-payment-updated', refresh)

    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('subscription-payment-updated', refresh)
    }
  }, [tenantId, authenticated, canPay])

  if (!reminder) return null

  const isReadOnly = reminder.accessMode === 'read_only'
  const readOnlyDate = formatDate(reminder.readOnlyUntil)
  const title = reminder.isTrialExpired
    ? 'Your business trial has ended'
    : reminder.isTrialActive
    ? 'Your business trial is ending soon'
    : isReadOnly
      ? 'Subscription overdue — account is read-only'
      : reminder.isPartiallyPaid
        ? 'Subscription payment is incomplete'
        : reminder.isOverdue
          ? 'Subscription payment is overdue'
          : 'Subscription renewal is approaching'
  const date = formatDate(reminder.isTrialActive || reminder.isTrialExpired ? reminder.trialEndsAt : reminder.dueDate)
  const amountDue = formatAmount(reminder.amountDue, reminder.currency || 'UGX')
  const paidAmount = formatAmount(reminder.paidToDate, reminder.currency || 'UGX')
  const totalAmount = formatAmount(reminder.subscriptionAmount, reminder.currency || 'UGX')
  const description = reminder.isTrialExpired
    ? `Your ${reminder.planName || 'business'} trial ended${date ? ` on ${date}` : ''}. Your account access is paused until a subscription is activated — contact the JibuSales Support Team to continue using JibuSales.`
    : reminder.isTrialActive
    ? `Your ${reminder.planName || 'business'} trial ends in ${reminder.daysRemaining} day${reminder.daysRemaining === 1 ? '' : 's'}${date ? `, on ${date}` : ''}. Contact the JibuSales Support Team to discuss upgrading; no payment is required during the trial.`
    : reminder.isPartiallyPaid
      ? `${paidAmount || 'A partial amount'} has been received${totalAmount ? ` against ${totalAmount}` : ''}. ${amountDue || 'The remaining balance'} is still due${date ? ` by ${date}` : ''}.`
      : isReadOnly
        ? `${amountDue || 'Your subscription invoice'} is overdue. Your account is read-only: you can still view data and reports, but new sales, invoices, and stock changes are paused until the balance is settled${readOnlyDate ? ` — full access ends on ${readOnlyDate}` : ''}.`
        : reminder.isOverdue
          ? `${amountDue || 'Your subscription invoice'} is overdue. Review the invoice and payment status.`
        : `Your ${reminder.planName || 'subscription'} is due${date ? ` on ${date}` : ''}${amountDue ? ` for ${amountDue}` : ''}.`

  return (
    <>
      {reminder.isTrialExpired && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-red-900 sm:flex-row sm:items-center sm:justify-between dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-sm font-semibold">Your business trial has ended</p>
              <p className="mt-0.5 text-xs">
                Your account access is paused until a subscription is activated.
                {date ? ` Trial ended on ${date}.` : ''} Contact the JibuSales Support Team to continue.
              </p>
            </div>
          </div>
          <SupportContactLinks compact message="Hello JibuSales Support Team, my business trial has ended and I would like to activate a subscription." />
        </div>
      )}
      {isReadOnly && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-sm font-semibold">Your subscription is overdue — this account is read-only</p>
              <p className="mt-0.5 text-xs">
                You can view data and reports, but new sales, invoices, and stock changes are paused.
                {amountDue ? ` Amount due: ${amountDue}.` : ''}
                {readOnlyDate ? ` Settle before ${readOnlyDate} to avoid service disruption.` : ''}
              </p>
            </div>
          </div>
          {canPay && (
            <Button size="sm" className="shrink-0" onClick={() => navigate('/tenant/settings')}>
              Settle payment
            </Button>
          )}
        </div>
      )}
      {reminder.billingShared && <div className="mb-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
        This business shares its subscription with {reminder.billingBusinessName || 'another business'}; one payment covers the linked businesses.
      </div>}
      <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
            <Receipt className="h-5 w-5" />
          </div>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {!(reminder.isTrialActive || reminder.isTrialExpired) && amountDue && (
          <div className="rounded-md border bg-muted/40 px-4 py-3">
            <p className="text-xs text-muted-foreground">Amount due</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{amountDue}</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Later</Button>
          {reminder.isTrialActive || reminder.isTrialExpired ? <SupportContactLinks compact message="Hello JibuSales Support Team, I would like to discuss activating or upgrading my business account." /> : <Button onClick={() => { setOpen(false); navigate('/tenant/settings') }}>
            <CreditCard className="mr-2 h-4 w-4" />
            Review and pay
          </Button>}
        </DialogFooter>
      </DialogContent>
      </Dialog>
    </>
  )
}
