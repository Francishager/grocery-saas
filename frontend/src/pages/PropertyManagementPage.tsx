import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Building2, Users, Home, Wallet, Search, Plus, RefreshCw, ReceiptText, FileText, Printer, X, AlertTriangle, CalendarDays, Pencil, MoreHorizontal, Phone, MessageCircle, Wrench, Paperclip, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { apiFetch } from '@/lib/api'
import { getTenantCurrency } from '@/lib/utils'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { appNotify, appConfirm } from '@/lib/appFeedback'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Textarea } from '@/components/ui/textarea'
import { AIWritingAssist } from '@/components/AIWritingAssist'
import { RichTextArea } from '@/components/RichTextArea'
import { hasPropertyPermission } from '@/lib/propertyPermissions'
import { sortAlphabetically } from '@/lib/sorting'

type Owner = { id: string; name: string; phone?: string | null; email?: string | null; address?: string | null; isActive?: boolean; _count?: { properties: number } }
type Unit = { id: string; unitCode: string; unitType?: string; propertyType?: string; areaSize?: number | string | null; areaUnit?: string | null; frontage?: number | string | null; depth?: number | string | null; dimensionUnit?: string | null; plotNumber?: string | null; blockNumber?: string | null; titleReference?: string | null; landTenure?: string | null; rentAmount: number | string; acquisitionCost?: number | string; currency: string; status: string; currentBalance?: number; propertyId: string }
type Property = { id: string; name: string; address: string; city?: string | null; propertyType: string; ownerId?: string | null; owner?: Owner | null; managementFeeType?: string | null; managementFeeValue?: number | string | null; units: Unit[] }
type Tenancy = { id: string; customerId?: string | null; tenantName: string; phone?: string | null; alternatePhone?: string | null; email?: string | null; nationalId?: string | null; maritalStatus?: string | null; spouseNames?: string | null; childrenCount?: number | null; householdSize?: number | null; placeOfOrigin?: string | null; agreementRef?: string | null; agreementNotes?: string | null; startDate: string; endDate?: string | null; rentAmount: number | string; advanceMonthsRequired?: number | null; depositMonthsRequired?: number | null; depositRequired?: number | string; depositHeld?: number | string; lateFeeType?: string | null; lateFeeValue?: number | string; lateFeeGraceDays?: number; currency: string; status: string; balance: number; currentRentBalance?: number; arrearsBalance?: number; arrearsMonths?: number; unpaidRentMonths?: number; rentAdvanceBalance?: number; writtenOffBalance?: number; hasRentHistory?: boolean; hasRecordedRentPayment?: boolean; overdueBalance: number; arrearsAging?: RentAging; charges?: RentPeriod[]; unit: Unit & { property: Property } }
type RentAging = { notDue: number; days1To30: number; days31To60: number; days61To90: number; over90Days: number; overdueTotal: number }
type Overview = { properties: number; managedProperties?: number; landlordClients?: number; units: number; occupied: number; vacant: number; activeTenancies: number; monthlyRentRoll: number; outstandingRent: number; arrears: number; collectedThisMonth: number | null; paymentCount: number | null; recentPayments?: any[] }
type Statement = { tenancy: Tenancy; entries: any[]; closingBalance: number }
type RentPeriod = { id: string; period: string; dueDate: string; description: string; amount: number; amountPaid: number; status: string; writtenOffAmount?: number; writtenOffAt?: string | null; writeOffReason?: string | null; lockedByActivePlan: boolean }
type RentPeriodsTarget = { tenancy: { id: string; tenantName: string; currency: string; unit: { unitCode: string; property: { name: string } } }; periods: RentPeriod[] }
type Report = { summary: Record<string, number>; arrears: any[]; collections: any[]; ownerPayouts?: any[] }
type PaymentAccount = { id: string; name: string; type: string; paymentMethod: string }
const RENT_PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'safe', label: 'Safe' },
  { value: 'mobile_money', label: 'Mobile Money' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'card', label: 'Card' },
  { value: 'cheque', label: 'Cheque' },
]

function formatRentPeriods(periods?: string[]) {
  return [...new Set(periods || [])].sort().map(period => {
    const [year, month] = period.split('-').map(Number)
    return Number.isInteger(year) && month >= 1 && month <= 12
      ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : period
  }).join(', ')
}

function TenancyAgreementNotesField({ defaultValue }: { defaultValue?: string | null }) {
  const [value, setValue] = useState(defaultValue || '')
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><label htmlFor="tenancy-agreement-notes" className="text-sm">Agreement notes</label><AIWritingAssist module="general" field="tenancy agreement notes" onUse={setValue} /></div>
    <RichTextArea id="tenancy-agreement-notes" value={value} onChange={setValue} maxLength={5000} placeholder="Add tenancy terms or notes…" />
    <input type="hidden" name="agreementNotes" value={value} />
  </div>
}

function MoveInTermsFields({ monthlyRent, currency = getTenantCurrency() }: { monthlyRent: number; currency?: string }) {
  const { user } = useJWTAuth()
  const canConfigureLateFees = user?.permissions?.includes('*') || ['canCreateRentLateFee', 'canEditRentLateFee', 'canDeleteRentLateFee'].some(k => user?.permissions?.includes(k))
  const [rentAmount, setRentAmount] = useState(String(monthlyRent || ''))
  const [advanceMonths, setAdvanceMonths] = useState('3')
  const [depositMonths, setDepositMonths] = useState('1')
  const rent = Number(rentAmount) || 0
  const depositAmount = Math.round(rent * (Number(depositMonths) || 0) * 100) / 100
  return <>
  <section className="my-3 rounded-md border p-3">
    <h3 className="text-sm font-semibold">Move-in rent and deposit terms</h3>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <label className="block text-sm">Monthly rent<input name="rentAmount" type="number" min="0.01" step="0.01" required value={rentAmount} onChange={event => setRentAmount(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="block text-sm">Rent period paid in advance (months)<input name="advanceMonthsRequired" type="number" min="0" max="36" step="1" required value={advanceMonths} onChange={event => setAdvanceMonths(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="block text-sm">Security deposit (months)<input name="depositMonthsRequired" type="number" min="0" max="36" step="1" required value={depositMonths} onChange={event => setDepositMonths(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
    </div>
    <input type="hidden" name="depositRequired" value={depositAmount} />
    <p className="mt-2 text-xs text-muted-foreground">Deposit required: {money(depositAmount, currency)}. A mid-month start adds a separate prorated charge for the remaining days of that calendar month; the selected advance covers the agreed full rent period(s).</p>
  </section>
  {canConfigureLateFees && <LateFeeFields defaults={{ lateFeeType: 'percent', lateFeeValue: 0, lateFeeGraceDays: 0 }} />}
  </>
}

type PropertyTab = 'Portfolio' | 'Clients' | 'Properties' | 'Units' | 'Tenancies' | 'Collections' | 'Reports' | 'Sales' | 'Purchases' | 'Maintenance'
type MaintenanceRequest = { id: string; title: string; description?: string | null; category: string; requestType?: string; priority: string; status: string; scheduledFor?: string | null; dueAt?: string | null; reportedByName?: string | null; contactPhone?: string | null; assignedTo?: string | null; vendorName?: string | null; estimatedCost?: number | null; actualCost?: number | null; cost?: number | null; resolutionNotes?: string | null; completedAt?: string | null; createdAt: string; property?: { id: string; name: string } | null; unit?: { id: string; unitCode: string } | null; tenancy?: { id: string; tenantName: string } | null }
type TenancyDocument = { id: string; kind: string; title: string; fileUrl: string; fileName?: string | null; mimeType?: string | null; sizeBytes?: number | null; createdAt: string }
const tabFromRoute = (route?: string): PropertyTab => {
  if (route === 'clients') return 'Clients'
  if (route === 'my-properties' || route === 'managed-properties') return 'Properties'
  if (route === 'rental-units') return 'Units'
  if (route === 'tenancies') return 'Tenancies'
  if (route === 'rent' || route === 'collections') return 'Collections'
  if (route === 'reports') return 'Reports'
  if (route === 'sales' || route === 'plot-sales') return 'Sales'
  if (route === 'purchases' || route === 'plot-purchases') return 'Purchases'
  if (route === 'maintenance') return 'Maintenance'
  return 'Portfolio'
}
const money = (value: number | string | undefined, currency = getTenantCurrency()) => new Intl.NumberFormat('en-UG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value || 0))
const today = () => new Date().toISOString().slice(0, 10)
const monthInput = (value?: string | null) => value ? value.slice(0, 7) : ''
const html = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

export default function PropertyManagementPage() {
  const { tab: routeTab } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { hasPermission, user } = useJWTAuth()
  const { hasFeature } = useFeatureAccess()
  const landlordWorkspace = hasFeature('property_management.landlord')
  const agentWorkspace = hasFeature('property_management.agent')
  const [tab, setTab] = useState<PropertyTab>(tabFromRoute(routeTab))
  const [overview, setOverview] = useState<Overview | null>(null)
  const [owners, setOwners] = useState<Owner[]>([])
  const [properties, setProperties] = useState<Property[]>([])
  const [tenancies, setTenancies] = useState<Tenancy[]>([])
  const [payments, setPayments] = useState<any[]>([])
  const [plotSales, setPlotSales] = useState<any[]>([])
  const [plotPurchases, setPlotPurchases] = useState<any[]>([])
  const [purchaseSuppliers, setPurchaseSuppliers] = useState<any[]>([])
  const [saleBuyers, setSaleBuyers] = useState<any[]>([])
  const [saleOwnerBalances, setSaleOwnerBalances] = useState<any[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [statement, setStatement] = useState<Statement | null>(null)
  const [writeOffTarget, setWriteOffTarget] = useState<Tenancy | null>(null)
  const [writeOffReason, setWriteOffReason] = useState('')
  const [writeOffDate, setWriteOffDate] = useState('')
  const [rentPeriodsTarget, setRentPeriodsTarget] = useState<RentPeriodsTarget | null>(null)
  const [editingRentPeriod, setEditingRentPeriod] = useState<RentPeriod | null>(null)
  const [paymentTarget, setPaymentTarget] = useState<Tenancy | null>(null)
  const [selectedRentPeriods, setSelectedRentPeriods] = useState<string[]>([])
  const [rentAdvanceMonths, setRentAdvanceMonths] = useState(0)
  const [rentPaymentAmount, setRentPaymentAmount] = useState('')
  const [depositTarget, setDepositTarget] = useState<Tenancy | null>(null)
  const [depositApplyTarget, setDepositApplyTarget] = useState<Tenancy | null>(null)
  const [depositRefundTarget, setDepositRefundTarget] = useState<Tenancy | null>(null)
  const [payoutTarget, setPayoutTarget] = useState<Owner | null>(null)
  const [payoutKind, setPayoutKind] = useState<'rent' | 'plot_sale'>('rent')
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([])
  const [defaultCashAccountId, setDefaultCashAccountId] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<any>(null)
  const [voidTarget, setVoidTarget] = useState<any>(null)
  const [voidReason, setVoidReason] = useState('')
  const [search, setSearch] = useState('')
  const [ownerFilter, setOwnerFilter] = useState('')
  const [reportFrom, setReportFrom] = useState('')
  const [reportTo, setReportTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [showOwnerForm, setShowOwnerForm] = useState(false)
  const [editingOwner, setEditingOwner] = useState<Owner | null>(null)
  const [showPropertyForm, setShowPropertyForm] = useState(false)
  const [editingProperty, setEditingProperty] = useState<Property | null>(null)
  const [propertyFormType, setPropertyFormType] = useState('residential')
  const [propertyFormOwnerId, setPropertyFormOwnerId] = useState('')
  const [unitProperty, setUnitProperty] = useState<Property | null>(null)
  const [editingPlot, setEditingPlot] = useState<Unit | null>(null)
  const [rentHistoryTarget, setRentHistoryTarget] = useState<{ unit: Unit; rows: any[] } | null>(null)
  const [showTenancyForm, setShowTenancyForm] = useState(false)
  const [newTenancyUnitId, setNewTenancyUnitId] = useState('')
  const [editingTenancy, setEditingTenancy] = useState<Tenancy | null>(null)
  const [selectedRenterId, setSelectedRenterId] = useState('')
  const [showSaleForm, setShowSaleForm] = useState(false)
  const [salePaymentTarget, setSalePaymentTarget] = useState<any>(null)
  const [salePaymentPlan, setSalePaymentPlan] = useState<'full' | 'installments'>('installments')
  const [saleCancelTarget, setSaleCancelTarget] = useState<any>(null)
  const [saleCancelReason, setSaleCancelReason] = useState('')
  const [acquisitionTarget, setAcquisitionTarget] = useState<Unit | null>(null)
  const [showPlotPurchaseForm, setShowPlotPurchaseForm] = useState(false)
  const [plotPurchasePaymentTarget, setPlotPurchasePaymentTarget] = useState<any>(null)
  const [plotPurchaseRequestKey, setPlotPurchaseRequestKey] = useState('')
  const [plotPaymentRequestKey, setPlotPaymentRequestKey] = useState('')
  const [plotSupplierId, setPlotSupplierId] = useState('')
  const [maintenanceRows, setMaintenanceRows] = useState<MaintenanceRequest[]>([])
  const [maintenanceTarget, setMaintenanceTarget] = useState<MaintenanceRequest | 'new' | null>(null)
  const [maintenanceStatusFilter, setMaintenanceStatusFilter] = useState('')
  const [maintenancePriorityFilter, setMaintenancePriorityFilter] = useState('')
  const [maintenanceCategoryFilter, setMaintenanceCategoryFilter] = useState('')
  const [documentsTarget, setDocumentsTarget] = useState<Tenancy | null>(null)
  const [tenancyDocuments, setTenancyDocuments] = useState<TenancyDocument[]>([])
  const [docKind, setDocKind] = useState('lease_agreement')
  const [docTitle, setDocTitle] = useState('')
  const [docFile, setDocFile] = useState<File | null>(null)

  const can = (permission: string | string[]) => (Array.isArray(permission) ? permission : [permission]).some(p => hasPermission(p) || hasPropertyPermission(user, p))
  function startRentPayment(row: Tenancy) {
    const openPeriods = (row.charges || []).filter(charge => Number(charge.amount) - Number(charge.amountPaid) > 0.01)
    const currentPeriod = new Date().toISOString().slice(0, 7)
    const preferred = openPeriods.find(charge => charge.period === currentPeriod) || openPeriods[0]
    const initialSelection = preferred ? [preferred.period] : []
    setSelectedRentPeriods(initialSelection)
    const startDate = new Date(row.startDate)
    const isNewMoveIn = row.status === 'active' && monthInput(row.startDate) === currentPeriod && !row.hasRecordedRentPayment
    const initialAdvance = isNewMoveIn
      ? Math.max(0, Number(row.advanceMonthsRequired || 0) - (startDate.getUTCDate() === 1 ? 1 : 0))
      : 0
    setRentAdvanceMonths(initialAdvance)
    setRentPaymentAmount(String(suggestedRentCollection(row, initialSelection, initialAdvance)))
    setPaymentTarget(row)
  }
  function suggestedRentCollection(row: Tenancy, periods: string[], advanceMonths: number) {
    const selectedDue = (row.charges || []).filter(charge => periods.includes(charge.period))
      .reduce((sum, charge) => sum + Math.max(0, Number(charge.amount) - Number(charge.amountPaid)), 0)
    return Math.max(0, Math.round((selectedDue + (Number(row.rentAmount) || 0) * advanceMonths) * 100) / 100)
  }
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const canViewPortfolio = can('canViewPropertyPortfolio') || can('canViewPropertyManagement')
      const canViewPurchases = can('canViewPropertyLandPurchases')
      const canCreatePurchase = can('canCreatePropertyLandPurchase')
      const canViewOwners = canViewPortfolio || can('canCreatePropertyOwners') || can('canEditPropertyOwners')
      const canViewTenancies = canViewPortfolio || can('canViewPropertyStatements') || can('canCreateTenancies') || can('canEditTenancies') || can('canEndTenancies') || can('canReactivateTenancies') || can('canEditRentPeriods')
      const canViewProperties = canViewPortfolio || can('canCreateProperties') || can('canEditProperties') || can('canCreatePropertyUnits') || can('canEditPropertyUnits') || can('canViewPropertySales') || canViewPurchases || canCreatePurchase
      const results = await Promise.allSettled([
        canViewPortfolio ? api.get<Overview>('/api/property-management/overview') : Promise.resolve(null),
        canViewOwners ? api.get<Owner[]>('/api/property-management/owners') : Promise.resolve([]),
        canViewProperties ? api.get<Property[]>('/api/property-management/properties') : Promise.resolve([]),
        canViewTenancies ? api.get<Tenancy[]>('/api/property-management/tenancies') : Promise.resolve([]),
        can('canViewPropertySales') ? api.get<any[]>('/api/property-management/sales') : Promise.resolve([]),
        canViewPurchases ? api.get<any[]>('/api/property-management/land-purchases') : Promise.resolve([]),
        canCreatePurchase ? api.get<{ suppliers: any[] }>('/api/property-management/land-purchase-options') : Promise.resolve({ suppliers: [] }),
        can('canViewPropertySales') ? api.get<any[]>('/api/property-management/sale-buyers') : Promise.resolve([]),
        can('canRecordOwnerPayout') || can('canViewPropertySales') ? api.get<any[]>('/api/property-management/sale-payables/owners') : Promise.resolve([]),
        can('canViewMaintenanceRequests') || can('canCreateMaintenanceRequests') || can('canEditMaintenanceRequests') ? api.get<MaintenanceRequest[]>('/api/property-management/maintenance') : Promise.resolve([]),
      ])
      let hasFailedDataset = false
      const fallback = <T,>(index: number, empty: T): T => {
        const result = results[index]
        if (result.status === 'fulfilled') return result.value as T
        console.error('Property management dataset failed to load:', index, result.reason)
        hasFailedDataset = true
        return empty
      }
      setOverview(fallback(0, null)); setOwners(fallback(1, [])); setProperties(fallback(2, [])); setTenancies(fallback(3, [])); setPlotSales(fallback(4, [])); setPlotPurchases(fallback(5, [])); setPurchaseSuppliers(fallback(6, { suppliers: [] }).suppliers); setSaleBuyers(fallback(7, [])); setSaleOwnerBalances(fallback(8, [])); setMaintenanceRows(fallback(9, []))
      if (hasFailedDataset) appNotify('Some property data could not be loaded. Other available sections are still shown; refresh after the connection is restored.')
      if (['canRecordRentPayment', 'canRecordTenantDeposit', 'canRefundTenantDeposit', 'canRecordOwnerPayout', 'canVoidRentPayment', 'canRefundTenantDeposit', 'canRecordPropertySalePayment', 'canCreatePropertyLandPurchase', 'canRecordPropertyLandPurchasePayment'].some(can)) {
        try { const accountPayload = await api.get<{ accounts: PaymentAccount[]; defaultCashAccountId: string | null }>('/api/property-management/payment-accounts'); setPaymentAccounts(accountPayload.accounts); setDefaultCashAccountId(accountPayload.defaultCashAccountId) }
        catch (error) { console.error('Property payment accounts failed to load:', error); setPaymentAccounts([]); appNotify('Permitted payment accounts could not be loaded.') }
      }
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load property portfolio.') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    setTab(tabFromRoute(routeTab))
  }, [routeTab])
  useEffect(() => {
    setPlotPaymentRequestKey(plotPurchasePaymentTarget ? crypto.randomUUID() : '')
  }, [plotPurchasePaymentTarget])
  useEffect(() => {
    const state = location.state as any
    if (state?.openPropertyForm && can('canCreateProperties')) {
      setTab('Properties')
      setPropertyFormType(state.openPropertyForm === 'land' ? 'land' : 'residential')
      setPropertyFormOwnerId('')
      setShowPropertyForm(true)
      navigate(location.pathname, { replace: true, state: null })
      return
    }
    if (state?.editTenancy && can('canEditTenancies')) {
      const tenancy = tenancies.find(row => row.id === state.editTenancy)
      if (tenancy) {
        setTab('Tenancies')
        setEditingTenancy(tenancy)
        navigate(location.pathname, { replace: true, state: null })
      }
      return
    }
    if (state?.recordOwnerPayout && can('canRecordOwnerPayout')) {
      const owner = owners.find(row => row.id === state.recordOwnerPayout)
      if (owner) { setTab('Clients'); setPayoutTarget(owner); navigate(location.pathname, { replace: true, state: null }) }
      return
    }
    if (state?.recordRentPayment && can('canRecordRentPayment')) {
      const tenancy = tenancies.find(row => row.id === state.recordRentPayment)
      if (tenancy) { setTab('Collections'); startRentPayment(tenancy); navigate(location.pathname, { replace: true, state: null }) }
    }
  }, [location.state, location.pathname, owners, tenancies, navigate])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!can('canViewPropertyReports')) return
    const params = { ...(ownerFilter ? { ownerId: ownerFilter } : {}), ...(reportFrom ? { from: reportFrom } : {}), ...(reportTo ? { to: reportTo } : {}) }
    void api.get<Report>('/api/property-management/reports', { params })
      .then(setReport)
      .catch(error => appNotify(error instanceof Error ? error.message : 'Could not load property reports.'))
  }, [ownerFilter, reportFrom, reportTo, hasPermission])
  useEffect(() => {
    if (!can('canViewPropertyCollections')) return
    const params = { limit: 100, ...(ownerFilter ? { ownerId: ownerFilter } : {}), ...(reportFrom ? { from: reportFrom } : {}), ...(reportTo ? { to: reportTo } : {}) }
    void api.get<any[]>('/api/property-management/payments', { params })
      .then(setPayments)
      .catch(error => appNotify(error instanceof Error ? error.message : 'Could not load property collections.'))
  }, [ownerFilter, reportFrom, reportTo, hasPermission])
  const filteredProperties = useMemo(() => sortAlphabetically(properties.filter(row => `${row.name} ${row.address} ${row.owner?.name || ''}`.toLowerCase().includes(search.toLowerCase())), row => row.name), [properties, search])
  const filteredTenancies = useMemo(() => tenancies.filter(row => `${row.tenantName} ${row.phone || ''} ${row.alternatePhone || ''} ${row.unit.unitCode} ${row.unit.property.name}`.toLowerCase().includes(search.toLowerCase())), [tenancies, search])
  const filteredArrears = useMemo(() => (report?.arrears || []).filter(row => `${row.tenantName || ''} ${row.propertyName || ''} ${row.unitCode || ''} ${row.ownerName || ''}`.toLowerCase().includes(search.toLowerCase())), [report, search])
  const filteredCollections = useMemo(() => (report?.collections || []).filter(row => `${row.tenantName || ''} ${row.property || ''} ${row.unit || ''} ${row.owner || ''}`.toLowerCase().includes(search.toLowerCase())), [report, search])
  const filteredPayments = useMemo(() => payments.filter(row => `${row.tenancy?.tenantName || ''} ${row.tenancy?.unit?.property?.name || ''} ${row.tenancy?.unit?.unitCode || ''} ${row.tenancy?.unit?.property?.owner?.name || ''}`.toLowerCase().includes(search.toLowerCase())), [payments, search])
  const filteredPlotSales = useMemo(() => plotSales.filter(row => `${row.saleNo} ${row.buyer?.name || ''} ${row.property?.name || ''} ${row.unit?.unitCode || ''} ${row.owner?.name || ''}`.toLowerCase().includes(search.toLowerCase())), [plotSales, search])
  const filteredPlotPurchases = useMemo(() => plotPurchases.filter(row => `${row.purchaseNo} ${row.supplierRef || ''} ${row.supplier?.name || ''} ${row.property?.name || ''} ${row.unit?.unitCode || ''}`.toLowerCase().includes(search.toLowerCase())), [plotPurchases, search])
  const filteredMaintenance = useMemo(() => maintenanceRows.filter(row => (!maintenanceStatusFilter || row.status === maintenanceStatusFilter) && (!maintenancePriorityFilter || row.priority === maintenancePriorityFilter) && (!maintenanceCategoryFilter || row.category === maintenanceCategoryFilter) && (!search || `${row.title} ${row.description || ''} ${row.tenancy?.tenantName || ''} ${row.property?.name || ''} ${row.unit?.unitCode || ''} ${row.reportedByName || ''} ${row.assignedTo || ''} ${row.vendorName || ''}`.toLowerCase().includes(search.toLowerCase()))), [maintenanceRows, maintenanceStatusFilter, maintenancePriorityFilter, maintenanceCategoryFilter, search])
  const availablePlots = sortAlphabetically(properties.filter(property => property.propertyType.toLowerCase() === 'land').flatMap(property => property.units.filter(unit => ['vacant', 'available'].includes(unit.status.toLowerCase())).map(unit => ({ ...unit, propertyName: property.name, owner: property.owner }))), unit => `${unit.propertyName} ${unit.unitCode}`)
  const unacquiredOwnedPlots = sortAlphabetically(properties.filter(property => property.propertyType.toLowerCase() === 'land' && !property.owner).flatMap(property => property.units.filter(unit => ['vacant', 'available'].includes(unit.status.toLowerCase()) && !(Number(unit.acquisitionCost) > 0)).map(unit => ({ ...unit, propertyName: property.name }))), unit => `${unit.propertyName} ${unit.unitCode}`)
  const availableUnits = sortAlphabetically(properties.flatMap(property => property.units.filter(unit => unit.status === 'vacant').map(unit => ({ ...unit, propertyName: property.name }))), unit => `${unit.propertyName} ${unit.unitCode}`)
  const existingRenters = useMemo(() => {
    const unique = new Map<string, Tenancy>()
    for (const tenancy of tenancies) {
      if (tenancy.customerId && !unique.has(tenancy.customerId)) unique.set(tenancy.customerId, tenancy)
    }
    return sortAlphabetically([...unique.values()], tenancy => tenancy.tenantName)
  }, [tenancies])
  const selectedRenter = existingRenters.find(row => row.customerId === selectedRenterId)

  async function createRecord(path: string, body: unknown, close: () => void) {
    setBusy(true)
    try { await api.post(path, { body }); close(); await load(); appNotify('Saved successfully.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not save record.') }
    finally { setBusy(false) }
  }
  async function saveOwner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { name: form.get('name'), phone: form.get('phone'), email: form.get('email'), address: form.get('address'), ...(editingOwner ? { isActive: editingOwner.isActive !== false } : {}) }
    setBusy(true)
    try {
      if (editingOwner) await api.put(`/api/property-management/owners/${editingOwner.id}`, { body })
      else await api.post('/api/property-management/owners', { body })
      setShowOwnerForm(false)
      setEditingOwner(null)
      await load()
      appNotify(editingOwner ? 'Owner details updated.' : 'Owner added.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not save owner details.') }
    finally { setBusy(false) }
  }
  async function saveProperty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body: Record<string, FormDataEntryValue | null> = { name: form.get('name'), address: form.get('address'), city: form.get('city') }
    if (form.has('propertyType')) body.propertyType = form.get('propertyType')
    if (form.has('ownerId')) body.ownerId = form.get('ownerId') || null
    if (form.has('managementFeeType')) body.managementFeeType = form.get('managementFeeType')
    if (form.has('managementFeeValue')) body.managementFeeValue = form.get('managementFeeValue')
    setBusy(true)
    try {
      if (editingProperty) await api.put(`/api/property-management/properties/${editingProperty.id}`, { body })
      else await api.post('/api/property-management/properties', { body })
      setEditingProperty(null)
      setShowPropertyForm(false)
      setPropertyFormOwnerId('')
      await load()
      appNotify(editingProperty ? 'Managed property updated.' : 'Property added.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not save property.') }
    finally { setBusy(false) }
  }
  async function createTenancy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const response = await apiFetch('/api/property-management/tenancies', { method: 'POST', body: form })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result?.error || 'Could not create tenancy.')
      setShowTenancyForm(false)
      await load()
      appNotify(result?.openingSettlement ? 'Tenancy created. Historical rent was marked paid without changing cash. Record current collections separately.' : 'Tenancy terms saved. Record the rent advance and security deposit through their collection actions to create separate receipts and accounting entries.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not create tenancy.') }
    finally { setBusy(false) }
  }
  async function updateTenancy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingTenancy) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      await api.put(`/api/property-management/tenancies/${editingTenancy.id}`, { body: {
        tenantName: form.get('tenantName'), phone: form.get('phone'), alternatePhone: form.get('alternatePhone'), email: form.get('email'), nationalId: form.get('nationalId'),
        agreementRef: form.get('agreementRef'), agreementNotes: form.get('agreementNotes'),
        startDate: form.get('startDate'), arrearsMonths: Number(form.get('arrearsMonths')),
        paidThroughMonth: form.get('paidThroughMonth'), rentEffectivePeriod: form.get('rentEffectivePeriod'),
        rentAmount: Number(form.get('rentAmount')),
        depositRequired: Number(form.get('depositRequired')),
        ...(hasPermission(['canCreateRentLateFee', 'canEditRentLateFee', 'canDeleteRentLateFee']) ? {
          lateFeeType: form.get('lateFeeType') || 'percent',
          lateFeeValue: Number(form.get('lateFeeValue') || 0),
          lateFeeGraceDays: Number(form.get('lateFeeGraceDays') || 0),
        } : {}),
        ...(hasPermission('canEditTenantPersonalDetails') ? {
          maritalStatus: form.get('maritalStatus'), spouseNames: form.get('spouseNames'),
          childrenCount: form.get('childrenCount'), householdSize: form.get('householdSize'), placeOfOrigin: form.get('placeOfOrigin'),
        } : {}),
      } })
      setEditingTenancy(null)
      await load()
      appNotify('Tenant details saved. Rent-rate and paid-through changes were posted without altering cash; existing receipts and allocations were preserved.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not update tenancy details.') }
    finally { setBusy(false) }
  }
  async function openDocuments(row: Tenancy) {
    setDocumentsTarget(row); setTenancyDocuments([]); setDocKind('lease_agreement'); setDocTitle(''); setDocFile(null)
    try { setTenancyDocuments(await api.get<TenancyDocument[]>(`/api/property-management/tenancies/${row.id}/documents`)) }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load tenancy documents.') }
  }
  async function uploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!documentsTarget || !docFile) return
    setBusy(true)
    try {
      const form = new FormData()
      form.set('kind', docKind); form.set('title', docTitle || docFile.name); form.set('file', docFile)
      const response = await apiFetch(`/api/property-management/tenancies/${documentsTarget.id}/documents`, { method: 'POST', body: form })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result?.error || 'Could not upload the document.')
      setTenancyDocuments(rows => [result, ...rows]); setDocTitle(''); setDocFile(null)
      appNotify('Document uploaded.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not upload the document.') }
    finally { setBusy(false) }
  }
  async function deleteDocument(document: TenancyDocument) {
    if (!await appConfirm(`Delete "${document.title}"? This cannot be undone.`)) return
    setBusy(true)
    try { await api.delete(`/api/property-management/tenancy-documents/${document.id}`); setTenancyDocuments(rows => rows.filter(row => row.id !== document.id)); appNotify('Document deleted.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not delete the document.') }
    finally { setBusy(false) }
  }
  async function saveMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!maintenanceTarget) return
    const form = new FormData(event.currentTarget)
    const isNew = maintenanceTarget === 'new'
    const target = isNew ? null : maintenanceTarget as MaintenanceRequest
    setBusy(true)
    try {
      const body = {
        title: form.get('title'), description: form.get('description'),
        category: form.get('category'), priority: form.get('priority'),
        requestType: form.get('requestType'), scheduledFor: form.get('scheduledFor') || null, dueAt: form.get('dueAt') || null,
        vendorName: form.get('vendorName'), estimatedCost: form.get('estimatedCost') === '' ? null : Number(form.get('estimatedCost')),
        ...(isNew ? {
          tenancyId: form.get('tenancyId') || undefined,
          propertyId: form.get('propertyId') || undefined,
          unitId: form.get('unitId') || undefined,
          reportedByName: form.get('reportedByName'), contactPhone: form.get('contactPhone'), assignedTo: form.get('assignedTo'),
        } : {
          status: form.get('status'), assignedTo: form.get('assignedTo'), actualCost: form.get('actualCost') === '' ? null : Number(form.get('actualCost')),
          resolutionNotes: form.get('resolutionNotes'), reportedByName: form.get('reportedByName'), contactPhone: form.get('contactPhone'),
        }),
      }
      if (isNew) await api.post('/api/property-management/maintenance', { body })
      else await api.patch(`/api/property-management/maintenance/${target!.id}`, { body })
      setMaintenanceTarget(null); await load()
      appNotify(isNew ? 'Maintenance request created.' : 'Maintenance request updated.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not save the maintenance request.') }
    finally { setBusy(false) }
  }
  async function openRentPeriods(row: Tenancy) {
    setBusy(true)
    try { setRentPeriodsTarget(await api.get<RentPeriodsTarget>(`/api/property-management/tenancies/${row.id}/rent-periods`)) }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load rent periods.') }
    finally { setBusy(false) }
  }
  async function updateRentPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingRentPeriod || !rentPeriodsTarget) return
    const period = String(new FormData(event.currentTarget).get('period') || '')
    setBusy(true)
    try {
      await api.put(`/api/property-management/rent-charges/${editingRentPeriod.id}/period`, { body: { period } })
      const updated = await api.get<RentPeriodsTarget>(`/api/property-management/tenancies/${rentPeriodsTarget.tenancy.id}/rent-periods`)
      setRentPeriodsTarget(updated)
      setEditingRentPeriod(null)
      await load()
      appNotify('Rent period corrected. Receipts and allocations were preserved, and the accounting date was reposted with an audit trail.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not correct rent period.') }
    finally { setBusy(false) }
  }
  async function openStatement(row: Tenancy) {
    try { setStatement(await api.get<Statement>(`/api/property-management/tenancies/${row.id}/statement`)) }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load statement.') }
  }
  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!paymentTarget) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
      if (!account) throw new Error('Choose a permitted payment account.')
      const method = String(form.get('paymentMethod') || '')
      if (method !== account.paymentMethod) throw new Error('Choose an account that matches the selected payment method.')
      const mobileProvider = String(form.get('mobileProvider') || '').trim()
      const phoneNumber = String(form.get('phoneNumber') || '').trim()
      const transactionRef = String(form.get('mobileTransactionRef') || form.get('transactionRef') || '').trim()
      if (method === 'mobile_money' && (!mobileProvider || !phoneNumber || !transactionRef)) throw new Error('Enter the mobile-money provider, phone number, and transaction reference.')
      const payment = await api.post<any>(`/api/property-management/tenancies/${paymentTarget.id}/payments`, { body: { amount: Number(form.get('amount')), selectedPeriods: selectedRentPeriods, advanceMonths: rentAdvanceMonths, paymentDate: form.get('paymentDate'), paymentMethod: method, cashAccountId: account.id, idempotencyKey: crypto.randomUUID(), transactionRef: transactionRef || undefined, mobileProvider: method === 'mobile_money' ? mobileProvider : undefined, phoneNumber: method === 'mobile_money' ? phoneNumber : undefined, notes: form.get('notes') } })
      setPaymentTarget(null); await load(); await openReceipt(payment.id); appNotify('Rent payment recorded.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record payment.') }
    finally { setBusy(false) }
  }
  async function recordDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!depositTarget) return
    const form = new FormData(event.currentTarget), account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    if (!account) { appNotify('Choose a permitted payment account.'); return }
    setBusy(true)
    try { const payment = await api.post<any>(`/api/property-management/tenancies/${depositTarget.id}/deposits`, { body: { amount: Number(form.get('amount')), paymentDate: form.get('paymentDate'), cashAccountId: account.id, paymentMethod: account.paymentMethod, idempotencyKey: crypto.randomUUID(), transactionRef: form.get('transactionRef') } }); setDepositTarget(null); await load(); await openReceipt(payment.id); appNotify('Security deposit recorded as a tenant liability.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record deposit.') }
    finally { setBusy(false) }
  }
  async function recordPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!payoutTarget) return
    const form = new FormData(event.currentTarget), account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    if (!account) { appNotify('Choose a permitted payment account.'); return }
    setBusy(true)
    try { await api.post(`/api/property-management/owners/${payoutTarget.id}/${payoutKind === 'plot_sale' ? 'sale-payouts' : 'payouts'}`, { body: { amount: Number(form.get('amount')), payoutDate: form.get('payoutDate'), cashAccountId: account.id, paymentMethod: account.paymentMethod, idempotencyKey: crypto.randomUUID(), reference: form.get('reference'), notes: form.get('notes') } }); setPayoutTarget(null); await load(); appNotify(payoutKind === 'plot_sale' ? 'Landlord sale proceeds paid and posted to the ledger.' : 'Landlord rent payout recorded and posted to the ledger.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record landlord payout.') }
    finally { setBusy(false) }
  }
  async function createPlotSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), unit = availablePlots.find(row => row.id === form.get('unitId'))
    if (!unit) { appNotify('Choose an available land plot.'); return }
    setBusy(true)
    try {
      const result = await api.post<any>('/api/property-management/sales', { body: {
        buyerId: form.get('buyerId'), unitId: unit.id, salePrice: Number(form.get('salePrice')),
        commissionAmount: unit.owner ? Number(form.get('commissionAmount')) : 0,
        paymentPlan: form.get('paymentPlan'), installmentCount: Number(form.get('installmentCount')),
        installmentFrequency: form.get('installmentFrequency'), saleDate: form.get('saleDate'), notes: form.get('notes'),
        ...(form.get('paymentPlan') === 'full' ? { cashAccountId: form.get('cashAccountId'), paymentMethod: paymentAccounts.find(row => row.id === form.get('cashAccountId'))?.paymentMethod } : {}),
      } })
      setShowSaleForm(false); setSalePaymentPlan('installments'); await load()
      if (result.initialPaymentId) await printPlotReceipt(result.initialPaymentId)
      appNotify('Plot sale contract recorded and posted to the customer and general ledgers.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record plot sale.') }
    finally { setBusy(false) }
  }
  async function recordPlotPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!salePaymentTarget) return
    const form = new FormData(event.currentTarget), account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    if (!account) { appNotify('Choose a permitted transaction account.'); return }
    setBusy(true)
    try {
      const payment = await api.post<any>(`/api/property-management/sales/${salePaymentTarget.id}/payments`, { body: { amount: Number(form.get('amount')), paymentDate: form.get('paymentDate'), paymentMethod: account.paymentMethod, cashAccountId: account.id, idempotencyKey: crypto.randomUUID(), transactionRef: form.get('transactionRef'), notes: form.get('notes') } })
      setSalePaymentTarget(null); await load(); await printPlotReceipt(payment.id); appNotify('Plot sale payment recorded and receipt printed.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record plot payment.') }
    finally { setBusy(false) }
  }
  async function printPlotReceipt(paymentId: string) {
    try {
      const payload = await api.get<any>(`/api/property-management/sales/${paymentId}/receipt`), payment = payload.receipt, sale = payment.sale
      printView('Plot sale payment receipt', `<header><h1>${html(payload.business?.name || 'Business')}</h1><div class="meta">${html(payload.business?.address || '')} ${html(payload.business?.phone || '')}</div><h2>Plot sale payment receipt</h2></header><p><b>Receipt:</b> ${html(payment.receiptNo)}</p><p><b>Buyer:</b> ${html(sale.buyer.name)}</p><p><b>Plot:</b> ${html(sale.property.name)} · ${html(sale.unit.unitCode)}</p><p><b>Sale reference:</b> ${html(sale.saleNo)}</p><p><b>Date:</b> ${new Date(payment.paymentDate).toLocaleDateString('en-GB')}</p><p><b>Recorded:</b> ${new Date(payment.createdAt).toLocaleString('en-GB')}</p><p><b>Method / account:</b> ${html(payment.paymentMethod)} · ${html(payment.cashAccount.name)}</p><div class="total">Received: ${money(payment.amount, sale.unit.currency)}</div>`)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not print plot receipt.') }
  }
  function printPlotInvoice(sale: any) {
    const paid = Number(sale.amountPaid || 0), balance = Math.max(0, Number(sale.salePrice) - paid)
    const installments = (sale.installments || []).map((row: any) => `<tr><td>${row.sequence}</td><td>${new Date(row.dueDate).toLocaleDateString('en-GB')}</td><td>${money(row.amount, sale.unit.currency)}</td><td>${money(row.amountPaid, sale.unit.currency)}</td><td>${html(row.status)}</td></tr>`).join('')
    const parcel = [sale.unit.areaSize ? `Area ${sale.unit.areaSize} ${sale.unit.areaUnit || ''}` : '', sale.unit.frontage && sale.unit.depth ? `Dimensions ${sale.unit.frontage} × ${sale.unit.depth} ${sale.unit.dimensionUnit || ''}` : '', sale.unit.blockNumber ? `Block ${sale.unit.blockNumber}` : '', sale.unit.plotNumber ? `Plot ${sale.unit.plotNumber}` : '', sale.unit.titleReference ? `Title / parcel ${sale.unit.titleReference}` : '', sale.unit.landTenure ? `Tenure ${sale.unit.landTenure}` : ''].filter(Boolean).map(html).join(' · ')
    printView('Plot sale agreement', `<header><h1>Plot Sale Agreement / Invoice</h1><div class="meta">${html(sale.property.name)} · ${html(sale.unit.unitCode)}</div></header><p><b>Reference:</b> ${html(sale.saleNo)}</p><p><b>Buyer:</b> ${html(sale.buyer.name)}${sale.buyer.phone ? ` · ${html(sale.buyer.phone)}` : ''}</p>${parcel ? `<p><b>Parcel details:</b> ${parcel}</p>` : ''}<p><b>Ownership:</b> ${sale.saleMode === 'brokered' ? `Brokered for ${html(sale.owner?.name || '')}` : 'Business-owned land inventory'}</p><p><b>Sale date:</b> ${new Date(sale.saleDate).toLocaleDateString('en-GB')}</p>${sale.createdAt ? `<p><b>Issued:</b> ${new Date(sale.createdAt).toLocaleString('en-GB')}</p>` : ''}<p><b>Agreed price:</b> ${money(sale.salePrice, sale.unit.currency)}${sale.saleMode === 'brokered' ? ` · Commission ${money(sale.commissionAmount, sale.unit.currency)}` : ` · Recorded cost basis ${money(sale.costBasis, sale.unit.currency)}`}</p><table><thead><tr><th>#</th><th>Due date</th><th>Due</th><th>Paid</th><th>Status</th></tr></thead><tbody>${installments}</tbody></table><div class="total">Paid ${money(paid, sale.unit.currency)} · Balance ${money(balance, sale.unit.currency)}</div>${sale.notes ? `<p>${html(sale.notes)}</p>` : ''}`)
  }
  async function cancelPlotSale(sale: any) {
    if (!(await appConfirm(`Cancel plot sale ${sale.saleNo}? Any posted receipts will be refunded to their original transaction accounts, journals reversed, and plot availability restored.`))) return
    setSaleCancelReason(''); setSaleCancelTarget(sale)
  }
  async function confirmCancelPlotSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!saleCancelTarget || saleCancelReason.trim().length < 5) return
    setBusy(true)
    try { await api.post(`/api/property-management/sales/${saleCancelTarget.id}/cancel`, { body: { reason: saleCancelReason.trim() } }); setSaleCancelTarget(null); await load(); appNotify('Plot sale cancelled; refunds, customer balance and plot inventory were reversed.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not cancel plot sale.') }
    finally { setBusy(false) }
  }
  async function recordExistingPlotCost(unit: Unit) {
    setAcquisitionTarget(unit)
  }
  async function saveExistingPlotCost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!acquisitionTarget) return
    const acquisitionCost = Number(new FormData(event.currentTarget).get('acquisitionCost'))
    if (!(acquisitionCost > 0) || !Number.isFinite(acquisitionCost)) { appNotify('Enter a cost greater than zero.'); return }
    setBusy(true)
    try { await api.put(`/api/property-management/units/${acquisitionTarget.id}/acquisition-cost`, { body: { acquisitionCost } }); setAcquisitionTarget(null); await load(); appNotify('Plot cost basis recorded in the accounting ledger.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record plot cost.') }
    finally { setBusy(false) }
  }
  async function savePlotDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editingPlot) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const body: Record<string, FormDataEntryValue | number | null> = {
        unitCode: form.get('unitCode'), unitType: form.get('unitType'),
      }
      if (editingPlot.propertyType === 'land') {
        body.areaSize = Number(form.get('areaSize'))
        body.areaUnit = form.get('areaUnit')
        body.frontage = form.get('frontage') ? Number(form.get('frontage')) : null
        body.depth = form.get('depth') ? Number(form.get('depth')) : null
        body.dimensionUnit = form.get('dimensionUnit')
        body.plotNumber = form.get('plotNumber')
        body.blockNumber = form.get('blockNumber')
        body.titleReference = form.get('titleReference')
        body.landTenure = form.get('landTenure')
      } else {
        body.rentAmount = Number(form.get('rentAmount'))
        body.rentEffectivePeriod = form.get('rentEffectivePeriod')
      }
      const result = await api.put<{ unit: Unit; rateChanges: Array<{ effectivePeriod: string; tenantName: string; repricedPeriods: number }> }>(`/api/property-management/units/${editingPlot.id}`, { body })
      setEditingPlot(null); await load()
      if (result.rateChanges?.length) {
        const firstPeriod = result.rateChanges[0].effectivePeriod
        const repriced = result.rateChanges.reduce((sum, change) => sum + change.repricedPeriods, 0)
        appNotify(`Unit rent and ${repriced} open rent period(s) updated from ${firstPeriod}. Prior periods and receipts remain recorded.`)
      } else appNotify('Unit details updated.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not update unit details.') }
    finally { setBusy(false) }
  }
  async function openRentRateHistory(unit: Unit) {
    setBusy(true)
    try {
      const rows = await api.get<any[]>(`/api/property-management/units/${unit.id}/rent-history`)
      setRentHistoryTarget({ unit, rows })
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load rent history.') }
    finally { setBusy(false) }
  }
  async function createPlotPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), unit = unacquiredOwnedPlots.find(row => row.id === form.get('unitId'))
    if (!unit) { appNotify('Choose an available owned plot without an existing acquisition cost.'); return }
    const account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    const purchasePrice = Number(form.get('purchasePrice') || 0)
    const capitalizedCosts = Number(form.get('capitalizedCosts') || 0)
    const recoverableTax = Number(form.get('recoverableTax') || 0)
    const amountPaid = Number(form.get('amountPaid') || 0)
    if (amountPaid > 0 && !account) { appNotify('Choose a permitted transaction account for the amount paid.'); return }
    setBusy(true)
    try {
      const purchase = await api.post<any>('/api/property-management/land-purchases', { body: {
        unitId: unit.id, supplierId: form.get('supplierId'), sellerName: form.get('sellerName'), sellerPhone: form.get('sellerPhone'), sellerEmail: form.get('sellerEmail'), sellerAddress: form.get('sellerAddress'), purchasePrice, capitalizedCosts, recoverableTax, amountPaid,
        purchaseDate: form.get('purchaseDate'), dueDate: form.get('dueDate') || null,
        supplierRef: form.get('supplierRef'), notes: form.get('notes'),
        idempotencyKey: plotPurchaseRequestKey || crypto.randomUUID(),
        ...(account && amountPaid > 0 ? { cashAccountId: account.id, paymentMethod: account.paymentMethod, transactionRef: form.get('transactionRef') } : {}),
      } })
      setShowPlotPurchaseForm(false); setPlotPurchaseRequestKey(''); await load()
      if (purchase.paymentId && can('canViewPropertyLandPurchases')) await printPlotPurchaseReceipt(purchase.paymentId)
      appNotify(`Plot purchase ${purchase.purchaseNo} recorded; inventory, supplier payable, cash, and general ledger updated.`)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record plot purchase.') }
    finally { setBusy(false) }
  }
  async function recordPlotPurchasePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!plotPurchasePaymentTarget) return
    const form = new FormData(event.currentTarget), account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    if (!account) { appNotify('Choose a permitted transaction account.'); return }
    setBusy(true)
    try {
      const payment = await api.post<any>(`/api/property-management/land-purchases/${plotPurchasePaymentTarget.id}/payments`, { body: {
        amount: Number(form.get('amount')), paymentDate: form.get('paymentDate'), paymentMethod: account.paymentMethod,
        cashAccountId: account.id, idempotencyKey: plotPaymentRequestKey || crypto.randomUUID(), transactionRef: form.get('transactionRef'), notes: form.get('notes'),
      } })
      setPlotPurchasePaymentTarget(null); setPlotPaymentRequestKey(''); await load()
      if (can('canViewPropertyLandPurchases')) await printPlotPurchaseReceipt(payment.id)
      appNotify(`Supplier payment ${payment.receiptNo} recorded against the plot invoice.`)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not record supplier payment.') }
    finally { setBusy(false) }
  }
  async function printPlotPurchaseReceipt(paymentId: string) {
    try {
      const payload = await api.get<any>(`/api/property-management/land-purchases/payments/${paymentId}/receipt`), payment = payload.receipt, purchase = payment.purchase
    const parcel = [purchase.unit.areaSize ? `Area ${purchase.unit.areaSize} ${purchase.unit.areaUnit || ''}` : '', purchase.unit.frontage && purchase.unit.depth ? `Dimensions ${purchase.unit.frontage} × ${purchase.unit.depth} ${purchase.unit.dimensionUnit || ''}` : '', purchase.unit.blockNumber ? `Block ${purchase.unit.blockNumber}` : '', purchase.unit.plotNumber ? `Plot ${purchase.unit.plotNumber}` : '', purchase.unit.titleReference ? `Title / parcel ${purchase.unit.titleReference}` : '', purchase.unit.landTenure ? `Tenure ${purchase.unit.landTenure}` : ''].filter(Boolean).map(html).join(' · ')
    printView('Plot supplier payment receipt', `<header><h1>${html(payload.business?.name || 'Business')}</h1><div class="meta">${html(payload.business?.address || '')} ${html(payload.business?.phone || '')}</div><h2>Plot supplier payment receipt</h2></header><p><b>Receipt:</b> ${html(payment.receiptNo)}</p><p><b>Supplier:</b> ${html(payment.supplier.name)}</p><p><b>Plot:</b> ${html(purchase.property.name)} · ${html(purchase.unit.unitCode)}</p>${parcel ? `<p><b>Parcel details:</b> ${parcel}</p>` : ''}<p><b>Purchase:</b> ${html(purchase.purchaseNo)}${purchase.supplierRef ? ` · Supplier invoice ${html(purchase.supplierRef)}` : ''}</p><p><b>Date:</b> ${new Date(payment.paymentDate).toLocaleDateString('en-GB')}</p><p><b>Recorded:</b> ${new Date(payment.createdAt).toLocaleString('en-GB')}</p><p><b>Method / account:</b> ${html(payment.paymentMethod)} · ${html(payment.cashAccount.name)}</p><div class="total">Paid: ${money(payment.amount, purchase.unit.currency)} · Balance after payment: ${money(payment.balanceAfter, purchase.unit.currency)}</div>`)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not print plot purchase receipt.') }
  }
  async function refundDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!depositRefundTarget) return
    const form = new FormData(event.currentTarget), account = paymentAccounts.find(row => row.id === form.get('cashAccountId'))
    if (!account) { appNotify('Choose a permitted payment account.'); return }
    setBusy(true)
    try { await api.post(`/api/property-management/tenancies/${depositRefundTarget.id}/deposits/refund`, { body: { amount: Number(form.get('amount')), reason: form.get('reason'), cashAccountId: account.id, paymentMethod: account.paymentMethod, idempotencyKey: crypto.randomUUID() } }); setDepositRefundTarget(null); await load(); appNotify('Security deposit refund recorded and posted.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not refund deposit.') }
    finally { setBusy(false) }
  }
  async function applyDepositToRent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!depositApplyTarget) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const payment = await api.post<any>(`/api/property-management/tenancies/${depositApplyTarget.id}/deposits/apply-to-rent`, { body: { reason: form.get('reason'), idempotencyKey: crypto.randomUUID() } })
      setDepositApplyTarget(null); await load(); await openReceipt(payment.id); appNotify('Held deposit applied to the oldest eligible rent arrears. No cash account was changed.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not apply deposit to rent.') }
    finally { setBusy(false) }
  }
  async function openReceipt(id: string) {
    try { setReceipt(await api.get<any>(`/api/property-management/payments/${id}/receipt`)) }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load receipt.') }
  }
  async function voidPayment(row: any) {
    setVoidTarget(row); setVoidReason('')
  }
  async function confirmVoidPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!voidTarget || voidReason.trim().length < 5) return
    setBusy(true)
    try { await api.post(`/api/property-management/payments/${voidTarget.id}/void`, { body: { reason: voidReason.trim() } }); setVoidTarget(null); await load(); appNotify('Payment voided; the related rent or deposit balance was reversed.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not void payment.') }
    finally { setBusy(false) }
  }
  async function endTenancy(row: Tenancy) {
    if (!(await appConfirm(`Record ${row.tenantName}'s actual move-out and end occupancy? This is not a rent-paid-through date. Outstanding rent remains collectible.`))) return
    try { await api.post(`/api/property-management/tenancies/${row.id}/end`, { body: { confirmOutstanding: true } }); await load(); appNotify('Tenancy ended; rent history and outstanding balance were retained.') }
    catch (error) { appNotify(error instanceof Error ? error.message : 'Could not end tenancy.') }
  }
  async function submitWriteOff() {
    if (!writeOffTarget) return
    if (writeOffReason.trim().length < 3) { appNotify('Enter a reason for the write-off.'); return }
    setBusy(true)
    try {
      const result = await api.post<{ writtenOff: number; currency: string; charges: Array<{ period: string; amount: number }>; skipped?: Array<{ period: string }> }>(`/api/property-management/tenancies/${writeOffTarget.id}/rent-write-off`, { body: { reason: writeOffReason.trim(), date: writeOffDate || undefined } })
      setWriteOffTarget(null); setWriteOffReason(''); setWriteOffDate('')
      await load()
      appNotify(`Wrote off ${money(result.writtenOff, result.currency)} across ${result.charges.length} rent period(s).` + (result.skipped?.length ? ` ${result.skipped.length} period(s) were skipped — they belong to an active payment plan.` : ' The amount is now a bad-debt/write-off expense (or reduces the owner payable for managed properties) and no longer counts as collectible arrears.'))
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not write off rent arrears.') }
    finally { setBusy(false) }
  }
  async function reactivateTenancy(row: Tenancy) {
    const isResumingSchedule = row.status === 'active'
    const chargeRange = `creates any missing rent charges from ${isResumingSchedule ? 'the month after the stored end month' : 'the month after the recorded move-out'} through this month`
    const continued = await appConfirm(`${isResumingSchedule ? 'Resume monthly rent charging' : 'Reactivate the tenancy'} for ${row.tenantName} at ${row.unit.property.name} / ${row.unit.unitCode}? This clears the stored end date, marks the unit occupied, and ${chargeRange}. Existing charges and receipts are preserved. Only continue if the tenant stayed in the unit; create a new tenancy if they moved out and later returned.`)
    if (!continued) return
    try {
      await api.post(`/api/property-management/tenancies/${row.id}/reactivate`, { body: {} })
      await load()
      appNotify('Tenancy is active. Monthly rent charging has resumed and missing periods were added to the ledger.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not reactivate tenancy.') }
  }
  function printView(title: string, html: string) {
    const win = window.open('', '_blank', 'noopener,noreferrer,width=900,height=700')
    if (!win) { appNotify('Allow pop-ups to print this document.'); return }
    win.document.write(`<!doctype html><html><head><title>${title}</title><style>body{font:14px Arial,sans-serif;color:#17212b;margin:36px}h1,h2{margin:0 0 8px}header{border-bottom:2px solid #136f63;padding-bottom:16px;margin-bottom:20px}.meta{color:#52616b;margin:4px 0}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{padding:9px;border-bottom:1px solid #d5dddf;text-align:left}th{background:#edf4f2}.amount{text-align:right}.total{font-size:20px;font-weight:bold;text-align:right;margin-top:24px}@media print{button{display:none}}</style></head><body>${html}<script>window.onload=()=>window.print()</script></body></html>`)
    win.document.close()
  }
  const openStatementPrint = () => {
    if (!statement) return
    const tenant = statement.tenancy
    const rows = statement.entries.map(entry => `<tr><td>${new Date(entry.date).toLocaleDateString('en-GB')}</td><td>${html(entry.description)}</td><td>${html(entry.reference || '')}</td><td class="amount">${entry.debit ? money(entry.debit, tenant.currency) : ''}</td><td class="amount">${entry.credit ? money(entry.credit, tenant.currency) : ''}</td><td class="amount">${money(entry.runningBalance, tenant.currency)}</td></tr>`).join('')
    printView('Rent statement', `<header><h1>${html(tenant.unit.property.name)}</h1><div class="meta">${html(tenant.unit.property.address)}</div><h2>Tenant Statement</h2><div>${html(tenant.tenantName)} · ${html(tenant.unit.unitCode)}</div></header><table><thead><tr><th>Date</th><th>Description</th><th>Reference</th><th>Rent due</th><th>Payment</th><th>Balance</th></tr></thead><tbody>${rows}</tbody></table><div class="total">Closing balance: ${money(statement.closingBalance, tenant.currency)}</div>`)
  }

  const Stat = ({ label, value, icon: Icon, tone }: { label: string; value: string; icon: any; tone: string }) => <div className="min-w-0 rounded-lg border bg-card p-3 sm:p-4"><div className="flex min-w-0 items-start justify-between gap-2"><div className="min-w-0 flex-1"><div className="break-words text-xs text-muted-foreground sm:text-sm">{label}</div><div className="mt-1 break-words text-base font-semibold leading-tight tabular-nums sm:text-lg">{value}</div></div><div className={`shrink-0 rounded-md p-1.5 sm:p-2 ${tone}`}><Icon className="h-4 w-4 sm:h-5 sm:w-5" /></div></div></div>

  if (tab === 'Purchases') return <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 py-4 sm:px-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold">Plot Purchases & Supplier Payments</h1><p className="mt-1 text-sm text-muted-foreground">Record supplier invoices, acquisition costs, cash paid, outstanding balances and supplier settlements.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4"/>Refresh</button></div>
    <div className="flex flex-wrap items-center justify-between gap-3"><label className="relative w-full sm:w-80"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search supplier, invoice, or plot" className="h-9 w-full rounded-md border bg-background pl-9 pr-3 text-sm"/></label>{can('canCreatePropertyLandPurchase') && unacquiredOwnedPlots.length > 0 && <button onClick={() => { setPlotPurchaseRequestKey(crypto.randomUUID()); setPlotSupplierId(''); setShowPlotPurchaseForm(true) }} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"><Plus className="h-4 w-4"/>Record plot purchase</button>}{can('canCreatePropertyLandPurchase') && !unacquiredOwnedPlots.length && can('canCreateProperties') && can('canCreatePropertyUnits') && <button onClick={() => navigate('/tenant/property-management/my-properties', { state: { openPropertyForm: 'land' } })} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"><Plus className="h-4 w-4"/>Add owned plot</button>}</div>
    {!unacquiredOwnedPlots.length && can('canCreatePropertyLandPurchase') && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">To record a new supplier purchase, first add an owned Land property and an available plot. The Add owned plot action opens Properties; it requires Manage Properties and Manage Property Units permissions.</p>}
    {!purchaseSuppliers.length && can('canCreatePropertyLandPurchase') && <p className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">No existing supplier is required. Enter the plot seller in the purchase form and JibuSales will create the Payables supplier profile automatically.</p>}
    {can('canRecordPropertyLandPurchasePayment') && !can('canViewPropertyLandPurchases') && <p className="rounded-md border p-3 text-sm text-muted-foreground">To settle an existing supplier invoice and access its receipt, this role also needs View Plot Purchases.</p>}
     {loading ? <div className="py-20 text-center text-muted-foreground">Loading plot purchases…</div> : can('canViewPropertyLandPurchases') ? <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[1000px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Purchase / date</th><th className="p-3">Supplier / invoice</th><th className="p-3">Plot</th><th className="p-3 text-right">Cost</th><th className="p-3 text-right">Paid</th><th className="p-3 text-right">Balance</th><th className="p-3">Due / status</th><th className="p-3">Actions</th></tr></thead><tbody>{filteredPlotPurchases.map(row => <tr key={row.id} className="border-t"><td className="p-3 font-medium">{row.purchaseNo}<div className="text-xs text-muted-foreground">{new Date(row.purchaseDate).toLocaleDateString('en-GB')}</div></td><td className="p-3">{row.supplier.name}<div className="text-xs text-muted-foreground">{row.supplierRef || 'No supplier invoice reference'}</div></td><td className="p-3">{row.property.name}<div className="text-xs text-muted-foreground">{row.unit.unitCode}{row.unit.areaSize ? ` · ${row.unit.areaSize} ${row.unit.areaUnit || ''}` : ''}{row.unit.plotNumber ? ` · Plot ${row.unit.plotNumber}` : ''}{row.unit.blockNumber ? ` · Block ${row.unit.blockNumber}` : ''}</div></td><td className="p-3 text-right">{money(row.total, row.unit.currency)}</td><td className="p-3 text-right">{money(row.amountPaid, row.unit.currency)}</td><td className="p-3 text-right font-semibold">{money(row.balance, row.unit.currency)}</td><td className="p-3"><span className="capitalize">{row.paymentStatus}</span><div className="text-xs text-muted-foreground">{row.dueDate ? `Due ${new Date(row.dueDate).toLocaleDateString('en-GB')}` : 'No balance due'}</div></td><td className="p-3"><div className="flex gap-2">{can('canRecordPropertyLandPurchasePayment') && row.balance > 0 && <button onClick={() => setPlotPurchasePaymentTarget(row)} className="rounded border px-2 py-1.5 text-xs">Pay supplier</button>}{row.payments?.map((payment: any) => <button key={payment.id} onClick={() => void printPlotPurchaseReceipt(payment.id)} title={`Print receipt ${payment.receiptNo}`} className="rounded border p-2"><Printer className="h-4 w-4"/></button>)}</div></td></tr>)}</tbody></table>{!filteredPlotPurchases.length && <p className="p-8 text-center text-sm text-muted-foreground">No plot purchases recorded yet.</p>}</div> : <p className="rounded-md border p-4 text-sm text-muted-foreground">You have purchase permissions, but need View Plot Purchases permission to see invoice records.</p>}
    {showPlotPurchaseForm && <Modal title="Record owned plot purchase" wide onClose={() => setShowPlotPurchaseForm(false)}>
      <form onSubmit={createPlotPurchase}>
        <label className="mb-3 block text-sm">Available owned plot<select name="unitId" required className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Select plot</option>{unacquiredOwnedPlots.map(unit => <option key={unit.id} value={unit.id}>{unit.propertyName} · {unit.unitCode}</option>)}</select></label>
        <label className="mb-3 block text-sm">Existing Payables supplier (optional)<select name="supplierId" value={plotSupplierId} onChange={event => setPlotSupplierId(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Enter seller details below; supplier profile is created/reactivated automatically</option>{purchaseSuppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}{supplier.phone ? ` · ${supplier.phone}` : ''}{supplier.status === 'inactive' ? ' · inactive, will reactivate' : ''}</option>)}</select></label>
        {!plotSupplierId && <div className="mb-3 grid gap-3 rounded-md border p-3 sm:grid-cols-2"><p className="text-xs text-muted-foreground sm:col-span-2">The seller will be matched or created in Payables and activated when this purchase is saved. Blocked suppliers require administrator review.</p><label className="block text-sm">Plot seller name<input name="sellerName" required maxLength={160} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Phone<input name="sellerPhone" maxLength={40} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Email<input name="sellerEmail" type="email" maxLength={160} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Address<input name="sellerAddress" maxLength={500} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label></div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">Land purchase price<input name="purchasePrice" type="number" min="0.01" step="0.01" required className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="block text-sm">Capitalized acquisition costs<input name="capitalizedCosts" type="number" min="0" step="0.01" defaultValue="0" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="block text-sm">Recoverable input tax<input name="recoverableTax" type="number" min="0" step="0.01" defaultValue="0" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="block text-sm">Supplier invoice / reference<input name="supplierRef" maxLength={120} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="block text-sm">Purchase date<input name="purchaseDate" type="date" required defaultValue={today()} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="block text-sm">Due date (required for unpaid balance)<input name="dueDate" type="date" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
        </div>
        {can('canRecordPropertyLandPurchasePayment') && <>
          <label className="mt-3 block text-sm">Paid at purchase<input name="amountPaid" type="number" min="0" step="0.01" defaultValue="0" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="mt-3 block text-sm">Payment account (required only when paying now)<select name="cashAccountId" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">No initial payment</option>{paymentAccounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.type}</option>)}</select></label>
          <label className="mt-3 block text-sm">Transaction reference<input name="transactionRef" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
        </>}
        <label className="mt-3 block text-sm">Notes<Textarea name="notes" aiWritingField="plot purchase notes" rows={3} className="mt-1 w-full rounded-md border bg-background p-3"/></label>
        <p className="mt-3 text-xs text-muted-foreground">Land price and directly attributable costs become land inventory. Recoverable tax is recorded separately. Credit purchases require active Payables accounting mappings; the supplier balance and general ledger are updated together.</p>
        <Submit busy={busy} label="Record purchase & post"/>
      </form>
    </Modal>}
    {plotPurchasePaymentTarget && <Modal title={`Pay plot supplier · ${plotPurchasePaymentTarget.purchaseNo}`} onClose={() => setPlotPurchasePaymentTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Supplier: {plotPurchasePaymentTarget.supplier.name}. Outstanding: {money(plotPurchasePaymentTarget.balance, plotPurchasePaymentTarget.unit.currency)}. Overpayment is blocked.</p><form onSubmit={recordPlotPurchasePayment}><Fields fields={['amount','paymentDate','transactionRef','notes']} defaults={{ paymentDate: today() }}/><PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/><Submit busy={busy} label="Record payment & print receipt"/></form></Modal>}
  </div>

  return <div className="mx-auto min-w-0 w-full max-w-full space-y-5 px-2 py-4 sm:max-w-[1600px] sm:px-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold">{tab === 'Sales' ? 'Plot Sales & Installments' : tab === 'Properties' ? (agentWorkspace && !landlordWorkspace ? 'Managed Properties' : landlordWorkspace && !agentWorkspace ? 'My Properties' : 'Properties') : agentWorkspace && !landlordWorkspace ? 'Property Agent Workspace' : landlordWorkspace && !agentWorkspace ? 'Landlord Workspace' : 'Property Management'}</h1><p className="mt-1 text-sm text-muted-foreground">{tab === 'Sales' ? 'Sell owned land or broker landlord plots with installment schedules, buyer balances and posted receipts.' : tab === 'Properties' ? 'Add or manage land properties, then add available plots before recording supplier purchases.' : agentWorkspace && !landlordWorkspace ? 'Manage landlord clients, assigned properties, rent collection and client reporting.' : 'Monitor properties, occupancy, tenancy agreements and rental performance.'}</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4" /> Refresh</button></div>
    {overview && <div className="grid min-w-0 grid-cols-1 gap-2 min-[380px]:grid-cols-2 sm:gap-3 lg:grid-cols-4"> <Stat label="Properties" value={String(overview.properties || 0)} icon={Building2} tone="bg-emerald-50 text-emerald-700"/><Stat label="Units occupied" value={`${overview.occupied || 0} / ${overview.units || 0}`} icon={Home} tone="bg-sky-50 text-sky-700"/><Stat label="Monthly rent roll" value={money(overview.monthlyRentRoll)} icon={CalendarDays} tone="bg-indigo-50 text-indigo-700"/><Stat label="Collected this month" value={money(overview.collectedThisMonth)} icon={Wallet} tone="bg-green-50 text-green-700"/><Stat label="Outstanding rent" value={money(overview.outstandingRent)} icon={ReceiptText} tone="bg-amber-50 text-amber-700"/><Stat label="Overdue arrears" value={money(overview.arrears)} icon={AlertTriangle} tone="bg-rose-50 text-rose-700"/><Stat label="Active tenancies" value={String(overview.activeTenancies || 0)} icon={Users} tone="bg-cyan-50 text-cyan-700"/><Stat label="Vacant units" value={String(overview.vacant || 0)} icon={Home} tone="bg-slate-100 text-slate-700"/></div>}
    <div className="flex flex-wrap items-center justify-end gap-2 border-b pb-3"><label className="relative w-full sm:w-72"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search property or tenant" className="h-9 w-full rounded-md border bg-background pl-9 pr-3 text-sm"/></label>{(tab === 'Reports' && can('canViewPropertyReports') || tab === 'Collections' && can('canViewPropertyCollections')) && <>{agentWorkspace && <select aria-label="Filter by landlord" value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="">All landlord clients</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select>}<input aria-label="From date" type="date" value={reportFrom} onChange={e => setReportFrom(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm"/><input aria-label="To date" type="date" value={reportTo} onChange={e => setReportTo(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm"/></>}</div>
    {loading ? <div className="py-20 text-center text-muted-foreground">Loading portfolio…</div> : ['Portfolio', 'Clients', 'Properties'].includes(tab) ? <div className="space-y-6">
      {(tab === 'Portfolio' || tab === 'Clients') && <section className="space-y-3"><div className="flex items-center justify-between"><div><h2 className="font-semibold">{agentWorkspace && !landlordWorkspace ? 'Landlord clients' : 'Owner portfolios'}</h2><p className="text-sm text-muted-foreground">Keep property ownership separate from the business that manages the property.</p></div>{can('canCreatePropertyOwners') && <button onClick={() => { setEditingOwner(null); setShowOwnerForm(true) }} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><Plus className="h-4 w-4"/> Add owner</button>}</div>
        {owners.length > 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{owners.map(owner => { const saleBalance = saleOwnerBalances.find(row => row.id === owner.id)?.balance || 0; return <div key={owner.id} className="rounded-lg border p-4"><div className="font-medium">{owner.name}</div><div className="mt-1 text-sm text-muted-foreground">{owner.phone || owner.email || 'Owner contact not provided'}</div><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{owner._count?.properties || 0} properties{saleBalance > 0 ? ` · Sale proceeds due ${money(saleBalance)}` : ''}</span><div className="flex flex-wrap gap-2">{can('canEditPropertyOwners') && <button onClick={() => { setEditingOwner(owner); setShowOwnerForm(true) }} className="inline-flex items-center gap-1 rounded border px-3 py-1.5 text-sm"><Pencil className="h-4 w-4"/> Edit owner</button>}{can('canCreateProperties') && <button onClick={() => { setEditingProperty(null); setPropertyFormType('residential'); setPropertyFormOwnerId(owner.id); setShowPropertyForm(true) }} className="inline-flex items-center gap-1 rounded border px-3 py-1.5 text-sm"><Plus className="h-4 w-4"/> Add property</button>}{can('canRecordOwnerPayout') && <button disabled={!paymentAccounts.length} onClick={() => { setPayoutKind('rent'); setPayoutTarget(owner) }} className="rounded border px-3 py-1.5 text-sm disabled:opacity-50">Pay rent</button>}{can('canRecordOwnerPayout') && saleBalance > 0 && <button disabled={!paymentAccounts.length} onClick={() => { setPayoutKind('plot_sale'); setPayoutTarget(owner) }} className="rounded border px-3 py-1.5 text-sm disabled:opacity-50">Pay sale proceeds</button>}</div></div></div>})}</div>}
      </section>}
      {(tab === 'Portfolio' || tab === 'Properties') && <section className="space-y-3"><div className="flex items-center justify-between"><div><h2 className="font-semibold">{agentWorkspace && !landlordWorkspace ? 'Managed properties' : 'My properties'}</h2><p className="text-sm text-muted-foreground">Each property has its own address and city; the same landlord may own multiple properties.</p></div>{can('canCreateProperties') && <button onClick={() => { setEditingProperty(null); setPropertyFormType('residential'); setPropertyFormOwnerId(''); setShowPropertyForm(true) }} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"><Plus className="h-4 w-4"/> Add property</button>}</div>
        <div className="space-y-3">{filteredProperties.map(property => <article key={property.id} className="rounded-lg border"><div className="flex flex-wrap items-start justify-between gap-3 border-b p-4"><div><h3 className="font-semibold">{property.name}</h3><p className="text-sm text-muted-foreground">{property.address}{property.city ? `, ${property.city}` : ''}</p><p className="mt-1 text-xs text-muted-foreground">{property.owner?.name || 'Business-owned portfolio'} · {property.propertyType}{property.owner && property.managementFeeType && Number(property.managementFeeValue) > 0 ? ` · mgmt fee ${property.managementFeeType === 'percent' ? `${property.managementFeeValue}% of rent` : `${money(Number(property.managementFeeValue))} per unit per period`}` : ''}</p></div><div className="flex flex-wrap gap-2">{can('canEditProperties') && <button onClick={() => setEditingProperty(property)} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><Pencil className="h-4 w-4"/> Edit property</button>}{can('canCreatePropertyUnits') && <button onClick={() => setUnitProperty(property)} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><Plus className="h-4 w-4"/> {property.propertyType === 'land' ? 'Add plot' : 'Add unit'}</button>}</div></div>
          {property.units.length ? <div className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-3">{property.units.map(unit => { const parcel = [unit.areaSize ? `${unit.areaSize} ${unit.areaUnit || ''}` : '', unit.frontage && unit.depth ? `${unit.frontage} × ${unit.depth} ${unit.dimensionUnit || ''}` : '', unit.blockNumber ? `Block ${unit.blockNumber}` : '', unit.plotNumber ? `Plot ${unit.plotNumber}` : '', unit.titleReference ? `Title ${unit.titleReference}` : '', unit.landTenure || ''].filter(Boolean).join(' · '); return <div key={unit.id} className="rounded-md bg-muted/40 p-3"><div className="flex justify-between gap-2"><strong>{unit.unitCode}</strong><span className={`text-xs font-medium ${unit.status === 'occupied' ? 'text-emerald-700' : 'text-slate-500'}`}>{unit.status}</span></div>{property.propertyType === 'land' ? <div className="mt-1 text-sm">{property.owner ? `Brokered for ${property.owner.name}` : `Recorded cost ${money(unit.acquisitionCost || 0, unit.currency)}`}</div> : <div className="mt-1 text-sm">{money(unit.rentAmount, unit.currency)} / month</div>}<div className="mt-1 text-xs text-muted-foreground">{unit.unitType || (property.propertyType === 'land' ? 'Plot' : 'Rental unit')}{parcel ? ` · ${parcel}` : property.propertyType === 'land' ? ' · Plot area not recorded' : ''}{unit.currentBalance ? ` · Balance ${money(unit.currentBalance, unit.currency)}` : ''}</div>{can('canEditPropertyUnits') && <button onClick={() => setEditingPlot({ ...unit, propertyType: property.propertyType })} className="mt-2 inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"><Pencil className="h-3 w-3"/>{property.propertyType === 'land' ? 'Edit plot details' : 'Edit unit'}</button>}{property.propertyType !== 'land' && (can('canViewPropertyPortfolio') || can('canEditPropertyUnits')) && <button onClick={() => void openRentRateHistory(unit)} className="ml-2 mt-2 inline-flex items-center gap-1 rounded border px-2 py-1 text-xs">Rent history</button>}{property.propertyType === 'land' && !property.owner && !Number(unit.acquisitionCost || 0) && can(['canCreatePropertyLandInventory', 'canEditPropertyLandInventory']) && <button onClick={() => void recordExistingPlotCost(unit)} className="ml-2 mt-2 rounded border px-2 py-1 text-xs">Record opening cost</button>}</div>})}</div> : <p className="p-4 text-sm text-muted-foreground">No units yet.</p>}</article>)}</div>
      </section>}
    </div> : tab === 'Units' ? <section className="space-y-3"><div><h2 className="font-semibold">Rental units</h2><p className="text-sm text-muted-foreground">Occupancy, rent terms and current tenant balance by unit.</p></div><div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[760px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Property / unit</th><th className="p-3">Landlord</th><th className="p-3">Type</th><th className="p-3">Status</th><th className="p-3 text-right">Monthly rent</th><th className="p-3 text-right">Tenant balance</th><th className="p-3 text-right">Actions</th></tr></thead><tbody>{filteredProperties.flatMap(property => property.units.map(unit => <tr key={unit.id} className="border-t"><td className="p-3">{property.name}<div className="text-xs text-muted-foreground">{unit.unitCode}</div></td><td className="p-3">{property.owner?.name || 'Own portfolio'}</td><td className="p-3">{unit.unitType || 'Rental unit'}</td><td className="p-3">{unit.status}</td><td className="p-3 text-right">{money(unit.rentAmount, unit.currency)}</td><td className="p-3 text-right">{money(unit.currentBalance, unit.currency)}</td><td className="p-3 text-right">{can('canEditPropertyUnits') && <button onClick={() => setEditingPlot({ ...unit, propertyType: filteredProperties.find(property => property.units.some(item => item.id === unit.id))?.propertyType || 'residential' })} className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"><Pencil className="h-3 w-3"/>Edit</button>}</td></tr>))}</tbody></table>{!filteredProperties.some(property => property.units.length) && <p className="p-6 text-center text-sm text-muted-foreground">No rental units found.</p>}</div></section> : tab === 'Tenancies' ? <section className="space-y-3"><div className="flex items-center justify-between"><div><h2 className="font-semibold">Tenancies & agreements</h2><p className="text-sm text-muted-foreground">Monthly rent is charged to the tenant ledger automatically.</p></div>{can('canCreateTenancies') && <button disabled={!availableUnits.length} onClick={() => setShowTenancyForm(true)} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"><Plus className="h-4 w-4"/> New tenancy</button>}</div>
      <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[900px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Tenant</th><th className="p-3">Property / unit</th><th className="p-3">Rent / due</th><th className="p-3">Agreement</th><th className="p-3">Balance</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead><tbody>{filteredTenancies.map(row => {
        const actions = [
          ...(can('canViewTenancyDocuments') || can('canUploadTenancyDocuments') || can('canDeleteTenancyDocuments') ? [{ label: 'Documents', onClick: () => void openDocuments(row) }] : []),
          ...(can('canEditTenancies') ? [{ label: 'Edit tenancy', onClick: () => setEditingTenancy(row) }] : []),
          ...(can('canViewPropertyStatements') ? [{ label: 'View statement', onClick: () => void openStatement(row) }] : []),
          ...(can('canEditRentPeriods') ? [{ label: 'Correct rent periods', onClick: () => void openRentPeriods(row) }] : []),
          ...(can('canRecordRentPayment') && (row.status === 'active' || (row.status === 'ended' && Number(row.balance || 0) > 0.01)) ? [{ label: row.status === 'ended' ? 'Settle outstanding balance' : 'Collect rent', onClick: () => startRentPayment(row) }] : []),
          ...(can('canWriteOffRentCharges') && Number(row.balance || 0) > 0.01 ? [{ label: 'Write off arrears', onClick: () => { setWriteOffTarget(row); setWriteOffReason(''); setWriteOffDate('') } }] : []),
          ...(can('canRecordTenantDeposit') && Number(row.depositRequired || 0) > Number(row.depositHeld || 0) ? [{ label: 'Optional deposit', onClick: () => setDepositTarget(row) }] : []),
          ...(can('canApplyTenantDepositToRent') && Number(row.depositHeld || 0) > 0 && Number(row.arrearsMonths || 0) >= 2 ? [{ label: 'Apply deposit to rent', onClick: () => setDepositApplyTarget(row) }] : []),
          ...((can('canRefundTenantDeposit') || can(['canVoidRentPayment', 'canRefundTenantDeposit'])) && Number(row.depositHeld || 0) > 0 ? [{ label: 'Refund deposit', onClick: () => setDepositRefundTarget(row) }] : []),
          ...(can('canEndTenancies') && row.status === 'active' ? [{ label: 'End tenancy', onClick: () => void endTenancy(row) }] : []),
          ...(can('canReactivateTenancies') && (row.status === 'ended' || (row.status === 'active' && Boolean(row.endDate))) ? [{ label: row.status === 'ended' ? 'Reactivate tenancy' : 'Resume rent schedule', onClick: () => void reactivateTenancy(row) }] : []),
        ]
        return <tr key={row.id} className="border-t"><td className="p-3"><div className="font-medium">{row.tenantName}</div><div className="mt-1 flex flex-col gap-1 text-xs"><RenterContactActions phone={row.phone} alternatePhone={row.alternatePhone}/>{!row.phone && !row.alternatePhone && <span className="text-muted-foreground">{row.email || 'No contact details'}</span>}</div></td><td className="p-3">{row.unit.property.name}<div className="text-xs text-muted-foreground">{row.unit.unitCode}</div></td><td className="p-3">{money(row.rentAmount, row.currency)}<div className="text-xs text-muted-foreground">Per month</div></td><td className="p-3">{row.agreementRef || '—'}<div className="text-xs text-muted-foreground">Rent from {monthInput(row.startDate)}{row.status === 'ended' && row.endDate ? ` · moved out ${monthInput(row.endDate)}` : ' · occupancy ongoing'}</div>{row.advanceMonthsRequired != null && <div className="text-xs text-muted-foreground">{row.advanceMonthsRequired} rent months in advance · {row.depositMonthsRequired ?? 0} deposit months</div>}</td><td className="p-3"><div>{money(row.balance, row.currency)}</div>{Number(row.rentAdvanceBalance || 0) > 0 && <div className="text-xs text-emerald-700">Rent paid ahead {money(row.rentAdvanceBalance, row.currency)}</div>}{row.overdueBalance > 0 && <div className="text-xs text-rose-700">Overdue {money(row.overdueBalance, row.currency)}</div>}{Number(row.writtenOffBalance || 0) > 0 && <div className="text-xs text-muted-foreground">Written off {money(row.writtenOffBalance, row.currency)}</div>}<div className="text-xs text-muted-foreground">Deposit held {money(row.depositHeld || 0, row.currency)}</div></td><td className="p-3">{row.status}</td><td className="p-3 text-right">{actions.length > 0 && <RenterActions actions={actions}/>}</td></tr>
      })}</tbody></table>{!filteredTenancies.length && <p className="p-8 text-center text-sm text-muted-foreground">No tenancies found.</p>}</div>
    </section> : <section className="space-y-5">{tab === 'Sales' && <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Land & plot contracts</h2><p className="text-sm text-muted-foreground">Sale contracts post to the customer ledger and accounting journal. Payments are allocated oldest installment first.</p></div>{can('canCreatePropertySale') && <button disabled={!availablePlots.length || !saleBuyers.length} onClick={() => setShowSaleForm(true)} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"><Plus className="h-4 w-4"/> New plot sale</button>}</div>{!availablePlots.length && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">No available plots. Add a Land property and at least one available plot first.</p>}<div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[1050px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Contract / date</th><th className="p-3">Buyer</th><th className="p-3">Plot / ownership</th><th className="p-3 text-right">Agreed</th><th className="p-3 text-right">Paid</th><th className="p-3 text-right">Balance</th><th className="p-3">Plan / status</th><th className="p-3">Actions</th></tr></thead><tbody>{filteredPlotSales.map(sale => <tr key={sale.id} className="border-t"><td className="p-3 font-medium">{sale.saleNo}<div className="text-xs text-muted-foreground">{new Date(sale.saleDate).toLocaleDateString('en-GB')}</div></td><td className="p-3">{sale.buyer.name}<div className="text-xs text-muted-foreground">{sale.buyer.phone || sale.buyer.email || 'Customer account'}</div></td><td className="p-3">{sale.property.name} · {sale.unit.unitCode}<div className="text-xs text-muted-foreground">{sale.saleMode === 'brokered' ? `Owner: ${sale.owner?.name || '—'}` : `Owned · cost ${money(sale.costBasis, sale.unit.currency)}`}</div></td><td className="p-3 text-right">{money(sale.salePrice, sale.unit.currency)}</td><td className="p-3 text-right">{money(sale.amountPaid, sale.unit.currency)}</td><td className="p-3 text-right font-semibold">{money(sale.balance, sale.unit.currency)}</td><td className="p-3">{sale.paymentPlan === 'full' ? 'Full payment' : `${sale.installmentCount} ${sale.installmentFrequency} installments`}<div className="text-xs capitalize text-muted-foreground">{sale.status}</div></td><td className="p-3"><div className="flex gap-2"><button onClick={() => printPlotInvoice(sale)} title="Print agreement / invoice" aria-label="Print agreement / invoice" className="rounded border p-2"><Printer className="h-4 w-4"/></button>{can('canRecordPropertySalePayment') && sale.status === 'active' && sale.balance > 0.01 && <button onClick={() => setSalePaymentTarget(sale)} className="rounded border px-2 py-1.5 text-xs">Record payment</button>}{sale.payments?.map((payment: any) => <button key={payment.id} onClick={() => void printPlotReceipt(payment.id)} title={`Reprint ${payment.receiptNo}`} className="rounded border p-2"><ReceiptText className="h-4 w-4"/></button>)}{can('canCancelPropertySale') && sale.status === 'active' && <button onClick={() => void cancelPlotSale(sale)} title="Cancel sale" className="rounded border px-2 py-1.5 text-xs text-rose-700">Cancel</button>}</div></td></tr>)}</tbody></table>{!filteredPlotSales.length && <p className="p-8 text-center text-sm text-muted-foreground">No plot sales have been recorded.</p>}</div></div>}{tab === 'Reports' && can('canViewPropertyReports') && <div className="grid grid-cols-2 gap-3 lg:grid-cols-5"><Stat label="Rent charged" value={money(report?.summary.rentCharged)} icon={FileText} tone="bg-sky-50 text-sky-700"/><Stat label="Collected in period" value={money(report?.summary.collected)} icon={Wallet} tone="bg-emerald-50 text-emerald-700"/><Stat label="Period outstanding" value={money(report?.summary.periodOutstanding)} icon={ReceiptText} tone="bg-amber-50 text-amber-700"/><Stat label="Rent written off" value={money(report?.summary.rentWrittenOff)} icon={AlertTriangle} tone="bg-rose-50 text-rose-700"/><Stat label="Persistent arrears" value={String(report?.summary.persistentArrearsCount || 0)} icon={AlertTriangle} tone="bg-rose-50 text-rose-700"/></div>}{tab === 'Reports' && <div className="space-y-3"><h2 className="font-semibold">Rent arrears</h2>{can('canViewPropertyReports') ? <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[600px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Tenant / unit</th><th className="p-3">Owner</th><th className="p-3">Overdue</th><th className="p-3">Periods</th></tr></thead><tbody>{filteredArrears.map(row => <tr key={row.tenancyId} className="border-t"><td className="p-3">{row.tenantName}<div className="text-xs text-muted-foreground">{row.propertyName} · {row.unitCode}</div></td><td className="p-3">{row.ownerName}</td><td className="p-3 text-rose-700">{money(row.overdueBalance)}</td><td className="p-3">{row.overduePeriods}{row.persistentArrears && <span className="ml-2 text-xs font-medium text-rose-700">Persistent</span>}</td></tr>)}</tbody></table>{!filteredArrears.length && <p className="p-5 text-sm text-muted-foreground">No rent arrears.</p>}</div> : <p className="text-sm text-muted-foreground">You need the Property Reports permission to view arrears.</p>}</div>}
      {tab === 'Collections' && can('canViewPropertyCollections') && <div className="space-y-3"><h2 className="font-semibold">Rent settlements</h2><div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[650px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Date / reference</th><th className="p-3">Tenant / property</th><th className="p-3">Method / status</th><th className="p-3 text-right">Amount</th><th className="p-3">Actions</th></tr></thead><tbody>{filteredPayments.map(row => { const openingSettlement = row.paymentType === 'opening_settlement'; return <tr key={row.id} className="border-t"><td className="p-3">{new Date(row.paymentDate).toLocaleDateString('en-GB')}<div className="text-xs text-muted-foreground">{row.receiptNo}</div></td><td className="p-3">{row.tenancy?.tenantName}<div className="text-xs text-muted-foreground">{row.tenancy?.unit?.property?.name} · {row.tenancy?.unit?.unitCode}</div></td><td className="p-3">{openingSettlement ? 'Historical rent settled (non-cash)' : row.paymentType === 'deposit_application' ? 'Security deposit applied (non-cash)' : row.paymentMethod}<div className={`text-xs ${row.status === 'void' ? 'text-rose-700' : 'text-emerald-700'}`}>{row.status === 'void' ? `Voided: ${row.voidReason || ''}` : openingSettlement ? 'Opening balance entry' : 'Posted'}</div></td><td className="p-3 text-right">{money(row.amount, row.tenancy?.currency)}</td><td className="p-3"><div className="flex gap-2">{!openingSettlement && <button onClick={() => void openReceipt(row.id)} title="Print receipt" className="rounded border p-2"><Printer className="h-4 w-4"/></button>}{(can('canVoidRentPayment') || can(['canVoidRentPayment', 'canRefundTenantDeposit'])) && row.status === 'posted' && <button onClick={() => void voidPayment(row)} className="rounded border px-2 text-xs text-rose-700">Void</button>}</div></td></tr>})}</tbody></table>{!filteredPayments.length && <p className="p-5 text-sm text-muted-foreground">No rent settlements recorded yet.</p>}</div></div>}
      {tab === 'Maintenance' && (can('canViewMaintenanceRequests') || can('canCreateMaintenanceRequests') || can('canEditMaintenanceRequests')) && <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Maintenance</h2><p className="text-sm text-muted-foreground">Plan preventive upkeep, handle repair requests, assign work and track actual costs for each property.</p></div>{can('canCreateMaintenanceRequests') && <button onClick={() => setMaintenanceTarget('new')} className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"><Plus className="h-4 w-4"/> New request</button>}</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Open work" value={String(maintenanceRows.filter(row => ['open', 'scheduled', 'in_progress', 'on_hold', 'awaiting_parts'].includes(row.status)).length)} icon={Wrench} tone="bg-sky-50 text-sky-700"/><Stat label="Urgent" value={String(maintenanceRows.filter(row => row.priority === 'urgent' && !['completed', 'cancelled'].includes(row.status)).length)} icon={AlertTriangle} tone="bg-rose-50 text-rose-700"/><Stat label="Overdue" value={String(maintenanceRows.filter(row => row.dueAt && new Date(row.dueAt) < new Date() && !['completed', 'cancelled'].includes(row.status)).length)} icon={CalendarDays} tone="bg-amber-50 text-amber-700"/><Stat label="Completed" value={String(maintenanceRows.filter(row => row.status === 'completed').length)} icon={FileText} tone="bg-emerald-50 text-emerald-700"/></div>
        <div className="flex flex-wrap items-center gap-2"><select value={maintenanceStatusFilter} onChange={event => setMaintenanceStatusFilter(event.target.value)} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="">All statuses</option>{['open','scheduled','in_progress','on_hold','awaiting_parts','completed','cancelled'].map(value => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select><select value={maintenancePriorityFilter} onChange={event => setMaintenancePriorityFilter(event.target.value)} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="">All priorities</option>{['urgent','high','normal','low'].map(value => <option key={value} value={value}>{value}</option>)}</select><select value={maintenanceCategoryFilter} onChange={event => setMaintenanceCategoryFilter(event.target.value)} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="">All categories</option>{['general','plumbing','electrical','structural','appliance','painting','cleaning','security','garden','other'].map(value => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select></div>
        <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[1050px] text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-3">Request / type</th><th className="p-3">Property / tenant</th><th className="p-3">Assigned / vendor</th><th className="p-3">Schedule / due</th><th className="p-3">Priority / status</th><th className="p-3 text-right">Estimate / actual</th><th className="p-3 text-right">Actions</th></tr></thead><tbody>{filteredMaintenance.map(row => { const overdue = row.dueAt && new Date(row.dueAt) < new Date() && !['completed', 'cancelled'].includes(row.status); return <tr key={row.id} className="border-t"><td className="p-3"><div className="font-medium">{row.title}</div><div className="text-xs capitalize text-muted-foreground">{row.requestType || 'corrective'} · {row.category?.replace(/_/g, ' ')}</div>{row.description && <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground" title={row.description}>{row.description}</div>}</td><td className="p-3">{row.property?.name || 'Unassigned'}<div className="text-xs text-muted-foreground">{[row.unit?.unitCode, row.tenancy?.tenantName].filter(Boolean).join(' · ') || 'No unit or tenant link'}{row.reportedByName ? ` · reported by ${row.reportedByName}` : ''}</div></td><td className="p-3">{row.assignedTo || 'Unassigned'}<div className="text-xs text-muted-foreground">{row.vendorName || 'No contractor'}{row.contactPhone ? ` · ${row.contactPhone}` : ''}</div></td><td className="p-3">{row.scheduledFor ? new Date(row.scheduledFor).toLocaleDateString('en-GB') : 'Not scheduled'}<div className={`text-xs ${overdue ? 'font-medium text-rose-700' : 'text-muted-foreground'}`}>{row.dueAt ? `${overdue ? 'Overdue · ' : 'Due · '}${new Date(row.dueAt).toLocaleDateString('en-GB')}` : 'No due date'}</div></td><td className="p-3"><span className={`capitalize ${row.priority === 'urgent' ? 'font-semibold text-rose-700' : row.priority === 'high' ? 'font-medium text-amber-700' : ''}`}>{row.priority}</span><div className="text-xs capitalize text-muted-foreground">{row.status.replace(/_/g, ' ')}</div></td><td className="p-3 text-right">{row.estimatedCost != null ? money(row.estimatedCost) : '—'}<div className="text-xs text-muted-foreground">Actual {row.actualCost ?? row.cost != null ? money(Number(row.actualCost ?? row.cost)) : '—'}</div></td><td className="p-3 text-right">{can('canEditMaintenanceRequests') && <button onClick={() => setMaintenanceTarget(row)} className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"><Pencil className="h-3 w-3"/> Update</button>}</td></tr>})}</tbody></table>{!filteredMaintenance.length && <p className="p-8 text-center text-sm text-muted-foreground">No requests match these filters.</p>}</div>
        <p className="text-xs text-muted-foreground">Cost tracking here is operational only. Record paid bills or contractor expenses in Payables/Expenses to post them to accounting.</p>
      </div>}
    </section>}

    {showOwnerForm && <Modal title={editingOwner ? 'Edit landlord / owner' : 'Add landlord / owner'} onClose={() => { setShowOwnerForm(false); setEditingOwner(null) }}><form onSubmit={saveOwner}><Fields fields={['name','phone','email','address']} defaults={{ name: editingOwner?.name || '', phone: editingOwner?.phone || '', email: editingOwner?.email || '', address: editingOwner?.address || '' }}/><Submit busy={busy} label={editingOwner ? 'Save owner' : 'Add owner'}/></form></Modal>}
    {(showPropertyForm || editingProperty) && <Modal title={editingProperty ? 'Edit managed property' : 'Add property'} onClose={() => { setShowPropertyForm(false); setEditingProperty(null); setPropertyFormOwnerId('') }}><form onSubmit={saveProperty}><Fields fields={['name','address','city']} defaults={{ name: editingProperty?.name || '', address: editingProperty?.address || '', city: editingProperty?.city || '' }}/><p className="-mt-1 mb-3 text-xs text-muted-foreground">For an active tenancy, this property location is shown as the tenant address in Receivables. The tenant’s saved personal address is preserved.</p><label className="mb-3 block text-sm">Type<select name="propertyType" defaultValue={editingProperty?.propertyType || propertyFormType} disabled={Boolean(editingProperty?.units.length)} className="mt-1 w-full rounded-md border bg-background p-2 disabled:bg-muted"><option value="residential">Residential</option><option value="commercial">Commercial</option><option value="mixed_use">Mixed use</option><option value="industrial">Industrial</option><option value="land">Land / plots</option><option value="other">Other</option></select></label><label className="mb-3 block text-sm">Owner portfolio<select name="ownerId" defaultValue={editingProperty?.ownerId || editingProperty?.owner?.id || propertyFormOwnerId} disabled={Boolean(editingProperty?.units.length)} className="mt-1 w-full rounded-md border bg-background p-2 disabled:bg-muted"><option value="">Business-owned portfolio</option>{owners.map(owner => <option value={owner.id} key={owner.id}>{owner.name}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">The same landlord can be selected for multiple properties. Each property keeps its own location.{editingProperty?.units.length ? ' Ownership stays locked after units or plots are linked to protect existing rent and sale history.' : ''}</span></label><div className="mb-3 grid gap-3 sm:grid-cols-2"><label className="block text-sm">Management fee<select name="managementFeeType" defaultValue={editingProperty?.managementFeeType || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">None</option><option value="percent">Percent of rent</option><option value="fixed">Fixed amount per unit per period</option></select></label><label className="block text-sm">Fee value<input name="managementFeeValue" type="number" min="0" step="0.01" defaultValue={editingProperty?.managementFeeValue || ''} placeholder={editingProperty?.managementFeeType === 'percent' ? 'e.g. 10 for 10%' : 'e.g. 50.00'} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label></div><p className="-mt-2 mb-3 text-xs text-muted-foreground">Only applies to owner-managed properties: each new rent charge splits into your management fee (recorded as fee income) and the owner&apos;s share (net payable). Changes apply to charges created afterwards.</p><Submit busy={busy} label={editingProperty ? 'Save property' : 'Add property'}/></form></Modal>}
    {unitProperty && <Modal title={`${unitProperty.propertyType === 'land' ? 'Add plot' : 'Add unit'} · ${unitProperty.name}`} onClose={() => setUnitProperty(null)}><form onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); const body: Record<string, FormDataEntryValue | number> = { unitCode: f.get('unitCode') || '', unitType: f.get('unitType') || '', rentAmount: unitProperty.propertyType === 'land' ? 0 : Number(f.get('rentAmount') || 0) }; if (unitProperty.propertyType === 'land') Object.assign(body, { areaSize: f.get('areaSize'), areaUnit: f.get('areaUnit'), frontage: f.get('frontage'), depth: f.get('depth'), dimensionUnit: f.get('dimensionUnit'), plotNumber: f.get('plotNumber'), blockNumber: f.get('blockNumber'), titleReference: f.get('titleReference'), landTenure: f.get('landTenure') }); void createRecord(`/api/property-management/properties/${unitProperty.id}/units`, body, () => setUnitProperty(null)) }}>
      {unitProperty.propertyType === 'land' ? <><Fields fields={['unitCode','unitType']}/><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="block text-sm">Plot area<input name="areaSize" type="number" min="0.0001" step="any" required className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Area unit<select name="areaUnit" required defaultValue="acre" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="acre">Acres</option><option value="hectare">Hectares</option><option value="sqm">Square metres</option><option value="sqft">Square feet</option></select></label><label className="block text-sm">Frontage (optional)<input name="frontage" type="number" min="0.0001" step="any" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Depth (optional)<input name="depth" type="number" min="0.0001" step="any" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Dimension unit<select name="dimensionUnit" defaultValue="ft" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="ft">Feet</option><option value="m">Metres</option></select></label><label className="block text-sm">Block number<input name="blockNumber" maxLength={80} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Plot number<input name="plotNumber" maxLength={80} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Title / parcel reference<input name="titleReference" maxLength={120} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Land tenure<select name="landTenure" defaultValue="" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not specified</option><option value="freehold">Freehold</option><option value="leasehold">Leasehold</option><option value="mailo">Mailo</option><option value="customary">Customary</option><option value="other">Other</option></select></label></div></> : <Fields fields={['unitCode','unitType','rentAmount']}/>}
      {unitProperty.propertyType === 'land' && unitProperty.owner && <p className="mt-2 text-sm text-muted-foreground">Brokered plots are listed for the owner; they do not add to this business’s land inventory.</p>}<p className="mt-2 text-xs text-muted-foreground">For a newly acquired business-owned plot, add its parcel details here, then record the supplier invoice under Plot Purchases. Opening cost is only for land already held when migrating into JibuSales.</p><Submit busy={busy}/></form></Modal>}
    {editingPlot && editingPlot.propertyType !== 'land' && <Modal title={`Edit unit · ${editingPlot.unitCode}`} onClose={() => setEditingPlot(null)}><form onSubmit={savePlotDetails} className="space-y-3"><label className="block text-sm">Unit number / code<input name="unitCode" required defaultValue={editingPlot.unitCode} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Unit type / description<input name="unitType" defaultValue={editingPlot.unitType || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Default monthly rent<input name="rentAmount" type="number" min="0" step="0.01" required defaultValue={editingPlot.rentAmount} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Effective from month (schedule ahead)<input name="rentEffectivePeriod" type="month" required defaultValue={today().slice(0, 7)} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><p className="text-xs text-muted-foreground">Choose a future month to schedule an increase. The current rate remains in force until then; from the selected month, open rent charges are recalculated up to the next saved rate. Paid receipts, earlier periods, and later rate changes remain unchanged. This also supports correcting legacy rates.</p><Submit busy={busy} label="Save unit"/></form></Modal>}
    {rentHistoryTarget && <Modal title={`Rent history · ${rentHistoryTarget.unit.unitCode}`} wide onClose={() => setRentHistoryTarget(null)}><div className="max-h-[65vh] overflow-auto rounded-md border"><table className="w-full min-w-[700px] text-sm"><thead className="sticky top-0 bg-muted text-left"><tr><th className="p-3">Effective from</th><th className="p-3">Tenant / rate type</th><th className="p-3 text-right">Previous rate</th><th className="p-3 text-right">New rate</th><th className="p-3">Recorded</th></tr></thead><tbody>{rentHistoryTarget.rows.map((row: any) => <tr key={row.id} className="border-t"><td className="p-3">{row.effectivePeriod}</td><td className="p-3">{row.tenancy?.tenantName || (row.changeSource === 'legacy_baseline' ? 'Recorded starting rate' : 'Unit default')}</td><td className="p-3 text-right">{money(row.previousAmount, rentHistoryTarget.unit.currency)}</td><td className="p-3 text-right font-medium">{money(row.newAmount, rentHistoryTarget.unit.currency)}</td><td className="p-3">{new Date(row.createdAt).toLocaleDateString('en-GB')}</td></tr>)}</tbody></table>{rentHistoryTarget.rows.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No rent-rate changes have been recorded.</p>}</div></Modal>}
    {editingPlot?.propertyType === 'land' && <Modal title={`Edit plot details · ${editingPlot.unitCode}`} onClose={() => setEditingPlot(null)}><form onSubmit={savePlotDetails}><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Plot / unit code<input name="unitCode" required defaultValue={editingPlot.unitCode} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Plot description<input name="unitType" defaultValue={editingPlot.unitType || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Plot area<input name="areaSize" type="number" min="0.0001" step="any" required defaultValue={editingPlot.areaSize || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Area unit<select name="areaUnit" required defaultValue={editingPlot.areaUnit || 'acre'} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="acre">Acres</option><option value="hectare">Hectares</option><option value="sqm">Square metres</option><option value="sqft">Square feet</option></select></label><label className="block text-sm">Frontage<input name="frontage" type="number" min="0.0001" step="any" defaultValue={editingPlot.frontage || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Depth<input name="depth" type="number" min="0.0001" step="any" defaultValue={editingPlot.depth || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Dimension unit<select name="dimensionUnit" defaultValue={editingPlot.dimensionUnit || 'ft'} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="ft">Feet</option><option value="m">Metres</option></select></label><label className="block text-sm">Block number<input name="blockNumber" defaultValue={editingPlot.blockNumber || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Plot number<input name="plotNumber" defaultValue={editingPlot.plotNumber || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Title / parcel reference<input name="titleReference" defaultValue={editingPlot.titleReference || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Land tenure<select name="landTenure" defaultValue={editingPlot.landTenure || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not specified</option><option value="freehold">Freehold</option><option value="leasehold">Leasehold</option><option value="mailo">Mailo</option><option value="customary">Customary</option><option value="other">Other</option></select></label></div><Submit busy={busy} label="Save plot details"/></form></Modal>}
    {showSaleForm && <Modal title="Create plot sale" wide onClose={() => { setShowSaleForm(false); setSalePaymentPlan('installments') }}><form onSubmit={createPlotSale}><label className="mb-3 block text-sm">Buyer / customer<select name="buyerId" required className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Select customer</option>{saleBuyers.map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name}{buyer.phone ? ` · ${buyer.phone}` : ''} · available credit {money(Math.max(0, Number(buyer.creditLimit || 0) - Number(buyer.balance || 0)))}</option>)}</select></label><label className="mb-3 block text-sm">Available plot<select name="unitId" required className="mt-1 h-10 w-full rounded-md border bg-background px-3">{availablePlots.map(unit => <option key={unit.id} value={unit.id}>{unit.propertyName} · {unit.unitCode}{unit.areaSize ? ` · ${unit.areaSize} ${unit.areaUnit || ''}` : ''}{unit.plotNumber ? ` · Plot ${unit.plotNumber}` : ''}{unit.owner ? ` · Brokered for ${unit.owner.name}` : ` · Owned · cost ${money(unit.acquisitionCost || 0, unit.currency)}`}</option>)}</select></label><Fields fields={['salePrice','saleDate']} defaults={{ saleDate: today() }}/><label className="mt-3 block text-sm">Broker commission (used only for a landlord-owned plot)<input name="commissionAmount" type="number" min="0" step="0.01" defaultValue="0" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="block text-sm">Payment plan<select name="paymentPlan" value={salePaymentPlan} onChange={event => setSalePaymentPlan(event.target.value as 'full' | 'installments')} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="installments">Installments</option>{can('canRecordPropertySalePayment') && <option value="full">Full payment now</option>}</select></label><label className="block text-sm">Number of installments<input name="installmentCount" type="number" min="1" max="120" defaultValue="1" disabled={salePaymentPlan === 'full'} className="mt-1 h-10 w-full rounded-md border bg-background px-3 disabled:bg-muted"/></label><label className="block text-sm">Frequency<select name="installmentFrequency" disabled={salePaymentPlan === 'full'} className="mt-1 h-10 w-full rounded-md border bg-background px-3 disabled:bg-muted"><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="quarterly">Quarterly</option></select></label></div>{salePaymentPlan === 'full' && <PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/>}<label className="mt-3 block text-sm">Contract notes<Textarea name="notes" aiWritingField="plot sale contract notes" rows={3} className="mt-1 w-full"/></label><p className="mt-3 text-xs text-muted-foreground">Installment sales require sufficient customer credit. Full payment posts the cash receipt in the same transaction as the sale.</p><Submit busy={busy} label={salePaymentPlan === 'full' ? 'Record fully paid sale' : 'Record installment sale'}/></form></Modal>}
    {salePaymentTarget && <Modal title={`Plot installment · ${salePaymentTarget.saleNo}`} onClose={() => setSalePaymentTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Buyer: {salePaymentTarget.buyer.name}. Remaining balance: {money(salePaymentTarget.balance, salePaymentTarget.unit.currency)}. Overpayments are rejected.</p><form onSubmit={recordPlotPayment}><Fields fields={['amount','paymentDate','transactionRef','notes']} defaults={{ paymentDate: today() }}/><PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/><Submit busy={busy} label="Record payment & print receipt"/></form></Modal>}
    {saleCancelTarget && <Modal title={`Cancel plot sale · ${saleCancelTarget.saleNo}`} onClose={() => setSaleCancelTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Any posted payments will be refunded from the original transaction accounts. The reversal will fail atomically if an account lacks funds or you lack access.</p><form onSubmit={confirmCancelPlotSale}><label className="block text-sm">Cancellation reason<textarea required minLength={5} value={saleCancelReason} onChange={event => setSaleCancelReason(event.target.value)} rows={4} className="mt-1 w-full rounded-md border bg-background p-3"/></label><Submit busy={busy} label="Refund & cancel sale"/></form></Modal>}
    {acquisitionTarget && <Modal title={`Record opening cost · ${acquisitionTarget.unitCode}`} onClose={() => setAcquisitionTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Use only for an owned plot held before JibuSales migration when supplier purchase history is not being entered. It posts debit Land Inventory and credit Land Inventory Opening Equity. For a new purchase, use Plot Purchases instead.</p><form onSubmit={saveExistingPlotCost}><label className="block text-sm">Opening cost basis<input name="acquisitionCost" type="number" min="0.01" step="0.01" required className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><Submit busy={busy} label="Post opening cost basis"/></form></Modal>}
    {rentPeriodsTarget && !editingRentPeriod && <Modal title={`Rent periods · ${rentPeriodsTarget.tenancy.tenantName}`} wide onClose={() => setRentPeriodsTarget(null)}><p className="mb-4 text-sm text-muted-foreground">{rentPeriodsTarget.tenancy.unit.property.name} · {rentPeriodsTarget.tenancy.unit.unitCode}. Correct a month when a charge was assigned to the wrong rent period. Existing receipts and allocations stay attached.</p><div className="max-h-[60vh] overflow-auto rounded-md border"><table className="w-full min-w-[720px] text-sm"><thead className="sticky top-0 bg-muted text-left"><tr><th className="p-3">Rent period</th><th className="p-3">Due date</th><th className="p-3 text-right">Charged</th><th className="p-3 text-right">Paid</th><th className="p-3">Status</th><th className="p-3 text-right">Action</th></tr></thead><tbody>{rentPeriodsTarget.periods.map(period => <tr key={period.id} className="border-t"><td className="p-3 font-medium">{period.period}</td><td className="p-3">{new Date(period.dueDate).toLocaleDateString('en-GB')}</td><td className="p-3 text-right">{money(period.amount, rentPeriodsTarget.tenancy.currency)}</td><td className="p-3 text-right">{money(period.amountPaid, rentPeriodsTarget.tenancy.currency)}</td><td className="p-3 capitalize">{period.status}{period.lockedByActivePlan && <div className="text-xs text-amber-700">Active repayment plan</div>}</td><td className="p-3 text-right"><button disabled={period.lockedByActivePlan} onClick={() => setEditingRentPeriod(period)} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50" title={period.lockedByActivePlan ? 'Update or complete the active repayment plan first' : 'Correct rent month'}><Pencil className="h-3.5 w-3.5"/> Edit</button></td></tr>)}</tbody></table>{rentPeriodsTarget.periods.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No rent charges have been recorded for this tenancy.</p>}</div></Modal>}
    {rentPeriodsTarget && editingRentPeriod && <Modal title={`Correct rent period · ${rentPeriodsTarget.tenancy.tenantName}`} onClose={() => setEditingRentPeriod(null)}><form onSubmit={updateRentPeriod}><div className="mb-4 rounded-md border bg-muted/30 p-3 text-sm"><div className="font-medium">{editingRentPeriod.description}</div><div className="mt-1 text-muted-foreground">Current charge {money(editingRentPeriod.amount, rentPeriodsTarget.tenancy.currency)} · paid {money(editingRentPeriod.amountPaid, rentPeriodsTarget.tenancy.currency)}</div></div><label className="block text-sm">Correct rent month<input name="period" type="month" required defaultValue={editingRentPeriod.period} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><p className="mt-3 text-xs text-muted-foreground">The charge amount will be recalculated from the rent rate recorded for the selected month. The ledger accrual is reversed and reposted; existing receipts and payment allocations stay attached. If recorded payments exceed the corrected rent, reconcile the excess as rent advance first.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setEditingRentPeriod(null)} className="rounded-md border px-3 py-2 text-sm">Back</button><Submit busy={busy} label="Correct period"/></div></form></Modal>}
    {editingTenancy && <Modal title={`Edit tenant · ${editingTenancy.unit.property.name} / ${editingTenancy.unit.unitCode}`} onClose={() => setEditingTenancy(null)}><form onSubmit={updateTenancy}><Fields fields={['tenantName','phone','alternatePhone','email','nationalId','agreementRef','startDate','arrearsMonths','paidThroughMonth','rentAmount','rentEffectivePeriod','depositRequired']} defaults={{ tenantName: editingTenancy.tenantName, phone: editingTenancy.phone || '', alternatePhone: editingTenancy.alternatePhone || '', email: editingTenancy.email || '', nationalId: editingTenancy.nationalId || '', agreementRef: editingTenancy.agreementRef || '', startDate: String(editingTenancy.startDate).slice(0, 10), arrearsMonths: String(editingTenancy.unpaidRentMonths ?? editingTenancy.arrearsMonths ?? 0), rentAmount: String(editingTenancy.rentAmount), rentEffectivePeriod: today().slice(0, 7), paidThroughMonth: '', depositRequired: String(editingTenancy.depositRequired || 0) }}/>{hasPermission('canEditTenantPersonalDetails') && <HouseholdDetailsFields defaults={editingTenancy}/>}<TenancyAgreementNotesField key={editingTenancy.id} defaultValue={editingTenancy.agreementNotes}/>{can(['canCreateRentLateFee', 'canEditRentLateFee', 'canDeleteRentLateFee']) && <LateFeeFields defaults={editingTenancy}/>}<p className="mt-3 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">The unpaid-month count includes this month. The tenancy start date is the tenant’s actual move-in date. A start date can only be changed before rent periods have been charged. Optional paid-through entries clear historical rent receivables without creating cash. Rent charges and payments do not end occupancy; use End tenancy only when the tenant moves out.</p><Submit busy={busy} label="Save tenant & rent schedule"/></form></Modal>}
    {showTenancyForm && <Modal title="Start tenancy agreement" onClose={() => { setShowTenancyForm(false); setSelectedRenterId(''); setNewTenancyUnitId('') }}><form onSubmit={createTenancy} encType="multipart/form-data"><label className="mb-3 block text-sm">Vacant unit<select name="unitId" required value={newTenancyUnitId || availableUnits[0]?.id || ''} onChange={event => setNewTenancyUnitId(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2">{availableUnits.map(unit => <option key={unit.id} value={unit.id}>{unit.propertyName} · {unit.unitCode} ({money(unit.rentAmount, unit.currency)})</option>)}</select></label><label className="mb-3 block text-sm">Tenant profile<select value={selectedRenterId} onChange={event => setSelectedRenterId(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2"><option value="">Create a new tenant</option>{existingRenters.map(tenant => <option key={tenant.customerId} value={tenant.customerId!}>{tenant.tenantName}{tenant.phone ? ` · ${tenant.phone}` : ''}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">Select an existing tenant to link another rental unit to the same customer profile.</span></label>{selectedRenter && <input type="hidden" name="customerId" value={selectedRenter.customerId!} />}<div key={selectedRenterId || 'new-tenant'}><Fields fields={['tenantName','phone','alternatePhone','email','nationalId','agreementRef','startDate','arrearsMonths','paidThroughMonth','depositHeld']} defaults={{ tenantName: selectedRenter?.tenantName || '', phone: selectedRenter?.phone || '', alternatePhone: selectedRenter?.alternatePhone || '', email: selectedRenter?.email || '', nationalId: selectedRenter?.nationalId || '', startDate: today(), arrearsMonths: '0', depositHeld: '0' }} readOnly={selectedRenter ? ['tenantName','phone','email','nationalId'] : []}/><MoveInTermsFields key={newTenancyUnitId || availableUnits[0]?.id || 'no-unit'} monthlyRent={Number(availableUnits.find(unit => unit.id === (newTenancyUnitId || availableUnits[0]?.id))?.rentAmount || 0)} currency={availableUnits.find(unit => unit.id === (newTenancyUnitId || availableUnits[0]?.id))?.currency}/>{hasPermission('canCreateTenantPersonalDetails') && <HouseholdDetailsFields defaults={selectedRenter}/>}</div><p className="mb-3 mt-3 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">The agreed rent-advance period (three months by default) is recorded here; the current month is prorated by actual remaining calendar days when move-in is mid-month. Collect rent advance and the security deposit separately after saving so each receives its own receipt and accounting entry. Historical paid-through entries remain non-cash.</p><div className="mt-4 grid gap-3 sm:grid-cols-3">{[['profilePhoto','Profile photo'],['nationalIdFront','National ID · front'],['nationalIdBack','National ID · back']].map(([name,label]) => <label key={name} className="block text-sm">{label}<input name={name} type="file" accept="image/*" className="mt-1 block w-full text-xs file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1.5" /></label>)}</div><p className="mt-2 text-xs text-muted-foreground">Image files only, up to 5 MB each. ID images are visible only to staff with the identity-document permission.</p><Submit busy={busy}/></form></Modal>}
    {paymentTarget && <Modal title={`${paymentTarget.status === 'ended' ? 'Settle outstanding balance' : 'Collect rent'} · ${paymentTarget.tenantName}`} wide onClose={() => setPaymentTarget(null)}>
      <div className="mb-4 space-y-2 rounded-md border bg-muted/20 p-3 text-sm">
        <p>Monthly rent: <strong>{money(paymentTarget.rentAmount, paymentTarget.currency)}</strong> · Total outstanding: <strong>{money(paymentTarget.balance, paymentTarget.currency)}</strong>{Number(paymentTarget.rentAdvanceBalance || 0) > 0 && <> · Rent paid ahead: <strong>{money(paymentTarget.rentAdvanceBalance, paymentTarget.currency)}</strong></>}</p>
        {paymentTarget.status === 'ended' ? <p className="text-muted-foreground">This tenancy has ended. Its unpaid rent remains a customer receivable until collected or formally adjusted. Select the rent periods covered by this settlement; this receipt reduces Accounts Receivable and does not create new rent charges or future rent advance.</p> : <p className="text-muted-foreground">Select exactly which unpaid rent periods this receipt should cover. Unselected arrears stay outstanding. Any additional amount is recorded as rent paid ahead only when you specify the number of advance months.</p>}
      </div>
      <form onSubmit={recordPayment} className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Rent periods to settle</legend>
          {(paymentTarget.charges || []).filter(charge => Number(charge.amount) - Number(charge.amountPaid) > 0.01).map(charge => {
            const outstanding = Math.max(0, Number(charge.amount) - Number(charge.amountPaid))
            const checked = selectedRentPeriods.includes(charge.period)
            return <label key={charge.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <span className="flex min-w-0 items-center gap-3"><input type="checkbox" checked={checked} onChange={event => {
                const next = event.target.checked
                  ? [...new Set([...selectedRentPeriods, charge.period])].sort()
                  : selectedRentPeriods.filter(period => period !== charge.period)
                setSelectedRentPeriods(next)
                setRentPaymentAmount(String(suggestedRentCollection(paymentTarget, next, rentAdvanceMonths)))
              }}/><span><strong>{formatRentPeriods([charge.period])}</strong><span className="block text-xs text-muted-foreground">Due {new Date(charge.dueDate).toLocaleDateString('en-GB')} · {charge.status}</span></span></span>
              <strong className="shrink-0">{money(outstanding, paymentTarget.currency)}</strong>
            </label>
          })}
          {!(paymentTarget.charges || []).some(charge => Number(charge.amount) - Number(charge.amountPaid) > 0.01) && <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{paymentTarget.status === 'ended' ? 'No unpaid rent periods remain on this tenancy.' : 'No unpaid rent periods are recorded. You can record a payment ahead below.'}</p>}
        </fieldset>
        {paymentTarget.status === 'active' && <label className="block text-sm">Additional months paid ahead
          <input type="number" min="0" max="36" step="1" value={rentAdvanceMonths} onChange={event => {
            const months = Math.max(0, Math.min(36, Number(event.target.value) || 0))
            setRentAdvanceMonths(months)
            setRentPaymentAmount(String(suggestedRentCollection(paymentTarget, selectedRentPeriods, months)))
          }} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/>
          <span className="mt-1 block text-xs text-muted-foreground">Optional. This amount remains a tenant rent advance until those months are earned.</span>
        </label>}
        <p className="text-xs text-muted-foreground">Suggested {paymentTarget.status === 'ended' ? 'settlement' : 'collection'} for the selected periods{paymentTarget.status === 'active' ? ' and advance' : ''}: {money(suggestedRentCollection(paymentTarget, selectedRentPeriods, paymentTarget.status === 'active' ? rentAdvanceMonths : 0), paymentTarget.currency)}. Partial payments apply to selected periods, oldest selected month first.</p>
        <input type="hidden" name="rentCollectionMode" value="selected-periods"/>
        <label className="block text-sm">Amount received<input name="amount" type="number" min="0.01" step="0.01" value={rentPaymentAmount} onChange={event => setRentPaymentAmount(event.target.value)} required className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
        <Fields fields={['paymentDate','transactionRef','notes']} defaults={{ paymentDate: today() }}/>
        <PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/>
        <Submit busy={busy} label={paymentTarget.status === 'ended' ? 'Record settlement & print receipt' : 'Record rent & print receipt'}/>
      </form>
    </Modal>}
    {depositTarget && <Modal title={`Collect security deposit · ${depositTarget.tenantName}`} onClose={() => setDepositTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Remaining deposit due: {money(Number(depositTarget.depositRequired || 0) - Number(depositTarget.depositHeld || 0), depositTarget.currency)}. Deposits are recorded as liabilities, not rent income.</p><form onSubmit={recordDeposit}><Fields fields={['amount','paymentDate','transactionRef']} defaults={{ amount: String(Math.max(0, Number(depositTarget.depositRequired || 0) - Number(depositTarget.depositHeld || 0))), paymentDate: today() }}/><PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/><Submit busy={busy} label="Record deposit"/></form></Modal>}
    {depositRefundTarget && <Modal title={`Refund security deposit · ${depositRefundTarget.tenantName}`} onClose={() => setDepositRefundTarget(null)}><p className="mb-3 text-sm text-muted-foreground">Deposit liability remaining: {money(depositRefundTarget.depositHeld || 0, depositRefundTarget.currency)}.</p><form onSubmit={refundDeposit}><Fields fields={['amount','reason']} defaults={{ amount: String(depositRefundTarget.depositHeld || 0) }}/><PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/><Submit busy={busy} label="Record refund"/></form></Modal>}
    {depositApplyTarget && <Modal title={`Apply deposit to arrears · ${depositApplyTarget.tenantName}`} onClose={() => setDepositApplyTarget(null)}><div className="mb-4 space-y-2 rounded-md border bg-muted/30 p-3 text-sm"><p>Held deposit: <strong>{money(depositApplyTarget.depositHeld || 0, depositApplyTarget.currency)}</strong></p><p>Unpaid prior months: <strong>{depositApplyTarget.arrearsMonths || 0}</strong>. At least two distinct prior months are required.</p><p className="text-muted-foreground">The system applies the lesser of the held deposit and eligible arrears, oldest month first. This creates a receipt and accounting entry but does not move cash.</p></div><form onSubmit={applyDepositToRent}><label className="block text-sm">Reason<textarea name="reason" required minLength={5} rows={3} className="mt-1 w-full rounded-md border bg-background p-3" placeholder="Record why the security deposit is being applied"/></label><Submit busy={busy} label="Apply deposit & print receipt"/></form></Modal>}
    {payoutTarget && <Modal title={`${payoutKind === 'plot_sale' ? 'Pay plot sale proceeds' : 'Pay landlord rent'} · ${payoutTarget.name}`} onClose={() => setPayoutTarget(null)}><p className="mb-3 text-sm text-muted-foreground">{payoutKind === 'plot_sale' ? 'This settles net proceeds owed from active brokered plot contracts and posts against the separate sale-proceeds payable.' : 'Payouts are limited to collected rent not previously paid to this owner.'}</p><form onSubmit={recordPayout}><Fields fields={['amount','payoutDate','reference','notes']} defaults={{ payoutDate: today() }}/><PaymentAccountSelect accounts={paymentAccounts} defaultAccountId={defaultCashAccountId}/><Submit busy={busy} label={payoutKind === 'plot_sale' ? 'Record sale proceeds payout' : 'Record owner payout'}/></form></Modal>}
    {voidTarget && <Modal title={`Void receipt ${voidTarget.receiptNo}`} onClose={() => setVoidTarget(null)}><form onSubmit={confirmVoidPayment}><label className="block text-sm">Reason for reversal<textarea required minLength={5} value={voidReason} onChange={event => setVoidReason(event.target.value)} className="mt-1 min-h-24 w-full rounded-md border bg-background p-3"/></label><Submit busy={busy} label="Confirm reversal"/></form></Modal>}
    {maintenanceTarget && <Modal title={maintenanceTarget === 'new' ? 'New maintenance request' : `Update request · ${maintenanceTarget.title}`} wide onClose={() => setMaintenanceTarget(null)}><form onSubmit={saveMaintenance} className="space-y-3">
      {maintenanceTarget === 'new' ? <>
        <label className="block text-sm">Related tenancy (optional)<select name="tenancyId" defaultValue="" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not linked to a tenancy</option>{tenancies.map(row => <option key={row.id} value={row.id}>{row.tenantName} · {row.unit.property.name} / {row.unit.unitCode}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Property (optional)<select name="propertyId" defaultValue="" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not linked to a property</option>{properties.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className="block text-sm">Unit (optional)<select name="unitId" defaultValue="" className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not linked to a unit</option>{properties.flatMap(property => property.units.map(unit => <option key={unit.id} value={unit.id}>{property.name} · {unit.unitCode}</option>))}</select></label></div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Reported by<input name="reportedByName" className="mt-1 h-10 w-full rounded-md border bg-background px-3" placeholder="Tenant or staff name"/></label><label className="block text-sm">Contact phone<input name="contactPhone" type="tel" className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label></div>
      </> : <>
        <div className="grid gap-3 sm:grid-cols-3"><label className="block text-sm">Status<select name="status" defaultValue={maintenanceTarget.status} className="mt-1 h-10 w-full rounded-md border bg-background px-3">{['open','scheduled','in_progress','on_hold','awaiting_parts','completed','cancelled'].map(value => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select></label><label className="block text-sm">Reported by<input name="reportedByName" defaultValue={maintenanceTarget.reportedByName || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Contact phone<input name="contactPhone" type="tel" defaultValue={maintenanceTarget.contactPhone || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label></div>
      </>}
      <div className="grid gap-3 sm:grid-cols-3"><label className="block text-sm">Work type<select name="requestType" defaultValue={maintenanceTarget === 'new' ? 'corrective' : maintenanceTarget.requestType || 'corrective'} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="corrective">Repair / corrective</option><option value="preventive">Planned / preventive</option></select></label><label className="block text-sm">Category<select name="category" defaultValue={maintenanceTarget === 'new' ? 'general' : maintenanceTarget.category} className="mt-1 h-10 w-full rounded-md border bg-background px-3">{['general','plumbing','electrical','structural','appliance','painting','cleaning','security','garden','other'].map(value => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}</select></label><label className="block text-sm">Priority<select name="priority" defaultValue={maintenanceTarget === 'new' ? 'normal' : maintenanceTarget.priority} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label></div>
      <label className="block text-sm">Title<input name="title" required maxLength={200} defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.title} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
      <label className="block text-sm">Description<textarea name="description" rows={3} maxLength={5000} defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.description || ''} className="mt-1 w-full rounded-md border bg-background p-3"/></label>
      <label className="block text-sm">{maintenanceTarget === 'new' ? 'Assign to (optional)' : 'Assigned to'}<input name="assignedTo" maxLength={200} defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.assignedTo || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3" placeholder="Staff member or contractor"/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Contractor / supplier (optional)<input name="vendorName" maxLength={200} defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.vendorName || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><div className="grid grid-cols-2 gap-2"><label className="block text-sm">Estimated cost<input name="estimatedCost" type="number" min="0" step="0.01" defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.estimatedCost ?? ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>{maintenanceTarget !== 'new' && <label className="block text-sm">Actual cost<input name="actualCost" type="number" min="0" step="0.01" defaultValue={maintenanceTarget.actualCost ?? maintenanceTarget.cost ?? ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>}</div></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Scheduled date<input name="scheduledFor" type="date" defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.scheduledFor?.slice(0, 10) || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label><label className="block text-sm">Due date<input name="dueAt" type="date" defaultValue={maintenanceTarget === 'new' ? '' : maintenanceTarget.dueAt?.slice(0, 10) || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label></div>
      {maintenanceTarget !== 'new' && <><label className="block text-sm">Resolution notes<textarea name="resolutionNotes" rows={2} maxLength={5000} defaultValue={maintenanceTarget.resolutionNotes || ''} className="mt-1 w-full rounded-md border bg-background p-3"/></label><p className="text-xs text-muted-foreground">Actual cost is for tracking. Enter the supplier bill through Payables/Expenses to create the accounting entry.</p></>}
      <Submit busy={busy} label={maintenanceTarget === 'new' ? 'Create request' : 'Save changes'}/>
    </form></Modal>}
    {documentsTarget && <Modal title={`Documents · ${documentsTarget.tenantName}`} wide onClose={() => setDocumentsTarget(null)}>
      <p className="mb-3 text-sm text-muted-foreground">{documentsTarget.unit.property.name} · {documentsTarget.unit.unitCode}. Store lease agreements, signed contracts, and other tenancy paperwork.</p>
      {can('canUploadTenancyDocuments') && <form onSubmit={uploadDocument} className="mb-4 grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="block text-sm">Document type<select value={docKind} onChange={event => setDocKind(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="lease_agreement">Lease agreement</option><option value="contract">Contract</option><option value="addendum">Addendum</option><option value="id_document">ID document</option><option value="inspection">Inspection report</option><option value="receipt">Receipt</option><option value="other">Other</option></select></label>
        <label className="block text-sm">Title<input value={docTitle} onChange={event => setDocTitle(event.target.value)} placeholder={docFile?.name || 'e.g. Lease 2025 signed'} className="mt-1 h-10 w-full rounded-md border bg-background px-3"/></label>
        <div className="flex gap-2"><input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={event => setDocFile(event.target.files?.[0] || null)} className="hidden" id="tenancy-doc-file"/><label htmlFor="tenancy-doc-file" className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm"><Paperclip className="h-4 w-4"/>{docFile ? docFile.name.slice(0, 18) + (docFile.name.length > 18 ? '…' : '') : 'Choose file'}</label><button disabled={busy || !docFile} className="h-10 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">{busy ? 'Uploading…' : 'Upload'}</button></div>
      </form>}
      <div className="max-h-[55vh] space-y-2 overflow-auto">{tenancyDocuments.map(document => <div key={document.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"><div className="min-w-0"><div className="flex items-center gap-2 font-medium"><Paperclip className="h-4 w-4 shrink-0 text-muted-foreground"/><span className="truncate">{document.title}</span></div><div className="mt-0.5 text-xs capitalize text-muted-foreground">{document.kind.replace(/_/g, ' ')}{document.fileName ? ` · ${document.fileName}` : ''} · {new Date(document.createdAt).toLocaleDateString('en-GB')}</div></div><div className="flex gap-2"><a href={document.fileUrl} target="_blank" rel="noreferrer" className="rounded-md border px-3 py-1.5 text-xs">Open</a>{can('canDeleteTenancyDocuments') && <button onClick={() => void deleteDocument(document)} className="rounded-md border px-2 py-1.5 text-xs text-rose-700" title="Delete document"><Trash2 className="h-3.5 w-3.5"/></button>}</div></div>)}{!tenancyDocuments.length && <p className="py-6 text-center text-sm text-muted-foreground">No documents stored for this tenancy yet.</p>}</div>
    </Modal>}
    {writeOffTarget && <Modal title="Write off rent arrears" onClose={() => setWriteOffTarget(null)}><div className="space-y-4"><p className="text-sm text-muted-foreground">Forgive the outstanding rent for <strong>{writeOffTarget.tenantName}</strong> ({writeOffTarget.unit.property.name} / {writeOffTarget.unit.unitCode}). The balance leaves receivables and is recorded as a bad-debt write-off{writeOffTarget.unit.property.owner ? ' — for owner-managed properties it reduces the amount payable to the owner' : ''}. The write-off stays visible on the tenant statement and reports.</p><div className="max-h-48 overflow-auto rounded border"><table className="w-full text-sm"><thead className="bg-muted/50 text-left"><tr><th className="p-2">Period</th><th className="p-2">Due</th><th className="p-2 text-right">Outstanding</th></tr></thead><tbody>{(writeOffTarget.charges || []).map(charge => <tr key={charge.id} className="border-t"><td className="p-2">{charge.period}</td><td className="p-2">{new Date(charge.dueDate).toLocaleDateString('en-GB')}</td><td className="p-2 text-right">{money(Math.max(0, Number(charge.amount) - Number(charge.amountPaid)), writeOffTarget.currency)}</td></tr>)}</tbody></table>{!(writeOffTarget.charges || []).length && <p className="p-4 text-sm text-muted-foreground">No collectible periods are listed — outstanding amounts may be locked in an active payment plan.</p>}</div><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Write-off date<input type="date" value={writeOffDate} onChange={event => setWriteOffDate(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2"/></label><label className="block text-sm sm:col-span-2">Reason (required)<input value={writeOffReason} onChange={event => setWriteOffReason(event.target.value)} placeholder="e.g. Tenant moved out; balance forgiven by agreement" className="mt-1 w-full rounded-md border bg-background p-2"/></label></div><div className="flex justify-end gap-2"><button onClick={() => setWriteOffTarget(null)} className="rounded-md border px-4 py-2 text-sm">Cancel</button><button disabled={busy || writeOffReason.trim().length < 3} onClick={() => void submitWriteOff()} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">{busy ? 'Writing off…' : 'Write off balance'}</button></div></div></Modal>}
    {statement && <Modal title="Tenant statement" wide onClose={() => setStatement(null)}><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><div className="font-semibold">{statement.tenancy.tenantName} · {statement.tenancy.unit.property.name} / {statement.tenancy.unit.unitCode}</div><div className="text-sm text-muted-foreground">Agreement {statement.tenancy.agreementRef || 'not specified'}</div></div><button onClick={openStatementPrint} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><Printer className="h-4 w-4"/> Print statement</button></div><div className="max-h-[55vh] overflow-auto rounded border"><table className="w-full min-w-[650px] text-sm"><thead className="sticky top-0 bg-muted text-left"><tr><th className="p-2">Date</th><th className="p-2">Description</th><th className="p-2">Ref</th><th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th><th className="p-2 text-right">Balance</th></tr></thead><tbody>{statement.entries.map(entry => <tr key={entry.id} className="border-t"><td className="p-2">{new Date(entry.date).toLocaleDateString('en-GB')}</td><td className="p-2">{entry.description}{entry.type === 'rent_write_off' && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Written off</span>}</td><td className="p-2">{entry.reference}</td><td className="p-2 text-right">{entry.debit ? money(entry.debit, statement.tenancy.currency) : '—'}</td><td className="p-2 text-right">{entry.credit ? money(entry.credit, statement.tenancy.currency) : '—'}</td><td className="p-2 text-right">{money(entry.runningBalance, statement.tenancy.currency)}</td></tr>)}</tbody></table></div><div className="mt-3 text-right font-semibold">Closing balance {money(statement.closingBalance, statement.tenancy.currency)}</div></Modal>}
    {receipt && <Modal title={receiptTitle(receipt.receipt.paymentType)} onClose={() => setReceipt(null)}>
      <ReceiptView receipt={receipt} onPrint={() => {
        const p = receipt.receipt
        const t = p.tenancy
        const title = receiptTitle(p.paymentType)
        const isDepositApplication = p.paymentType === 'deposit_application'
        const isRefund = p.paymentType === 'deposit_refund'
        const movement = isRefund ? 'Amount refunded' : isDepositApplication ? 'Amount applied to rent' : 'Amount received'
        const allocations = (p.allocations || []).map((item: any) => `<tr><td>${html(formatRentPeriods([item.charge?.period]))}</td><td>${money(item.amount, t.currency)}</td></tr>`).join('')
        const rentPeriods = formatRentPeriods(p.rentPeriods)
        const paymentDetails = [
          p.mobileProvider && `<p><b>Mobile money provider:</b> ${html(p.mobileProvider)}</p>`,
          p.phoneNumber && `<p><b>Mobile money number:</b> ${html(p.phoneNumber)}</p>`,
          p.transactionRef && `<p><b>Transaction reference:</b> ${html(p.transactionRef)}</p>`,
        ].filter(Boolean).join('')
        printView(title, `<header><h1>${html(receipt.business?.name || 'Managing business')}</h1><div class="meta">${html(receipt.business?.address || '')} ${html(receipt.business?.phone || '')}</div><h2>${p.status === 'void' ? `VOIDED ${title.toUpperCase()}` : html(title)}</h2></header><p><b>Receipt:</b> ${html(p.receiptNo)}</p><p><b>Tenant:</b> ${html(t.tenantName)}</p><p><b>Property / unit:</b> ${html(t.unit.property.name)} · ${html(t.unit.unitCode)}</p>${isDepositApplication && p.arrearsMonths ? `<p><b>Prior unpaid months:</b> ${p.arrearsMonths}</p>` : ''}${isDepositApplication && allocations ? `<h3>Rent allocation</h3><table><thead><tr><th>Rent month</th><th>Amount</th></tr></thead><tbody>${allocations}</tbody></table>` : ''}${rentPeriods ? `<p><b>Rent paid for:</b> ${html(rentPeriods)}</p>` : ''}${p.arrearsMonths && !isDepositApplication ? `<p><b>Prior arrears added:</b> ${p.arrearsMonths} month(s)</p>` : ''}<p><b>Date:</b> ${new Date(p.paymentDate).toLocaleDateString('en-GB')}</p><p><b>Recorded:</b> ${new Date(p.createdAt).toLocaleString('en-GB')}</p><p><b>Payment method:</b> ${html(isDepositApplication ? 'Security deposit (non-cash)' : p.paymentMethod)}</p><p><b>${isRefund ? 'Processed by' : isDepositApplication ? 'Applied by' : 'Received by'}:</b> ${html(p.receivedBy || 'Not recorded')}</p>${paymentDetails}${p.notes ? `<p><b>Note:</b> ${html(p.notes)}</p>` : ''}${p.status === 'void' ? `<p><b>Voided:</b> ${html(p.voidReason || '')}</p>` : ''}<div class="total">${movement}: ${money(p.amount, t.currency)}</div><p class="meta">${p.status === 'void' ? 'This receipt has been voided and is not proof of payment.' : isDepositApplication ? 'Non-cash settlement from the tenant security deposit liability. No cash was received.' : ''}</p><footer>Powered by JibuSales</footer>`)
      }} />
    </Modal>}
  </div>
}

function RenterActions({ actions }: { actions: Array<{ label: string; onClick: () => void }> }) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const close = () => setPosition(null)
  useEffect(() => {
    if (!position) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [position])
  const toggle = () => {
    if (position) return close()
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const menuHeight = Math.min(actions.length * 40 + 8, window.innerHeight - 16)
    const top = rect.bottom + menuHeight + 8 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4)
    const left = Math.max(8, Math.min(rect.right - 208, window.innerWidth - 216))
    setPosition({ top, left })
  }
  return <>
    <button ref={triggerRef} type="button" aria-label="More tenant actions" aria-haspopup="menu" aria-expanded={Boolean(position)} title="More actions" onClick={toggle} className="inline-flex h-9 w-9 items-center justify-center rounded-md border hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <MoreHorizontal className="h-4 w-4"/>
    </button>
    {position && createPortal(<div ref={menuRef} role="menu" style={{ position: 'fixed', top: position.top, left: position.left }} className="z-[120] w-52 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg">
      {actions.map(action => <button key={action.label} type="button" role="menuitem" onClick={() => { close(); action.onClick() }} className="block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">{action.label}</button>)}
    </div>, document.body)}
  </>
}

function RenterContactActions({ phone, alternatePhone }: { phone?: string | null; alternatePhone?: string | null }) {
  const contacts = [{ label: 'Primary', value: phone }, { label: 'Second', value: alternatePhone }].filter((contact): contact is { label: string; value: string } => Boolean(contact.value?.trim()))
  if (!contacts.length) return null
  return <div className="flex flex-wrap gap-x-2 gap-y-1">{contacts.map(contact => {
    const tel = contact.value.replace(/[^+\d]/g, '')
    const whatsapp = contact.value.replace(/\D/g, '').replace(/^00/, '')
    return <span key={contact.label} className="inline-flex items-center gap-1.5"><span className="text-muted-foreground">{contact.label}:</span><span>{contact.value}</span><a href={`tel:${tel}`} aria-label={`Call ${contact.label.toLowerCase()} number`} title={`Call ${contact.label.toLowerCase()} number`} className="inline-flex size-7 items-center justify-center rounded border text-foreground hover:bg-muted"><Phone className="size-3.5" /></a><a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${contact.label.toLowerCase()} number`} title={`WhatsApp ${contact.label.toLowerCase()} number`} className="inline-flex size-7 items-center justify-center rounded border text-emerald-700 hover:bg-emerald-50"><MessageCircle className="size-3.5" /></a></span>
  })}</div>
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) { return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><section className={`flex max-h-[92vh] w-full flex-col overflow-hidden ${wide ? 'max-w-5xl' : 'max-w-xl'} rounded-lg bg-background shadow-xl`}><div className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-3 border-b bg-background px-4 py-3 sm:px-5"><h2 className="min-w-0 text-lg font-semibold">{title}</h2><button type="button" onClick={onClose} className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close dialog" title="Close"><X className="h-5 w-5"/></button></div><div className="min-h-0 overflow-y-auto p-4 sm:p-5">{children}</div></section></div> }
function Fields({ fields, defaults = {}, readOnly = [] }: { fields: string[]; defaults?: Record<string, string>; readOnly?: string[] }) {
  const labels: Record<string, string> = {
    name: 'Name', phone: 'Phone', email: 'Email', address: 'Address / location', city: 'City / district', unitCode: 'Plot / unit code',
    unitType: 'Unit type / land reference', rentAmount: 'Monthly rent', acquisitionCost: 'Plot acquisition cost',
    salePrice: 'Agreed sale price', saleDate: 'Sale date', currency: 'Currency', tenantName: 'Tenant name',
    nationalId: 'National ID', alternatePhone: 'Second phone number (call / WhatsApp)', agreementRef: 'Agreement reference', startDate: 'Start date', startMonth: 'Actual tenancy start month',
    arrearsMonths: 'Total unpaid rent months (includes current month)', paidThroughMonth: 'Rent paid through before JibuSales',
    rentEffectivePeriod: 'New monthly rate effective from', depositRequired: 'Deposit required',
    depositHeld: 'Deposit already held before JibuSales', amount: 'Amount', payoutDate: 'Payout date', paymentDate: 'Payment date',
    reference: 'Reference', transactionRef: 'Transaction reference', reason: 'Reason', notes: 'Notes',
  }
  return <div className="grid gap-3 sm:grid-cols-2">{fields.map(field => <label key={field} className={`block text-sm ${['address','notes','reason'].includes(field) ? 'sm:col-span-2' : ''}`}>
    {labels[field] || field}
    {field === 'notes' ? <Textarea name={field} aiWritingField="property management notes" rows={3} readOnly={readOnly.includes(field)} defaultValue={defaults[field] || ''} className="mt-1 w-full read-only:bg-muted"/> : <input name={field} type={['startMonth','paidThroughMonth','rentEffectivePeriod'].includes(field) ? 'month' : field.toLowerCase().includes('date') ? 'date' : field === 'email' ? 'email' : ['phone','alternatePhone'].includes(field) ? 'tel' : ['rentAmount','acquisitionCost','salePrice','arrearsMonths','depositRequired','depositHeld','amount'].includes(field) ? 'number' : 'text'} step={field === 'arrearsMonths' ? '1' : ['rentAmount','acquisitionCost','salePrice','depositRequired','depositHeld','amount'].includes(field) ? '0.01' : undefined} min={['rentAmount','acquisitionCost','salePrice','arrearsMonths','depositRequired','depositHeld','amount'].includes(field) ? '0' : undefined} max={field === 'arrearsMonths' ? '120' : undefined} required={['name','unitCode','rentAmount','rentEffectivePeriod','acquisitionCost','salePrice','saleDate','tenantName','startDate','startMonth','amount','reason','arrearsMonths'].includes(field)} readOnly={readOnly.includes(field)} defaultValue={defaults[field] || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3 read-only:bg-muted"/>}
    {field === 'alternatePhone' && <span className="mt-1 block text-xs text-muted-foreground">Use an international format such as +2567XXXXXXXX for WhatsApp. The tenant will have separate call and WhatsApp links in the Tenancies list.</span>}
    {field === 'startMonth' && <span className="mt-1 block text-xs text-muted-foreground">The tenant’s actual tenancy start month; this does not automatically make every past month unpaid.</span>}
    {field === 'arrearsMonths' && <span className="mt-1 block text-xs text-muted-foreground">Count total unpaid rent periods through this month. If only October is unpaid, enter 1. The system adds missing unpaid periods without duplicating existing charges.</span>}
    {field === 'paidThroughMonth' && <span className="mt-1 block text-xs text-muted-foreground">Optional. Records historical rent already paid without creating a cash receipt or changing a transaction account.</span>}
    {field === 'rentEffectivePeriod' && <span className="mt-1 block text-xs text-muted-foreground">Choose when the new rate starts. Periods before that month keep their recorded rate; open charges from the selected month are updated, while paid receipts remain attached.</span>}
  </label>)}</div>
}
function LateFeeFields({ defaults = {} }: { defaults?: Partial<Tenancy> }) {
  const [feeType, setFeeType] = useState(defaults.lateFeeType || 'percent')
  const [feeValue, setFeeValue] = useState(String(defaults.lateFeeValue ?? 0))
  const [graceDays, setGraceDays] = useState(String(defaults.lateFeeGraceDays ?? 0))
  const hasFee = Number(feeValue) > 0
  return <section className="mt-4 space-y-3 rounded-md border p-4"><div><h3 className="text-sm font-semibold">Rent late fees</h3><p className="mt-1 text-xs text-muted-foreground">Optional. The system adds one separate fee per overdue rent month after the grace period. A percentage is calculated on that month’s unpaid balance, not the original rent; set the fee to 0 to disable.</p></div><div className="grid gap-3 sm:grid-cols-3"><label className="block text-sm">Fee type<select name="lateFeeType" value={feeType} onChange={event => setFeeType(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="percent">Percentage of unpaid balance</option><option value="fixed">Fixed amount</option></select></label><label className="block text-sm">{feeType === 'fixed' ? 'Fee amount' : 'Fee percentage'}<input name="lateFeeValue" type="number" min="0" max={feeType === 'fixed' ? undefined : 100} step="0.01" value={feeValue} onChange={event => setFeeValue(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label><label className="block text-sm">Grace days<input name="lateFeeGraceDays" type="number" min="0" max="90" step="1" value={graceDays} onChange={event => setGraceDays(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label></div>{hasFee && <p className="text-xs text-muted-foreground">A late-fee charge is posted once per overdue rent month after {graceDays || 0} grace day(s). It is recorded separately in the tenant statement and property accounts.</p>}</section>
}
function HouseholdDetailsFields({ defaults = {} }: { defaults?: Partial<Tenancy> }) { return <section className="mt-4 space-y-3 rounded-md border p-4"><div><h3 className="text-sm font-semibold">Household details</h3><p className="mt-1 text-xs text-muted-foreground">Optional and restricted to staff with tenant household-detail access.</p></div><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Marital status<select name="maritalStatus" defaultValue={defaults.maritalStatus || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="">Not provided</option><option value="single">Single</option><option value="married">Married</option><option value="separated">Separated</option><option value="divorced">Divorced</option><option value="widowed">Widowed</option><option value="prefer_not_to_say">Prefer not to say</option></select></label><label className="block text-sm">Spouse name(s)<input name="spouseNames" defaultValue={defaults.spouseNames || ''} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label><label className="block text-sm">Number of children<input name="childrenCount" type="number" min="0" max="100" step="1" defaultValue={defaults.childrenCount ?? ''} placeholder="Not provided" className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label><label className="block text-sm">Household / family size<input name="householdSize" type="number" min="1" max="100" step="1" defaultValue={defaults.householdSize ?? ''} placeholder="Not provided" className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label><label className="block text-sm sm:col-span-2">Place of origin<input name="placeOfOrigin" defaultValue={defaults.placeOfOrigin || ''} placeholder="Town, district, region or country" className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label></div></section> }
function PaymentAccountSelect({ accounts, defaultAccountId }: { accounts: PaymentAccount[]; defaultAccountId: string | null }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [rentCollection, setRentCollection] = useState(false)
  const preferredAccount = accounts.find(account => account.id === defaultAccountId) || accounts[0]
  const [method, setMethod] = useState(preferredAccount?.paymentMethod || 'cash')
  const [accountId, setAccountId] = useState(preferredAccount?.id || '')
  const methods = RENT_PAYMENT_METHODS.filter(method => accounts.some(account => account.paymentMethod === method.value))
  const methodAccounts = accounts.filter(account => account.paymentMethod === method)
  useEffect(() => {
    setRentCollection(Boolean(containerRef.current?.closest('form')?.querySelector('[name="rentMonths"], [name="rentCollectionMode"]')))
  }, [])
  useEffect(() => {
    if (!methodAccounts.some(account => account.id === accountId)) setAccountId(methodAccounts[0]?.id || '')
  }, [method, accounts])
  if (rentCollection) return <div ref={containerRef} className="mt-3 space-y-3 rounded-md border p-3">
    <label className="block text-sm">Payment method<select name="paymentMethod" required value={method} onChange={event => { const next = event.target.value; setMethod(next); setAccountId(accounts.find(account => account.paymentMethod === next)?.id || '') }} className="mt-1 h-10 w-full rounded-md border bg-background px-3">{methods.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
    <label className="block text-sm">Receive into<select name="cashAccountId" required value={accountId} onChange={event => setAccountId(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3">{methodAccounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.type}</option>)}</select></label>
    {method === 'mobile_money' && <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">Mobile-money provider<input name="mobileProvider" required placeholder="MTN, Airtel, etc." className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="block text-sm">Mobile-money phone<input name="phoneNumber" type="tel" required placeholder="07…" className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="block text-sm sm:col-span-2">Transaction reference<input name="mobileTransactionRef" required className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
    </div>}
    {!accounts.length && <span className="text-xs text-rose-700">No transaction account is available under your permissions.</span>}
  </div>
  const defaultValue = accounts.some(account => account.id === defaultAccountId) ? defaultAccountId! : accounts[0]?.id || ''
  return <div ref={containerRef}><label className="mt-3 block text-sm">Receive/pay through<select name="cashAccountId" required defaultValue={defaultValue} className="mt-1 h-10 w-full rounded-md border bg-background px-3">{accounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.type}</option>)}</select>{!accounts.length && <span className="mt-1 block text-xs text-rose-700">No transaction account is available under your permissions.</span>}</label></div>
}
function Submit({ busy, label = 'Save' }: { busy: boolean; label?: string }) { return <div className="mt-5 flex justify-end"><button disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : label}</button></div> }
function receiptTitle(type?: string) { return type === 'deposit' ? 'Security deposit receipt' : type === 'deposit_refund' ? 'Security deposit refund receipt' : type === 'deposit_application' ? 'Security deposit applied to rent receipt' : 'Rent payment receipt' }
function ReceiptView({ receipt, onPrint }: { receipt: any; onPrint: () => void }) {
  const payment = receipt.receipt
  const isRefund = payment.paymentType === 'deposit_refund'
  const isDepositApplication = payment.paymentType === 'deposit_application'
  const rentPeriods = formatRentPeriods(payment.rentPeriods)
  return <div>
    <div className="rounded-md border p-4">
      <h3 className="font-semibold">{receipt.business?.name || 'Managing business'}</h3>
      <p className="text-sm text-muted-foreground">{receiptTitle(payment.paymentType)} · {payment.receiptNo}</p>
      {payment.status === 'void' && <p className="mt-2 text-sm font-semibold text-rose-700">VOIDED · {payment.voidReason}</p>}
      <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>Tenant<strong className="block">{payment.tenancy.tenantName}</strong></div>
        <div>Unit<strong className="block">{payment.tenancy.unit.property.name} · {payment.tenancy.unit.unitCode}</strong></div>
        {rentPeriods && <div>Rent paid for<strong className="block">{rentPeriods}</strong></div>}
        {payment.paymentType === 'rent' && Number(payment.advanceAmount || 0) > 0.01 && <div>Held as rent advance<strong className="block">{money(payment.advanceAmount, payment.tenancy.currency)}</strong></div>}
        {payment.arrearsMonths > 0 && <div>{isDepositApplication ? 'Prior unpaid months settled' : 'Prior arrears added'}<strong className="block">{payment.arrearsMonths} month(s)</strong></div>}
        <div>Date<strong className="block">{new Date(payment.paymentDate).toLocaleDateString('en-GB')}</strong></div>
        <div>Payment method<strong className="block">{isDepositApplication ? 'Security deposit (non-cash)' : payment.paymentMethod}</strong></div>
        {payment.mobileProvider && <div>Mobile money provider<strong className="block">{payment.mobileProvider}</strong></div>}
        {payment.phoneNumber && <div>Mobile money number<strong className="block">{payment.phoneNumber}</strong></div>}
        <div>{isRefund ? 'Processed by' : isDepositApplication ? 'Applied by' : 'Received by'}<strong className="block">{payment.receivedBy || 'Not recorded'}</strong></div>
        {payment.transactionRef && <div>Transaction reference<strong className="block">{payment.transactionRef}</strong></div>}
        {payment.notes && <div className="col-span-full">Note<strong className="block">{payment.notes}</strong></div>}
        {isDepositApplication && payment.allocations?.length > 0 && <div className="col-span-full">Applied to rent months<strong className="block">{payment.allocations.map((item: any) => `${formatRentPeriods([item.charge.period])}: ${money(item.amount, payment.tenancy.currency)}`).join(' · ')}</strong></div>}
      </div>
      <div className="mt-4 border-t pt-3 text-right text-lg font-semibold">{isRefund ? 'Refunded' : isDepositApplication ? 'Applied to rent' : 'Received'} {money(payment.amount, payment.tenancy.currency)}</div>
      {isDepositApplication && <p className="mt-2 text-xs text-muted-foreground">This is a non-cash settlement from the tenant deposit liability; no cash was received.</p>}
      <p className="mt-3 text-center text-xs text-muted-foreground">Powered by JibuSales</p>
    </div>
    <button onClick={onPrint} className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"><Printer className="h-4 w-4"/> Print receipt</button>
  </div>
}
