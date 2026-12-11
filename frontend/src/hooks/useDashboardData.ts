import { useCallback, useEffect, useRef, useState } from 'react'
import { dashboardApi, type DashboardKpis, type SalesChartData, type ProfitLossData, type TopProduct, type PaymentMethodData, type DailyPerformanceData } from '@/lib/api'
import { getLocalDashboardKpis, getLocalDashboardCharts } from '@/db/hybrid'
import { getSyncStatus, onSyncStatusChange } from '@/db/sync'

export interface DashboardDataAccess {
  sales: boolean
  revenue?: boolean
  finance: boolean
  expenses: boolean
  inventory: boolean
  topProducts?: boolean
  paymentMethods?: boolean
  customers: boolean
  wallets: boolean
  receivables: boolean
  payables?: boolean
  propertyCollections?: boolean
  tax: boolean
}

function maskKpis(value: DashboardKpis, access: DashboardDataAccess): DashboardKpis {
  return {
    ...value,
    revenue: (access.revenue ?? (access.sales || access.finance)) ? value.revenue : null,
    revenueChange: (access.revenue ?? (access.sales || access.finance)) ? value.revenueChange : null,
    salesCount: access.sales ? value.salesCount : null,
    taxCollected: access.tax ? value.taxCollected : null,
    totalDiscount: access.sales ? value.totalDiscount : null,
    purchases: null,
    expenses: access.expenses || access.finance ? value.expenses : null,
    cogs: access.finance ? value.cogs : null,
    grossProfit: access.finance ? value.grossProfit : null,
    netProfit: access.finance ? value.netProfit : null,
    productCount: access.inventory ? value.productCount : null,
    lowStockCount: access.inventory ? value.lowStockCount : null,
    expiringCount: access.inventory ? value.expiringCount : null,
    customerCount: access.customers ? value.customerCount : null,
    customerWithBalanceCount: access.customers ? value.customerWithBalanceCount : null,
    customerWithoutBalanceCount: access.customers ? value.customerWithoutBalanceCount : null,
    customerWalletFunds: access.wallets ? value.customerWalletFunds : null,
    customerWalletCustomerCount: access.wallets ? value.customerWalletCustomerCount : null,
    receivablesOutstanding: access.receivables ? value.receivablesOutstanding : null,
    receivablesCount: access.receivables ? value.receivablesCount : null,
    payablesOutstanding: access.payables ? value.payablesOutstanding : null,
    supplierPayablesOutstanding: access.payables ? value.supplierPayablesOutstanding : null,
    propertyOwnerPayablesOutstanding: access.payables ? value.propertyOwnerPayablesOutstanding : null,
    propertyRentOutstanding: access.receivables ? value.propertyRentOutstanding : null,
    propertyRentTenantCount: access.receivables ? value.propertyRentTenantCount : null,
    propertyRentCollected: access.payables || access.receivables || access.propertyCollections ? value.propertyRentCollected : null,
    propertyRentIncome: access.receivables ? value.propertyRentIncome : null,
  }
}

export function useDashboardData(enabled: boolean, online: boolean, scopeKey: string, access: DashboardDataAccess = {
  sales: true, finance: true, expenses: true, inventory: true, customers: true, wallets: true, receivables: true, tax: true,
}) {
  const [kpis, setKpis] = useState<DashboardKpis | null>(null)
  const [salesChart, setSalesChart] = useState<SalesChartData | null>(null)
  const [profitLoss, setProfitLoss] = useState<ProfitLossData | null>(null)
  const [topProducts, setTopProducts] = useState<TopProduct[]>([])
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodData[]>([])
  const [dailyPerf, setDailyPerf] = useState<DailyPerformanceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [isOfflineData, setIsOfflineData] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const lastStarted = useRef(0)

  const refresh = useCallback(async () => {
    if (!enabled) return
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    lastStarted.current = Date.now()
    const current = () => activeRequest.current === controller && !controller.signal.aborted
    setRefreshing(true)
    setError(null)

    if (!online) {
      try {
        const [localKpis, charts] = await Promise.all([getLocalDashboardKpis(), getLocalDashboardCharts()])
        if (!current()) return
        setKpis(maskKpis(localKpis, access))
        setSalesChart({
          labels: charts.salesChart.labels,
          revenue: (access.revenue ?? (access.sales || access.finance)) ? charts.salesChart.revenue : [],
          expenses: access.expenses || access.finance ? charts.salesChart.expenses : [],
        })
        setProfitLoss(access.finance ? charts.profitLoss : null)
        setTopProducts((access.topProducts ?? (access.sales && access.inventory)) ? charts.topProducts : [])
        setPaymentMethods((access.paymentMethods ?? access.sales) ? charts.paymentMethods : [])
        setDailyPerf(null)
        setIsOfflineData(true)
      } catch {
        if (current()) setError('Could not load offline dashboard data.')
      } finally {
        if (current()) { setLoading(false); setRefreshing(false) }
      }
      return
    }

    // Each response updates only its own section. A failed chart must not replace verified balances.
    const kpiRequest = dashboardApi.getKpis(controller.signal).then((value) => {
      if (!current()) return
      setKpis(maskKpis(value, access))
      setIsOfflineData(false)
    }).catch(() => {
      if (current()) setError('Could not refresh dashboard totals. Please retry.')
    }).finally(() => {
      if (current()) setLoading(false)
    })
    const section = <T,>(request: Promise<T>, update: (value: T) => void) => request.then((value) => {
      if (current()) update(value)
    }).catch(() => undefined)
    await Promise.allSettled([
      kpiRequest,
      ...(access.sales || access.revenue || access.expenses || access.finance ? [section(dashboardApi.getSalesChart(controller.signal), setSalesChart)] : []),
      ...(access.finance ? [section(dashboardApi.getProfitLoss(controller.signal), setProfitLoss)] : []),
      ...((access.topProducts ?? (access.sales && access.inventory)) ? [section(dashboardApi.getTopProducts(controller.signal), setTopProducts)] : []),
      ...((access.paymentMethods ?? access.sales) ? [section(dashboardApi.getPaymentMethods(controller.signal), setPaymentMethods)] : []),
      ...((access.revenue ?? (access.sales || access.finance)) ? [section(dashboardApi.getDailyPerformance(controller.signal), setDailyPerf)] : []),
    ])
    if (current()) setRefreshing(false)
  }, [enabled, online, scopeKey, access.sales, access.revenue, access.finance, access.expenses, access.inventory, access.topProducts, access.paymentMethods, access.customers, access.wallets, access.receivables, access.payables, access.tax])

  useEffect(() => {
    setKpis(null)
    setSalesChart(null)
    setProfitLoss(null)
    setTopProducts([])
    setPaymentMethods([])
    setDailyPerf(null)
    setLoading(enabled)
    setError(null)
    setIsOfflineData(false)
    return () => activeRequest.current?.abort()
  }, [scopeKey, enabled])

  useEffect(() => {
    if (!enabled) { setLoading(false); return }
    void refresh()
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'hidden' && Date.now() - lastStarted.current > 1000) void refresh()
    }
    let previousSyncStatus = getSyncStatus()
    const unsubscribe = onSyncStatusChange((status) => {
      if (status === 'idle' && previousSyncStatus === 'syncing') void refresh()
      previousSyncStatus = status
    })
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      activeRequest.current?.abort()
      unsubscribe()
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [enabled, refresh])

  return { kpis, salesChart, profitLoss, topProducts, paymentMethods, dailyPerf,
    loading, refreshing, isOfflineData, error, refresh }
}
