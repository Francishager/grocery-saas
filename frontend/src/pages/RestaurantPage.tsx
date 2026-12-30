import { useState, useEffect, useCallback, useMemo } from 'react'
import { apiFetch, categoriesApi, receiptsApi } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { UtensilsCrossed, Plus, Trash2, Users, Table2, ChefHat, CalendarClock, Beaker, Bike, Clock, TrendingUp, ArrowRightLeft, CheckCircle, XCircle, AlertCircle, Search, Pencil, Merge, Split, DollarSign, Star, Tag, Wine, Timer, Edit, Eye, ImagePlus, Printer, Package, RefreshCw, MoreHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useOnlineStatus } from '@/db/hooks'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useFeatureAccess } from '@/services/featureAccessService'
import { getLocalProducts } from '@/db/hybrid'
import { db } from '@/db/index'
import { usePagination } from '@/hooks/usePagination'
import { Pagination } from '@/components/Pagination'
import { discoverPrintAgent, getPrintAgentPrinters, printReceiptViaAgent, type PrintAgentPrinter } from '@/lib/printAgent'
import { printReceiptInBrowser } from '@/lib/receiptPrint'
import { hasNativePrinterBridge, listNativePrinters, printWithNativePrinter } from '@/lib/nativePrinter'
import { FormSelectSearch } from '@/components/forms/FormSelectSearch'
import { barPromotionLabel, barPromotionThresholdNote, calculateBarOrderTotal, type BarPromotion } from '@/lib/barPromotionPricing'

interface Table { id: string; name: string; capacity: number; combinedCapacity?: number; mergedWith?: string | null; mergedTables?: Array<{ id: string; name: string; capacity: number }>; status: string; area: string | null; isActive: boolean; seatedCount?: number; remainingSeats?: number; seatedParties?: Array<{ id: string; orderNo: string; status: string; guestCount: number; customer?: { name: string } | null; waiter?: { name: string } | null }>; _count?: { orders: number } }
interface Waiter { id: string; name: string; phone: string | null; code: string | null; businessSlug?: string; isActive: boolean; canManageTables?: boolean; employeeId?: string | null; cashAccountId?: string | null; userId?: string | null; linkedUser?: { id: string; name: string; email: string | null; isSystemUser: boolean } | null; cashAccount?: { id: string; name: string; type: string } | null; hasPin?: boolean; _count?: { orders: number; tips: number } }
interface WaiterPaymentAccount { id: string; name: string; type: string; currency?: string | null; branchId?: string | null }
interface HrWaiterEmployee { id: string; firstName: string; middleName?: string | null; lastName: string; phone?: string | null; employeeNumber?: string | null; branchId?: string | null }
interface OrderItem { id: string; productId: string; product: { id: string; name: string; price: number }; quantity: number; price: number; discount: number; total: number; promotionName?: string | null; station: string | null; status: string; specialInstructions: string | null }
interface Order { id: string; orderNo: string; status: string; orderType: string; guestCount?: number; subtotal: number; total: number; tipAmount: number; discount: number; paymentStatus: string; paymentMethod?: string | null; saleId?: string | null; customerId?: string | null; customer?: { id: string; name: string } | null; table?: Table | null; waiter?: Waiter | null; user?: { fname?: string | null; lname?: string | null } | null; items: OrderItem[]; specialInstructions: string | null; createdAt: string }
interface Reservation { id: string; customerName: string; customerPhone: string | null; date: string; time: string; guests: number; status: string; specialRequests: string | null; table?: Table | null }
interface Recipe { id: string; name: string; yield: string | null; isActive: boolean; product: { id: string; name: string }; ingredients: { id: string; productId: string; product: { id: string; name: string }; quantity: number; unit: string }[] }
interface Delivery { id: string; customerName: string; customerPhone: string; address: string; riderName: string | null; riderPhone: string | null; deliveryFee: number; status: string; order?: { id: string; orderNo: string } | null }
interface Product { id: string; name: string; price: number; quantity: number; image?: string | null; itemType?: string; minStock?: number; category?: { id: string; name: string } | null; categoryName?: string | null; baseUnit?: string; contentsUnit?: string | null; contentsPerBaseUnit?: number | null; units?: Array<{ unitName: string; conversionFactor?: number }>; expiryDate?: string | null; branchId?: string | null; cost?: number | null }
interface RestaurantMenuEntry { id: string; productId: string; category: string; description: string | null; station: string; price: number; effectivePrice?: number; activePromotion?: BarPromotion; activePromotions?: BarPromotion[]; isAvailable: boolean; sortOrder: number; product: Product & { category?: { id: string; name: string } | null } }
interface DashboardStats { ordersToday: number; openTables: number; occupiedTables: number; kitchenOrders: number; barOrders: number; todaySales: number | null; avgBill: number | null; completedCount: number | null }
type HappyHourSchedule = { mode: 'daily' | 'weekly' | 'date'; daysOfWeek: string; date: string; startTime: string; endTime: string; startDate: string; endDate: string }
interface HappyHourRule { id: string; name: string; productId: string | null; product: { id: string; name: string } | null; eligibleProductIds?: string[]; eligibleProducts?: Array<{ id: string; name: string }>; promoUnit?: string | null; promoType?: string | null; discountPercent?: number | null; promoPrice?: number | null; bundleSize?: number | null; bundlePrice?: number | null; minQuantity?: number; startTime: string; endTime: string; daysOfWeek: string | null; discountType: string; discountValue: number; startDate?: string | null; endDate?: string | null; scheduleSlots?: Array<Partial<HappyHourSchedule>> | null; isActive: boolean }
interface ComboMeal { id: string; name: string; description: string | null; price: number; isActive: boolean; items: { id: string; productId: string; product: { id: string; name: string }; quantity: number }[] }
interface Tip { id: string; amount: number; createdAt: string; waiter: { id: string; name: string }; order: { id: string; orderNo: string } | null }

const BAR_STARTER_MENU_CATEGORIES = [
  'Beer & Cider',
  'Cocktails',
  'Food & Snacks',
  'Hot Drinks',
  'Spirits',
  'Soft Drinks',
  'Water & Mixers',
  'Wine',
]
const EMPTY_HAPPY_HOUR_FORM = { name: '', targetMode: 'all', productId: '', eligibleProductIds: [] as string[], promoUnit: '', startTime: '16:00', endTime: '18:00', daysOfWeek: '', scheduleSlots: [{ mode: 'daily', daysOfWeek: '', date: '', startTime: '16:00', endTime: '18:00', startDate: '', endDate: '' }] as HappyHourSchedule[], promoType: 'percent_off', discountPercent: '20', discountValue: '', promoPrice: '', bundleSize: '', bundlePrice: '', minQuantity: '1', startDate: '', endDate: '' }

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
function happyHourDaysLabel(days: string | null | undefined) {
  const selected = String(days || '').split(',').map(value => Number(value.trim())).filter(value => Number.isInteger(value) && value >= 0 && value <= 6)
  return selected.length ? [...new Set(selected)].sort((a, b) => a - b).map(day => WEEKDAY_NAMES[day]).join(', ') : 'Every day'
}

function happyHourScheduleLabel(slots: Array<Partial<HappyHourSchedule>> | null | undefined, fallback: Pick<HappyHourRule, 'daysOfWeek' | 'startTime' | 'endTime' | 'startDate' | 'endDate'>) {
  if (!slots?.length) return `${happyHourDaysLabel(fallback.daysOfWeek)} · ${fallback.startTime}-${fallback.endTime}`
  return slots.map(slot => {
    const days = slot.mode === 'date'
      ? (slot.date ? new Date(`${slot.date}T12:00:00`).toLocaleDateString() : 'Specific date')
      : slot.mode === 'weekly' ? happyHourDaysLabel(slot.daysOfWeek) : 'Every day'
    const dates = slot.mode !== 'date' && (slot.startDate || slot.endDate)
      ? ` (${slot.startDate || '…'} to ${slot.endDate || 'no end date'})`
      : ''
    return `${days} ${slot.startTime || ''}-${slot.endTime || ''}${dates}`
  }).join(' · ')
}

function legacyHappyHourSchedule(rule: HappyHourRule): HappyHourSchedule {
  return {
    mode: rule.daysOfWeek ? 'weekly' : 'daily',
    daysOfWeek: rule.daysOfWeek || '',
    date: '',
    startTime: rule.startTime,
    endTime: rule.endTime,
    startDate: rule.startDate ? String(rule.startDate).slice(0, 10) : '',
    endDate: rule.endDate ? String(rule.endDate).slice(0, 10) : '',
  }
}

function happyHourOfferLabel(rule: Partial<HappyHourRule>) {
  const type = rule.promoType || (rule.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
  const unit = rule.promoUnit ? ` per ${rule.promoUnit}` : ''
  if (type === 'percent_off') return `${Number(rule.discountPercent ?? rule.discountValue).toLocaleString()}% off`
  if (type === 'fixed_off') return `${Number(rule.discountValue).toLocaleString()} off${unit}`
  if (type === 'price_override') return `${Number(rule.promoPrice).toLocaleString()} per ${rule.promoUnit || 'unit'}`
  if (type === 'bulk_price') return `${Number(rule.bundleSize).toLocaleString()} ${rule.promoUnit || 'units'} for ${Number(rule.bundlePrice).toLocaleString()}`
  return 'Promotion'
}

const statusColors: Record<string, string> = {
  available: 'bg-green-100 text-green-700',
  occupied: 'bg-red-100 text-red-700',
  merged: 'bg-slate-100 text-slate-700',
  reserved: 'bg-yellow-100 text-yellow-700',
  cleaning: 'bg-blue-100 text-blue-700',
  pending: 'bg-yellow-100 text-yellow-700',
  preparing: 'bg-blue-100 text-blue-700',
  ready: 'bg-green-100 text-green-700',
  served: 'bg-purple-100 text-purple-700',
  completed: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-red-100 text-red-700',
}

export default function RestaurantPage() {
  const { toast } = useToast()
  const location = useLocation()
  const navigate = useNavigate()
  const { tab: routeTab } = useParams()
  const { hasPermission } = useAuth()
  const { hasFeature } = useFeatureAccess()
  const standaloneBar = hasFeature('bar') && !hasFeature('restaurant')
  const barWorkspace = standaloneBar || location.pathname.startsWith('/tenant/bar')
  const activeRouteTab = barWorkspace && routeTab === 'queue' ? 'bar' : routeTab
  const canViewRestaurantOps = hasPermission('canViewRestaurant')
  const canCollectBarPaymentsOnly = barWorkspace && hasPermission('canCollectBarPayments') && !hasPermission('canEditBarOrders')
  const hasAny = (permissions: string[]) => permissions.some(hasPermission)
  const canViewTables = barWorkspace ? hasAny(['canViewBarTables', 'canCreateBarTables', 'canEditBarTables', 'canDeleteBarTables', 'canMergeBarTables']) : canViewRestaurantOps
  const canCreateTables = barWorkspace ? hasPermission('canCreateBarTables') : hasPermission('canCreateRestaurant')
  const canEditTables = barWorkspace ? hasPermission('canEditBarTables') : hasPermission('canEditRestaurant')
  const canDeleteTables = barWorkspace ? hasPermission('canDeleteBarTables') : hasPermission('canDeleteRestaurant')
  const canMergeTables = barWorkspace ? hasPermission('canMergeBarTables') : hasPermission('canEditRestaurant')
  const canViewServers = barWorkspace ? hasAny(['canViewBarServers', 'canCreateBarServers', 'canEditBarServers', 'canDeactivateBarServer', 'canReactivateBarServer']) : canViewRestaurantOps
  const canCreateServers = barWorkspace ? hasPermission('canCreateBarServers') : hasPermission('canCreateRestaurant')
  const canEditServers = barWorkspace ? hasPermission('canEditBarServers') : hasPermission('canEditRestaurant')
  const canDeactivateBarServers = hasPermission('canDeactivateBarServer')
  const canReactivateBarServers = hasPermission('canReactivateBarServer')
  const canViewReservations = barWorkspace ? hasAny(['canViewBarReservations', 'canCreateBarReservations', 'canEditBarReservations', 'canCancelBarReservations', 'canDeleteBarReservations']) : canViewRestaurantOps
  const canCreateReservations = barWorkspace ? hasPermission('canCreateBarReservations') : hasPermission('canCreateRestaurant')
  const canEditReservations = barWorkspace ? hasPermission('canEditBarReservations') : hasPermission('canEditRestaurant')
  const canCancelReservations = barWorkspace ? hasPermission('canCancelBarReservations') : hasPermission('canEditRestaurant')
  const canDeleteReservations = barWorkspace ? hasPermission('canDeleteBarReservations') : hasPermission('canDeleteRestaurant')
  const canViewPromotions = barWorkspace ? hasAny(['canViewBarPromotions', 'canCreateBarPromotions', 'canEditBarPromotions', 'canDeleteBarPromotions']) : canViewRestaurantOps
  const canCreatePromotions = barWorkspace ? hasPermission('canCreateBarPromotions') : hasPermission('canCreateRestaurant')
  const canEditPromotions = barWorkspace ? hasPermission('canEditBarPromotions') : hasPermission('canEditRestaurant')
  const canDeletePromotions = barWorkspace ? hasPermission('canDeleteBarPromotions') : hasPermission('canDeleteRestaurant')
  const canViewRecipes = barWorkspace ? hasAny(['canViewBarRecipes', 'canCreateBarRecipes', 'canEditBarRecipes', 'canDeleteBarRecipes']) : canViewRestaurantOps
  const canCreateRecipes = barWorkspace ? hasPermission('canCreateBarRecipes') : hasPermission('canCreateRestaurant')
  const canEditRecipes = barWorkspace ? hasPermission('canEditBarRecipes') : hasPermission('canEditRestaurant')
  const canDeleteRecipes = barWorkspace ? hasPermission('canDeleteBarRecipes') : hasPermission('canDeleteRestaurant')
  const canViewCombos = barWorkspace ? hasAny(['canViewBarCombos', 'canCreateBarCombos', 'canEditBarCombos', 'canDeleteBarCombos']) : canViewRestaurantOps
  const canCreateCombos = barWorkspace ? hasPermission('canCreateBarCombos') : hasPermission('canCreateRestaurant')
  const canEditCombos = barWorkspace ? hasPermission('canEditBarCombos') : hasPermission('canEditRestaurant')
  const canDeleteCombos = barWorkspace ? hasPermission('canDeleteBarCombos') : hasPermission('canDeleteRestaurant')
  const canViewDeliveries = barWorkspace ? hasAny(['canViewBarDeliveries', 'canCreateBarDeliveries', 'canEditBarDeliveries']) : canViewRestaurantOps
  const canCreateDeliveries = barWorkspace ? hasPermission('canCreateBarDeliveries') : hasPermission('canCreateRestaurant')
  const canEditDeliveries = barWorkspace ? hasPermission('canEditBarDeliveries') : hasPermission('canEditRestaurant')
  const canSplitBills = barWorkspace ? hasPermission('canSplitBarBills') : hasPermission('canEditRestaurant')
  const canViewRestaurant = barWorkspace
    ? ['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu', 'canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canViewBarQueue', 'canUpdateBarQueue', 'canCollectBarPayments'].some(hasPermission) || canViewTables || canViewServers || canViewReservations || canViewPromotions || canViewRecipes || canViewCombos || canViewDeliveries || hasPermission('canViewBarTips')
    : canViewRestaurantOps || hasPermission('canViewBarQueue')
  const canCreateRestaurant = barWorkspace ? hasPermission('canCreateBarOrders') : hasPermission('canCreateRestaurant')
  const canCreateMenuItem = barWorkspace ? hasPermission('canCreateBarMenu') : hasPermission('canCreateRestaurant')
  const canEditRestaurant = barWorkspace ? hasPermission('canEditBarOrders') : hasPermission('canEditRestaurant')
  const canViewRestaurantSales = hasPermission('canViewSale') || hasPermission('canViewReportSalesSummary')
  const canManageTableMerges = canMergeTables && (barWorkspace ? hasFeature('bar.tables') : hasFeature('restaurant.merge_tables'))
  const canInvoiceOrders = hasFeature('receivables') && hasPermission('canCreateReceivable')
  const canInvoiceOrder = (order: Order) => canInvoiceOrders && (Boolean(order.customerId || order.customer?.id) || hasPermission('canViewCustomer'))
  const canEditMenuItem = barWorkspace ? hasPermission('canEditBarMenu') : hasPermission('canEditRestaurant')
  const canCancelOrder = barWorkspace ? hasPermission('canCancelBarOrders') : (hasPermission('canDeleteRestaurant') || hasPermission('canCancelRestaurantOrders'))
  const canUpdateBarQueue = barWorkspace ? (hasPermission('canEditBarOrders') || hasPermission('canUpdateBarQueue')) : (canEditRestaurant || hasPermission('canUpdateBarQueue'))
  const canUpdateOrder = (order: Order) => canEditRestaurant || (hasPermission('canUpdateBarQueue') && order.items.length > 0 && order.items.every(item => item.station === 'bar'))
  const canAdjustStockOut = hasPermission('canAdjustStock')
  const canAdjustStock = canAdjustStockOut || hasPermission('canRecordStockIn')
  const canPrintReceipts = hasPermission('canPrintReceipt')
  const canAdjustOrderItems = hasPermission('canAdjustOrderItems')
  const canLinkWaiterToHr = canViewRestaurantOps && hasFeature('restaurant.waiters') && hasFeature('hr') && ['canViewHR', 'canCreateHREmployee', 'canEditHREmployee'].some(hasPermission)
  const [tab, setActiveTab] = useState(activeRouteTab || 'dashboard')
  const barOrderFlow = barWorkspace || tab === 'bar'
  const setTab = (nextTab: string) => {
    setActiveTab(nextTab)
    const basePath = barWorkspace ? '/tenant/bar' : '/tenant/restaurant'
    const pathTab = barWorkspace && nextTab === 'bar' ? 'queue' : nextTab
    if (activeRouteTab !== nextTab) navigate(`${basePath}/${pathTab}`)
  }
  const [tables, setTables] = useState<Table[]>([])
  const [waiters, setWaiters] = useState<Waiter[]>([])
  const [waiterPaymentAccounts, setWaiterPaymentAccounts] = useState<WaiterPaymentAccount[]>([])
  const [waiterLinkableUsers, setWaiterLinkableUsers] = useState<{ id: string; name: string; email: string | null; role: string }[]>([])
  const [hrWaiterEmployees, setHrWaiterEmployees] = useState<HrWaiterEmployee[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [orderInvoices, setOrderInvoices] = useState<Record<string, any>>({})
  const [receivableCustomers, setReceivableCustomers] = useState<{ id: string; name: string }[]>([])
  const [kitchenOrders, setKitchenOrders] = useState<Order[]>([])
  const [barOrders, setBarOrders] = useState<Order[]>([])
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [deliveries, setDeliveries] = useState<Delivery[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [productCategories, setProductCategories] = useState<Array<{ id: string; name: string }>>([])
  const [categorySearch, setCategorySearch] = useState('')
  const [menuEntries, setMenuEntries] = useState<RestaurantMenuEntry[]>([])
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [activeWaiterId, setActiveWaiterId] = useState(() => sessionStorage.getItem('restaurant.activeWaiterId') || '')
  const [waiterSessionToken, setWaiterSessionToken] = useState(() => sessionStorage.getItem('restaurant.waiterSessionToken') || '')
  const [waiterKioskMode, setWaiterKioskMode] = useState(() => sessionStorage.getItem('restaurant.waiterKioskMode') === 'true')
  const requiresWaiterIdentity = waiters.some(waiter => waiter.isActive)
  const waiterIdentityConfirmed = Boolean(activeWaiterId && waiterSessionToken)
  const waiterMode = waiterKioskMode || waiterIdentityConfirmed
  const canCreateOrder = canCreateRestaurant || (barOrderFlow && hasPermission('canCreateBarOrders'))
  const canAddMenuEntry = canCreateMenuItem || (barOrderFlow && hasPermission('canCreateBarMenu'))
  const canEditMenuEntry = (entry: RestaurantMenuEntry) => entry.station === 'bar' ? hasPermission('canEditBarMenu') : hasPermission('canEditRestaurant')
  const canDeleteMenuEntry = (entry: RestaurantMenuEntry) => entry.station === 'bar' ? hasPermission('canDeleteBarMenu') : hasPermission('canDeleteRestaurant')
  const canStartOrder = canCreateOrder && (waiterKioskMode ? waiterIdentityConfirmed : (!requiresWaiterIdentity || waiterIdentityConfirmed))
  const [pinWaiter, setPinWaiter] = useState<Waiter | null>(null)
  const [waiterPin, setWaiterPin] = useState('')
  const [showWaiterPinDialog, setShowWaiterPinDialog] = useState(false)
  const [verifyingWaiterPin, setVerifyingWaiterPin] = useState(false)
  const [kitchenPrinterId, setKitchenPrinterId] = useState(() => { try { return localStorage.getItem('jibusales_kitchen_printer_id') || '' } catch { return '' } })
  const [availablePrinters, setAvailablePrinters] = useState<PrintAgentPrinter[]>([])
  const [printAgentUrl, setPrintAgentUrl] = useState('')
  const [printerDiscoveryBusy, setPrinterDiscoveryBusy] = useState(false)
  const [printingOrderId, setPrintingOrderId] = useState('')
  const [showPrinterDialog, setShowPrinterDialog] = useState(false)
  const [loading, setLoading] = useState(false)
  const online = useOnlineStatus()
  const [showTableModal, setShowTableModal] = useState(false)
  const [showWaiterModal, setShowWaiterModal] = useState(false)
  const [showOrderModal, setShowOrderModal] = useState(false)
  const [showReservationModal, setShowReservationModal] = useState(false)
  const [showRecipeModal, setShowRecipeModal] = useState(false)
  const [showDeliveryModal, setShowDeliveryModal] = useState(false)
  const [showHappyHourModal, setShowHappyHourModal] = useState(false)
  const [editingHappyHourId, setEditingHappyHourId] = useState<string | null>(null)
  const [showComboModal, setShowComboModal] = useState(false)
  const [showSplitModal, setShowSplitModal] = useState(false)
  const [showMoveModal, setShowMoveModal] = useState(false)
  const [showCompleteModal, setShowCompleteModal] = useState(false)
  const [showEditTableModal, setShowEditTableModal] = useState(false)
  const [showEditWaiterModal, setShowEditWaiterModal] = useState(false)
  const [showEditRecipeModal, setShowEditRecipeModal] = useState(false)
  const [showMergeModal, setShowMergeModal] = useState(false)
  const [showMenuEntryModal, setShowMenuEntryModal] = useState(false)
  const [showStockAdjustModal, setShowStockAdjustModal] = useState(false)
  const [editingMenuEntry, setEditingMenuEntry] = useState<RestaurantMenuEntry | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [menuSearchQuery, setMenuSearchQuery] = useState('')
  const [stockSearchQuery, setStockSearchQuery] = useState('')
  const [stockAdjustProduct, setStockAdjustProduct] = useState<Product | null>(null)
  const [stockAdjustForm, setStockAdjustForm] = useState({ adjustmentType: 'stock_in', quantity: 1, reason: '' })
  const [savingStockAdjustment, setSavingStockAdjustment] = useState(false)
  const [menuCategoryFilter, setMenuCategoryFilter] = useState('all')
  const [orderStatusFilter, setOrderStatusFilter] = useState('all')
  const [reservationDateFilter, setReservationDateFilter] = useState('')
  const [happyHours, setHappyHours] = useState<HappyHourRule[]>([])
  const [combos, setCombos] = useState<ComboMeal[]>([])
  const [tips, setTips] = useState<Tip[]>([])
  const [editingTable, setEditingTable] = useState<Table | null>(null)
  const [editingWaiter, setEditingWaiter] = useState<Waiter | null>(null)
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null>(null)
  const [splitOrder, setSplitOrder] = useState<Order | null>(null)
  const [moveOrder, setMoveOrder] = useState<Order | null>(null)
  const [completeOrderData, setCompleteOrderData] = useState<Order | null>(null)
  const [invoiceOrder, setInvoiceOrder] = useState<Order | null>(null)
  const [invoiceOrderCustomerId, setInvoiceOrderCustomerId] = useState('')
  const [creatingOrderInvoice, setCreatingOrderInvoice] = useState(false)
  const [mergeTableIds, setMergeTableIds] = useState<string[]>([])
  const [mergePrimaryId, setMergePrimaryId] = useState('')
  const [tableForm, setTableForm] = useState({ name: '', capacity: 4, area: '' })
  const [menuForm, setMenuForm] = useState({ productId: '', category: 'General', description: '', station: 'kitchen', price: '' })
  const [waiterForm, setWaiterForm] = useState({ name: '', phone: '', pin: '', employeeId: '', cashAccountId: '', userId: 'auto', canManageTables: false })
  const [editTableForm, setEditTableForm] = useState({ name: '', capacity: 4, area: '', status: 'available', isActive: true })
  const [editWaiterForm, setEditWaiterForm] = useState({ name: '', phone: '', code: '', pin: '', regenerateCode: false, isActive: true, employeeId: '', cashAccountId: '', userId: 'none', canManageTables: false })
  const [reservationForm, setReservationForm] = useState({ customerName: '', customerPhone: '', date: '', time: '', guests: 1, tableId: '', specialRequests: '' })
  const [deliveryForm, setDeliveryForm] = useState({ orderId: '', customerName: '', customerPhone: '', address: '', riderName: '', riderPhone: '', deliveryFee: 0, notes: '' })
  const [orderForm, setOrderForm] = useState({ tableId: '', waiterId: '', orderType: 'dine_in', guestCount: 1, specialInstructions: '' })
  const [orderItems, setOrderItems] = useState<{ productId: string; quantity: number; station: string; promotionId?: string | null }[]>([])
  const [bulkPromotionId, setBulkPromotionId] = useState('')
  const [adjustOrder, setAdjustOrder] = useState<Order | null>(null)
  const [adjustItems, setAdjustItems] = useState<{ productId: string; quantity: number; specialInstructions: string }[]>([])
  const [adjustSearchQuery, setAdjustSearchQuery] = useState('')
  const [adjustSaving, setAdjustSaving] = useState(false)
  const [recipeForm, setRecipeForm] = useState({ productId: '', name: '', yield: '', ingredients: [{ productId: '', quantity: 0, unit: 'Piece' }] })
  const [happyHourForm, setHappyHourForm] = useState(EMPTY_HAPPY_HOUR_FORM)
  const [comboForm, setComboForm] = useState({ name: '', description: '', price: 0, items: [{ productId: '', quantity: 1 }] })
  const [completeForm, setCompleteForm] = useState({ paymentMethod: 'cash', discount: 0, tipAmount: 0, tipWaiterId: '' })
  const [splitForm, setSplitForm] = useState<{ itemIds: string[]; paymentMethod: string; tipAmount: number }[]>([])

  useEffect(() => {
    const syncWaiterSession = () => {
      setActiveWaiterId(sessionStorage.getItem('restaurant.activeWaiterId') || '')
      setWaiterSessionToken(sessionStorage.getItem('restaurant.waiterSessionToken') || '')
      setWaiterKioskMode(sessionStorage.getItem('restaurant.waiterKioskMode') === 'true')
    }
    window.addEventListener('restaurant-waiter-session-changed', syncWaiterSession)
    return () => window.removeEventListener('restaurant-waiter-session-changed', syncWaiterSession)
  }, [])

  const tabFeature: Record<string, string> = {
    dashboard: 'restaurant', tables: 'restaurant.tables', orders: 'restaurant.orders',
    kitchen: 'restaurant.kitchen', bar: 'restaurant.bar', menu: 'restaurant', stockroom: 'restaurant',
    reservations: 'restaurant.reservations', recipes: 'restaurant.recipes', delivery: 'restaurant.delivery',
    waiters: 'restaurant.waiters', 'happy-hour': barWorkspace ? 'bar.happy_hour' : 'restaurant.happy_hour', combos: 'restaurant.combos', tips: 'restaurant.tips',
  }
  const barTabFeature: Record<string, string> = {
    tables: 'bar.tables', waiters: 'bar.waiters', reservations: 'bar.reservations',
    'happy-hour': 'bar.happy_hour', recipes: 'bar.recipes', combos: 'bar.combos',
    'split-bills': 'bar.split_bills', delivery: 'bar.delivery', tips: 'bar.tips',
  }
  const featureAllowedForTab = (value: string) => {
    if (barWorkspace && value === 'dashboard') return hasFeature('bar')
    if (value === 'bar') return barWorkspace ? hasFeature('bar') : hasFeature('restaurant.bar')
    if (barWorkspace && ['orders', 'menu'].includes(value)) return hasFeature('bar')
    if (barWorkspace && barTabFeature[value]) return hasFeature(barTabFeature[value])
    if (value === 'orders') return hasFeature('restaurant.orders')
    if (value === 'menu') return hasFeature('restaurant')
    return hasFeature(tabFeature[value] || 'restaurant')
  }
  const barTabPermissions: Record<string, string[]> = {
    dashboard: ['canViewBarOrders'],
    tables: ['canViewBarTables', 'canCreateBarTables', 'canEditBarTables', 'canDeleteBarTables', 'canMergeBarTables'],
    orders: ['canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canCollectBarPayments'],
    bar: ['canViewBarQueue', 'canUpdateBarQueue'],
    menu: ['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu'],
    reservations: ['canViewBarReservations', 'canCreateBarReservations', 'canEditBarReservations', 'canCancelBarReservations', 'canDeleteBarReservations'],
    recipes: ['canViewBarRecipes', 'canCreateBarRecipes', 'canEditBarRecipes', 'canDeleteBarRecipes'],
    'happy-hour': ['canViewBarPromotions', 'canCreateBarPromotions', 'canEditBarPromotions', 'canDeleteBarPromotions'],
    combos: ['canViewBarCombos', 'canCreateBarCombos', 'canEditBarCombos', 'canDeleteBarCombos'],
    'split-bills': ['canSplitBarBills'],
    delivery: ['canViewBarDeliveries', 'canCreateBarDeliveries', 'canEditBarDeliveries'],
    tips: ['canViewBarTips'],
    waiters: ['canViewBarServers', 'canCreateBarServers', 'canEditBarServers', 'canDeactivateBarServer', 'canReactivateBarServer'],
  }
  const canAccessTab = (value: string) => (canCollectBarPaymentsOnly ? value === 'orders' : barWorkspace
    ? Boolean(barTabPermissions[value]?.some(hasPermission)) && featureAllowedForTab(value)
    : (value === 'bar' ? canViewRestaurantOps || hasPermission('canViewBarQueue') : canViewRestaurantOps) && featureAllowedForTab(value)) &&
    (value !== 'stockroom' || hasPermission('canViewProduct'))

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const [tablesRes, waitersRes, productsRes, statsRes, hrEmployeesRes, menuRes, waiterAccountsRes, linkableUsersRes] = await Promise.all([
        !canCollectBarPaymentsOnly && (barWorkspace ? hasFeature('bar.tables') && canViewTables : hasFeature('restaurant.tables') && canViewRestaurantOps) ? apiFetch('/api/restaurant/tables') : Promise.resolve(null),
        !canCollectBarPaymentsOnly && (barWorkspace ? hasFeature('bar.waiters') && canViewServers : hasFeature('restaurant.waiters') && canViewRestaurantOps) ? apiFetch('/api/restaurant/waiters') : Promise.resolve(null),
        !canCollectBarPaymentsOnly && (hasFeature('restaurant') || hasFeature('bar')) && hasPermission('canViewProduct') ? apiFetch('/api/inventory?limit=500') : Promise.resolve(null),
        !canCollectBarPaymentsOnly && (barWorkspace ? hasFeature('bar') && hasPermission('canViewBarOrders') : hasFeature('restaurant') && canViewRestaurantOps) ? apiFetch('/api/restaurant/dashboard') : Promise.resolve(null),
        !barWorkspace && canLinkWaiterToHr ? apiFetch('/api/restaurant/waiters/hr-employees') : Promise.resolve(null),
        !canCollectBarPaymentsOnly && (hasFeature('restaurant') && canViewRestaurantOps || hasFeature('bar') && ['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu', 'canCreateBarOrders'].some(hasPermission)) ? apiFetch('/api/restaurant/menu') : Promise.resolve(null),
        (barWorkspace ? hasFeature('bar.waiters') && hasPermission('canEditBarServers') : hasFeature('restaurant.waiters') && hasPermission('canEditRestaurant')) ? apiFetch('/api/restaurant/waiters/payment-accounts') : Promise.resolve(null),
        (barWorkspace ? hasFeature('bar.waiters') && (hasPermission('canEditBarServers') || hasPermission('canCreateBarServers')) : hasFeature('restaurant.waiters') && (hasPermission('canEditRestaurant') || hasPermission('canCreateRestaurant'))) && !canCollectBarPaymentsOnly ? apiFetch('/api/restaurant/waiters/linkable-users') : Promise.resolve(null),
      ])
      if (tablesRes?.ok) setTables(await tablesRes.json())
      else if (barWorkspace ? !hasFeature('bar.tables') : !hasFeature('restaurant.tables')) setTables([])
      if (waitersRes?.ok) setWaiters(await waitersRes.json())
      else if (barWorkspace ? !hasFeature('bar.waiters') : !hasFeature('restaurant.waiters')) setWaiters([])
      if (waiterAccountsRes?.ok) setWaiterPaymentAccounts(await waiterAccountsRes.json())
      else if (barWorkspace ? !hasFeature('bar.waiters') : !hasFeature('restaurant.waiters')) setWaiterPaymentAccounts([])
      if (linkableUsersRes?.ok) setWaiterLinkableUsers(await linkableUsersRes.json())
      else setWaiterLinkableUsers([])
      if (hrEmployeesRes?.ok) setHrWaiterEmployees(await hrEmployeesRes.json())
      else if (!canLinkWaiterToHr) setHrWaiterEmployees([])
      if (productsRes?.ok) { const p = await productsRes.json(); setProducts(p?.products || p?.records || []) }
      else if (!productsRes && !online && hasPermission('canViewProduct')) { const local = await getLocalProducts(); setProducts(local.map((p: any) => ({ id: p.id, name: p.product_name, price: p.unit_price, quantity: p.quantity }))) }
      if (statsRes?.ok) setStats(await statsRes.json())
      if (menuRes?.ok) setMenuEntries(await menuRes.json())
    } catch (e) { console.error(e) }
    setLoading(false)
  }, [barWorkspace, canCollectBarPaymentsOnly, canEditRestaurant, canLinkWaiterToHr, canViewRestaurant, canViewRestaurantOps, canViewServers, canViewTables, hasFeature, hasPermission, online])

  useEffect(() => { fetchData() }, [fetchData])

  const refreshTableOccupancy = async () => {
    try {
      const response = await apiFetch('/api/restaurant/tables')
      if (response.ok) setTables(await response.json())
    } catch (error) { console.error(error) }
  }

  useEffect(() => {
    const allowedTabs = ['dashboard', 'tables', 'orders', 'kitchen', 'bar', 'menu', 'stockroom', 'reservations', 'recipes', 'delivery', 'waiters', 'happy-hour', 'combos', 'tips', 'split-bills']
    if (!activeRouteTab || !allowedTabs.includes(activeRouteTab)) {
      navigate(barWorkspace ? '/tenant/bar/dashboard' : '/tenant/restaurant/dashboard', { replace: true })
      return
    }
    if (!canAccessTab(activeRouteTab)) {
      const fallback = allowedTabs.find(canAccessTab)
      if (fallback) navigate(`${barWorkspace ? '/tenant/bar' : '/tenant/restaurant'}/${barWorkspace && fallback === 'bar' ? 'queue' : fallback}`, { replace: true })
      return
    }
    setActiveTab(activeRouteTab === 'split-bills' ? 'orders' : activeRouteTab)
  }, [activeRouteTab, routeTab, navigate, barWorkspace, canViewRestaurant, hasFeature, hasPermission])

  useEffect(() => {
    if (activeWaiterId && waiters.length > 0 && !waiters.some(waiter => waiter.id === activeWaiterId && waiter.isActive)) {
      setActiveWaiterId('')
      setWaiterSessionToken('')
      sessionStorage.removeItem('restaurant.activeWaiterId')
      sessionStorage.removeItem('restaurant.waiterSessionToken')
      setWaiterKioskMode(sessionStorage.getItem('restaurant.waiterKioskMode') === 'true')
      window.dispatchEvent(new Event('restaurant-waiter-session-changed'))
      return
    }
    if (activeWaiterId) sessionStorage.setItem('restaurant.activeWaiterId', activeWaiterId)
    else sessionStorage.removeItem('restaurant.activeWaiterId')
    if (waiterSessionToken) sessionStorage.setItem('restaurant.waiterSessionToken', waiterSessionToken)
    else sessionStorage.removeItem('restaurant.waiterSessionToken')
  }, [activeWaiterId, waiterSessionToken, waiters])

  const clearWaiterIdentity = () => {
    setActiveWaiterId('')
    setWaiterSessionToken('')
    sessionStorage.removeItem('restaurant.activeWaiterId')
    sessionStorage.removeItem('restaurant.waiterSessionToken')
    setWaiterKioskMode(sessionStorage.getItem('restaurant.waiterKioskMode') === 'true')
    window.dispatchEvent(new Event('restaurant-waiter-session-changed'))
  }

  const requestWaiterIdentity = (waiterId: string) => {
    if (waiterId === 'unassigned') { clearWaiterIdentity(); return }
    const waiter = waiters.find(candidate => candidate.id === waiterId && candidate.isActive)
    if (!waiter) return
    if (!waiter.hasPin) {
      toast({ variant: 'destructive', title: `A manager must set a PIN for ${waiter.name} first` })
      return
    }
    setPinWaiter(waiter)
    setWaiterPin('')
    setShowWaiterPinDialog(true)
  }

  const confirmWaiterIdentity = async () => {
    if (!pinWaiter || !/^\d{4,8}$/.test(waiterPin)) {
      toast({ variant: 'destructive', title: 'Enter the waiter PIN (4 to 8 digits)' })
      return
    }
    setVerifyingWaiterPin(true)
    try {
      const response = await apiFetch(`/api/restaurant/waiters/${pinWaiter.id}/verify-pin`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: waiterPin }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'PIN verification failed')
      setActiveWaiterId(pinWaiter.id)
      setWaiterSessionToken(data.token)
      setWaiterKioskMode(true)
      sessionStorage.setItem('restaurant.activeWaiterId', pinWaiter.id)
      sessionStorage.setItem('restaurant.waiterSessionToken', data.token)
      sessionStorage.setItem('restaurant.waiterKioskMode', 'true')
      window.dispatchEvent(new Event('restaurant-waiter-session-changed'))
      setShowWaiterPinDialog(false)
      setWaiterPin('')
      setPinWaiter(null)
      toast({ title: `${pinWaiter.name} confirmed for this shift` })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'PIN verification failed' }) }
    finally { setVerifyingWaiterPin(false) }
  }

  const fetchOrders = useCallback(async () => {
    try {
      const res = await apiFetch('/api/restaurant/orders')
      if (!res.ok) return
      const rows: Order[] = await res.json()
      setOrders(rows)
      if (!canCollectBarPaymentsOnly && canInvoiceOrders && rows.length) {
        const [invoiceResult, customerResult] = await Promise.allSettled([
          apiFetch(`/api/receivables/source-invoices?sourceType=restaurant_order&sourceIds=${rows.map(row => row.id).join(',')}`).then(response => response.json()),
          hasPermission('canViewCustomer') ? apiFetch('/api/receivables/customers?limit=1000').then(response => response.json()) : Promise.resolve({ customers: [] }),
        ])
        if (invoiceResult.status === 'fulfilled') setOrderInvoices(Object.fromEntries((invoiceResult.value.invoices || []).map((invoice: any) => [invoice.sourceId, invoice])))
        if (customerResult.status === 'fulfilled') setReceivableCustomers((customerResult.value.customers || []).map((customer: any) => ({ id: customer.id, name: customer.name })))
      } else {
        setOrderInvoices({})
        setReceivableCustomers([])
      }
    } catch (e) { console.error(e) }
  }, [canCollectBarPaymentsOnly, canInvoiceOrders, hasPermission])

  const fetchKitchen = useCallback(async () => {
    try {
      const [kRes, bRes] = await Promise.all([apiFetch('/api/restaurant/kitchen/orders'), apiFetch('/api/restaurant/bar/orders')])
      if (kRes.ok) setKitchenOrders(await kRes.json())
      if (bRes.ok) setBarOrders(await bRes.json())
    } catch (e) { console.error(e) }
  }, [])

  const fetchReservations = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/reservations'); if (res.ok) setReservations(await res.json()) } catch (e) { console.error(e) }
  }, [])

  const fetchRecipes = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/recipes'); if (res.ok) setRecipes(await res.json()) } catch (e) { console.error(e) }
  }, [])

  const fetchDeliveries = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/deliveries'); if (res.ok) setDeliveries(await res.json()) } catch (e) { console.error(e) }
  }, [])

  const fetchHappyHours = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/happy-hour'); if (res.ok) setHappyHours(await res.json()) } catch (e) { console.error(e) }
  }, [])

  const refreshMenuOffers = useCallback(async () => {
    try {
      const response = await apiFetch('/api/restaurant/menu')
      if (response.ok) setMenuEntries(await response.json())
    } catch (error) { console.error('Could not refresh Bar menu offers:', error) }
  }, [])

  const fetchCombos = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/combos'); if (res.ok) setCombos(await res.json()) } catch (e) { console.error(e) }
  }, [])

  const fetchTips = useCallback(async () => {
    try { const res = await apiFetch('/api/restaurant/tips'); if (res.ok) setTips(await res.json()) } catch (e) { console.error(e) }
  }, [])

  useEffect(() => {
    if (tab === 'orders') fetchOrders()
    if (tab === 'kitchen' || tab === 'bar') fetchKitchen()
    if (tab === 'reservations') fetchReservations()
    if (tab === 'recipes') fetchRecipes()
    if (tab === 'stockroom') fetchRecipes()
    if (tab === 'delivery') fetchDeliveries()
    if (tab === 'happy-hour') fetchHappyHours()
    if (tab === 'combos') fetchCombos()
    if (tab === 'tips') fetchTips()
  }, [tab, fetchOrders, fetchKitchen, fetchReservations, fetchRecipes, fetchDeliveries, fetchHappyHours, fetchCombos, fetchTips])

  useEffect(() => {
    if (tab !== 'kitchen' && tab !== 'bar') return
    const timer = window.setInterval(() => void fetchKitchen(), 10000)
    return () => window.clearInterval(timer)
  }, [tab, fetchKitchen])

  useEffect(() => {
    if (!barWorkspace || !hasFeature('bar.happy_hour') || !['menu', 'orders'].includes(tab)) return
    const timer = window.setInterval(() => void refreshMenuOffers(), 10000)
    return () => window.clearInterval(timer)
  }, [barWorkspace, hasFeature, refreshMenuOffers, tab])

  useEffect(() => {
    if (!barWorkspace || tab !== 'menu') return
    let pending = false
    const refresh = async () => {
      if (document.hidden || pending) return
      pending = true
      try { await refreshMenuOffers() } finally { pending = false }
    }
    const timer = window.setInterval(() => void refresh(), 5000)
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [barWorkspace, tab, refreshMenuOffers])

  // === Table handlers ===
  const createTable = async () => {
    if (!tableForm.name.trim()) { toast({ variant: 'destructive', title: 'Table name is required' }); return }
    if (tableForm.capacity < 1) { toast({ variant: 'destructive', title: 'Capacity must be at least 1' }); return }
    try { const res = await apiFetch('/api/restaurant/tables', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(tableForm) }); if (res.ok) { toast({ title: 'Table added' }); setShowTableModal(false); setTableForm({ name: '', capacity: 4, area: '' }); fetchData() } else { toast({ variant: 'destructive', title: 'Failed to add table' }) } } catch (e) { toast({ variant: 'destructive', title: 'Failed to add table' }) }
  }
  const deleteTable = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/tables/${id}`, { method: 'DELETE' }); if (res.ok) { toast({ title: 'Table deleted' }); fetchData() } } catch (e) { console.error(e) }
  }
  const updateTable = async () => {
    if (!editingTable) return
    if (!editTableForm.name.trim()) { toast({ variant: 'destructive', title: 'Table name is required' }); return }
    if (editTableForm.capacity < 1) { toast({ variant: 'destructive', title: 'Capacity must be at least 1' }); return }
    try { const res = await apiFetch(`/api/restaurant/tables/${editingTable.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editTableForm) }); if (res.ok) { toast({ title: 'Table updated' }); setShowEditTableModal(false); setEditingTable(null); fetchData() } } catch (e) { console.error(e) }
  }
  const markTableCleaned = async (table: Table) => {
    try {
      const res = await apiFetch(`/api/restaurant/tables/${table.id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'available' }) })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error || 'Could not update table status.')
      toast({ title: `${table.name} is available` })
      await fetchData()
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update table status.' })
    }
  }
  const mergeTables = async () => {
    if (mergeTableIds.length < 2 || !mergePrimaryId) return toast({ variant: 'destructive', title: 'Select at least 2 tables and a primary' })
    try { const res = await apiFetch('/api/restaurant/tables/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableIds: mergeTableIds, primaryTableId: mergePrimaryId }) }); if (!res.ok) { const result = await res.json().catch(() => ({})); throw new Error(result.error || 'Tables could not be merged.') } toast({ title: 'Tables merged' }); setShowMergeModal(false); setMergeTableIds([]); setMergePrimaryId(''); fetchData() } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Tables could not be merged.' }) }
  }
  const unmergeTable = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/tables/${id}/unmerge`, { method: 'POST' }); if (!res.ok) { const result = await res.json().catch(() => ({})); throw new Error(result.error || 'Table could not be unmerged.') } toast({ title: 'Table separated' }); fetchData() } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Table could not be unmerged.' }) }
  }
  const openEditTable = (t: Table) => { setEditingTable(t); setEditTableForm({ name: t.name, capacity: t.capacity, area: t.area || '', status: t.status, isActive: t.isActive }); setShowEditTableModal(true) }

  // === Waiter handlers ===
  const createWaiter = async () => {
    if (!waiterForm.name.trim()) { toast({ variant: 'destructive', title: 'Waiter name is required' }); return }
    if (!/^\d{4,8}$/.test(waiterForm.pin)) { toast({ variant: 'destructive', title: 'Set a PIN with 4 to 8 digits' }); return }
    try {
      const payload = canLinkWaiterToHr ? waiterForm : (({ employeeId: _employeeId, ...form }) => form)(waiterForm)
      const res = await apiFetch('/api/restaurant/waiters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not add waiter')
      toast({ title: `Server added · sign-in code ${data.code}` }); setShowWaiterModal(false); setWaiterForm({ name: '', phone: '', pin: '', employeeId: '', cashAccountId: '', userId: 'auto', canManageTables: false }); fetchData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not add waiter' }) }
  }
  const applyHrEmployeeToWaiterForm = (employeeId: string, editing = false) => {
    const employee = hrWaiterEmployees.find(item => item.id === employeeId)
    const details = employee ? {
      name: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
      phone: employee.phone || '',
    } : null
    if (editing) setEditWaiterForm(form => ({ ...form, employeeId: employeeId === 'manual' ? '' : employeeId, ...(details || {}) }))
    else setWaiterForm(form => ({ ...form, employeeId: employeeId === 'manual' ? '' : employeeId, ...(details || {}) }))
  }
  const deleteWaiter = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/waiters/${id}`, { method: 'DELETE' }); const data = await res.json().catch(() => ({})); if (res.ok) { toast({ title: data.message || 'Waiter deactivated' }); fetchData() } else { toast({ variant: 'destructive', title: data.error || 'Could not deactivate waiter' }) } } catch (e) { console.error(e) }
  }
  const reactivateWaiter = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/waiters/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: true }) }); const data = await res.json().catch(() => ({})); if (res.ok) { toast({ title: 'Waiter reactivated' }); fetchData() } else { toast({ variant: 'destructive', title: data.error || 'Could not reactivate waiter' }) } } catch (e) { console.error(e) }
  }
  const updateWaiter = async () => {
    if (!editingWaiter) return
    if (!editWaiterForm.name.trim()) { toast({ variant: 'destructive', title: 'Waiter name is required' }); return }
    if (editWaiterForm.pin && !/^\d{4,8}$/.test(editWaiterForm.pin)) { toast({ variant: 'destructive', title: 'PIN must contain 4 to 8 digits' }); return }
    try {
      const payload = canLinkWaiterToHr ? editWaiterForm : (({ employeeId: _employeeId, ...form }) => form)(editWaiterForm)
      const res = await apiFetch(`/api/restaurant/waiters/${editingWaiter.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not update waiter')
      if (editWaiterForm.pin && activeWaiterId === editingWaiter.id) clearWaiterIdentity()
      toast({ title: editWaiterForm.regenerateCode ? `Server updated · new code ${data.code}` : 'Server updated' }); setShowEditWaiterModal(false); setEditingWaiter(null); fetchData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update waiter' }) }
  }
  const openEditWaiter = (w: Waiter) => { setEditingWaiter(w); setEditWaiterForm({ name: w.name, phone: w.phone || '', code: w.code || '', pin: '', regenerateCode: false, isActive: w.isActive, employeeId: w.employeeId || '', cashAccountId: w.cashAccountId || '', userId: w.linkedUser?.isSystemUser ? 'auto' : (w.userId || 'none'), canManageTables: Boolean(w.canManageTables) }); setShowEditWaiterModal(true) }

  // === Order handlers ===
  const createOrder = async () => {
    if (!orderForm.tableId && orderForm.orderType === 'dine_in') { toast({ variant: 'destructive', title: 'Select a table for dine-in orders' }); return }
    if (waiters.some(waiter => waiter.isActive) && (!activeWaiterId || !waiterSessionToken)) { toast({ variant: 'destructive', title: 'Select a waiter and confirm their PIN before taking an order' }); return }
    if (orderItems.length === 0) { toast({ variant: 'destructive', title: 'Add at least one item to the order' }); return }
    if (orderItems.some(i => !i.productId || i.quantity < 1)) { toast({ variant: 'destructive', title: 'All items must have a product and quantity' }); return }
    try {
      const items = orderItems.map(i => {
        const menuEntry = menuEntries.find(entry => entry.productId === i.productId)
        return { productId: i.productId, quantity: i.quantity, price: menuEntry?.price || 0, station: menuEntry?.station || i.station, promotionId: i.promotionId || null }
      })
      const res = await apiFetch('/api/restaurant/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(waiterSessionToken ? { 'X-Restaurant-Waiter-Session': waiterSessionToken } : {}) }, body: JSON.stringify({ ...orderForm, orderType: barOrderFlow ? 'bar' : orderForm.orderType, waiterId: activeWaiterId || null, items }) })
      if (res.ok) {
        const createdOrder = await res.json()
        toast({ title: 'Order created' })
        setShowOrderModal(false)
        setOrderForm({ tableId: '', waiterId: '', orderType: 'dine_in', guestCount: 1, specialInstructions: '' })
        setOrderItems([])
        setMenuSearchQuery('')
        fetchOrders()
        void refreshTableOccupancy()
        if (kitchenPrinterId) {
          const stations = [...new Set((createdOrder.items || []).map((item: OrderItem) => item.station || 'kitchen'))].filter((station): station is 'kitchen' | 'bar' => station === 'kitchen' || station === 'bar')
          for (const station of stations) void printKitchenTicket(createdOrder, station)
        }
      } else {
        const data = await res.json().catch(() => ({}))
        if (data.code === 'WAITER_PIN_REQUIRED') {
          const waiterId = activeWaiterId
          clearWaiterIdentity()
          if (waiterId) requestWaiterIdentity(waiterId)
        }
        toast({ variant: 'destructive', title: data.error || 'Could not create order' })
      }
    } catch (e) { console.error(e) }
  }
  const updateOrderStatus = async (id: string, status: string) => {
    try {
      const res = await apiFetch(`/api/restaurant/orders/${id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Could not mark order ${status}`)
      toast({ title: `Order ${status}` }); fetchOrders(); void refreshTableOccupancy(); if (tab === 'kitchen' || tab === 'bar') fetchKitchen()
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : `Could not mark order ${status}` }) }
  }
  const printPaidReceipt = async (saleId: string, barOrderCreatedAt?: string) => {
    try {
      const receipt = await receiptsApi.get(saleId)
      const additionalDetails = barOrderCreatedAt
        ? [...(receipt.additionalDetails || []), { label: 'Bar order date & time', value: new Date(barOrderCreatedAt).toLocaleString() }]
        : receipt.additionalDetails
      printReceiptInBrowser(() => Promise.resolve({ ...receipt, additionalDetails, documentTitle: 'PAID RECEIPT' }), receipt.receiptNo)
    } catch {
      toast({ variant: 'destructive', title: 'Payment saved, but the receipt could not be opened. Reprint it from the completed order.' })
    }
  }
  const completeOrder = async () => {
    if (!completeOrderData) return
    const barOrderCreatedAt = completeOrderData.items.some(item => item.station === 'bar') ? completeOrderData.createdAt : undefined
    try {
      const res = await apiFetch(`/api/restaurant/orders/${completeOrderData.id}/complete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...completeForm, tipWaiterId: Number(completeForm.tipAmount) > 0 ? completeForm.tipWaiterId : '' }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not complete order')
      toast({ title: 'Order completed & sale created' }); setShowCompleteModal(false); setCompleteOrderData(null); setCompleteForm({ paymentMethod: 'cash', discount: 0, tipAmount: 0, tipWaiterId: '' }); fetchOrders(); void refreshTableOccupancy()
      if (data?.sale?.id && canPrintReceipts) void printPaidReceipt(data.sale.id, barOrderCreatedAt)
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Could not complete order' }) }
  }
  const createOrderInvoice = async () => {
    if (!invoiceOrder) return
    const customerId = invoiceOrder.customerId || invoiceOrder.customer?.id || invoiceOrderCustomerId
    if (!customerId) { toast({ variant: 'destructive', title: 'Select a customer for this invoice' }); return }
    setCreatingOrderInvoice(true)
    try {
      const res = await apiFetch('/api/receivables/sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          branchId: localStorage.getItem('selectedBranchId') || undefined,
          items: invoiceOrder.items.map(item => ({ productId: item.productId, quantity: item.quantity, price: item.price, discount: item.discount })),
          paymentMethod: 'credit', amountPaid: 0,
          notes: `Restaurant/bar order ${invoiceOrder.orderNo}`,
          sourceType: 'restaurant_order', sourceId: invoiceOrder.id,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not create the customer invoice')
      toast({ title: 'Customer invoice created', description: `${data.receiptNo} is now in Receivables.` })
      setInvoiceOrder(null); setInvoiceOrderCustomerId(''); fetchOrders()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not create the customer invoice' }) }
    finally { setCreatingOrderInvoice(false) }
  }
  const moveOrderTable = async () => {
    if (!moveOrder) return
    if (!orderForm.tableId) { toast({ variant: 'destructive', title: 'Select a new table' }); return }
    try { const res = await apiFetch(`/api/restaurant/orders/${moveOrder.id}/move`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId: orderForm.tableId }) }); if (res.ok) { toast({ title: 'Order moved to new table' }); setShowMoveModal(false); setMoveOrder(null); fetchOrders(); void refreshTableOccupancy() } } catch (e) { console.error(e) }
  }
  const splitBill = async () => {
    if (!splitOrder) return
    try {
      const res = await apiFetch(`/api/restaurant/orders/${splitOrder.id}/split`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ splits: splitForm }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not split bill')
      toast({ title: 'Bill split successfully' }); setShowSplitModal(false); setSplitOrder(null); fetchOrders(); void refreshTableOccupancy()
      const barOrderCreatedAt = splitOrder.items.some(item => item.station === 'bar') ? splitOrder.createdAt : undefined
      for (const sale of Array.isArray(data?.sales) ? data.sales : []) if (sale?.id && canPrintReceipts) void printPaidReceipt(sale.id, barOrderCreatedAt)
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Could not split bill' }) }
  }
  const canCollectOrderPayment = (order: Order) => canCollectBarPaymentsOnly && order.status === 'served' && order.paymentStatus === 'unpaid' && order.items.length > 0 && order.items.every(item => item.station === 'bar')
  const openCompleteModal = (o: Order) => { setCompleteOrderData(o); setCompleteForm({ paymentMethod: 'cash', discount: 0, tipAmount: 0, tipWaiterId: canCollectBarPaymentsOnly ? '' : (o.waiter?.id || '') }); setShowCompleteModal(true) }
  const openMoveModal = (o: Order) => { setMoveOrder(o); setOrderForm({ ...orderForm, tableId: '' }); setShowMoveModal(true) }
  const openSplitModal = (o: Order) => { setSplitOrder(o); setSplitForm([{ itemIds: [], paymentMethod: 'cash', tipAmount: 0 }]); setShowSplitModal(true) }
  const adjustBarOnly = Boolean(adjustOrder && (adjustOrder.orderType === 'bar' || adjustOrder.items.every(item => item.station === 'bar')))
  const openAdjustModal = (o: Order) => {
    setAdjustOrder(o)
    setAdjustItems(o.items.map(item => ({ productId: item.productId, quantity: item.quantity, specialInstructions: item.specialInstructions || '' })))
    setAdjustSearchQuery('')
  }
  const updateAdjustItem = (idx: number, field: 'productId' | 'quantity' | 'specialInstructions', value: string) =>
    setAdjustItems(adjustItems.map((item, x) => x === idx ? { ...item, [field]: field === 'quantity' ? Math.max(0, Number(value) || 0) : value } : item))
  const removeAdjustItem = (idx: number) => setAdjustItems(adjustItems.filter((_, x) => x !== idx))
  const addAdjustItem = () => setAdjustItems([...adjustItems, { productId: '', quantity: 1, specialInstructions: '' }])
  const estimateAdjustTotal = () => adjustItems.reduce((sum, item) => {
    const entry = menuEntries.find(candidate => candidate.productId === item.productId)
    return sum + (Number(entry?.price) || 0) * item.quantity
  }, 0)
  const submitAdjustItems = async () => {
    if (!adjustOrder) return
    if (adjustItems.length === 0) { toast({ variant: 'destructive', title: 'Keep at least one item on the order' }); return }
    if (adjustItems.some(i => !i.productId || !Number.isInteger(i.quantity) || i.quantity < 1)) { toast({ variant: 'destructive', title: 'All items must have a product and a whole quantity of at least 1' }); return }
    setAdjustSaving(true)
    try {
      const res = await apiFetch(`/api/restaurant/orders/${adjustOrder.id}/adjust-items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: adjustItems.map(i => ({ productId: i.productId, quantity: i.quantity, specialInstructions: i.specialInstructions || undefined })) }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not adjust items')
      toast({ title: `Items adjusted${data.sale?.receiptNo ? ` · ${data.sale.receiptNo}` : ''}` })
      setAdjustOrder(null)
      fetchOrders()
      void refreshTableOccupancy()
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Could not adjust items' }) }
    finally { setAdjustSaving(false) }
  }
  const updateItemStatus = async (orderId: string, itemId: string, status: string) => {
    try {
      const res = await apiFetch(`/api/restaurant/orders/${orderId}/items/${itemId}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Could not mark item ${status}`)
      fetchKitchen()
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : `Could not mark item ${status}` }) }
  }

  const uploadMenuImage = async (productId: string, file?: File) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) { toast({ variant: 'destructive', title: 'Image must be 2 MB or smaller' }); return }
    const body = new FormData()
    body.append('image', file)
    try {
      const response = await apiFetch(`/api/restaurant/menu/${productId}/image`, { method: 'POST', body })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Image upload failed')
      setProducts(current => current.map(product => product.id === productId ? { ...product, image: data.image } : product))
      setMenuEntries(current => current.map(entry => entry.productId === productId ? { ...entry, product: { ...entry.product, image: data.image } } : entry))
      toast({ title: 'Menu image updated' })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Image upload failed' }) }
  }

  const removeMenuImage = async (productId: string) => {
    try {
      const response = await apiFetch(`/api/restaurant/menu/${productId}/image`, { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not remove menu image')
      setProducts(current => current.map(product => product.id === productId ? { ...product, image: null } : product))
      setMenuEntries(current => current.map(entry => entry.productId === productId ? { ...entry, product: { ...entry.product, image: null } } : entry))
      toast({ title: 'Menu image removed' })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not remove menu image' }) }
  }

  const discoverKitchenPrinters = async () => {
    setPrinterDiscoveryBusy(true)
    try {
      const [connection, nativePrinters] = await Promise.all([
        discoverPrintAgent().catch(() => null),
        hasNativePrinterBridge() ? listNativePrinters().catch(() => []) : Promise.resolve([]),
      ])
      const agentPrinters = connection ? await getPrintAgentPrinters(connection.baseUrl).catch(() => []) : []
      const printers: PrintAgentPrinter[] = [
        ...agentPrinters,
        ...nativePrinters.map(printer => ({
          id: `native:${printer.transport}:${printer.id}`,
          name: printer.name,
          connectionType: printer.details || printer.transport,
          isOnline: true,
        })),
      ]
      setPrintAgentUrl(connection?.baseUrl || '')
      setAvailablePrinters(printers)
      if (!printers.length) throw new Error('No printers found. Connect a supported printer or start the local print service.')
      setShowPrinterDialog(true)
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not find printers' }) }
    finally { setPrinterDiscoveryBusy(false) }
  }

  const printKitchenTicket = async (order: Order, station: 'kitchen' | 'bar') => {
    if (!kitchenPrinterId) { await discoverKitchenPrinters(); return }
    const items = order.items.filter(item => (item.station || 'kitchen') === station)
    if (!items.length) { toast({ variant: 'destructive', title: `No ${station} items on this order` }); return }
    setPrintingOrderId(`${order.id}:${station}`)
    const textHex = (value: string) => Array.from(new TextEncoder().encode(value)).map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
    const line = (value: string) => `${textHex(value)}0A`
    const commands = ['1B40', '1B6101', '1B4501', line(station === 'bar' ? 'BAR TICKET' : 'KITCHEN TICKET'), '1B4500', line(`Order ${order.orderNo}`)]
    if (order.table?.name) commands.push(line(`Table: ${order.table.name}`))
    const serverName = order.waiter?.name || [order.user?.fname, order.user?.lname].filter(Boolean).join(' ').trim() || 'Unassigned'
    commands.push(line(`Served by: ${serverName}`), line(new Date(order.createdAt).toLocaleString()), '1B6100', '1B4501')
    for (const item of items) {
      commands.push(line(`${item.quantity} x ${item.product.name}`))
      if (item.specialInstructions) commands.push(line(`  NOTE: ${item.specialInstructions}`))
    }
    commands.push('1B4500', line('--------------------------------'), line(order.specialInstructions ? `Order note: ${order.specialInstructions}` : ''), '1B6404', '1D5600')
    try {
      if (kitchenPrinterId.startsWith('native:')) {
        const [, transport, ...idParts] = kitchenPrinterId.split(':')
        await printWithNativePrinter({ id: idParts.join(':'), transport: transport as 'usb' | 'bluetooth', name: availablePrinters.find(printer => printer.id === kitchenPrinterId)?.name || 'Kitchen printer' }, commands)
      } else {
        await printReceiptViaAgent({ baseUrl: printAgentUrl || undefined, printerId: kitchenPrinterId, saleId: order.id, receiptNo: `${station.toUpperCase()}-${order.orderNo}`, commands, documentType: station === 'bar' ? 'BAR_TICKET' : 'KITCHEN_TICKET', rememberPrinter: false })
      }
      toast({ title: `${station === 'bar' ? 'Bar' : 'Kitchen'} ticket sent` })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Ticket printing failed' }) }
    finally { setPrintingOrderId('') }
  }

  const selectKitchenPrinter = (printerId: string) => {
    setKitchenPrinterId(printerId)
    try { localStorage.setItem('jibusales_kitchen_printer_id', printerId) } catch { /* device storage may be disabled */ }
    setShowPrinterDialog(false)
    toast({ title: 'Kitchen printer saved for this device' })
  }

  // === Reservation handlers ===
  const createReservation = async () => {
    if (!reservationForm.customerName.trim()) { toast({ variant: 'destructive', title: 'Customer name is required' }); return }
    if (!reservationForm.customerPhone.trim()) { toast({ variant: 'destructive', title: 'Customer phone is required' }); return }
    if (!reservationForm.date) { toast({ variant: 'destructive', title: 'Date is required' }); return }
    if (!reservationForm.time) { toast({ variant: 'destructive', title: 'Time is required' }); return }
    if (reservationForm.guests < 1) { toast({ variant: 'destructive', title: 'Guests must be at least 1' }); return }
    try { const res = await apiFetch('/api/restaurant/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reservationForm) }); if (res.ok) { toast({ title: 'Reservation created' }); setShowReservationModal(false); setReservationForm({ customerName: '', customerPhone: '', date: '', time: '', guests: 1, tableId: '', specialRequests: '' }); fetchReservations() } } catch (e) { console.error(e) }
  }
  const updateReservationStatus = async (id: string, status: string) => {
    try { const res = await apiFetch(`/api/restaurant/reservations/${id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); if (res.ok) { toast({ title: `Reservation ${status}` }); fetchReservations() } } catch (e) { console.error(e) }
  }
  const deleteReservation = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/reservations/${id}`, { method: 'DELETE' }); if (res.ok) { toast({ title: 'Reservation deleted' }); fetchReservations() } } catch (e) { console.error(e) }
  }

  // === Recipe handlers ===
  const createRecipe = async () => {
    if (!recipeForm.productId) { toast({ variant: 'destructive', title: 'Select a product for this recipe' }); return }
    if (!recipeForm.name.trim()) { toast({ variant: 'destructive', title: 'Recipe name is required' }); return }
    if (recipeForm.ingredients.length === 0 || recipeForm.ingredients.some(i => !i.productId || i.quantity < 1)) { toast({ variant: 'destructive', title: 'Add at least one valid ingredient' }); return }
    try { const res = await apiFetch('/api/restaurant/recipes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(recipeForm) }); if (res.ok) { toast({ title: 'Recipe created' }); setShowRecipeModal(false); setRecipeForm({ productId: '', name: '', yield: '', ingredients: [{ productId: '', quantity: 0, unit: 'Piece' }] }); fetchRecipes() } } catch (e) { console.error(e) }
  }
  const deleteRecipe = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/recipes/${id}`, { method: 'DELETE' }); if (res.ok) { toast({ title: 'Recipe deleted' }); fetchRecipes() } } catch (e) { console.error(e) }
  }
  const updateRecipe = async () => {
    if (!editingRecipe) return
    if (!recipeForm.productId) { toast({ variant: 'destructive', title: 'Select a product for this recipe' }); return }
    if (!recipeForm.name.trim()) { toast({ variant: 'destructive', title: 'Recipe name is required' }); return }
    if (recipeForm.ingredients.length === 0 || recipeForm.ingredients.some(i => !i.productId || i.quantity < 1)) { toast({ variant: 'destructive', title: 'Add at least one valid ingredient' }); return }
    try { const res = await apiFetch(`/api/restaurant/recipes/${editingRecipe.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(recipeForm) }); if (res.ok) { toast({ title: 'Recipe updated' }); setShowEditRecipeModal(false); setEditingRecipe(null); setRecipeForm({ productId: '', name: '', yield: '', ingredients: [{ productId: '', quantity: 0, unit: 'Piece' }] }); fetchRecipes() } } catch (e) { console.error(e) }
  }
  const openEditRecipe = (r: Recipe) => { setEditingRecipe(r); setRecipeForm({ productId: r.product.id, name: r.name, yield: r.yield || '', ingredients: r.ingredients.map(i => ({ productId: i.productId, quantity: i.quantity, unit: i.unit })) }); setShowEditRecipeModal(true) }

  // === Delivery handlers ===
  const createDelivery = async () => {
    if (!deliveryForm.customerName.trim()) { toast({ variant: 'destructive', title: 'Customer name is required' }); return }
    if (!deliveryForm.customerPhone.trim()) { toast({ variant: 'destructive', title: 'Customer phone is required' }); return }
    if (!deliveryForm.address.trim()) { toast({ variant: 'destructive', title: 'Delivery address is required' }); return }
    try { const res = await apiFetch('/api/restaurant/deliveries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(deliveryForm) }); if (res.ok) { toast({ title: 'Delivery created' }); setShowDeliveryModal(false); setDeliveryForm({ orderId: '', customerName: '', customerPhone: '', address: '', riderName: '', riderPhone: '', deliveryFee: 0, notes: '' }); fetchDeliveries() } } catch (e) { console.error(e) }
  }
  const updateDeliveryStatus = async (id: string, status: string) => {
    try { const res = await apiFetch(`/api/restaurant/deliveries/${id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); if (res.ok) { toast({ title: `Delivery ${status}` }); fetchDeliveries() } } catch (e) { console.error(e) }
  }

  // === Happy Hour handlers ===
  const createHappyHour = async () => {
    if (!happyHourForm.name.trim()) { toast({ variant: 'destructive', title: 'Rule name is required' }); return }
    if (!happyHourForm.startTime || !happyHourForm.endTime) { toast({ variant: 'destructive', title: 'Start and end times are required' }); return }
    const amountInvalid = happyHourForm.promoType === 'percent_off'
      ? !(Number(happyHourForm.discountPercent) > 0 && Number(happyHourForm.discountPercent) <= 100)
      : happyHourForm.promoType === 'price_override'
        ? !(Number(happyHourForm.promoPrice) >= 0)
        : happyHourForm.promoType === 'bulk_price'
          ? !(Number(happyHourForm.bundleSize) > 0 && Number(happyHourForm.bundlePrice) >= 0)
          : !(Number(happyHourForm.discountValue) > 0)
    if (amountInvalid) { toast({ variant: 'destructive', title: 'Enter valid promotion values' }); return }
    if (happyHourForm.promoType === 'bulk_price' && happyHourForm.eligibleProductIds.length > 1 && (!Number.isInteger(Number(happyHourForm.bundleSize)) || Number(happyHourForm.bundleSize) < 1)) { toast({ variant: 'destructive', title: 'Mixed-item bundles need a whole-item target' }); return }
    const scheduleSlots = happyHourForm.scheduleSlots
      .filter(slot => slot.mode !== 'date' || Boolean(slot.date))
      .map(({ mode, daysOfWeek, date, startTime, endTime, startDate, endDate }) => ({
        mode,
        startTime,
        endTime,
        ...(mode === 'weekly' ? { daysOfWeek } : {}),
        ...(mode === 'date' ? { date } : { startDate: startDate || null, endDate: endDate || null }),
      }))
    if (!scheduleSlots.length) { toast({ variant: 'destructive', title: 'Add at least one valid promotion schedule' }); return }
    try {
      if (happyHourForm.targetMode === 'selected' && !happyHourForm.eligibleProductIds.length) { toast({ variant: 'destructive', title: 'Select at least one Bar menu item' }); return }
      const firstSchedule = scheduleSlots[0]
      const payload = { ...happyHourForm, startTime: firstSchedule.startTime, endTime: firstSchedule.endTime, daysOfWeek: firstSchedule.mode === 'weekly' ? firstSchedule.daysOfWeek : '', startDate: firstSchedule.mode === 'date' ? firstSchedule.date : (firstSchedule.startDate || ''), endDate: firstSchedule.mode === 'date' ? firstSchedule.date : (firstSchedule.endDate || ''), scheduleSlots, discountPercent: happyHourForm.discountPercent === '' ? null : Number(happyHourForm.discountPercent), discountValue: Number(happyHourForm.discountValue || 0), promoPrice: happyHourForm.promoPrice === '' ? null : Number(happyHourForm.promoPrice), bundleSize: happyHourForm.bundleSize === '' ? null : Number(happyHourForm.bundleSize), bundlePrice: happyHourForm.bundlePrice === '' ? null : Number(happyHourForm.bundlePrice), minQuantity: Number(happyHourForm.minQuantity || 1), productId: happyHourForm.targetMode === 'all' ? null : (happyHourForm.productId || null), eligibleProductIds: happyHourForm.targetMode === 'all' ? [] : happyHourForm.eligibleProductIds, promoUnit: happyHourForm.promoUnit || null }
      const res = await apiFetch(editingHappyHourId ? `/api/restaurant/happy-hour/${editingHappyHourId}` : '/api/restaurant/happy-hour', { method: editingHappyHourId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || (editingHappyHourId ? 'Could not update promotion.' : 'Could not create promotion.'))
      editingHappyHourId ? toast({ title: 'Promotion updated' }) : toast({ title: 'Bar promotion created' }); setShowHappyHourModal(false); setEditingHappyHourId(null); setHappyHourForm(EMPTY_HAPPY_HOUR_FORM); void fetchHappyHours(); void refreshMenuOffers()
    } catch (e: any) { toast({ variant: 'destructive', title: editingHappyHourId ? 'Promotion could not be updated' : 'Promotion could not be saved', description: e?.message || 'Try again.' }) }
  }
  const startEditHappyHour = (h: HappyHourRule) => {
    const promoType = h.promoType || (h.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
    setHappyHourForm({
      name: h.name,
      targetMode: h.eligibleProductIds?.length || h.productId ? 'selected' : 'all',
      productId: h.productId || '',
      eligibleProductIds: h.eligibleProductIds?.length ? h.eligibleProductIds : (h.productId ? [h.productId] : []),
      promoUnit: h.promoUnit || '',
      startTime: h.startTime,
      endTime: h.endTime,
      daysOfWeek: h.daysOfWeek || '',
      scheduleSlots: h.scheduleSlots?.length ? h.scheduleSlots.map(slot => ({ mode: slot.mode === 'weekly' || slot.mode === 'date' ? slot.mode : 'daily', daysOfWeek: slot.daysOfWeek || '', date: slot.date ? String(slot.date).slice(0, 10) : '', startTime: slot.startTime || h.startTime, endTime: slot.endTime || h.endTime, startDate: slot.startDate ? String(slot.startDate).slice(0, 10) : '', endDate: slot.endDate ? String(slot.endDate).slice(0, 10) : '' })) : [legacyHappyHourSchedule(h)],
      promoType,
      discountPercent: h.discountPercent != null ? String(h.discountPercent) : (promoType === 'percent_off' ? String(h.discountValue ?? '') : ''),
      discountValue: String(h.discountValue ?? ''),
      promoPrice: h.promoPrice != null ? String(h.promoPrice) : '',
      bundleSize: h.bundleSize != null ? String(h.bundleSize) : '',
      bundlePrice: h.bundlePrice != null ? String(h.bundlePrice) : '',
      minQuantity: String(h.minQuantity ?? 1),
      startDate: h.startDate ? String(h.startDate).slice(0, 10) : '',
      endDate: h.endDate ? String(h.endDate).slice(0, 10) : '',
    })
    setEditingHappyHourId(h.id)
    setShowHappyHourModal(true)
  }
  const closeHappyHourModal = (open: boolean) => {
    setShowHappyHourModal(open)
    if (!open) { setEditingHappyHourId(null); setHappyHourForm(EMPTY_HAPPY_HOUR_FORM) }
  }
  const updateHappyHour = async (id: string, data: Partial<HappyHourRule>) => {
    try { const res = await apiFetch(`/api/restaurant/happy-hour/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); if (res.ok) { toast({ title: 'Happy hour rule updated' }); void fetchHappyHours(); void refreshMenuOffers() } } catch (e) { console.error(e) }
  }
  const deleteHappyHour = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/happy-hour/${id}`, { method: 'DELETE' }); if (res.ok) { toast({ title: 'Happy hour rule deleted' }); void fetchHappyHours(); void refreshMenuOffers() } } catch (e) { console.error(e) }
  }

  // === Combo handlers ===
  const createCombo = async () => {
    if (!comboForm.name.trim()) { toast({ variant: 'destructive', title: 'Combo name is required' }); return }
    if (comboForm.price <= 0) { toast({ variant: 'destructive', title: 'Price must be greater than 0' }); return }
    if (comboForm.items.length === 0 || comboForm.items.some(i => !i.productId || i.quantity < 1)) { toast({ variant: 'destructive', title: 'Add at least one valid item' }); return }
    try { const res = await apiFetch('/api/restaurant/combos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(comboForm) }); if (res.ok) { toast({ title: 'Combo meal created' }); setShowComboModal(false); setComboForm({ name: '', description: '', price: 0, items: [{ productId: '', quantity: 1 }] }); fetchCombos() } } catch (e) { console.error(e) }
  }
  const updateCombo = async (id: string, data: any) => {
    try { const res = await apiFetch(`/api/restaurant/combos/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); if (res.ok) { toast({ title: 'Combo meal updated' }); fetchCombos() } } catch (e) { console.error(e) }
  }
  const deleteCombo = async (id: string) => {
    try { const res = await apiFetch(`/api/restaurant/combos/${id}`, { method: 'DELETE' }); if (res.ok) { toast({ title: 'Combo meal deleted' }); fetchCombos() } } catch (e) { console.error(e) }
  }

  // === Filtered data ===
  const filteredOrders = useMemo(() => orders.filter(o => {
    if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false
    if (searchQuery && !o.orderNo.toLowerCase().includes(searchQuery.toLowerCase()) && !o.items.some(i => i.product.name.toLowerCase().includes(searchQuery.toLowerCase()))) return false
    return true
  }), [orders, orderStatusFilter, searchQuery])

  const { paginatedItems: paginatedOrders, currentPage: ordersPage, totalPages: ordersTotalPages, totalItems: ordersTotal, goToPage: ordersGoToPage } = usePagination(filteredOrders, 8)

  const filteredReservations = useMemo(() => reservations.filter(r => {
    if (reservationDateFilter && r.date !== reservationDateFilter) return false
    return true
  }), [reservations, reservationDateFilter])

  const totalTips = useMemo(() => tips.reduce((sum, t) => sum + t.amount, 0), [tips])

  const visibleMenuEntries = useMemo(() => menuEntries.filter(entry => {
    if (menuCategoryFilter !== 'all' && entry.category !== menuCategoryFilter) return false
    const query = menuSearchQuery.trim().toLowerCase()
    return !query || entry.product.name.toLowerCase().includes(query) || entry.category.toLowerCase().includes(query) || (entry.description || '').toLowerCase().includes(query)
  }), [menuEntries, menuCategoryFilter, menuSearchQuery])
  const menuCategories = useMemo(() => [...new Set(menuEntries.map(entry => entry.category).filter(Boolean))].sort(), [menuEntries])
  const menuItemSizeLabel = (entry: RestaurantMenuEntry) => {
    const quantity = Number(entry.product?.contentsPerBaseUnit || 0)
    const unit = String(entry.product?.contentsUnit || '').trim()
    return quantity > 0 && unit ? `${quantity.toLocaleString()} ${unit}` : ''
  }
  const cartBarPromotions = useMemo(() => {
    const seen = new Map<string, BarPromotion>()
    orderItems.forEach(item => {
      const entry = menuEntries.find(candidate => candidate.productId === item.productId)
      if (entry?.station !== 'bar') return
      ;(entry.activePromotions || (entry.activePromotion ? [entry.activePromotion] : [])).forEach(promotion => {
        const key = promotion.id || promotion.name
        if (!seen.has(key)) seen.set(key, promotion)
      })
    })
    return [...seen.values()]
  }, [orderItems, menuEntries])
  const applyPromotionToCart = (value: string) => {
    setBulkPromotionId(value)
    setOrderItems(orderItems.map(item => {
      const entry = menuEntries.find(candidate => candidate.productId === item.productId)
      if (entry?.station !== 'bar') return item
      if (value === 'auto' || value === 'none') return { ...item, promotionId: value === 'none' ? 'none' : null }
      const promos = entry.activePromotions || (entry.activePromotion ? [entry.activePromotion] : [])
      const eligible = promos.some(promotion => (promotion.id || promotion.name) === value)
      return eligible ? { ...item, promotionId: value } : item
    }))
  }
  const estimateOrderTotal = () => calculateBarOrderTotal(orderItems.map(item => {
    const entry = menuEntries.find(candidate => candidate.productId === item.productId)
    return {
      productId: item.productId,
      price: Number(entry?.price) || 0,
      quantity: item.quantity,
      product: entry?.product,
      promotions: entry?.station === 'bar' ? entry.activePromotions || (entry.activePromotion ? [entry.activePromotion] : []) : [],
      promotionId: item.promotionId ?? null,
    }
  }))
  const barMenuCategoryOptions = useMemo(() => [...new Set([
    ...BAR_STARTER_MENU_CATEGORIES,
    ...productCategories.map(category => category.name),
    ...menuEntries.filter(entry => entry.station === 'bar').map(entry => entry.category),
    menuForm.category,
  ].map(category => category.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [menuEntries, menuForm.category, productCategories])
  const barPromotionProducts = useMemo(() => products
    .filter(product => menuEntries.some(entry => entry.productId === product.id && entry.station === 'bar' && entry.isAvailable))
    .slice().sort((a, b) => a.name.localeCompare(b.name)), [products, menuEntries])
  const stockroomRows = useMemo(() => {
    const menuByProductId = new Map(menuEntries.map(entry => [entry.productId, entry]))
    const recipesByIngredientId = new Map<string, Recipe[]>()
    recipes.filter(recipe => recipe.isActive).forEach(recipe => recipe.ingredients.forEach(ingredient => {
      const linked = recipesByIngredientId.get(ingredient.productId) || []
      if (!linked.some(item => item.id === recipe.id)) linked.push(recipe)
      recipesByIngredientId.set(ingredient.productId, linked)
    }))
    const query = stockSearchQuery.trim().toLowerCase()
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    return products
      .filter(product => product.itemType !== 'service')
      .map(product => {
        const linkedRecipes = recipesByIngredientId.get(product.id) || []
        const menuEntry = menuByProductId.get(product.id)
        const expiryDays = product.expiryDate ? Math.ceil((new Date(product.expiryDate).getTime() - today.getTime()) / 86400000) : null
        const recipeCapacities = linkedRecipes.map(recipe => {
          const recipeLines = recipe.ingredients.filter(ingredient => ingredient.quantity > 0)
          const unitsMatch = recipeLines.every(ingredient => {
            const ingredientProduct = products.find(item => item.id === ingredient.productId)
            return ingredientProduct && (ingredient.unit || '').trim().toLowerCase() === (ingredientProduct.baseUnit || 'Piece').trim().toLowerCase()
          })
          const portions = unitsMatch && recipeLines.length > 0
            ? Math.min(...recipeLines.map(ingredient => {
              const ingredientProduct = products.find(item => item.id === ingredient.productId)
              return ingredientProduct ? Math.floor(ingredientProduct.quantity / ingredient.quantity) : 0
            }))
            : null
          return { name: recipe.name, portions }
        })
        return { product, linkedRecipes, menuEntry, expiryDays, recipeCapacities }
      })
      .filter(row => !query || row.product.name.toLowerCase().includes(query) || row.linkedRecipes.some(recipe => recipe.name.toLowerCase().includes(query)) || (row.menuEntry?.category || '').toLowerCase().includes(query))
      .sort((a, b) => Number(a.product.quantity > (a.product.minStock ?? 0)) - Number(b.product.quantity > (b.product.minStock ?? 0)) || (a.expiryDays ?? Number.MAX_SAFE_INTEGER) - (b.expiryDays ?? Number.MAX_SAFE_INTEGER) || a.product.name.localeCompare(b.product.name))
  }, [products, recipes, menuEntries, stockSearchQuery])
  const stockroomSummary = useMemo(() => {
    const tracked = products.filter(product => product.itemType !== 'service')
    const ingredientIds = new Set(recipes.filter(recipe => recipe.isActive).flatMap(recipe => recipe.ingredients.map(ingredient => ingredient.productId)))
    const now = Date.now()
    return {
      ingredients: tracked.filter(product => ingredientIds.has(product.id)).length,
      lowStock: tracked.filter(product => product.quantity > 0 && product.quantity <= (product.minStock ?? 0)).length,
      outOfStock: tracked.filter(product => product.quantity <= 0).length,
      expiring: tracked.filter(product => product.expiryDate && new Date(product.expiryDate).getTime() >= now && new Date(product.expiryDate).getTime() <= now + 30 * 86400000).length,
    }
  }, [products, recipes])

  const saveMenuEntry = async () => {
    const selectedProduct = products.find(product => product.id === menuForm.productId)
    if (!editingMenuEntry && !selectedProduct) { toast({ variant: 'destructive', title: 'Select an inventory item to link to the menu' }); return }
    const price = Number(menuForm.price)
    if (!Number.isFinite(price) || price < 0) { toast({ variant: 'destructive', title: 'Enter a valid menu price' }); return }
    try {
      const response = await apiFetch(editingMenuEntry ? `/api/restaurant/menu/${editingMenuEntry.id}` : '/api/restaurant/menu', { method: editingMenuEntry ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...menuForm, station: barOrderFlow ? 'bar' : menuForm.station, price }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not add menu item')
      setMenuEntries(current => editingMenuEntry ? current.map(entry => entry.id === editingMenuEntry.id ? data : entry) : [...current, data])
      setShowMenuEntryModal(false)
      setEditingMenuEntry(null)
      setMenuForm({ productId: '', category: 'General', description: '', station: barOrderFlow ? 'bar' : 'kitchen', price: '' })
      toast({ title: editingMenuEntry ? 'Menu item updated' : 'Menu item added' })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not add menu item' }) }
  }

  const createMenuCategory = async () => {
    const name = categorySearch.trim()
    if (!name) return
    if (barWorkspace) {
      setMenuForm(current => ({ ...current, category: name }))
      setCategorySearch('')
      toast({ title: 'Bar menu category selected', description: 'It will be available for other bar items after you save this menu item.' })
      return
    }
    try {
      const result = await categoriesApi.create({ name, categoryType: 'product' })
      const category = result.category
      setProductCategories(current => current.some(item => item.id === category.id) ? current : [...current, category].sort((a, b) => a.name.localeCompare(b.name)))
      setMenuForm(current => ({ ...current, category: category.name }))
      setCategorySearch('')
      toast({ title: 'Product category selected' })
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not create category' })
    }
  }

  useEffect(() => {
    if (!showMenuEntryModal) return
    let active = true
    categoriesApi.list('product').then(categories => {
      if (active) setProductCategories(categories)
    }).catch(() => {
      if (active) toast({ variant: 'destructive', title: 'Could not load product categories' })
    })
    return () => { active = false }
  }, [showMenuEntryModal])

  const updateMenuEntry = async (entry: RestaurantMenuEntry, patch: Partial<RestaurantMenuEntry>) => {
    try {
      const response = await apiFetch(`/api/restaurant/menu/${entry.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update menu item')
      setMenuEntries(current => current.map(item => item.id === entry.id ? data : item))
      toast({ title: 'Menu item updated' })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update menu item' }) }
  }

  const deleteMenuEntry = async (entry: RestaurantMenuEntry) => {
    try {
      const response = await apiFetch(`/api/restaurant/menu/${entry.id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not remove menu item')
      setMenuEntries(current => current.filter(item => item.id !== entry.id))
      setOrderItems(current => current.filter(item => item.productId !== entry.productId))
      toast({ title: 'Menu item removed' })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not remove menu item' }) }
  }

  const submitStockAdjustment = async () => {
    if (!stockAdjustProduct || (stockAdjustForm.adjustmentType === 'stock_in' ? !hasPermission('canRecordStockIn') && !canAdjustStockOut : !canAdjustStockOut)) return
    if (!Number.isInteger(stockAdjustForm.quantity) || stockAdjustForm.quantity <= 0) {
      toast({ variant: 'destructive', title: 'Enter a positive whole-unit quantity' })
      return
    }
    if (!stockAdjustForm.reason.trim()) {
      toast({ variant: 'destructive', title: 'A reason is required for the stock movement' })
      return
    }
    setSavingStockAdjustment(true)
    try {
      const response = await apiFetch(`/api/inventory/${stockAdjustProduct.id}/stock-adjust`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...stockAdjustForm, branchId: stockAdjustProduct.branchId || undefined }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Stock movement could not be recorded')
      setProducts(current => current.map(product => product.id === stockAdjustProduct.id ? { ...product, quantity: data.adjustment.newQuantity } : product))
      setShowStockAdjustModal(false)
      setStockAdjustProduct(null)
      setStockAdjustForm({ adjustmentType: 'stock_in', quantity: 1, reason: '' })
      toast({ title: stockAdjustForm.adjustmentType === 'stock_in' ? 'Stock received' : 'Stock-out recorded', description: `${stockAdjustProduct.name}: ${data.adjustment.previousQuantity} → ${data.adjustment.newQuantity}` })
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Stock movement could not be recorded' })
    } finally { setSavingStockAdjustment(false) }
  }

  const addMenuEntryToCart = (entry: RestaurantMenuEntry) => {
    if (!entry.isAvailable) return
    setOrderItems(current => {
      const existing = current.find(item => item.productId === entry.productId)
      return existing
        ? current.map(item => item.productId === entry.productId ? { ...item, quantity: item.quantity + 1 } : item)
        : [...current, { productId: entry.productId, quantity: 1, station: entry.station }]
    })
  }

  const addOrderItem = () => setOrderItems([...orderItems, { productId: '', quantity: 1, station: barOrderFlow ? 'bar' : 'kitchen' }])
  const updateOrderItem = (idx: number, field: string, value: string) => setOrderItems(orderItems.map((i, x) => x === idx ? { ...i, [field]: value, ...(field === 'productId' ? { promotionId: null } : {}) } : i))
  const removeOrderItem = (idx: number) => setOrderItems(orderItems.filter((_, x) => x !== idx))
  const addRecipeIngredient = () => setRecipeForm({ ...recipeForm, ingredients: [...recipeForm.ingredients, { productId: '', quantity: 0, unit: 'Piece' }] })
  const updateRecipeIngredient = (idx: number, field: string, value: string) => setRecipeForm({ ...recipeForm, ingredients: recipeForm.ingredients.map((i, x) => x === idx ? { ...i, [field]: field === 'quantity' ? Number(value) : value } : i) })
  const removeRecipeIngredient = (idx: number) => setRecipeForm({ ...recipeForm, ingredients: recipeForm.ingredients.filter((_, x) => x !== idx) })
  const addComboItem = () => setComboForm({ ...comboForm, items: [...comboForm.items, { productId: '', quantity: 1 }] })
  const updateComboItem = (idx: number, field: string, value: string) => setComboForm({ ...comboForm, items: comboForm.items.map((i, x) => x === idx ? { ...i, [field]: field === 'quantity' ? Number(value) : value } : i) })
  const removeComboItem = (idx: number) => setComboForm({ ...comboForm, items: comboForm.items.filter((_, x) => x !== idx) })
  const toggleSplitItem = (splitIdx: number, itemId: string) => setSplitForm(splitForm.map((s, i) => i === splitIdx ? { ...s, itemIds: s.itemIds.includes(itemId) ? s.itemIds.filter(id => id !== itemId) : [...s.itemIds, itemId] } : s))
  const addSplitGroup = () => setSplitForm([...splitForm, { itemIds: [], paymentMethod: 'cash', tipAmount: 0 }])
  const completeDiscount = canCollectBarPaymentsOnly ? 0 : Math.max(0, Number(completeForm.discount) || 0)
  const completeTip = canCollectBarPaymentsOnly ? 0 : Math.max(0, Number(completeForm.tipAmount) || 0)
  const completeAmount = Math.max(0, Number(completeOrderData?.total || 0) - completeDiscount + completeTip)
  const splitGroupItemsTotal = (split: { itemIds: string[] }) => {
    if (!splitOrder) return 0
    return splitOrder.items.filter(i => split.itemIds.includes(i.id)).reduce((sum, i) => sum + Number(i.total || 0), 0)
  }
  const splitGroupTotal = (split: { itemIds: string[]; tipAmount: number }) => splitGroupItemsTotal(split) + (Number(split.tipAmount) || 0)
  const splitItemsGrandTotal = splitForm.reduce((sum, split) => sum + splitGroupItemsTotal(split), 0)
  const splitTipsGrandTotal = splitForm.reduce((sum, split) => sum + (Number(split.tipAmount) || 0), 0)
  const splitGrandTotal = splitItemsGrandTotal + splitTipsGrandTotal
  const splitAssignedItemIds = new Set(splitForm.flatMap(split => split.itemIds))

  if (!canAccessTab(tab)) return <div className="mx-auto max-w-xl py-16 text-center"><h1 className="text-lg font-semibold">{barWorkspace ? 'Bar' : 'Restaurant'} access unavailable</h1><p className="mt-2 text-sm text-muted-foreground">Your role or this business plan does not include this area.</p></div>

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2">{barWorkspace ? <Wine className="h-6 w-6" /> : <UtensilsCrossed className="h-6 w-6" />} {barWorkspace ? 'Bar' : 'Restaurant'}</h1>
        {waiters.some(waiter => waiter.isActive) && <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Serving as</span>
          <Select value={activeWaiterId || 'unassigned'} onValueChange={requestWaiterIdentity}>
            <SelectTrigger className="w-[190px]" disabled={waiterIdentityConfirmed} aria-label={waiterIdentityConfirmed ? 'Serving waiter is locked until sign out' : 'Select serving waiter'}><SelectValue /></SelectTrigger>
            <SelectContent>
              {!waiterKioskMode && <SelectItem value="unassigned">No waiter selected</SelectItem>}
              {waiters.filter(waiter => waiter.isActive).map(waiter => <SelectItem key={waiter.id} value={waiter.id}>{waiter.name}{waiter.hasPin ? '' : ' · PIN not set'}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>}
      </div>

      <Tabs value={tab === 'bar' ? 'kitchen' : tab} onValueChange={setTab}>
        <TabsList className="hidden">
          <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger value="stockroom"><Package className="mr-1 h-3 w-3" /> Stockroom</TabsTrigger>
          <TabsTrigger value="tables">Tables</TabsTrigger>
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="kitchen">Kitchen</TabsTrigger>
          <TabsTrigger value="menu">Menu</TabsTrigger>
          <TabsTrigger value="reservations">Reservations</TabsTrigger>
          <TabsTrigger value="recipes">Recipes</TabsTrigger>
          <TabsTrigger value="delivery">Delivery</TabsTrigger>
          <TabsTrigger value="waiters">Waiters</TabsTrigger>
          <TabsTrigger value="happy-hour"><Timer className="h-3 w-3 mr-1" /> {barWorkspace ? 'Promotions & Happy Hour' : 'Happy Hour'}</TabsTrigger>
          <TabsTrigger value="combos"><Tag className="h-3 w-3 mr-1" /> Combos</TabsTrigger>
          <TabsTrigger value="tips"><DollarSign className="h-3 w-3 mr-1" /> Tips</TabsTrigger>
        </TabsList>

        {/* Dashboard */}
        <TabsContent value="dashboard" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Service overview</h2>
              <p className="text-sm text-muted-foreground">{barWorkspace ? 'Today’s bar sales, active orders, and service status.' : 'Today’s restaurant activity and live service status.'}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void fetchData()} disabled={loading} aria-label="Refresh service overview"><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh</Button>
              {canAccessTab('tables') && <Button variant="outline" onClick={() => setTab('tables')}><Table2 className="mr-2 h-4 w-4" /> Floor</Button>}
              {!barWorkspace && canAccessTab('kitchen') && <Button variant="outline" onClick={() => setTab('kitchen')}><ChefHat className="mr-2 h-4 w-4" /> Kitchen</Button>}
              {canCreateOrder && <Button disabled={!canStartOrder} title={!canStartOrder ? 'Confirm Serving as before starting an order' : undefined} onClick={() => { setOrderForm({ tableId: '', waiterId: activeWaiterId, orderType: barOrderFlow ? 'bar' : 'dine_in', guestCount: 1, specialInstructions: '' }); setOrderItems([]); setShowOrderModal(true) }}><Plus className="mr-2 h-4 w-4" /> Start order</Button>}
            </div>
          </div>
          <div className={`grid gap-3 sm:grid-cols-2 ${canAccessTab('tables') && canViewRestaurantSales ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
            {canViewRestaurantSales && <Card className="min-w-0">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Sales today</CardTitle><TrendingUp className="h-4 w-4 text-emerald-600" /></CardHeader>
              <CardContent><div className="break-words text-xl font-semibold tabular-nums sm:text-2xl">{stats?.todaySales == null ? '—' : Number(stats.todaySales).toLocaleString()}</div><p className="mt-1 text-xs text-muted-foreground">{stats?.completedCount == null ? 'Sales summary unavailable' : `${stats.completedCount} completed checks · Avg. ${stats.avgBill == null ? '—' : Number(stats.avgBill).toLocaleString()}`}</p></CardContent>
            </Card>}
            <Card className="min-w-0">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{barWorkspace ? 'Bar orders today' : 'Orders today'}</CardTitle><UtensilsCrossed className="h-4 w-4 text-primary" /></CardHeader>
              <CardContent><div className="text-2xl font-semibold tabular-nums">{stats?.ordersToday == null ? '—' : stats.ordersToday.toLocaleString()}</div><p className="mt-1 text-xs text-muted-foreground">{barWorkspace ? 'All bar service orders' : 'Dine-in, takeaway and delivery'}</p></CardContent>
            </Card>
            {canAccessTab(barWorkspace ? 'bar' : 'kitchen') && <Card className="min-w-0">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{barWorkspace ? 'Bar tickets in progress' : 'Kitchen in progress'}</CardTitle><Clock className="h-4 w-4 text-amber-600" /></CardHeader>
              <CardContent><div className="text-2xl font-semibold tabular-nums">{(barWorkspace ? stats?.barOrders : stats?.kitchenOrders) == null ? '—' : (barWorkspace ? stats!.barOrders : stats!.kitchenOrders).toLocaleString()}</div><p className="mt-1 text-xs text-muted-foreground">{barWorkspace ? 'Awaiting service completion' : 'Pending or being prepared'}</p></CardContent>
            </Card>}
            {canAccessTab('tables') && <Card className="min-w-0">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Table availability</CardTitle><Table2 className="h-4 w-4 text-sky-600" /></CardHeader>
              <CardContent><div className="text-2xl font-semibold tabular-nums">{stats?.openTables == null ? '—' : stats.openTables.toLocaleString()}<span className="ml-1 text-base font-normal text-muted-foreground">available</span></div><p className="mt-1 text-xs text-muted-foreground">{stats?.occupiedTables == null ? '—' : stats.occupiedTables.toLocaleString()} full · {tables.filter(table => table.status === 'reserved' && table.isActive).length} reserved</p></CardContent>
            </Card>}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {(canAccessTab('kitchen') || canAccessTab('bar')) && <Card>
              <CardHeader><CardTitle className="text-base">Service queues</CardTitle></CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {canAccessTab('kitchen') && <button className="flex min-h-20 items-center justify-between gap-3 rounded-md border p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setTab('kitchen')}><span className="flex items-center gap-3"><ChefHat className="h-5 w-5 shrink-0 text-orange-600" /><span><span className="block font-medium">Kitchen</span><span className="text-xs text-muted-foreground">Open kitchen tickets</span></span></span><Badge>{stats?.kitchenOrders ?? '—'}</Badge></button>}
                {canAccessTab('bar') && <button className="flex min-h-20 items-center justify-between gap-3 rounded-md border p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setTab('bar')}><span className="flex items-center gap-3"><Wine className="h-5 w-5 shrink-0 text-rose-600" /><span><span className="block font-medium">Bar</span><span className="text-xs text-muted-foreground">Open bar tickets</span></span></span><Badge>{stats?.barOrders ?? '—'}</Badge></button>}
              </CardContent>
            </Card>
            }
            {(canAccessTab('menu') || canAccessTab('reservations') || canAccessTab('delivery') || canAccessTab('tips')) && <Card>
              <CardHeader><CardTitle className="text-base">Quick access</CardTitle></CardHeader>
              <CardContent className="grid gap-2 sm:grid-cols-2">
                {canAccessTab('menu') && <Button variant="outline" className="justify-start" onClick={() => setTab('menu')}><UtensilsCrossed className="mr-2 h-4 w-4" /> Menu &amp; pricing</Button>}
                {canAccessTab('reservations') && <Button variant="outline" className="justify-start" onClick={() => setTab('reservations')}><CalendarClock className="mr-2 h-4 w-4" /> Reservations</Button>}
                {canAccessTab('delivery') && <Button variant="outline" className="justify-start" onClick={() => setTab('delivery')}><Bike className="mr-2 h-4 w-4" /> Deliveries</Button>}
                {canAccessTab('tips') && <Button variant="outline" className="justify-start" onClick={() => setTab('tips')}><DollarSign className="mr-2 h-4 w-4" /> Waiter tips</Button>}
              </CardContent>
            </Card>
            }
          </div>
          {!stats && !loading && <div className="text-sm text-muted-foreground">Restaurant summary is not available right now. Refresh to try again.</div>}
        </TabsContent>

        <TabsContent value="stockroom" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><h2 className="font-semibold">Restaurant stockroom</h2><p className="text-sm text-muted-foreground">Track recipe ingredients, ready-to-sell stock, replenishment levels and expiry risk in one service-focused view.</p></div>
            <Button variant="outline" onClick={() => { void fetchData(); void fetchRecipes() }} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh stock</Button>
          </div>
          <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Recipe ingredients</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">{stockroomSummary.ingredients}</div><p className="text-xs text-muted-foreground">Items used by active recipes</p></CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Below reorder level</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold text-amber-700">{stockroomSummary.lowStock}</div><p className="text-xs text-muted-foreground">On hand, at or below minimum</p></CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Out of stock</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold text-destructive">{stockroomSummary.outOfStock}</div><p className="text-xs text-muted-foreground">May block service or sales</p></CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Expiring in 30 days</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">{stockroomSummary.expiring}</div><p className="text-xs text-muted-foreground">Based on item expiry dates</p></CardContent></Card>
          </div>
          <Card>
            <CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="text-base">Stock by service use</CardTitle><div className="relative w-full sm:w-72"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={stockSearchQuery} onChange={event => setStockSearchQuery(event.target.value)} placeholder="Search item, recipe or menu category" /></div></div></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="pb-3 pr-4 font-medium">Stock item</th><th className="pb-3 pr-4 font-medium">Service use</th><th className="pb-3 pr-4 font-medium">On hand</th><th className="pb-3 pr-4 font-medium">Reorder at</th><th className="pb-3 pr-4 font-medium">Recipe capacity</th><th className="pb-3 pr-4 font-medium">Expiry</th><th className="pb-3 text-right font-medium">Action</th></tr></thead>
                  <tbody>
                    {stockroomRows.map(({ product, linkedRecipes, menuEntry, expiryDays, recipeCapacities }) => {
                      const low = product.quantity <= (product.minStock ?? 0)
                      const expired = expiryDays !== null && expiryDays < 0
                      const expirySoon = expiryDays !== null && expiryDays >= 0 && expiryDays <= 30
                      return <tr key={product.id} className="border-b last:border-0">
                        <td className="py-3 pr-4"><div className="font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.baseUnit || 'Piece'} · {product.branchId ? 'Branch stock' : 'Business stock'}</div></td>
                        <td className="py-3 pr-4"><div className="flex flex-wrap gap-1">{linkedRecipes.length > 0 && <Badge variant="secondary">Ingredient · {linkedRecipes.length} recipe{linkedRecipes.length === 1 ? '' : 's'}</Badge>}{menuEntry && <Badge variant="outline">{menuEntry.station === 'bar' ? 'Bar' : 'Ready item'} · {menuEntry.category}</Badge>}{linkedRecipes.length === 0 && !menuEntry && <span className="text-muted-foreground">Other stock</span>}</div></td>
                        <td className="py-3 pr-4"><span className={`font-semibold ${product.quantity <= 0 ? 'text-destructive' : low ? 'text-amber-700' : ''}`}>{product.quantity}</span> <span className="text-xs text-muted-foreground">{product.baseUnit || 'Piece'}</span></td>
                        <td className="py-3 pr-4">{product.minStock ?? 0} <span className="text-xs text-muted-foreground">{product.baseUnit || 'Piece'}</span>{low && <Badge variant="outline" className="ml-2 border-amber-500 text-amber-700">Reorder</Badge>}</td>
                        <td className="py-3 pr-4">{recipeCapacities.length === 0 ? <span className="text-muted-foreground">Not recipe-linked</span> : <div className="space-y-1">{recipeCapacities.map(capacity => <div key={capacity.name}><span className="text-muted-foreground">{capacity.name}: </span>{capacity.portions === null ? <span className="text-amber-700">check units</span> : <span>{capacity.portions.toLocaleString()} portions</span>}</div>)}</div>}</td>
                        <td className="py-3 pr-4">{expiryDays === null ? <span className="text-muted-foreground">Not set</span> : <span className={expired || expirySoon ? 'font-medium text-amber-700' : ''}>{expired ? `Expired ${Math.abs(expiryDays)}d ago` : expiryDays === 0 ? 'Expires today' : `${expiryDays}d`}</span>}</td>
                        <td className="py-3 text-right">{canAdjustStock ? <div className="flex justify-end gap-1"><Button size="sm" variant="outline" onClick={() => { setStockAdjustProduct(product); setStockAdjustForm({ adjustmentType: 'stock_in', quantity: 1, reason: '' }); setShowStockAdjustModal(true) }}>Receive</Button><Button size="sm" variant="ghost" disabled={product.quantity <= 0} onClick={() => { setStockAdjustProduct(product); setStockAdjustForm({ adjustmentType: 'stock_out', quantity: 1, reason: 'Waste / spoilage' }); setShowStockAdjustModal(true) }}>Waste / out</Button></div> : <span className="text-xs text-muted-foreground">View only</span>}</td>
                      </tr>
                    })}
                    {stockroomRows.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">{products.length ? 'No stock items match this search.' : 'No tracked stock items found.'}</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Recipe capacity is estimated only when ingredient units exactly match the stock item&apos;s base unit. Stock movements are logged; use purchasing to record supplier invoices and financial cost.</p>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tables */}
        <TabsContent value="tables">
          <div className="flex justify-between mb-4">
            {canManageTableMerges && <Button variant="outline" onClick={() => setShowMergeModal(true)} disabled={tables.filter(t => t.isActive && !t.mergedWith && t.status === 'available' && (t.seatedCount || 0) === 0).length < 2}><Merge className="h-4 w-4 mr-1" /> Merge Tables</Button>}
            {canCreateTables && <Button onClick={() => setShowTableModal(true)}><Plus className="h-4 w-4 mr-1" /> Add Table</Button>}
          </div>
          <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-4">
            {tables.map(t => {
              const capacity = t.combinedCapacity ?? t.capacity
              const mergedParent = t.mergedWith ? tables.find(parent => parent.id === t.mergedWith) : null
              const groupHasActiveOrders = Boolean(mergedParent?.seatedParties?.length)
              const isFull = (t.seatedCount ?? 0) >= capacity
              const displayStatus = t.mergedWith ? 'merged' : t.status === 'reserved' || t.status === 'cleaning' ? t.status : isFull ? 'occupied' : (t.seatedCount ?? 0) > 0 ? 'partly seated' : 'available'
              return <Card key={t.id} className={t.isActive ? '' : 'opacity-50'}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between"><span className="flex items-center gap-2"><Table2 className="h-4 w-4" /> {t.name}</span><Badge className={statusColors[displayStatus] || (displayStatus === 'partly seated' ? 'bg-amber-100 text-amber-800' : '')}>{displayStatus}</Badge></CardTitle></CardHeader>
                <CardContent>
                  <div className="text-sm text-muted-foreground">Seats: {t.seatedCount ?? 0}/{capacity} · {t.remainingSeats ?? t.capacity} remaining {t.area && `· ${t.area}`}</div>
                  {t.mergedWith && <p className="mt-1 text-xs text-muted-foreground">Joined to {tables.find(parent => parent.id === t.mergedWith)?.name || 'another table'}</p>}
                  {!!t.mergedTables?.length && <p className="mt-1 text-xs text-muted-foreground">Joined tables: {t.mergedTables.map(table => table.name).join(', ')}</p>}
                  <div className="mt-2 space-y-1">{(t.seatedParties || []).map(party => <div key={party.id} className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground"><span>{party.customer?.name || 'Walk-in'} · {party.orderNo}{party.waiter?.name ? ` · ${party.waiter.name}` : ''}</span><span>{party.guestCount} guest{party.guestCount === 1 ? '' : 's'} · {party.status}</span></div>)}{!t.seatedParties?.length && <div className="text-xs text-muted-foreground">No active seated orders</div>}</div>
                  {(canEditTables || canDeleteTables || canManageTableMerges) && <div className="mt-3 flex justify-end"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${t.name}`} title="Table actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditTables && t.status === 'cleaning' && !t.mergedWith && <DropdownMenuItem onClick={() => void markTableCleaned(t)}>Mark cleaned and available</DropdownMenuItem>}{canManageTableMerges && t.mergedWith && <DropdownMenuItem disabled={groupHasActiveOrders} title={groupHasActiveOrders ? 'Complete or move the group’s active orders before separating tables.' : undefined} onClick={() => void unmergeTable(t.id)}>Unmerge from {mergedParent?.name || 'table'}</DropdownMenuItem>}{canEditTables && !t.mergedWith && <DropdownMenuItem onClick={() => openEditTable(t)}>Edit table</DropdownMenuItem>}{canDeleteTables && <DropdownMenuItem onClick={() => deleteTable(t.id)}>Delete table</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
                </CardContent>
              </Card>
            })}
          </div>
          {tables.length === 0 && <div className="text-center text-muted-foreground py-8">No tables yet. Add your first table.</div>}
        </TabsContent>

        <TabsContent value="menu">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div><h2 className="font-semibold">{barWorkspace ? 'Bar menu' : 'Restaurant menu'}</h2><p className="text-sm text-muted-foreground">Curate available items; menu entries stay linked to inventory and sales.</p></div>
            {canAddMenuEntry && !waiterMode && <Button onClick={() => { setEditingMenuEntry(null); setMenuForm({ productId: '', category: 'General', description: '', station: barOrderFlow ? 'bar' : 'kitchen', price: '' }); setShowMenuEntryModal(true) }}><Plus className="mr-2 h-4 w-4" /> Add menu item</Button>}
          </div>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={menuSearchQuery} onChange={event => setMenuSearchQuery(event.target.value)} placeholder="Search menu items" className="pl-9" /></div>
            <Select value={menuCategoryFilter} onValueChange={setMenuCategoryFilter}><SelectTrigger className="sm:w-52"><SelectValue placeholder="All categories" /></SelectTrigger><SelectContent><SelectItem value="all">All categories</SelectItem>{menuCategories.map(category => <SelectItem key={category} value={category}>{category}</SelectItem>)}</SelectContent></Select>
          </div>
          <div className={barWorkspace && canCreateOrder && orderItems.length > 0 ? 'grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start' : ''}>
            {barWorkspace && canCreateOrder && orderItems.length > 0 && <aside className="sticky top-16 z-20 order-first mb-4 min-w-0 rounded-md border bg-background/95 p-3 shadow-md backdrop-blur xl:order-none xl:col-start-2 xl:row-start-1 xl:mb-0">
              <div className="min-w-0"><p className="font-medium">Current order · {orderItems.reduce((count, item) => count + item.quantity, 0)} items</p><p className="text-sm text-muted-foreground">Estimated total: {estimateOrderTotal().toLocaleString()}</p></div>
              <div className="mt-3 flex gap-2 xl:flex-col"><Button className="flex-1" variant="outline" onClick={() => setOrderItems([])}>Clear</Button><Button className="flex-1" disabled={!canStartOrder} title={!canStartOrder ? 'Confirm Serving as before continuing' : undefined} onClick={() => { setOrderForm({ tableId: '', waiterId: activeWaiterId, orderType: 'bar', guestCount: 1, specialInstructions: '' }); setShowOrderModal(true) }}>Send order</Button></div>
            </aside>}
            <div className={barWorkspace && canCreateOrder && orderItems.length > 0 ? 'min-w-0 xl:col-start-1 xl:row-start-1' : ''}>
              {visibleMenuEntries.length === 0 ? <div className="rounded-md border border-dashed py-10 text-center text-sm text-muted-foreground">{menuEntries.length ? 'No available menu items match this search.' : 'Your restaurant menu is empty. Add items from tracked inventory to start taking orders.'}</div> :
                <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${barWorkspace ? 'xl:grid-cols-2 2xl:grid-cols-3' : 'lg:grid-cols-3 xl:grid-cols-4'}`}>
              {visibleMenuEntries.map(entry => <Card key={entry.id} className={`overflow-visible ${entry.isAvailable ? '' : 'opacity-60'}`}>
                <div className={`${barWorkspace ? 'h-32' : 'aspect-[4/3]'} overflow-hidden rounded-t-md bg-muted`}>
                  {entry.product.image ? <img src={entry.product.image} alt={entry.product.name} className="h-full w-full object-contain p-2" loading="lazy" /> : <div className="flex h-full items-center justify-center text-muted-foreground"><ImagePlus className="h-8 w-8" /></div>}
                </div>
                <CardContent className="space-y-3 p-3">
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className={`${barWorkspace ? 'min-w-0 break-words whitespace-normal text-lg font-semibold' : 'min-w-0 truncate font-medium'} leading-snug`} title={entry.product.name}>{entry.product.name}</p>
                      {menuItemSizeLabel(entry) && <span className="shrink-0 text-sm font-normal text-muted-foreground">{menuItemSizeLabel(entry)}</span>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{entry.category} · {entry.station === 'bar' ? 'Bar' : 'Kitchen'}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{Number(entry.product.quantity).toLocaleString(undefined, { maximumFractionDigits: 6 })} {entry.product.baseUnit || 'Piece'} in stock</Badge>
                      {!entry.isAvailable && <Badge variant="secondary">Paused</Badge>}
                    </div>
                    {(entry.activePromotions || (entry.activePromotion ? [entry.activePromotion] : [])).map((promotion, index) => <div key={`${promotion.name}-${index}`} className="mt-2 min-w-0"><Badge className="max-w-full whitespace-normal break-words bg-emerald-700 text-white">{promotion.name} · {barPromotionLabel(promotion)}</Badge>{barPromotionThresholdNote(promotion) && <p className="mt-1 break-words text-xs text-muted-foreground">{barPromotionThresholdNote(promotion)}</p>}</div>)}
                    {entry.description && <p className="mt-2 line-clamp-2 break-words text-xs text-muted-foreground">{entry.description}</p>}
                  </div>
                    <div className="flex items-center justify-between gap-2"><span className="font-semibold">{Number(entry.effectivePrice) < Number(entry.price) ? <><span className="mr-2 text-sm font-normal text-muted-foreground line-through">{entry.price.toLocaleString()}</span>{Number(entry.effectivePrice).toLocaleString()}</> : entry.price.toLocaleString()}</span>{canCreateOrder && <Button size="sm" disabled={!entry.isAvailable || !canStartOrder} title={!canStartOrder ? 'Confirm Serving as before adding items to an order' : undefined} onClick={() => addMenuEntryToCart(entry)}><Plus className="mr-1 h-4 w-4" /> Add</Button>}</div>
                  <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                    {canEditMenuItem && !waiterMode && <label className="inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-md border px-2 text-xs font-medium hover:bg-accent">
                      <ImagePlus className="h-3.5 w-3.5" /> {entry.product.image ? 'Change photo' : 'Add photo'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => { void uploadMenuImage(entry.productId, event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
                    </label>}
                    {(canEditMenuEntry(entry) || canDeleteMenuEntry(entry)) && !waiterMode && <div className="ml-auto"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${entry.product.name}`} title="Menu item actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditMenuEntry(entry) && <DropdownMenuItem onClick={() => { setEditingMenuEntry(entry); setMenuForm({ productId: entry.productId, category: entry.category, description: entry.description || '', station: entry.station, price: String(entry.price) }); setShowMenuEntryModal(true) }}>Edit menu item</DropdownMenuItem>}{canEditMenuEntry(entry) && <DropdownMenuItem onClick={() => void updateMenuEntry(entry, { isAvailable: !entry.isAvailable })}>{entry.isAvailable ? 'Pause item' : 'Resume item'}</DropdownMenuItem>}{canDeleteMenuEntry(entry) && <DropdownMenuItem onClick={() => void deleteMenuEntry(entry)}>Remove from menu</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
                  </div>
                </CardContent>
              </Card>)}
                </div>}
            </div>
          </div>
          {!barWorkspace && canCreateRestaurant && orderItems.length > 0 && <div className="sticky bottom-3 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-background p-3 shadow-lg">
            <div><p className="font-medium">Order cart · {orderItems.reduce((count, item) => count + item.quantity, 0)} items</p><p className="text-sm text-muted-foreground">Estimated total: {estimateOrderTotal().toLocaleString()}</p></div>
            <div className="flex gap-2"><Button variant="outline" onClick={() => setOrderItems([])}>Clear cart</Button><Button disabled={!canStartOrder} title={!canStartOrder ? 'Confirm Serving as before continuing' : undefined} onClick={() => { setOrderForm({ tableId: '', waiterId: activeWaiterId, orderType: barOrderFlow ? 'bar' : 'takeaway', guestCount: 1, specialInstructions: '' }); setShowOrderModal(true) }}>Continue to order</Button></div>
          </div>}
        </TabsContent>

        {/* Orders */}
        <TabsContent value="orders">
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search by order no or item..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <Select value={orderStatusFilter} onValueChange={setOrderStatusFilter}>
              <SelectTrigger className="w-[160px]"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="preparing">Preparing</SelectItem>
                <SelectItem value="ready">Ready</SelectItem>
                <SelectItem value="served">Served</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            {canCreateOrder && <Button disabled={!canStartOrder} title={!canStartOrder ? 'Confirm Serving as before starting an order' : undefined} onClick={() => { setOrderForm({ ...orderForm, waiterId: activeWaiterId, orderType: barOrderFlow ? 'bar' : orderForm.orderType }); setShowOrderModal(true) }}><Plus className="h-4 w-4 mr-1" /> New Order</Button>}
          </div>
          <div className="space-y-3">
            {paginatedOrders.map(o => (
              <Card key={o.id}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between"><span className="flex items-center gap-2">{o.orderNo} {o.table && <Badge variant="outline">{o.table.name}</Badge>} {o.table && <Badge variant="secondary">{o.guestCount || 1} guests</Badge>} {o.waiter && <Badge variant="secondary">{o.waiter.name}</Badge>}<span className="text-xs font-normal text-muted-foreground" title={new Date(o.createdAt).toLocaleString()}>{new Date(o.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span><div className="flex items-center gap-2"><Badge className={statusColors[o.status]}>{o.status}</Badge>{o.status === 'served' && o.paymentStatus === 'unpaid' && o.saleId && <Badge variant="outline">Waiter balance due</Badge>}<Badge variant="outline">{o.orderType}</Badge></div></CardTitle></CardHeader>
                <CardContent>
                  <div className="space-y-1 mb-3">{o.items.map(i => <div key={i.id} className="flex justify-between gap-3 text-sm"><span>{i.quantity}× {i.product.name} {i.station && <Badge variant="outline" className="text-xs ml-1">{i.station}</Badge>}{i.promotionName && <Badge className="ml-1 bg-emerald-700 text-white">{i.promotionName}</Badge>}</span><span className="shrink-0">{i.total.toLocaleString()}</span></div>)}</div>
                  <div className="flex justify-between font-medium border-t pt-2"><span>Subtotal</span><span>{o.subtotal.toLocaleString()}</span></div>
                  {o.discount > 0 && <div className="flex justify-between text-sm text-red-600"><span>Discount</span><span>-{o.discount.toLocaleString()}</span></div>}
                  {o.tipAmount > 0 && <div className="flex justify-between text-sm"><span>Tip</span><span>{o.tipAmount.toLocaleString()}</span></div>}
                  <div className="flex justify-between font-medium border-t pt-2 mt-1"><span>Total</span><span>{o.total.toLocaleString()}</span></div>
                  {canCollectBarPaymentsOnly && o.status !== 'served' && <p className="mt-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">Waiting for the server to mark this order served before payment can be collected.</p>}
                  {orderInvoices[o.id] && <div className="mt-2 rounded-md bg-muted px-3 py-2 text-sm"><div className="flex justify-between gap-3"><span>Receivable · {orderInvoices[o.id].receiptNo}</span><span className="font-medium">Balance {Number(orderInvoices[o.id].balance || 0).toLocaleString()}</span></div></div>}
                  {o.status !== 'completed' && o.status !== 'cancelled' && (canUpdateOrder(o) || canEditRestaurant || canCancelOrder || canSplitBills || (canAdjustOrderItems && o.status === 'served' && o.paymentStatus !== 'paid') || canCollectOrderPayment(o) || (canInvoiceOrder(o) && o.status === 'served' && !o.saleId && !orderInvoices[o.id])) && <div className="mt-3 flex justify-end"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for order ${o.orderNo}`} title="Order actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canUpdateOrder(o) && o.items.every(item => item.station === 'bar') && ['pending', 'preparing', 'ready'].includes(o.status) && <DropdownMenuItem onClick={() => updateOrderStatus(o.id, 'served')}>Mark served</DropdownMenuItem>}{canUpdateOrder(o) && !o.items.every(item => item.station === 'bar') && o.status === 'pending' && <DropdownMenuItem onClick={() => updateOrderStatus(o.id, 'preparing')}>Start preparing</DropdownMenuItem>}{canUpdateOrder(o) && !o.items.every(item => item.station === 'bar') && o.status === 'preparing' && <DropdownMenuItem onClick={() => updateOrderStatus(o.id, 'ready')}>Mark ready</DropdownMenuItem>}{canUpdateOrder(o) && !o.items.every(item => item.station === 'bar') && o.status === 'ready' && <DropdownMenuItem onClick={() => updateOrderStatus(o.id, 'served')}>Mark served</DropdownMenuItem>}{canInvoiceOrder(o) && o.status === 'served' && !o.saleId && !orderInvoices[o.id] && <DropdownMenuItem onClick={() => { setInvoiceOrder(o); setInvoiceOrderCustomerId(o.customerId || o.customer?.id || '') }}>Invoice to customer</DropdownMenuItem>}{canEditRestaurant && o.status === 'served' && <DropdownMenuItem onClick={() => openCompleteModal(o)}>Complete and pay</DropdownMenuItem>}{canCollectOrderPayment(o) && <DropdownMenuItem onClick={() => openCompleteModal(o)}>Collect payment</DropdownMenuItem>}{canAdjustOrderItems && o.status === 'served' && o.paymentStatus !== 'paid' && <DropdownMenuItem onClick={() => openAdjustModal(o)}>Adjust items</DropdownMenuItem>}{canSplitBills && (barWorkspace ? hasFeature('bar.split_bills') : hasFeature('restaurant.split_bills')) && o.status === 'served' && !o.saleId && <DropdownMenuItem onClick={() => openSplitModal(o)}>Split bill</DropdownMenuItem>}{canEditRestaurant && o.table && <DropdownMenuItem onClick={() => openMoveModal(o)}>Move table</DropdownMenuItem>}{canCancelOrder && <DropdownMenuItem onClick={() => o.saleId ? navigate(`/tenant/returns?saleId=${encodeURIComponent(o.saleId)}`) : updateOrderStatus(o.id, 'cancelled')}>{o.saleId ? 'Return / correct served order' : 'Cancel order'}</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
                  {o.status === 'completed' && o.saleId && canPrintReceipts && <div className="mt-3 flex justify-end"><Button variant="outline" size="sm" onClick={() => void printPaidReceipt(o.saleId!, o.items.some(item => item.station === 'bar') ? o.createdAt : undefined)}><Printer className="mr-1 h-4 w-4" />Receipt</Button></div>}
                </CardContent>
              </Card>
            ))}
          </div>
          {filteredOrders.length === 0 && <div className="text-center text-muted-foreground py-8">No orders found.</div>}
          {ordersTotal > 8 && <Pagination currentPage={ordersPage} totalPages={ordersTotalPages} pageSize={8} onPageChange={ordersGoToPage} totalItems={ordersTotal} />}
        </TabsContent>

        {/* Kitchen / Bar Display */}
        <TabsContent value="kitchen">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
            <div><p className="font-medium">{tab === 'bar' ? 'Bar printer' : 'Kitchen printer'}</p><p className="text-sm text-muted-foreground">{kitchenPrinterId ? `Configured on this device: ${availablePrinters.find(printer => printer.id === kitchenPrinterId)?.name || 'saved printer'}` : `Choose a local printer to send ${tab === 'bar' ? 'bar' : 'kitchen'} tickets directly.`}</p></div>
            <Button variant="outline" onClick={discoverKitchenPrinters} disabled={printerDiscoveryBusy}><Printer className="mr-2 h-4 w-4" />{printerDiscoveryBusy ? 'Searching…' : kitchenPrinterId ? 'Change printer' : 'Set printer'}</Button>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            {tab !== 'bar' && <div>
              <h3 className="font-semibold flex items-center gap-2 mb-3"><ChefHat className="h-5 w-5" /> Kitchen Orders</h3>
              <div className="space-y-3">
                {kitchenOrders.map(o => (
                  <Card key={o.id} className="border-l-4 border-l-orange-400">
                    <CardHeader className="pb-2"><CardTitle className="text-sm flex justify-between">{o.orderNo} <span className="flex gap-2">{o.table && <Badge variant="outline">{o.table.name}</Badge>}<Badge variant="secondary">{o.waiter?.name || [o.user?.fname, o.user?.lname].filter(Boolean).join(' ') || 'Unassigned'}</Badge><span className="self-center text-xs font-normal text-muted-foreground" title={new Date(o.createdAt).toLocaleString()}>{new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></span></CardTitle></CardHeader>
                    <CardContent><div className="space-y-2">{o.items.map(i => (
                      <div key={i.id} className="flex items-center justify-between text-sm">
                        <span>{i.quantity}× {i.product.name} {i.specialInstructions && <span className="text-orange-600">⚠ {i.specialInstructions}</span>}</span>
                        <div className="flex items-center gap-2"><Badge className={statusColors[i.status]}>{i.status}</Badge>{canEditRestaurant && ['pending', 'preparing', 'ready'].includes(i.status) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${i.quantity} ${i.product.name}`} title="Kitchen item actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{i.status === 'pending' && <DropdownMenuItem onClick={() => updateItemStatus(o.id, i.id, 'preparing')}>Start preparing</DropdownMenuItem>}{i.status === 'preparing' && <DropdownMenuItem onClick={() => updateItemStatus(o.id, i.id, 'ready')}>Mark ready</DropdownMenuItem>}{i.status === 'ready' && <DropdownMenuItem onClick={() => updateItemStatus(o.id, i.id, 'served')}>Mark served</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</div>
                      </div>
                    ))}</div><div className="mt-3 flex justify-end border-t pt-3"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for kitchen ticket ${o.orderNo}`} title="Kitchen ticket actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem disabled={printingOrderId === `${o.id}:kitchen`} onClick={() => void printKitchenTicket(o, 'kitchen')}>{printingOrderId === `${o.id}:kitchen` ? 'Sending ticket…' : 'Print kitchen ticket'}</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></CardContent>
                  </Card>
                ))}
                {kitchenOrders.length === 0 && <div className="text-center text-muted-foreground py-4">No kitchen orders.</div>}
              </div>
            </div>}
            {tab === 'bar' && <div className="md:col-span-2">
              <h3 className="font-semibold flex items-center gap-2 mb-3"><Beaker className="h-5 w-5" /> Bar Orders</h3>
              <div className="space-y-3">
                {barOrders.map(o => (
                  <Card key={o.id} className="border-l-4 border-l-purple-400">
                    <CardHeader className="pb-2"><CardTitle className="text-sm flex justify-between">{o.orderNo} <span className="flex gap-2">{o.table && <Badge variant="outline">{o.table.name}</Badge>}<Badge variant="secondary">{o.waiter?.name || [o.user?.fname, o.user?.lname].filter(Boolean).join(' ') || 'Unassigned'}</Badge><span className="self-center text-xs font-normal text-muted-foreground" title={new Date(o.createdAt).toLocaleString()}>{new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></span></CardTitle></CardHeader>
                    <CardContent><div className="space-y-2">{o.items.map(i => (
                      <div key={i.id} className="flex items-center justify-between text-sm">
                        <span>{i.quantity}× {i.product.name}</span>
                        <div className="flex items-center gap-2"><Badge className={statusColors[i.status]}>{i.status}</Badge>{canUpdateBarQueue && ['pending', 'preparing', 'ready'].includes(i.status) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${i.quantity} ${i.product.name}`} title="Bar item actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onClick={() => updateItemStatus(o.id, i.id, 'served')}>Mark served</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</div>
                      </div>
                    ))}</div><div className="mt-3 flex justify-end border-t pt-3"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for bar ticket ${o.orderNo}`} title="Bar ticket actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canUpdateBarQueue && ['pending', 'preparing', 'ready'].includes(o.status) && <DropdownMenuItem onClick={() => updateOrderStatus(o.id, 'served')}>Mark order served</DropdownMenuItem>}<DropdownMenuItem disabled={printingOrderId === `${o.id}:bar`} onClick={() => void printKitchenTicket(o, 'bar')}>{printingOrderId === `${o.id}:bar` ? 'Sending ticket…' : 'Print bar ticket'}</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></CardContent>
                  </Card>
                ))}
                {barOrders.length === 0 && <div className="text-center text-muted-foreground py-4">No bar orders.</div>}
              </div>
            </div>}
          </div>
        </TabsContent>

        {/* Reservations */}
        <TabsContent value="reservations">
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <Input type="date" value={reservationDateFilter} onChange={e => setReservationDateFilter(e.target.value)} className="sm:w-[180px]" />
            <div className="flex-1" />
            {canCreateReservations && <Button onClick={() => setShowReservationModal(true)}><Plus className="h-4 w-4 mr-1" /> New Reservation</Button>}
          </div>
          <div className="space-y-3">
            {filteredReservations.map(r => (
              <Card key={r.id}>
                <CardContent className="pt-4">
                  <div className="flex items-center justify-between">
                    <div><div className="font-medium">{r.customerName} {r.customerPhone && <span className="text-muted-foreground">· {r.customerPhone}</span>}</div><div className="text-sm text-muted-foreground">{new Date(r.date).toLocaleDateString()} at {r.time} · {r.guests} guests {r.table && `· ${r.table.name}`}</div>{r.specialRequests && <div className="text-sm text-orange-600 mt-1">⚠ {r.specialRequests}</div>}</div>
                    <div className="flex items-center gap-2"><Badge className={statusColors[r.status]}>{r.status}</Badge>{((canEditReservations && r.status !== 'cancelled' && r.status !== 'completed') || (canCancelReservations && r.status !== 'completed') || (canDeleteReservations && r.status !== 'completed')) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for reservation for ${r.customerName}`} title="Reservation actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditReservations && r.status === 'reserved' && <DropdownMenuItem onClick={() => updateReservationStatus(r.id, 'checked_in')}>Check in</DropdownMenuItem>}{canEditReservations && r.status === 'checked_in' && <DropdownMenuItem onClick={() => updateReservationStatus(r.id, 'completed')}>Complete reservation</DropdownMenuItem>}{canCancelReservations && r.status !== 'cancelled' && r.status !== 'completed' && <DropdownMenuItem onClick={() => updateReservationStatus(r.id, 'cancelled')}>Cancel reservation</DropdownMenuItem>}{canDeleteReservations && r.status !== 'completed' && <DropdownMenuItem onClick={() => deleteReservation(r.id)}>Delete reservation</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {filteredReservations.length === 0 && <div className="text-center text-muted-foreground py-8">No reservations found.</div>}
        </TabsContent>

        {/* Recipes */}
        <TabsContent value="recipes">
          <div className="flex justify-end mb-4">{canCreateRecipes && <Button onClick={() => setShowRecipeModal(true)}><Plus className="h-4 w-4 mr-1" /> New Recipe</Button>}</div>
          <div className="space-y-3">
            {recipes.map(r => (
              <Card key={r.id}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between text-sm"><span className="flex items-center gap-2">{r.name} <Badge variant="outline">{r.product.name}</Badge>{!r.isActive && <Badge variant="secondary">Inactive</Badge>}</span>{(canEditRecipes || canDeleteRecipes) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for recipe ${r.name}`} title="Recipe actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditRecipes && <DropdownMenuItem onClick={() => openEditRecipe(r)}>Edit recipe</DropdownMenuItem>}{canDeleteRecipes && <DropdownMenuItem onClick={() => deleteRecipe(r.id)}>Delete recipe</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</CardTitle></CardHeader>
                <CardContent><div className="text-sm space-y-1">{r.ingredients.map(i => <div key={i.id} className="flex justify-between"><span>{i.product.name}</span><span className="text-muted-foreground">{i.quantity} {i.unit}</span></div>)}</div>{r.yield && <div className="text-xs text-muted-foreground mt-2">Yield: {r.yield}</div>}</CardContent>
              </Card>
            ))}
          </div>
          {recipes.length === 0 && <div className="text-center text-muted-foreground py-8">No recipes yet. Recipes auto-deduct ingredients from inventory on sale.</div>}
        </TabsContent>

        {/* Delivery */}
        <TabsContent value="delivery">
          <div className="flex justify-end mb-4">{canCreateDeliveries && <Button onClick={() => setShowDeliveryModal(true)}><Plus className="h-4 w-4 mr-1" /> New Delivery</Button>}</div>
          <div className="space-y-3">
            {deliveries.map(d => (
              <Card key={d.id}>
                <CardContent className="pt-4">
                  <div className="flex items-center justify-between">
                    <div><div className="font-medium">{d.customerName} · {d.customerPhone}</div><div className="text-sm text-muted-foreground">{d.address}</div><div className="text-sm mt-1">Rider: {d.riderName || 'Unassigned'} {d.riderPhone && `· ${d.riderPhone}`} · Fee: {d.deliveryFee.toLocaleString()}</div>{d.order && <Badge variant="outline" className="mt-1">{d.order.orderNo}</Badge>}</div>
                    <div className="flex items-center gap-2">
                      <Badge className={statusColors[d.status]}>{d.status}</Badge>
                      {canEditDeliveries && ['pending', 'on_delivery'].includes(d.status) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for delivery to ${d.customerName}`} title="Delivery actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{d.status === 'pending' && <DropdownMenuItem onClick={() => updateDeliveryStatus(d.id, 'on_delivery')}>Dispatch</DropdownMenuItem>}{d.status === 'on_delivery' && <DropdownMenuItem onClick={() => updateDeliveryStatus(d.id, 'delivered')}>Mark delivered</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {deliveries.length === 0 && <div className="text-center text-muted-foreground py-8">No deliveries yet.</div>}
        </TabsContent>

        {/* Waiters */}
        <TabsContent value="waiters">
          <div className="flex justify-end mb-4">{canCreateServers && <Button onClick={() => { setWaiterForm({ name: '', phone: '', pin: '', employeeId: '', cashAccountId: '', userId: 'auto', canManageTables: false }); setShowWaiterModal(true) }}><Plus className="h-4 w-4 mr-1" /> Add Waiter</Button>}</div>
          <div className="grid gap-4 md:grid-cols-3">
            {waiters.map(w => (
              <Card key={w.id} className={w.isActive ? '' : 'opacity-50'}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between text-sm"><span className="flex items-center gap-2"><Users className="h-4 w-4" /> {w.name}<Badge variant={w.hasPin ? 'secondary' : 'outline'}>{w.hasPin ? 'PIN set' : 'PIN needed'}</Badge>{w.canManageTables && <Badge variant="outline">Table lead</Badge>}</span>{(canEditServers || canDeactivateBarServers || canReactivateBarServers) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for waiter ${w.name}`} title="Waiter actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditServers && <DropdownMenuItem onClick={() => openEditWaiter(w)}>Edit waiter</DropdownMenuItem>}{w.isActive ? (canDeactivateBarServers && <DropdownMenuItem onClick={() => deleteWaiter(w.id)}>Deactivate waiter</DropdownMenuItem>) : (canReactivateBarServers && <DropdownMenuItem onClick={() => reactivateWaiter(w.id)}>Reactivate waiter</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>}</CardTitle></CardHeader>
                <CardContent><div className="text-sm text-muted-foreground">{w.phone || 'No phone'} {w.code && `· Code: ${w.code}`}</div><div className="text-sm mt-1">Collection account: {w.cashAccount?.name || 'Not assigned'}</div>{w.linkedUser && <div className="text-sm mt-1">Account: {w.linkedUser.name}{w.linkedUser.isSystemUser ? ' · auto' : ''}</div>}<div className="text-sm mt-1">Orders: {w._count?.orders ?? 0} · Tips: {w._count?.tips ?? 0}</div><a className="mt-2 inline-block text-sm font-medium text-primary underline underline-offset-4" href="/waiter/login">Open waiter sign-in</a></CardContent>
              </Card>
            ))}
          </div>
          {waiters.length === 0 && <div className="text-center text-muted-foreground py-8">No waiters yet.</div>}
        </TabsContent>

        {/* Happy Hour */}
        <TabsContent value="happy-hour">
          <div className="flex justify-end mb-4">{canCreatePromotions && <Button onClick={() => setShowHappyHourModal(true)}><Plus className="h-4 w-4 mr-1" /> {barWorkspace ? 'Create promotion' : 'Add Rule'}</Button>}</div>
          <div className="space-y-3">
            {happyHours.map(h => (
              <Card key={h.id} className={h.isActive ? '' : 'opacity-50'}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between text-sm"><span className="flex items-center gap-2"><Timer className="h-4 w-4" /> {h.name} <Badge variant="outline">{h.product?.name || (h.productId ? 'Unavailable item' : 'All bar products')}</Badge></span><Badge className={h.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100'}>{h.isActive ? 'Active' : 'Inactive'}</Badge></CardTitle></CardHeader>
                <CardContent>
                  <div className="text-sm text-muted-foreground">{happyHourScheduleLabel(h.scheduleSlots, h)} · {happyHourOfferLabel(h)}</div>
                  {barWorkspace && !h.productId && h.promoType === 'bulk_price' && <p className="mt-2 text-xs text-muted-foreground">{(h.eligibleProducts?.length || 0) > 1 ? `Customers can mix the selected items (${h.eligibleProducts?.map(product => product.name).join(', ')}) to complete each bundle; other items are excluded.` : 'Customers can mix eligible Bar items to complete each bundle; extra items are regular price.'}</p>}
                  {(canEditPromotions || canDeletePromotions) && <div className="mt-3 flex justify-end"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for happy hour ${h.name}`} title="Promotion actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditPromotions && <DropdownMenuItem onClick={() => startEditHappyHour(h)}>Edit promotion</DropdownMenuItem>}{canEditPromotions && <DropdownMenuItem onClick={() => updateHappyHour(h.id, { isActive: !h.isActive })}>{h.isActive ? 'Disable rule' : 'Enable rule'}</DropdownMenuItem>}{canDeletePromotions && <DropdownMenuItem onClick={() => deleteHappyHour(h.id)}>Delete rule</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
                </CardContent>
              </Card>
            ))}
          </div>
          {happyHours.length === 0 && <div className="text-center text-muted-foreground py-8">{barWorkspace ? 'No bar promotions yet. Create an offer with a schedule and discount; it will apply automatically to eligible bar orders.' : 'No happy hour rules yet. Create time-based discounts for products.'}</div>}
        </TabsContent>

        {/* Combos */}
        <TabsContent value="combos">
          <div className="flex justify-end mb-4">{canCreateCombos && <Button onClick={() => setShowComboModal(true)}><Plus className="h-4 w-4 mr-1" /> Add Combo</Button>}</div>
          <div className="grid gap-4 md:grid-cols-2">
            {combos.map(c => (
              <Card key={c.id} className={c.isActive ? '' : 'opacity-50'}>
                <CardHeader className="pb-2"><CardTitle className="flex items-center justify-between text-sm"><span className="flex items-center gap-2"><Tag className="h-4 w-4" /> {c.name}</span><Badge className={c.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100'}>{c.isActive ? 'Active' : 'Inactive'}</Badge></CardTitle></CardHeader>
                <CardContent>
                  {c.description && <p className="text-sm text-muted-foreground mb-2">{c.description}</p>}
                  <div className="text-sm space-y-1 mb-2">{c.items.map(i => <div key={i.id} className="flex justify-between"><span>{i.quantity}× {i.product.name}</span></div>)}</div>
                  <div className="flex justify-between font-medium border-t pt-2"><span>Combo Price</span><span>{c.price.toLocaleString()}</span></div>
                  {(canEditCombos || canDeleteCombos) && <div className="mt-3 flex justify-end"><DropdownMenu><DropdownMenuTrigger aria-label={`Actions for combo ${c.name}`} title="Combo actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canEditCombos && <DropdownMenuItem onClick={() => updateCombo(c.id, { isActive: !c.isActive, name: c.name, description: c.description, price: c.price, items: c.items.map(i => ({ productId: i.productId, quantity: i.quantity })) })}>{c.isActive ? 'Disable combo' : 'Enable combo'}</DropdownMenuItem>}{canDeleteCombos && <DropdownMenuItem onClick={() => deleteCombo(c.id)}>Delete combo</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
                </CardContent>
              </Card>
            ))}
          </div>
          {combos.length === 0 && <div className="text-center text-muted-foreground py-8">No combo meals yet. Create bundled meal deals.</div>}
        </TabsContent>

        {/* Tips */}
        <TabsContent value="tips">
          <div className="space-y-3">
            {tips.map(t => (
              <Card key={t.id}>
                <CardContent className="pt-4 flex items-center justify-between">
                  <div><div className="font-medium flex items-center gap-2"><DollarSign className="h-4 w-4 text-green-600" /> {t.amount.toLocaleString()}</div><div className="text-sm text-muted-foreground">{t.waiter.name} {t.order && `· ${t.order.orderNo}`} · {new Date(t.createdAt).toLocaleString()}</div></div>
                  <Badge variant="secondary">Tip</Badge>
                </CardContent>
              </Card>
            ))}
          </div>
          {tips.length === 0 && <div className="text-center text-muted-foreground py-8">No tips recorded yet. Tips are added when completing orders.</div>}
        </TabsContent>
      </Tabs>

      <Dialog open={showStockAdjustModal} onOpenChange={open => { setShowStockAdjustModal(open); if (!open) setStockAdjustProduct(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{stockAdjustForm.adjustmentType === 'stock_in' ? 'Receive stock' : 'Record stock-out'}{stockAdjustProduct ? ` · ${stockAdjustProduct.name}` : ''}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div><Label>Movement</Label><Select value={stockAdjustForm.adjustmentType} onValueChange={adjustmentType => setStockAdjustForm(current => ({ ...current, adjustmentType, reason: adjustmentType === 'stock_in' ? '' : 'Waste / spoilage' }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(hasPermission('canRecordStockIn') || canAdjustStockOut) && <SelectItem value="stock_in">Receive / add stock</SelectItem>}{canAdjustStockOut && <SelectItem value="stock_out">Waste / remove stock</SelectItem>}</SelectContent></Select></div>
            <div><Label>Quantity ({stockAdjustProduct?.baseUnit || 'Piece'})</Label><Input type="number" min="1" step="1" value={stockAdjustForm.quantity} onChange={event => setStockAdjustForm(current => ({ ...current, quantity: Number(event.target.value) }))} /></div>
            <div><Label>Reason</Label><Input required value={stockAdjustForm.reason} onChange={event => setStockAdjustForm(current => ({ ...current, reason: event.target.value }))} placeholder={stockAdjustForm.adjustmentType === 'stock_in' ? 'e.g. Opening count correction' : 'e.g. Spoilage, breakage, staff meal'} /></div>
            {stockAdjustForm.adjustmentType === 'stock_out' && stockAdjustProduct && <p className="text-xs text-muted-foreground">Available: {stockAdjustProduct.quantity} {stockAdjustProduct.baseUnit || 'Piece'}. The recorded quantity cannot exceed stock on hand.</p>}
            <p className="text-xs text-muted-foreground">This records an audited quantity movement. Supplier purchases and their costs should still be entered through purchasing.</p>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowStockAdjustModal(false)} disabled={savingStockAdjustment}>Cancel</Button><Button onClick={() => void submitStockAdjustment()} disabled={savingStockAdjustment || !canAdjustStock}>{savingStockAdjustment ? 'Saving…' : 'Record movement'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Table Modal */}
      <Dialog open={showTableModal} onOpenChange={setShowTableModal}>
        <DialogContent><DialogHeader><DialogTitle>Add Table</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Name</Label><Input value={tableForm.name} onChange={e => setTableForm({ ...tableForm, name: e.target.value })} placeholder="Table 1" /></div>
            <div><Label>Capacity</Label><Input type="number" value={tableForm.capacity} onChange={e => setTableForm({ ...tableForm, capacity: Number(e.target.value) })} /></div>
            <div><Label>Area</Label><Input value={tableForm.area} onChange={e => setTableForm({ ...tableForm, area: e.target.value })} placeholder="Main Hall, Terrace, Garden" /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowTableModal(false)}>Cancel</Button><Button onClick={createTable}>Add Table</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Waiter Modal */}
      <Dialog open={showWaiterModal} onOpenChange={setShowWaiterModal}>
        <DialogContent><DialogHeader><DialogTitle>Add Waiter</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {canLinkWaiterToHr && <div><Label>HR employee (optional)</Label><Select value={waiterForm.employeeId || 'manual'} onValueChange={value => applyHrEmployeeToWaiterForm(value)}><SelectTrigger><SelectValue placeholder="Create standalone waiter" /></SelectTrigger><SelectContent><SelectItem value="manual">Standalone waiter</SelectItem>{hrWaiterEmployees.map(employee => <SelectItem key={employee.id} value={employee.id}>{[employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ')}{employee.employeeNumber ? ` · ${employee.employeeNumber}` : ''}</SelectItem>)}</SelectContent></Select></div>}
            <div><Label>Name</Label><Input value={waiterForm.name} disabled={Boolean(waiterForm.employeeId)} onChange={e => setWaiterForm({ ...waiterForm, name: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={waiterForm.phone} disabled={Boolean(waiterForm.employeeId)} onChange={e => setWaiterForm({ ...waiterForm, phone: e.target.value })} /></div>
            <p className="text-sm text-muted-foreground">A four-character sign-in code based on your business and the server role is generated when this account is created. They sign in at /waiter/login with that code and their PIN.</p>
            <div><Label>Waiter PIN</Label><Input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={waiterForm.pin} onChange={e => setWaiterForm({ ...waiterForm, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })} placeholder="4 to 8 digits" /></div>
            <div><Label>Collection account</Label><Select value={waiterForm.cashAccountId || 'unassigned'} onValueChange={value => setWaiterForm({ ...waiterForm, cashAccountId: value === 'unassigned' ? '' : value })}><SelectTrigger><SelectValue placeholder="Assign an account" /></SelectTrigger><SelectContent><SelectItem value="unassigned">Not assigned yet</SelectItem>{waiterPaymentAccounts.map(account => <SelectItem key={account.id} value={account.id}>{account.name} · {account.type.replaceAll('_', ' ')}</SelectItem>)}</SelectContent></Select><p className="mt-1 text-xs text-muted-foreground">Waiters may take orders without an account, but cannot collect or close bills until one is assigned.</p></div>
            <div><Label>Staff account</Label><Select value={waiterForm.userId} onValueChange={value => setWaiterForm({ ...waiterForm, userId: value })}><SelectTrigger><SelectValue placeholder="Choose an account" /></SelectTrigger><SelectContent><SelectItem value="auto">Server's own account (auto)</SelectItem><SelectItem value="none">No staff account</SelectItem>{waiterLinkableUsers.map(user => <SelectItem key={user.id} value={user.id}>{user.name}{user.email ? ` · ${user.email}` : ''}</SelectItem>)}</SelectContent></Select><p className="mt-1 text-xs text-muted-foreground">Auto creates a hidden account in the server's name — orders they mark served from the waiter app are recorded as sales straight away. Pick a staff account to record sales under that person instead.</p></div>
            <div className="flex items-center justify-between gap-3 rounded-md border p-3"><div><Label>Manage floor tables</Label><p className="text-xs text-muted-foreground">Allow this server to merge and separate tables from the waiter portal.</p></div><Switch checked={waiterForm.canManageTables} onCheckedChange={value => setWaiterForm({ ...waiterForm, canManageTables: value })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowWaiterModal(false)}>Cancel</Button><Button onClick={createWaiter}>Add Waiter</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showWaiterPinDialog} onOpenChange={open => { setShowWaiterPinDialog(open); if (!open) { setWaiterPin(''); setPinWaiter(null) } }}>
        <DialogContent className="sm:max-w-sm">
          <form className="space-y-3" onSubmit={event => { event.preventDefault(); void confirmWaiterIdentity() }}>
          <DialogHeader><DialogTitle>Confirm server identity</DialogTitle><DialogDescription>Confirm the assigned server before taking orders.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Enter {pinWaiter?.name}’s waiter PIN to assign this shift’s orders to them.</p>
            <div><Label htmlFor="restaurant-waiter-pin">Waiter PIN</Label><Input id="restaurant-waiter-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={waiterPin} onChange={event => setWaiterPin(event.target.value.replace(/\D/g, '').slice(0, 8))} /></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setShowWaiterPinDialog(false)}>Cancel</Button><Button type="submit" disabled={verifyingWaiterPin || waiterPin.length < 4}>{verifyingWaiterPin ? 'Checking…' : 'Confirm'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={showMenuEntryModal} onOpenChange={open => { setShowMenuEntryModal(open); if (!open) setEditingMenuEntry(null) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{editingMenuEntry ? `Edit ${barWorkspace ? 'bar' : 'restaurant'} menu item` : `Add ${barWorkspace ? 'bar' : 'restaurant'} menu item`}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Tracked inventory item</Label>
              <FormSelectSearch value={menuForm.productId} disabled={Boolean(editingMenuEntry)} onChange={value => {
                const product = products.find(item => item.id === value)
                const productCategory = String(product?.category?.name || product?.categoryName || '').trim()
                setMenuForm(current => ({ ...current, productId: String(value ?? ''), price: String(product?.price ?? ''), ...(barWorkspace && productCategory ? { category: productCategory } : {}) }))
              }} placeholder="Choose item linked to stock and cost" searchPlaceholder="Search inventory items..." options={products.filter(product => editingMenuEntry?.productId === product.id || !menuEntries.some(entry => entry.productId === product.id)).map(product => ({ value: product.id, label: `${product.name} · stock ${product.quantity}` }))} />
              <p className="mt-1 text-xs text-muted-foreground">Menu pricing and availability are managed here. Stock and recipe ingredients remain linked to inventory.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label>Menu price</Label><Input type="number" min="0" step="0.01" value={menuForm.price} disabled={editingMenuEntry ? !canEditMenuEntry(editingMenuEntry) : !canAddMenuEntry} onChange={event => setMenuForm(current => ({ ...current, price: event.target.value }))} /><p className="mt-1 text-xs text-muted-foreground">Only staff with menu edit access can change saved menu prices. Order takers use this price.</p></div>
              <div><Label>Menu category</Label><FormSelectSearch value={menuForm.category} onChange={value => setMenuForm(current => ({ ...current, category: String(value ?? '') }))} searchValue={categorySearch} onSearchChange={setCategorySearch} placeholder={barWorkspace ? 'Choose a bar menu category' : 'Select a product category'} searchPlaceholder="Search categories..." options={(barWorkspace ? barMenuCategoryOptions : [...new Set([...productCategories.map(category => category.name), menuForm.category].filter(Boolean))]).map(name => ({ value: name, label: name }))} listFooter={categorySearch.trim() && !(barWorkspace ? barMenuCategoryOptions : productCategories.map(category => category.name)).some(name => name.toLowerCase() === categorySearch.trim().toLowerCase()) && canAddMenuEntry ? <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => void createMenuCategory()}><Plus className="mr-2 h-4 w-4" />{barWorkspace ? `Use “${categorySearch.trim()}”` : `Create “${categorySearch.trim()}”`}</Button> : undefined} /></div>
              {!barOrderFlow && <div><Label>Preparation station</Label><Select value={menuForm.station} onValueChange={station => setMenuForm(current => ({ ...current, station }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kitchen">Kitchen</SelectItem></SelectContent></Select></div>}
            </div>
            <div><Label>Description</Label><Input value={menuForm.description} onChange={event => setMenuForm(current => ({ ...current, description: event.target.value }))} placeholder="Menu description or serving notes" /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowMenuEntryModal(false)}>Cancel</Button><Button onClick={saveMenuEntry} disabled={editingMenuEntry ? !canEditMenuEntry(editingMenuEntry) : !canAddMenuEntry}>{editingMenuEntry ? 'Save changes' : 'Add to menu'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Order Modal */}
      <Dialog open={showOrderModal} onOpenChange={setShowOrderModal}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>New Order</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(!barOrderFlow || hasFeature('bar.tables')) && <div><Label>{barOrderFlow ? 'Bar table (optional)' : 'Table'}</Label><Select value={orderForm.tableId || 'none'} onValueChange={v => setOrderForm({ ...orderForm, tableId: v === 'none' ? '' : v })}><SelectTrigger><SelectValue placeholder={barOrderFlow ? 'No table / takeaway' : 'Select table'} /></SelectTrigger><SelectContent>{barOrderFlow && <SelectItem value="none">No table / takeaway</SelectItem>}{tables.filter(t => t.isActive && !t.mergedWith && t.status === 'available' && (t.remainingSeats ?? t.capacity) > 0).map(t => <SelectItem key={t.id} value={t.id}>{t.name} · {t.seatedCount ?? 0}/{t.combinedCapacity ?? t.capacity} seated, {t.remainingSeats ?? t.capacity} left</SelectItem>)}</SelectContent></Select></div>}
              {!barWorkspace && <div><Label>Serving as</Label>{waiters.some(waiter => waiter.isActive) ? <Select value={activeWaiterId || 'unassigned'} onValueChange={requestWaiterIdentity}><SelectTrigger disabled={waiterIdentityConfirmed} aria-label={waiterIdentityConfirmed ? 'Serving waiter is locked until sign out' : 'Select serving waiter'}><SelectValue placeholder="Select waiter" /></SelectTrigger><SelectContent>{!waiterKioskMode && <SelectItem value="unassigned">Select waiter</SelectItem>}{waiters.filter(waiter => waiter.isActive).map(waiter => <SelectItem key={waiter.id} value={waiter.id}>{waiter.name}{waiter.hasPin ? '' : ' · PIN not set'}</SelectItem>)}</SelectContent></Select> : <div className="flex h-10 items-center rounded-md border bg-muted px-3 text-sm">Signed-in cashier</div>}</div>}
              {barOrderFlow ? <div><Label>Order Type</Label><div className="flex h-10 items-center rounded-md border bg-muted px-3 text-sm">Bar service</div></div> : <div><Label>Order Type</Label><Select value={orderForm.orderType} onValueChange={v => setOrderForm({ ...orderForm, orderType: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="dine_in">Dine In</SelectItem><SelectItem value="takeaway">Takeaway</SelectItem><SelectItem value="delivery">Delivery</SelectItem></SelectContent></Select></div>}
            </div>
            {orderForm.tableId && <div><Label htmlFor="restaurant-party-size">Guests at this table</Label><Input id="restaurant-party-size" type="number" min={1} max={100} step={1} value={orderForm.guestCount} onChange={event => setOrderForm({ ...orderForm, guestCount: Math.max(1, Number(event.target.value) || 1) })} /><p className="mt-1 text-xs text-muted-foreground">Seats available now: {tables.find(table => table.id === orderForm.tableId)?.remainingSeats ?? '—'}. The server verifies capacity when you save.</p></div>}
            <div><Label>Items</Label>
              <Input value={menuSearchQuery} onChange={event => setMenuSearchQuery(event.target.value)} placeholder="Search food and drinks" className="mb-2" />
              {barOrderFlow && orderItems.some(item => menuEntries.find(entry => entry.productId === item.productId)?.station === 'bar') && <div className="mb-2 flex items-center gap-2"><Label className="shrink-0 text-xs text-muted-foreground">Apply offer to all eligible items</Label><Select value={bulkPromotionId} onValueChange={applyPromotionToCart}><SelectTrigger className="h-8 flex-1 text-xs"><SelectValue placeholder="Choose an offer…" /></SelectTrigger><SelectContent><SelectItem value="auto">Auto — best offer on every item</SelectItem><SelectItem value="none">No promotion on any item</SelectItem>{cartBarPromotions.map(promotion => <SelectItem key={promotion.id || promotion.name} value={promotion.id || promotion.name}>{promotion.name} · {barPromotionLabel(promotion)}</SelectItem>)}</SelectContent></Select></div>}
              <div className="space-y-2">{orderItems.map((item, idx) => {
                const itemEntry = menuEntries.find(entry => entry.productId === item.productId)
                const itemPromotions = itemEntry?.station === 'bar' ? (itemEntry.activePromotions || (itemEntry.activePromotion ? [itemEntry.activePromotion] : [])) : []
                return (
                <div key={idx} className="space-y-1">
                <div className="grid grid-cols-12 gap-2 items-center">
                  <div className={barOrderFlow ? 'col-span-9' : 'col-span-6'}><Select value={item.productId} onValueChange={v => updateOrderItem(idx, 'productId', v)}><SelectTrigger><SelectValue placeholder="Select menu item" /></SelectTrigger><SelectContent>{menuEntries.filter(entry => entry.isAvailable && entry.product.name.toLowerCase().includes(menuSearchQuery.toLowerCase()) && (!barOrderFlow || entry.station === 'bar')).map(entry => <SelectItem key={entry.productId} value={entry.productId}>{entry.product.name} · {entry.price.toLocaleString()}{entry.activePromotion ? ` · ${entry.activePromotion.name} (${barPromotionLabel(entry.activePromotion)})` : ''}</SelectItem>)}</SelectContent></Select></div>
                  <div className="col-span-2"><Input type="number" min={1} value={item.quantity} onChange={e => updateOrderItem(idx, 'quantity', e.target.value)} /></div>
                  {!barOrderFlow && <div className="col-span-3"><Select value={item.station} onValueChange={v => updateOrderItem(idx, 'station', v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kitchen">Kitchen</SelectItem><SelectItem value="bar">Bar</SelectItem></SelectContent></Select></div>}
                  <div className="col-span-1"><Button size="sm" variant="ghost" onClick={() => removeOrderItem(idx)}>✕</Button></div>
                </div>
                {barOrderFlow && itemPromotions.length > 0 && <div className="pl-1"><Select value={item.promotionId || 'auto'} onValueChange={v => updateOrderItem(idx, 'promotionId', v === 'auto' ? '' : v)}><SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Promotion: auto (best offer)</SelectItem><SelectItem value="none">Promotion: none</SelectItem>{itemPromotions.map(promotion => <SelectItem key={promotion.id || promotion.name} value={promotion.id || promotion.name}>{promotion.name} · {barPromotionLabel(promotion)}</SelectItem>)}</SelectContent></Select></div>}
                </div>
                )
              })}</div>
              <Button size="sm" variant="outline" onClick={addOrderItem} className="mt-2"><Plus className="h-3 w-3 mr-1" /> Add Item</Button>
            </div>
            {barWorkspace && hasFeature('bar.happy_hour') && <div className="space-y-2 rounded-md border border-emerald-700/25 bg-emerald-700/5 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-100"><p>Eligible offers apply automatically. For an all-products bundle, mix eligible Bar items to reach the bundle size; any leftover items stay at regular price.</p>{orderItems.length > 0 && <p className="flex justify-between border-t border-emerald-700/20 pt-2"><span>Estimated total</span><strong>{estimateOrderTotal().toLocaleString()}</strong></p>}</div>}
            <div><Label>Special Instructions</Label><Input value={orderForm.specialInstructions} onChange={e => setOrderForm({ ...orderForm, specialInstructions: e.target.value })} placeholder="No onions, extra spicy..." /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowOrderModal(false)}>Cancel</Button><Button onClick={createOrder} disabled={!canStartOrder || orderItems.length === 0}>Create Order</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Adjust served order items */}
      <Dialog open={Boolean(adjustOrder)} onOpenChange={open => { if (!open) setAdjustOrder(null) }}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Adjust items — {adjustOrder?.orderNo}</DialogTitle><DialogDescription>Correct the items on this unpaid served order (e.g. swap a drink). Removed items return to stock, added items are deducted, and the tab is re-totalled automatically. Active promotions are re-applied to the new items.</DialogDescription></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            <div><Label>Items</Label>
              <Input value={adjustSearchQuery} onChange={event => setAdjustSearchQuery(event.target.value)} placeholder="Search menu items" className="mb-2" />
              <div className="space-y-2">{adjustItems.map((item, idx) => {
                return (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-5"><Select value={item.productId} onValueChange={v => updateAdjustItem(idx, 'productId', v)}><SelectTrigger><SelectValue placeholder="Select menu item" /></SelectTrigger><SelectContent>{menuEntries.filter(entry => entry.isAvailable && entry.product.name.toLowerCase().includes(adjustSearchQuery.toLowerCase()) && (!adjustBarOnly || entry.station === 'bar')).map(entry => <SelectItem key={entry.productId} value={entry.productId}>{entry.product.name} · {entry.price.toLocaleString()}</SelectItem>)}</SelectContent></Select></div>
                  <div className="col-span-2"><Input type="number" min={1} step={1} value={item.quantity || ''} onChange={e => updateAdjustItem(idx, 'quantity', e.target.value)} /></div>
                  <div className="col-span-4"><Input value={item.specialInstructions} onChange={e => updateAdjustItem(idx, 'specialInstructions', e.target.value)} placeholder="Note (optional)" className="h-9 text-sm" /></div>
                  <div className="col-span-1"><Button size="sm" variant="ghost" onClick={() => removeAdjustItem(idx)}>✕</Button></div>
                </div>
                )
              })}</div>
              <Button size="sm" variant="outline" onClick={addAdjustItem} className="mt-2"><Plus className="h-3 w-3 mr-1" /> Add Item</Button>
            </div>
            <p className="text-sm text-muted-foreground">Estimated total before promotions: {estimateAdjustTotal().toLocaleString()}</p>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setAdjustOrder(null)}>Cancel</Button><Button onClick={() => void submitAdjustItems()} disabled={adjustSaving || adjustItems.length === 0}>{adjustSaving ? 'Adjusting…' : 'Save adjustments'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reservation Modal */}
      <Dialog open={showReservationModal} onOpenChange={setShowReservationModal}>
        <DialogContent><DialogHeader><DialogTitle>New Reservation</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Customer Name</Label><Input value={reservationForm.customerName} onChange={e => setReservationForm({ ...reservationForm, customerName: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={reservationForm.customerPhone} onChange={e => setReservationForm({ ...reservationForm, customerPhone: e.target.value })} /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label>Date</Label><Input type="date" value={reservationForm.date} onChange={e => setReservationForm({ ...reservationForm, date: e.target.value })} /></div>
              <div><Label>Time</Label><Input type="time" value={reservationForm.time} onChange={e => setReservationForm({ ...reservationForm, time: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label>Guests</Label><Input type="number" min={1} value={reservationForm.guests} onChange={e => setReservationForm({ ...reservationForm, guests: Number(e.target.value) })} /></div>
              <div><Label>Table</Label><Select value={reservationForm.tableId} onValueChange={v => setReservationForm({ ...reservationForm, tableId: v })}><SelectTrigger><SelectValue placeholder="Any table" /></SelectTrigger><SelectContent>{tables.filter(t => t.isActive).map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select></div>
            </div>
            <div><Label>Special Requests</Label><Input value={reservationForm.specialRequests} onChange={e => setReservationForm({ ...reservationForm, specialRequests: e.target.value })} placeholder="Birthday, window seat..." /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowReservationModal(false)}>Cancel</Button><Button onClick={createReservation}>Create Reservation</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Recipe Modal */}
      <Dialog open={showRecipeModal} onOpenChange={setShowRecipeModal}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>New Recipe</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            <div><Label>Menu Item (Product)</Label><Select value={recipeForm.productId} onValueChange={v => setRecipeForm({ ...recipeForm, productId: v, name: products.find(p => p.id === v)?.name || '' })}><SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger><SelectContent>{products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></div>
            <div><Label>Recipe Name</Label><Input value={recipeForm.name} onChange={e => setRecipeForm({ ...recipeForm, name: e.target.value })} /></div>
            <div><Label>Yield</Label><Input value={recipeForm.yield} onChange={e => setRecipeForm({ ...recipeForm, yield: e.target.value })} placeholder="1 plate, 2 servings" /></div>
            <div><Label>Ingredients</Label>
              <div className="space-y-2">{recipeForm.ingredients.map((ing, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-6"><Select value={ing.productId} onValueChange={v => updateRecipeIngredient(idx, 'productId', v)}><SelectTrigger><SelectValue placeholder="Select ingredient" /></SelectTrigger><SelectContent>{products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></div>
                  <div className="col-span-3"><Input type="number" step="0.01" value={ing.quantity} onChange={e => updateRecipeIngredient(idx, 'quantity', e.target.value)} placeholder="Qty" /></div>
                  <div className="col-span-2"><Input value={ing.unit} onChange={e => updateRecipeIngredient(idx, 'unit', e.target.value)} placeholder="Unit" /></div>
                  <div className="col-span-1"><Button size="sm" variant="ghost" onClick={() => removeRecipeIngredient(idx)}>✕</Button></div>
                </div>
              ))}</div>
              <Button size="sm" variant="outline" onClick={addRecipeIngredient} className="mt-2"><Plus className="h-3 w-3 mr-1" /> Add Ingredient</Button>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowRecipeModal(false)}>Cancel</Button><Button onClick={createRecipe}>Create Recipe</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delivery Modal */}
      <Dialog open={showDeliveryModal} onOpenChange={setShowDeliveryModal}>
        <DialogContent><DialogHeader><DialogTitle>New Delivery</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Customer Name</Label><Input value={deliveryForm.customerName} onChange={e => setDeliveryForm({ ...deliveryForm, customerName: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={deliveryForm.customerPhone} onChange={e => setDeliveryForm({ ...deliveryForm, customerPhone: e.target.value })} /></div>
            <div><Label>Address</Label><Input value={deliveryForm.address} onChange={e => setDeliveryForm({ ...deliveryForm, address: e.target.value })} /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label>Rider Name</Label><Input value={deliveryForm.riderName} onChange={e => setDeliveryForm({ ...deliveryForm, riderName: e.target.value })} /></div>
              <div><Label>Rider Phone</Label><Input value={deliveryForm.riderPhone} onChange={e => setDeliveryForm({ ...deliveryForm, riderPhone: e.target.value })} /></div>
            </div>
            <div><Label>Delivery Fee</Label><Input type="number" value={deliveryForm.deliveryFee} onChange={e => setDeliveryForm({ ...deliveryForm, deliveryFee: Number(e.target.value) })} /></div>
            <div><Label>Notes</Label><Input value={deliveryForm.notes} onChange={e => setDeliveryForm({ ...deliveryForm, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowDeliveryModal(false)}>Cancel</Button><Button onClick={createDelivery}>Create Delivery</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Table Modal */}
      <Dialog open={showEditTableModal} onOpenChange={setShowEditTableModal}>
        <DialogContent><DialogHeader><DialogTitle>Edit Table</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Name</Label><Input value={editTableForm.name} onChange={e => setEditTableForm({ ...editTableForm, name: e.target.value })} /></div>
            <div><Label>Capacity</Label><Input type="number" value={editTableForm.capacity} onChange={e => setEditTableForm({ ...editTableForm, capacity: Number(e.target.value) })} /></div>
            <div><Label>Area</Label><Input value={editTableForm.area} onChange={e => setEditTableForm({ ...editTableForm, area: e.target.value })} /></div>
            <div><Label>Status</Label><Select value={editTableForm.status} onValueChange={v => setEditTableForm({ ...editTableForm, status: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="available">Available</SelectItem><SelectItem value="occupied">Occupied</SelectItem><SelectItem value="reserved">Reserved</SelectItem><SelectItem value="cleaning">Cleaning</SelectItem></SelectContent></Select></div>
            <div className="flex items-center gap-2"><Label>Active</Label><Switch checked={editTableForm.isActive} onCheckedChange={v => setEditTableForm({ ...editTableForm, isActive: v })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowEditTableModal(false)}>Cancel</Button><Button onClick={updateTable}>Save Changes</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Waiter Modal */}
      <Dialog open={showEditWaiterModal} onOpenChange={setShowEditWaiterModal}>
        <DialogContent><DialogHeader><DialogTitle>Edit Waiter</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {canLinkWaiterToHr && <div><Label>HR employee (optional)</Label><Select value={editWaiterForm.employeeId || 'manual'} onValueChange={value => applyHrEmployeeToWaiterForm(value, true)}><SelectTrigger><SelectValue placeholder="Choose employee or standalone waiter" /></SelectTrigger><SelectContent><SelectItem value="manual">Standalone waiter</SelectItem>{hrWaiterEmployees.map(employee => <SelectItem key={employee.id} value={employee.id}>{[employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ')}{employee.employeeNumber ? ` · ${employee.employeeNumber}` : ''}</SelectItem>)}</SelectContent></Select></div>}
            <div><Label>Name</Label><Input value={editWaiterForm.name} disabled={Boolean(editWaiterForm.employeeId)} onChange={e => setEditWaiterForm({ ...editWaiterForm, name: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={editWaiterForm.phone} disabled={Boolean(editWaiterForm.employeeId)} onChange={e => setEditWaiterForm({ ...editWaiterForm, phone: e.target.value })} /></div>
            <div className="space-y-2"><Label>Sign-in code</Label><p className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-lg font-semibold tracking-wider">{editWaiterForm.code || 'Not set'}</p><div className="flex items-center gap-2"><Switch checked={editWaiterForm.regenerateCode} onCheckedChange={value => setEditWaiterForm({ ...editWaiterForm, regenerateCode: value })} /><Label>Generate a new 4-character code when saved</Label></div><p className="text-xs text-muted-foreground">Existing longer codes still work. Regenerating changes the code the server must enter at /waiter/login.</p></div>
            <div><Label>New waiter PIN</Label><Input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={editWaiterForm.pin} onChange={e => setEditWaiterForm({ ...editWaiterForm, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })} placeholder="Leave blank to keep the current PIN" /></div>
            <div><Label>Collection account</Label><Select value={editWaiterForm.cashAccountId || 'unassigned'} onValueChange={value => setEditWaiterForm({ ...editWaiterForm, cashAccountId: value === 'unassigned' ? '' : value })}><SelectTrigger><SelectValue placeholder="Assign an account" /></SelectTrigger><SelectContent><SelectItem value="unassigned">Not assigned yet</SelectItem>{waiterPaymentAccounts.map(account => <SelectItem key={account.id} value={account.id}>{account.name} · {account.type.replaceAll('_', ' ')}</SelectItem>)}</SelectContent></Select><p className="mt-1 text-xs text-muted-foreground">Bills for this waiter post to the assigned account. Select one before collecting.</p></div>
            <div><Label>Staff account</Label><Select value={editWaiterForm.userId} disabled={Boolean(editingWaiter?.userId)} onValueChange={value => setEditWaiterForm({ ...editWaiterForm, userId: value })}><SelectTrigger><SelectValue placeholder="Choose an account" /></SelectTrigger><SelectContent><SelectItem value="auto">Server's own account (auto)</SelectItem><SelectItem value="none">No staff account</SelectItem>{waiterLinkableUsers.map(user => <SelectItem key={user.id} value={user.id}>{user.name}{user.email ? ` · ${user.email}` : ''}</SelectItem>)}</SelectContent></Select><p className="mt-1 text-xs text-muted-foreground">{editingWaiter?.userId ? 'The account link is permanent once assigned — it keeps sales attribution stable.' : "Auto keeps or creates a hidden account in the server's name — orders they mark served are recorded as sales under it. Pick a staff account to record sales under that person instead, or none to bill at checkout."}</p></div>
            <div className="flex items-center justify-between gap-3 rounded-md border p-3"><div><Label>Manage floor tables</Label><p className="text-xs text-muted-foreground">Allow this server to merge and separate tables from the waiter portal.</p></div><Switch checked={editWaiterForm.canManageTables} onCheckedChange={value => setEditWaiterForm({ ...editWaiterForm, canManageTables: value })} /></div>
            <div className="flex items-center gap-2"><Label>Active</Label><Switch checked={editWaiterForm.isActive} onCheckedChange={v => setEditWaiterForm({ ...editWaiterForm, isActive: v })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowEditWaiterModal(false)}>Cancel</Button><Button onClick={updateWaiter}>Save Changes</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Recipe Modal */}
      <Dialog open={showEditRecipeModal} onOpenChange={setShowEditRecipeModal}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Edit Recipe</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            <div><Label>Recipe Name</Label><Input value={recipeForm.name} onChange={e => setRecipeForm({ ...recipeForm, name: e.target.value })} /></div>
            <div><Label>Yield</Label><Input value={recipeForm.yield} onChange={e => setRecipeForm({ ...recipeForm, yield: e.target.value })} /></div>
            <div><Label>Ingredients</Label>
              <div className="space-y-2">{recipeForm.ingredients.map((ing, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-6"><Select value={ing.productId} onValueChange={v => updateRecipeIngredient(idx, 'productId', v)}><SelectTrigger><SelectValue placeholder="Select ingredient" /></SelectTrigger><SelectContent>{products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></div>
                  <div className="col-span-3"><Input type="number" step="0.01" value={ing.quantity} onChange={e => updateRecipeIngredient(idx, 'quantity', e.target.value)} /></div>
                  <div className="col-span-2"><Input value={ing.unit} onChange={e => updateRecipeIngredient(idx, 'unit', e.target.value)} /></div>
                  <div className="col-span-1"><Button size="sm" variant="ghost" onClick={() => removeRecipeIngredient(idx)}>✕</Button></div>
                </div>
              ))}</div>
              <Button size="sm" variant="outline" onClick={addRecipeIngredient} className="mt-2"><Plus className="h-3 w-3 mr-1" /> Add Ingredient</Button>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowEditRecipeModal(false)}>Cancel</Button><Button onClick={updateRecipe}>Save Changes</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Merge Tables Modal */}
      <Dialog open={showMergeModal && canManageTableMerges} onOpenChange={setShowMergeModal}>
        <DialogContent><DialogHeader><DialogTitle>Merge Tables</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Join empty tables for one larger seating area. Their capacities are combined; open orders must be completed before you unmerge.</p>
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {tables.filter(t => t.isActive && !t.mergedWith && t.status === 'available' && (t.seatedCount || 0) === 0).map(t => (
                <div key={t.id} className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer ${mergeTableIds.includes(t.id) ? 'border-primary bg-primary/5' : ''}`} onClick={() => setMergeTableIds(mergeTableIds.includes(t.id) ? mergeTableIds.filter(id => id !== t.id) : [...mergeTableIds, t.id])}>
                  <input type="checkbox" checked={mergeTableIds.includes(t.id)} readOnly />
                  <Table2 className="h-4 w-4" />
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className="text-xs text-muted-foreground">Capacity: {t.capacity}</span>
                </div>
              ))}
            </div>
            {mergeTableIds.length >= 2 && (
              <div><Label>Primary Table</Label><Select value={mergePrimaryId} onValueChange={setMergePrimaryId}><SelectTrigger><SelectValue placeholder="Select primary table" /></SelectTrigger><SelectContent>{mergeTableIds.map(id => { const t = tables.find(t => t.id === id); return t ? <SelectItem key={id} value={id}>{t.name}</SelectItem> : null })}</SelectContent></Select></div>
            )}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => { setShowMergeModal(false); setMergeTableIds([]); setMergePrimaryId('') }}>Cancel</Button><Button onClick={mergeTables}><Merge className="h-4 w-4 mr-1" /> Merge</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complete Order Modal */}
      <Dialog open={showCompleteModal} onOpenChange={setShowCompleteModal}>
        <DialogContent><DialogHeader><DialogTitle>{canCollectBarPaymentsOnly ? 'Collect Bar Payment' : 'Complete Order'} {completeOrderData?.orderNo}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Payment Method</Label><Select value={completeForm.paymentMethod} onValueChange={v => setCompleteForm({ ...completeForm, paymentMethod: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">Cash</SelectItem><SelectItem value="card">Card</SelectItem><SelectItem value="mobile_money">Mobile Money</SelectItem><SelectItem value="bank_transfer">Bank Transfer</SelectItem></SelectContent></Select><p className="mt-1 text-xs text-muted-foreground">{barWorkspace && hasPermission('canCollectBarPayments') ? 'Payment is posted to your assigned active transaction account. The server remains recorded as the person who served the order.' : 'Collected funds are posted to the waiter’s assigned account.'}</p></div>
            {!canCollectBarPaymentsOnly && <div><Label>Discount</Label><Input type="number" value={completeForm.discount} onChange={e => setCompleteForm({ ...completeForm, discount: Number(e.target.value) })} /></div>}
            {!canCollectBarPaymentsOnly && <div><Label>Tip Amount</Label><Input type="number" value={completeForm.tipAmount} onChange={e => setCompleteForm({ ...completeForm, tipAmount: Number(e.target.value) })} /></div>}
            {!canCollectBarPaymentsOnly && completeForm.tipAmount > 0 && (
              <div><Label>Tip Waiter</Label><Select value={completeForm.tipWaiterId} onValueChange={v => setCompleteForm({ ...completeForm, tipWaiterId: v })}><SelectTrigger><SelectValue placeholder="Assign tip to waiter" /></SelectTrigger><SelectContent>{waiters.filter(w => w.isActive).map(w => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent></Select></div>
            )}
            <div className="rounded-lg bg-muted p-3 text-sm space-y-1">
              <div className="flex justify-between"><span>Order Total</span><span>{Number(completeOrderData?.total || 0).toLocaleString()}</span></div>
              {(completeDiscount > 0 || completeTip > 0) && <div className="flex justify-between"><span>Discount / Tip</span><span>{(completeTip - completeDiscount > 0 ? '+' : '')}{(completeTip - completeDiscount).toLocaleString()}</span></div>}
              <div className="flex justify-between border-t pt-1"><span className="font-medium">Amount to collect</span><span className="font-bold">{completeAmount.toLocaleString()}</span></div>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowCompleteModal(false)}>Cancel</Button><Button onClick={completeOrder}><CheckCircle className="h-4 w-4 mr-1" /> {canCollectBarPaymentsOnly ? 'Record payment' : 'Complete & Create Sale'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(invoiceOrder)} onOpenChange={open => { if (!open && !creatingOrderInvoice) { setInvoiceOrder(null); setInvoiceOrderCustomerId('') } }}>
        <DialogContent><DialogHeader><DialogTitle>Invoice order {invoiceOrder?.orderNo}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">This creates an on-account customer invoice from the saved order. No cash is collected here; payment and receipt are handled in Receivables.</p>
            <div className="flex justify-between rounded-md border p-3 text-sm"><span>Order total</span><strong>{Number(invoiceOrder?.total || 0).toLocaleString()}</strong></div>
            {!invoiceOrder?.customerId && !invoiceOrder?.customer?.id && <div><Label>Customer</Label><Select value={invoiceOrderCustomerId} onValueChange={setInvoiceOrderCustomerId}><SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger><SelectContent>{receivableCustomers.map(customer => <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>)}</SelectContent></Select></div>}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setInvoiceOrder(null)} disabled={creatingOrderInvoice}>Cancel</Button><Button onClick={() => void createOrderInvoice()} disabled={creatingOrderInvoice || (!invoiceOrder?.customerId && !invoiceOrder?.customer?.id && !invoiceOrderCustomerId)}>{creatingOrderInvoice ? 'Creating…' : 'Create receivable invoice'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Move Order Modal */}
      <Dialog open={showMoveModal} onOpenChange={setShowMoveModal}>
        <DialogContent><DialogHeader><DialogTitle>Move Order {moveOrder?.orderNo}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Current table: {moveOrder?.table?.name || 'None'}</p>
            <div><Label>New Table</Label><Select value={orderForm.tableId} onValueChange={v => setOrderForm({ ...orderForm, tableId: v })}><SelectTrigger><SelectValue placeholder="Select new table" /></SelectTrigger><SelectContent>{tables.filter(t => t.isActive && !t.mergedWith && t.status === 'available' && t.id !== moveOrder?.table?.id && (t.remainingSeats ?? t.capacity) >= Number(moveOrder?.guestCount || 1)).map(t => <SelectItem key={t.id} value={t.id}>{t.name} · {t.seatedCount ?? 0}/{t.combinedCapacity ?? t.capacity} seated</SelectItem>)}</SelectContent></Select></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowMoveModal(false)}>Cancel</Button><Button onClick={moveOrderTable}><ArrowRightLeft className="h-4 w-4 mr-1" /> Move Order</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Split Bill Modal */}
      <Dialog open={showSplitModal} onOpenChange={setShowSplitModal}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Split Bill {splitOrder?.orderNo}</DialogTitle></DialogHeader>
          <div className="space-y-4 max-h-[60vh] overflow-y-auto">
            <p className="text-sm text-muted-foreground">Select which items go to each split group. Each group becomes a separate sale.</p>
            {splitForm.map((split, sIdx) => (
              <div key={sIdx} className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between"><span className="font-medium text-sm">Split Group {sIdx + 1}</span>{splitForm.length > 1 && <Button size="sm" variant="ghost" onClick={() => setSplitForm(splitForm.filter((_, i) => i !== sIdx))}><Trash2 className="h-3 w-3" /></Button>}</div>
                <div className="space-y-1">{splitOrder?.items.map(i => {
                  const assignedElsewhere = splitAssignedItemIds.has(i.id) && !split.itemIds.includes(i.id)
                  return (
                    <label key={i.id} className={`flex items-center gap-2 text-sm ${assignedElsewhere ? 'opacity-50' : 'cursor-pointer'}`}>
                      <input type="checkbox" disabled={assignedElsewhere} checked={split.itemIds.includes(i.id)} onChange={() => toggleSplitItem(sIdx, i.id)} />
                      <span>{i.quantity}× {i.product.name}</span>
                      <span className="text-muted-foreground ml-auto">{i.total.toLocaleString()}</span>
                    </label>
                  )
                })}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><Label className="text-xs">Payment</Label><Select value={split.paymentMethod} onValueChange={v => setSplitForm(splitForm.map((s, i) => i === sIdx ? { ...s, paymentMethod: v } : s))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">Cash</SelectItem><SelectItem value="card">Card</SelectItem><SelectItem value="mobile_money">Mobile Money</SelectItem><SelectItem value="bank_transfer">Bank Transfer</SelectItem></SelectContent></Select></div>
                  <div><Label className="text-xs">Tip</Label><Input type="number" value={split.tipAmount} onChange={e => setSplitForm(splitForm.map((s, i) => i === sIdx ? { ...s, tipAmount: Number(e.target.value) } : s))} /></div>
                </div>
                <div className="flex justify-between border-t pt-2 text-sm"><span className="text-muted-foreground">Group total</span><span className="font-medium">{splitGroupTotal(split).toLocaleString()}</span></div>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={addSplitGroup}><Plus className="h-3 w-3 mr-1" /> Add Split Group</Button>
            <div className="rounded-lg bg-muted p-3 text-sm space-y-1">
              <div className="flex justify-between"><span>Order Total</span><span>{Number(splitOrder?.total || 0).toLocaleString()}</span></div>
              <div className="flex justify-between"><span>Items Assigned</span><span className={Math.abs(splitItemsGrandTotal - Number(splitOrder?.total || 0)) > 0.01 ? 'text-destructive font-medium' : ''}>{splitItemsGrandTotal.toLocaleString()}</span></div>
              {splitTipsGrandTotal > 0 && <div className="flex justify-between"><span>Tips</span><span>{splitTipsGrandTotal.toLocaleString()}</span></div>}
              <div className="flex justify-between border-t pt-1"><span className="font-medium">Total to collect</span><span className="font-bold">{splitGrandTotal.toLocaleString()}</span></div>
              {splitOrder && splitOrder.items.some(i => !splitAssignedItemIds.has(i.id)) && <p className="text-xs text-destructive">Every item must be assigned to a split group.</p>}
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowSplitModal(false)}>Cancel</Button><Button onClick={splitBill}><Split className="h-4 w-4 mr-1" /> Split Bill</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Happy Hour Modal */}
      <Dialog open={showHappyHourModal} onOpenChange={closeHappyHourModal}>
        <DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{editingHappyHourId ? (barWorkspace ? 'Edit bar promotion' : 'Edit Happy Hour Rule') : (barWorkspace ? 'Create bar promotion' : 'Add Happy Hour Rule')}</DialogTitle><DialogDescription>Promotions apply automatically at checkout. Bundle deals can combine selected Bar items or all Bar items, and the menu’s standard prices remain unchanged.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2"><Label>Promotion name *</Label><Input value={happyHourForm.name} onChange={e => setHappyHourForm({ ...happyHourForm, name: e.target.value })} placeholder="Weekend bottle offer" /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2"><Label>Promotion applies to</Label><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant={happyHourForm.targetMode === 'all' ? 'default' : 'outline'} aria-pressed={happyHourForm.targetMode === 'all'} onClick={() => setHappyHourForm({ ...happyHourForm, targetMode: 'all', productId: '', eligibleProductIds: [], promoUnit: '' })}>All Bar items</Button><Button type="button" size="sm" variant={happyHourForm.targetMode === 'selected' ? 'default' : 'outline'} aria-pressed={happyHourForm.targetMode === 'selected'} onClick={() => setHappyHourForm({ ...happyHourForm, targetMode: 'selected', productId: '', eligibleProductIds: [], promoUnit: '' })}>Selected Bar items</Button></div></div>
              {happyHourForm.targetMode === 'selected' && <div className="space-y-2 sm:col-span-2"><Label>Eligible menu items</Label><div className="grid max-h-48 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">{barPromotionProducts.map(product => { const checked = happyHourForm.eligibleProductIds.includes(product.id); return <label key={product.id} className="flex min-w-0 items-center gap-2 rounded-sm px-1 py-1 text-sm"><input type="checkbox" checked={checked} onChange={event => { const ids = new Set(happyHourForm.eligibleProductIds); event.target.checked ? ids.add(product.id) : ids.delete(product.id); const selected = [...ids]; const single = selected.length === 1; const singleProduct = single ? products.find(item => item.id === selected[0]) : null; const units = [...new Set([singleProduct?.contentsUnit, singleProduct?.baseUnit, ...(singleProduct?.units || []).map(unit => unit.unitName)].filter(Boolean))]; setHappyHourForm({ ...happyHourForm, eligibleProductIds: selected, productId: single ? selected[0] : '', promoUnit: single ? (happyHourForm.promoUnit || units[0] || '') : '' }) }} /><span className="break-words">{product.name}</span></label> })}</div><p className="text-xs text-muted-foreground">Only selected, active Bar menu items can qualify. For mixed bundles, each item counts toward the shared whole-item target.</p></div>}
              {happyHourForm.targetMode === 'all' && <p className="text-xs text-muted-foreground sm:col-span-2">Every active Bar menu item is eligible. Mixed bundles count each menu item toward one shared target.</p>}
              {happyHourForm.productId && (() => { const product = products.find(item => item.id === happyHourForm.productId); const units = [...new Set([product?.contentsUnit, product?.baseUnit, ...(product?.units || []).map(unit => unit.unitName)].filter(Boolean))]; return units.length > 0 ? <div className="space-y-2 sm:col-span-2"><Label>Deal counted per</Label><Select value={happyHourForm.promoUnit || units[0]} onValueChange={promoUnit => setHappyHourForm({ ...happyHourForm, promoUnit })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{units.map(unit => <SelectItem key={unit} value={unit}>{unit}{unit === product?.contentsUnit ? ' (contents)' : unit === product?.baseUnit ? ' (package)' : ''}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">Deal quantity is converted from the product’s base stock unit. The Bar menu price remains the per-order-item selling price.</p></div> : null })()}
              <div className="space-y-2"><Label>Deal type *</Label><Select value={happyHourForm.promoType} onValueChange={promoType => setHappyHourForm({ ...happyHourForm, promoType })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="bulk_price">Bundle price</SelectItem><SelectItem value="price_override">Deal unit price</SelectItem><SelectItem value="percent_off">Percentage off</SelectItem><SelectItem value="fixed_off">Amount off per deal unit</SelectItem></SelectContent></Select></div>
              <div className="space-y-2"><Label>Minimum quantity{happyHourForm.promoUnit ? ` (${happyHourForm.promoUnit})` : ''}</Label><Input type="number" step="any" min="0.001" value={happyHourForm.minQuantity} onChange={e => setHappyHourForm({ ...happyHourForm, minQuantity: e.target.value })} /></div>
              {happyHourForm.promoType === 'percent_off' && <div className="space-y-2"><Label>Discount (%) *</Label><Input type="number" step="any" min="0.01" max="100" value={happyHourForm.discountPercent} onChange={e => setHappyHourForm({ ...happyHourForm, discountPercent: e.target.value })} placeholder="20" /></div>}
              {happyHourForm.promoType === 'fixed_off' && <div className="space-y-2"><Label>Amount off per deal unit *</Label><Input type="number" step="any" min="0.01" value={happyHourForm.discountValue} onChange={e => setHappyHourForm({ ...happyHourForm, discountValue: e.target.value })} /></div>}
              {happyHourForm.promoType === 'price_override' && <div className="space-y-2"><Label>Deal unit price *</Label><Input type="number" step="any" min="0" value={happyHourForm.promoPrice} onChange={e => setHappyHourForm({ ...happyHourForm, promoPrice: e.target.value })} /></div>}
              {happyHourForm.promoType === 'bulk_price' && <><div className="space-y-2"><Label>Bundle size{happyHourForm.promoUnit ? ` (${happyHourForm.promoUnit})` : ''} *</Label><Input type="number" step={happyHourForm.productId ? 'any' : '1'} min={happyHourForm.productId ? '0.001' : '1'} value={happyHourForm.bundleSize} onChange={e => setHappyHourForm({ ...happyHourForm, bundleSize: e.target.value })} placeholder="6" /></div><div className="space-y-2"><Label>Total bundle price *</Label><Input type="number" step="any" min="0" value={happyHourForm.bundlePrice} onChange={e => setHappyHourForm({ ...happyHourForm, bundlePrice: e.target.value })} /></div></>}
            </div>
            <div className="space-y-3 rounded-md border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-medium">Promotion schedule</p><p className="text-xs text-muted-foreground">Combine daily repeats, selected weekdays, and one-off dates. Leave repeat end dates blank for ongoing offers.</p></div><Button type="button" variant="outline" size="sm" onClick={() => setHappyHourForm(current => ({ ...current, scheduleSlots: [...current.scheduleSlots, { mode: 'weekly', daysOfWeek: '5', date: '', startTime: '16:00', endTime: '18:00', startDate: '', endDate: '' }] }))}><Plus className="mr-1 h-4 w-4"/>Add schedule</Button></div>
              <div className="space-y-3">{happyHourForm.scheduleSlots.map((slot, index) => <section key={index} className="space-y-3 rounded-md border bg-muted/20 p-3"><div className="flex flex-wrap items-end gap-2"><div className="min-w-44 flex-1 space-y-2"><Label>Schedule type</Label><Select value={slot.mode} onValueChange={(mode: HappyHourSchedule['mode']) => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, mode, daysOfWeek: mode === 'weekly' ? (currentSlot.daysOfWeek || '5') : '' } : currentSlot) }))}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="daily">Every day</SelectItem><SelectItem value="weekly">Selected days each week</SelectItem><SelectItem value="date">One calendar date</SelectItem></SelectContent></Select></div>{happyHourForm.scheduleSlots.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.filter((_, slotIndex) => slotIndex !== index) }))}>Remove</Button>}</div>
                {slot.mode === 'weekly' && <fieldset><legend className="mb-2 text-sm">Repeat on</legend><div className="flex flex-wrap gap-2">{[{ value: 0, label: 'Sun' }, { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }].map(day => { const selectedDays = new Set(slot.daysOfWeek.split(',').filter(Boolean).map(Number)); const selected = selectedDays.has(day.value); return <button key={day.value} type="button" aria-pressed={selected} onClick={() => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => { if (slotIndex !== index) return currentSlot; const days = new Set(currentSlot.daysOfWeek.split(',').filter(Boolean).map(Number)); if (days.has(day.value)) { if (days.size > 1) days.delete(day.value) } else days.add(day.value); return { ...currentSlot, daysOfWeek: [...days].sort((a, b) => a - b).join(',') } }) }))} className={`min-w-12 rounded-md border px-3 py-2 text-sm ${selected ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}>{day.label}</button> })}</div></fieldset>}
                <div className="grid gap-3 sm:grid-cols-2">{slot.mode === 'date' ? <div className="space-y-2 sm:col-span-2"><Label>Calendar date</Label><Input type="date" value={slot.date} onChange={event => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, date: event.target.value } : currentSlot) }))}/></div> : null}<div className="space-y-2"><Label>From</Label><Input type="time" value={slot.startTime} onChange={event => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, startTime: event.target.value } : currentSlot) }))}/></div><div className="space-y-2"><Label>To</Label><Input type="time" value={slot.endTime} onChange={event => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, endTime: event.target.value } : currentSlot) }))}/></div>{slot.mode !== 'date' && <><div className="space-y-2"><Label>Starts on (optional)</Label><Input type="date" value={slot.startDate} onChange={event => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, startDate: event.target.value } : currentSlot) }))}/></div><div className="space-y-2"><Label>Ends on (optional)</Label><Input type="date" value={slot.endDate} onChange={event => setHappyHourForm(current => ({ ...current, scheduleSlots: current.scheduleSlots.map((currentSlot, slotIndex) => slotIndex === index ? { ...currentSlot, endDate: event.target.value } : currentSlot) }))}/></div></>}</div>
              </section>)}</div>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => closeHappyHourModal(false)}>Cancel</Button><Button onClick={createHappyHour}>{editingHappyHourId ? 'Save Changes' : 'Create Rule'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Combo Modal */}
      <Dialog open={showComboModal} onOpenChange={setShowComboModal}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Add Combo Meal</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            <div><Label>Combo Name</Label><Input value={comboForm.name} onChange={e => setComboForm({ ...comboForm, name: e.target.value })} placeholder="Lunch Special" /></div>
            <div><Label>Description</Label><Input value={comboForm.description} onChange={e => setComboForm({ ...comboForm, description: e.target.value })} placeholder="Burger + fries + drink" /></div>
            <div><Label>Combo Price</Label><Input type="number" value={comboForm.price} onChange={e => setComboForm({ ...comboForm, price: Number(e.target.value) })} /></div>
            <div><Label>Items</Label>
              <div className="space-y-2">{comboForm.items.map((item, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-8"><Select value={item.productId} onValueChange={v => updateComboItem(idx, 'productId', v)}><SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger><SelectContent>{products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent></Select></div>
                  <div className="col-span-3"><Input type="number" min={1} value={item.quantity} onChange={e => updateComboItem(idx, 'quantity', e.target.value)} /></div>
                  <div className="col-span-1"><Button size="sm" variant="ghost" onClick={() => removeComboItem(idx)}>✕</Button></div>
                </div>
              ))}</div>
              <Button size="sm" variant="outline" onClick={addComboItem} className="mt-2"><Plus className="h-3 w-3 mr-1" /> Add Item</Button>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowComboModal(false)}>Cancel</Button><Button onClick={createCombo}>Create Combo</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showPrinterDialog} onOpenChange={setShowPrinterDialog}>
        <DialogContent>
          <DialogHeader><DialogTitle>Select kitchen printer</DialogTitle></DialogHeader>
          <div className="max-h-[55vh] space-y-2 overflow-y-auto">
            {availablePrinters.map(printer => <Button key={printer.id} variant="outline" className="h-auto w-full justify-between py-3" onClick={() => selectKitchenPrinter(printer.id)}>
              <span className="min-w-0 text-left"><span className="block truncate font-medium">{printer.name}</span><span className="block text-xs text-muted-foreground">{printer.connectionType || 'Local printer'}{printer.status ? ` · ${printer.status}` : ''}</span></span>
              {printer.id === kitchenPrinterId && <Badge>Selected</Badge>}
            </Button>)}
            {availablePrinters.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No printers found. Check that a printer is connected and available to this device.</p>}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowPrinterDialog(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
