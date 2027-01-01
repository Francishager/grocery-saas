import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Merge, Minus, Plus, Printer, RefreshCw, Split, UtensilsCrossed } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { buildApiUrl } from '@/lib/apiConfig'
import { buildReceiptPreviewFromData } from '@/lib/receiptPreview'
import { printReceiptInBrowser } from '@/lib/receiptPrint'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { barPromotionLabel, barPromotionThresholdNote, calculateBarLineTotal, type BarPromotion } from '@/lib/barPromotionPricing'

const SESSION_KEY = 'jibusales.waiter.session'
type MenuEntry = { id: string; productId: string; category: string; station: string; price: number; effectivePrice?: number; activePromotion?: BarPromotion; activePromotions?: BarPromotion[]; availableQuantity?: number | null; product: { id: string; name: string; quantity?: number | string; itemType?: string; image?: string | null; baseUnit?: string | null; contentsUnit?: string | null; contentsPerBaseUnit?: number | null; units?: Array<{ unitName: string; conversionFactor?: number | null }> } }
type WaiterOrder = { id: string; orderNo: string; orderType: string; status: string; guestCount?: number; subtotal: number; discount: number; total: number; tipAmount?: number; specialInstructions?: string | null; paymentStatus?: string; paymentMethod?: string | null; saleId?: string | null; saleReceiptNo?: string | null; createdAt: string; table?: { name: string } | null; items: Array<{ id: string; quantity: number; price: number; discount: number; total: number; promotionName?: string | null; station: string; specialInstructions?: string | null; product: { name: string } }> }
type ReceiptStage = 'ordered' | 'bill' | 'paid'
type PortalData = { entries: MenuEntry[]; tables: Array<{ id: string; name: string; capacity: number; seatedCount: number; remainingSeats: number }>; tableManagement?: Array<{ id: string; name: string; capacity: number; status: string; hasActiveOrders: boolean; mergedTables: Array<{ id: string; name: string; capacity: number }> }>; barOnly: boolean; happyHourEnabled?: boolean; business: { name: string; address?: string | null; phone?: string | null; email?: string | null; logo?: string | null; currency?: string | null; receiptFooter?: string | null; timezone?: string | null }; waiter: { id: string; name: string; canManageTables: boolean } }
type WaiterOrdersPage = { orders: WaiterOrder[]; hasMore: boolean }
type WaiterOrderQuote = { subtotal: number; discount: number; total: number; items: Array<{ productId: string; productName: string; quantity: number; price: number; discount: number; total: number; promotionName?: string | null }> }

function mergeWaiterOrders(current: WaiterOrder[], incoming: WaiterOrder[]) {
  const byId = new Map(current.map(order => [order.id, order]))
  incoming.forEach(order => byId.set(order.id, order))
  return [...byId.values()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id.localeCompare(a.id))
}

function WaiterMenuCard({ entry, quantity, quotedItem, onQuantityChange }: { entry: MenuEntry; quantity: number; quotedItem?: WaiterOrderQuote['items'][number]; onQuantityChange: (quantity: number) => void }) {
  const maxQuantity = entry.product.itemType === 'service' ? 999 : Math.max(0, Math.min(999, Math.floor(Number(entry.availableQuantity ?? entry.product.quantity ?? 0))))
  const promotions = entry.activePromotions || (entry.activePromotion ? [entry.activePromotion] : [])
  const sharedBundle = promotions.some(promotion => promotion.promoType === 'bulk_price' && (!promotion.productId || (promotion.eligibleProductIds?.length || 0) > 1))
  const itemPromotions = promotions.filter(promotion => !(promotion.promoType === 'bulk_price' && (!promotion.productId || (promotion.eligibleProductIds?.length || 0) > 1)))
  const localLineTotal = calculateBarLineTotal(Number(entry.price), quantity, entry.product, itemPromotions)
  const lineTotal = quotedItem?.total ?? localLineTotal
  const regularLineTotal = Number(entry.price) * quantity
  const displayedUnitPrice = quantity > 0 && quotedItem
    ? lineTotal / quantity
    : quantity > 0 && !sharedBundle ? localLineTotal / quantity : Number(entry.effectivePrice ?? entry.price)
  const lineDiscount = quotedItem?.discount ?? Math.max(0, regularLineTotal - lineTotal)

  return <Card><CardContent className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 p-3">
    <p className="col-span-2 min-w-0 break-words whitespace-normal text-base font-semibold leading-snug">{entry.product.name}</p>
    {entry.product.image ? <img src={entry.product.image} alt="" loading="lazy" decoding="async" className="h-[4.5rem] w-[4.5rem] rounded-lg object-cover" /> : <div className="grid h-[4.5rem] w-[4.5rem] place-items-center rounded-lg bg-muted"><UtensilsCrossed className="h-8 w-8 text-muted-foreground" /></div>}
    <div className="min-w-0">{promotions.map((promotion, index) => <div key={`${promotion.name}-${index}`}><Badge className="my-1 max-w-full whitespace-normal break-words bg-emerald-700 text-white">{promotion.name} · {barPromotionLabel(promotion)}</Badge>{barPromotionThresholdNote(promotion) && <p className="break-words text-xs text-muted-foreground">{barPromotionThresholdNote(promotion)}</p>}</div>)}
      <p className="text-sm text-muted-foreground">{displayedUnitPrice < Number(entry.price) && <span className="mr-1 line-through">{Number(entry.price).toLocaleString()}</span>}{displayedUnitPrice.toLocaleString()} UGX{quantity > 0 ? ' per item at selected quantity' : ''}</p>
      {quantity > 0 && <p className="mt-1 text-xs font-medium text-foreground">Selected {quantity} · {lineTotal.toLocaleString()} UGX{lineDiscount > 0 ? <span className="text-emerald-700 dark:text-emerald-300"> (save {lineDiscount.toLocaleString()})</span> : null}</p>}
      {quantity > 0 && sharedBundle && <p className="mt-1 text-xs text-muted-foreground">Shared bundle savings are reflected in the estimated order total when the offer target is met.</p>}
    </div>
    <div className="col-span-2 flex flex-wrap items-center justify-end gap-1 border-t pt-2">
      {maxQuantity === 0 && <Badge variant="secondary" className="mr-auto">Out of stock</Badge>}
      <Button variant="outline" size="icon" disabled={quantity <= 0} aria-label={`Remove one ${entry.product.name}`} onClick={() => onQuantityChange(Math.max(0, quantity - 1))}><Minus className="h-4 w-4" /></Button>
      <span className="w-8 text-center tabular-nums">{quantity}</span>
      <Button size="icon" disabled={quantity >= maxQuantity} aria-label={`Add one ${entry.product.name}`} onClick={() => onQuantityChange(Math.min(maxQuantity, quantity + 1))}><Plus className="h-4 w-4" /></Button>
    </div>
  </CardContent></Card>
}

const WAITER_REQUEST_TIMEOUT_MS = 20000

async function waiterRequest(path: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('X-JibuSales-Waiter-Session', token)
  // Waiters often run on very slow data: never let a request hang forever.
  const timeout = new AbortController()
  const timeoutId = window.setTimeout(() => timeout.abort(new Error('The waiter service is taking too long. Check your connection and try again.')), WAITER_REQUEST_TIMEOUT_MS)
  const externalSignal = init.signal
  const onExternalAbort = () => timeout.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted) timeout.abort(externalSignal.reason)
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  try {
    const response = await fetch(buildApiUrl(`/api/restaurant/waiter-session${path}`), {
      ...init,
      headers,
      signal: timeout.signal,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'The waiter service is unavailable.')
    return data
  } finally {
    window.clearTimeout(timeoutId)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

function portalUsable() {
  return document.visibilityState === 'visible' && navigator.onLine !== false
}

export default function WaiterPortalPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const { isAuthenticated, logout } = useJWTAuth()
  const isLogin = location.pathname === '/waiter/login'
  const [sessionReady, setSessionReady] = useState(false)
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_KEY) || '')
  const activeTokenRef = useRef(token)
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [portal, setPortal] = useState<PortalData | null>(null)
  const [orders, setOrders] = useState<WaiterOrder[]>([])
  const [hasMoreOrders, setHasMoreOrders] = useState(false)
  const [loadingOlderOrders, setLoadingOlderOrders] = useState(false)
  const ordersInitialized = useRef(false)
  const [orderType, setOrderType] = useState('dine_in')
  const [tableId, setTableId] = useState('')
  const [guestCount, setGuestCount] = useState(1)
  const [instructions, setInstructions] = useState('')
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [orderQuote, setOrderQuote] = useState<WaiterOrderQuote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const quoteRequestId = useRef(0)
  const pollInFlight = useRef(false)
  const [mergeTableIds, setMergeTableIds] = useState<string[]>([])
  const [primaryMergeId, setPrimaryMergeId] = useState('')
  const [statusMessage, setStatusMessage] = useState('')

  useEffect(() => {
    let active = true
    const clearBusinessLogin = async () => {
      if (!isAuthenticated) { setSessionReady(true); return }
      try { await logout() } finally { if (active) setSessionReady(true) }
    }
    void clearBusinessLogin()
    return () => { active = false }
  }, [isAuthenticated, logout])

  const loadPortal = useCallback(async (sessionToken = token) => {
    if (!sessionToken || activeTokenRef.current !== sessionToken) return
    setBusy(true)
    setError('')
    try {
      const [menuData, orderData] = await Promise.all([
        waiterRequest('/menu', sessionToken),
        waiterRequest('/orders?limit=30', sessionToken),
      ])
      if (activeTokenRef.current !== sessionToken) return
      setPortal(menuData as PortalData)
      const orderPage = orderData as WaiterOrdersPage
      setOrders(current => activeTokenRef.current === sessionToken ? mergeWaiterOrders(current, orderPage.orders || []) : current)
      if (!ordersInitialized.current) setHasMoreOrders(Boolean(orderPage.hasMore))
      ordersInitialized.current = true
      if (menuData.barOnly) setOrderType('bar')
      else if (!menuData.tables?.length && orderType === 'dine_in') setOrderType('takeaway')
    } catch (cause) {
      if (activeTokenRef.current !== sessionToken) return
      const message = cause instanceof Error ? cause.message : 'Waiter session ended.'
      setError(message)
      if (/session expired|sign in again/i.test(message)) signOut()
    } finally { if (activeTokenRef.current === sessionToken) setBusy(false) }
  }, [token, orderType])

  useEffect(() => {
    if (isLogin) return
    if (!token) { navigate('/waiter/login', { replace: true }); return }
    void loadPortal(token)
  }, [isLogin, token, navigate, loadPortal])

  useEffect(() => {
    if (isLogin || !token || !portal?.happyHourEnabled) return
    const timer = window.setInterval(() => {
      if (pollInFlight.current || !portalUsable()) return
      pollInFlight.current = true
      void waiterRequest('/menu', token).then((menuData: PortalData) => {
        if (activeTokenRef.current !== token) return
        setPortal(current => activeTokenRef.current === token && current ? { ...current, entries: menuData.entries } : current)
      }).catch(cause => { if (activeTokenRef.current === token) setError(cause instanceof Error ? cause.message : 'Could not refresh active offers.') })
        .finally(() => { pollInFlight.current = false })
    }, 10000)
    return () => window.clearInterval(timer)
  }, [isLogin, token, portal?.happyHourEnabled])

  useEffect(() => {
    if (isLogin || !token) return
    const timer = window.setInterval(() => {
      if (pollInFlight.current || !portalUsable()) return
      pollInFlight.current = true
      void waiterRequest('/orders?limit=30', token).then((orderData: WaiterOrdersPage) => {
        setOrders(current => activeTokenRef.current === token ? mergeWaiterOrders(current, orderData.orders || []) : current)
      })
        .catch(() => {})
        .finally(() => { pollInFlight.current = false })
    }, 20000)
    return () => window.clearInterval(timer)
  }, [isLogin, token])

  // Paused polls above mean the screen can be stale after the phone sleeps or
  // the connection drops — refresh once as soon as the waiter looks again.
  useEffect(() => {
    if (isLogin || !token) return
    const refreshWhenVisible = () => { if (portalUsable()) void loadPortal(token) }
    document.addEventListener('visibilitychange', refreshWhenVisible)
    window.addEventListener('online', refreshWhenVisible)
    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      window.removeEventListener('online', refreshWhenVisible)
    }
  }, [isLogin, token, loadPortal])

  const groupedMenu = useMemo(() => portal?.entries.reduce<Record<string, MenuEntry[]>>((groups, entry) => {
    ;(groups[entry.category || 'Menu'] ||= []).push(entry)
    return groups
  }, {}) || {}, [portal?.entries])

  const selectedItems = useMemo(() => Object.entries(quantities)
    .filter(([, quantity]) => quantity > 0)
    .map(([productId, quantity]) => ({ productId, quantity })), [quantities])

  // The menu poll replaces `portal` every 10s; the quote only needs to know
  // the menu finished loading, so depend on readiness — not the object — or
  // every poll would fire another quote request on slow connections.
  const portalReady = Boolean(portal)
  useEffect(() => {
    const requestId = ++quoteRequestId.current
    if (!token || !portalReady || !selectedItems.length) {
      setOrderQuote(null)
      setQuoteLoading(false)
      setQuoteError('')
      return
    }

    const controller = new AbortController()
    setOrderQuote(null)
    setQuoteLoading(true)
    setQuoteError('')
    const timer = window.setTimeout(() => {
      void waiterRequest('/quote', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderType, items: selectedItems }),
        signal: controller.signal,
      }).then((quote: WaiterOrderQuote) => {
        if (quoteRequestId.current === requestId) setOrderQuote(quote)
      }).catch(cause => {
        if (!controller.signal.aborted && quoteRequestId.current === requestId) {
          setQuoteError(cause instanceof Error ? cause.message : 'Could not calculate the current offer price.')
        }
      }).finally(() => {
        if (quoteRequestId.current === requestId) setQuoteLoading(false)
      })
    }, 200)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [token, portalReady, selectedItems, orderType])

  const groupedOrders = useMemo(() => {
    const timeZone = portal?.business.timezone || 'Africa/Kampala'
    const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    const labelFormatter = new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    const groups = new Map<string, WaiterOrder[]>()
    for (const order of orders) {
      const day = dateFormatter.format(new Date(order.createdAt))
      groups.set(day, [...(groups.get(day) || []), order])
    }
    return [...groups.entries()].sort(([dayA], [dayB]) => dayB.localeCompare(dayA)).map(([day, dayOrders]) => ({
      day,
      label: labelFormatter.format(new Date(`${day}T12:00:00.000Z`)),
      orders: dayOrders,
    }))
  }, [orders, portal?.business.timezone])

  function signOut() {
    activeTokenRef.current = ''
    sessionStorage.removeItem(SESSION_KEY)
    setToken('')
    setPortal(null)
    setOrders([])
    setHasMoreOrders(false)
    setLoadingOlderOrders(false)
    ordersInitialized.current = false
    navigate('/waiter/login', { replace: true })
  }

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const response = await fetch(buildApiUrl('/api/restaurant/waiter-session/login'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), pin }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not sign in.')
      activeTokenRef.current = data.token
      setPortal(null)
      setOrders([])
      setHasMoreOrders(false)
      setLoadingOlderOrders(false)
      ordersInitialized.current = false
      setOrderType('dine_in')
      setTableId('')
      setGuestCount(1)
      setInstructions('')
      setQuantities({})
      setOrderQuote(null)
      setQuoteError('')
      setStatusMessage('')
      sessionStorage.setItem(SESSION_KEY, data.token)
      setToken(data.token)
      setPin('')
      navigate('/waiter/orders', { replace: true })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not sign in.') }
    finally { setBusy(false) }
  }

  async function createOrder() {
    if (!token) return
    const items = selectedItems
    if (!items.length) { setError('Choose at least one menu item.'); return }
    setBusy(true)
    setError('')
    try {
      const created = await waiterRequest('/orders', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderType, tableId: orderType === 'dine_in' || portal?.barOnly ? tableId || null : null, guestCount, specialInstructions: instructions, items }) })
      if (activeTokenRef.current !== token) return
      setQuantities({})
      setOrderQuote(null)
      setInstructions('')
      setTableId('')
      setGuestCount(1)
      printStageReceipt(created as WaiterOrder, 'ordered')
      await loadPortal(token)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Order could not be saved.') }
    finally { setBusy(false) }
  }

  async function loadOlderOrders() {
    if (!token || !orders.length || !hasMoreOrders || loadingOlderOrders) return
    setLoadingOlderOrders(true)
    try {
      const cursor = orders[orders.length - 1].id
      const page = await waiterRequest(`/orders?limit=30&cursor=${encodeURIComponent(cursor)}`, token) as WaiterOrdersPage
      if (activeTokenRef.current !== token) return
      setOrders(current => activeTokenRef.current === token ? mergeWaiterOrders(current, page.orders || []) : current)
      setHasMoreOrders(activeTokenRef.current === token && Boolean(page.hasMore))
    } catch (cause) {
      if (activeTokenRef.current !== token) return
      setError(cause instanceof Error ? cause.message : 'Older receipts could not be loaded.')
    } finally { if (activeTokenRef.current === token) setLoadingOlderOrders(false) }
  }

  async function mergeTables() {
    if (!token || !primaryMergeId || mergeTableIds.length < 2) return
    setBusy(true)
    setError('')
    setStatusMessage('')
    try {
      await waiterRequest('/tables/merge', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableIds: mergeTableIds, primaryTableId: primaryMergeId }) })
      setMergeTableIds([])
      setPrimaryMergeId('')
      setStatusMessage('Tables joined. Their seating capacity is combined.')
      await loadPortal(token)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Tables could not be joined.') }
    finally { setBusy(false) }
  }

  async function unmergeTable(tableId: string) {
    if (!token) return
    setBusy(true)
    setError('')
    setStatusMessage('')
    try {
      await waiterRequest(`/tables/${tableId}/unmerge`, token, { method: 'POST' })
      setStatusMessage('Table separated.')
      await loadPortal(token)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Table could not be separated.') }
    finally { setBusy(false) }
  }

  function orderReceiptStage(order: WaiterOrder): ReceiptStage {
    if (order.status === 'completed' || order.paymentStatus === 'paid') return 'paid'
    if (order.status === 'served') return 'bill'
    return 'ordered'
  }

  function stageStatusText(order: WaiterOrder, stage: ReceiptStage) {
    if (stage === 'paid') return `Paid${order.paymentMethod ? ` · ${String(order.paymentMethod).replace(/_/g, ' ')}` : ''}`
    if (stage === 'bill') return 'Served · Unpaid — pay at cashier'
    return ({ pending: 'Ordered · Awaiting preparation', preparing: 'Preparing', ready: 'Ready for serving' } as Record<string, string>)[order.status] || 'Ordered'
  }

  function printStageReceipt(order: WaiterOrder, stage: ReceiptStage) {
    if (!portal) return
    const paid = stage === 'paid'
    const receiptNo = paid && order.saleReceiptNo ? order.saleReceiptNo : order.orderNo
    const receipt = buildReceiptPreviewFromData({
      receiptNo,
      business: portal.business,
      cashier: portal.waiter.name,
      servedBy: portal.waiter.name,
      createdAt: order.createdAt,
      paymentMethod: paid ? (order.paymentMethod || 'paid') : 'Unpaid',
      subtotal: order.subtotal,
      discount: order.discount,
      total: order.total,
      items: order.items.map(item => ({ id: item.id, name: item.product.name, quantity: item.quantity, price: item.price, total: item.total })),
    })
    receipt.documentTitle = stage === 'ordered' ? 'ORDER COPY' : stage === 'bill' ? 'UNPAID BILL' : 'PAID RECEIPT'
    receipt.cashierLabel = 'Waiter'
    receipt.amountLabel = stage === 'ordered' ? 'ORDER TOTAL' : stage === 'bill' ? 'AMOUNT DUE' : 'TOTAL PAID'
    receipt.additionalDetails = [
      { label: 'Order date & time', value: new Date(order.createdAt).toLocaleString('en-GB', {
        timeZone: portal.business.timezone || 'Africa/Kampala',
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
      }) },
      { label: 'Order type', value: order.orderType.replace('_', ' ') },
      ...(order.table?.name ? [{ label: 'Table', value: `${order.table.name}${order.guestCount ? ` · ${order.guestCount} guests` : ''}` }] : []),
      ...(order.specialInstructions ? [{ label: 'Instructions', value: order.specialInstructions }] : []),
      { label: 'Status', value: stageStatusText(order, stage) },
    ]
    printReceiptInBrowser(receipt, receiptNo)
  }

  function printOrder(order: WaiterOrder) {
    printStageReceipt(order, orderReceiptStage(order))
  }

  async function markServed(orderId: string) {
    if (!token) return
    setBusy(true)
    setError('')
    try {
      await waiterRequest(`/orders/${orderId}/served`, token, { method: 'POST' })
      if (activeTokenRef.current !== token) return
      const served = orders.find(order => order.id === orderId)
      if (served) printStageReceipt({ ...served, status: 'served' }, 'bill')
      await loadPortal(token)
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update order.') }
    finally { setBusy(false) }
  }

  if (!sessionReady) return <main className="grid min-h-screen place-items-center bg-background text-muted-foreground">Preparing waiter sign-in…</main>

  if (isLogin || !token) return <main className="grid min-h-screen place-items-center bg-muted/30 p-4 text-foreground">
    <Card className="w-full max-w-md shadow-lg">
      <CardHeader className="items-center text-center"><div className="mb-2 grid h-12 w-12 place-items-center rounded-lg bg-primary text-primary-foreground"><UtensilsCrossed className="h-6 w-6" /></div><CardTitle className="text-xl">Waiter sign-in</CardTitle><p className="text-sm text-muted-foreground">Sign in to your business order workspace.</p></CardHeader>
      <CardContent><form onSubmit={handleLogin} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="waiter-code">Server code</Label><Input id="waiter-code" autoComplete="username" maxLength={32} value={code} onChange={event => setCode(event.target.value)} placeholder="e.g. JS01" required /><p className="text-xs text-muted-foreground">New codes are four characters. Older codes continue to work.</p></div>
        <div className="space-y-2"><Label htmlFor="waiter-pin">Waiter PIN</Label><Input id="waiter-pin" type="password" inputMode="numeric" autoComplete="current-password" maxLength={8} value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="4–8 digits" required /></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || !sessionReady}>{busy ? 'Signing in…' : 'Sign in to orders'}</Button>
      </form></CardContent>
    </Card>
  </main>

  if (!portal) return <main className="grid min-h-screen place-items-center p-4"><div className="max-w-md text-center"><p role="alert" className="text-sm text-destructive">{error || 'Could not load waiter orders.'}</p><Button className="mt-4" onClick={() => void loadPortal(token)} disabled={busy}><RefreshCw className="mr-2 h-4 w-4" />Try again</Button><Button className="mt-4 ml-2" variant="outline" onClick={signOut}>Sign out</Button></div></main>

  return <main className="min-h-screen bg-muted/20 pb-10 text-foreground">
    <header className="sticky top-0 z-20 border-b bg-background/95 shadow-sm backdrop-blur"><div className="flex items-center justify-between gap-3 px-4 py-3"><div className="flex min-w-0 items-center gap-3">{portal.business.logo ? <img src={portal.business.logo} alt="" loading="lazy" decoding="async" className="h-9 w-9 rounded object-contain" /> : <div className="grid h-9 w-9 place-items-center rounded bg-primary text-primary-foreground"><UtensilsCrossed className="h-5 w-5" /></div>}<div className="min-w-0"><p className="truncate font-semibold">{portal.business.name}</p><p className="truncate text-xs text-muted-foreground">Waiter · {portal.waiter.name}</p></div></div><div className="flex shrink-0 gap-2"><Button variant="outline" size="icon" aria-label="Refresh orders" onClick={() => void loadPortal(token)} disabled={busy}><RefreshCw className="h-4 w-4" /></Button><Button variant="outline" size="sm" onClick={signOut}><LogOut className="mr-2 h-4 w-4" /><span className="hidden sm:inline">Sign out</span></Button></div></div></header>
    <div className="grid gap-6 px-4 py-5 lg:grid-cols-[1.15fr_.85fr] xl:px-6 2xl:px-10">
      <section className="space-y-4"><div><h1 className="text-xl font-semibold">Menu</h1></div>
        {portal.happyHourEnabled && <p className="rounded-md border border-emerald-700/25 bg-emerald-700/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">Offers apply automatically. For a bundle, mix items listed under the same offer to reach its target. Only that offer’s eligible items count; extra items remain at their regular or other offer price.</p>}
        {Object.entries(groupedMenu).map(([category, entries]) => <section key={category}><h2 className="mb-2 text-sm font-semibold text-muted-foreground">{category}</h2><div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">{entries.map(entry => <WaiterMenuCard key={entry.id} entry={entry} quantity={quantities[entry.productId] || 0} quotedItem={orderQuote?.items.find(item => item.productId === entry.productId)} onQuantityChange={quantity => setQuantities(current => ({ ...current, [entry.productId]: quantity }))} />)}</div></section>)}
        {!portal.entries.length && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No available menu items. Ask a manager to update the menu.</CardContent></Card>}
      </section>
      <section className="space-y-4 lg:sticky lg:top-[4.75rem] lg:flex lg:h-[calc(100vh-5.5rem)] lg:min-h-0 lg:flex-col">{portal.waiter.canManageTables && <Card className="lg:max-h-[24vh] lg:shrink-0 lg:overflow-y-auto"><CardHeader><CardTitle className="text-base">Floor tables</CardTitle></CardHeader><CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">Join clear tables for one party, or separate a group after service. Active orders must be completed or moved first.</p>
        <div className="grid gap-2 sm:grid-cols-2">{(portal.tableManagement || []).filter(table => !table.mergedTables.length && table.status === 'available' && !table.hasActiveOrders).map(table => <label key={table.id} className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-sm"><input type="checkbox" checked={mergeTableIds.includes(table.id)} onChange={event => { setMergeTableIds(current => event.target.checked ? [...current, table.id] : current.filter(id => id !== table.id)); if (!event.target.checked && primaryMergeId === table.id) setPrimaryMergeId('') }} /><span>{table.name} · {table.capacity} seats</span></label>)}</div>
        <div className="flex flex-wrap items-center gap-2"><Select value={primaryMergeId} onValueChange={setPrimaryMergeId}><SelectTrigger className="min-w-44 flex-1"><SelectValue placeholder="Choose primary table" /></SelectTrigger><SelectContent>{mergeTableIds.map(id => { const table = portal.tableManagement?.find(candidate => candidate.id === id); return table ? <SelectItem key={id} value={id}>{table.name} (keep as primary)</SelectItem> : null })}</SelectContent></Select><Button onClick={() => void mergeTables()} disabled={busy || mergeTableIds.length < 2 || !primaryMergeId}><Merge className="mr-2 h-4 w-4" />Join selected</Button></div>
        {(portal.tableManagement || []).flatMap(table => table.mergedTables.map(child => ({ parent: table, child }))).map(({ parent, child }) => <div key={child.id} className="flex items-center justify-between gap-3 border-t pt-3 text-sm"><span>{parent.name} + {child.name}</span><Button variant="outline" size="sm" disabled={busy || parent.hasActiveOrders} onClick={() => void unmergeTable(child.id)}><Split className="mr-2 h-4 w-4" />Separate</Button></div>)}
        {statusMessage && <p role="status" className="text-sm text-green-700">{statusMessage}</p>}{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </CardContent></Card>}<Card className="sticky top-[4.5rem] z-10 bg-background lg:static lg:shrink-0"><CardHeader><CardTitle className="text-base">New order</CardTitle></CardHeader><CardContent className="space-y-4">
        {portal.barOnly ? <div className="space-y-2"><Label>Bar table (optional)</Label><Select value={tableId || 'none'} onValueChange={value => setTableId(value === 'none' ? '' : value)}><SelectTrigger><SelectValue placeholder="No table / takeaway" /></SelectTrigger><SelectContent><SelectItem value="none">No table / takeaway</SelectItem>{portal.tables.map(table => <SelectItem key={table.id} value={table.id}>{table.name} · {table.seatedCount}/{table.capacity} seated, {table.remainingSeats} left</SelectItem>)}</SelectContent></Select></div> : <div className="space-y-2"><Label>Order type</Label><Select value={orderType} onValueChange={setOrderType}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{portal.tables.length > 0 && <SelectItem value="dine_in">Dine in</SelectItem>}<SelectItem value="takeaway">Takeaway</SelectItem><SelectItem value="delivery">Delivery</SelectItem></SelectContent></Select> {orderType === 'dine_in' && <Select value={tableId} onValueChange={setTableId}><SelectTrigger><SelectValue placeholder="Choose table" /></SelectTrigger><SelectContent>{portal.tables.map(table => <SelectItem key={table.id} value={table.id}>{table.name} · {table.seatedCount}/{table.capacity} seated, {table.remainingSeats} left</SelectItem>)}</SelectContent></Select>}</div>}
        {(tableId && (orderType === 'dine_in' || portal.barOnly)) && <div className="space-y-2"><Label htmlFor="waiter-guest-count">Guests at this table</Label><Input id="waiter-guest-count" type="number" min={1} max={100} step={1} value={guestCount} onChange={event => setGuestCount(Math.max(1, Number(event.target.value) || 1))} /><p className="text-xs text-muted-foreground">Seats available now: {portal.tables.find(table => table.id === tableId)?.remainingSeats ?? 0}. Capacity is checked when the order is sent.</p></div>}
        <div className="space-y-2"><Label>Order instructions</Label><Input value={instructions} maxLength={500} onChange={event => setInstructions(event.target.value)} placeholder="Optional notes for preparation" /></div>
        {selectedItems.length > 0 && <div className="space-y-2 border-t pt-3">{orderQuote?.items.map(item => <div key={item.productId} className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0">{item.quantity} × {item.productName}{item.promotionName && <Badge className="ml-2 bg-emerald-700 text-white">{item.promotionName}</Badge>}{Number(item.discount) > 0 && <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-300">Save {Number(item.discount).toLocaleString()} UGX</span>}</span><span className="shrink-0 text-right tabular-nums">{Number(item.discount) > 0 && <span className="mr-1 text-xs text-muted-foreground line-through">{(Number(item.price) * Number(item.quantity)).toLocaleString()}</span>}{Number(item.total).toLocaleString()} UGX</span></div>)}</div>}
        <div className="flex items-center justify-between border-t pt-3"><span className="text-sm text-muted-foreground">{quoteLoading ? 'Updating price…' : 'Estimated total'}</span><strong>{quoteLoading || !orderQuote ? '—' : `${Number(orderQuote.total).toLocaleString()} UGX`}</strong></div>
        {quoteError && <p role="alert" className="text-sm text-destructive">{quoteError}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}<Button className="w-full" disabled={busy || !portal.entries.length || (orderType === 'dine_in' && !tableId)} onClick={() => void createOrder()}>{busy ? 'Saving…' : 'Send order'}</Button>
      </CardContent></Card>
      <Card className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"><CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle className="text-base">Recent orders</CardTitle><Badge variant="secondary">{orders.length}{hasMoreOrders ? '+' : ''}</Badge></CardHeader><CardContent className="max-h-[55vh] space-y-3 overflow-y-auto overscroll-contain lg:max-h-none lg:min-h-0 lg:flex-1">{groupedOrders.map((group, groupIndex) => <details key={group.day} open={groupIndex === 0} className="group rounded-md border bg-background"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3 font-medium [&::-webkit-details-marker]:hidden"><span>{group.label}</span><Badge variant="outline">{group.orders.length}</Badge></summary><div className="space-y-3 border-t p-3">{group.orders.map(order => { const isBarOrder = order.items.length > 0 && order.items.every(item => item.station === 'bar'); const canServe = isBarOrder ? ['pending', 'preparing', 'ready'].includes(order.status) : order.status === 'ready'; return <article key={order.id} className="rounded-md border p-3"><div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{order.orderNo}</p><p className="text-xs capitalize text-muted-foreground">{order.orderType.replace('_', ' ')}{order.table?.name ? ` · ${order.table.name} · ${order.guestCount || 1} guests` : ''} · {new Date(order.createdAt).toLocaleString(undefined, { timeZone: portal.business.timezone || 'Africa/Kampala' })}</p></div><Badge variant={order.status === 'ready' ? 'default' : 'outline'}>{order.status}</Badge></div><ul className="my-2 space-y-1 text-sm">{order.items.map(item => <li key={item.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{item.quantity} × {item.product.name}{item.promotionName && <Badge className="ml-2 bg-emerald-700 text-white">{item.promotionName}</Badge>}</span><span className="shrink-0 tabular-nums">{Number(item.total).toLocaleString()}</span></li>)}</ul>{order.discount > 0 && <p className="text-right text-xs text-emerald-700">Promotion discount: {Number(order.discount).toLocaleString()} UGX</p>}<div className="flex items-center justify-between border-t pt-2"><strong>{Number(order.total).toLocaleString()} UGX</strong><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => printOrder(order)}><Printer className="mr-1 h-4 w-4" />{orderReceiptStage(order) === 'paid' ? 'Receipt' : orderReceiptStage(order) === 'bill' ? 'Bill' : 'Order'}</Button>{canServe && <Button size="sm" disabled={busy} onClick={() => void markServed(order.id)}>Serve order</Button>}</div></div></article>})}</div></details>)}{!orders.length && <p className="py-5 text-center text-sm text-muted-foreground">No orders yet.</p>}{hasMoreOrders && <Button variant="outline" className="w-full" disabled={loadingOlderOrders} onClick={() => void loadOlderOrders()}>{loadingOlderOrders ? 'Loading receipts…' : 'Load older receipts'}</Button>}</CardContent></Card></section>
    </div>
  </main>
}
