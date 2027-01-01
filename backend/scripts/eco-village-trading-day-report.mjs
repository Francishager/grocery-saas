// Trading-day report for a hospitality tenant (default: ECO VILLAGE BAR).
// Reconstructs served orders, paid vs unpaid waiter tabs, per-server totals,
// and per-product stock movement for one business day, then writes an .xlsx.
//
// Usage: node scripts/eco-village-trading-day-report.mjs [YYYY-MM-DD] [tenantNameFilter]
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import prisma from '../src/db.js'
import { businessTradingDateRange, businessDayKey, normalizeTradingHours } from '../src/utils/tradingHours.js'

const require = createRequire('C:/Users/DELL/CascadeProjects/grocery-saas/frontend/package.json')
const XLSX = require('xlsx')

const DAY = process.argv[2] || '2026-12-31'
const TENANT_FILTER = process.argv[3] || 'ECO VILLAGE'
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../exports')

const num = (v) => Number(v || 0)
const money = (v) => Math.round(num(v) * 100) / 100
const qtyOf = (item) => num(item.quantity) * num(item.conversionFactor || 1)
const fmtDate = (d) => d.toLocaleString('en-GB', { timeZone: 'Africa/Kampala', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

const tenant = await prisma.tenant.findFirst({
  where: { name: { contains: TENANT_FILTER, mode: 'insensitive' } },
  select: { id: true, name: true, timezone: true, tradingHours: true, currency: true },
})
if (!tenant) { console.error(`Tenant matching "${TENANT_FILTER}" not found.`); process.exit(1) }

const timeZone = tenant.timezone || 'Africa/Kampala'
const tradingHours = normalizeTradingHours(tenant.tradingHours)
const range = businessTradingDateRange(DAY, DAY, timeZone, tradingHours)
if (!range?.from || !range?.toExclusive) { console.error(`Could not resolve trading window for ${DAY}`); process.exit(1) }
const { from, toExclusive: to } = range
console.log(`Tenant: ${tenant.name}`)
console.log(`Trading day ${DAY} (${timeZone})`)
console.log(`Window: ${from.toISOString()} → ${to.toISOString()}  (${fmtDate(from)} → ${fmtDate(to)} EAT)`)
console.log(`Trading hours: ${JSON.stringify(tradingHours)}`)

// ---------- waiters / staff ----------
const waiters = await prisma.waiter.findMany({
  where: { tenantId: tenant.id },
  select: { id: true, name: true, code: true, isActive: true, userId: true, branchId: true },
})
const waiterById = new Map(waiters.map(w => [w.id, w]))
const users = await prisma.user.findMany({
  where: { tenantId: tenant.id },
  select: { id: true, fname: true, lname: true, email: true },
})
const userName = (u) => u ? ([u.fname, u.lname].filter(Boolean).join(' ') || u.email) : null
const userById = new Map(users.map(u => [u.id, u]))

// ---------- served orders in the window ----------
// Served time = stockDeductedAt (stock relieved at serve). Legacy rows missing
// the flag fall back to createdAt when already served/completed.
const candidateOrders = await prisma.restaurantOrder.findMany({
  where: {
    tenantId: tenant.id,
    OR: [
      { stockDeductedAt: { gte: from, lt: to } },
      { stockDeductedAt: null, status: { in: ['served', 'completed'] }, createdAt: { gte: from, lt: to } },
    ],
  },
  select: {
    id: true, orderNo: true, orderType: true, status: true, paymentStatus: true, paymentMethod: true,
    total: true, subtotal: true, discount: true, tipAmount: true, guestCount: true,
    createdAt: true, stockDeductedAt: true, waiterId: true, userId: true,
    table: { select: { name: true } },
    waiter: { select: { id: true, name: true, userId: true } },
    user: { select: { id: true, fname: true, lname: true, email: true } },
    items: { select: { id: true, productId: true, quantity: true, price: true, discount: true, total: true, station: true, product: { select: { id: true, name: true, sku: true, baseUnit: true } } } },
  },
  orderBy: { createdAt: 'asc' },
})
const servedOrders = candidateOrders.filter(o => o.status !== 'cancelled')
const orderIds = servedOrders.map(o => o.id)
const ordersWithSale = await prisma.restaurantOrder.findMany({
  where: { id: { in: orderIds } },
  select: { id: true, saleId: true },
})
const saleIdByOrder = new Map(ordersWithSale.map(o => [o.id, o.saleId]))
const linkedSaleIds = [...new Set(ordersWithSale.map(o => o.saleId).filter(Boolean))]
const linkedSales = linkedSaleIds.length ? await prisma.sale.findMany({
  where: { id: { in: linkedSaleIds } },
  select: { id: true, receiptNo: true, paymentMethod: true, status: true, total: true, amountPaid: true, userId: true, collectedById: true, servedBy: true, updatedAt: true, user: { select: { fname: true, lname: true, email: true } }, collectedBy: { select: { fname: true, lname: true, email: true } } },
}) : []
const saleById = new Map(linkedSales.map(s => [s.id, s]))

// True collection timestamps: every settlement posts a CashTransaction (type 'sale',
// reference = receiptNo) at the moment money is received — this is the cash-basis clock.
const receiptNos = [...new Set(linkedSales.map(s => s.receiptNo).filter(Boolean))]
const collectionTx = receiptNos.length ? await prisma.cashTransaction.findMany({
  where: { tenantId: tenant.id, type: 'sale', reference: { in: receiptNos } },
  select: { reference: true, createdAt: true, accountId: true, userId: true, amount: true },
  orderBy: { createdAt: 'asc' },
}) : []
const collectedAtByReceipt = new Map()
for (const tx of collectionTx) if (tx.reference && !collectedAtByReceipt.has(tx.reference)) collectedAtByReceipt.set(tx.reference, tx.createdAt)

// All order-linked sale ids tenant-wide (to exclude from POS stock math)
const allOrderSaleIds = new Set(
  (await prisma.restaurantOrder.findMany({ where: { tenantId: tenant.id, saleId: { not: null } }, select: { saleId: true } })).map(o => o.saleId)
)

// ---------- per-order classification ----------
const rows = []
for (const order of servedOrders) {
  const sale = saleIdByOrder.get(order.id) ? saleById.get(saleIdByOrder.get(order.id)) : null
  const waiter = order.waiter || (order.waiterId ? waiterById.get(order.waiterId) : null)
  const actorName = waiter?.name
    || userName(order.user)
    || userName(sale?.user)
    || (order.waiterId ? 'Former waiter' : null)
    || String(order.userId ? 'Staff' : 'Unassigned')
  const saleMethod = String(sale?.paymentMethod || order.paymentMethod || '').toLowerCase()
  const isPaid = order.paymentStatus === 'paid' || (sale && saleMethod !== 'waiter_due' && order.paymentStatus !== 'unpaid' && order.paymentStatus !== 'partial')
  const paidAmount = isPaid ? money(order.total) : money(sale?.amountPaid || 0)
  const dueAmount = money(Math.max(0, num(order.total) - paidAmount))
  const effectiveTime = order.stockDeductedAt || order.createdAt
  // When was the money actually received? Cash tx timestamp wins; fall back to sale update time.
  const settledAt = isPaid ? (collectedAtByReceipt.get(sale?.receiptNo) || sale?.updatedAt || null) : null
  const settledInWindow = settledAt ? settledAt < to : false
  rows.push({
    order, sale, waiterName: actorName, waiterId: waiter?.id || order.waiterId || null,
    isPaid, paidAmount, dueAmount, effectiveTime, settledAt, settledInWindow,
    itemsQty: order.items.reduce((s, i) => s + num(i.quantity), 0),
  })
}

// ---------- per-waiter aggregation ----------
const byWaiter = new Map()
for (const r of rows) {
  const key = r.waiterName
  const w = byWaiter.get(key) || { name: key, waiterId: r.waiterId, orders: 0, itemsQty: 0, servedValue: 0, paidOrders: 0, paidValue: 0, paidInWindow: 0, paidAfterClose: 0, unpaidOrders: 0, unpaidValue: 0, partialOrders: 0 }
  w.orders += 1
  w.itemsQty += r.itemsQty
  w.servedValue = money(w.servedValue + num(r.order.total))
  if (r.isPaid) {
    w.paidOrders += 1
    w.paidValue = money(w.paidValue + r.paidAmount)
    if (r.settledInWindow) w.paidInWindow = money(w.paidInWindow + r.paidAmount)
    else w.paidAfterClose = money(w.paidAfterClose + r.paidAmount)
  }
  else { w.unpaidOrders += 1; w.unpaidValue = money(w.unpaidValue + r.dueAmount); if (r.order.paymentStatus === 'partial' || r.paidAmount > 0) w.partialOrders += 1 }
  byWaiter.set(key, w)
}
const waiterRows = [...byWaiter.values()].sort((a, b) => b.servedValue - a.servedValue)
for (const w of waiters.filter(w => w.isActive && !byWaiter.has(w.name))) {
  waiterRows.push({ name: w.name, waiterId: w.id, orders: 0, itemsQty: 0, servedValue: 0, paidOrders: 0, paidValue: 0, paidInWindow: 0, paidAfterClose: 0, unpaidOrders: 0, unpaidValue: 0, partialOrders: 0 })
}

// ---------- Jessy Katimbo (cashier/collector — a staff user, not a waiter) ----------
const jessyUser = users.find(u => /jessy|katimbo/i.test(userName(u) || '')) || null
const jessyWaiter = waiters.find(w => /jessy|katimbo/i.test(w.name)) || null
const jessyName = userName(jessyUser) || jessyWaiter?.name || waiterRows.find(w => /jessy|katimbo/i.test(w.name))?.name || null
const jessyRow = jessyName ? byWaiter.get(jessyName) : null
const jessyLinkedUserId = jessyUser?.id || jessyWaiter?.userId || null

// Cash transactions recorded against Jessy (waiter till or staff user)
const jessyCashTx = jessyLinkedUserId || jessyWaiter ? await prisma.cashTransaction.findMany({
  where: {
    tenantId: tenant.id,
    createdAt: { gte: from, lt: to },
    OR: [
      ...(jessyWaiter ? [{ waiterId: jessyWaiter.id }] : []),
      ...(jessyLinkedUserId ? [{ userId: jessyLinkedUserId }] : []),
    ],
  },
  select: { id: true, type: true, amount: true, description: true, reference: true, createdAt: true, userId: true, waiterId: true, account: { select: { name: true, type: true } } },
  orderBy: { createdAt: 'asc' },
}) : []

// Every collected (non-unpaid-tab) sale in the window, grouped by who collected it
const collectedSales = await prisma.sale.findMany({
  where: { tenantId: tenant.id, createdAt: { gte: from, lt: to }, status: { notIn: ['cancelled', 'refunded'] }, paymentMethod: { not: 'waiter_due' } },
  select: { id: true, receiptNo: true, total: true, paymentMethod: true, createdAt: true, updatedAt: true, collectedById: true, userId: true, collectedBy: { select: { fname: true, lname: true, email: true } }, user: { select: { fname: true, lname: true, email: true } } },
})
const byCollector = new Map()
for (const s of collectedSales) {
  const collector = s.collectedBy || (s.collectedById ? userById.get(s.collectedById) : null) || s.user
  const name = userName(collector) || 'Unknown'
  const c = byCollector.get(name) || { name, sales: 0, total: 0, inWindow: 0, afterClose: 0, methods: {} }
  c.sales += 1
  c.total = money(c.total + num(s.total))
  const settledAt = collectedAtByReceipt.get(s.receiptNo) || s.updatedAt
  if (settledAt && settledAt < to) c.inWindow = money(c.inWindow + num(s.total))
  else c.afterClose = money(c.afterClose + num(s.total))
  c.methods[s.paymentMethod || 'unknown'] = money((c.methods[s.paymentMethod || 'unknown'] || 0) + num(s.total))
  byCollector.set(name, c)
}
const collectorRows = [...byCollector.values()].sort((a, b) => b.total - a.total)

const jessyCollectedSales = jessyLinkedUserId ? collectedSales.filter(s => s.collectedById === jessyLinkedUserId) : []

// ---------- unpaid tabs detail ----------
const unpaidRows = rows.filter(r => !r.isPaid || r.dueAmount > 0).map(r => ({
  orderNo: r.order.orderNo,
  servedAt: r.effectiveTime,
  waiter: r.waiterName,
  orderType: r.order.orderType,
  table: r.order.table?.name || '',
  guests: r.order.guestCount,
  status: r.order.status,
  paymentStatus: r.order.paymentStatus,
  saleReceipt: r.sale?.receiptNo || '',
  saleMethod: r.sale?.paymentMethod || r.order.paymentMethod || '',
  orderTotal: money(r.order.total),
  paidAmount: r.paidAmount,
  amountDue: r.dueAmount,
}))

// ---------- products: served qty + paid/unpaid value ----------
const productMap = new Map()
const productOf = (item) => item.product || {}
for (const r of rows) {
  for (const item of r.order.items) {
    const pid = item.productId
    const p = productMap.get(pid) || {
      productId: pid, name: productOf(item).name || 'Unknown', sku: productOf(item).sku || '', unit: productOf(item).baseUnit || '',
      servedQty: 0, paidQty: 0, unpaidQty: 0, paidValue: 0, unpaidValue: 0,
    }
    const lineValue = num(item.total)
    const lineQty = num(item.quantity)
    p.servedQty = money(p.servedQty + lineQty)
    if (r.isPaid) { p.paidQty = money(p.paidQty + lineQty); p.paidValue = money(p.paidValue + lineValue) }
    else { p.unpaidQty = money(p.unpaidQty + lineQty); p.unpaidValue = money(p.unpaidValue + lineValue) }
    productMap.set(pid, p)
  }
}
const touchedIds = [...productMap.keys()]
const products = touchedIds.length ? await prisma.product.findMany({
  where: { id: { in: touchedIds } },
  select: { id: true, name: true, sku: true, quantity: true, baseUnit: true, cost: true, minStock: true },
}) : []
const productById = new Map(products.map(p => [p.id, p]))

// ---------- stock movements in window ----------
const movements = new Map() // productId -> { out, inn }
const move = (pid, dir, qty) => {
  if (!pid || !(qty > 0)) return
  const m = movements.get(pid) || { out: 0, inn: 0 }
  if (dir === 'out') m.out += qty; else m.inn += qty
  movements.set(pid, m)
}

// restaurant orders served in window (stockDeductedAt in window)
for (const o of await prisma.restaurantOrder.findMany({
  where: { tenantId: tenant.id, stockDeductedAt: { gte: from, lt: to }, status: { not: 'cancelled' } },
  select: { items: { select: { productId: true, quantity: true } } },
})) for (const i of o.items) move(i.productId, 'out', num(i.quantity))

// POS / non-order sales created in window (exclude order-linked sales)
const posSales = await prisma.sale.findMany({
  where: { tenantId: tenant.id, createdAt: { gte: from, lt: to }, status: { notIn: ['cancelled', 'refunded'] } },
  select: { id: true, items: { select: { productId: true, quantity: true, conversionFactor: true } } },
})
for (const s of posSales) {
  if (allOrderSaleIds.has(s.id)) continue
  for (const i of s.items) move(i.productId, 'out', qtyOf(i))
}

// returns restock
for (const ret of await prisma.saleReturn.findMany({
  where: { tenantId: tenant.id, createdAt: { gte: from, lt: to }, status: 'completed' },
  select: { items: { select: { productId: true, quantity: true, conversionFactor: true } } },
})) for (const i of ret.items) move(i.productId, 'in', qtyOf(i))

// purchases received in window
for (const pur of await prisma.purchase.findMany({
  where: { tenantId: tenant.id, createdAt: { gte: from, lt: to } },
  select: { items: { select: { productId: true, quantity: true, conversionFactor: true } } },
})) for (const i of pur.items) move(i.productId, 'in', qtyOf(i))

// manual stock adjustments recorded in audit log
const auditLogs = await prisma.auditLog.findMany({
  where: { tenantId: tenant.id, createdAt: { gte: from, lt: to }, model: 'Product' },
  select: { recordId: true, changes: true },
})
for (const log of auditLogs) {
  const mv = log.changes?.stockMovement
  if (!mv || !log.recordId) continue
  const qty = num(mv.baseQuantity ?? mv.quantity)
  if (mv.type === 'stock_in') move(log.recordId, 'in', qty)
  else if (mv.type === 'stock_out') move(log.recordId, 'out', qty)
}

// stock transfers received in window (out of source, into destination product)
for (const tr of await prisma.stockTransfer.findMany({
  where: { tenantId: tenant.id, status: 'received', updatedAt: { gte: from, lt: to } },
  select: { items: { select: { productId: true, destinationProductId: true, quantity: true } } },
})) for (const i of tr.items) {
  move(i.productId, 'out', num(i.quantity))
  move(i.destinationProductId || i.productId, 'in', num(i.quantity))
}

// production completed in window (finished goods into stock)
try {
  for (const po of await prisma.productionOrder.findMany({
    where: { tenantId: tenant.id, status: 'completed', updatedAt: { gte: from, lt: to } },
    select: { productId: true, actualQuantity: true, quantity: true },
  })) move(po.productId, 'in', num(po.actualQuantity ?? po.quantity))
} catch { /* production module may be absent */ }

// ---------- product stock sheet ----------
const allProductIds = new Set([...productMap.keys(), ...movements.keys()])
const stockRows = [...allProductIds].map(pid => {
  const p = productById.get(pid) || {}
  const pm = productMap.get(pid) || { servedQty: 0, paidQty: 0, unpaidQty: 0, paidValue: 0, unpaidValue: 0 }
  const mv = movements.get(pid) || { out: 0, inn: 0 }
  const current = num(p.quantity)
  // opening = current + everything that left - everything that came in
  const opening = money(current + mv.out - mv.inn)
  const expectedClosing = money(opening - mv.out + mv.inn)
  const variance = money(expectedClosing - current)
  return {
    product: p.name || pm.name || pid,
    sku: p.sku || pm.sku || '',
    unit: p.baseUnit || pm.unit || '',
    openingStock: opening,
    servedQty: pm.servedQty,
    paidQty: pm.paidQty,
    unpaidQty: pm.unpaidQty,
    qtyOutOther: money(Math.max(0, mv.out - pm.servedQty)),
    qtyInOther: money(mv.inn),
    paidValue: pm.paidValue,
    unpaidValue: pm.unpaidValue,
    collectedVsStockNote: pm.unpaidQty > 0 ? 'Stock served but NOT fully collected' : (pm.servedQty > 0 ? 'Collected' : ''),
    currentStock: current,
    minStock: num(p.minStock),
    expectedClosing,
    variance,
    belowMin: current <= num(p.minStock),
  }
}).sort((a, b) => b.servedQty - a.servedQty || b.paidValue - a.paidValue)

// ---------- order detail ----------
const orderRows = rows.map(r => ({
  orderNo: r.order.orderNo,
  servedAt: r.effectiveTime,
  waiter: r.waiterName,
  orderType: r.order.orderType,
  table: r.order.table?.name || '',
  guests: r.order.guestCount,
  status: r.order.status,
  paymentStatus: r.order.paymentStatus,
  paymentMethod: r.order.paymentMethod || r.sale?.paymentMethod || '',
  saleReceipt: r.sale?.receiptNo || '',
  collectedBy: userName(r.sale?.collectedBy) || userName(r.sale?.user) || '',
  items: r.order.items.length,
  qty: r.itemsQty,
  total: money(r.order.total),
  paidAmount: r.paidAmount,
  amountDue: r.dueAmount,
  settledAt: r.settledAt,
  settledInWindow: r.settledInWindow,
}))

// ---------- summary ----------
const totalServed = money(rows.reduce((s, r) => s + num(r.order.total), 0))
const totalPaid = money(rows.reduce((s, r) => s + r.paidAmount, 0))
const totalPaidInWindow = money(rows.filter(r => r.isPaid && r.settledInWindow).reduce((s, r) => s + r.paidAmount, 0))
const totalPaidAfterClose = money(totalPaid - totalPaidInWindow)
const totalDue = money(rows.reduce((s, r) => s + r.dueAmount, 0))
const jessyCashOutTypes = new Set(['expense', 'refund', 'withdrawal'])
const jessyCashIn = money(jessyCashTx.filter(t => num(t.amount) > 0 && !jessyCashOutTypes.has(t.type)).reduce((s, t) => s + num(t.amount), 0))
const jessyCashOut = money(jessyCashTx.filter(t => num(t.amount) < 0 || jessyCashOutTypes.has(t.type)).reduce((s, t) => s + Math.abs(num(t.amount)), 0))
const jessySaleCollected = money(jessyCollectedSales.reduce((s, x) => s + num(x.total), 0))

const summaryRows = [
  ['Business', tenant.name],
  ['Trading day', DAY],
  ['Timezone', timeZone],
  ['Window (EAT)', `${fmtDate(from)} → ${fmtDate(to)}`],
  ['Trading hours', JSON.stringify(tradingHours)],
  [],
  ['Served orders', rows.length],
  ['Cancelled orders (excluded)', candidateOrders.length - servedOrders.length],
  ['Total served value', totalServed],
  ['Collected (paid, any time)', totalPaid],
  ['  of which cash received within trading window', totalPaidInWindow],
  ['  of which paid AFTER trading-day close (next day)', totalPaidAfterClose],
  ['Outstanding / unpaid', totalDue],
  ['Collection rate %', totalServed > 0 ? money((totalPaid / totalServed) * 100) : 0],
  [],
  ['Waiter/server', 'Orders', 'Items', 'Served value', 'Paid orders', 'Collected', 'In window', 'After close', 'Unpaid orders', 'Outstanding'],
  ...waiterRows.map(w => [w.name, w.orders, w.itemsQty, w.servedValue, w.paidOrders, w.paidValue, w.paidInWindow, w.paidAfterClose, w.unpaidOrders, w.unpaidValue]),
  ['TOTAL', rows.length, rows.reduce((s, r) => s + r.itemsQty, 0), totalServed,
    rows.filter(r => r.isPaid).length, totalPaid, totalPaidInWindow, totalPaidAfterClose, rows.filter(r => !r.isPaid || r.dueAmount > 0).length, totalDue],
  [],
  ['Collected by staff', 'Sales', 'Amount', 'Received in window', 'Received after close'],
  ...collectorRows.map(c => [c.name, c.sales, c.total, c.inWindow, c.afterClose]),
  [],
  [`${jessyName || 'Jessy Katimbo'} — detail`],
  ['Tabs served by Jessy', jessyRow?.orders || 0],
  ['Value of Jessy\'s served tabs', jessyRow?.servedValue || 0],
  ['Collected on Jessy\'s tabs (paid)', jessyRow?.paidValue || 0],
  ['Still unpaid on Jessy\'s tabs', jessyRow?.unpaidValue || 0],
  ['Collected on tabs where Jessy was collector', jessyCollectedSales.length ? money(jessyCollectedSales.reduce((s, x) => s + num(x.total), 0)) : jessySaleCollected],
  ['  received within trading window', jessyCollectedSales.length ? money(jessyCollectedSales.filter(s => { const st = collectedAtByReceipt.get(s.receiptNo) || s.updatedAt; return st && st < to }).reduce((s, x) => s + num(x.total), 0)) : ''],
  ['  received after trading-day close', jessyCollectedSales.length ? money(jessyCollectedSales.filter(s => { const st = collectedAtByReceipt.get(s.receiptNo) || s.updatedAt; return !(st && st < to) }).reduce((s, x) => s + num(x.total), 0)) : ''],
  ['Cash into Jessy\'s till (window)', jessyCashIn],
  ['Cash out of Jessy\'s till (window)', jessyCashOut],
  ['Jessy staff account', jessyUser ? `${userName(jessyUser)} (${jessyUser.email})` : 'not found'],
]

// ---------- write workbook ----------
mkdirSync(OUT_DIR, { recursive: true })
const wb = XLSX.utils.book_new()
const addSheet = (name, aoa) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name)

addSheet('Summary', summaryRows)
addSheet('Collected By', [
  ['Collected By', 'Receipts', 'Total Collected', 'Received In Window', 'Received After Close', 'Payment Methods'],
  ...collectorRows.map(c => [c.name, c.sales, c.total, c.inWindow, c.afterClose, Object.entries(c.methods).map(([m, v]) => `${m}: ${v}`).join(', ')]),
])
addSheet('By Waiter', [
  ['Waiter / Server', 'Orders Served', 'Items Qty', 'Served Value', 'Paid Orders', 'Collected', 'In Window', 'After Close', 'Partial', 'Unpaid Orders', 'Outstanding (Unpaid)', 'Collection %'],
  ...waiterRows.map(w => [w.name, w.orders, w.itemsQty, w.servedValue, w.paidOrders, w.paidValue, w.paidInWindow, w.paidAfterClose, w.partialOrders, w.unpaidOrders, w.unpaidValue, w.servedValue > 0 ? money((w.paidValue / w.servedValue) * 100) : 0]),
])
addSheet('Unpaid Tabs', [
  ['Order No', 'Served At (EAT)', 'Waiter', 'Type', 'Table', 'Guests', 'Order Status', 'Payment Status', 'Sale Receipt', 'Sale Method', 'Order Total', 'Paid', 'Amount Due'],
  ...unpaidRows.map(r => [r.orderNo, fmtDate(r.servedAt), r.waiter, r.orderType, r.table, r.guests, r.status, r.paymentStatus, r.saleReceipt, r.saleMethod, r.orderTotal, r.paidAmount, r.amountDue]),
])
addSheet('Products & Stock', [
  ['Product', 'SKU', 'Unit', 'Opening Stock (est.)', 'Served Qty', 'Paid Qty', 'Unpaid Qty', 'Other Stock Out', 'Stock In (returns/purch/adj)', 'Paid Value', 'Unpaid Value', 'Stock vs Collection', 'Current Stock', 'Min Stock', 'Expected Closing', 'Variance', 'Below Min'],
  ...stockRows.map(r => [r.product, r.sku, r.unit, r.openingStock, r.servedQty, r.paidQty, r.unpaidQty, r.qtyOutOther, r.qtyInOther, r.paidValue, r.unpaidValue, r.collectedVsStockNote, r.currentStock, r.minStock, r.expectedClosing, r.variance, r.belowMin ? 'YES' : '']),
])
addSheet('Orders', [
  ['Order No', 'Served At (EAT)', 'Waiter', 'Type', 'Table', 'Guests', 'Status', 'Payment', 'Method', 'Sale Receipt', 'Collected By', 'Items', 'Qty', 'Total', 'Paid', 'Amount Due', 'Settled At (EAT)', 'Settled In Trading Day'],
  ...orderRows.map(r => [r.orderNo, fmtDate(r.servedAt), r.waiter, r.orderType, r.table, r.guests, r.status, r.paymentStatus, r.paymentMethod, r.saleReceipt, r.collectedBy, r.items, r.qty, r.total, r.paidAmount, r.amountDue, r.settledAt ? fmtDate(r.settledAt) : '', r.settledAt ? (r.settledInWindow ? 'yes' : 'NO - next day') : '']),
])
if (jessyCashTx.length) {
  addSheet('Jessy Cash Tx', [
    ['Time (EAT)', 'Type', 'Account', 'Amount', 'Description', 'Reference'],
    ...jessyCashTx.map(t => [fmtDate(t.createdAt), t.type, t.account ? `${t.account.name} (${t.account.type})` : '', num(t.amount), t.description || '', t.reference || '']),
  ])
}

let file = path.join(OUT_DIR, `eco-village-bar-${DAY}.xlsx`)
try {
  XLSX.writeFile(wb, file)
} catch (err) {
  if (err?.code !== 'EBUSY') throw err
  file = path.join(OUT_DIR, `eco-village-bar-${DAY}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.xlsx`)
  XLSX.writeFile(wb, file)
  console.log('(target file was locked — wrote alternate filename)')
}
console.log(`\nWrote ${file}`)
console.log(`Served orders: ${rows.length} | served value ${totalServed} | collected ${totalPaid} | outstanding ${totalDue}`)
console.log(`Waiters: ${waiterRows.length}`)
for (const w of waiterRows) console.log(`  ${w.name}: ${w.orders} orders, ${w.servedValue} served, ${w.paidValue} paid, ${w.unpaidValue} unpaid`)
if (jessyRow) console.log(`Jessy: served ${jessyRow.servedValue}, paid ${jessyRow.paidValue}, unpaid ${jessyRow.unpaidValue}, till cash in ${jessyCashIn}`)
await prisma.$disconnect()
