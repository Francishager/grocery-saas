import { appConfirm, appNotify, appPrompt } from '@/lib/appFeedback'
﻿import { apiFetch } from '../../lib/api'
import React, { useState, useEffect, useMemo } from 'react'
import { usePagination } from '@/hooks/usePagination'
import { Pagination } from '@/components/Pagination'
import { CreditCard, Search, Loader2, RefreshCw, X, ArrowRightLeft, Calendar, Banknote, Receipt, ChevronLeft, ChevronRight, Ban, RotateCcw } from 'lucide-react'

interface Subscription {
  id: string; status: string; startDate: string; endDate: string | null; trialEndsAt: string | null
  tenant: { id: string; name: string; status: string; subscriptionBillingTenantId?: string | null }
  price?: number
  currency?: string
  billingCycle?: string
  customPrice?: number | null
  customCurrency?: string | null
  customBillingCycle?: string | null
  monthlyServiceFee?: number | null
  annualServiceFee?: number | null
  staticIpFee?: number | null
  billingChargeMode?: 'plan' | 'service' | 'both'
  gracePeriodDays?: number | null
  readOnlyPeriodDays?: number | null
  reminderDaysBeforeDue?: number | null
  plan: { id: string; name: string; price: number; currency: string; billingCycle: string; maxUsers?: number; maxProducts?: number }
}

interface Plan { id: string; name: string; price: number; currency: string; billingCycle: string; maxUsers?: number; maxProducts?: number }
interface SubscriptionPayment {
  id: string; amount: string; currency: string; paymentMethod: string
  reference: string | null; notes: string | null; paidAt: string | null; status?: string; provider?: string | null
  merchantReference?: string | null; checkoutUrl?: string | null
  gatewayPaymentMethod?: string | null
  recordedByEmail: string | null
  payerPhone?: string | null
  payerEmail?: string | null
  payerName?: string | null
  cancelledAt?: string | null
  cancelledByEmail?: string | null
  cancellationReason?: string | null
  failureReason?: string | null
  refunds?: Array<{ id: string; amount: string; reason: string; refundedAt: string; recordedByEmail?: string | null }>
  refundableAmount?: number
  createdAt?: string
  tenant?: { id: string; name: string; slug: string; status: string }
}

function addBillingCycle(date: Date, cycle: string) {
  const next = new Date(date)
  const months = cycle === 'yearly' ? 12 : 1
  const day = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(day, lastDay))
  return next
}

function subscriptionDate(value: string) {
  if (!value) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatSubscriptionCurrency(value: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-UG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value)
  } catch {
    return `${currency} ${value.toLocaleString('en-UG', { maximumFractionDigits: 2 })}`
  }
}

function getSubscriptionArrearsEstimate(subscription: Subscription, now = new Date()) {
  if (subscription.tenant?.subscriptionBillingTenantId) return null
  const status = String(subscription.tenant?.status || subscription.status || '').toLowerCase()
  if (status === 'trial' || status === 'cancelled') return null
  const cycle = String(subscription.customBillingCycle || subscription.billingCycle || subscription.plan?.billingCycle || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly'
  const start = subscriptionDate(subscription.startDate)
  const end = subscriptionDate(subscription.endDate || '') || (start ? addBillingCycle(start, cycle) : null)
  if (!end) return null

  const planCharge = subscription.billingChargeMode === 'service'
    ? 0
    : Math.max(0, Number(subscription.customPrice ?? subscription.price ?? subscription.plan?.price ?? 0) || 0)
  const monthlyFee = Math.max(0, Number(subscription.monthlyServiceFee) || 0)
  const annualFee = Math.max(0, Number(subscription.annualServiceFee) || 0)
  const serviceFee = cycle === 'yearly' ? annualFee || monthlyFee : monthlyFee
  const staticFee = subscription.billingChargeMode === 'plan' ? 0 : Math.max(0, Number(subscription.staticIpFee) || 0)
  const perTerm = subscription.billingChargeMode === 'plan' ? planCharge : planCharge + serviceFee + staticFee
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  let dueTerm = end
  let terms = 0
  while (dueTerm <= today && terms < 1200) {
    terms += 1
    dueTerm = addBillingCycle(dueTerm, cycle)
  }
  return {
    cycle,
    terms,
    perTerm,
    amount: Math.round(terms * perTerm * 100) / 100,
    currency: subscription.customCurrency || subscription.currency || subscription.plan?.currency || 'UGX',
  }
}

export const SubscriptionsPage: React.FC = () => {
  const [subs, setSubs] = useState<Subscription[]>([])
  const [search, setSearch] = useState('')
  const filteredSubs = useMemo(() => subs.filter(s => !search || (s.tenant?.name || '').toLowerCase().includes(search.toLowerCase())), [subs, search])
  const { paginatedItems: paginatedSubs, currentPage, totalPages, totalItems, goToPage, pageSize } = usePagination(filteredSubs, 10)
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Subscription | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [editDates, setEditDates] = useState(false)
  const [subStart, setSubStart] = useState('')
  const [subEnd, setSubEnd] = useState('')
  const [trialEnd, setTrialEnd] = useState('')
  const [trialDays, setTrialDays] = useState('')
  const [autoEnd, setAutoEnd] = useState(true)
  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [tenantStatus, setTenantStatus] = useState('active')
  const [planPrice, setPlanPrice] = useState('')
  const [customCurrency, setCustomCurrency] = useState('UGX')
  const [customBillingCycle, setCustomBillingCycle] = useState('monthly')
  const [monthlyServiceFee, setMonthlyServiceFee] = useState('0')
  const [annualServiceFee, setAnnualServiceFee] = useState('0')
  const [staticIpFee, setStaticIpFee] = useState('0')
  const [billingChargeMode, setBillingChargeMode] = useState<'plan' | 'service' | 'both'>('both')
  const [gracePeriodDays, setGracePeriodDays] = useState('0')
  const [readOnlyPeriodDays, setReadOnlyPeriodDays] = useState('7')
  const [reminderDaysBeforeDue, setReminderDaysBeforeDue] = useState('10')
  const [planMaxUsers, setPlanMaxUsers] = useState('')
  const [planMaxProducts, setPlanMaxProducts] = useState('')
  const [payments, setPayments] = useState<SubscriptionPayment[]>([])
  const [paymentProgress, setPaymentProgress] = useState<{ amountDue: number; paidAmount: number; remainingAmount: number; isPartiallyPaid: boolean } | null>(null)
  const [allPayments, setAllPayments] = useState<SubscriptionPayment[]>([])
  const [allPaymentsLoading, setAllPaymentsLoading] = useState(false)
  const [paymentLedgerSearch, setPaymentLedgerSearch] = useState('')
  const [paymentLedgerStatus, setPaymentLedgerStatus] = useState('all')
  const [paymentLedgerMethod, setPaymentLedgerMethod] = useState('all')
  const [paymentLedgerPage, setPaymentLedgerPage] = useState(1)
  const [paymentLedgerPages, setPaymentLedgerPages] = useState(1)
  const [paymentLedgerTotal, setPaymentLedgerTotal] = useState(0)
  const [paymentToCancel, setPaymentToCancel] = useState<SubscriptionPayment | null>(null)
  const [paymentCancelReason, setPaymentCancelReason] = useState('')
  const [paymentCancelling, setPaymentCancelling] = useState(false)
  const [paymentToRefund, setPaymentToRefund] = useState<SubscriptionPayment | null>(null)
  const [paymentRequests, setPaymentRequests] = useState<any[]>([])
  const [requestAmount, setRequestAmount] = useState('')
  const [requestCurrency, setRequestCurrency] = useState('UGX')
  const [requestPhone, setRequestPhone] = useState('')
  const [requestDescription, setRequestDescription] = useState('')
  const [requestSaving, setRequestSaving] = useState(false)
  const [requestCancellingId, setRequestCancellingId] = useState<string | null>(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundReason, setRefundReason] = useState('')
  const [refundableAmount, setRefundableAmount] = useState(0)
  const [refundLoading, setRefundLoading] = useState(false)
  const [refundSaving, setRefundSaving] = useState(false)
  const [paymentsLoading, setPaymentsLoading] = useState(false)
  const [paymentSaving, setPaymentSaving] = useState(false)
  const [ipnRegistering, setIpnRegistering] = useState(false)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [paymentEntryMode, setPaymentEntryMode] = useState<'record' | 'checkout'>('record')
  const [paymentPhone, setPaymentPhone] = useState('')
  const [paymentEmail, setPaymentEmail] = useState('')
  const [paymentPayerName, setPaymentPayerName] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentNotes, setPaymentNotes] = useState('')
  const [paymentDate, setPaymentDate] = useState(() => {
    const now = new Date()
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  })

  const arrearsEstimate = useMemo(() => {
    if (!selected || tenantStatus === 'trial') return null
    const cycle = customBillingCycle === 'yearly' ? 'yearly' : 'monthly'
    const start = subscriptionDate(subStart)
    const firstTermEnd = autoEnd
      ? start ? addBillingCycle(start, cycle) : null
      : subscriptionDate(subEnd)
    if (!firstTermEnd) return null

    const selectedPlan = plans.find(plan => plan.id === selectedPlanId) || selected.plan
    const rawPlanCharge = Number(planPrice !== '' ? planPrice : selectedPlan?.price || 0)
    const planCharge = Number.isFinite(rawPlanCharge) ? Math.max(0, rawPlanCharge) : 0
    const monthlyFee = Number(monthlyServiceFee) || 0
    const annualFee = Number(annualServiceFee) || 0
    const serviceFee = cycle === 'yearly' ? annualFee || monthlyFee : monthlyFee
    const staticFee = Number(staticIpFee) || 0
    const perTerm = billingChargeMode === 'plan'
      ? planCharge
      : billingChargeMode === 'service'
        ? serviceFee + staticFee
        : planCharge + serviceFee + staticFee
    const today = new Date()
    today.setUTCHours(0, 0, 0, 0)
    let nextTermStart = firstTermEnd
    let overdueTerms = 0
    while (nextTermStart <= today && overdueTerms < 1200) {
      overdueTerms += 1
      nextTermStart = addBillingCycle(nextTermStart, cycle)
    }
    return {
      cycle,
      overdueTerms,
      perTerm,
      estimatedAmount: Math.round(overdueTerms * perTerm * 100) / 100,
      currency: customCurrency || selectedPlan?.currency || 'UGX',
    }
  }, [selected, tenantStatus, customBillingCycle, subStart, autoEnd, subEnd, plans, selectedPlanId, planPrice, monthlyServiceFee, annualServiceFee, staticIpFee, billingChargeMode, customCurrency])

  const fetchPaymentLedger = async () => {
    setAllPaymentsLoading(true)
    try {
      const params = new URLSearchParams({
        page: String(paymentLedgerPage),
        limit: '20',
        status: paymentLedgerStatus,
        method: paymentLedgerMethod,
        search: paymentLedgerSearch.trim(),
      })
      const response = await apiFetch('/api/admin/subscription-payments?' + params.toString(), {})
      if (!response.ok) throw new Error('Unable to load subscription payment ledger')
      const data = await response.json()
      setAllPayments(Array.isArray(data?.payments) ? data.payments : [])
      setPaymentLedgerPages(Math.max(1, Number(data?.pages) || 1))
      setPaymentLedgerTotal(Number(data?.total) || 0)
    } catch {
      setAllPayments([])
    } finally {
      setAllPaymentsLoading(false)
    }
  }

  const fetchData = async () => {
    setLoading(true)
    try {
      const [sRes, pRes] = await Promise.all([
        apiFetch('/api/admin/subscriptions', {}),
        apiFetch('/api/platform/plans', {}),
      ])
      if (sRes.ok) { const d = await sRes.json(); setSubs(Array.isArray(d?.subscriptions) ? d.subscriptions : Array.isArray(d) ? d : []) }
      if (pRes.ok) setPlans(await pRes.json())
    } catch {}
    setLoading(false)
  }

  useEffect(() => { fetchData() }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchPaymentLedger() }, 250)
    return () => window.clearTimeout(timer)
  }, [paymentLedgerPage, paymentLedgerStatus, paymentLedgerMethod, paymentLedgerSearch])

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get('billingRef')
    const billingError = new URLSearchParams(window.location.search).get('billingError')
    if (billingError) {
      appNotify('Pesapal could not verify this payment. Check the ledger status or retry checkout.')
      window.history.replaceState({}, document.title, window.location.pathname)
    }
    if (!reference) return
    void (async () => {
      const response = await apiFetch('/api/admin/subscription-payments/' + encodeURIComponent(reference), {})
      if (!response.ok) return
      const data = await response.json()
      if (data?.subscription?.id) {
        openModal(data.subscription)
        window.history.replaceState({}, document.title, window.location.pathname)
      }
    })()
  }, [])

  const fetchPaymentRequests = async (subscriptionId: string) => {
    try {
      const res = await apiFetch('/api/admin/subscriptions/' + subscriptionId + '/payment-requests', {})
      if (res.ok) {
        const data = await res.json()
        setPaymentRequests(Array.isArray(data?.paymentRequests) ? data.paymentRequests : [])
      }
    } catch { /* payment requests stay empty on failure */ }
  }

  const fetchPayments = async (subscriptionId: string) => {
    setPaymentsLoading(true)
    try {
      const res = await apiFetch('/api/admin/subscriptions/' + subscriptionId + '/payments', {})
      if (res.ok) {
        const data = await res.json()
        setPayments(Array.isArray(data?.payments) ? data.payments : [])
        setPaymentProgress(data?.progress || null)
      } else appNotify('Unable to load payment history')
    } catch {
      appNotify('Unable to load payment history')
    } finally {
      setPaymentsLoading(false)
    }
  }

  const openModal = (sub: Subscription) => {
    setSelected(sub)
    setPayments([])
    setPaymentProgress(null)
    setPaymentAmount('')
    setPaymentMethod('cash')
    setPaymentEntryMode('record')
    setPaymentPhone('')
    setPaymentEmail('')
    setPaymentPayerName('')
    setPaymentReference('')
    setPaymentNotes('')
    const now = new Date()
    setPaymentDate(new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10))
    void fetchPayments(sub.id)
    setEditDates(false)
    setSubStart(sub.startDate ? sub.startDate.split('T')[0] : new Date().toISOString().split('T')[0])
    setSubEnd(sub.endDate ? sub.endDate.split('T')[0] : '')
    setTrialEnd(sub.trialEndsAt ? sub.trialEndsAt.split('T')[0] : '')
    setTrialDays('')
    setAutoEnd(!sub.endDate)
    setSelectedPlanId(sub.plan?.id || '')
    setTenantStatus(sub.tenant?.status || sub.status || 'active')
    setPlanPrice(String(sub.customPrice ?? sub.plan?.price ?? ''))
    setCustomCurrency(sub.customCurrency || sub.plan?.currency || 'UGX')
    setCustomBillingCycle(sub.customBillingCycle || sub.plan?.billingCycle || 'monthly')
    setMonthlyServiceFee(String(sub.monthlyServiceFee ?? 0))
    setAnnualServiceFee(String(sub.annualServiceFee ?? 0))
    setStaticIpFee(String(sub.staticIpFee ?? 0))
    setBillingChargeMode(sub.billingChargeMode || 'both')
    setGracePeriodDays(String(sub.gracePeriodDays ?? 0))
    setReadOnlyPeriodDays(String(sub.readOnlyPeriodDays ?? 7))
    setReminderDaysBeforeDue(String(sub.reminderDaysBeforeDue ?? 10))
    setPlanMaxUsers(String(sub.plan?.maxUsers || ''))
    setPlanMaxProducts(String(sub.plan?.maxProducts || ''))
    setPaymentRequests([])
    setRequestAmount('')
    setRequestCurrency(sub.customCurrency || sub.plan?.currency || 'UGX')
    setRequestPhone('')
    setRequestDescription('')
    void fetchPaymentRequests(sub.id)
  }

  const handleRecordPayment = async () => {
    if (!selected) return
    const amount = Number(paymentAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      appNotify('Enter an amount greater than zero')
      return
    }
    setPaymentSaving(true)
    try {
      const res = await apiFetch('/api/admin/subscriptions/' + selected.id + '/payments', {
        method: 'POST',
        body: JSON.stringify({ amount: paymentAmount, paymentMethod, paymentMode: paymentEntryMode, reference: paymentReference, notes: paymentNotes, paidAt: paymentDate, phone: paymentPhone, email: paymentEmail, payerName: paymentPayerName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        appNotify(data.error || 'Failed to record subscription payment')
        return
      }
      if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl)
        return
      }
      setPaymentAmount('')
      setPaymentReference('')
      setPaymentPhone('')
      setPaymentEmail('')
      setPaymentPayerName('')
      setPaymentNotes('')
      await fetchPayments(selected.id)
      await fetchData()
      await fetchPaymentLedger()
      appNotify('Subscription payment recorded')
    } catch {
      appNotify('Unable to record subscription payment')
    } finally {
      setPaymentSaving(false)
    }
  }

  const handleCreatePaymentRequest = async () => {
    if (!selected) return
    const amount = Number(requestAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      appNotify('Enter an amount greater than zero')
      return
    }
    setRequestSaving(true)
    try {
      const res = await apiFetch('/api/admin/subscriptions/' + selected.id + '/payment-requests', {
        method: 'POST',
        body: JSON.stringify({ amount: requestAmount, currency: requestCurrency, phone: requestPhone, description: requestDescription }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        appNotify(data.error || 'Failed to create payment request')
        return
      }
      setRequestAmount('')
      setRequestCurrency('UGX')
      setRequestPhone('')
      setRequestDescription('')
      await fetchPaymentRequests(selected.id)
      appNotify('Payment request sent to the business billing page')
    } catch {
      appNotify('Unable to create payment request')
    } finally {
      setRequestSaving(false)
    }
  }

  const handleCancelPaymentRequest = async (request: any) => {
    if (!selected) return
    const reason = await appPrompt('Reason for cancelling this payment request', 'text')
    if (!reason?.trim()) return
    setRequestCancellingId(request.id)
    try {
      const res = await apiFetch(`/api/admin/subscriptions/${selected.id}/payment-requests/${request.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        appNotify(data.error || 'Could not cancel payment request')
        return
      }
      await fetchPaymentRequests(selected.id)
      appNotify('Payment request cancelled')
    } catch {
      appNotify('Unable to cancel payment request')
    } finally {
      setRequestCancellingId(null)
    }
  }

  const handleRegisterPesapalIpn = async () => {
    setIpnRegistering(true)
    try {
      const response = await apiFetch('/api/admin/billing/pesapal/register-ipn', { method: 'POST', body: JSON.stringify({}) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Pesapal IPN registration failed')
      appNotify(`Pesapal IPN registered. Set PESAPAL_IPN_ID=${data.ipnId} in the backend deployment environment, then restart the backend.`)
    } catch (error: any) {
      appNotify(error?.message || 'Pesapal IPN registration failed')
    } finally {
      setIpnRegistering(false)
    }
  }

  const handleCancelPayment = async () => {
    if (!paymentToCancel || !paymentCancelReason.trim()) {
      appNotify('Enter a reason before cancelling this receipt')
      return
    }
    setPaymentCancelling(true)
    try {
      const response = await apiFetch(`/api/admin/subscription-payments/${paymentToCancel.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: paymentCancelReason.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Could not cancel payment receipt')
      setPaymentToCancel(null)
      setPaymentCancelReason('')
      await fetchPaymentLedger()
      if (selected) await fetchPayments(selected.id)
      await fetchData()
      appNotify('Payment receipt cancelled. The audit record was kept.')
    } catch (error: any) {
      appNotify(error?.message || 'Could not cancel payment receipt')
    } finally {
      setPaymentCancelling(false)
    }
  }

  const openRefundDialog = async (payment: SubscriptionPayment) => {
    setPaymentToRefund(payment)
    setRefundAmount('')
    setRefundReason('')
    setRefundableAmount(0)
    setRefundLoading(true)
    try {
      const response = await apiFetch(`/api/admin/subscription-payments/${payment.id}/refundable`, {})
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Could not calculate the invoice overpayment')
      setRefundableAmount(Number(data.refundableAmount) || 0)
    } catch (error: any) {
      appNotify(error?.message || 'Could not calculate refundable overpayment')
      setPaymentToRefund(null)
    } finally {
      setRefundLoading(false)
    }
  }

  const handleRefundPayment = async () => {
    if (!paymentToRefund || !refundReason.trim() || !Number.isFinite(Number(refundAmount)) || Number(refundAmount) <= 0) return
    setRefundSaving(true)
    try {
      const response = await apiFetch(`/api/admin/subscription-payments/${paymentToRefund.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ amount: refundAmount, reason: refundReason.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Could not record refund')
      setPaymentToRefund(null)
      await fetchPaymentLedger()
      if (selected) await fetchPayments(selected.id)
      await fetchData()
      appNotify('Refund recorded against the invoice overpayment')
    } catch (error: any) {
      appNotify(error?.message || 'Could not record refund')
    } finally {
      setRefundSaving(false)
    }
  }

  const handleSave = async () => {
    if (!selected) return
    setChanging(selected.id)
    try {
      const body: Record<string, string | boolean> = {}
      if (selectedPlanId) body.planId = selectedPlanId
      if (!selected.tenant.subscriptionBillingTenantId) {
        if (tenantStatus) body.status = tenantStatus
        if (subStart) body.subscriptionStart = subStart
        if (!autoEnd && subEnd) body.subscriptionEnd = subEnd
        if (tenantStatus === 'trial') {
          if (trialDays) body.trialDays = trialDays
          else if (trialEnd) body.trialEndsAt = trialEnd
        }
        if (planPrice !== '') body.customPrice = planPrice
        if (customCurrency) body.customCurrency = customCurrency
        if (customBillingCycle) body.customBillingCycle = customBillingCycle
        if (monthlyServiceFee !== '') body.monthlyServiceFee = monthlyServiceFee
        if (annualServiceFee !== '') body.annualServiceFee = annualServiceFee
        if (staticIpFee !== '') body.staticIpFee = staticIpFee
        body.billingChargeMode = billingChargeMode
        if (gracePeriodDays !== '') body.gracePeriodDays = gracePeriodDays
        if (readOnlyPeriodDays !== '') body.readOnlyPeriodDays = readOnlyPeriodDays
        if (reminderDaysBeforeDue !== '') body.reminderDaysBeforeDue = reminderDaysBeforeDue
        if (planMaxUsers) body.maxUsers = planMaxUsers
        if (planMaxProducts) body.maxProducts = planMaxProducts
        if (autoEnd) body.autoEnd = true
      }
      const res = await apiFetch(`/api/admin/subscriptions/${selected.id}`, { method: 'PUT', body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Failed to update subscription')
      if (!selected.tenant.subscriptionBillingTenantId && autoEnd && !data?.subscription?.endDate) {
        throw new Error('The subscription was updated, but the server did not return a calculated end date. Keep this editor open and retry after checking the backend deployment.')
      }
      await fetchData()
      setSelected(null)
      appNotify(selected.tenant.subscriptionBillingTenantId ? 'Business plan updated; shared payment billing is unchanged.' : autoEnd ? `Subscription saved through ${new Date(data.subscription.endDate).toLocaleDateString('en-GB')}.` : 'Subscription updated.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Request failed') }
    finally { setChanging(null) }
  }

  const handleDetachSharedBilling = async () => {
    if (!selected?.tenant.subscriptionBillingTenantId) return
    const confirmed = await appConfirm(
      `Detach ${selected.tenant.name} from its shared subscription payment? Its saved standalone billing settings will be restored when available. Previous subscription payments will remain in the payment ledger.`
    )
    if (!confirmed) return

    setChanging(selected.id)
    try {
      const response = await apiFetch(`/api/admin/tenants/${selected.tenant.id}/subscription-sharing`, {
        method: 'PATCH',
        body: JSON.stringify({ subscriptionBillingTenantId: null }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not detach shared subscription billing.')
      await fetchData()
      await fetchPaymentLedger()
      setSelected(null)
      appNotify(data.message || 'Shared subscription billing detached.')
    } catch (error) {
      appNotify(error instanceof Error ? error.message : 'Could not detach shared subscription billing.')
    } finally {
      setChanging(null)
    }
  }

  const handlePlanSelect = (planId: string) => {
    const plan = plans.find((item) => item.id === planId)
    setSelectedPlanId(planId)
    if (plan) {
      setPlanPrice(String(plan.price || ''))
      setPlanMaxUsers(String(plan.maxUsers || ''))
      setPlanMaxProducts(String(plan.maxProducts || ''))
    }
  }

  const isExpired = (endDate: string | null) => endDate && new Date(endDate) < new Date()
  const isTrialActive = (trialEndsAt: string | null) => trialEndsAt && new Date(trialEndsAt) > new Date()

  const effectiveStatus = (s: Subscription) => {
    const savedStatus = s.tenant?.status || s.status
    if (savedStatus === 'suspended' || savedStatus === 'cancelled') return savedStatus
    if (savedStatus === 'trial' && s.trialEndsAt && new Date(s.trialEndsAt) <= new Date()) return 'trial_expired'
    if (savedStatus === 'trial' && isTrialActive(s.trialEndsAt)) return 'trial'
    if (isExpired(s.endDate)) return 'expired'
    return savedStatus
  }

  const statusBadge = (s: string) => {
    const cls: Record<string, string> = { active: 'bg-green-100 text-green-800', completed: 'bg-green-100 text-green-800', paid: 'bg-green-100 text-green-800', trial: 'bg-blue-100 text-blue-800', trial_expired: 'bg-red-100 text-red-800', pending: 'bg-amber-100 text-amber-800', past_due: 'bg-yellow-100 text-yellow-800', failed: 'bg-red-100 text-red-800', reversed: 'bg-red-100 text-red-800', cancelled: 'bg-red-100 text-red-800', expired: 'bg-gray-100 text-gray-800', suspended: 'bg-red-100 text-red-800' }
    const label = (s || 'unknown').replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
    return <span className={`px-2 py-1 rounded text-xs font-medium ${cls[s] || 'bg-gray-100 text-gray-800'}`}>{label}</span>
  }

  const fmt = (n: number, c: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c || 'UGX', minimumFractionDigits: 0 }).format(n)
  const fmtDate = (d: string | null) => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '-'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl sm:text-2xl font-bold">Subscriptions</h1><p className="text-gray-500">View and manage tenant subscriptions</p></div>
        <button onClick={() => { void fetchData(); void fetchPaymentLedger() }} className="p-2 border rounded-md hover:bg-gray-50" title="Refresh subscriptions and payments" aria-label="Refresh subscriptions and payments"><RefreshCw size={18} /></button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
        <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by business name..." className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500" />
      </div>

      <section className="overflow-hidden rounded-lg border bg-white" aria-labelledby="subscription-payment-ledger-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div>
            <h2 id="subscription-payment-ledger-heading" className="text-base font-semibold">Subscription Payments</h2>
            <p className="text-xs text-gray-500">Payments received and gateway checkouts across all businesses · {paymentLedgerTotal} records</p>
          </div>
          <button onClick={() => void fetchPaymentLedger()} disabled={allPaymentsLoading} className="p-2 border rounded-md hover:bg-gray-50 disabled:opacity-50" title="Refresh payment ledger" aria-label="Refresh payment ledger">
            {allPaymentsLoading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2 border-b p-3 sm:grid-cols-3">
          <div className="relative sm:col-span-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input value={paymentLedgerSearch} onChange={e => { setPaymentLedgerSearch(e.target.value); setPaymentLedgerPage(1) }} placeholder="Search business, payer, reference..." className="w-full rounded-md border py-2 pl-9 pr-3 text-sm" />
          </div>
          <select aria-label="Filter payment status" value={paymentLedgerStatus} onChange={e => { setPaymentLedgerStatus(e.target.value); setPaymentLedgerPage(1) }} className="rounded-md border px-3 py-2 text-sm">
            <option value="all">All statuses</option><option value="completed">Received</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="reversed">Provider reversed</option><option value="cancelled">Admin cancelled</option>
          </select>
          <select aria-label="Filter payment method" value={paymentLedgerMethod} onChange={e => { setPaymentLedgerMethod(e.target.value); setPaymentLedgerPage(1) }} className="rounded-md border px-3 py-2 text-sm">
            <option value="all">All methods</option><option value="cash">Cash</option><option value="mobile_money">Mobile money</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option>
          </select>
        </div>
        {allPaymentsLoading && allPayments.length === 0 ? (
          <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-blue-600" /></div>
        ) : allPayments.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">No subscription payments match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500">
                <tr><th className="px-4 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Payer</th><th className="px-4 py-3 font-medium">Method / status</th><th className="px-4 py-3 font-medium">Reference</th><th className="px-4 py-3 font-medium">Received / recorded by</th><th className="px-4 py-3 font-medium">Date</th><th className="px-4 py-3 text-right font-medium">Amount</th><th className="px-4 py-3 text-right font-medium">Action</th></tr>
              </thead>
              <tbody className="divide-y">
                {allPayments.map(payment => (
                  <tr key={payment.id} className="align-top hover:bg-gray-50">
                    <td className="px-4 py-3"><div className="font-medium">{payment.tenant?.name || 'Business unavailable'}</div><div className="text-xs text-gray-500">{payment.tenant?.slug || payment.tenant?.id || ''}</div></td>
                    <td className="px-4 py-3 text-xs text-gray-600"><div>{payment.payerName || (payment.provider === 'manual' ? 'Recorded payment' : 'Business account')}</div>{(payment.payerPhone || payment.payerEmail) && <div className="mt-0.5 text-gray-500">{payment.payerPhone || payment.payerEmail}</div>}</td>
                    <td className="px-4 py-3"><div className="capitalize">{(payment.gatewayPaymentMethod || payment.paymentMethod || '').replace(/_/g, ' ')}</div><div className="mt-1">{statusBadge(payment.status || 'completed')}</div>{(payment.status === 'failed' || payment.status === 'reversed') && payment.failureReason && <div className="mt-1 max-w-56 text-xs text-red-700" title={payment.failureReason}>{payment.failureReason}</div>}</td>
                    <td className="max-w-48 break-all px-4 py-3 text-xs text-gray-600">{payment.reference || payment.merchantReference || '-'}</td>
                    <td className="px-4 py-3 text-xs text-gray-600"><div>{payment.recordedByEmail || 'System / gateway'}</div>{payment.cancelledByEmail && <div className="mt-1 text-red-700">Cancelled by {payment.cancelledByEmail}</div>}{payment.cancellationReason && <div className="mt-0.5 max-w-56 text-red-700">{payment.cancellationReason}</div>}</td>
                    <td className="px-4 py-3 text-xs text-gray-600">{fmtDate(payment.paidAt || payment.createdAt || null)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold">{fmt(Number(payment.amount), payment.currency)}{payment.refunds?.length ? <div className="mt-1 text-xs font-normal text-red-700">Refunded {fmt(payment.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0), payment.currency)}</div> : null}</td>
                    <td className="px-4 py-3 text-right">
                      {payment.status === 'completed' ? <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => void openRefundDialog(payment)} className="rounded-md p-1.5 text-amber-800 hover:bg-amber-50" title="Record refund of invoice overpayment" aria-label={`Record overpayment refund for ${payment.tenant?.name || 'business'}`}><RotateCcw size={16} /></button>
                        {(!payment.provider || payment.provider === 'manual') && !payment.refunds?.length && <button type="button" onClick={() => { setPaymentToCancel(payment); setPaymentCancelReason('') }} className="rounded-md p-1.5 text-red-700 hover:bg-red-50" title="Cancel duplicate/manual receipt" aria-label={`Cancel payment for ${payment.tenant?.name || 'business'}`}><Ban size={16} /></button>}
                      </div> : payment.status === 'cancelled' ? <span className="text-xs text-gray-500">Cancelled</span> : <span className="text-xs text-gray-400">-</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-gray-500">
          <span>Page {paymentLedgerPage} of {paymentLedgerPages}</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setPaymentLedgerPage(page => Math.max(1, page - 1))} disabled={paymentLedgerPage <= 1 || allPaymentsLoading} className="rounded-md border p-1.5 disabled:opacity-40" aria-label="Previous payments page"><ChevronLeft size={16} /></button>
            <button onClick={() => setPaymentLedgerPage(page => Math.min(paymentLedgerPages, page + 1))} disabled={paymentLedgerPage >= paymentLedgerPages || allPaymentsLoading} className="rounded-md border p-1.5 disabled:opacity-40" aria-label="Next payments page"><ChevronRight size={16} /></button>
          </div>
        </div>
      </section>

      <div className="bg-white rounded-lg border overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>
        ) : subs.length === 0 ? (
          <div className="text-center py-12"><CreditCard className="w-12 h-12 text-gray-300 mx-auto mb-4" /><p className="text-gray-500">No subscriptions found</p></div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full min-w-[800px]">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Business</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Plan</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Status</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Start</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">End</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Potential unpaid</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Trial Ends</th>
                <th className="text-right px-4 py-3 text-sm font-medium text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {paginatedSubs.map(s => {
                const effStatus = effectiveStatus(s)
                const arrears = getSubscriptionArrearsEstimate(s)
                return (
                  <tr key={s.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3"><div className="text-sm font-medium">{s.tenant?.name || '-'}</div>{statusBadge(s.tenant?.status || s.status || '-')}</td>
                    <td className="px-4 py-3"><div className="text-sm font-medium">{s.plan?.name || 'No Plan'}</div><div className="text-xs text-gray-500">{fmt(s.plan?.price || 0, s.plan?.currency || 'UGX')}/{s.plan?.billingCycle || '-'}</div></td>
                    <td className="px-4 py-3">{statusBadge(effStatus)}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">{fmtDate(s.startDate)}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">
                      {fmtDate(s.endDate)}
                      {isExpired(s.endDate) && <span className="ml-1 text-xs text-red-600">expired</span>}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {arrears && arrears.terms > 0 ? <>
                        <div className="font-semibold text-amber-800">{fmt(arrears.amount, arrears.currency)}</div>
                        <div className="text-xs text-gray-500">{arrears.terms} elapsed {arrears.cycle} term{arrears.terms === 1 ? '' : 's'} · {fmt(arrears.perTerm, arrears.currency)}/term</div>
                      </> : <span className="text-gray-400">-</span>}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-500">
                      {fmtDate(s.trialEndsAt)}
                      {s.tenant?.status === 'trial' && s.trialEndsAt && <div className="text-xs font-medium text-blue-700">{Math.max(0, Math.ceil((new Date(s.trialEndsAt).getTime() - Date.now()) / 86400000))} days left</div>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => openModal(s)} className="p-1 text-blue-600 hover:bg-blue-50 rounded" title="Manage Subscription"><ArrowRightLeft size={16} /></button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={goToPage}
        />
      </div>

      {paymentToCancel && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="cancel-payment-title">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div><h2 id="cancel-payment-title" className="text-base font-semibold">Cancel payment receipt?</h2><p className="mt-1 text-sm text-gray-600">This voids the SaaS ledger entry. It does not refund or move real money.</p></div>
              <button type="button" onClick={() => setPaymentToCancel(null)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100" aria-label="Close cancellation dialog"><X size={18} /></button>
            </div>
            <div className="mb-3 rounded-md bg-gray-50 p-3 text-sm">
              <div className="font-medium">{paymentToCancel.tenant?.name || 'Business'}</div>
              <div className="text-gray-600">{fmt(Number(paymentToCancel.amount), paymentToCancel.currency)} · {paymentToCancel.reference || paymentToCancel.merchantReference || 'No reference'}</div>
            </div>
            <label htmlFor="cancel-payment-reason" className="mb-1 block text-sm font-medium">Reason</label>
            <textarea id="cancel-payment-reason" value={paymentCancelReason} onChange={event => setPaymentCancelReason(event.target.value)} maxLength={500} rows={3} className="w-full rounded-md border px-3 py-2 text-sm" placeholder="For example: duplicate receipt entered by mistake" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentToCancel(null)} disabled={paymentCancelling} className="rounded-md border px-3 py-2 text-sm">Keep receipt</button>
              <button type="button" onClick={handleCancelPayment} disabled={paymentCancelling || !paymentCancelReason.trim()} className="inline-flex items-center gap-2 rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                {paymentCancelling && <Loader2 size={15} className="animate-spin" />}Cancel receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {paymentToRefund && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="refund-payment-title">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div><h2 id="refund-payment-title" className="text-base font-semibold">Record excess payment refund</h2><p className="mt-1 text-sm text-gray-600">Return the funds outside JibuSales first. This records the completed refund and updates the invoice balance; it does not transfer money.</p></div>
              <button type="button" onClick={() => setPaymentToRefund(null)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100" aria-label="Close refund dialog"><X size={18} /></button>
            </div>
            <div className="mb-3 rounded-md bg-gray-50 p-3 text-sm">
              <div className="font-medium">{paymentToRefund.tenant?.name || 'Business'}</div>
              <div className="text-gray-600">Receipt {fmt(Number(paymentToRefund.amount), paymentToRefund.currency)} · {paymentToRefund.reference || paymentToRefund.merchantReference || 'No reference'}</div>
              <div className="mt-1 font-medium text-amber-800">Refundable overpayment: {refundLoading ? 'Calculating...' : fmt(refundableAmount, paymentToRefund.currency)}</div>
            </div>
            <label htmlFor="subscription-refund-amount" className="mb-1 block text-sm font-medium">Amount actually refunded</label>
            <input id="subscription-refund-amount" type="number" min="0.01" max={refundableAmount} step="0.01" inputMode="decimal" value={refundAmount} onChange={event => setRefundAmount(event.target.value)} className="mb-3 w-full rounded-md border px-3 py-2 text-sm" />
            <label htmlFor="subscription-refund-reason" className="mb-1 block text-sm font-medium">Reason</label>
            <textarea id="subscription-refund-reason" value={refundReason} onChange={event => setRefundReason(event.target.value)} maxLength={500} rows={3} className="w-full rounded-md border px-3 py-2 text-sm" placeholder="For example: excess amount returned by bank transfer" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentToRefund(null)} disabled={refundSaving} className="rounded-md border px-3 py-2 text-sm">Close</button>
              <button type="button" onClick={() => void handleRefundPayment()} disabled={refundSaving || refundLoading || refundableAmount <= 0 || !refundAmount || Number(refundAmount) > refundableAmount || !refundReason.trim()} className="inline-flex items-center gap-2 rounded-md bg-amber-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                {refundSaving && <Loader2 size={15} className="animate-spin" />}Record refund
              </button>
            </div>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-md w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-semibold">Manage Subscription - {selected.tenant?.name}</h2><button onClick={() => setSelected(null)} className="p-1 hover:bg-gray-100 rounded"><X size={20} /></button></div>
            <div className="space-y-3 text-sm mb-4">
              <div className="flex justify-between"><span className="text-gray-500">Current Plan</span><span className="font-medium">{selected.plan?.name || '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Status</span>{statusBadge(effectiveStatus(selected))}</div>
              <div className="flex justify-between"><span className="text-gray-500">Start</span><span>{fmtDate(selected.startDate)}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">End</span><span>{fmtDate(selected.endDate)}</span></div>
              {selected.trialEndsAt && <div className="flex justify-between"><span className="text-gray-500">Trial Ends</span><span>{fmtDate(selected.trialEndsAt)}</span></div>}
              {paymentProgress && <div className="rounded-md bg-slate-50 p-3">
                <div className="flex justify-between"><span className="text-gray-500">Paid this period</span><span className="font-medium">{fmt(paymentProgress.paidAmount, selected.customCurrency || selected.plan?.currency || 'UGX')}</span></div>
                <div className="mt-1 flex justify-between"><span className="text-gray-500">Remaining</span><span className={`font-semibold ${paymentProgress.remainingAmount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{fmt(paymentProgress.remainingAmount, selected.customCurrency || selected.plan?.currency || 'UGX')}{paymentProgress.isPartiallyPaid ? ' · partial payment' : ''}</span></div>
              </div>}
            </div>

            <section className="mb-4 border-t pt-4" aria-labelledby="subscription-payment-heading">
              <div className="mb-3 flex items-center gap-2">
                <Banknote className="h-4 w-4 text-emerald-700" />
                <h3 id="subscription-payment-heading" className="text-sm font-semibold">Record payment received</h3>
              </div>
              <button type="button" onClick={handleRegisterPesapalIpn} disabled={ipnRegistering} className="mb-3 inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50">
                {ipnRegistering ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                Register Pesapal notifications
              </button>
              <p className="mb-3 text-xs text-gray-500">Record a payment already received through any method, for example cash, mobile money, or bank transfer. This tenant-specific amount never changes the shared plan price.</p>
              <div className="mb-3">
                <label className="mb-1 block text-xs font-medium text-gray-500">{paymentEntryMode === 'record' ? 'Amount received' : 'Amount to request'} ({selected.customCurrency || selected.plan?.currency || 'UGX'})</label>
                <input type="number" min="0.01" step="0.01" inputMode="decimal" required value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
              </div>
              {paymentEntryMode === 'checkout' ? (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Payment method</label>
                    <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm">
                      <option value="mobile_money">Mobile money via Pesapal</option>
                      <option value="card">Card via Pesapal</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div><label className="mb-1 block text-xs font-medium text-gray-500">Payer phone</label><input value={paymentPhone} onChange={e => setPaymentPhone(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" /></div>
                    <div><label className="mb-1 block text-xs font-medium text-gray-500">Payer email</label><input type="email" value={paymentEmail} onChange={e => setPaymentEmail(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" /></div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Payment method</label>
                    <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm">
                      <option value="cash">Cash</option>
                      <option value="mobile_money">Mobile money (received)</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="card">Card (received)</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-gray-500">Payer name (optional)</label>
                    <input value={paymentPayerName} onChange={e => setPaymentPayerName(e.target.value)} maxLength={160} className="w-full rounded-lg border px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Date received</label>
                    <input type="date" required value={paymentDate} onChange={e => setPaymentDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-500">Receipt / reference</label>
                    <input value={paymentReference} onChange={e => setPaymentReference(e.target.value)} maxLength={200} className="w-full rounded-lg border px-3 py-2 text-sm" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-gray-500">Notes</label>
                    <textarea value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)} maxLength={2000} rows={2} className="w-full rounded-lg border px-3 py-2 text-sm" />
                  </div>
                </div>
              )}
              {paymentEntryMode === 'record' ? (
                <button type="button" onClick={handleRecordPayment} disabled={paymentSaving || !paymentAmount || Number(paymentAmount) <= 0} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
                  {paymentSaving ? <Loader2 size={16} className="animate-spin" /> : <Receipt size={16} />}
                  Record payment received
                </button>
              ) : <button type="button" onClick={handleRecordPayment} disabled={paymentSaving || !paymentAmount || Number(paymentAmount) <= 0 || (!paymentPhone.trim() && !paymentEmail.trim())} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">{paymentSaving ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}Start PesaPal checkout</button>}
              <div className="mt-4 border-t pt-3">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Payment history</h4>
                {paymentsLoading ? <div className="py-3 text-center text-xs text-gray-500">Loading payments...</div> : payments.length === 0 ? <div className="py-3 text-center text-xs text-gray-500">No payments recorded</div> : (
                  <div className="max-h-48 divide-y overflow-y-auto rounded-lg border">
                    {payments.map(payment => (
                      <div key={payment.id} className="grid grid-cols-[1fr_auto] gap-3 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium">{payment.paymentMethod.replace('_', ' ')} · {payment.status || 'completed'}{payment.reference ? ' · ' + payment.reference : payment.merchantReference ? ' · ' + payment.merchantReference : ''}</div>
                          {(payment.status === 'failed' || payment.status === 'reversed') && payment.failureReason && <div className="mt-0.5 break-words text-red-700">{payment.failureReason}</div>}
                          <div className="mt-0.5 text-gray-500">{payment.paidAt ? fmtDate(payment.paidAt) : 'Payment date pending'}{payment.recordedByEmail ? ' · recorded by ' + payment.recordedByEmail : ''}</div>
                          {payment.notes && <div className="mt-1 break-words text-gray-500">{payment.notes}</div>}
                          {payment.refunds?.map(refund => <div key={refund.id} className="mt-1 text-red-700">Refund {fmt(Number(refund.amount), payment.currency)} · {fmtDate(refund.refundedAt)} · {refund.reason}</div>)}
                        </div>
                        <strong className="whitespace-nowrap">{fmt(Number(payment.amount), payment.currency)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="mb-4 border-t pt-4" aria-labelledby="payment-requests-heading">
              <div className="mb-3 flex items-center gap-2">
                <Receipt className="h-4 w-4 text-blue-700" />
                <h3 id="payment-requests-heading" className="text-sm font-semibold">Request a payment from this business</h3>
              </div>
              <p className="mb-3 text-xs text-gray-500">Creates a pending invoice on the business billing page. The business pays it through mobile money; it does not change the subscription plan charge.</p>
              {paymentRequests.length > 0 && (
                <div className="mb-3 max-h-40 divide-y overflow-y-auto rounded-lg border">
                  {paymentRequests.map(request => (
                    <div key={request.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium">{request.description || 'Payment request'} · {statusBadge(request.status)}</div>
                        <div className="mt-0.5 text-gray-500">{fmtDate(request.createdAt)}{request.requestedByEmail ? ' · by ' + request.requestedByEmail : ''}{request.paidAt ? ' · paid ' + fmtDate(request.paidAt) : ''}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <strong>{fmt(Number(request.amount), request.currency)}</strong>
                        {request.status === 'pending' && (
                          <button type="button" onClick={() => void handleCancelPaymentRequest(request)} disabled={requestCancellingId === request.id} className="rounded-md border px-2 py-1 text-red-700 hover:bg-red-50 disabled:opacity-50">
                            {requestCancellingId === request.id ? <Loader2 size={12} className="animate-spin" /> : 'Cancel'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_auto_auto]">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Amount ({requestCurrency})</label>
                  <input type="number" min="0.01" step="0.01" inputMode="decimal" value={requestAmount} onChange={e => setRequestAmount(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" placeholder="e.g. 50000" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Currency</label>
                  <select value={requestCurrency} onChange={e => setRequestCurrency(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">
                    <option value="UGX">UGX</option>
                    <option value="USD">USD</option>
                    <option value="KES">KES</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-500">Phone (optional)</label>
                  <input type="tel" value={requestPhone} onChange={e => setRequestPhone(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" placeholder="+256..." />
                </div>
                <div className="flex items-end">
                  <button type="button" onClick={() => void handleCreatePaymentRequest()} disabled={requestSaving || !requestAmount || Number(requestAmount) <= 0} className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
                    {requestSaving ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
                    Request payment
                  </button>
                </div>
              </div>
              <input value={requestDescription} onChange={e => setRequestDescription(e.target.value)} maxLength={500} className="mt-3 w-full rounded-lg border px-3 py-2 text-sm" placeholder="What is this payment for? (shown to the business, optional)" />
            </section>

            {!selected.tenant.subscriptionBillingTenantId && <>
            <div className="border-t pt-4 mb-4">
              <label className="block text-sm font-medium mb-2">Tenant Status</label>
              <select value={tenantStatus} onChange={(e) => { setTenantStatus(e.target.value); if (e.target.value === 'trial' && !trialDays && !trialEnd) setTrialDays('14') }} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="trial">Trial</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>

            <div className="border-t pt-4 mb-4">
              <button onClick={() => setEditDates(!editDates)} className="flex items-center gap-2 text-sm font-medium text-blue-600 hover:text-blue-700">
                <Calendar size={16} />
                {editDates ? 'Hide Date Editor' : 'Edit Subscription Period'}
              </button>
              {editDates && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Start Date</label>
                      <input type="date" value={subStart} onChange={e => setSubStart(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">End Date</label>
                      <input type="date" value={subEnd} onChange={e => setSubEnd(e.target.value)} disabled={autoEnd} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-gray-100 disabled:text-gray-400" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Trial End Date (optional)</label>
                    <input type="date" value={trialEnd} onChange={e => { setTrialEnd(e.target.value); setTrialDays('') }} className="w-full px-3 py-2 border rounded-lg text-sm" />
                    {trialEnd && (() => {
                      const days = Math.ceil((new Date(`${trialEnd}T00:00:00`).getTime() - Date.now()) / 86400000)
                      return <p className={`mt-1 text-xs ${days < 0 ? 'text-red-600' : 'text-gray-500'}`}>{days < 0 ? 'This date is in the past — trial will be rejected.' : `≈ ${days} day${days === 1 ? '' : 's'} from today`}</p>
                    })()}
                  </div>
                  {tenantStatus === 'trial' && <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Trial duration (days from today)</label>
                    <input type="number" min="1" max="3650" step="1" inputMode="numeric" value={trialDays} onChange={e => { setTrialDays(e.target.value); if (e.target.value) setTrialEnd('') }} className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="14" />
                    {trialDays && Number(trialDays) > 0 && <p className="mt-1 text-xs text-gray-500">Trial ends on {new Date(Date.now() + Number(trialDays) * 86400000).toLocaleDateString('en-GB')}</p>}
                  </div>}
                  <label className="flex items-center gap-2 text-sm text-gray-600">
                    <input type="checkbox" checked={autoEnd} onChange={e => { setAutoEnd(e.target.checked); if (e.target.checked) setSubEnd('') }} />
                    Auto-calculate end date from custom billing cycle
                  </label>
                  <button onClick={handleSave} disabled={changing === selected.id} className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
                    {changing === selected.id ? <Loader2 size={16} className="animate-spin" /> : <Calendar size={16} />}
                    Save Subscription Period
                  </button>
                </div>
              )}
            </div>

            </>}

            <div className="border-t pt-4">
              <label className="block text-sm font-medium mb-2">Plan Details</label>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Plan</label>
                  <select value={selectedPlanId} onChange={(e) => handlePlanSelect(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                    {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                {selected.tenant.subscriptionBillingTenantId ? (
                  <>
                    <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50 p-3">
                      <p className="text-sm text-blue-900">This business shares subscription payments with another business. Its plan still controls its own features and limits.</p>
                      <p className="text-xs text-blue-800">Detaching restores its saved standalone billing settings when available. Existing payment history is retained; no payment is refunded or reversed.</p>
                      <button type="button" onClick={() => void handleDetachSharedBilling()} disabled={changing === selected.id} className="rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
                        {changing === selected.id ? <Loader2 size={14} className="mr-2 inline animate-spin" /> : null}
                        Detach from shared payment
                      </button>
                    </div>
                    <button onClick={handleSave} disabled={changing === selected.id} className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
                      {changing === selected.id ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
                      Save Business Plan
                    </button>
                  </>
                ) : <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Tenant-specific price override</label>
                    <input type="number" min="0" step="0.01" value={planPrice} onChange={(e) => setPlanPrice(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                    <p className="mt-1 text-xs text-gray-500">Applies to this business only. The plan catalog price stays unchanged.</p>
                  </div>
                  <div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Currency</label>
                    <select value={customCurrency} onChange={(e) => setCustomCurrency(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                      <option value="UGX">UGX</option>
                      <option value="USD">USD</option>
                      <option value="KES">KES</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Custom Billing Cycle</label>
                    <select value={customBillingCycle} onChange={(e) => setCustomBillingCycle(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Monthly Fee</label>
                    <input type="number" min="0" step="0.01" value={monthlyServiceFee} onChange={(e) => setMonthlyServiceFee(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Annual Fee</label>
                    <input type="number" min="0" step="0.01" value={annualServiceFee} onChange={(e) => setAnnualServiceFee(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Static IP</label>
                    <input type="number" min="0" step="0.01" value={staticIpFee} onChange={(e) => setStaticIpFee(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Charges on this business invoice</label>
                  <select value={billingChargeMode} onChange={(e) => setBillingChargeMode(e.target.value as 'plan' | 'service' | 'both')} className="w-full px-3 py-2 border rounded-lg text-sm">
                    <option value="both">Plan charge + services</option>
                    <option value="plan">Plan charge only</option>
                    <option value="service">Services only</option>
                  </select>
                  <p className="mt-1 text-xs text-gray-500">Services include the applicable service fee and static IP charge. Existing businesses keep both charges unless changed here.</p>
                </div>
                {arrearsEstimate && arrearsEstimate.overdueTerms > 0 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" role="status">
                    <p className="font-semibold">Billing review: {arrearsEstimate.overdueTerms} term{arrearsEstimate.overdueTerms === 1 ? '' : 's'} elapsed after the subscription end date</p>
                    <p className="mt-1">At the current {arrearsEstimate.cycle} invoice charge, the estimate is {formatSubscriptionCurrency(arrearsEstimate.estimatedAmount, arrearsEstimate.currency)} ({formatSubscriptionCurrency(arrearsEstimate.perTerm, arrearsEstimate.currency)} per term).</p>
                    <p className="mt-1 text-xs">This is a review estimate based on the current plan, applicable service fee, static-IP fee, and invoice charge selection. Confirm actual unpaid amounts against invoice snapshots and receipts before requesting payment.</p>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Grace Period (days)</label>
                    <input type="number" min="0" value={gracePeriodDays} onChange={(e) => setGracePeriodDays(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Read-Only Period (days)</label>
                    <input type="number" min="0" value={readOnlyPeriodDays} onChange={(e) => setReadOnlyPeriodDays(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                    <p className="mt-1 text-xs text-gray-500">Days of view-only access after grace ends before service disruption. Set 0 to suspend immediately.</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Reminder Window (days)</label>
                    <input type="number" min="0" value={reminderDaysBeforeDue} onChange={(e) => setReminderDaysBeforeDue(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Max Users</label>
                    <input type="number" min="1" value={planMaxUsers} onChange={(e) => setPlanMaxUsers(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Max Products</label>
                    <input type="number" min="1" value={planMaxProducts} onChange={(e) => setPlanMaxProducts(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                  </div>
                </div>
                <button onClick={handleSave} disabled={changing === selected.id} className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
                  {changing === selected.id ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
                  Save Subscription Plan
                </button>
                </>}
              </div>
            </div>
            <button onClick={() => setSelected(null)} className="mt-4 w-full px-4 py-2 border rounded-lg hover:bg-gray-50">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

export default SubscriptionsPage
