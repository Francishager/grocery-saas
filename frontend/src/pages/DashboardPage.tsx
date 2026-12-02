import { useEffect, useState, type ReactNode } from 'react'
import { TrendingUp, TrendingDown, DollarSign, Package, ShoppingCart, Users, Receipt, CreditCard, ArrowUpRight, ArrowDownRight, Banknote, PiggyBank, WalletCards, LayoutDashboard, WifiOff, CalendarDays, Award, TrendingDown as TrendDown, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { RefreshCw } from 'lucide-react'
import { useDashboardData } from '@/hooks/useDashboardData'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatCurrency, formatDisplayDate } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend, LineChart, Line } from 'recharts'
import { chartAxisLine, chartAxisTick, chartGrid, chartTooltip } from '@/lib/chartTheme'
import { useOnlineStatus } from '@/db/hooks'
import { SupportContactLinks } from '@/components/SupportContactLinks'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const PIE_COLORS = ['#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#f97316', '#ec4899', '#84cc16', '#6366f1', '#14b8a6']

type ModuleDashboardMetric = { label: string; value: string | number; detail?: string }
type OwingCustomer = { id: string; name: string; phone?: string | null; maskedPhone?: string | null; balance: number }
type WalletCustomer = { id: string; name: string; branch?: string | null; balance: number }

function ModuleSnapshotCard({ title, description, metrics, accent }: { title: string; description: string; metrics: ModuleDashboardMetric[]; accent: string }) {
  const [expanded, setExpanded] = useState(false)
  const visibleMetrics = expanded ? metrics : metrics.slice(0, 2)
  return <Card className={`h-full overflow-hidden border-t-2 ${accent} bg-card shadow-sm`}>
    <CardHeader className="space-y-1 p-4 pb-2">
      <CardTitle className="text-sm font-semibold">{title}</CardTitle>
      <CardDescription className="line-clamp-1 text-xs">{description}</CardDescription>
    </CardHeader>
    <CardContent className="relative px-4 pb-3 pt-1">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 pr-9">
        {visibleMetrics.map(metric => <div key={metric.label} className="min-w-0">
          <p className="truncate text-[11px] font-medium text-muted-foreground">{metric.label}</p>
          <p className="mt-0.5 truncate text-lg font-semibold tabular-nums leading-tight">{metric.value ?? '—'}</p>
          {metric.detail && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{metric.detail}</p>}
        </div>)}
      </div>
      {metrics.length > 2 && <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${title} details`}
        className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
      </button>}
    </CardContent>
  </Card>
}

function DashboardMetricCard({ title, value, caption, icon, accent, details }: {
  title: string
  value: ReactNode
  caption: string
  icon: ReactNode
  accent: string
  details: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return <Card className={`overflow-hidden border-l-4 ${accent}`}>
    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
      <CardTitle className="text-sm font-medium">{title}</CardTitle>{icon}
    </CardHeader>
    <CardContent className="relative">
      <div className="min-w-0 pr-9">
        <div className="text-xl font-bold tabular-nums">{value}</div>
        <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
        {expanded && <div className="mt-1 space-y-2 border-t pt-3 text-sm">{details}</div>}
      </div>
      <button type="button" onClick={() => setExpanded(current => !current)} aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${title} details`}
        className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
      </button>
    </CardContent>
  </Card>
}

export default function DashboardPage() {
  const { user, hasPermission } = useJWTAuth()
  const { hasFeature, hasAnyFeature } = useFeatureAccess()
  const hasLandlordWorkspace = hasFeature('property_management.landlord')
  const hasAgentWorkspace = hasFeature('property_management.agent')
  const [billingReminder, setBillingReminder] = useState<any>(null)
  const [showBillingPrompt, setShowBillingPrompt] = useState(false)
  const [billingForm, setBillingForm] = useState({ networkProvider: 'MTN', phoneNumber: user?.phone || '', email: user?.email || '', paymentMethod: 'mobile_money', gateway: 'pesapal' })
  const [billingPaymentState, setBillingPaymentState] = useState<'idle' | 'pending' | 'success' | 'failed'>('idle')
  const [billingPollRef, setBillingPollRef] = useState<string | null>(null)
  const [showMoreInsights, setShowMoreInsights] = useState(false)
  const [moduleSnapshots, setModuleSnapshots] = useState<{ property: any; restaurant: any; hr: any; rentals: any; clinic: any; pharmacy: any }>({ property: null, restaurant: null, hr: null, rentals: null, clinic: null, pharmacy: null })
  const [owingDialogOpen, setOwingDialogOpen] = useState(false)
  const [owingCustomers, setOwingCustomers] = useState<OwingCustomer[]>([])
  const [owingLoading, setOwingLoading] = useState(false)
  const [owingError, setOwingError] = useState('')
  const [owingListIncomplete, setOwingListIncomplete] = useState(false)
  const [walletDialogOpen, setWalletDialogOpen] = useState(false)
  const [walletCustomers, setWalletCustomers] = useState<WalletCustomer[]>([])
  const [walletLoading, setWalletLoading] = useState(false)
  const [walletError, setWalletError] = useState('')
  const { toast } = useToast()
  const online = useOnlineStatus()
  const dashboardEnabled = Boolean(user?.tenantId) && hasFeature('dashboard')
  const canViewCustomerWallet = hasFeature('customers.wallet') && hasPermission('canViewCustomerWallet')
  const canViewSalesDashboard = hasAnyFeature(['sales', 'sales.pos', 'sales.orders'])
    && (hasPermission('canViewSale') || hasPermission('canViewReportSalesSummary') || hasPermission('canViewReportSalesDaily'))
  const canViewTopProductsDashboard = hasAnyFeature(['sales', 'sales.pos', 'sales.orders'])
    && hasAnyFeature(['inventory', 'inventory.products'])
    && hasPermission('canViewProduct')
    && (hasPermission('canViewSale') || hasPermission('canViewReportSalesByProduct'))
  const canViewPaymentMethodsDashboard = hasAnyFeature(['sales', 'sales.pos', 'sales.orders'])
    && (hasPermission('canViewSale') || hasPermission('canViewReportSalesSummary'))
  const canViewFinancialDashboard = hasFeature('reports.financial') && hasPermission('canViewReportFinancialProfitLoss')
  const dashboardAccess = {
    sales: canViewSalesDashboard,
    finance: canViewFinancialDashboard,
    expenses: hasPermission('canViewExpense'),
    inventory: hasAnyFeature(['inventory', 'inventory.products']) && hasPermission('canViewProduct'),
    topProducts: canViewTopProductsDashboard,
    paymentMethods: canViewPaymentMethodsDashboard,
    customers: hasPermission('canViewCustomer'),
    wallets: canViewCustomerWallet,
    receivables: hasPermission('canViewReceivable'),
    tax: hasPermission('canViewTax'),
  }
  const scopeKey = [user?.tenantId, user?.id, user?.branchId].join(':')
  const { kpis, salesChart, profitLoss, topProducts, paymentMethods, dailyPerf,
    loading, isOfflineData, error: dashboardError, refresh } = useDashboardData(dashboardEnabled, online, scopeKey, dashboardAccess)

  const canViewProperty = hasAnyFeature(['property_management.landlord', 'property_management.agent']) && hasPermission('canViewPropertyPortfolio')
  const canViewRestaurant = hasFeature('restaurant') && hasPermission('canViewRestaurant')
  const canViewHR = hasFeature('hr') && hasPermission('canViewHR')
  const canViewRentals = hasFeature('rentals') && hasPermission('canViewRental')
  const canViewClinic = hasFeature('clinic_management') && hasPermission('canViewClinic')
  const canViewPharmacy = hasFeature('pharmacy_management') && hasPermission('canViewPharmacy')
  const canViewCustomerBalance = hasPermission('canViewCustomerBalance')
  const dashboardModules = [canViewProperty && (hasAgentWorkspace && !hasLandlordWorkspace ? 'Property Agent' : hasLandlordWorkspace && !hasAgentWorkspace ? 'Landlord' : 'Property Management'), canViewRestaurant && 'Restaurant & Bar', canViewHR && 'HR Management', canViewRentals && 'Rentals', canViewClinic && 'Clinic', canViewPharmacy && 'Pharmacy'].filter(Boolean) as string[]

  const openOwingCustomerList = async () => {
    if (!canViewCustomerBalance || !hasPermission('canViewCustomer')) return
    setOwingDialogOpen(true)
    setOwingError('')
    if (!online) {
      setOwingError('Connect to the internet to load the current customer balances.')
      return
    }
    setOwingLoading(true)
    try {
      const response = await apiFetch('/api/receivables/customers?page=1&limit=10000')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Could not load customers with an amount due.')
      const rows = (Array.isArray(data.customers) ? data.customers : []) as OwingCustomer[]
      setOwingCustomers(rows.filter(customer => Number(customer.balance) > 0.009).sort((a, b) => a.name.localeCompare(b.name)))
      setOwingListIncomplete(Number(data.pagination?.total || 0) > rows.length)
    } catch (error) {
      setOwingError(error instanceof Error ? error.message : 'Could not load customers with an amount due.')
    } finally {
      setOwingLoading(false)
    }
  }

  const openWalletCustomerList = async () => {
    if (!canViewCustomerWallet || !hasPermission('canViewCustomer')) return
    setWalletDialogOpen(true)
    setWalletError('')
    if (!online) {
      setWalletError('Connect to the internet to load current customer wallet balances.')
      return
    }
    setWalletLoading(true)
    try {
      const response = await apiFetch('/api/dashboard/wallet-balances')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || 'Could not load customer wallet balances.')
      setWalletCustomers(Array.isArray(data.rows) ? data.rows : [])
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : 'Could not load customer wallet balances.')
    } finally {
      setWalletLoading(false)
    }
  }
  useEffect(() => {
    let active = true
    setModuleSnapshots({ property: null, restaurant: null, hr: null, rentals: null, clinic: null, pharmacy: null })
    const loadSnapshot = async (key: 'property' | 'restaurant' | 'hr' | 'rentals' | 'clinic' | 'pharmacy', path: string, enabled: boolean) => {
      if (!enabled) return
      try {
        const response = await apiFetch(path)
        const snapshot = response.ok ? await response.json() : null
        if (active && snapshot) setModuleSnapshots(current => ({ ...current, [key]: snapshot }))
      } catch { /* Module summaries should not block the main dashboard. */ }
    }
    void Promise.all([
      loadSnapshot('property', '/api/property-management/overview', canViewProperty),
      loadSnapshot('restaurant', '/api/restaurant/dashboard', canViewRestaurant),
      loadSnapshot('hr', '/api/hr/dashboard', canViewHR),
      loadSnapshot('rentals', '/api/rentals/dashboard/summary', canViewRentals),
      loadSnapshot('clinic', '/api/clinic/dashboard', canViewClinic),
      loadSnapshot('pharmacy', '/api/pharmacy/dashboard', canViewPharmacy),
    ])
    return () => { active = false }
  }, [canViewProperty, canViewRestaurant, canViewHR, canViewRentals, canViewClinic, canViewPharmacy, scopeKey])

  useEffect(() => {
    setBillingForm(current => ({
      ...current,
      phoneNumber: user?.phone || current.phoneNumber,
      email: user?.email || current.email,
    }))
  }, [user?.phone, user?.email])

  useEffect(() => {
    if (dashboardEnabled && (user?.role === 'owner' || hasPermission('canPaySubscriptionInvoice'))) {
      loadBillingReminder()
    }
  }, [dashboardEnabled, user?.role, hasPermission])

  useEffect(() => {
    if (user?.role !== 'owner' && !hasPermission('canPaySubscriptionInvoice')) return
    const billingReference = new URLSearchParams(window.location.search).get('billingRef')
    if (billingReference) {
      setBillingPaymentState('pending')
      setBillingPollRef(billingReference)
      window.history.replaceState({}, document.title, window.location.pathname)
      void pollBillingStatus(billingReference)
    }
  }, [user?.role, hasPermission])

  const loadBillingReminder = async () => {
    try {
      const res = await apiFetch('/api/tenants/me/billing-reminder')
      if (!res.ok) return
      const data = await res.json()
      setBillingReminder(data)
      setShowBillingPrompt(Boolean(!data?.isTrial && !data?.isAnnualPartialPayment && data?.paymentStatus !== 'paid' && (data?.isDueSoon || data?.isGracePeriodActive || data?.isOverdue)))
    } catch {
      setBillingReminder(null)
    }
  }

  const pollBillingStatus = async (reference?: string, attemptsLeft = 24) => {
    if (!reference && !billingPollRef) return

    const activeReference = reference || billingPollRef
    try {
      const res = await apiFetch(`/api/tenants/me/billing-reminder/status?reference=${encodeURIComponent(activeReference || '')}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Unable to check payment status')

      const status = String(data?.payment?.status || data?.status || 'PENDING').toUpperCase()
      if (status === 'COMPLETED') {
        setBillingPaymentState('success')
        setShowBillingPrompt(false)
        setBillingPollRef(null)
        window.dispatchEvent(new Event('subscription-payment-updated'))
        await loadBillingReminder()
        toast({ title: 'Payment completed', description: 'Your subscription payment has been confirmed.' })
        return
      }

      if (status === 'FAILED' || status === 'REVERSED') {
        setBillingPaymentState('failed')
        setBillingPollRef(null)
        toast({ variant: 'destructive', title: 'Payment failed', description: 'The mobile money payment was not completed. Please try again.' })
        return
      }

      if (attemptsLeft > 0) {
        setBillingPaymentState('pending')
        setTimeout(() => pollBillingStatus(activeReference, attemptsLeft - 1), 5000)
        return
      }

      setBillingPaymentState('failed')
      setBillingPollRef(null)
      toast({ variant: 'destructive', title: 'Payment timed out', description: 'The payment request did not complete in time. Please try again.' })
    } catch (error: any) {
      setBillingPaymentState('failed')
      setBillingPollRef(null)
      toast({ variant: 'destructive', title: 'Payment status check failed', description: error.message })
    }
  }

  const confirmBillingPrompt = async () => {
    if (billingForm.gateway === 'pesapal' && (!billingForm.phoneNumber.trim() || !billingForm.email.trim())) {
      toast({ variant: 'destructive', title: 'Payer details required', description: 'Enter both a phone number and email address for Pesapal checkout.' })
      return
    }
    if (billingForm.gateway === 'relworx' && !billingForm.phoneNumber.trim()) {
      toast({ variant: 'destructive', title: 'Phone number required', description: 'Enter the mobile money number with country code.' })
      return
    }

    try {
      setBillingPaymentState('pending')
      const res = await apiFetch('/api/tenants/me/billing-reminder', {
        method: 'POST',
        body: JSON.stringify({
          networkProvider: billingForm.networkProvider,
          phoneNumber: billingForm.phoneNumber,
          paymentMethod: billingForm.paymentMethod,
          gateway: billingForm.gateway,
          email: billingForm.email,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Unable to confirm payment prompt')

      const checkoutUrl = data?.payment?.checkoutUrl || data?.checkoutUrl
      if (billingForm.gateway === 'pesapal') {
        if (!checkoutUrl || !/^https:\/\//i.test(checkoutUrl)) {
          throw new Error('Pesapal did not return a secure checkout link. No payment status polling was started; please retry or contact the JibuSales Support Team.')
        }
        window.location.replace(checkoutUrl)
        return
      }

      if (checkoutUrl) {
        window.location.replace(checkoutUrl)
        return
      }

      const paymentReference = data?.payment?.reference || data?.reference || null
      if (paymentReference) {
        setBillingPollRef(paymentReference)
      }

      const providerStatus = String(data?.payment?.status || data?.status || 'PENDING').toUpperCase()
      if (providerStatus === 'COMPLETED') {
        setBillingPaymentState('success')
        setShowBillingPrompt(false)
        setBillingPollRef(null)
        window.dispatchEvent(new Event('subscription-payment-updated'))
        await loadBillingReminder()
        toast({ title: 'Payment completed', description: `${billingForm.networkProvider} payment confirmed successfully.` })
        return
      }

      setShowBillingPrompt(false)
      if (paymentReference) {
        setTimeout(() => pollBillingStatus(paymentReference, 24), 500)
      }
      toast({ title: 'Payment prompt sent', description: `${billingForm.networkProvider} payment request is ready on ${billingForm.phoneNumber}.` })
    } catch (error: any) {
      setBillingPaymentState('failed')
      toast({ variant: 'destructive', title: 'Payment prompt failed', description: error.message })
    }
  }


  // If dashboard feature itself is not enabled, show upgrade
  if (!hasFeature('dashboard')) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <LayoutDashboard className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold">Feature Not Available</h2>
          <p className="text-muted-foreground">The Dashboard feature is not enabled for your business.</p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    )
  }

  if (!kpis) {
    return (
      <div className="text-center py-12">
        <p role="alert" className="text-muted-foreground">{dashboardError || 'Could not load dashboard data'}</p>
        <button type="button" onClick={() => void refresh()} className="mt-3 inline-flex items-center gap-2 text-sm font-medium">
          <RefreshCw className="h-4 w-4" /> Retry
        </button>
      </div>
    )
  }

  const k = kpis

  const salesChartData = (salesChart?.labels || []).map((label, i) => ({
    name: label,
    revenue: salesChart?.revenue?.[i] || 0,
    expenses: salesChart?.expenses?.[i] || 0,
  }))

  const profitLossData = (profitLoss?.labels || []).map((label, i) => ({
    name: label,
    gross: profitLoss?.grossProfit?.[i] || 0,
    net: profitLoss?.netProfit?.[i] || 0,
  }))

  const formatMethodName = (method: string) => {
    const labels: Record<string, string> = {
      mobile_money: 'MoMo',
      cash: 'Cash',
      card: 'Card',
      bank_transfer: 'Bank',
      cheque: 'Cheque',
      credit: 'Credit',
    }
    if (labels[method]) return labels[method]
    return method.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
  }

  const paymentPieData = paymentMethods.map((m) => ({
    name: formatMethodName(m.method),
    value: m.total,
    count: m.count,
  }))

  const profitMargin = k.revenue > 0 ? ((k.netProfit / k.revenue) * 100).toFixed(1) : '0'
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-7 pb-8">
      <div className="flex flex-col gap-4 border-b border-border/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold sm:text-3xl">Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}{user?.name ? `, ${user.name.split(' ')[0]}` : ''}</h1>
          {isOfflineData && (
            <p className="mt-2 flex items-center gap-1 text-xs text-orange-600"><WifiOff className="h-3 w-3" /> Showing offline data</p>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
          <p className="text-sm text-muted-foreground">{formatDisplayDate(new Date())}</p>
        </div>
      </div>
      {dashboardModules.length > 0 && <div className="flex flex-wrap items-center gap-2" aria-label="Enabled business areas">
        {dashboardModules.map(module => <span key={module} className="rounded-md border border-border/70 bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground">{module}</span>)}
      </div>}
      {dashboardError && <p role="alert" className="text-sm text-amber-700">{dashboardError}</p>}
      {!Object.values(dashboardAccess).some(Boolean) && !hasPermission('canViewCustomer') && !hasPermission('canViewPayable') && !hasPermission('canViewPurchase') && !hasPermission('canViewTax') && !canViewProperty && !canViewRestaurant && !canViewHR && (
        <p className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-600">Your dashboard is ready. Ask your business admin to grant the module viewing permissions for the insights you need.</p>
      )}

      {billingReminder && !billingReminder.isTrial && billingReminder.paymentStatus !== 'paid' && (!billingReminder.isAnnualPartialPayment || billingReminder.isAnnualPartialReminderWindow) && (billingReminder.isPartiallyPaid || billingReminder.isDueSoon || billingReminder.isGracePeriodActive || billingReminder.isOverdue) && (
        <div className={`rounded-xl border p-4 ${billingReminder.isOverdue ? 'border-red-300 bg-red-50 text-red-900' : billingReminder.isTrialActive ? 'border-blue-200 bg-blue-50 text-blue-950' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold">{billingReminder.isTrialActive ? 'Business trial' : billingReminder.isPartiallyPaid ? 'Subscription partially paid' : billingReminder.isOverdue ? 'Subscription payment overdue' : 'Subscription payment reminder'}</p>
              <p className={`text-sm ${billingReminder.isOverdue ? 'text-red-800' : billingReminder.isTrialActive ? 'text-blue-800' : 'text-amber-800'}`}>
                {billingReminder.isTrialActive
                  ? `Your business trial ends in ${billingReminder.daysRemaining} day${billingReminder.daysRemaining === 1 ? '' : 's'} on ${formatDisplayDate(billingReminder.trialEndsAt)}.`
                  : billingReminder.isPartiallyPaid
                  ? `Received ${formatCurrency(billingReminder.paidToDate)} of ${formatCurrency(billingReminder.subscriptionAmount)}. ${formatCurrency(billingReminder.amountDue)} remains${billingReminder.dueDate ? ` by ${formatDisplayDate(billingReminder.dueDate)}` : ''}.`
                  : billingReminder.isOverdue
                  ? `Your subscription has expired. Payment of ${billingReminder.amountDue ? formatCurrency(billingReminder.amountDue) : 'your invoice'} is now overdue. Please settle immediately to continue using your account.`
                  : billingReminder.isGracePeriodActive
                  ? `Your grace period is active. Please settle ${billingReminder.amountDue ? formatCurrency(billingReminder.amountDue) : 'your invoice'} before ${formatDisplayDate(billingReminder.gracePeriodEndsAt)}.`
                  : `Your subscription renews in ${billingReminder.daysRemaining} day${billingReminder.daysRemaining === 1 ? '' : 's'}. Please pay ${billingReminder.amountDue ? formatCurrency(billingReminder.amountDue) : 'your due amount'} before the due date.`}
              </p>
            </div>
            {billingReminder.isTrial ? <div className="flex flex-wrap gap-2">
              <SupportContactLinks compact message="Hello JibuSales Support Team, I would like to discuss upgrading my business account." />
            </div> : <button onClick={() => setShowBillingPrompt(true)} className={`rounded-md px-3 py-2 text-sm font-medium text-white ${billingReminder.isOverdue ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'}`}>Pay now</button>}
          </div>
        </div>
      )}

      {(moduleSnapshots.property || moduleSnapshots.restaurant || moduleSnapshots.hr || moduleSnapshots.rentals || moduleSnapshots.clinic || moduleSnapshots.pharmacy) && <section className="space-y-3" aria-label="Module operations">
        <div className="flex flex-wrap items-end justify-between gap-2 border-l-2 border-primary pl-3">
          <div><h2 className="text-lg font-semibold">Operational performance</h2><p className="text-sm text-muted-foreground">Current activity across your business areas.</p></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {moduleSnapshots.property && <ModuleSnapshotCard
            title={hasAgentWorkspace && !hasLandlordWorkspace ? 'Property Agent Operations' : hasLandlordWorkspace && !hasAgentWorkspace ? 'Landlord Portfolio' : 'Property Management'}
            description="Occupancy, rent roll, and portfolio health."
            accent="border-t-sky-500"
            metrics={[
              ...(hasAgentWorkspace ? [{ label: 'Landlord clients', value: moduleSnapshots.property.landlordClients ?? '—' }] : []),
              { label: hasAgentWorkspace && !hasLandlordWorkspace ? 'Managed properties' : 'Properties', value: hasAgentWorkspace && !hasLandlordWorkspace ? moduleSnapshots.property.managedProperties ?? '—' : moduleSnapshots.property.properties },
              { label: 'Occupied units', value: `${Number(moduleSnapshots.property.occupied || 0).toLocaleString()} / ${Number(moduleSnapshots.property.units || 0).toLocaleString()}` },
              { label: 'Active tenancies', value: moduleSnapshots.property.activeTenancies },
              { label: 'Outstanding rent', value: formatCurrency(moduleSnapshots.property.outstandingRent || 0), detail: `${Number(moduleSnapshots.property.vacant || 0).toLocaleString()} vacant units` },
              ...((hasPermission('canViewPropertyCollections') || hasPermission('canViewPropertyReports')) ? [{ label: 'Collected this month', value: formatCurrency(moduleSnapshots.property.collectedThisMonth || 0), detail: `${Number(moduleSnapshots.property.paymentCount || 0).toLocaleString()} payments` }] : []),
              ...(hasPermission('canViewPropertyReports') ? [{ label: 'Overdue rent', value: formatCurrency(moduleSnapshots.property.arrears || 0) }] : []),
            ]}
          />}
          {moduleSnapshots.restaurant && <ModuleSnapshotCard title="Restaurant & bar" description="Today’s service and live queues." accent="border-t-orange-500" metrics={[
            { label: 'Orders today', value: moduleSnapshots.restaurant.ordersToday },
            { label: 'Open tables', value: moduleSnapshots.restaurant.occupiedTables, detail: `${Number(moduleSnapshots.restaurant.openTables || 0).toLocaleString()} available` },
            { label: 'Kitchen queue', value: moduleSnapshots.restaurant.kitchenOrders },
            { label: 'Bar queue', value: moduleSnapshots.restaurant.barOrders },
            ...(moduleSnapshots.restaurant.todaySales != null ? [{ label: 'Sales today', value: formatCurrency(moduleSnapshots.restaurant.todaySales), detail: `${Number(moduleSnapshots.restaurant.completedCount || 0).toLocaleString()} completed orders` }] : []),
          ]} />}
          {moduleSnapshots.hr && <ModuleSnapshotCard title="People & payroll" description="Workforce, attendance, and approvals." accent="border-t-violet-500" metrics={[
            { label: 'Active employees', value: moduleSnapshots.hr.stats?.activeEmployees },
            { label: 'Present today', value: moduleSnapshots.hr.stats?.employeesPresentToday, detail: `${Number(moduleSnapshots.hr.stats?.employeesAbsentToday || 0).toLocaleString()} absent` },
            { label: 'Salary payable', value: formatCurrency(moduleSnapshots.hr.stats?.salaryPayable || 0) },
            { label: 'Pending approvals', value: Number(moduleSnapshots.hr.stats?.payrollAwaitingApproval || 0) + Number(moduleSnapshots.hr.stats?.leaveRequestsAwaitingApproval || 0), detail: 'Payroll and leave' },
          ]} />}
          {moduleSnapshots.rentals && <ModuleSnapshotCard title="Rental operations" description="Assets, returns, and collections." accent="border-t-emerald-500" metrics={[
            { label: 'Items checked out', value: moduleSnapshots.rentals.itemsOut ?? 0, detail: `${Number(moduleSnapshots.rentals.activeCount || 0).toLocaleString()} active hires` },
            { label: 'Due back today', value: moduleSnapshots.rentals.dueTodayCount ?? 0, detail: `${Number(moduleSnapshots.rentals.reservationCount || 0).toLocaleString()} upcoming reservations` },
            { label: 'Overdue rentals', value: moduleSnapshots.rentals.overdueCount ?? 0, detail: `Outstanding ${formatCurrency(moduleSnapshots.rentals.overdueBalance || 0)}` },
            { label: 'Rental balance due', value: formatCurrency(moduleSnapshots.rentals.outstandingBalance || 0), detail: `${formatCurrency(moduleSnapshots.rentals.depositsHeld || 0)} deposits held` },
            { label: 'Collections this month', value: formatCurrency(moduleSnapshots.rentals.collectionsThisMonth || 0), detail: `${Number(moduleSnapshots.rentals.receiptsThisMonth || 0).toLocaleString()} receipts` },
            { label: 'Returns today', value: moduleSnapshots.rentals.returnsToday ?? 0 },
          ]} />}
          {moduleSnapshots.clinic && <ModuleSnapshotCard title="Clinic activity" description="Care operations at a glance." accent="border-t-rose-500" metrics={[
            { label: 'Patients', value: moduleSnapshots.clinic.patients ?? 0 },
            { label: 'Appointments today', value: moduleSnapshots.clinic.appointmentsToday ?? 0 },
            { label: 'Encounters today', value: moduleSnapshots.clinic.encountersToday ?? 0 },
            { label: 'Open prescriptions', value: moduleSnapshots.clinic.openPrescriptions ?? 0 },
          ]} />}
          {moduleSnapshots.pharmacy && <ModuleSnapshotCard title="Pharmacy activity" description="Medicine availability and fulfillment." accent="border-t-teal-500" metrics={[
            { label: 'Active batches', value: moduleSnapshots.pharmacy.batches ?? 0 },
            { label: 'Medicine units', value: Number(moduleSnapshots.pharmacy.batchUnits || 0).toLocaleString() },
            { label: 'Expiring within 90 days', value: moduleSnapshots.pharmacy.expiringWithin90Days ?? 0 },
            { label: 'Prescriptions to dispense', value: moduleSnapshots.pharmacy.prescriptionsToDispense ?? 0 },
            { label: 'Dispensed today', value: moduleSnapshots.pharmacy.dispensedToday ?? 0 },
          ]} />}
        </div>
      </section>}

      {/* KPI Cards Row 1 — only show for enabled features */}
      <section aria-label="Business performance" className="space-y-3">
      <div><h2 className="text-lg font-semibold">Business performance</h2><p className="text-sm text-muted-foreground">Key financial and trading indicators for this month.</p></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {hasFeature('sales') && canViewSalesDashboard && <DashboardMetricCard title="Revenue" value={formatCurrency(k.revenue)}
          caption={k.revenueChange == null ? 'This month' : `${Math.abs(k.revenueChange)}% ${k.revenueChange >= 0 ? 'up' : 'down'} vs last month`}
          icon={<DollarSign className="size-4 text-blue-500" />} accent="border-l-blue-500" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Revenue this month</span><span className="font-medium tabular-nums">{formatCurrency(k.revenue)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Discounts given</span><span className="font-medium tabular-nums">{formatCurrency(k.totalDiscount || 0)}</span></div>
          </>} />}

        {hasFeature('accounting') && canViewFinancialDashboard && <DashboardMetricCard title="Net Profit" value={<span className={k.netProfit >= 0 ? 'text-green-700' : 'text-red-600'}>{formatCurrency(k.netProfit)}</span>}
          caption={`${profitMargin}% margin`} icon={<PiggyBank className="size-4 text-green-600" />} accent="border-l-green-500" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Gross profit</span><span className="font-medium tabular-nums">{formatCurrency(k.grossProfit)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Operating expenses</span><span className="font-medium tabular-nums">{formatCurrency(k.expenses)}</span></div>
          </>} />}

        {hasFeature('sales') && canViewSalesDashboard && <DashboardMetricCard title="Sales" value={Number(k.salesCount || 0).toLocaleString()}
          caption="Transactions this month" icon={<ShoppingCart className="size-4 text-purple-600" />} accent="border-l-purple-500" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Average sale</span><span className="font-medium tabular-nums">{Number(k.salesCount) > 0 ? formatCurrency(Number(k.revenue || 0) / Number(k.salesCount)) : formatCurrency(0)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Revenue</span><span className="font-medium tabular-nums">{formatCurrency(k.revenue)}</span></div>
          </>} />}

        {hasFeature('settings.taxes') && hasPermission('canViewTax') && <DashboardMetricCard title="Tax Collected" value={formatCurrency(k.taxCollected)}
          caption="VAT and other sales taxes this month" icon={<Receipt className="size-4 text-orange-500" />} accent="border-l-orange-500" details={<div className="flex justify-between gap-3"><span className="text-muted-foreground">Tax collected this month</span><span className="font-medium tabular-nums">{formatCurrency(k.taxCollected)}</span></div>} />}
      </div>

      {/* KPI Cards Row 2 — only show for enabled features */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {hasFeature('accounting') && canViewFinancialDashboard && <DashboardMetricCard title="Gross Profit" value={formatCurrency(k.grossProfit)}
          caption="Revenue less cost of sales" icon={<Banknote className="size-4 text-muted-foreground" />} accent="border-l-slate-400" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Revenue</span><span className="font-medium tabular-nums">{formatCurrency(k.revenue)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Cost of sales</span><span className="font-medium tabular-nums">{formatCurrency(k.cogs)}</span></div>
          </>} />}

        {hasFeature('accounting') && canViewFinancialDashboard && <DashboardMetricCard title="Cost of Sales (COGS)" value={formatCurrency(k.cogs)}
          caption="Inventory cost recognized on sales" icon={<ShoppingCart className="size-4 text-amber-600" />} accent="border-l-amber-500" details={<div className="flex justify-between gap-3"><span className="text-muted-foreground">Gross profit after cost of sales</span><span className="font-medium tabular-nums">{formatCurrency(k.grossProfit)}</span></div>} />}

        {hasFeature('expenses') && hasPermission('canViewExpense') && <DashboardMetricCard title="Operating Expenses" value={formatCurrency(k.expenses)}
          caption="Running costs, excluding cost of sales" icon={<CreditCard className="size-4 text-muted-foreground" />} accent="border-l-slate-400" details={<div className="flex justify-between gap-3"><span className="text-muted-foreground">Operating expenses this month</span><span className="font-medium tabular-nums">{formatCurrency(k.expenses)}</span></div>} />}

        {hasFeature('receivables') && hasPermission('canViewReceivable') && <DashboardMetricCard title="Receivables" value={k.receivablesOutstanding == null ? 'Unavailable offline' : formatCurrency(k.receivablesOutstanding)}
          caption={k.receivablesCount == null ? 'Connect to refresh' : `${Number(k.receivablesCount).toLocaleString()} customers with balances due`}
          icon={<DollarSign className="size-4 text-muted-foreground" />} accent="border-l-indigo-500" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Amount due</span><span className="font-medium tabular-nums">{formatCurrency(k.receivablesOutstanding)}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Customers owing</span><span className="font-medium tabular-nums">{Number(k.receivablesCount || 0).toLocaleString()}</span></div>
          </>} />}

        {canViewCustomerWallet && <DashboardMetricCard title="Customer Wallet Funds" value={k.customerWalletFunds == null ? '—' : formatCurrency(k.customerWalletFunds)}
          caption="Funds currently held on behalf of customers" icon={<WalletCards className="size-4 text-fuchsia-700 dark:text-fuchsia-300" />} accent="border-l-fuchsia-600" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Customer balances</span>{hasPermission('canViewCustomer')
              ? <button type="button" onClick={() => void openWalletCustomerList()} aria-label={`View wallet balances for ${Number(k.customerWalletCustomerCount || 0).toLocaleString()} customers`} className="rounded-sm font-semibold tabular-nums text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{Number(k.customerWalletCustomerCount || 0).toLocaleString()}</button>
              : <span className="font-medium tabular-nums">{Number(k.customerWalletCustomerCount || 0).toLocaleString()}</span>}</div>
          </>} />}

        {hasFeature('inventory') && hasPermission('canViewProduct') && <DashboardMetricCard title="Inventory items" value={k.productCount == null ? '—' : Number(k.productCount).toLocaleString()}
          caption={k.lowStockCount == null ? 'Stock alerts unavailable' : `${Number(k.lowStockCount).toLocaleString()} low-stock alerts`}
          icon={<Package className="size-4 text-cyan-600" />} accent="border-l-cyan-500" details={<>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Low-stock alerts</span><span className="font-medium tabular-nums">{Number(k.lowStockCount || 0).toLocaleString()}</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Expiring soon</span><span className="font-medium tabular-nums">{Number(k.expiringCount || 0).toLocaleString()}</span></div>
          </>} />}

        {hasFeature('customers') && hasPermission('canViewCustomer') && <DashboardMetricCard title="Customers" value={k.customerCount == null ? '—' : Number(k.customerCount).toLocaleString()}
          caption="Active customer records" icon={<Users className="size-4 text-muted-foreground" />} accent="border-l-slate-400" details={
            k.customerWithBalanceCount != null ? <div className="space-y-1">
              <button type="button" onClick={() => void openOwingCustomerList()} aria-label={`View ${Number(k.customerWithBalanceCount).toLocaleString()} customers with an amount due`}
                className="flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span>Customers with amount due</span><span className="font-semibold tabular-nums">{Number(k.customerWithBalanceCount).toLocaleString()}</span>
              </button>
              <div className="flex justify-between gap-3 px-2 text-muted-foreground"><span>Customers without amount due</span><span className="font-medium tabular-nums">{Number(k.customerWithoutBalanceCount || 0).toLocaleString()}</span></div>
            </div> : <p className="text-xs text-muted-foreground">Customer balance details are restricted for this account.</p>
          } />}
      </div>
      </section>

      {/* Daily Performance Chart */}
      {(hasFeature('sales') && canViewSalesDashboard || hasFeature('accounting') && canViewFinancialDashboard) && dailyPerf && (
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-blue-500" /> Daily Performance</CardTitle>
              <CardDescription>Daily business activity — {formatDisplayDate(new Date())}</CardDescription>
            </div>
            {dailyPerf.summary.bestDay && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <div className="flex items-center gap-1 text-green-600">
                  <Award className="h-3 w-3" />
                  Best: Day {dailyPerf.summary.bestDay.day} ({formatCurrency(dailyPerf.summary.bestDay.revenue)})
                </div>
                {dailyPerf.summary.worstDay && (
                  <div className="flex items-center gap-1 text-red-500">
                    <TrendDown className="h-3 w-3" />
                    Low: Day {dailyPerf.summary.worstDay.day} ({formatCurrency(dailyPerf.summary.worstDay.revenue)})
                  </div>
                )}
                <div className="text-muted-foreground">Avg: {formatCurrency(dailyPerf.summary.avgDailyRevenue)}</div>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={dailyPerf.data}>
              <defs>
                <linearGradient id="colorRevBar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563eb" stopOpacity={0.8} />
                  <stop offset="95%" stopColor="#2563eb" stopOpacity={0.4} />
                </linearGradient>
                <linearGradient id="colorProfitBar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#16a34a" stopOpacity={0.8} />
                  <stop offset="95%" stopColor="#16a34a" stopOpacity={0.4} />
                </linearGradient>
              </defs>
              <CartesianGrid {...chartGrid} />
              <XAxis dataKey="label" tick={{ ...chartAxisTick, fontSize: 11 }} axisLine={chartAxisLine} tickLine={chartAxisLine} />
              <YAxis tick={{ ...chartAxisTick, fontSize: 11 }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} axisLine={chartAxisLine} tickLine={chartAxisLine} />
              <Tooltip
                formatter={(value: number, name: string) => [formatCurrency(value), name === 'revenue' ? 'Revenue' : name === 'profit' ? 'Net Profit' : name]}
                labelFormatter={(label) => `Day ${label}`}
                contentStyle={{ ...chartTooltip.contentStyle, fontSize: 13 }} labelStyle={chartTooltip.labelStyle} itemStyle={chartTooltip.itemStyle}
              />
            {canViewSalesDashboard && <Bar dataKey="revenue" fill="url(#colorRevBar)" radius={[3, 3, 0, 0]} name="revenue" />}
              {canViewFinancialDashboard && <Bar dataKey="profit" fill="url(#colorProfitBar)" radius={[3, 3, 0, 0]} name="profit" />}
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
      )}

      {(canViewSalesDashboard || canViewFinancialDashboard || hasFeature('sales') && hasPermission('canViewSale')) && <div className="flex justify-center pt-1">
        <button type="button" onClick={() => setShowMoreInsights(value => !value)} aria-expanded={showMoreInsights}
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium shadow-sm transition-colors hover:border-primary/40 hover:bg-muted/60">
          {showMoreInsights ? <>Show fewer insights <ChevronUp className="h-4 w-4" /></> : <>Explore more insights <ChevronDown className="h-4 w-4" /></>}
        </button>
      </div>}

      {showMoreInsights && <div className="space-y-4">
      {/* Charts Row — only show for enabled features */}
      {(canViewSalesDashboard || canViewFinancialDashboard) && <section className="space-y-3" aria-label="Financial trends"><div className="border-l-2 border-primary pl-3"><h2 className="text-lg font-semibold">Trends &amp; mix</h2><p className="text-sm text-muted-foreground">Recent performance and how customers are paying.</p></div><div className="grid gap-4 xl:grid-cols-2">
        {/* Revenue vs Operating Expenses Chart */}
        {hasFeature('sales') && (canViewSalesDashboard || hasPermission('canViewExpense')) && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Revenue vs Operating Expenses</CardTitle>
            <CardDescription>12-month trend</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={salesChartData}>
                <CartesianGrid {...chartGrid} />
                <XAxis dataKey="name" tick={{ ...chartAxisTick, fontSize: 12 }} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                <YAxis tick={{ ...chartAxisTick, fontSize: 12 }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                <Tooltip {...chartTooltip} formatter={(value: number) => formatCurrency(value)} />
                {canViewSalesDashboard && <Line type="monotone" dataKey="revenue" stroke="#2563eb" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} name="Revenue" />}
                {hasPermission('canViewExpense') && <Line type="monotone" dataKey="expenses" stroke="#ef4444" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} strokeDasharray="7 7" name="Operating Expenses" />}
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        )}

        {/* Profit & Loss Chart */}
        {hasFeature('accounting') && canViewFinancialDashboard && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Profit & Loss</CardTitle>
            <CardDescription>Gross vs Net profit (6 months)</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={profitLossData}>
                <CartesianGrid {...chartGrid} />
                <XAxis dataKey="name" tick={{ ...chartAxisTick, fontSize: 12 }} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                <YAxis tick={{ ...chartAxisTick, fontSize: 12 }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                <Tooltip {...chartTooltip} formatter={(value: number) => formatCurrency(value)} />
                <Line type="monotone" dataKey="gross" stroke="#16a34a" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} name="Gross Profit" />
                <Line type="monotone" dataKey="net" stroke="#2563eb" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} strokeDasharray="8 8" name="Net Profit" />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        )}
      </div></section>}

      {/* Bottom Row — only show for enabled features */}
      {(canViewTopProductsDashboard || canViewPaymentMethodsDashboard) && <div className="grid gap-4 xl:grid-cols-2">
        {/* Top Products */}
        {canViewTopProductsDashboard && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Top Selling Products</CardTitle>
            <CardDescription>By revenue this month</CardDescription>
          </CardHeader>
          <CardContent>
            {topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">No sales data yet</p>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={topProducts} layout="vertical">
                  <CartesianGrid {...chartGrid} />
                  <XAxis type="number" tick={{ ...chartAxisTick, fontSize: 12 }} tickFormatter={(v) => formatCurrency(v)} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                  <YAxis type="category" dataKey="name" tick={{ ...chartAxisTick, fontSize: 11 }} width={100} axisLine={chartAxisLine} tickLine={chartAxisLine} />
                  <Tooltip {...chartTooltip} formatter={(value: number) => formatCurrency(value)} />
                  <Bar dataKey="revenue" fill="#2563eb" radius={[0, 4, 4, 0]} name="Revenue" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        )}

        {/* Payment Methods Pie */}
        {canViewPaymentMethodsDashboard && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Payment Methods</CardTitle>
            <CardDescription>This month's breakdown</CardDescription>
          </CardHeader>
          <CardContent>
            {paymentPieData.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">No payment data</p>
            ) : (
              <ResponsiveContainer width="100%" height={320}>
                <PieChart>
                  <Pie data={paymentPieData} cx="50%" cy="45%" innerRadius={55} outerRadius={95} paddingAngle={3} dataKey="value">
                    {paymentPieData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip {...chartTooltip} formatter={(value: number) => formatCurrency(value)} contentStyle={{ ...chartTooltip.contentStyle, borderRadius: 8, fontSize: 13 }} />
                  <Legend verticalAlign="bottom" height={36} formatter={(value: string, entry: any) => <span style={{ color: entry.color, fontSize: 13, fontWeight: 600 }}>{value}</span>} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        )}
      </div>}
      </div>}

      {showBillingPrompt && billingReminder && !billingReminder.isTrial && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Pay subscription</h2>
              <button onClick={() => setShowBillingPrompt(false)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100">✕</button>
            </div>

            {billingPaymentState === 'pending' ? (
              <div className="space-y-4 text-center">
                <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
                <div>
                  <p className="text-lg font-semibold text-slate-900">{billingForm.gateway === 'pesapal' ? 'Opening Pesapal checkout' : 'Waiting for payment approval'}</p>
                  <p className="text-sm text-slate-600">{billingForm.gateway === 'pesapal' ? 'Connecting you to Pesapal to complete your payment.' : 'Waiting for the payment provider to confirm your subscription payment.'}</p>
                </div>
              </div>
            ) : billingPaymentState === 'success' ? (
              <div className="space-y-4 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-xl text-green-600">✓</div>
                <div>
                  <p className="text-lg font-semibold text-slate-900">Payment completed</p>
                  <p className="text-sm text-slate-600">Your subscription has been confirmed and your account is up to date.</p>
                </div>
                <button onClick={() => setBillingPaymentState('idle')} className="w-full rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700">Close</button>
              </div>
            ) : billingPaymentState === 'failed' ? (
              <div className="space-y-4 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-xl text-red-600">!</div>
                <div>
                  <p className="text-lg font-semibold text-slate-900">Payment failed</p>
                  <p className="text-sm text-slate-600">The checkout could not be opened or payment was not confirmed. Please retry or contact the JibuSales Support Team.</p>
                </div>
                <SupportContactLinks compact message="Hello JibuSales Support Team, I need help with my subscription payment." className="justify-center" />
                <button onClick={() => setBillingPaymentState('idle')} className="w-full rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">Try again</button>
              </div>
            ) : (
              <div className="space-y-4">
                {billingForm.gateway === 'pesapal' ? (
                  <div className="space-y-4">
                    <div>
                      <label className="mb-1 block text-sm font-medium">Payment provider</label>
                      <select
                        value={billingForm.gateway}
                        onChange={(e) => setBillingForm({ ...billingForm, gateway: e.target.value, paymentMethod: 'mobile_money' })}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="pesapal">Pesapal (Mobile Money or Card)</option>
                        <option value="relworx">Relworx Mobile Money</option>
                      </select>
                    </div>
                    <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                      <p className="font-medium">Amount due</p>
                      <p>{billingReminder.amountDue ? formatCurrency(billingReminder.amountDue) : 'Your subscription amount'}</p>
                      <p className="mt-1 text-xs">The amount is calculated from your subscription invoice and sent securely to Pesapal.</p>
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium">Payment method</label>
                      <select value={billingForm.paymentMethod} onChange={event => setBillingForm({ ...billingForm, paymentMethod: event.target.value })} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                        <option value="mobile_money">Mobile Money</option>
                        <option value="card">Card</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium">Payer phone number</label>
                      <input type="tel" required value={billingForm.phoneNumber} onChange={event => setBillingForm({ ...billingForm, phoneNumber: event.target.value })} placeholder="+256700000000" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium">Payer email</label>
                      <input type="email" required value={billingForm.email} onChange={event => setBillingForm({ ...billingForm, email: event.target.value })} placeholder="name@example.com" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
                    </div>
                    <button
                      onClick={confirmBillingPrompt}
                      disabled={!billingForm.phoneNumber.trim() || !billingForm.email.trim()}
                      className="w-full rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Continue to Pesapal checkout
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <label className="mb-1 block text-sm font-medium">Payment provider</label>
                      <select
                        value={billingForm.gateway}
                        onChange={(e) => setBillingForm({ ...billingForm, gateway: e.target.value, paymentMethod: 'mobile_money' })}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="pesapal">Pesapal (Mobile Money or Card)</option>
                        <option value="relworx">Relworx Mobile Money</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">Network provider</label>
                      <select
                        value={billingForm.networkProvider}
                        onChange={(e) => setBillingForm({ ...billingForm, networkProvider: e.target.value })}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="MTN">MTN</option>
                        <option value="Airtel">Airtel</option>
                        <option value="MPS">MPS</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">Phone number with country code</label>
                      <input
                        type="tel"
                        value={billingForm.phoneNumber}
                        onChange={(e) => setBillingForm({ ...billingForm, phoneNumber: e.target.value })}
                        placeholder="+256700000000"
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">Payment method</label>
                      <select
                        value={billingForm.paymentMethod}
                        onChange={(e) => setBillingForm({ ...billingForm, paymentMethod: e.target.value })}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <option value="mobile_money">Mobile Money</option>
                      </select>
                    </div>

                    <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                      <p className="font-medium">Amount due</p>
                      <p>{billingReminder.amountDue ? formatCurrency(billingReminder.amountDue) : 'Your subscription amount'}</p>
                    </div>

                    <button onClick={confirmBillingPrompt} className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">Send payment prompt</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <Dialog open={owingDialogOpen} onOpenChange={setOwingDialogOpen}>
        <DialogContent className="max-w-xl gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle>Customers with amount due</DialogTitle>
            <DialogDescription>{Number(k.customerWithBalanceCount || 0).toLocaleString()} customers have a positive receivable balance.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[min(60vh,34rem)] overflow-y-auto">
            {owingLoading ? <p role="status" className="px-5 py-10 text-center text-sm text-muted-foreground">Loading customer balances…</p>
              : owingError ? <div className="space-y-3 px-5 py-10 text-center"><p role="alert" className="text-sm text-destructive">{owingError}</p><button type="button" onClick={() => void openOwingCustomerList()} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">Retry</button></div>
              : owingCustomers.length === 0 ? <p className="px-5 py-10 text-center text-sm text-muted-foreground">No customers currently have an amount due.</p>
              : <div className="divide-y">
                {owingCustomers.map(customer => <div key={customer.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{customer.name}</p><p className="mt-0.5 truncate text-xs text-muted-foreground">{customer.phone || customer.maskedPhone || 'Phone not provided'}</p></div>
                  <div className="shrink-0 text-right"><p className="text-[11px] text-muted-foreground">Amount due</p><p className="text-sm font-semibold tabular-nums text-red-700 dark:text-red-300">{formatCurrency(Number(customer.balance || 0))}</p></div>
                </div>)}
                {owingListIncomplete && <p role="status" className="px-5 py-3 text-xs text-amber-800 dark:text-amber-200">Showing customers from the first 10,000 records. Additional customer balances may not appear in this list.</p>}
              </div>}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={walletDialogOpen} onOpenChange={setWalletDialogOpen}>
        <DialogContent className="max-w-xl gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle>Customer wallet balances</DialogTitle>
            <DialogDescription>{Number(k.customerWalletCustomerCount || 0).toLocaleString()} customers have funds held in active wallets.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[min(60vh,34rem)] overflow-y-auto">
            {walletLoading ? <p role="status" className="px-5 py-10 text-center text-sm text-muted-foreground">Loading wallet balances…</p>
              : walletError ? <div className="space-y-3 px-5 py-10 text-center"><p role="alert" className="text-sm text-destructive">{walletError}</p><button type="button" onClick={() => void openWalletCustomerList()} className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">Retry</button></div>
              : walletCustomers.length === 0 ? <p className="px-5 py-10 text-center text-sm text-muted-foreground">No active customer wallets currently have funds.</p>
              : <div className="divide-y">
                {walletCustomers.map(customer => <div key={customer.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{customer.name}</p>{customer.branch && <p className="mt-0.5 truncate text-xs text-muted-foreground">{customer.branch}</p>}</div>
                  <div className="shrink-0 text-right"><p className="text-[11px] text-muted-foreground">Wallet funds</p><p className="text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{formatCurrency(Number(customer.balance || 0))}</p></div>
                </div>)}
              </div>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
