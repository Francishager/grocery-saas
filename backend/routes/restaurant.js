import express from 'express'
import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../src/db.js'
import { authenticateToken, requireAnyPermission, requirePermission, loadUserPermissions, canUseTransactionAccountForPayment } from '../middleware/auth.js'
import { getTenantFeatures, hasFeatureAccess, requireFeature } from '../middleware/featureCheck.js'
import { handleBranchError, resolveBranchScope, scopedWhere } from '../src/utils/branchAccess.js'
import { ALL_PERMISSION_KEYS, resolveEffectivePermissions, userHasReportAccess } from '../src/utils/permissions.js'
import multer from 'multer'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { deleteCloudinaryAsset, safeCloudinaryId, uploadBufferToCloudinary } from '../src/utils/cloudinaryUpload.js'
import { getJwtSecret } from '../src/utils/jwtSecret.js'
import { createRateLimiter } from '../src/middleware/rateLimit.js'
import { requireTransactionQuota } from '../middleware/transactionQuota.js'
import { ensureTransactionAccounts, syncLinkedTransactionAccountBalance, linkedCashAccountId } from '../src/utils/accountingSync.js'
import { cashSaleRecognitionLines, getReceivablesAccountingConfig, postReceivablesJournal, reverseReceivablesJournal } from '../src/services/receivablesAccountingService.js'
import { attachMenuStockAvailability, deductRestaurantOrderInventory } from '../src/services/restaurantOrderInventoryService.js'
import { createTenantNotification, notifyOwnerOfSale } from '../src/utils/notifications.js'
import { summarizeBarOrders } from '../src/utils/barReportSummary.js'
import { annotateHappyHourEntries, applyHappyHourToItems, loadActiveHappyHourRules } from '../src/utils/happyHourPricing.js'
import { businessTradingDateRange, businessDayKey, normalizeTradingHours } from '../src/utils/tradingHours.js'
import { auditLog } from '../src/utils/audit.js'

const router = express.Router()
const ACTIVE_TABLE_ORDER_STATUSES = ['pending', 'preparing', 'ready', 'served']

// Menu entries saved while viewing "All branches" keep branchId NULL — they are
// business-wide items and must be visible to every branch and branch-scoped waiter.
const menuEntryScopeWhere = (scope, extra = {}) => ({
  ...extra,
  tenantId: scope.tenantId,
  ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}),
})

// Orders taken by business-wide waiters or while "All branches" is selected keep
// branchId NULL — they are unattributed and must stay visible to every branch,
// matching how ensureSameBranch already treats NULL-branch records.
const orderScopeWhere = (scope, extra = {}) => {
  const { OR: extraOr, ...rest } = extra
  const conditions = []
  if (scope.branchId) conditions.push({ OR: [{ branchId: scope.branchId }, { branchId: null }] })
  if (extraOr) conditions.push({ OR: extraOr })
  return { ...rest, tenantId: scope.tenantId, ...(conditions.length ? { AND: conditions } : {}) }
}

function seatedGuestCount(orders = []) {
  return orders.reduce((total, order) => total + Math.max(0, Number(order.guestCount) || 0), 0)
}

function tableOccupancyStatus(table, orders = []) {
  const guests = seatedGuestCount(orders)
  if (guests > 0) return guests >= Number(table.capacity || 0) ? 'occupied' : 'available'
  return table.status === 'occupied' ? 'available' : table.status
}

async function lockAndCheckTable(tx, { tableId, tenantId, branchId, guestCount, excludeOrderId = null }) {
  const rows = await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId} AND "tenantId" = ${tenantId} FOR UPDATE`
  if (!rows.length) throw Object.assign(new Error('Table not found.'), { statusCode: 404 })
  const table = await tx.restaurantTable.findFirst({ where: { id: tableId, tenantId, branchId, isActive: true } })
  if (!table) throw Object.assign(new Error('This table is unavailable in the selected branch.'), { statusCode: 409 })
  if (table.mergedWith) throw Object.assign(new Error('Choose the primary table for a merged seating group.'), { statusCode: 409 })
  if (table.status === 'reserved' || table.status === 'cleaning') throw Object.assign(new Error('This table is reserved or being cleaned. Choose another table.'), { statusCode: 409 })
  const mergedTables = await tx.restaurantTable.findMany({ where: { tenantId, branchId, mergedWith: table.id, isActive: true }, select: { id: true, capacity: true } })
  for (const mergedTable of mergedTables.sort((a, b) => a.id.localeCompare(b.id))) {
    await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${mergedTable.id} AND "tenantId" = ${tenantId} FOR UPDATE`
  }
  const groupIds = [table.id, ...mergedTables.map(mergedTable => mergedTable.id)]
  const groupCapacity = table.capacity + mergedTables.reduce((sum, mergedTable) => sum + mergedTable.capacity, 0)
  const occupancy = await tx.restaurantOrder.aggregate({
    where: { tableId: { in: groupIds }, tenantId, status: { in: ACTIVE_TABLE_ORDER_STATUSES }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) },
    _sum: { guestCount: true },
  })
  const alreadySeated = Number(occupancy._sum.guestCount || 0)
  if (alreadySeated + guestCount > groupCapacity) {
    throw Object.assign(new Error(`This seating group has ${Math.max(0, groupCapacity - alreadySeated)} seat(s) remaining.`), { statusCode: 409, code: 'TABLE_CAPACITY_EXCEEDED' })
  }
  return { table, groupIds, groupCapacity, seatedCount: alreadySeated + guestCount }
}

async function updateTableAfterOrderChange(tx, tableId, tenantId, branchId, emptyStatus = 'cleaning') {
  if (!tableId) return
  const table = await tx.restaurantTable.findFirst({ where: { id: tableId, tenantId, branchId } })
  if (!table) return
  const primary = table.mergedWith
    ? await tx.restaurantTable.findFirst({ where: { id: table.mergedWith, tenantId, branchId } })
    : table
  if (!primary) return
  const mergedTables = await tx.restaurantTable.findMany({ where: { tenantId, branchId, mergedWith: primary.id, isActive: true }, select: { id: true, capacity: true } })
  const groupIds = [primary.id, ...mergedTables.map(mergedTable => mergedTable.id)]
  const orders = await tx.restaurantOrder.findMany({
    where: { tableId: { in: groupIds }, tenantId, ...(branchId ? { OR: [{ branchId }, { branchId: null }] } : {}), status: { in: ACTIVE_TABLE_ORDER_STATUSES } },
    select: { guestCount: true },
  })
  const groupCapacity = primary.capacity + mergedTables.reduce((sum, mergedTable) => sum + mergedTable.capacity, 0)
  const seatedCount = seatedGuestCount(orders)
  const status = orders.length ? (seatedCount >= groupCapacity ? 'occupied' : 'available') : emptyStatus
  await tx.restaurantTable.updateMany({ where: { id: primary.id, tenantId, branchId }, data: { status } })
  if (mergedTables.length) await tx.restaurantTable.updateMany({ where: { tenantId, branchId, id: { in: mergedTables.map(mergedTable => mergedTable.id) } }, data: { status: 'occupied' } })
}

const HR_WAITER_LINK_PERMISSIONS = ['canViewHR', 'canCreateHREmployee', 'canEditHREmployee']
function validHappyHourRule(rule) {
  const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))
  const start = validTime(rule.startTime)
  const end = validTime(rule.endTime)
  const promoType = rule.promoType || (rule.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
  const value = Number(promoType === 'percent_off' ? (rule.discountPercent ?? rule.discountValue) : rule.discountValue)
  const minQuantity = Number(rule.minQuantity ?? 1)
  const eligibleProductIds = Array.isArray(rule.eligibleProductIds) ? [...new Set(rule.eligibleProductIds.filter(id => typeof id === 'string' && id.trim()))] : []
  const days = String(rule.daysOfWeek || '').trim()
  const validDays = !days || days.split(',').every(day => /^[0-6]$/.test(day.trim()))
  const validValue = promoType === 'percent_off'
    ? Number.isFinite(value) && value > 0 && value <= 100
    : promoType === 'fixed_off'
      ? Number.isFinite(value) && value > 0
      : promoType === 'price_override'
        ? Number.isFinite(Number(rule.promoPrice)) && Number(rule.promoPrice) >= 0
        : promoType === 'bulk_price'
          ? Number.isFinite(Number(rule.bundleSize)) && Number(rule.bundleSize) > 0 && (rule.productId || eligibleProductIds.length || Number.isInteger(Number(rule.bundleSize))) && Number.isFinite(Number(rule.bundlePrice)) && Number(rule.bundlePrice) >= 0
          : false
  const validDate = value => !value || Number.isFinite(new Date(value).getTime())
  const validDateInput = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) &&
    Number.isFinite(new Date(`${value}T00:00:00.000Z`).getTime()) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  const datesInOrder = !rule.startDate || !rule.endDate || new Date(rule.startDate) <= new Date(rule.endDate)
  const slots = rule.scheduleSlots
  const validSlots = Array.isArray(slots) && slots.length > 0 && slots.length <= 24 && slots.every(slot => {
    if (!validTime(slot?.startTime) || !validTime(slot?.endTime)) return false
    if (slot.mode === 'date') return validDateInput(slot.date)
    if (!['daily', 'weekly'].includes(slot.mode)) return false
    const slotDays = String(slot.daysOfWeek || '').trim()
    const slotDaysValid = slot.mode !== 'weekly' || (slotDays && slotDays.split(',').every(day => /^[0-6]$/.test(day.trim())))
    const slotDatesValid = (!slot.startDate || validDateInput(slot.startDate)) && (!slot.endDate || validDateInput(slot.endDate)) &&
      (!slot.startDate || !slot.endDate || new Date(slot.startDate) <= new Date(slot.endDate))
    return slotDaysValid && slotDatesValid
  })
  const scheduleValid = Array.isArray(slots) ? validSlots : (start && end && validDays && validDate(rule.startDate) && validDate(rule.endDate) && datesInOrder)
  return Boolean(String(rule.name || '').trim() && scheduleValid && validValue &&
    Number.isFinite(minQuantity) && minQuantity > 0 && validDate(rule.startDate) && validDate(rule.endDate) && datesInOrder)
}
function requireModuleFeature(restaurantFeature, barFeature = restaurantFeature) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: 'Authentication required' })
    if (['saas_admin', 'platform_admin', 'super_admin'].includes(req.user.role) || req.user.isPlatformUser) return next()
    const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id
    if (!tenantId) return res.status(403).json({ message: 'Tenant access required', code: 'TENANT_REQUIRED' })
    try {
      const features = req.tenantFeatures || await getTenantFeatures(tenantId)
      const requestedModule = String(req.headers['x-jibusales-module'] || req.query?.module || '').toLowerCase()
      const expectedFeature = requestedModule === 'bar' ? barFeature : restaurantFeature
      if (!hasFeatureAccess(features, expectedFeature)) {
        return res.status(403).json({ message: 'This feature is not available on your current subscription plan.', code: 'FEATURE_NOT_ENABLED', feature: expectedFeature })
      }
      req.tenantFeatures = features
      next()
    } catch (error) {
      console.error('Restaurant/Bar feature check error:', error)
      res.status(500).json({ message: 'Failed to verify feature access' })
    }
  }
}

async function buildWaiterOrderQuote({ tenant, waiter, features, items, barOnly, orderType }) {
  const productIds = [...new Set(items.map(item => String(item.productId)))]
  const menuBranchFilter = waiter.branchId
    ? { OR: [{ branchId: waiter.branchId }, { branchId: null }] }
    : {}
  const menuEntries = await prisma.restaurantMenuEntry.findMany({
    where: { tenantId: tenant.id, ...menuBranchFilter, productId: { in: productIds }, isAvailable: true, product: { isActive: true } },
    select: { productId: true, price: true, station: true, product: { select: { name: true, baseUnit: true, contentsUnit: true, contentsPerBaseUnit: true, units: { select: { unitName: true, conversionFactor: true } } } } },
  })
  const menu = new Map(menuEntries.map(entry => [entry.productId, entry]))
  if (menu.size !== productIds.length || (barOnly && menuEntries.some(entry => entry.station !== 'bar')) || (orderType === 'bar' && menuEntries.some(entry => entry.station !== 'bar'))) {
    return { error: 'One or more selected items are unavailable for this service.', status: 400 }
  }
  const baseOrderItems = items.map(item => {
    const entry = menu.get(String(item.productId))
    const quantity = Number(item.quantity)
    const total = Number(entry.price) * quantity
    return { productId: entry.productId, quantity, price: Number(entry.price), discount: 0, total, station: entry.station, specialInstructions: String(item.specialInstructions || '').trim().slice(0, 250) || null, promotionId: typeof item.promotionId === 'string' && item.promotionId.trim() ? item.promotionId.trim().slice(0, 64) : null }
  })
  const hasBarItems = menuEntries.some(entry => entry.station === 'bar')
  const happyHourFeature = hasBarItems && hasFeatureAccess(features, 'bar.happy_hour') ? 'bar.happy_hour' : 'restaurant.happy_hour'
  const happyHourRules = hasFeatureAccess(features, happyHourFeature)
    ? await loadActiveHappyHourRules(prisma, { tenantId: tenant.id, branchId: waiter.branchId, timezone: tenant.timezone })
    : []
  const orderItems = applyHappyHourToItems(baseOrderItems, happyHourRules, new Map(menuEntries.map(entry => [entry.productId, entry.product])))
  const subtotal = baseOrderItems.reduce((sum, item) => sum + item.total, 0)
  const total = orderItems.reduce((sum, item) => sum + item.total, 0)
  const discount = orderItems.reduce((sum, item) => sum + item.discount, 0)
  return {
    subtotal,
    total,
    discount,
    items: orderItems.map(item => ({ ...item, productName: menu.get(item.productId)?.product.name || 'Menu item' })),
    orderItems,
  }
}
function isBarModuleRequest(req) {
  return String(req.headers['x-jibusales-module'] || req.query?.module || '').toLowerCase() === 'bar'
}
// Hospitality reports are a separate SaaS-admin-controlled entitlement on top of
// the restaurant/bar modules: restaurant.reports or bar.reports grants access.
function requireHospitalityReportFeature(req, res, next) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' })
  if (['saas_admin', 'platform_admin', 'super_admin'].includes(req.user.role) || req.user.isPlatformUser) return next()
  const run = async () => {
    const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id
    if (!tenantId) return res.status(403).json({ message: 'Tenant access required', code: 'TENANT_REQUIRED' })
    const features = req.tenantFeatures || await getTenantFeatures(tenantId)
    if (!hasFeatureAccess(features, 'restaurant.reports') && !hasFeatureAccess(features, 'bar.reports')) {
      return res.status(403).json({ message: 'Hospitality reports are not available on your current subscription plan.', code: 'FEATURE_NOT_ENABLED', feature: 'restaurant.reports' })
    }
    req.tenantFeatures = features
    next()
  }
  run().catch(error => {
    console.error('Hospitality reports feature check error:', error)
    res.status(500).json({ message: 'Failed to verify feature access' })
  })
}
// Granular hospitality report permissions mirror the Reports page: each
// reportId maps to a canViewReport* key, and response sections are filtered to
// the reports the user is actually allowed to see.
const HOSPITALITY_REPORT_IDS = new Set([
  'hospitalitySalesSummary', 'hospitalityByOrderType', 'hospitalityPaymentMethods',
  'hospitalityTopItems', 'hospitalityOrdersByWaiter', 'hospitalityWaiterSummary',
])
const HOSPITALITY_SALES_SECTIONS = [
  ['summary', 'hospitalitySalesSummary'], ['byDay', 'hospitalitySalesSummary'],
  ['byOrderType', 'hospitalityByOrderType'],
  ['byPaymentStatus', 'hospitalityPaymentMethods'], ['byPaymentMethod', 'hospitalityPaymentMethods'],
  ['topItems', 'hospitalityTopItems'],
]
function requireHospitalityReportPermission(req, res, next) {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' })
  if (['saas_admin', 'platform_admin', 'super_admin'].includes(req.user.role) || req.user.isPlatformUser) {
    req.hospitalityReportAccess = null
    return next()
  }
  const reportId = String(req.query.reportId || '').trim()
  if (reportId && !HOSPITALITY_REPORT_IDS.has(reportId)) {
    return res.status(400).json({ error: 'Unknown hospitality report.', required: 'valid reportId' })
  }
  const candidates = reportId ? [reportId] : [...HOSPITALITY_REPORT_IDS]
  prisma.userPermission.findUnique({ where: { userId: req.user.id } })
    .then((record) => {
      const allowed = candidates.filter((id) => userHasReportAccess(id, req.user.permissions, record))
      if (!allowed.length) {
        const requiredId = candidates[0] || 'hospitalitySalesSummary'
        return res.status(403).json({ error: 'Permission denied', required: `canViewReport${requiredId[0].toUpperCase()}${requiredId.slice(1)}` })
      }
      req.hospitalityReportAccess = new Set(allowed)
      next()
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permission' }))
}
function filterHospitalitySections(payload, sections, access) {
  if (!access) return payload
  const filtered = {}
  for (const [key, reportId] of sections) {
    const ids = Array.isArray(reportId) ? reportId : [reportId]
    if (ids.some(id => access.has(id))) filtered[key] = payload[key]
  }
  return filtered
}
function requireRestaurantOrBarPermission(restaurantPermissions, barPermissions) {
  return (req, res, next) => requireAnyPermission(isBarModuleRequest(req) ? barPermissions : restaurantPermissions)(req, res, next)
}
function hasBarOnlyAccess(req) {
  if (isBarModuleRequest(req)) return true
  const features = req.tenantFeatures || new Set()
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : []
  return hasFeatureAccess(features, 'bar') && (
    !hasFeatureAccess(features, 'restaurant') ||
    !hasFeatureAccess(features, 'restaurant.orders') ||
    (!permissions.includes('*') && !permissions.includes('canViewRestaurant'))
  )
}
function hasBarPaymentCollectionOnlyAccess(req) {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : []
  const editPermission = isBarModuleRequest(req) ? 'canEditBarOrders' : 'canEditRestaurant'
  return permissions.includes('canCollectBarPayments') && !permissions.includes('*') &&
    !permissions.includes(editPermission)
}
const waiterPinLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 6,
  keyGenerator: req => `${req.user?.id || 'unknown'}:${req.params.id || 'unknown'}:${req.ip || 'unknown'}`,
})
const waiterLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: req => `${String(req.body?.code || '').trim().toLowerCase()}:${req.ip || 'unknown'}`,
})

async function ensureWaiterDueAccount(tx, tenantId) {
  const marker = 'JibuSales system accounting role: barWaiterOrderReceivableAccountId'
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bar-waiter-due:${tenantId}`}))`
  const account = await tx.account.findFirst({ where: { tenantId, description: { contains: marker } }, include: { _count: { select: { children: true } } } })
  if (account) {
    if (!account.isActive || account.type !== 'asset' || account.parentId || account._count.children || linkedCashAccountId(account)) {
      throw Object.assign(new Error('The system-managed waiter order receivable account is not a valid postable asset account.'), { statusCode: 409 })
    }
    return account
  }
  const accounts = await tx.account.findMany({ where: { tenantId }, select: { code: true } })
  const usedCodes = new Set(accounts.map(row => row.code))
  const baseCode = 'SYS-BAR-WAITER-DUE'
  let code = baseCode
  for (let suffix = 1; usedCodes.has(code); suffix += 1) code = `${baseCode}-${suffix}`
  return tx.account.create({ data: {
    tenantId,
    code,
    name: 'Bar Waiter Order Receivable (JibuSales)',
    type: 'asset',
    subType: 'current_asset',
    isActive: true,
    isSystemManaged: true,
    description: marker,
  } })
}

async function notifyOrderServed({ tenantId, order, actorName = null }) {
  try {
    const [owner, tenant] = await Promise.all([
      prisma.user.findFirst({ where: { tenantId, role: 'owner' }, select: { id: true } }),
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { currency: true } }),
    ])
    if (!owner || !order) return
    const currency = tenant?.currency || 'UGX'
    const total = `${currency} ${Number(order.total || 0).toLocaleString('en-US')}`
    await createTenantNotification({
      tenantId,
      userId: owner.id,
      title: 'Order served',
      message: `${order.orderNo || 'Order'} was marked served${order.table?.name ? ` at table ${order.table.name}` : ''}${actorName ? ` by ${actorName}` : ''}. Order total ${total}.`,
      type: 'success',
      metadata: { orderId: order.id, orderNo: order.orderNo, orderType: order.orderType },
    })
  } catch (error) {
    console.error('Order served notification failed:', error)
  }
}

async function notifyRestaurantSale({ tenantId, sale, user = null }) {
  try {
    if (!sale?.id) return
    const fullSale = await prisma.sale.findUnique({
      where: { id: sale.id },
      include: { items: { include: { product: { select: { name: true } } } }, branch: { select: { name: true } } },
    })
    if (!fullSale) return
    await notifyOwnerOfSale({
      tenantId,
      sale: fullSale,
      user: user ? { id: user.id } : null,
      itemDetails: (fullSale.items || []).map(item => ({ name: item.product?.name || 'Item', price: item.price })),
      branchName: fullSale.branch?.name || null,
    })
  } catch (error) {
    console.error('Restaurant sale notification failed:', error)
  }
}

async function recordRestaurantSaleCollection(tx, req, { tenantId, branchId, sale, paymentMethod, cashAccountId, waiterId = null, allowAssignedPaymentCollection = false, settleWaiterDue = false, settlementTipAmount = 0 }) {
  if (waiterId && !cashAccountId) {
    throw Object.assign(new Error('Assign an active transaction account to this waiter before they collect a bill.'), { statusCode: 409, code: 'WAITER_COLLECTION_ACCOUNT_REQUIRED' })
  }
  const selectedCashAccountId = waiterId ? cashAccountId : (cashAccountId || req.userCashAccountId || req.user?.cashAccountId)
  if (!selectedCashAccountId) throw Object.assign(new Error('Assign an active transaction account to the cashier or waiter before collecting this bill.'), { statusCode: 409, code: 'COLLECTION_ACCOUNT_REQUIRED' })
  if (paymentMethod === 'wallet') {
    throw Object.assign(new Error('Customer wallet payment is not available from restaurant checkout yet. Choose a supported payment method.'), { statusCode: 400, code: 'WALLET_CHECKOUT_UNAVAILABLE' })
  }

  const cashAccount = await tx.cashAccount.findFirst({ where: { id: selectedCashAccountId, tenantId, isActive: true } })
  if (!cashAccount) throw Object.assign(new Error('Your assigned transaction account is unavailable. Ask an administrator to assign an active account.'), { statusCode: 409 })
  if (cashAccount.branchId && branchId && cashAccount.branchId !== branchId) {
    throw Object.assign(new Error('The assigned transaction account belongs to another branch.'), { statusCode: 403 })
  }
  const accountType = String(cashAccount.type || '').toLowerCase()
  const methodType = {
    cash: ['cash', 'safe'],
    card: ['card'],
    mobile_money: ['mobile_money'],
    bank_transfer: ['bank'],
    safe: ['safe', 'cash'],
  }
  if (!(methodType[String(paymentMethod || 'cash').toLowerCase()] || []).includes(accountType)) {
    throw Object.assign(new Error(`The assigned ${cashAccount.name} account does not match the selected payment method.`), { statusCode: 400 })
  }
  const assignedAccountId = req.userCashAccountId || req.user?.cashAccountId
  const authorizedOwnCashCollection = allowAssignedPaymentCollection &&
    assignedAccountId && String(cashAccount.id) === String(assignedAccountId)
  if (!authorizedOwnCashCollection && !canUseTransactionAccountForPayment(req, cashAccount, paymentMethod || 'cash')) {
    throw Object.assign(new Error('You do not have permission to receive payment into this transaction account.'), { statusCode: 403 })
  }

  const updatedAccount = await tx.cashAccount.update({ where: { id: cashAccount.id }, data: { balance: { increment: sale.total } } })
  await tx.cashTransaction.create({ data: {
    tenantId, accountId: cashAccount.id, type: 'sale', amount: sale.total,
    balanceAfter: updatedAccount.balance, reference: sale.receiptNo,
    description: `Restaurant order sale: ${sale.receiptNo}${waiterId ? ` - collected by waiter ${waiterId}` : ''}`,
    userId: req.user.id, waiterId,
  } })
  await ensureTransactionAccounts(tx, tenantId)
  await syncLinkedTransactionAccountBalance(tx, tenantId, cashAccount.id)

  const accountingConfig = await getReceivablesAccountingConfig(tx, tenantId)
  if (accountingConfig?.isEnabled) {
    const linkedAccount = await tx.account.findFirst({
      where: { tenantId, description: { contains: `cashAccount:${cashAccount.id}` }, isActive: true },
    })
    if (!linkedAccount || linkedCashAccountId(linkedAccount) !== cashAccount.id) {
      throw Object.assign(new Error('The assigned transaction account is not linked to the chart of accounts. Ask an accounting administrator to sync transaction accounts.'), { statusCode: 409 })
    }
    if (settleWaiterDue) {
      const dueAccount = await ensureWaiterDueAccount(tx, tenantId)
      const tip = Math.max(0, Number(settlementTipAmount) || 0)
      const dueAmount = Math.max(0, Number(sale.total) - tip)
      await postReceivablesJournal(tx, {
        tenantId, branchId, userId: req.user.id,
        sourceType: 'BAR_WAITER_DUE_SETTLEMENT', sourceId: sale.id, date: new Date(),
        reference: sale.receiptNo, description: `Settle served order balance ${sale.receiptNo}`,
        lines: [
          { accountId: linkedAccount.id, debit: sale.total, credit: 0, description: 'Payment received for served order' },
          { accountId: dueAccount.id, debit: 0, credit: dueAmount, description: 'Served order receivable settled' },
          ...(tip > 0 ? [{ accountId: accountingConfig.salesRevenueAccountId, debit: 0, credit: tip, description: 'Tip collected on served order' }] : []),
        ],
      })
    } else {
      await postReceivablesJournal(tx, {
        tenantId, branchId, userId: req.user.id,
        sourceType: 'POS_SALE', sourceId: sale.id, date: sale.createdAt,
        reference: sale.receiptNo, description: `Restaurant order sale ${sale.receiptNo}`,
        lines: cashSaleRecognitionLines(accountingConfig, sale, sale.items || [], linkedAccount.id),
      })
    }
  }
  return { recorded: true, cashAccountId: cashAccount.id }
}

const BAR_SERVED_SALE_SOURCE_TYPE = 'BAR_WAITER_ORDER_SALE'
const RESTAURANT_SERVED_SALE_SOURCE_TYPE = 'RESTAURANT_SERVED_ORDER_SALE'
const SERVED_ORDER_SALE_SOURCE_TYPES = [BAR_SERVED_SALE_SOURCE_TYPE, RESTAURANT_SERVED_SALE_SOURCE_TYPE]

// Creates the unpaid (waiter_due) Sale as soon as an order is served, for every
// station. This unifies revenue recognition: hub financial reports, customer
// ledgers and waiter settlement all see the sale at serve time instead of
// waiting for payment. /orders/:id/complete settles this sale; /orders/:id/split
// voids it before creating per-split sales.
export async function recognizeServedOrder(tx, actor, order) {
  if (order.saleId) return tx.restaurantOrder.findUnique({ where: { id: order.id }, include: { items: true, table: true } })
  const barOnly = order.items.length > 0 && order.items.every(item => item.station === 'bar')
  const channelLabel = barOnly ? 'Bar' : 'Restaurant'
  const sourceType = barOnly ? BAR_SERVED_SALE_SOURCE_TYPE : RESTAURANT_SERVED_SALE_SOURCE_TYPE
  const promotionDiscount = order.items.reduce((sum, item) => sum + Number(item.discount || 0), 0)
  const receiptNo = `RCP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const saleItems = await Promise.all(order.items.map(async item => {
    const recipe = await tx.recipe.findFirst({
      where: { productId: item.productId, tenantId: order.tenantId, isActive: true },
      include: { ingredients: { include: { product: { select: { cost: true } } } } },
    })
    const cost = recipe
      ? recipe.ingredients.reduce((sum, ingredient) => sum + Number(ingredient.product.cost || 0) * Number(ingredient.quantity || 0), 0)
      : Number(item.product?.cost || 0)
    return { productId: item.productId, quantity: item.quantity, price: item.price, cost, discount: item.discount, total: item.total }
  }))
  const sale = await tx.sale.create({
    data: {
      receiptNo, tenantId: order.tenantId, branchId: order.branchId,
      userId: actor.id,
      servedBy: order.waiter?.name || [actor.fname, actor.lname].filter(Boolean).join(' ').trim() || actor.email || 'Server not recorded',
      customerName: order.customer?.name || null,
      subtotal: order.subtotal,
      discount: promotionDiscount,
      tax: 0,
      total: order.total,
      paymentMethod: 'waiter_due',
      status: 'completed',
      notes: `Served ${channelLabel} order ${order.orderNo}; payment outstanding${order.waiter?.name ? ` against ${order.waiter.name}` : ''}`,
      items: { create: saleItems },
    },
  })
  if (!order.stockDeductedAt) await deductRestaurantOrderInventory(tx, order.tenantId, order.items)

  const accountingConfig = await getReceivablesAccountingConfig(tx, order.tenantId)
  if (accountingConfig?.isEnabled) {
    const dueAccount = await ensureWaiterDueAccount(tx, order.tenantId)
    const saleCost = saleItems.reduce((sum, item) => sum + Number(item.cost || 0) * Number(item.quantity || 0), 0)
    await postReceivablesJournal(tx, {
      tenantId: order.tenantId, branchId: order.branchId, userId: actor.id,
      sourceType, sourceId: sale.id, date: sale.createdAt,
      reference: sale.receiptNo, description: `Served ${channelLabel} order ${order.orderNo} - payment due${order.waiter?.name ? ` from ${order.waiter.name}` : ' on served order'}`,
      lines: [
        { accountId: dueAccount.id, debit: sale.total, credit: 0, description: `Served ${channelLabel} order awaiting payment collection` },
        { accountId: accountingConfig.salesRevenueAccountId, debit: 0, credit: sale.total, description: `${channelLabel} sales revenue` },
        ...(saleCost > 0 ? [
          { accountId: accountingConfig.costOfGoodsSoldAccountId, debit: saleCost, credit: 0, description: `Cost of ${channelLabel} items served` },
          { accountId: accountingConfig.inventoryAccountId, debit: 0, credit: saleCost, description: 'Bar inventory relieved on service' },
        ] : []),
      ],
    })
  }

  const updated = await tx.restaurantOrder.update({
    where: { id: order.id },
    data: { saleId: sale.id, paymentStatus: 'unpaid', paymentMethod: 'waiter_due', stockDeductedAt: order.stockDeductedAt || new Date() },
    include: { items: true, table: true },
  })
  return updated
}

async function readWaiterSession(req) {
  let claims
  try { claims = jwt.verify(String(req.headers['x-jibusales-waiter-session'] || ''), getJwtSecret()) } catch { return null }
  if (claims?.typ !== 'restaurant_waiter_only' || !claims.tenantId || !claims.waiterId) return null
  const [tenant, waiter, features] = await Promise.all([
    prisma.tenant.findFirst({ where: { id: claims.tenantId, status: 'active' }, select: { id: true, name: true, slug: true, address: true, phone: true, email: true, logo: true, currency: true, receiptFooter: true, businessType: true, timezone: true } }),
    prisma.waiter.findFirst({ where: { id: claims.waiterId, tenantId: claims.tenantId, isActive: true }, select: { id: true, tenantId: true, branchId: true, name: true, code: true, canManageTables: true, pinHash: true, pinUpdatedAt: true, userId: true } }),
    getTenantFeatures(claims.tenantId),
  ])
  if (!tenant || !waiter?.pinHash || !waiter.pinUpdatedAt || claims.pinUpdatedAt !== waiter.pinUpdatedAt.getTime()) return null
  if ((!hasFeatureAccess(features, 'restaurant.waiters') && !hasFeatureAccess(features, 'bar.waiters')) || (!hasFeatureAccess(features, 'restaurant.orders') && !hasFeatureAccess(features, 'bar'))) return null
  // The linked staff account owns any Sale recorded from this PIN session;
  // without it the order can only be billed until checkout.
  const linkedUser = waiter.userId
    ? await prisma.user.findFirst({ where: { id: waiter.userId, tenantId: claims.tenantId, isActive: true }, select: { id: true, fname: true, lname: true, email: true } })
    : null
  return { tenant, waiter, features, linkedUser }
}

function waiterSessionRequired(req, res, next) {
  readWaiterSession(req).then(session => {
    if (!session) return res.status(401).json({ error: 'Waiter session expired or unavailable. Sign in again.' })
    req.waiterSession = session
    next()
  }).catch(() => res.status(503).json({ error: 'Waiter sign-in is temporarily unavailable.' }))
}

function waiterTableManagerRequired(req, res, next) {
  if (!req.waiterSession?.waiter?.canManageTables) return res.status(403).json({ error: 'Your server account is not permitted to manage tables.' })
  next()
}
const menuImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
    ? callback(null, true) : callback(new Error('UNSUPPORTED_MENU_IMAGE')),
})

function parseMenuImage(req, res, next) {
  menuImageUpload.single('image')(req, res, error => {
    if (!error) return next()
    const message = error.code === 'LIMIT_FILE_SIZE' ? 'Menu images must be 2 MB or smaller.'
      : error.message === 'UNSUPPORTED_MENU_IMAGE' ? 'Choose a JPEG, PNG, or WebP image.'
        : 'The menu image could not be accepted.'
    res.status(400).json({ error: message })
  })
}

function isSupportedMenuImage(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
}

async function hasHrWaiterLinkPermission(req, features) {
  const permissionRecord = await prisma.userPermission.findUnique({ where: { userId: req.user.id } })
  const permissions = resolveEffectivePermissions(req.user, permissionRecord, [], features)
  return permissions.includes('*') || HR_WAITER_LINK_PERMISSIONS.some(permission => permissions.includes(permission))
}

async function findLinkableHrEmployee(req, scope, employeeId) {
  const features = await getTenantFeatures(scope.tenantId)
  if (!hasFeatureAccess(features, 'hr')) {
    const error = new Error('HR is not enabled for this business.')
    error.statusCode = 403
    throw error
  }
  if (!await hasHrWaiterLinkPermission(req, features)) {
    const error = new Error('You do not have permission to link an HR employee.')
    error.statusCode = 403
    throw error
  }
  const employee = await prisma.employee.findFirst({
    where: scopedWhere(scope, { id: employeeId, status: 'active' }),
    select: { id: true, firstName: true, middleName: true, lastName: true, phone: true, branchId: true, userId: true },
  })
  if (!employee) {
    const error = new Error('Active HR employee not found in this business or branch.')
    error.statusCode = 404
    throw error
  }
  if (scope.branchId && employee.branchId && scope.branchId !== employee.branchId) {
    const error = new Error('The HR employee belongs to a different branch.')
    error.statusCode = 400
    throw error
  }
  return employee
}

function waiterDetailsFromEmployee(employee) {
  return {
    name: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
    phone: employee.phone || null,
  }
}

async function generateWaiterCode(businessName) {
  const businessInitial = String(businessName || '').normalize('NFKD').replace(/[^a-z0-9]/gi, '').slice(0, 1).toUpperCase() || 'J'
  for (let sequence = 0; sequence < 36 ** 2; sequence += 1) {
    const suffix = sequence.toString(36).toUpperCase().padStart(2, '0')
    const code = `${businessInitial}S${suffix}`
    const existing = await prisma.waiter.findFirst({ where: { code: { equals: code, mode: 'insensitive' } }, select: { id: true } })
    if (!existing) return code
  }
  throw Object.assign(new Error('Could not generate a unique short server code. Try again.'), { statusCode: 503 })
}

// =====================================================
// TABLES
// =====================================================
router.get('/tables', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarTables', 'canCreateBarTables', 'canEditBarTables', 'canDeleteBarTables', 'canMergeBarTables']), requireModuleFeature('restaurant.tables', 'bar.tables'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const tables = await prisma.restaurantTable.findMany({
      where: scopedWhere(scope),
      include: {
        orders: {
          where: { status: { in: ACTIVE_TABLE_ORDER_STATUSES } },
          select: { id: true, orderNo: true, status: true, guestCount: true, createdAt: true, customer: { select: { name: true } }, waiter: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { name: 'asc' }
    })
    res.json(tables.map(table => {
      const { orders, ...details } = table
      const mergedTables = tables.filter(candidate => candidate.mergedWith === table.id)
      const groupedOrders = table.mergedWith ? orders : [...orders, ...mergedTables.flatMap(mergedTable => mergedTable.orders)]
      const combinedCapacity = table.mergedWith ? table.capacity : table.capacity + mergedTables.reduce((sum, mergedTable) => sum + mergedTable.capacity, 0)
      const seatedCount = seatedGuestCount(groupedOrders)
      return {
        ...details,
        status: table.mergedWith ? 'occupied' : tableOccupancyStatus({ ...table, capacity: combinedCapacity }, groupedOrders),
        combinedCapacity,
        seatedCount,
        remainingSeats: table.mergedWith ? 0 : Math.max(0, combinedCapacity - seatedCount),
        mergedTables: mergedTables.map(mergedTable => ({ id: mergedTable.id, name: mergedTable.name, capacity: mergedTable.capacity })),
        seatedParties: groupedOrders.map(order => ({ ...order, guestCount: Number(order.guestCount || 1) })),
        _count: { orders: groupedOrders.length },
      }
    }))
  } catch (error) { handleBranchError(res, error) }
})

router.post('/tables', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant'], ['canCreateBarTables']), requireModuleFeature('restaurant.tables', 'bar.tables'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { name, capacity, area } = req.body
    if (!name || !name.trim()) return res.status(400).json({ error: 'Table name is required' })
    if (capacity !== undefined && capacity < 1) return res.status(400).json({ error: 'Capacity must be at least 1' })
    const table = await prisma.restaurantTable.create({
      data: { name, capacity: capacity || 4, area, tenantId: scope.tenantId, branchId: scope.branchId }
    })
    res.status(201).json(table)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/tables/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarTables']), requireModuleFeature('restaurant.tables', 'bar.tables'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const existing = await prisma.restaurantTable.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!existing) return res.status(404).json({ error: 'Table not found in the selected business or branch.' })
    if (existing.mergedWith && (req.body?.capacity !== undefined || req.body?.status !== undefined || req.body?.isActive === false)) return res.status(409).json({ error: 'Separate this table before changing its capacity, status, or active state.' })
    const { name, capacity, area, status, isActive } = req.body
    const table = await prisma.restaurantTable.update({ where: { id: existing.id }, data: { name, capacity, area, status, isActive } })
    res.json(table)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/tables/:id/status', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarTables']), requireModuleFeature('restaurant.tables', 'bar.tables'), async (req, res) => {
  try {
    if (req.body?.status !== 'available') return res.status(400).json({ error: 'A cleaned table can only be returned to available status.' })
    const scope = await resolveBranchScope(prisma, req)
    const table = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${req.params.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const current = await tx.restaurantTable.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
      if (!current) throw Object.assign(new Error('Table not found in the selected business or branch.'), { statusCode: 404 })
      if (current.mergedWith) throw Object.assign(new Error('Update the primary table for this joined seating group.'), { statusCode: 409 })
      if (current.status !== 'cleaning') throw Object.assign(new Error('This table is no longer marked for cleaning. Refresh the table list.'), { statusCode: 409 })
      const groupIds = [current.id, ...(await tx.restaurantTable.findMany({ where: { tenantId: scope.tenantId, branchId: scope.branchId, mergedWith: current.id, isActive: true }, select: { id: true } })).map(row => row.id)]
      const activeOrders = await tx.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: { in: groupIds }, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) })
      if (activeOrders) throw Object.assign(new Error('Complete or move the active table orders before marking it clean.'), { statusCode: 409 })
      return tx.restaurantTable.update({ where: { id: current.id }, data: { status: 'available' } })
    }, { isolationLevel: 'Serializable' })
    res.json(table)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/tables/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant'], ['canDeleteBarTables']), requireModuleFeature('restaurant.tables', 'bar.tables'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const table = await prisma.restaurantTable.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!table) return res.status(404).json({ error: 'Table not found in the selected business or branch.' })
    const [children, activeOrders] = await Promise.all([
      prisma.restaurantTable.count({ where: scopedWhere(scope, { mergedWith: table.id }) }),
      prisma.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: table.id, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) }),
    ])
    if (table.mergedWith || children || activeOrders) return res.status(409).json({ error: 'Unmerge this table and clear its active orders before deleting it.' })
    await prisma.restaurantTable.delete({ where: { id: table.id } })
    res.json({ message: 'Table deleted' })
  } catch (error) { handleBranchError(res, error) }
})

// Merge tables
router.post('/tables/merge', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canMergeBarTables']), requireModuleFeature('restaurant.merge_tables', 'bar.tables'), async (req, res) => {
  try {
    const tableIds = Array.isArray(req.body?.tableIds) ? [...new Set(req.body.tableIds.filter(id => typeof id === 'string'))] : []
    const primaryTableId = String(req.body?.primaryTableId || '')
    if (tableIds.length < 2 || tableIds.length > 10 || !primaryTableId || !tableIds.includes(primaryTableId)) return res.status(400).json({ error: 'Choose 2 to 10 tables and select one as the primary table.' })
    const scope = await resolveBranchScope(prisma, req)
    await prisma.$transaction(async tx => {
      for (const id of [...tableIds].sort()) await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const selected = await tx.restaurantTable.findMany({ where: scopedWhere(scope, { id: { in: tableIds } }) })
      if (selected.length !== tableIds.length) throw Object.assign(new Error('One or more tables are outside the selected business or branch.'), { statusCode: 404 })
      if (selected.some(table => !table.isActive || table.mergedWith || ['reserved', 'cleaning'].includes(table.status))) throw Object.assign(new Error('Only active, unmerged tables that are not reserved or being cleaned can be joined.'), { statusCode: 409 })
      if (await tx.restaurantTable.count({ where: scopedWhere(scope, { mergedWith: { in: tableIds } }) })) throw Object.assign(new Error('Separate existing table groups before joining another group.'), { statusCode: 409 })
      const activeOrders = await tx.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: { in: tableIds }, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) })
      if (activeOrders) throw Object.assign(new Error('Complete or move the active table orders before joining these tables.'), { statusCode: 409 })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: { in: tableIds.filter(id => id !== primaryTableId) } }), data: { mergedWith: primaryTableId, status: 'occupied' } })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: primaryTableId }), data: { status: 'available' } })
    }, { isolationLevel: 'Serializable' })
    res.json({ message: 'Tables joined. Their seating capacity is now combined.' })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/tables/:id/unmerge', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canMergeBarTables']), requireModuleFeature('restaurant.merge_tables', 'bar.tables'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    await prisma.$transaction(async tx => {
      const table = await tx.restaurantTable.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
      if (!table) throw Object.assign(new Error('Table not found in the selected business or branch.'), { statusCode: 404 })
      if (!table.mergedWith) throw Object.assign(new Error('This table is not joined to another table.'), { statusCode: 409 })
      const group = await tx.restaurantTable.findMany({ where: scopedWhere(scope, { OR: [{ id: table.mergedWith }, { mergedWith: table.mergedWith }] }), select: { id: true } })
      for (const row of group.sort((a, b) => a.id.localeCompare(b.id))) await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${row.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const activeOrders = await tx.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: { in: group.map(row => row.id) }, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) })
      if (activeOrders) throw Object.assign(new Error('Complete or move the group’s active orders before separating this table.'), { statusCode: 409 })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: table.id }), data: { mergedWith: null, status: 'available' } })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: table.mergedWith }), data: { status: 'available' } })
    }, { isolationLevel: 'Serializable' })
    res.json({ message: 'Table separated. The remaining joined tables keep their shared capacity.' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// WAITERS
// =====================================================
router.post('/waiter-session/login', waiterLoginLimiter, async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim().toLowerCase()
    const pin = String(req.body?.pin || '')
    if (!/^[a-z0-9_-]{2,32}$/i.test(code) || !/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: 'Enter your waiter code and 4–8 digit PIN.' })
    const candidates = await prisma.waiter.findMany({
      where: { isActive: true, code: { equals: code, mode: 'insensitive' }, pinHash: { not: null }, pinUpdatedAt: { not: null }, tenant: { status: 'active' } },
      select: {
        id: true, tenantId: true, name: true, branchId: true, pinHash: true, pinUpdatedAt: true,
        tenant: { select: { id: true, name: true, slug: true, address: true, phone: true, email: true, logo: true, currency: true, receiptFooter: true, businessType: true } },
      },
      take: 21,
    })
    if (candidates.length > 20) return res.status(401).json({ error: 'Waiter credentials were not recognized. Check your code and PIN.' })
    const verified = []
    for (const candidate of candidates) {
      if (await bcrypt.compare(pin, candidate.pinHash)) verified.push(candidate)
    }
    if (verified.length !== 1) return res.status(401).json({ error: 'Waiter credentials were not recognized. Check your code and PIN.' })
    const waiter = verified[0]
    const tenant = waiter.tenant
    const features = await getTenantFeatures(tenant.id)
    if ((!hasFeatureAccess(features, 'restaurant.waiters') && !hasFeatureAccess(features, 'bar.waiters')) || (!hasFeatureAccess(features, 'restaurant.orders') && !hasFeatureAccess(features, 'bar'))) {
      return res.status(403).json({ error: 'Waiter sign-in is not enabled for this business.' })
    }
    const token = jwt.sign({ typ: 'restaurant_waiter_only', tenantId: tenant.id, waiterId: waiter.id, pinUpdatedAt: waiter.pinUpdatedAt.getTime() }, getJwtSecret(), { expiresIn: '8h' })
    res.json({ token, expiresInSeconds: 28800, waiter: { id: waiter.id, name: waiter.name }, business: { name: tenant.name, slug: tenant.slug, logo: tenant.logo } })
  } catch (error) { handleBranchError(res, error) }
})

router.get('/waiter-session/me', waiterSessionRequired, (req, res) => {
  const { tenant, waiter } = req.waiterSession
  res.json({ waiter: { id: waiter.id, name: waiter.name, canManageTables: waiter.canManageTables }, business: { name: tenant.name, slug: tenant.slug, logo: tenant.logo } })
})

router.get('/waiter-session/menu', waiterSessionRequired, async (req, res) => {
  try {
    const { tenant, waiter, features } = req.waiterSession
    const barOnly = hasFeatureAccess(features, 'bar') && !hasFeatureAccess(features, 'restaurant')
    // Waiters without a branch assignment serve the whole business menu;
    // branch waiters see their branch plus business-wide (branchId NULL) items.
    const menuBranchFilter = waiter.branchId
      ? { OR: [{ branchId: waiter.branchId }, { branchId: null }] }
      : {}
    const entries = await prisma.restaurantMenuEntry.findMany({
      where: { tenantId: tenant.id, ...menuBranchFilter, isAvailable: true, ...(barOnly ? { station: 'bar' } : {}), product: { isActive: true } },
      select: { id: true, productId: true, category: true, station: true, price: true, product: { select: { id: true, name: true, image: true, quantity: true, itemType: true, baseUnit: true, contentsUnit: true, contentsPerBaseUnit: true, units: { select: { unitName: true, conversionFactor: true } } } } },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    })
    const happyHourFeature = hasFeatureAccess(features, 'bar.happy_hour') ? 'bar.happy_hour' : 'restaurant.happy_hour'
    const happyHourRules = hasFeatureAccess(features, happyHourFeature)
      ? await loadActiveHappyHourRules(prisma, { tenantId: tenant.id, branchId: waiter.branchId, timezone: tenant.timezone })
      : []
    const tables = hasFeatureAccess(features, 'restaurant.tables') || hasFeatureAccess(features, 'bar.tables')
      ? await prisma.restaurantTable.findMany({
        where: { tenantId: tenant.id, branchId: waiter.branchId, isActive: true, status: { notIn: ['reserved', 'cleaning'] } },
        select: { id: true, name: true, capacity: true, status: true, mergedWith: true, orders: { where: { status: { in: ACTIVE_TABLE_ORDER_STATUSES } }, select: { guestCount: true } } },
        orderBy: { name: 'asc' },
      })
      : []
    const availableTables = tables.filter(table => !table.mergedWith).map(table => {
      const mergedTables = tables.filter(candidate => candidate.mergedWith === table.id)
      const groupOrders = [...table.orders, ...mergedTables.flatMap(mergedTable => mergedTable.orders)]
      const capacity = table.capacity + mergedTables.reduce((sum, mergedTable) => sum + mergedTable.capacity, 0)
      const seatedCount = seatedGuestCount(groupOrders)
      return { id: table.id, name: table.name, capacity, seatedCount, remainingSeats: Math.max(0, capacity - seatedCount), mergedTables: mergedTables.map(({ id, name, capacity }) => ({ id, name, capacity })) }
    }).filter(table => table.remainingSeats > 0)
    const tableManagement = waiter.canManageTables ? tables.filter(table => !table.mergedWith).map(table => ({
      id: table.id,
      name: table.name,
      capacity: table.capacity,
      status: table.status,
      hasActiveOrders: table.orders.length > 0 || tables.some(child => child.mergedWith === table.id && child.orders.length > 0),
      mergedTables: tables.filter(child => child.mergedWith === table.id).map(({ id, name, capacity }) => ({ id, name, capacity })),
    })) : []
    await attachMenuStockAvailability(prisma, tenant.id, entries)
    res.json({ entries: annotateHappyHourEntries(entries, happyHourRules), tables: availableTables, tableManagement, barOnly, happyHourEnabled: hasFeatureAccess(features, 'bar.happy_hour') || hasFeatureAccess(features, 'restaurant.happy_hour'), waiter: { id: waiter.id, name: waiter.name, canManageTables: waiter.canManageTables }, business: { name: tenant.name, address: tenant.address, phone: tenant.phone, email: tenant.email, logo: tenant.logo, currency: tenant.currency, receiptFooter: tenant.receiptFooter, timezone: tenant.timezone } })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiter-session/tables/merge', waiterSessionRequired, waiterTableManagerRequired, async (req, res) => {
  try {
    const { tenant, waiter, features } = req.waiterSession
    const barOnly = hasFeatureAccess(features, 'bar') && !hasFeatureAccess(features, 'restaurant')
    const mergeFeature = barOnly ? 'bar.tables' : 'restaurant.merge_tables'
    if (!hasFeatureAccess(features, mergeFeature)) return res.status(403).json({ error: 'Table merging is not enabled for this business.' })
    const tableIds = Array.isArray(req.body?.tableIds) ? [...new Set(req.body.tableIds.filter(id => typeof id === 'string'))] : []
    const primaryTableId = String(req.body?.primaryTableId || '')
    if (tableIds.length < 2 || tableIds.length > 10 || !primaryTableId || !tableIds.includes(primaryTableId)) return res.status(400).json({ error: 'Choose 2 to 10 tables and select one as the primary table.' })
    const scope = { tenantId: tenant.id, branchId: waiter.branchId }
    await prisma.$transaction(async tx => {
      for (const id of [...tableIds].sort()) await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${id} AND "tenantId" = ${tenant.id} FOR UPDATE`
      const selected = await tx.restaurantTable.findMany({ where: scopedWhere(scope, { id: { in: tableIds } }) })
      if (selected.length !== tableIds.length) throw Object.assign(new Error('One or more tables are outside this server’s business or branch.'), { statusCode: 404 })
      if (selected.some(table => !table.isActive || table.mergedWith || ['reserved', 'cleaning'].includes(table.status))) throw Object.assign(new Error('Only active, unmerged tables that are not reserved or being cleaned can be joined.'), { statusCode: 409 })
      if (await tx.restaurantTable.count({ where: scopedWhere(scope, { mergedWith: { in: tableIds } }) })) throw Object.assign(new Error('Separate existing table groups before joining another group.'), { statusCode: 409 })
      const activeOrders = await tx.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: { in: tableIds }, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) })
      if (activeOrders) throw Object.assign(new Error('Complete or move the active table orders before joining these tables.'), { statusCode: 409 })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: { in: tableIds.filter(id => id !== primaryTableId) } }), data: { mergedWith: primaryTableId, status: 'occupied' } })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: primaryTableId }), data: { status: 'available' } })
    }, { isolationLevel: 'Serializable' })
    res.json({ message: 'Tables joined. Their seating capacity is now combined.' })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiter-session/tables/:id/unmerge', waiterSessionRequired, waiterTableManagerRequired, async (req, res) => {
  try {
    const { tenant, waiter, features } = req.waiterSession
    const barOnly = hasFeatureAccess(features, 'bar') && !hasFeatureAccess(features, 'restaurant')
    if (!hasFeatureAccess(features, barOnly ? 'bar.tables' : 'restaurant.merge_tables')) return res.status(403).json({ error: 'Table merging is not enabled for this business.' })
    const scope = { tenantId: tenant.id, branchId: waiter.branchId }
    await prisma.$transaction(async tx => {
      const table = await tx.restaurantTable.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
      if (!table) throw Object.assign(new Error('Table not found in this server’s business or branch.'), { statusCode: 404 })
      if (!table.mergedWith) throw Object.assign(new Error('This table is not joined to another table.'), { statusCode: 409 })
      const group = await tx.restaurantTable.findMany({ where: scopedWhere(scope, { OR: [{ id: table.mergedWith }, { mergedWith: table.mergedWith }] }), select: { id: true } })
      for (const row of group.sort((a, b) => a.id.localeCompare(b.id))) await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${row.id} AND "tenantId" = ${tenant.id} FOR UPDATE`
      const activeOrders = await tx.restaurantOrder.count({ where: orderScopeWhere(scope, { tableId: { in: group.map(row => row.id) }, status: { in: ACTIVE_TABLE_ORDER_STATUSES } }) })
      if (activeOrders) throw Object.assign(new Error('Complete or move the group’s active orders before separating this table.'), { statusCode: 409 })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: table.id }), data: { mergedWith: null, status: 'available' } })
      await tx.restaurantTable.updateMany({ where: scopedWhere(scope, { id: table.mergedWith }), data: { status: 'available' } })
    }, { isolationLevel: 'Serializable' })
    res.json({ message: 'Table separated. The remaining joined tables keep their shared capacity.' })
  } catch (error) { handleBranchError(res, error) }
})

router.get('/waiter-session/orders', waiterSessionRequired, async (req, res) => {
  try {
    const { tenant, waiter } = req.waiterSession
    const limitValue = Number.parseInt(String(req.query.limit || '30'), 10)
    const limit = Number.isInteger(limitValue) ? Math.max(1, Math.min(limitValue, 50)) : 30
    const cursorId = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : ''
    const cursorOrder = cursorId ? await prisma.restaurantOrder.findFirst({
      where: orderScopeWhere({ tenantId: tenant.id, branchId: waiter.branchId }, { id: cursorId, waiterId: waiter.id }),
      select: { id: true, createdAt: true },
    }) : null
    if (cursorId && !cursorOrder) return res.status(404).json({ error: 'The receipt history cursor is no longer available.' })
    const where = orderScopeWhere({ tenantId: tenant.id, branchId: waiter.branchId }, { waiterId: waiter.id })
    if (cursorOrder) {
      where.AND = [...(where.AND || []), { OR: [
        { createdAt: { lt: cursorOrder.createdAt } },
        { createdAt: cursorOrder.createdAt, id: { lt: cursorOrder.id } },
      ] }]
    }
    const orders = await prisma.restaurantOrder.findMany({
      where,
      select: { id: true, orderNo: true, orderType: true, status: true, guestCount: true, subtotal: true, discount: true, total: true, tipAmount: true, specialInstructions: true, paymentStatus: true, paymentMethod: true, saleId: true, createdAt: true, table: { select: { name: true } }, items: { select: { id: true, quantity: true, price: true, discount: true, total: true, promotionName: true, station: true, specialInstructions: true, product: { select: { name: true } } } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
    })
    const hasMore = orders.length > limit
    const pageOrders = orders.slice(0, limit)
    const saleIds = [...new Set(pageOrders.map(order => order.saleId).filter(Boolean))]
    const sales = saleIds.length
      ? await prisma.sale.findMany({ where: { tenantId: tenant.id, id: { in: saleIds } }, select: { id: true, receiptNo: true } })
      : []
    const receiptNoBySaleId = new Map(sales.map(sale => [sale.id, sale.receiptNo]))
    res.json({
      orders: pageOrders.map(order => ({ ...order, saleReceiptNo: order.saleId ? receiptNoBySaleId.get(order.saleId) || null : null })),
      hasMore,
    })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiter-session/quote', waiterSessionRequired, async (req, res) => {
  try {
    const { tenant, waiter, features } = req.waiterSession
    const { items, orderType } = req.body || {}
    const barOnly = hasFeatureAccess(features, 'bar') && !hasFeatureAccess(features, 'restaurant')
    const effectiveOrderType = barOnly ? 'bar' : orderType
    if (!['dine_in', 'takeaway', 'delivery', 'bar'].includes(effectiveOrderType)) return res.status(400).json({ error: 'Choose a valid order type.' })
    if (effectiveOrderType === 'bar' && !hasFeatureAccess(features, 'bar')) return res.status(403).json({ error: 'Bar service is not enabled.' })
    if (!Array.isArray(items) || items.length < 1 || items.length > 60 || items.some(item => !item.productId || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 999)) return res.status(400).json({ error: 'Add valid menu items and quantities.' })
    const quote = await buildWaiterOrderQuote({ tenant, waiter, features, items, barOnly, orderType: effectiveOrderType })
    if (quote.error) return res.status(quote.status || 400).json({ error: quote.error })
    res.json({ subtotal: quote.subtotal, discount: quote.discount, total: quote.total, items: quote.items })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiter-session/orders', waiterSessionRequired, requireTransactionQuota, async (req, res) => {
  try {
    const { tenant, waiter, features } = req.waiterSession
    const { tableId, orderType, items, specialInstructions } = req.body || {}
    const guestCount = Number(req.body?.guestCount ?? 1)
    const barOnly = hasFeatureAccess(features, 'bar') && !hasFeatureAccess(features, 'restaurant')
    const effectiveOrderType = barOnly ? 'bar' : orderType
    if (!['dine_in', 'takeaway', 'delivery', 'bar'].includes(effectiveOrderType)) return res.status(400).json({ error: 'Choose a valid order type.' })
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 100) return res.status(400).json({ error: 'Enter a party size between 1 and 100.' })
    if (effectiveOrderType === 'bar' && !hasFeatureAccess(features, 'bar')) return res.status(403).json({ error: 'Bar service is not enabled.' })
    if (effectiveOrderType === 'dine_in') {
      if (!hasFeatureAccess(features, 'restaurant.tables') || !tableId) return res.status(400).json({ error: 'Choose an available table for dine-in.' })
    }
    if (tableId && effectiveOrderType === 'bar' && !hasFeatureAccess(features, 'bar.tables')) return res.status(403).json({ error: 'Bar floor and table service is not enabled.' })
    if (!Array.isArray(items) || items.length < 1 || items.length > 60 || items.some(item => !item.productId || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 999)) return res.status(400).json({ error: 'Add valid menu items and quantities.' })
    const quote = await buildWaiterOrderQuote({ tenant, waiter, features, items, barOnly, orderType: effectiveOrderType })
    if (quote.error) return res.status(quote.status || 400).json({ error: quote.error })
    const { subtotal, total, discount, orderItems } = quote
    const orderNo = `ORD-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`
    const order = await prisma.$transaction(async tx => {
      let tableState = null
      if (tableId) tableState = await lockAndCheckTable(tx, { tableId, tenantId: tenant.id, branchId: waiter.branchId, guestCount })
      if (tableId) {
        const status = tableState.seatedCount >= tableState.groupCapacity ? 'occupied' : 'available'
        await tx.restaurantTable.update({ where: { id: tableId }, data: { status } })
        if (tableState.groupIds.length > 1) await tx.restaurantTable.updateMany({ where: { id: { in: tableState.groupIds.slice(1) }, tenantId: tenant.id }, data: { status: 'occupied' } })
      }
      return tx.restaurantOrder.create({
        data: { orderNo, tenantId: tenant.id, branchId: waiter.branchId, tableId: tableId || null, guestCount, waiterId: waiter.id, userId: null, orderType: effectiveOrderType, status: 'pending', subtotal, discount, total, specialInstructions: String(specialInstructions || '').trim().slice(0, 500) || null, items: { create: orderItems.map(({ promotionId, ...item }) => item) } },
        select: {
          id: true, orderNo: true, orderType: true, status: true, guestCount: true, subtotal: true, total: true, specialInstructions: true, createdAt: true,
          table: { select: { name: true } },
          items: { select: { id: true, quantity: true, price: true, discount: true, total: true, promotionName: true, station: true, specialInstructions: true, product: { select: { name: true } } } },
        },
      })
    })
    res.status(201).json(order)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiter-session/orders/:id/served', waiterSessionRequired, async (req, res) => {
  try {
    const { tenant, waiter, features, linkedUser } = req.waiterSession
    let servedOrder = null
    let servedSaleId = null
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${req.params.id} AND "tenantId" = ${tenant.id} FOR UPDATE`
      const order = await tx.restaurantOrder.findFirst({
        where: orderScopeWhere({ tenantId: tenant.id, branchId: waiter.branchId }, { id: req.params.id, waiterId: waiter.id }),
        include: { items: { include: { product: true } }, table: { select: { name: true } } },
      })
      if (!order) throw Object.assign(new Error('Order not found in this waiter account.'), { statusCode: 404 })
      if (order.status === 'served') return
      const barOrder = order.items.length > 0 && order.items.every(item => item.station === 'bar')
      const barServerSession = barOrder && (hasFeatureAccess(features, 'bar') || hasFeatureAccess(features, 'restaurant.bar'))
      if (order.status !== 'ready' && !(barServerSession && ['pending', 'preparing'].includes(order.status))) {
        throw Object.assign(new Error('This order is not ready to serve.'), { statusCode: 409 })
      }
      // When the waiter is linked to a staff account we record the same
      // waiter_due sale the staff app creates, for every station, so the order
      // has a saleId for cancellation protection, revenue recognition and
      // waiter settlement.
      const recognizeSale = Boolean(linkedUser) && !order.saleId && order.items.length > 0
      await tx.restaurantOrder.update({
        where: { id: order.id },
        data: {
          status: 'served',
          ...(!recognizeSale && !order.saleId ? { paymentStatus: 'unpaid', paymentMethod: 'waiter_due' } : {}),
        },
      })
      await tx.restaurantOrderItem.updateMany({ where: { orderId: order.id, status: { in: barServerSession ? ['pending', 'preparing', 'ready'] : ['ready'] } }, data: { status: 'served' } })
      if (recognizeSale) {
        const refreshed = await tx.restaurantOrder.findUnique({
          where: { id: order.id },
          include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true } }, customer: true },
        })
        const recognized = await recognizeServedOrder(tx, linkedUser, refreshed)
        servedOrder = recognized
        servedSaleId = recognized?.saleId || null
      } else if (!order.stockDeductedAt && !order.saleId) {
        // Stock is relieved when the order is served, for every station — a
        // served-then-cancelled order must not leave consumed stock on hand.
        await deductRestaurantOrderInventory(tx, tenant.id, order.items)
        await tx.restaurantOrder.update({ where: { id: order.id }, data: { stockDeductedAt: new Date() } })
      }
      servedOrder = servedOrder || { ...order, status: 'served' }
    }, { isolationLevel: 'Serializable' })
    await notifyOrderServed({ tenantId: tenant.id, order: servedOrder, actorName: waiter.name })
    if (servedSaleId) await notifyRestaurantSale({ tenantId: tenant.id, sale: { id: servedSaleId }, user: linkedUser })
    res.json({ message: 'Order marked as served.' })
  } catch (error) { handleBranchError(res, error) }
})

router.get('/waiters', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarServers', 'canCreateBarServers', 'canEditBarServers', 'canDeactivateBarServer', 'canReactivateBarServer']), requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const waiters = await prisma.waiter.findMany({
      where: scopedWhere(scope),
      select: { id: true, name: true, phone: true, code: true, isActive: true, canManageTables: true, branchId: true, employeeId: true, cashAccountId: true, userId: true, cashAccount: { select: { id: true, name: true, type: true } }, pinHash: true, tenant: { select: { slug: true } }, _count: { select: { orders: true, tips: true } } },
      orderBy: { name: 'asc' }
    })
    const linkedUserIds = [...new Set(waiters.map(waiter => waiter.userId).filter(Boolean))]
    const linkedUsers = linkedUserIds.length
      ? await prisma.user.findMany({ where: { id: { in: linkedUserIds } }, select: { id: true, fname: true, lname: true, email: true, isSystemUser: true } })
      : []
    const linkedUserById = new Map(linkedUsers.map(user => [user.id, user]))
    res.json(waiters.map(({ pinHash, tenant, ...waiter }) => {
      const linked = waiter.userId ? linkedUserById.get(waiter.userId) : null
      return {
        ...waiter,
        businessSlug: tenant.slug,
        hasPin: Boolean(pinHash),
        linkedUser: linked ? { id: linked.id, name: [linked.fname, linked.lname].filter(Boolean).join(' ') || linked.email, email: linked.email, isSystemUser: linked.isSystemUser } : null,
      }
    }))
  } catch (error) { handleBranchError(res, error) }
})

router.get('/waiters/hr-employees', authenticateToken, requireAnyPermission(['canViewRestaurant', 'canCreateRestaurant', 'canEditRestaurant']), requireFeature('restaurant.waiters'), requireFeature('hr'), requireAnyPermission(HR_WAITER_LINK_PERMISSIONS), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const employees = await prisma.employee.findMany({
      where: scopedWhere(scope, { status: 'active' }),
      select: { id: true, firstName: true, middleName: true, lastName: true, phone: true, employeeNumber: true, branchId: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    })
    res.json(employees)
  } catch (error) { handleBranchError(res, error) }
})

router.get('/waiters/payment-accounts', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarServers']), loadUserPermissions, requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const accounts = await prisma.cashAccount.findMany({
      where: { ...scopedWhere(scope), isActive: true },
      select: { id: true, name: true, type: true, currency: true, branchId: true },
      orderBy: { name: 'asc' },
    })
    const methods = { cash: 'cash', safe: 'safe', mobile_money: 'mobile_money', bank: 'bank_transfer', card: 'card' }
    res.json(accounts.filter(account => canUseTransactionAccountForPayment(req, account, methods[String(account.type || '').toLowerCase()])))
  } catch (error) { handleBranchError(res, error) }
})

async function validateWaiterCashAccount(req, scope, cashAccountId) {
  if (!cashAccountId) return null
  const account = await prisma.cashAccount.findFirst({
    where: { id: cashAccountId, tenantId: scope.tenantId, isActive: true },
    select: { id: true, name: true, type: true, branchId: true },
  })
  if (!account || (scope.branchId && account.branchId && account.branchId !== scope.branchId)) {
    throw Object.assign(new Error('Choose an active transaction account in your business branch.'), { statusCode: 400 })
  }
  const methods = { cash: 'cash', safe: 'safe', mobile_money: 'mobile_money', bank: 'bank_transfer', card: 'card' }
  if (!canUseTransactionAccountForPayment(req, account, methods[String(account.type || '').toLowerCase()])) {
    throw Object.assign(new Error('You do not have permission to assign this transaction account.'), { statusCode: 403 })
  }
  return account
}

// Staff accounts that can own sales recorded from a waiter's PIN session.
router.get('/waiters/linkable-users', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarServers', 'canCreateBarServers', 'canEditBarServers']), requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const users = await prisma.user.findMany({
      where: { tenantId: scope.tenantId, isActive: true, isSystemUser: false },
      select: { id: true, fname: true, lname: true, email: true, role: true },
      orderBy: [{ fname: 'asc' }],
      take: 200,
    })
    res.json(users.map(user => ({ id: user.id, name: [user.fname, user.lname].filter(Boolean).join(' ') || user.email, email: user.email, role: user.role })))
  } catch (error) { handleBranchError(res, error) }
})

async function validateWaiterUserLink(scope, userId) {
  if (!userId) return null
  const user = await prisma.user.findFirst({ where: { id: userId, tenantId: scope.tenantId, isActive: true, isSystemUser: false }, select: { id: true } })
  if (!user) throw Object.assign(new Error('Choose an active staff account from this business.'), { statusCode: 400 })
  return user.id
}

// Waiter PIN sessions need a staff User row to own the sales they record.
// When no real staff account is linked, provision a hidden system user so the
// server's own identity owns the sale — it never appears in staff lists,
// consumes no seat, and cannot sign in (random unusable password, .invalid email).
const WAITER_SYSTEM_EMAIL_DOMAIN = 'waiters.jibusales.invalid'

function splitWaiterAccountName(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  return { fname: parts[0] || 'Waiter', lname: parts.slice(1).join(' ') }
}

async function provisionWaiterSystemUser(tx, { tenantId, branchId, name, phone }) {
  const { fname, lname } = splitWaiterAccountName(name)
  const password = await bcrypt.hash(randomBytes(32).toString('hex'), 12)
  const user = await tx.user.create({
    data: {
      email: `waiter-${randomUUID()}@${WAITER_SYSTEM_EMAIL_DOMAIN}`,
      password,
      fname,
      lname,
      phone: phone || null,
      role: 'attendant',
      tenantId,
      isActive: true,
      isSystemUser: true,
      hasCompletedOnboarding: true,
    },
  })
  if (branchId) {
    await tx.userBranch.create({ data: { userId: user.id, branchId, isPrimary: true } })
  }
  await tx.userPermission.create({
    data: { userId: user.id, ...Object.fromEntries(ALL_PERMISSION_KEYS.map(key => [key, false])) },
  })
  return user.id
}

router.post('/waiters', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant'], ['canCreateBarServers']), loadUserPermissions, requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
      const { name, phone, pin, employeeId, cashAccountId, canManageTables = false, userId } = req.body
    // userId contract: a staff id links that account, 'none'/null links nothing,
    // anything else (undefined, '', 'auto') gives the server its own hidden system account.
    const noAccount = userId === 'none' || userId === null
    const explicitLinkedUserId = userId && !noAccount && userId !== 'auto' && userId !== 'system' ? await validateWaiterUserLink(scope, userId) : null
    const employee = employeeId ? await findLinkableHrEmployee(req, scope, employeeId) : null
    // Fall back to the HR employee's staff account so PIN sessions can own sales.
    const employeeLinkedUserId = !noAccount && !explicitLinkedUserId && employee?.userId
      ? (await prisma.user.findFirst({ where: { id: employee.userId, tenantId: scope.tenantId, isActive: true, isSystemUser: false }, select: { id: true } }))?.id || null
      : null
    const linkedUserId = noAccount ? null : (explicitLinkedUserId || employeeLinkedUserId)
    const provisionOwnAccount = !noAccount && !linkedUserId
    const employeeDetails = employee ? waiterDetailsFromEmployee(employee) : null
    if (!(employeeDetails?.name || name?.trim())) return res.status(400).json({ error: 'Waiter name is required' })
    if (!/^\d{4,8}$/.test(String(pin || ''))) return res.status(400).json({ error: 'Set a PIN with 4 to 8 digits.' })
    await validateWaiterCashAccount(req, scope, cashAccountId)
    const business = await prisma.tenant.findFirst({ where: { id: scope.tenantId }, select: { name: true } })
    const loginCode = await generateWaiterCode(business?.name)
    const waiter = await prisma.$transaction(async (tx) => {
      const systemUserId = provisionOwnAccount
        ? await provisionWaiterSystemUser(tx, { tenantId: scope.tenantId, branchId: employee?.branchId || scope.branchId, name: employeeDetails?.name || name, phone: employeeDetails ? employeeDetails.phone : phone })
        : null
      return tx.waiter.create({
        data: { name: employeeDetails?.name || name, phone: employeeDetails ? employeeDetails.phone : phone, code: loginCode, employeeId: employee?.id || null, cashAccountId: cashAccountId || null, userId: linkedUserId || systemUserId, canManageTables: canManageTables === true, pinHash: await bcrypt.hash(String(pin), 12), pinUpdatedAt: new Date(), tenantId: scope.tenantId, branchId: employee?.branchId || scope.branchId }
      })
    })
    const { pinHash: _pinHash, pinUpdatedAt: _pinUpdatedAt, ...safeWaiter } = waiter
    res.status(201).json({ ...safeWaiter, hasPin: true })
  } catch (error) { handleBranchError(res, error) }
})

router.put('/waiters/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarServers']), loadUserPermissions, requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const existing = await prisma.waiter.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!existing) return res.status(404).json({ error: 'Waiter not found.' })
    const { name, phone, isActive, pin, employeeId, cashAccountId, regenerateCode, userId } = req.body
    // Toggling active state is a lifecycle action with its own granular
    // permission, separate from editing the profile itself.
    if (isActive !== undefined && isActive !== existing.isActive) {
      const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
      const required = isActive ? 'canReactivateBarServer' : 'canDeactivateBarServer'
      if (!granted.includes('*') && !granted.includes(required)) {
        return res.status(403).json({ error: isActive ? 'You do not have permission to reactivate servers.' : 'You do not have permission to deactivate servers.' })
      }
    }
    if (pin !== undefined && pin !== '' && !/^\d{4,8}$/.test(String(pin))) return res.status(400).json({ error: 'PIN must contain 4 to 8 digits.' })
    if (cashAccountId !== undefined) await validateWaiterCashAccount(req, scope, cashAccountId)
    // userId contract: 'auto'/'system' gives the server its own hidden system
    // account, 'none'/''/null unlinks, a staff id links that account,
    // undefined leaves the link untouched.
    const wantsOwnAccount = userId === 'auto' || userId === 'system'
    const explicitLinkedUserId = userId !== undefined && !wantsOwnAccount
      ? (userId === existing.userId ? existing.userId : (userId && userId !== 'none' ? await validateWaiterUserLink(scope, userId) : null))
      : undefined
    const employee = employeeId ? await findLinkableHrEmployee(req, scope, employeeId) : null
    const business = regenerateCode ? await prisma.tenant.findFirst({ where: { id: scope.tenantId }, select: { name: true } }) : null
    const loginCode = regenerateCode ? await generateWaiterCode(business?.name) : existing.code
    const retainedEmployee = employeeId === undefined && existing.employeeId
      ? await prisma.employee.findFirst({ where: { id: existing.employeeId, tenantId: scope.tenantId }, select: { id: true, firstName: true, middleName: true, lastName: true, phone: true, branchId: true, userId: true } })
      : null
    const linkedEmployee = employee || retainedEmployee
    const employeeDetails = linkedEmployee ? waiterDetailsFromEmployee(linkedEmployee) : null
    // Adopting an HR employee also adopts their staff account for PIN-session sales.
    let resolvedUserId
    if (wantsOwnAccount) {
      const keptSystemUser = existing.userId
        ? await prisma.user.findFirst({ where: { id: existing.userId, tenantId: scope.tenantId, isSystemUser: true, isActive: true }, select: { id: true } })
        : null
      resolvedUserId = keptSystemUser?.id || 'provision'
    } else if (explicitLinkedUserId !== undefined) {
      resolvedUserId = explicitLinkedUserId
    } else if (employeeId !== undefined && linkedEmployee?.userId) {
      resolvedUserId = (await prisma.user.findFirst({ where: { id: linkedEmployee.userId, tenantId: scope.tenantId, isActive: true, isSystemUser: false }, select: { id: true } }))?.id || null
    }
    // The account link is write-once: once a server has a userId it cannot be
    // changed or removed, so sales attribution stays stable for audit.
    if (existing.userId && resolvedUserId !== undefined && resolvedUserId !== existing.userId) {
      return res.status(400).json({ error: 'The server account cannot be changed once assigned. Create a new server profile instead.' })
    }
    const finalWaiterName = employeeDetails?.name || name || existing.name
    const finalWaiterPhone = employeeDetails ? employeeDetails.phone : (phone !== undefined ? phone : existing.phone)
    const provisionBranchId = employee?.branchId || existing.branchId || scope.branchId
    const waiter = await prisma.$transaction(async (tx) => {
      if (resolvedUserId === 'provision') {
        resolvedUserId = await provisionWaiterSystemUser(tx, { tenantId: scope.tenantId, branchId: provisionBranchId, name: finalWaiterName, phone: finalWaiterPhone })
      }
      const updated = await tx.waiter.update({
        where: { id: existing.id },
        data: {
          name: employeeDetails?.name || name,
          phone: employeeDetails ? employeeDetails.phone : phone,
          code: loginCode,
          isActive,
          ...(typeof req.body?.canManageTables === 'boolean' ? { canManageTables: req.body.canManageTables } : {}),
          ...(cashAccountId !== undefined ? { cashAccountId: cashAccountId || null } : {}),
          ...(resolvedUserId !== undefined ? { userId: resolvedUserId } : {}),
          ...(employeeId !== undefined ? { employeeId: employee?.id || null, ...(employee ? { branchId: employee.branchId || scope.branchId } : {}) } : {}),
          ...(pin ? { pinHash: await bcrypt.hash(String(pin), 12), pinUpdatedAt: new Date() } : {}),
        },
      })
      // Keep the hidden system account in step with the server's active state.
      const effectiveUserId = resolvedUserId !== undefined ? resolvedUserId : existing.userId
      if (isActive !== undefined && effectiveUserId) {
        await tx.user.updateMany({
          where: { id: effectiveUserId, isSystemUser: true },
          data: { isActive: Boolean(isActive), ...(isActive === false ? { authTokenVersion: { increment: 1 } } : {}) },
        })
      }
      return updated
    })
    const { pinHash: _pinHash, pinUpdatedAt: _pinUpdatedAt, ...safeWaiter } = waiter
    res.json({ ...safeWaiter, hasPin: Boolean(waiter.pinHash) })
  } catch (error) { handleBranchError(res, error) }
})

router.post('/waiters/:id/verify-pin', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarServers']), requireModuleFeature('restaurant.waiters', 'bar.waiters'), waiterPinLimiter, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const waiter = await prisma.waiter.findFirst({ where: scopedWhere(scope, { id: req.params.id, isActive: true }) })
    if (!waiter?.pinHash) return res.status(400).json({ error: 'This waiter needs a PIN set by a restaurant manager before they can be selected.' })
    const pin = String(req.body?.pin || '')
    const correct = /^\d{4,8}$/.test(pin) && await bcrypt.compare(pin, waiter.pinHash)
    if (!correct) return res.status(401).json({ error: 'Incorrect waiter PIN.' })
    const token = jwt.sign({
      typ: 'restaurant_waiter_session',
      tenantId: scope.tenantId,
      userId: req.user.id,
      waiterId: waiter.id,
      pinUpdatedAt: waiter.pinUpdatedAt.getTime(),
    }, getJwtSecret(), { expiresIn: '12h' })
    res.json({ token, expiresInSeconds: 43200, waiter: { id: waiter.id, name: waiter.name } })
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/waiters/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant'], ['canDeactivateBarServer']), requireModuleFeature('restaurant.waiters', 'bar.waiters'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const waiter = await prisma.waiter.findFirst({ where: scopedWhere(scope, { id: req.params.id }), select: { id: true, userId: true, isActive: true } })
    if (!waiter) return res.status(404).json({ error: 'Waiter not found.' })
    // Waiters hold transaction records (orders, tips, sales), so they are
    // deactivated rather than deleted — orders keep their server attribution.
    await prisma.$transaction(async (tx) => {
      await tx.waiter.update({ where: { id: waiter.id }, data: { isActive: false } })
      // Deactivate the waiter's hidden system account so it can't be reused.
      if (waiter.userId) {
        await tx.user.updateMany({ where: { id: waiter.userId, isSystemUser: true }, data: { isActive: false, authTokenVersion: { increment: 1 } } })
      }
    })
    res.json({ message: 'Waiter deactivated' })
  } catch (error) { handleBranchError(res, error) }
})

// Menu images use the existing product record so all business views share one image URL.
router.post('/menu/:productId/image', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarMenu']), requireModuleFeature('restaurant', 'bar'), parseMenuImage, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.' })
    if (!isSupportedMenuImage(req.file.buffer)) return res.status(400).json({ error: 'The selected file is not a valid JPEG, PNG, or WebP image.' })
    const scope = await resolveBranchScope(prisma, req)
    if (hasBarOnlyAccess(req) && !await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { productId: req.params.productId, station: 'bar' }), select: { id: true } })) return res.status(404).json({ error: 'Bar menu item not found.' })
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: req.params.productId }), select: { id: true, tenantId: true, imagePublicId: true } })
    if (!product) return res.status(404).json({ error: 'Menu item not found.' })
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      resourceType: 'image',
      folder: `jibusales/restaurant-menu/${scope.tenantId}`,
      publicId: `${safeCloudinaryId(product.id)}-${Date.now()}`,
      transformation: [{ width: 1200, height: 1200, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
    })
    if (!result?.secure_url || !result?.public_id) return res.status(502).json({ error: 'Image storage did not return a usable image.' })
    const updated = await prisma.product.update({
      where: { id: product.id },
      data: { image: result.secure_url, imagePublicId: result.public_id },
      select: { id: true, image: true },
    })
    if (product.imagePublicId) deleteCloudinaryAsset(product.imagePublicId).catch(error => console.error('Old menu image cleanup failed:', error))
    res.json(updated)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/menu/:productId/image', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarMenu']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    if (hasBarOnlyAccess(req) && !await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { productId: req.params.productId, station: 'bar' }), select: { id: true } })) return res.status(404).json({ error: 'Bar menu item not found.' })
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: req.params.productId }), select: { id: true, imagePublicId: true } })
    if (!product) return res.status(404).json({ error: 'Menu item not found.' })
    await prisma.product.update({ where: { id: product.id }, data: { image: null, imagePublicId: null } })
    if (product.imagePublicId) await deleteCloudinaryAsset(product.imagePublicId).catch(error => console.error('Menu image cleanup failed:', error))
    res.json({ message: 'Menu image removed.' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// ORDERS
// =====================================================
router.get('/menu', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant', 'canViewBarMenu', 'canViewBarOrders', 'canViewBarQueue', 'canCreateBarOrders'], ['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu', 'canViewBarOrders', 'canCreateBarOrders']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const standaloneBar = hasBarOnlyAccess(req)
    const entries = await prisma.restaurantMenuEntry.findMany({
      where: menuEntryScopeWhere(scope, { product: { isActive: true }, ...(standaloneBar ? { station: 'bar' } : {}) }),
      include: { product: { include: { category: { select: { id: true, name: true } }, units: { select: { unitName: true, conversionFactor: true } } } } },
      orderBy: [{ sortOrder: 'asc' }, { category: 'asc' }, { createdAt: 'asc' }],
    })
    const features = req.tenantFeatures || await getTenantFeatures(scope.tenantId)
    const happyHourFeature = standaloneBar || isBarModuleRequest(req) ? 'bar.happy_hour' : 'restaurant.happy_hour'
    const tenant = await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { timezone: true } })
    const happyHourRules = hasFeatureAccess(features, happyHourFeature)
      ? await loadActiveHappyHourRules(prisma, { tenantId: scope.tenantId, branchId: scope.branchId, timezone: tenant?.timezone })
      : []
    await attachMenuStockAvailability(prisma, scope.tenantId, entries)
    res.json(annotateHappyHourEntries(entries, happyHourRules))
  } catch (error) { handleBranchError(res, error) }
})

router.post('/menu', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant', 'canCreateBarMenu'], ['canCreateBarMenu']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const productId = String(req.body?.productId || '').trim()
    const category = String(req.body?.category || '').trim().slice(0, 80) || 'General'
    const description = String(req.body?.description || '').trim().slice(0, 500) || null
    const standaloneBar = hasBarOnlyAccess(req)
    if (standaloneBar && req.body?.station && req.body.station !== 'bar') return res.status(400).json({ error: 'Bar menus can only use the bar service station.' })
    if (!standaloneBar && req.body?.station === 'bar' && !hasFeatureAccess(req.tenantFeatures || new Set(), 'restaurant.bar')) return res.status(403).json({ error: 'Bar menu items are managed in the Bar module.' })
    const station = standaloneBar || req.body?.station === 'bar' ? 'bar' : 'kitchen'
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    if (station === 'bar' && !granted.includes('*') && !granted.includes('canCreateBarMenu')) return res.status(403).json({ error: 'You do not have permission to add bar menu items.' })
    if (station !== 'bar' && !granted.includes('*') && !granted.includes('canCreateRestaurant')) return res.status(403).json({ error: 'You do not have permission to add restaurant menu items.' })
    const price = Number(req.body?.price)
    if (!productId) return res.status(400).json({ error: 'Choose an inventory item to add to the menu.' })
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Enter a valid non-negative menu price.' })
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: productId, isActive: true }), select: { id: true } })
    if (!product) return res.status(404).json({ error: 'Active inventory item not found in this business or branch.' })
    const entry = await prisma.restaurantMenuEntry.create({
      data: { tenantId: scope.tenantId, branchId: scope.branchId, productId, category, description, station, price },
      include: { product: { include: { category: { select: { id: true, name: true } } } } },
    })
    res.status(201).json(entry)
  } catch (error) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'This inventory item is already on the restaurant menu.' })
    handleBranchError(res, error)
  }
})

router.put('/menu/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarMenu']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const current = await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { id: req.params.id }) })
    if (!current) return res.status(404).json({ error: 'Menu entry not found.' })
    const standaloneBar = hasBarOnlyAccess(req)
    if (standaloneBar && current.station !== 'bar') return res.status(404).json({ error: 'Bar menu entry not found.' })
    if (!standaloneBar && current.station === 'bar' && !hasFeatureAccess(req.tenantFeatures || new Set(), 'restaurant.bar')) return res.status(404).json({ error: 'Bar menu entry not found.' })
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    const platformAdmin = req.user?.isPlatformUser || ['saas_admin', 'platform_admin', 'super_admin'].includes(req.user?.role)
    if (!platformAdmin && !granted.includes('*') && (current.station === 'bar' ? !granted.includes('canEditBarMenu') : !granted.includes('canEditRestaurant'))) return res.status(403).json({ error: 'You do not have permission to edit this menu item.' })
    if (standaloneBar && req.body?.station && req.body.station !== 'bar') return res.status(400).json({ error: 'Bar menus can only use the bar service station.' })
    const price = req.body?.price === undefined ? current.price : Number(req.body.price)
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Enter a valid non-negative menu price.' })
    const entry = await prisma.restaurantMenuEntry.update({
      where: { id: current.id },
      data: {
        price,
        category: req.body?.category === undefined ? current.category : String(req.body.category || '').trim().slice(0, 80) || 'General',
        description: req.body?.description === undefined ? current.description : String(req.body.description || '').trim().slice(0, 500) || null,
        station: req.body?.station === 'bar' ? 'bar' : req.body?.station === 'kitchen' ? 'kitchen' : current.station,
        isAvailable: typeof req.body?.isAvailable === 'boolean' ? req.body.isAvailable : current.isAvailable,
        sortOrder: Number.isInteger(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : current.sortOrder,
      },
      include: { product: { include: { category: { select: { id: true, name: true } } } } },
    })
    res.json(entry)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/menu/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant', 'canDeleteBarMenu'], ['canDeleteBarMenu']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const standaloneBar = hasBarOnlyAccess(req)
    const current = await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { id: req.params.id, ...(standaloneBar ? { station: 'bar' } : {}) }), select: { id: true, station: true } })
    if (!current) return res.status(404).json({ error: 'Menu entry not found.' })
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    if (!granted.includes('*') && !granted.includes('canDeleteRestaurant') && !(current.station === 'bar' && granted.includes('canDeleteBarMenu'))) return res.status(403).json({ error: 'You do not have permission to remove this menu item.' })
    await prisma.restaurantMenuEntry.delete({ where: { id: current.id } })
    res.json({ message: 'Menu entry removed. Inventory and historical sales were not deleted.' })
  } catch (error) { handleBranchError(res, error) }
})

router.get('/orders', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canViewBarQueue', 'canUpdateBarQueue', 'canCollectBarPayments', 'canSplitBarBills']), requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { status, tableId } = req.query
    const collectorOnly = hasBarPaymentCollectionOnlyAccess(req)
    const where = orderScopeWhere(scope, {
      ...(status ? { status } : {}),
      ...(tableId ? { tableId } : {}),
      ...(collectorOnly ? { status: { notIn: ['completed', 'cancelled'] }, paymentStatus: 'unpaid', items: { some: { station: 'bar' }, every: { station: 'bar' } } } : {}),
    })
    const standaloneBar = hasBarOnlyAccess(req)
    const orders = await prisma.restaurantOrder.findMany({
      where,
      include: {
        items: { include: { product: true } },
        table: true,
        waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } },
        tips: true,
        delivery: true,
        customer: true,
      },
      orderBy: { createdAt: 'desc' }
    })
    res.json(standaloneBar
      ? orders.filter(order => order.items.some(item => item.station === 'bar')).map(order => ({ ...order, items: order.items.filter(item => item.station === 'bar') }))
      : orders)
  } catch (error) { handleBranchError(res, error) }
})

router.get('/orders/:id', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canViewBarQueue', 'canUpdateBarQueue', 'canCollectBarPayments', 'canSplitBarBills']), requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const collectorOnly = hasBarPaymentCollectionOnlyAccess(req)
    const order = await prisma.restaurantOrder.findFirst({
      where: orderScopeWhere(scope, { id: req.params.id, ...(collectorOnly ? { status: { notIn: ['completed', 'cancelled'] }, paymentStatus: 'unpaid', items: { some: { station: 'bar' }, every: { station: 'bar' } } } : {}) }),
      include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } }, user: { select: { fname: true, lname: true } }, tips: true, delivery: true, customer: true }
    })
    if (!order) return res.status(404).json({ message: 'Order not found' })
    if (hasBarOnlyAccess(req)) {
      if (!order.items.some(item => item.station === 'bar')) return res.status(404).json({ message: 'Order not found' })
      order.items = order.items.filter(item => item.station === 'bar')
    }
    res.json(order)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/orders', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant'], ['canCreateBarOrders']), requireModuleFeature('restaurant.orders', 'bar'), requireTransactionQuota, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { tableId, waiterId, customerId, orderType, items, specialInstructions } = req.body
    const guestCount = Number(req.body?.guestCount ?? 1)
    const standaloneBar = hasBarOnlyAccess(req)
    const effectiveOrderType = standaloneBar ? 'bar' : orderType
    if (!effectiveOrderType || !['dine_in', 'takeaway', 'delivery', 'bar'].includes(effectiveOrderType)) return res.status(400).json({ error: 'Choose a valid order type.' })
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 100) return res.status(400).json({ error: 'Enter a party size between 1 and 100.' })
    if (effectiveOrderType === 'dine_in' && !tableId) return res.status(400).json({ error: 'Table is required for dine-in orders' })
    if (effectiveOrderType === 'bar' && !hasFeatureAccess(req.tenantFeatures || new Set(), 'bar')) return res.status(403).json({ error: 'Bar service is not enabled for this business.' })
    if (tableId && effectiveOrderType === 'bar' && !hasFeatureAccess(req.tenantFeatures || new Set(), 'bar.tables')) return res.status(403).json({ error: 'Bar floor and table service is not enabled.' })
    if (tableId && effectiveOrderType === 'dine_in' && !hasFeatureAccess(req.tenantFeatures || new Set(), 'restaurant.tables')) return res.status(403).json({ error: 'Restaurant table service is not enabled.' })
    if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'At least one item is required' })
    if (items.some(i => !i.productId || i.quantity < 1)) return res.status(400).json({ error: 'All items must have a product and quantity >= 1' })
    const menuProductIds = [...new Set(items.map(item => item.productId))]
    const menuEntries = await prisma.restaurantMenuEntry.findMany({
      where: menuEntryScopeWhere(scope, { productId: { in: menuProductIds }, isAvailable: true, product: { isActive: true } }),
      select: { productId: true, price: true, station: true, product: { select: { baseUnit: true, contentsUnit: true, contentsPerBaseUnit: true, units: { select: { unitName: true, conversionFactor: true } } } } },
    })
    const menuByProductId = new Map(menuEntries.map(entry => [entry.productId, entry]))
    if (menuEntries.length !== menuProductIds.length) return res.status(400).json({ error: 'One or more selected items are unavailable or not on the restaurant menu.' })
    if (standaloneBar && menuEntries.some(entry => entry.station !== 'bar')) return res.status(403).json({ error: 'Standalone Bar orders can only include items assigned to the bar station.' })
    if (effectiveOrderType === 'bar' && menuEntries.some(entry => entry.station !== 'bar')) return res.status(400).json({ error: 'Bar service orders can only include bar menu items.' })
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    if (menuEntries.some(entry => entry.station === 'bar') && !granted.includes('*') && !granted.includes('canCreateBarOrders')) return res.status(403).json({ error: 'You do not have permission to create bar orders.' })
    if (menuEntries.some(entry => entry.station !== 'bar') && !granted.includes('*') && !granted.includes('canCreateRestaurant')) return res.status(403).json({ error: 'You do not have permission to create restaurant orders.' })
    const waiterFeatureEnabled = effectiveOrderType === 'bar'
      ? hasFeatureAccess(req.tenantFeatures || new Set(), 'bar.waiters')
      : hasFeatureAccess(req.tenantFeatures || new Set(), 'restaurant.waiters')
    if (waiterId) {
      if (!waiterFeatureEnabled) return res.status(403).json({ error: 'Waiter selection is not enabled for this business.' })
      const waiter = await prisma.waiter.findFirst({ where: scopedWhere(scope, { id: waiterId, isActive: true }) })
      if (!waiter) return res.status(400).json({ error: 'Choose an active server from this business and branch.' })
      if (!waiter.pinHash) return res.status(403).json({ error: 'This server needs a PIN set by a restaurant manager.' })
      let session
      try { session = jwt.verify(String(req.headers['x-restaurant-waiter-session'] || ''), getJwtSecret()) } catch { session = null }
      if (!session || session.typ !== 'restaurant_waiter_session' || session.tenantId !== scope.tenantId || session.userId !== req.user.id || session.waiterId !== waiter.id || session.pinUpdatedAt !== waiter.pinUpdatedAt.getTime()) {
        return res.status(403).json({ error: 'Confirm this server’s PIN again before taking an order.', code: 'WAITER_PIN_REQUIRED' })
      }
    } else if (waiterFeatureEnabled) {
      const activeWaiters = await prisma.waiter.count({ where: scopedWhere(scope, { isActive: true }) })
      if (activeWaiters > 0) return res.status(400).json({ error: 'Select a server and confirm their PIN before taking an order.', code: 'WAITER_PIN_REQUIRED' })
    }

    if (customerId) {
      const customer = await prisma.customer.findFirst({ where: scopedWhere(scope, { id: customerId, status: 'active' }) })
      if (!customer) return res.status(400).json({ error: 'Choose an active customer from this business and branch.' })
    }

    // Generate a collision-proof order number; sequential counts race under
    // concurrent requests and violate the (tenantId, orderNo) unique index.
    const orderNo = `ORD-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`

    // Calculate totals
    let subtotal = 0
    const baseOrderItems = items.map(item => {
      const menuEntry = menuByProductId.get(item.productId)
      const price = Number(menuEntry.price)
      const total = price * item.quantity
      return {
        productId: item.productId,
        quantity: item.quantity,
        price,
        discount: 0,
        total,
        station: menuEntry.station,
        specialInstructions: item.specialInstructions,
        promotionId: typeof item.promotionId === 'string' && item.promotionId.trim() ? item.promotionId.trim().slice(0, 64) : null,
      }
    })
    const features = req.tenantFeatures || await getTenantFeatures(scope.tenantId)
    const usesBarHappyHour = effectiveOrderType === 'bar' && (standaloneBar || isBarModuleRequest(req))
    const happyHourFeature = usesBarHappyHour ? 'bar.happy_hour' : 'restaurant.happy_hour'
    const tenant = await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { timezone: true } })
    const happyHourRules = hasFeatureAccess(features, happyHourFeature)
      ? await loadActiveHappyHourRules(prisma, { tenantId: scope.tenantId, branchId: scope.branchId, timezone: tenant?.timezone })
      : []
    const pricedItems = applyHappyHourToItems(baseOrderItems, happyHourRules, new Map(menuEntries.map(entry => [entry.productId, entry.product])))
    subtotal = baseOrderItems.reduce((sum, item) => sum + item.total, 0)
    const total = pricedItems.reduce((sum, item) => sum + item.total, 0)
    const discount = pricedItems.reduce((sum, item) => sum + item.discount, 0)

    const order = await prisma.$transaction(async tx => {
      let tableState = null
      if (tableId) tableState = await lockAndCheckTable(tx, { tableId, tenantId: scope.tenantId, branchId: scope.branchId, guestCount })
      const created = await tx.restaurantOrder.create({
        data: {
          orderNo, tenantId: scope.tenantId, branchId: scope.branchId,
          tableId: tableId || null, guestCount, waiterId, customerId, userId: req.user.id,
          orderType: effectiveOrderType,
          status: 'pending',
          subtotal,
          discount,
          total,
          specialInstructions,
          items: { create: pricedItems.map(({ promotionId, ...item }) => item) }
        },
        include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } }, customer: true, user: { select: { fname: true, lname: true } } }
      })
      if (tableId) {
        await tx.restaurantTable.update({ where: { id: tableId }, data: { status: tableState.seatedCount >= tableState.groupCapacity ? 'occupied' : 'available' } })
        if (tableState.groupIds.length > 1) await tx.restaurantTable.updateMany({ where: { id: { in: tableState.groupIds.slice(1) }, tenantId: scope.tenantId }, data: { status: 'occupied' } })
      }
      return created
    }, { isolationLevel: 'Serializable' })

    res.status(201).json(order)
  } catch (error) { handleBranchError(res, error) }
})

// Update order status
router.put('/orders/:id/status', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canDeleteRestaurant', 'canCancelRestaurantOrders'], ['canEditBarOrders', 'canCancelBarOrders', 'canUpdateBarQueue']), requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const { status } = req.body
    if (!['preparing', 'ready', 'served', 'completed', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid order status.' })
    if (status === 'completed') return res.status(400).json({ error: 'Use Complete and pay to finish an order so the sale, stock deduction and payment are recorded together.' })
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    const scope = await resolveBranchScope(prisma, req)
    const standaloneBar = hasBarOnlyAccess(req)
    const canCancelOrder = granted.includes('*') || granted.includes('canDeleteRestaurant') || granted.includes('canCancelRestaurantOrders') || granted.includes('canCancelBarOrders')
    if (status === 'cancelled' && !canCancelOrder) return res.status(403).json({ error: 'You do not have permission to cancel orders.' })
    if (!granted.includes('*') && !(standaloneBar ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant')) && !(status === 'cancelled' && canCancelOrder) && !['preparing', 'ready', 'served'].includes(status)) return res.status(403).json({ error: 'Bar queue permission only allows serving bar orders.' })
    const existingOrder = await prisma.restaurantOrder.findFirst({ where: orderScopeWhere(scope, { id: req.params.id }), include: { items: true } })
    if (!existingOrder || (standaloneBar && existingOrder.items.some(item => item.station !== 'bar'))) return res.status(404).json({ message: 'Order not found' })
    if (existingOrder.status === 'completed' && status !== 'completed') return res.status(409).json({ error: 'Completed orders are retained for reporting and audit. They cannot be changed or cancelled.' })
    if (status === 'cancelled' && (existingOrder.saleId || existingOrder.stockDeductedAt)) return res.status(409).json({ error: 'This order has already been served and its stock or sale recorded. Use an authorized credit note or correction; cancellation will not silently restore consumed stock or erase the waiter balance.' })
    const isBarOrder = existingOrder.items.length > 0 && existingOrder.items.every(item => item.station === 'bar')
    const canManageBarOrder = granted.includes('*') || (standaloneBar ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant'))
    const barQueueOnly = !canManageBarOrder && granted.includes('canUpdateBarQueue')
    if (barQueueOnly && !isBarOrder && status !== 'cancelled') return res.status(403).json({ error: 'Bar queue access cannot update restaurant kitchen orders.' })
    if (barQueueOnly && isBarOrder && status !== 'served' && !(status === 'cancelled' && granted.includes('canCancelBarOrders'))) {
      return res.status(403).json({ error: 'Bar service access only allows marking an order served; bar orders do not use kitchen preparation stages.' })
    }
    if (status === 'served' && existingOrder.status !== 'ready' && !(isBarOrder && ['pending', 'preparing'].includes(existingOrder.status))) {
      return res.status(409).json({ error: isBarOrder ? 'This bar order cannot be served from its current status.' : 'The kitchen must mark this restaurant order ready before it can be served.' })
    }
    if (standaloneBar && !granted.includes('*') && !granted.includes('canEditBarOrders') && !granted.includes('canUpdateBarQueue') && !(status === 'cancelled' && canCancelOrder)) return res.status(403).json({ error: 'You do not have permission to update bar orders.' })
    if (status === 'served' && isBarOrder) {
      const wasAlreadyServed = existingOrder.status === 'served'
      const hadSale = Boolean(existingOrder.saleId)
      const servedOrder = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${existingOrder.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
        const current = await tx.restaurantOrder.findFirst({
          where: orderScopeWhere(scope, { id: existingOrder.id }),
          include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true }, }, customer: true },
        })
        if (!current) throw Object.assign(new Error('Order not found.'), { statusCode: 404 })
        if (current.saleId) return current
        if (!['pending', 'preparing', 'ready', 'served'].includes(current.status)) throw Object.assign(new Error('This Bar order can no longer be served.'), { statusCode: 409 })
        if (!current.items.length || current.items.some(item => item.station !== 'bar')) throw Object.assign(new Error('Only Bar orders can use waiter settlement.'), { statusCode: 409 })
        await tx.restaurantOrder.update({ where: { id: current.id }, data: { status: 'served' } })
        await tx.restaurantOrderItem.updateMany({ where: { orderId: current.id, status: { in: ['pending', 'preparing', 'ready'] } }, data: { status: 'served' } })
        const refreshed = await tx.restaurantOrder.findUnique({
          where: { id: current.id },
          include: { items: { include: { product: true } }, waiter: { select: { id: true, name: true } }, customer: true },
        })
        return recognizeServedOrder(tx, req.user, refreshed)
      }, { isolationLevel: 'Serializable' })
      if (!wasAlreadyServed) await notifyOrderServed({ tenantId: scope.tenantId, order: servedOrder, actorName: [req.user?.fname, req.user?.lname].filter(Boolean).join(' ').trim() || req.user?.email || null })
      if (servedOrder?.saleId && !hadSale) await notifyRestaurantSale({ tenantId: scope.tenantId, sale: { id: servedOrder.saleId }, user: req.user })
      return res.json(servedOrder)
    }
    // Stock is relieved when any order is served, not only at payment — a
    // served-then-cancelled order must not leave consumed stock on hand. A
    // served order also gets its unpaid sale immediately so revenue is
    // recognized at serve time for every station, not only Bar.
    const servePending = status === 'served' && !existingOrder.saleId && !['served', 'completed', 'cancelled'].includes(existingOrder.status)
    let servedSaleId = null
    const order = servePending
      ? await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${existingOrder.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
          const current = await tx.restaurantOrder.findFirst({
            where: orderScopeWhere(scope, { id: existingOrder.id }),
            include: { items: { include: { product: true } }, table: { select: { name: true } }, waiter: { select: { id: true, name: true } }, customer: true },
          })
          if (!current) throw Object.assign(new Error('Order not found.'), { statusCode: 404 })
          const canRecognize = !current.saleId && !current.stockDeductedAt && current.status === 'ready' && current.items.length > 0
          if (canRecognize) {
            await tx.restaurantOrder.update({ where: { id: current.id }, data: { status: 'served' } })
            const recognized = await recognizeServedOrder(tx, req.user, current)
            servedSaleId = recognized?.saleId || null
            return recognized
          }
          const alreadyServed = current.stockDeductedAt || current.saleId || ['served', 'completed', 'cancelled'].includes(current.status)
          if (!alreadyServed) await deductRestaurantOrderInventory(tx, current.tenantId, current.items)
          return tx.restaurantOrder.update({
            where: { id: current.id },
            data: { status, ...(alreadyServed ? {} : { stockDeductedAt: new Date() }) },
            include: { items: true, table: true },
          })
        }, { isolationLevel: 'Serializable' })
      : await prisma.restaurantOrder.update({
          where: { id: existingOrder.id },
          data: { status },
          include: { items: true, table: true }
        })

    // Update table status when order completed/cancelled
    if (status === 'completed' || status === 'cancelled') {
      await updateTableAfterOrderChange(prisma, order.tableId, scope.tenantId, scope.branchId, status === 'completed' ? 'cleaning' : 'available')
    }

    // Update item statuses
    if (status === 'preparing') {
      await prisma.restaurantOrderItem.updateMany({ where: { orderId: order.id, status: 'pending' }, data: { status: 'preparing' } })
    } else if (status === 'ready') {
      await prisma.restaurantOrderItem.updateMany({ where: { orderId: order.id, status: 'preparing' }, data: { status: 'ready' } })
    } else if (status === 'served') {
      await prisma.restaurantOrderItem.updateMany({ where: { orderId: order.id, status: { in: isBarOrder ? ['pending', 'preparing', 'ready'] : ['ready'] } }, data: { status: 'served' } })
    }

    if (status === 'served' && existingOrder.status !== 'served') {
      await notifyOrderServed({ tenantId: scope.tenantId, order, actorName: [req.user?.fname, req.user?.lname].filter(Boolean).join(' ').trim() || req.user?.email || null })
    }
    if (servedSaleId) await notifyRestaurantSale({ tenantId: scope.tenantId, sale: { id: servedSaleId }, user: req.user })

    res.json(order)
  } catch (error) { handleBranchError(res, error) }
})

// Update individual item status (kitchen display)
router.put('/orders/:id/items/:itemId/status', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarOrders', 'canUpdateBarQueue']), requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const { status } = req.body
    if (!['pending', 'preparing', 'ready', 'served'].includes(status)) {
      return res.status(400).json({ error: 'Invalid kitchen item status' })
    }
    const scope = await resolveBranchScope(prisma, req)
    const existing = await prisma.restaurantOrderItem.findFirst({
      where: { id: req.params.itemId, orderId: req.params.id, order: { tenantId: scope.tenantId } },
      select: { id: true, station: true },
    })
    if (!existing) return res.status(404).json({ error: 'Order item not found' })
    const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    const barModuleRequest = isBarModuleRequest(req)
    if (existing.station === 'bar' && !granted.includes('*') && !(barModuleRequest ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant')) && !granted.includes('canUpdateBarQueue')) return res.status(403).json({ error: 'You do not have permission to update bar tickets.' })
    if (granted.includes('canUpdateBarQueue') && !granted.includes('*') && !(barModuleRequest ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant')) && (existing.station !== 'bar' || status !== 'served')) return res.status(403).json({ error: 'Bar service access only allows marking bar items served.' })
    if (existing.station !== 'bar' && !granted.includes('*') && !granted.includes('canEditRestaurant')) return res.status(403).json({ error: 'You do not have permission to update kitchen tickets.' })
    const features = await getTenantFeatures(scope.tenantId)
    const stationFeatureEnabled = existing.station === 'bar'
      ? hasFeatureAccess(features, 'bar') || hasFeatureAccess(features, 'restaurant.bar')
      : hasFeatureAccess(features, 'restaurant.kitchen')
    if (!stationFeatureEnabled) {
      return res.status(403).json({ error: 'This service station is not enabled for this business' })
    }
    const item = await prisma.restaurantOrderItem.update({ where: { id: existing.id }, data: { status } })
    res.json(item)
  } catch (error) { handleBranchError(res, error) }
})

// Move order to different table
router.put('/orders/:id/move', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarOrders']), loadUserPermissions, requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const { tableId } = req.body
    const scope = await resolveBranchScope(prisma, req)
    const order = await prisma.$transaction(async tx => {
      const existing = await tx.restaurantOrder.findFirst({
        where: orderScopeWhere(scope, { id: req.params.id }),
        include: { items: { select: { station: true } } },
      })
      if (!existing) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const barOnly = hasBarOnlyAccess(req)
      if (barOnly && existing.items.some(item => item.station !== 'bar')) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
      if (!granted.includes('*') && !(barOnly ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant'))) {
        throw Object.assign(new Error('You do not have permission to move this order.'), { statusCode: 403 })
      }
      if (barOnly && !hasFeatureAccess(req.tenantFeatures || await getTenantFeatures(scope.tenantId), 'bar.tables')) {
        throw Object.assign(new Error('Bar Floor & Tables is not enabled for this business.'), { statusCode: 403 })
      }
      if (tableId) {
        const table = await tx.restaurantTable.findFirst({ where: scopedWhere(scope, { id: tableId }) })
        if (!table) throw Object.assign(new Error('Table not found'), { statusCode: 404 })
        await lockAndCheckTable(tx, { tableId, tenantId: scope.tenantId, branchId: scope.branchId, guestCount: Number(existing.guestCount || 1), excludeOrderId: existing.id })
      }
      const updated = await tx.restaurantOrder.update({ where: { id: existing.id }, data: { tableId } })
      if (existing.tableId) await updateTableAfterOrderChange(tx, existing.tableId, scope.tenantId, scope.branchId, 'available')
      if (tableId) await updateTableAfterOrderChange(tx, tableId, scope.tenantId, scope.branchId, 'available')
      return updated
    })
    res.json(order)
  } catch (error) { handleBranchError(res, error) }
})

// Complete order and create sale
router.post('/orders/:id/complete', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarOrders', 'canCollectBarPayments']), loadUserPermissions, requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const { paymentMethod, discount, tipAmount, tipWaiterId } = req.body
    const method = String(paymentMethod || 'cash').toLowerCase()
    if (!['cash', 'safe', 'card', 'mobile_money', 'bank_transfer'].includes(method)) return res.status(400).json({ error: 'Choose a supported payment method.' })
    const scope = await resolveBranchScope(prisma, req)
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${req.params.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const order = await tx.restaurantOrder.findFirst({
        where: orderScopeWhere(scope, { id: req.params.id }),
        include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true, cashAccountId: true } }, customer: true }
      })
      if (!order) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      if (hasBarOnlyAccess(req) && order.items.some(item => item.station !== 'bar')) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
      const collectorOnly = hasBarPaymentCollectionOnlyAccess(req)
      const barOnlyOrder = order.items.length > 0 && order.items.every(item => item.station === 'bar')
      const existingServedSale = order.saleId
        ? await tx.sale.findFirst({ where: { id: order.saleId, tenantId: order.tenantId }, include: { items: { include: { product: true } } } })
        : null
      const settlingServedSale = existingServedSale?.paymentMethod === 'waiter_due' && order.paymentStatus !== 'paid'
      if (order.saleId && !settlingServedSale) {
        throw Object.assign(new Error('This order is already linked to a settled sale and cannot be completed again.'), { statusCode: 409 })
      }
      const accountingConfig = settlingServedSale ? await getReceivablesAccountingConfig(tx, order.tenantId) : null
      const waiterDueJournalPosted = Boolean(settlingServedSale && accountingConfig?.isEnabled && await tx.journalEntry.findFirst({
        where: { tenantId: order.tenantId, sourceType: { in: SERVED_ORDER_SALE_SOURCE_TYPES }, sourceId: existingServedSale.id },
        select: { id: true },
      }))
      const assignedBarCollector = barOnlyOrder && (granted.includes('*') || granted.includes('canCollectBarPayments'))
      if (collectorOnly && (!hasBarOnlyAccess(req) || !barOnlyOrder)) throw Object.assign(new Error('Bar payment collection only applies to bar orders.'), { statusCode: 404 })
      if (!granted.includes('*') && !(barOnlyOrder ? granted.includes('canEditBarOrders') : granted.includes('canEditRestaurant')) && !collectorOnly) {
        throw Object.assign(new Error('You do not have permission to complete this order.'), { statusCode: 403 })
      }
      if (order.status === 'completed' || order.status === 'cancelled') throw Object.assign(new Error('Order is already completed or cancelled.'), { statusCode: 409 })
      if (collectorOnly && (order.status !== 'served' || order.paymentStatus !== 'unpaid')) throw Object.assign(new Error('Only served, unpaid bar orders can be collected.'), { statusCode: 409 })
      if (collectorOnly && (Number(discount || 0) !== 0 || Number(tipAmount || 0) !== 0 || tipWaiterId)) {
        throw Object.assign(new Error('Discounts and tips require an authorized bar manager.'), { statusCode: 403 })
      }

      const finalDiscount = Number(discount) || 0
      const finalTip = Number(tipAmount) || 0
      if (settlingServedSale && finalDiscount !== 0) {
        throw Object.assign(new Error('This served order is already recorded. Discounts require a separate authorized correction; settle the recorded amount plus any tip.'), { statusCode: 409 })
      }
      if (!Number.isFinite(finalDiscount) || finalDiscount < 0 || finalDiscount > Number(order.total)) throw Object.assign(new Error('Discount must be between zero and the remaining order total.'), { statusCode: 400 })
      if (!Number.isFinite(finalTip) || finalTip < 0) throw Object.assign(new Error('Tip must be zero or greater.'), { statusCode: 400 })
      const promotionDiscount = order.items.reduce((sum, item) => sum + Number(item.discount || 0), 0)
      const total = Number(order.total) - finalDiscount + finalTip
      const receiptNo = `RCP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
      const saleItems = await Promise.all(order.items.map(async item => {
        const recipe = await tx.recipe.findFirst({
          where: { productId: item.productId, tenantId: order.tenantId, isActive: true },
          include: { ingredients: { include: { product: { select: { cost: true } } } } },
        })
        const cost = recipe
          ? recipe.ingredients.reduce((sum, ingredient) => sum + Number(ingredient.product.cost || 0) * Number(ingredient.quantity || 0), 0)
          : Number(item.product.cost || 0)
        return { productId: item.productId, quantity: item.quantity, price: item.price, cost, discount: item.discount, total: item.total }
      }))
      const sale = settlingServedSale ? existingServedSale : await tx.sale.create({
        data: {
          receiptNo, tenantId: order.tenantId, branchId: order.branchId,
          userId: req.user.id,
          servedBy: order.waiter?.name || [req.user.fname, req.user.lname].filter(Boolean).join(' ').trim() || req.user.email || 'Server not recorded',
          customerName: order.customer?.name || null,
          subtotal: order.subtotal,
          discount: promotionDiscount + finalDiscount,
          tax: 0,
          total,
          paymentMethod: method,
          status: 'completed',
          items: { create: saleItems }
        }
      })

      // A tip is collected on top of the recorded served amount: the sale total
      // grows by the tip and the settlement journal splits it into due
      // receivable (recorded amount) + tip revenue, mirroring a fresh sale.
      const settlementTip = settlingServedSale ? finalTip : 0
      const collectedSale = settlementTip > 0 ? { ...sale, total: Number(sale.total) + settlementTip } : sale
      await recordRestaurantSaleCollection(tx, req, {
        tenantId: order.tenantId,
        branchId: order.branchId,
        paymentMethod: method,
        cashAccountId: assignedBarCollector ? (req.userCashAccountId || req.user?.cashAccountId) : (order.waiter ? order.waiter.cashAccountId : (req.userCashAccountId || req.user?.cashAccountId)),
        waiterId: assignedBarCollector ? null : (order.waiter?.id || null),
        allowAssignedPaymentCollection: assignedBarCollector,
        settleWaiterDue: waiterDueJournalPosted,
        settlementTipAmount: settlementTip,
        sale: { ...collectedSale, items: order.items.map((item, index) => ({ ...item, cost: saleItems[index]?.cost })) },
      })

      let deductedStockNow = false
      if (settlingServedSale) {
        await tx.sale.update({ where: { id: sale.id }, data: { paymentMethod: method, total: collectedSale.total, amountPaid: collectedSale.total, collectedById: req.user.id, branchId: sale.branchId || order.branchId || scope.branchId || null, notes: `Served ${barOnlyOrder ? 'Bar' : 'Restaurant'} order ${order.orderNo}; balance settled by ${method}.` } })
      } else if (!order.stockDeductedAt) {
        await deductRestaurantOrderInventory(tx, order.tenantId, order.items)
        deductedStockNow = true
      }
      let tipWaiter = null
      if (finalTip > 0 && tipWaiterId) {
        tipWaiter = await tx.waiter.findFirst({ where: scopedWhere(scope, { id: tipWaiterId, isActive: true }), select: { id: true } })
        if (!tipWaiter) throw Object.assign(new Error('Choose an active server from this business and branch for the tip.'), { statusCode: 400 })
      }
      if (finalTip > 0) {
        await tx.tip.create({
          data: { tenantId: order.tenantId, orderId: order.id, waiterId: tipWaiter?.id || null, userId: req.user.id, amount: finalTip, tipType: 'amount' }
        })
      }
      const updatedOrder = await tx.restaurantOrder.update({
        where: { id: order.id },
        data: { status: 'completed', paymentStatus: 'paid', paymentMethod, discount: promotionDiscount + finalDiscount, tipAmount: finalTip, total, saleId: sale.id, branchId: order.branchId || scope.branchId || null, ...(deductedStockNow ? { stockDeductedAt: new Date() } : {}) }
      })
      if (order.tableId) await updateTableAfterOrderChange(tx, order.tableId, order.tenantId, order.branchId, 'cleaning')
      return { order: updatedOrder, sale }
    }, { isolationLevel: 'Serializable' })

    await notifyRestaurantSale({ tenantId: scope.tenantId, sale: { id: result.sale?.id }, user: req.user })
    res.json(result)
  } catch (error) { handleBranchError(res, error) }
})

// Adjust items on a served, unpaid tab. The unsettled waiter_due sale is
// voided (cancelled + journal reversed) and recreated from the corrected
// items; stock is restored for removed lines and deducted for added lines.
router.post('/orders/:id/adjust-items', authenticateToken, requireRestaurantOrBarPermission(['canAdjustOrderItems'], ['canAdjustOrderItems']), loadUserPermissions, requireModuleFeature('restaurant.orders', 'bar'), async (req, res) => {
  try {
    const { items } = req.body
    if (!Array.isArray(items) || items.length === 0 || items.length > 60) return res.status(400).json({ error: 'Send the full corrected item list (1-60 items).' })
    if (items.some(i => !i.productId || !Number.isInteger(Number(i.quantity)) || Number(i.quantity) < 1)) return res.status(400).json({ error: 'All items must have a product and a whole quantity of at least 1.' })
    const scope = await resolveBranchScope(prisma, req)
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${req.params.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const order = await tx.restaurantOrder.findFirst({
        where: orderScopeWhere(scope, { id: req.params.id }),
        include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true, cashAccountId: true } }, customer: true },
      })
      if (!order) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const barOnly = hasBarOnlyAccess(req)
      if (barOnly && order.items.some(item => item.station !== 'bar')) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      if (order.status !== 'served') throw Object.assign(new Error('Only served orders can be adjusted. Use order editing before serving.'), { statusCode: 409 })
      if (order.paymentStatus === 'paid') throw Object.assign(new Error('This order is already paid. Process a return from the Returns page instead.'), { statusCode: 409 })
      const linkedSale = order.saleId
        ? await tx.sale.findFirst({ where: { id: order.saleId, tenantId: order.tenantId } })
        : null
      const adjustableSale = linkedSale && linkedSale.paymentMethod === 'waiter_due' ? linkedSale : null
      if (order.saleId && !adjustableSale) throw Object.assign(new Error('This order is linked to a settled sale. Use the Returns page for corrections.'), { statusCode: 409 })

      const menuProductIds = [...new Set(items.map(item => item.productId))]
      const menuEntries = await tx.restaurantMenuEntry.findMany({
        where: menuEntryScopeWhere(scope, { productId: { in: menuProductIds }, isAvailable: true, product: { isActive: true } }),
        select: { productId: true, price: true, station: true, product: { select: { baseUnit: true, contentsUnit: true, contentsPerBaseUnit: true, itemType: true, units: { select: { unitName: true, conversionFactor: true } } } } },
      })
      const menuByProductId = new Map(menuEntries.map(entry => [entry.productId, entry]))
      if (menuEntries.length !== menuProductIds.length) throw Object.assign(new Error('One or more selected items are unavailable or not on the restaurant menu.'), { statusCode: 400 })
      if (barOnly && menuEntries.some(entry => entry.station !== 'bar')) throw Object.assign(new Error('Standalone Bar orders can only include items assigned to the bar station.'), { statusCode: 403 })
      if (order.orderType === 'bar' && menuEntries.some(entry => entry.station !== 'bar')) throw Object.assign(new Error('Bar service orders can only include bar menu items.'), { statusCode: 400 })
      const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
      if (!granted.includes('*') && !granted.includes('canAdjustOrderItems')) throw Object.assign(new Error('You do not have permission to adjust order items.'), { statusCode: 403 })

      const baseOrderItems = items.map(item => {
        const menuEntry = menuByProductId.get(item.productId)
        const price = Number(menuEntry.price)
        return {
          productId: item.productId,
          quantity: Number(item.quantity),
          price,
          discount: 0,
          total: price * Number(item.quantity),
          station: menuEntry.station,
          specialInstructions: item.specialInstructions,
          promotionId: typeof item.promotionId === 'string' && item.promotionId.trim() ? item.promotionId.trim().slice(0, 64) : null,
        }
      })
      const features = req.tenantFeatures || await getTenantFeatures(scope.tenantId)
      const usesBarHappyHour = order.orderType === 'bar' && (barOnly || isBarModuleRequest(req))
      const happyHourFeature = usesBarHappyHour ? 'bar.happy_hour' : 'restaurant.happy_hour'
      const tenant = await tx.tenant.findUnique({ where: { id: scope.tenantId }, select: { timezone: true } })
      const happyHourRules = hasFeatureAccess(features, happyHourFeature)
        ? await loadActiveHappyHourRules(tx, { tenantId: scope.tenantId, branchId: scope.branchId, timezone: tenant?.timezone })
        : []
      const pricedItems = applyHappyHourToItems(baseOrderItems, happyHourRules, new Map(menuEntries.map(entry => [entry.productId, entry.product])))
      const subtotal = baseOrderItems.reduce((sum, item) => sum + item.total, 0)
      const total = pricedItems.reduce((sum, item) => sum + item.total, 0)
      const discount = pricedItems.reduce((sum, item) => sum + item.discount, 0)

      // Stock delta per menu product: restore removed quantities first so a
      // same-product swap never trips the insufficient-stock guard, then
      // deduct added quantities through the recipe-aware service.
      const oldQtyByProduct = new Map()
      for (const item of order.items) oldQtyByProduct.set(item.productId, (oldQtyByProduct.get(item.productId) || 0) + Number(item.quantity || 0))
      const newQtyByProduct = new Map()
      for (const item of pricedItems) newQtyByProduct.set(item.productId, (newQtyByProduct.get(item.productId) || 0) + Number(item.quantity || 0))
      const deltaProductIds = [...new Set([...oldQtyByProduct.keys(), ...newQtyByProduct.keys()])]
        .filter(productId => (newQtyByProduct.get(productId) || 0) !== (oldQtyByProduct.get(productId) || 0))
      const deltaProducts = deltaProductIds.length
        ? await tx.product.findMany({ where: { tenantId: scope.tenantId, id: { in: deltaProductIds } }, select: { id: true, itemType: true } })
        : []
      const itemTypeByProductId = new Map(deltaProducts.map(product => [product.id, product.itemType]))
      const recipeCache = new Map()
      const recipeFor = async (productId) => {
        if (!recipeCache.has(productId)) {
          recipeCache.set(productId, await tx.recipe.findFirst({
            where: { productId, tenantId: scope.tenantId, isActive: true },
            include: { ingredients: true },
          }))
        }
        return recipeCache.get(productId)
      }
      for (const productId of deltaProductIds) {
        const delta = (newQtyByProduct.get(productId) || 0) - (oldQtyByProduct.get(productId) || 0)
        if (delta >= 0) continue
        const restoreQty = -delta
        const recipe = await recipeFor(productId)
        if (recipe?.ingredients?.length) {
          for (const ingredient of recipe.ingredients) {
            const restoredQty = Number(ingredient.quantity || 0) * restoreQty
            if (restoredQty > 0) await tx.product.update({ where: { id: ingredient.productId }, data: { quantity: { increment: restoredQty } } })
          }
        } else if (itemTypeByProductId.get(productId) !== 'service') {
          await tx.product.update({ where: { id: productId }, data: { quantity: { increment: restoreQty } } })
        }
      }
      const deductionItems = deltaProductIds
        .map(productId => ({ productId, quantity: (newQtyByProduct.get(productId) || 0) - (oldQtyByProduct.get(productId) || 0) }))
        .filter(entry => entry.quantity > 0)
        .map(entry => ({ ...entry, product: { itemType: itemTypeByProductId.get(entry.productId) } }))
      if (deductionItems.length) await deductRestaurantOrderInventory(tx, scope.tenantId, deductionItems)

      await tx.restaurantOrderItem.deleteMany({ where: { orderId: order.id } })
      await tx.restaurantOrderItem.createMany({
        data: pricedItems.map(({ promotionId, ...item }) => ({ ...item, orderId: order.id, status: 'served' })),
      })
      await tx.restaurantOrder.update({
        where: { id: order.id },
        data: { subtotal, discount, total, ...(adjustableSale ? { saleId: null } : {}) },
      })

      if (adjustableSale) {
        await tx.sale.update({
          where: { id: adjustableSale.id },
          data: { status: 'cancelled', notes: [adjustableSale.notes, `Voided: order ${order.orderNo} items adjusted`].filter(Boolean).join('\n') },
        })
        const serveJournal = await tx.journalEntry.findFirst({
          where: { tenantId: scope.tenantId, sourceId: adjustableSale.id, sourceType: { in: SERVED_ORDER_SALE_SOURCE_TYPES } },
          select: { sourceType: true },
        })
        if (serveJournal) {
          await reverseReceivablesJournal(tx, {
            tenantId: scope.tenantId, sourceType: serveJournal.sourceType, sourceId: adjustableSale.id,
            userId: req.user.id, reason: `Order ${order.orderNo} items adjusted`,
          })
        }
      }

      let recognizedSale = null
      if (adjustableSale) {
        const refreshed = await tx.restaurantOrder.findUnique({
          where: { id: order.id },
          include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true } }, customer: true },
        })
        // Keep the original server's attribution on the recreated tab sale.
        const saleActor = { ...req.user, id: adjustableSale.userId }
        const recognized = await recognizeServedOrder(tx, saleActor, refreshed)
        recognizedSale = recognized?.saleId
          ? await tx.sale.findUnique({ where: { id: recognized.saleId }, select: { id: true, receiptNo: true, total: true } })
          : null
      }

      const finalOrder = await tx.restaurantOrder.findUnique({
        where: { id: order.id },
        include: { items: { include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } }, customer: true, user: { select: { fname: true, lname: true } } },
      })
      return { order: finalOrder, sale: recognizedSale, voidedSaleId: adjustableSale?.id || null }
    }, { isolationLevel: 'Serializable' })
    res.json(result)
  } catch (error) { handleBranchError(res, error) }
})

// Split bill
router.post('/orders/:id/split', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canSplitBarBills']), loadUserPermissions, requireModuleFeature('restaurant.split_bills', 'bar.split_bills'), async (req, res) => {
  try {
    const { splits } = req.body // array of { itemIds: [], paymentMethod, tipAmount }
    if (Array.isArray(splits) && splits.some(split => !['cash', 'safe', 'card', 'mobile_money', 'bank_transfer'].includes(String(split.paymentMethod || 'cash').toLowerCase()))) {
      return res.status(400).json({ error: 'Every bill split needs a supported payment method.' })
    }
    const scope = await resolveBranchScope(prisma, req)
    if (!Array.isArray(splits) || splits.length === 0) return res.status(400).json({ error: 'Add at least one bill split.' })
    const sales = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${req.params.id} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
      const order = await tx.restaurantOrder.findFirst({
        where: orderScopeWhere(scope, { id: req.params.id }),
        include: { items: { include: { product: true } }, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true, cashAccountId: true } }, customer: true }
      })
      if (!order) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const barOnly = hasBarOnlyAccess(req)
      if (barOnly && order.items.some(item => item.station !== 'bar')) throw Object.assign(new Error('Order not found'), { statusCode: 404 })
      const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
      if (!granted.includes('*') && !granted.includes('canEditRestaurant') && !(barOnly && (granted.includes('canEditBarOrders') || granted.includes('canSplitBarBills')))) {
        throw Object.assign(new Error('You do not have permission to split this bill.'), { statusCode: 403 })
      }
      if (order.status === 'completed' || order.status === 'cancelled') throw Object.assign(new Error('Order is already completed or cancelled.'), { statusCode: 409 })

      // Serving an order now records an unpaid sale up front. If that sale is
      // still unsettled we void it (cancel + reverse its journal) before
      // creating the per-split sales; a settled sale still blocks splitting.
      if (order.saleId) {
        const linkedSale = await tx.sale.findFirst({ where: { id: order.saleId, tenantId: order.tenantId } })
        const unsettled = linkedSale && linkedSale.paymentMethod === 'waiter_due' && order.paymentStatus !== 'paid'
        if (!unsettled) throw Object.assign(new Error('This order is already linked to a settled sale. Settle the existing sale instead of splitting it into new sales.'), { statusCode: 409 })
        await tx.sale.update({
          where: { id: linkedSale.id },
          data: { status: 'cancelled', notes: [linkedSale.notes, `Voided: order ${order.orderNo} split into separate bills`].filter(Boolean).join('\n') },
        })
        const serveJournal = await tx.journalEntry.findFirst({
          where: { tenantId: order.tenantId, sourceId: linkedSale.id, sourceType: { in: SERVED_ORDER_SALE_SOURCE_TYPES } },
          select: { sourceType: true },
        })
        if (serveJournal) {
          await reverseReceivablesJournal(tx, {
            tenantId: order.tenantId, sourceType: serveJournal.sourceType, sourceId: linkedSale.id,
            userId: req.user.id, reason: `Order ${order.orderNo} split into separate bills`,
          })
        }
      }

      const allocations = splits.flatMap(split => Array.isArray(split.itemIds) ? split.itemIds : [])
      const expectedIds = order.items.map(item => item.id)
      if (!expectedIds.length || splits.some(split => !Array.isArray(split.itemIds) || split.itemIds.length === 0) || allocations.length !== expectedIds.length || new Set(allocations).size !== expectedIds.length || expectedIds.some(id => !allocations.includes(id))) {
        throw Object.assign(new Error('Each order item must appear in exactly one bill split.'), { statusCode: 400 })
      }

      // Match the recipe-aware cost used by single-payment completion so split
      // bills do not understate COGS for made-to-order items.
      const costByProductId = new Map()
      await Promise.all([...new Set(order.items.map(item => item.productId))].map(async productId => {
        const recipe = await tx.recipe.findFirst({
          where: { productId, tenantId: order.tenantId, isActive: true },
          include: { ingredients: { include: { product: { select: { cost: true } } } } },
        })
        const fallback = order.items.find(item => item.productId === productId)?.product?.cost
        costByProductId.set(productId, recipe
          ? recipe.ingredients.reduce((sum, ingredient) => sum + Number(ingredient.product.cost || 0) * Number(ingredient.quantity || 0), 0)
          : Number(fallback || 0))
      }))

      const createdSales = []
      let splitTipsTotal = 0
      for (const split of splits) {
        const splitItems = order.items.filter(item => split.itemIds.includes(item.id))
        if (!splitItems.length) throw Object.assign(new Error('Each bill split must contain at least one order item.'), { statusCode: 400 })
        const subtotal = splitItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
        const discount = splitItems.reduce((sum, item) => sum + Number(item.discount || 0), 0)
        const tip = Number(split.tipAmount) || 0
        if (!Number.isFinite(tip) || tip < 0) throw Object.assign(new Error('Tip amount must be zero or greater.'), { statusCode: 400 })
        const total = subtotal - discount + tip
        splitTipsTotal = Math.round((splitTipsTotal + tip) * 100) / 100
        const method = String(split.paymentMethod || 'cash').toLowerCase()
        const receiptNo = `RCP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
        const sale = await tx.sale.create({
          data: {
            receiptNo, tenantId: order.tenantId, branchId: order.branchId,
            userId: req.user.id, servedBy: order.waiter?.name || [req.user.fname, req.user.lname].filter(Boolean).join(' ').trim() || req.user.email || 'Server not recorded', customerName: order.customer?.name || null, subtotal, discount, tax: 0, total,
            paymentMethod: method, status: 'completed',
            items: { create: splitItems.map(item => ({ productId: item.productId, quantity: item.quantity, price: item.price, cost: costByProductId.get(item.productId) || 0, discount: item.discount, total: item.total })) }
          }
        })
        await recordRestaurantSaleCollection(tx, req, {
          tenantId: order.tenantId,
          branchId: order.branchId,
          paymentMethod: method,
          cashAccountId: order.waiter ? order.waiter.cashAccountId : (req.userCashAccountId || req.user?.cashAccountId),
          waiterId: order.waiter?.id || null,
          sale: { ...sale, items: splitItems.map(item => ({ ...item, cost: costByProductId.get(item.productId) || 0 })) },
        })
        if (tip > 0) {
          await tx.tip.create({
            data: { tenantId: order.tenantId, orderId: order.id, waiterId: order.waiter?.id || null, userId: req.user.id, amount: tip, tipType: 'amount' }
          })
        }
        createdSales.push(sale)
      }

      if (!order.stockDeductedAt) await deductRestaurantOrderInventory(tx, order.tenantId, order.items)
      const splitGrandTotal = Math.round(createdSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0) * 100) / 100
      await tx.restaurantOrder.update({ where: { id: order.id }, data: { status: 'completed', paymentStatus: 'paid', tipAmount: splitTipsTotal, total: splitGrandTotal } })
      if (order.tableId) await updateTableAfterOrderChange(tx, order.tableId, order.tenantId, order.branchId, 'cleaning')
      return createdSales
    }, { isolationLevel: 'Serializable' })

    for (const sale of sales) {
      await notifyRestaurantSale({ tenantId: scope.tenantId, sale: { id: sale?.id }, user: req.user })
    }
    res.json({ sales })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// KITCHEN / BAR DISPLAY
// =====================================================
router.get('/kitchen/orders', authenticateToken, requirePermission('canViewRestaurant'), requireFeature('restaurant.kitchen'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const orders = await prisma.restaurantOrder.findMany({
      where: { ...orderScopeWhere(scope), status: { in: ['pending', 'preparing', 'ready'] } },
      include: { items: { where: { station: 'kitchen', status: { in: ['pending', 'preparing', 'ready'] } }, include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } }, user: { select: { fname: true, lname: true } } },
      orderBy: { createdAt: 'asc' }
    })
    res.json(orders.filter(o => o.items.length > 0))
  } catch (error) { handleBranchError(res, error) }
})

router.get('/bar/orders', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant', 'canViewBarOrders', 'canViewBarQueue'], ['canViewBarQueue', 'canUpdateBarQueue']), requireModuleFeature('restaurant.bar', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const orders = await prisma.restaurantOrder.findMany({
      where: { ...orderScopeWhere(scope), status: { in: ['pending', 'preparing', 'ready'] } },
      include: { items: { where: { station: 'bar', status: { in: ['pending', 'preparing', 'ready'] } }, include: { product: true } }, table: true, waiter: { select: { id: true, name: true, phone: true, code: true, isActive: true } }, user: { select: { fname: true, lname: true } } },
      orderBy: { createdAt: 'asc' }
    })
    res.json(orders.filter(o => o.items.length > 0))
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// RESERVATIONS
// =====================================================
router.get('/reservations', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarReservations', 'canCreateBarReservations', 'canEditBarReservations', 'canCancelBarReservations', 'canDeleteBarReservations']), requireModuleFeature('restaurant.reservations', 'bar.reservations'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { date } = req.query
    const where = scopedWhere(scope, date ? { date: new Date(date) } : {})
    const reservations = await prisma.reservation.findMany({
      where, include: { table: true, customer: true }, orderBy: { date: 'asc' }
    })
    res.json(reservations)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/reservations', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant'], ['canCreateBarReservations']), requireModuleFeature('restaurant.reservations', 'bar.reservations'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { tableId, customerId, customerName, customerPhone, date, time, guests, specialRequests } = req.body
    if (!customerName || !customerName.trim()) return res.status(400).json({ error: 'Customer name is required' })
    if (!customerPhone || !customerPhone.trim()) return res.status(400).json({ error: 'Customer phone is required' })
    if (!date) return res.status(400).json({ error: 'Date is required' })
    if (!time) return res.status(400).json({ error: 'Time is required' })
    if (guests === undefined || guests < 1) return res.status(400).json({ error: 'Guests must be at least 1' })
    const reservation = await prisma.reservation.create({
      data: { tenantId: scope.tenantId, branchId: scope.branchId, tableId, customerId, customerName, customerPhone, date: new Date(date), time, guests, specialRequests }
    })
    if (tableId) await prisma.restaurantTable.update({ where: { id: tableId }, data: { status: 'reserved' } })
    res.status(201).json(reservation)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/reservations/:id/status', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarReservations', 'canCancelBarReservations']), requireModuleFeature('restaurant.reservations', 'bar.reservations'), async (req, res) => {
  try {
    const { status } = req.body
    if (!['reserved', 'checked_in', 'completed', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid reservation status.' })
    const scope = await resolveBranchScope(prisma, req)
    const existing = await prisma.reservation.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' })
    if (existing.status === 'completed' && status !== 'completed') return res.status(409).json({ error: 'Completed reservations are retained for reporting and cannot be reopened or cancelled.' })
    const reservation = await prisma.reservation.update({ where: { id: existing.id }, data: { status } })
    if (status === 'checked_in' && reservation.tableId) {
      await prisma.restaurantTable.update({ where: { id: reservation.tableId }, data: { status: 'occupied' } })
    }
    if (status === 'completed' && reservation.tableId) {
      await prisma.restaurantTable.update({ where: { id: reservation.tableId }, data: { status: 'cleaning' } })
    }
    res.json(reservation)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/reservations/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant'], ['canDeleteBarReservations']), requireModuleFeature('restaurant.reservations', 'bar.reservations'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const reservation = await prisma.reservation.findFirst({ where: scopedWhere(scope, { id: req.params.id }), select: { id: true, status: true } })
    if (!reservation) return res.status(404).json({ error: 'Reservation not found.' })
    if (reservation.status === 'completed') return res.status(409).json({ error: 'Completed reservations are retained for reporting and cannot be deleted.' })
    await prisma.reservation.delete({ where: { id: reservation.id } })
    res.json({ message: 'Reservation deleted' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// RECIPES (Bill of Materials)
// =====================================================
router.get('/recipes', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant', 'canViewBarMenu'], ['canViewBarRecipes', 'canCreateBarRecipes', 'canEditBarRecipes', 'canDeleteBarRecipes']), requireModuleFeature('restaurant.recipes', 'bar.recipes'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const recipes = await prisma.recipe.findMany({
      where: { tenantId: scope.tenantId },
      include: { product: true, ingredients: { include: { product: true } } }
    })
    res.json(recipes)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/recipes', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant', 'canCreateBarMenu'], ['canCreateBarRecipes']), requireModuleFeature('restaurant.recipes', 'bar.recipes'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { productId, name, yield: recipeYield, ingredients } = req.body
    if (!productId) return res.status(400).json({ error: 'Product is required' })
    if (!name || !name.trim()) return res.status(400).json({ error: 'Recipe name is required' })
    if (!ingredients || !Array.isArray(ingredients) || ingredients.length === 0) return res.status(400).json({ error: 'At least one ingredient is required' })
    if (ingredients.some(i => !i.productId || i.quantity < 1)) return res.status(400).json({ error: 'All ingredients must have a product and quantity >= 1' })
    const recipe = await prisma.recipe.create({
      data: {
        tenantId: scope.tenantId, productId, name, yield: recipeYield,
        ingredients: { create: ingredients.map(i => ({ productId: i.productId, quantity: i.quantity, unit: i.unit, notes: i.notes })) }
      },
      include: { ingredients: { include: { product: true } } }
    })
    res.status(201).json(recipe)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/recipes/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarRecipes']), requireModuleFeature('restaurant.recipes', 'bar.recipes'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { name, yield: recipeYield, isActive, ingredients } = req.body
    // Recipes are tenant-level (no branchId column).
    const existing = await prisma.recipe.findFirst({ where: { id: req.params.id, tenantId: scope.tenantId }, select: { id: true } })
    if (!existing) return res.status(404).json({ error: 'Recipe not found in this business.' })
    if (!Array.isArray(ingredients) || ingredients.length === 0 || ingredients.some(i => !i.productId || i.quantity < 1)) return res.status(400).json({ error: 'All ingredients must have a product and quantity >= 1' })
    const recipe = await prisma.$transaction(async tx => {
      await tx.recipeIngredient.deleteMany({ where: { recipeId: existing.id } })
      return tx.recipe.update({
        where: { id: existing.id },
        data: { name, yield: recipeYield, isActive, ingredients: { create: ingredients.map(i => ({ productId: i.productId, quantity: i.quantity, unit: i.unit, notes: i.notes })) } },
        include: { ingredients: { include: { product: true } } }
      })
    })
    res.json(recipe)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/recipes/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant', 'canDeleteBarMenu'], ['canDeleteBarRecipes']), requireModuleFeature('restaurant.recipes', 'bar.recipes'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const result = await prisma.recipe.deleteMany({ where: { id: req.params.id, tenantId: scope.tenantId } })
    if (!result.count) return res.status(404).json({ error: 'Recipe not found in this business.' })
    res.json({ message: 'Recipe deleted' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// HAPPY HOUR
// =====================================================
router.get('/happy-hour', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant', 'canViewBarMenu', 'canViewBarOrders', 'canViewBarQueue'], ['canViewBarPromotions', 'canCreateBarPromotions', 'canEditBarPromotions', 'canDeleteBarPromotions']), requireModuleFeature('restaurant.happy_hour', 'bar.happy_hour'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const rules = await prisma.happyHourRule.findMany({ where: { tenantId: scope.tenantId } })
    const productIds = [...new Set(rules.flatMap(rule => [rule.productId, ...(rule.eligibleProductIds || [])].filter(Boolean)))]
    const products = productIds.length ? await prisma.product.findMany({
      where: { tenantId: scope.tenantId, id: { in: productIds } },
      select: { id: true, name: true, baseUnit: true, contentsUnit: true, units: { select: { unitName: true } } },
    }) : []
    const productsById = new Map(products.map(product => [product.id, product]))
    res.json(rules.map(rule => ({
      ...rule,
      product: rule.productId && productsById.has(rule.productId)
        ? { id: rule.productId, name: productsById.get(rule.productId).name }
        : null,
      eligibleProducts: (rule.eligibleProductIds || []).map(id => productsById.get(id)).filter(Boolean).map(product => ({ id: product.id, name: product.name })),
    })))
  } catch (error) { handleBranchError(res, error) }
})

router.post('/happy-hour', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant', 'canCreateBarMenu'], ['canCreateBarPromotions']), requireModuleFeature('restaurant.happy_hour', 'bar.happy_hour'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { name, productId, promoUnit, promoType, discountPercent, discountValue, promoPrice, bundleSize, bundlePrice, minQuantity } = req.body
    const scheduleSlots = Array.isArray(req.body.scheduleSlots) ? req.body.scheduleSlots : null
    const firstSchedule = scheduleSlots?.[0]
    const startTime = firstSchedule?.startTime || req.body.startTime
    const endTime = firstSchedule?.endTime || req.body.endTime
    const daysOfWeek = firstSchedule?.mode === 'weekly' ? firstSchedule.daysOfWeek : (scheduleSlots ? null : req.body.daysOfWeek)
    const startDate = firstSchedule?.mode === 'date' ? firstSchedule.date : (firstSchedule?.startDate || (scheduleSlots ? null : req.body.startDate))
    const endDate = firstSchedule?.mode === 'date' ? firstSchedule.date : (firstSchedule?.endDate || (scheduleSlots ? null : req.body.endDate))
    const eligibleProductIds = Array.isArray(req.body.eligibleProductIds) ? [...new Set(req.body.eligibleProductIds.map(id => String(id || '').trim()).filter(Boolean))] : []
    const draft = { name, productId, eligibleProductIds, promoUnit, startTime, endTime, daysOfWeek, promoType, discountPercent, discountValue: Number(discountValue), promoPrice, bundleSize, bundlePrice, minQuantity, startDate, endDate, scheduleSlots }
    if (!validHappyHourRule(draft)) return res.status(400).json({ error: 'Enter a valid promotion name, schedule, minimum quantity, and deal values.' })
    if (eligibleProductIds.length > 1 && (draft.promoType || 'percent_off') === 'bulk_price' && (!Number.isInteger(Number(bundleSize)) || Number(bundleSize) < 1 || promoUnit)) return res.status(400).json({ error: 'Mixed-product bundles count whole Bar menu items. Choose a whole-item bundle size and leave the single-product deal unit empty.' })
    const product = productId ? await prisma.product.findFirst({ where: scopedWhere(scope, { id: productId, isActive: true }), select: { id: true, baseUnit: true, contentsUnit: true, units: { select: { unitName: true } } } }) : null
    const menuItem = product ? await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { productId, station: 'bar', isAvailable: true }), select: { id: true } }) : null
    if (productId && (!product || !menuItem)) return res.status(404).json({ error: 'Choose an active product on the Bar menu, or select all bar products.' })
    if (eligibleProductIds.length) {
      const eligibleMenuItems = await prisma.restaurantMenuEntry.findMany({ where: menuEntryScopeWhere(scope, { productId: { in: eligibleProductIds }, station: 'bar', isAvailable: true, product: { isActive: true } }), select: { productId: true } })
      if (eligibleMenuItems.length !== eligibleProductIds.length) return res.status(400).json({ error: 'Every selected promotion item must be an active item on this branch’s Bar menu.' })
    }
    const validUnits = new Set([product?.baseUnit, product?.contentsUnit, ...(product?.units || []).map(unit => unit.unitName)].filter(Boolean).map(unit => unit.toLowerCase()))
    if (promoUnit && (!productId || !validUnits.has(String(promoUnit).toLowerCase()))) return res.status(400).json({ error: 'Choose a selling unit configured for the selected product.' })
    const effectiveType = promoType || (req.body.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
    const legacyDiscount = effectiveType === 'percent_off' ? Number(discountPercent ?? discountValue) : Number(discountValue || 0)
    const rule = await prisma.happyHourRule.create({
      data: { tenantId: scope.tenantId, branchId: scope.branchId, name: name.trim(), productId: productId || null, eligibleProductIds, startTime, endTime, daysOfWeek: daysOfWeek || null, discountType: effectiveType === 'percent_off' ? 'percentage' : 'fixed', discountValue: legacyDiscount, promoUnit: promoUnit || null, promoType: effectiveType, discountPercent: effectiveType === 'percent_off' ? Number(discountPercent ?? discountValue) : null, promoPrice: effectiveType === 'price_override' ? Number(promoPrice) : null, bundleSize: effectiveType === 'bulk_price' ? Number(bundleSize) : null, bundlePrice: effectiveType === 'bulk_price' ? Number(bundlePrice) : null, minQuantity: Number(minQuantity) || 1, startDate: startDate ? new Date(startDate) : null, endDate: endDate ? new Date(endDate) : null, ...(scheduleSlots ? { scheduleSlots } : {}) }
    })
    res.status(201).json(rule)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/happy-hour/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarPromotions']), requireModuleFeature('restaurant.happy_hour', 'bar.happy_hour'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const current = await prisma.happyHourRule.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!current) return res.status(404).json({ error: 'Happy Hour rule not found in this business and branch.' })
    const draft = { ...current, ...req.body, discountValue: Number(req.body.discountValue ?? current.discountValue) }
    if (Array.isArray(req.body.scheduleSlots)) {
      draft.scheduleSlots = req.body.scheduleSlots
      const firstSchedule = draft.scheduleSlots[0]
      if (firstSchedule) {
        draft.startTime = firstSchedule.startTime
        draft.endTime = firstSchedule.endTime
        draft.daysOfWeek = firstSchedule.mode === 'weekly' ? firstSchedule.daysOfWeek : null
        draft.startDate = firstSchedule.mode === 'date' ? firstSchedule.date : (firstSchedule.startDate || null)
        draft.endDate = firstSchedule.mode === 'date' ? firstSchedule.date : (firstSchedule.endDate || null)
      }
    }
    draft.eligibleProductIds = Array.isArray(req.body.eligibleProductIds) ? [...new Set(req.body.eligibleProductIds.map(id => String(id || '').trim()).filter(Boolean))] : (current.eligibleProductIds || [])
    if (!validHappyHourRule(draft)) return res.status(400).json({ error: 'Enter a valid promotion name, schedule, minimum quantity, and deal values.' })
    if (draft.eligibleProductIds.length > 1 && (draft.promoType || 'percent_off') === 'bulk_price' && (!Number.isInteger(Number(draft.bundleSize)) || Number(draft.bundleSize) < 1 || draft.promoUnit)) return res.status(400).json({ error: 'Mixed-product bundles count whole Bar menu items. Choose a whole-item bundle size and leave the single-product deal unit empty.' })
    const product = draft.productId ? await prisma.product.findFirst({ where: scopedWhere(scope, { id: draft.productId, isActive: true }), select: { id: true, baseUnit: true, contentsUnit: true, units: { select: { unitName: true } } } }) : null
    const menuItem = product ? await prisma.restaurantMenuEntry.findFirst({ where: menuEntryScopeWhere(scope, { productId: draft.productId, station: 'bar', isAvailable: true }), select: { id: true } }) : null
    if (draft.productId && (!product || !menuItem)) return res.status(404).json({ error: 'Choose an active product on the Bar menu, or select all bar products.' })
    if (draft.eligibleProductIds.length) {
      const eligibleMenuItems = await prisma.restaurantMenuEntry.findMany({ where: menuEntryScopeWhere(scope, { productId: { in: draft.eligibleProductIds }, station: 'bar', isAvailable: true, product: { isActive: true } }), select: { productId: true } })
      if (eligibleMenuItems.length !== draft.eligibleProductIds.length) return res.status(400).json({ error: 'Every selected promotion item must be an active item on this branch’s Bar menu.' })
    }
    const validUnits = new Set([product?.baseUnit, product?.contentsUnit, ...(product?.units || []).map(unit => unit.unitName)].filter(Boolean).map(unit => unit.toLowerCase()))
    if (draft.promoUnit && (!draft.productId || !validUnits.has(String(draft.promoUnit).toLowerCase()))) return res.status(400).json({ error: 'Choose a selling unit configured for the selected product.' })
    const { name, productId, promoUnit, startTime, endTime, daysOfWeek, isActive } = draft
    const effectiveType = draft.promoType || (draft.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
    const legacyDiscount = effectiveType === 'percent_off' ? Number(draft.discountPercent ?? draft.discountValue) : Number(draft.discountValue || 0)
    const rule = await prisma.happyHourRule.update({
      where: { id: current.id }, data: { name: name.trim(), productId: productId || null, eligibleProductIds: draft.eligibleProductIds, promoUnit: promoUnit || null, startTime, endTime, daysOfWeek: daysOfWeek || null, discountType: effectiveType === 'percent_off' ? 'percentage' : 'fixed', discountValue: legacyDiscount, promoType: effectiveType, discountPercent: effectiveType === 'percent_off' ? Number(draft.discountPercent ?? draft.discountValue) : null, promoPrice: effectiveType === 'price_override' ? Number(draft.promoPrice) : null, bundleSize: effectiveType === 'bulk_price' ? Number(draft.bundleSize) : null, bundlePrice: effectiveType === 'bulk_price' ? Number(draft.bundlePrice) : null, minQuantity: Number(draft.minQuantity) || 1, startDate: draft.startDate ? new Date(draft.startDate) : null, endDate: draft.endDate ? new Date(draft.endDate) : null, ...(Array.isArray(req.body.scheduleSlots) ? { scheduleSlots: req.body.scheduleSlots } : {}), ...(typeof isActive === 'boolean' ? { isActive } : {}) }
    })
    res.json(rule)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/happy-hour/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant', 'canDeleteBarMenu'], ['canDeleteBarPromotions']), requireModuleFeature('restaurant.happy_hour', 'bar.happy_hour'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const result = await prisma.happyHourRule.deleteMany({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!result.count) return res.status(404).json({ error: 'Happy Hour rule not found in this business and branch.' })
    res.json({ message: 'Happy hour rule deleted' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// COMBO MEALS
// =====================================================
router.get('/combos', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant', 'canViewBarMenu'], ['canViewBarCombos', 'canCreateBarCombos', 'canEditBarCombos', 'canDeleteBarCombos']), requireModuleFeature('restaurant.combos', 'bar.combos'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const combos = await prisma.comboMeal.findMany({
      where: { tenantId: scope.tenantId },
      include: { items: { include: { product: true } } }
    })
    res.json(combos)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/combos', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant', 'canCreateBarMenu'], ['canCreateBarCombos']), requireModuleFeature('restaurant.combos', 'bar.combos'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { name, description, price, items } = req.body
    if (!name || !name.trim()) return res.status(400).json({ error: 'Combo name is required' })
    if (price === undefined || price <= 0) return res.status(400).json({ error: 'Price must be greater than 0' })
    if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'At least one item is required' })
    if (items.some(i => !i.productId || i.quantity < 1)) return res.status(400).json({ error: 'All items must have a product and quantity >= 1' })
    const combo = await prisma.comboMeal.create({
      data: { tenantId: scope.tenantId, branchId: scope.branchId, name, description, price, items: { create: items.map(i => ({ productId: i.productId, quantity: i.quantity })) } },
      include: { items: { include: { product: true } } }
    })
    res.status(201).json(combo)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/combos/:id', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant', 'canEditBarMenu'], ['canEditBarCombos']), requireModuleFeature('restaurant.combos', 'bar.combos'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { name, description, price, isActive, items } = req.body
    const existing = await prisma.comboMeal.findFirst({ where: scopedWhere(scope, { id: req.params.id }), select: { id: true } })
    if (!existing) return res.status(404).json({ error: 'Combo not found in this business and branch.' })
    if (!Array.isArray(items) || items.length === 0 || items.some(i => !i.productId || i.quantity < 1)) return res.status(400).json({ error: 'All items must have a product and quantity >= 1' })
    const combo = await prisma.$transaction(async tx => {
      await tx.comboMealItem.deleteMany({ where: { comboMealId: existing.id } })
      return tx.comboMeal.update({
        where: { id: existing.id },
        data: { name, description, price, isActive, items: { create: items.map(i => ({ productId: i.productId, quantity: i.quantity })) } },
        include: { items: { include: { product: true } } }
      })
    })
    res.json(combo)
  } catch (error) { handleBranchError(res, error) }
})

router.delete('/combos/:id', authenticateToken, requireRestaurantOrBarPermission(['canDeleteRestaurant', 'canDeleteBarMenu'], ['canDeleteBarCombos']), requireModuleFeature('restaurant.combos', 'bar.combos'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const result = await prisma.comboMeal.deleteMany({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!result.count) return res.status(404).json({ error: 'Combo not found in this business and branch.' })
    res.json({ message: 'Combo deleted' })
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// DELIVERY
// =====================================================
router.get('/deliveries', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarDeliveries', 'canCreateBarDeliveries', 'canEditBarDeliveries']), requireModuleFeature('restaurant.delivery', 'bar.delivery'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { status } = req.query
    const deliveries = await prisma.delivery.findMany({
      where: {
        tenantId: scope.tenantId,
        ...(scope.branchId ? { order: { is: { branchId: scope.branchId } } } : {}),
        ...(status ? { status } : {}),
      },
      include: { order: true, customer: true },
      orderBy: { createdAt: 'desc' }
    })
    res.json(deliveries)
  } catch (error) { handleBranchError(res, error) }
})

router.post('/deliveries', authenticateToken, requireRestaurantOrBarPermission(['canCreateRestaurant'], ['canCreateBarDeliveries']), requireModuleFeature('restaurant.delivery', 'bar.delivery'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const { orderId, customerId, customerName, customerPhone, address, riderName, riderPhone, deliveryFee, notes } = req.body
    if (!customerName || !customerName.trim()) return res.status(400).json({ error: 'Customer name is required' })
    if (!customerPhone || !customerPhone.trim()) return res.status(400).json({ error: 'Customer phone is required' })
    if (!address || !address.trim()) return res.status(400).json({ error: 'Delivery address is required' })
    if (orderId) {
      const linkedOrder = await prisma.restaurantOrder.findFirst({ where: orderScopeWhere(scope, { id: orderId }), select: { id: true } })
      if (!linkedOrder) return res.status(404).json({ error: 'Restaurant/bar order not found in this business and branch.' })
      const existingDelivery = await prisma.delivery.findUnique({ where: { orderId }, select: { id: true } })
      if (existingDelivery) return res.status(409).json({ error: 'This order already has a delivery record.' })
    }
    const delivery = await prisma.delivery.create({
      data: { tenantId: scope.tenantId, orderId, customerId, customerName, customerPhone, address, riderName, riderPhone, deliveryFee, notes }
    })
    res.status(201).json(delivery)
  } catch (error) { handleBranchError(res, error) }
})

router.put('/deliveries/:id/status', authenticateToken, requireRestaurantOrBarPermission(['canEditRestaurant'], ['canEditBarDeliveries']), requireModuleFeature('restaurant.delivery', 'bar.delivery'), async (req, res) => {
  try {
    const { status } = req.body
    if (!['pending', 'on_delivery', 'delivered', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid delivery status.' })
    const scope = await resolveBranchScope(prisma, req)
    const existing = await prisma.delivery.findFirst({
      where: { id: req.params.id, tenantId: scope.tenantId, ...(scope.branchId ? { order: { is: { branchId: scope.branchId } } } : {}) },
      select: { id: true },
    })
    if (!existing) return res.status(404).json({ error: 'Delivery not found in this business and branch.' })
    const delivery = await prisma.delivery.update({ where: { id: existing.id }, data: { status } })
    res.json(delivery)
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// TIPS
// =====================================================
router.get('/tips', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarTips']), requireModuleFeature('restaurant.tips', 'bar.tips'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const tips = await prisma.tip.findMany({
      where: { tenantId: scope.tenantId, ...(scope.branchId ? { order: { branchId: scope.branchId } } : {}) },
      include: { waiter: { select: { id: true, name: true } }, order: true },
      orderBy: { createdAt: 'desc' }
    })
    res.json(tips)
  } catch (error) { handleBranchError(res, error) }
})

// =====================================================
// DASHBOARD STATS
// =====================================================
router.get('/dashboard', authenticateToken, requireRestaurantOrBarPermission(['canViewRestaurant'], ['canViewBarOrders']), requireModuleFeature('restaurant', 'bar'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const tenant = await prisma.tenant.findFirst({ where: { id: scope.tenantId }, select: { timezone: true, tradingHours: true } })
    const timeZone = tenant?.timezone || 'Africa/Kampala'
    const tradingHours = normalizeTradingHours(tenant?.tradingHours)
    const calendarTodayKey = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    // "Today" means the current business day: late-night sales before close
    // still count toward the day that opened the previous evening.
    const todayKey = businessDayKey(new Date(), tradingHours, timeZone) || calendarTodayKey
    const todayRange = businessTradingDateRange(todayKey, todayKey, timeZone, tradingHours)
    const where = scopedWhere(scope)
    const orderWhere = orderScopeWhere(scope)
    const barWorkspace = String(req.headers['x-jibusales-module'] || '').toLowerCase() === 'bar'
    const ordersWhere = barWorkspace ? { ...orderWhere, items: { some: { station: 'bar' } } } : orderWhere
    // Revenue is cash-basis: only completed (paid) orders count. Served unpaid
    // tabs remain visible on order-level reports instead of inflating sales.
    const recognizedWhere = { status: 'completed' }

    const [ordersToday, floorTables, kitchenOrders, barOrders, completedToday] = await Promise.all([
      prisma.restaurantOrder.count({ where: { ...ordersWhere, createdAt: { gte: todayRange.from, lt: todayRange.toExclusive } } }),
      prisma.restaurantTable.findMany({ where: { ...where, isActive: true }, select: { id: true, capacity: true, status: true, orders: { where: { status: { in: ACTIVE_TABLE_ORDER_STATUSES } }, select: { guestCount: true } } } }),
      prisma.restaurantOrder.count({ where: { ...orderWhere, status: { in: ['pending', 'preparing'] }, items: { some: { status: { in: ['pending', 'preparing'] }, OR: [{ station: 'kitchen' }, { station: null }] } } } }),
      prisma.restaurantOrder.count({ where: { ...orderWhere, status: { in: ['pending', 'preparing'] }, items: { some: { station: 'bar', status: { in: ['pending', 'preparing'] } } } } }),
      prisma.restaurantOrder.findMany({ where: { ...ordersWhere, ...recognizedWhere, createdAt: { gte: todayRange.from, lt: todayRange.toExclusive } }, include: { items: true } })
    ])
    const openTables = floorTables.filter(table => !['reserved', 'cleaning'].includes(table.status) && seatedGuestCount(table.orders) < table.capacity).length
    const occupiedTables = floorTables.filter(table => seatedGuestCount(table.orders) >= table.capacity).length

    const canViewSales = req.user.permissions?.includes('*') || req.user.permissions?.includes('canViewSale') || req.user.permissions?.includes('canViewReportSalesSummary')
    let todaySales = null
    let avgBill = null
    let completedCount = null
    if (canViewSales) {
      if (barWorkspace) {
        // Prorate mixed orders so kitchen items do not inflate Bar revenue.
        const barSummary = summarizeBarOrders(completedToday, timeZone).summary
        todaySales = barSummary.revenue
        avgBill = barSummary.averageBill
        completedCount = barSummary.completedOrders
      } else {
        todaySales = completedToday.reduce((sum, o) => sum + o.total, 0)
        avgBill = completedToday.length > 0 ? todaySales / completedToday.length : null
        completedCount = completedToday.length
      }
    }

    res.json({
      ordersToday, openTables, occupiedTables, kitchenOrders, barOrders,
      todaySales, avgBill, completedCount
    })
  } catch (error) { handleBranchError(res, error) }
})

// ---------------------------------------------------------------- reports
router.get('/reports/sales', authenticateToken, requireHospitalityReportPermission, requireModuleFeature('restaurant', 'bar'), requireHospitalityReportFeature, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const baseWhere = scopedWhere(scope)
    const tenant = await prisma.tenant.findFirst({ where: { id: scope.tenantId }, select: { timezone: true, tradingHours: true } })
    const range = businessTradingDateRange(req.query.from, req.query.to, tenant?.timezone, tenant?.tradingHours)
    if ((req.query.from && !range.from) || (req.query.to && !range.toExclusive)) return res.status(400).json({ message: 'Select valid report dates.' })
    const validFrom = range.from
    const validToExclusive = range.toExclusive
    const dateFilter = (validFrom || validToExclusive) ? { createdAt: { ...(validFrom ? { gte: validFrom } : {}), ...(validToExclusive ? { lt: validToExclusive } : {}) } } : {}
    const barOnly = isBarModuleRequest(req) || req.query.barOnly === 'true' || req.query.barOnly === '1'
    const barOrderFilter = barOnly ? { items: { some: { station: 'bar' } } } : {}
    // Revenue is cash-basis: completed orders are paid; served unpaid tabs are
    // reported separately as amount due instead of recognized revenue.
    const recognizedOrderSql = Prisma.sql`status = 'completed'`
    const completedWhere = { ...baseWhere, ...barOrderFilter, ...dateFilter, status: 'completed' }
    const unpaidTabWhere = { ...baseWhere, ...barOrderFilter, ...dateFilter, status: 'served', paymentStatus: { not: 'paid' } }
    const cancelledWhere = { ...baseWhere, ...barOrderFilter, status: 'cancelled', ...dateFilter }
    const paymentStatusWhere = { ...baseWhere, ...barOrderFilter, ...dateFilter }
    const barItemExistsSql = barOnly ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM restaurant_order_items bar_report_item
      WHERE bar_report_item."orderId" = restaurant_orders.id AND bar_report_item.station = 'bar'
    )` : Prisma.empty
    const barLineFilterSql = barOnly ? Prisma.sql`AND i.station = 'bar'` : Prisma.empty

    const canViewSales = req.user.permissions?.includes('*') || req.user.permissions?.includes('canViewSale') || req.user.permissions?.includes('canViewReportSalesSummary') || (barOnly && req.user.permissions?.includes('canViewBarOrders')) || req.hospitalityReportAccess !== undefined
    const money = (value) => (canViewSales ? value : null)

    if (barOnly) {
      const orders = await prisma.restaurantOrder.findMany({
        where: paymentStatusWhere,
        select: {
          status: true, saleId: true, paymentStatus: true, paymentMethod: true, orderType: true,
          total: true, tax: true, tipAmount: true, guestCount: true, createdAt: true, stockDeductedAt: true,
          items: { select: { productId: true, station: true, quantity: true, price: true, total: true, discount: true, product: { select: { name: true } } } },
        },
      })
      const result = summarizeBarOrders(orders, range.timeZone, tenant?.tradingHours)
      for (const key of ['revenue', 'averageBill', 'subtotal', 'tax', 'tips', 'discounts', 'cancelledValue', 'unpaidValue']) result.summary[key] = money(result.summary[key])
      for (const group of ['byDay', 'byOrderType', 'byPaymentStatus', 'byPaymentMethod', 'topItems']) {
        result[group] = result[group].map(row => ({ ...row, revenue: money(row.revenue), amountDue: money(row.amountDue ?? 0) }))
      }
      return res.json(filterHospitalitySections(result, HOSPITALITY_SALES_SECTIONS, req.hospitalityReportAccess))
    }

    const [totals, cancelled, unpaidTabs, byOrderType, byPaymentStatus, byPaymentMethod, byDay, topItems] = await Promise.all([
      prisma.restaurantOrder.aggregate({
        where: completedWhere,
        _count: { _all: true },
        _sum: { total: true, tax: true, tipAmount: true, guestCount: true, subtotal: true, discount: true },
        _avg: { total: true },
      }),
      prisma.restaurantOrder.aggregate({ where: cancelledWhere, _count: { _all: true }, _sum: { total: true } }),
      prisma.restaurantOrder.aggregate({ where: unpaidTabWhere, _count: { _all: true }, _sum: { total: true } }),
      prisma.restaurantOrder.groupBy({ by: ['orderType'], where: completedWhere, _count: { _all: true }, _sum: { total: true, guestCount: true } }),
      prisma.restaurantOrder.groupBy({ by: ['paymentStatus', 'status'], where: paymentStatusWhere, _count: { _all: true }, _sum: { total: true } }),
      prisma.$queryRaw`
        SELECT COALESCE(NULLIF("paymentMethod", ''), ' unspecified') AS method, COUNT(*)::int AS orders,
          COALESCE(SUM(total), 0)::float AS revenue
        FROM restaurant_orders
        WHERE "tenantId" = ${scope.tenantId} ${scope.branchId ? Prisma.sql`AND "branchId" = ${scope.branchId}` : Prisma.empty}
          AND ${recognizedOrderSql} ${validFrom ? Prisma.sql`AND "createdAt" >= ${validFrom}` : Prisma.empty}
          ${validToExclusive ? Prisma.sql`AND "createdAt" < ${validToExclusive}` : Prisma.empty} ${barItemExistsSql}
        GROUP BY 1 ORDER BY revenue DESC`,
      prisma.restaurantOrder.findMany({
        where: completedWhere,
        select: { createdAt: true, total: true, guestCount: true },
      }),
      prisma.$queryRaw`
        SELECT p.name AS product, SUM(i.quantity)::int AS quantity, COALESCE(SUM(i.total), 0)::float AS revenue,
          COUNT(DISTINCT o.id)::int AS orders
        FROM restaurant_order_items i
        JOIN restaurant_orders o ON o.id = i."orderId"
        JOIN products p ON p.id = i."productId"
        WHERE o."tenantId" = ${scope.tenantId} ${scope.branchId ? Prisma.sql`AND o."branchId" = ${scope.branchId}` : Prisma.empty}
          AND o.status = 'completed' ${validFrom ? Prisma.sql`AND o."createdAt" >= ${validFrom}` : Prisma.empty}
          ${validToExclusive ? Prisma.sql`AND o."createdAt" < ${validToExclusive}` : Prisma.empty} ${barLineFilterSql}
        GROUP BY p.name ORDER BY revenue DESC LIMIT 15`,
    ])

    const orderCount = totals._count?._all || 0
    const revenue = Number(totals._sum?.total || 0)
    // Group by business day so overnight trading hours keep late-night sales
    // on the day the business actually opened.
    const byDayMap = new Map()
    for (const order of byDay) {
      const day = businessDayKey(order.createdAt, tenant?.tradingHours, range.timeZone)
      if (!day) continue
      const row = byDayMap.get(day) || { day, orders: 0, revenue: 0, covers: 0 }
      row.orders += 1
      row.revenue += Number(order.total || 0)
      row.covers += Number(order.guestCount || 0)
      byDayMap.set(day, row)
    }
    const byDayRows = [...byDayMap.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 62)
    const paymentStatusMap = new Map()
    for (const row of byPaymentStatus) {
      const key = row.paymentStatus || 'unspecified'
      const entry = paymentStatusMap.get(key) || { paymentStatus: key, orders: 0, revenue: 0, amountDue: 0 }
      entry.orders += row._count?._all || 0
      const value = Number(row._sum?.total || 0)
      if (row.status === 'completed') entry.revenue += value
      else if (row.status === 'served' && row.paymentStatus !== 'paid') entry.amountDue += value
      paymentStatusMap.set(key, entry)
    }
    const byPaymentStatusRows = [...paymentStatusMap.values()]
    res.json(filterHospitalitySections({
      summary: {
        completedOrders: orderCount,
        revenue: money(revenue),
        unpaidOrders: unpaidTabs._count?._all || 0,
        unpaidValue: money(Number(unpaidTabs._sum?.total || 0)),
        averageBill: money(orderCount > 0 ? revenue / orderCount : 0),
        covers: totals._sum?.guestCount || 0,
        subtotal: money(Number(totals._sum?.subtotal || 0)),
        tax: money(Number(totals._sum?.tax || 0)),
        tips: money(Number(totals._sum?.tipAmount || 0)),
        discounts: money(Number(totals._sum?.discount || 0)),
        cancelledOrders: cancelled._count?._all || 0,
        cancelledValue: money(Number(cancelled._sum?.total || 0)),
      },
      byDay: byDayRows.map(r => ({ ...r, revenue: money(Number(r.revenue)) })),
      byOrderType: byOrderType.map(r => ({ orderType: r.orderType, orders: r._count?._all || 0, revenue: money(Number(r._sum?.total || 0)), covers: r._sum?.guestCount || 0 })),
      byPaymentStatus: byPaymentStatusRows.map(r => ({ paymentStatus: r.paymentStatus, orders: r.orders, revenue: money(r.revenue), amountDue: money(r.amountDue) })),
      byPaymentMethod: byPaymentMethod.map(r => ({ ...r, revenue: money(Number(r.revenue)) })),
      topItems: topItems.map(r => ({ ...r, revenue: money(Number(r.revenue)) })),
    }, HOSPITALITY_SALES_SECTIONS, req.hospitalityReportAccess))
  } catch (error) { handleBranchError(res, error) }
})

// Per-order report: every restaurant/bar order with its server/waiter, order
// status and payment status so owners can audit paid, unpaid and cancelled work.
router.get('/reports/orders', authenticateToken, requireHospitalityReportPermission, requireModuleFeature('restaurant', 'bar'), requireHospitalityReportFeature, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req)
    const baseWhere = scopedWhere(scope)
    const tenant = await prisma.tenant.findFirst({ where: { id: scope.tenantId }, select: { timezone: true, tradingHours: true } })
    const range = businessTradingDateRange(req.query.from, req.query.to, tenant?.timezone, tenant?.tradingHours)
    if ((req.query.from && !range.from) || (req.query.to && !range.toExclusive)) return res.status(400).json({ message: 'Select valid report dates.' })
    const validFrom = range.from
    const validToExclusive = range.toExclusive
    const dateFilter = (validFrom || validToExclusive) ? { createdAt: { ...(validFrom ? { gte: validFrom } : {}), ...(validToExclusive ? { lt: validToExclusive } : {}) } } : {}

    const waiterId = typeof req.query.waiterId === 'string' && req.query.waiterId.trim() ? req.query.waiterId.trim() : null
    const status = ['pending', 'preparing', 'ready', 'served', 'completed', 'cancelled'].includes(req.query.status) ? req.query.status : null
    const paymentStatus = ['paid', 'partial', 'unpaid', 'overdue'].includes(req.query.paymentStatus) ? req.query.paymentStatus : null
    const barOnly = isBarModuleRequest(req) || req.query.barOnly === 'true' || req.query.barOnly === '1' || req.query.barOnly === true
    const orderWhere = {
      ...baseWhere,
      ...dateFilter,
      ...(waiterId ? { waiterId } : {}),
      ...(status ? { status } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(barOnly ? { items: { some: { station: 'bar' } } } : {}),
    }

    const canViewSales = req.user.permissions?.includes('*') || req.user.permissions?.includes('canViewSale') || req.user.permissions?.includes('canViewReportSalesSummary') || (barOnly && req.user.permissions?.includes('canViewBarOrders')) || req.hospitalityReportAccess !== undefined
    const money = (value) => (canViewSales ? value : null)

    const [orders, waiterGroups, waiterDueGroups] = await Promise.all([
      prisma.restaurantOrder.findMany({
        where: orderWhere,
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true, orderNo: true, orderType: true, status: true, paymentStatus: true, paymentMethod: true,
          subtotal: true, discount: true, tipAmount: true, total: true, guestCount: true, createdAt: true, saleId: true,
          table: { select: { name: true } },
          waiter: { select: { id: true, name: true } },
          user: { select: { fname: true, lname: true, email: true } },
          items: { where: barOnly ? { station: 'bar' } : {}, select: { quantity: true, price: true, total: true, station: true, promotionName: true, product: { select: { name: true } } } },
        },
      }),
      prisma.restaurantOrder.groupBy({
        by: ['waiterId', 'userId', 'status', 'paymentStatus'],
        where: orderWhere,
        _count: { _all: true },
        _sum: { total: true },
      }),
      // Served-but-unpaid orders owe money whether or not a sale row exists yet
      // (waiter-session orders only get a sale at payment time).
      prisma.restaurantOrder.groupBy({
        by: ['waiterId', 'userId'],
        where: { ...orderWhere, status: 'served', paymentStatus: { not: 'paid' } },
        _sum: { total: true },
      }),
    ])

    const userIds = [...new Set(waiterGroups.map(group => group.userId).filter(Boolean))]
    const staffUsers = userIds.length
      ? await prisma.user.findMany({ where: { tenantId: scope.tenantId, id: { in: userIds } }, select: { id: true, fname: true, lname: true, email: true } })
      : []
    const userNameById = new Map(staffUsers.map(user => [user.id, [user.fname, user.lname].filter(Boolean).join(' ') || user.email]))

    // The collector is recorded on the linked Sale (waiter orders have no userId);
    // fall back to the order's creator for unpaid/unlinked orders.
    const saleIds = [...new Set(orders.map(order => order.saleId).filter(Boolean))]
    const sales = saleIds.length
      ? await prisma.sale.findMany({ where: { tenantId: scope.tenantId, id: { in: saleIds } }, select: { id: true, user: { select: { fname: true, lname: true, email: true } } } })
      : []
    const collectorNameBySaleId = new Map(sales.map(sale => [sale.id, sale.user ? [sale.user.fname, sale.user.lname].filter(Boolean).join(' ') || sale.user.email : null]))

    const personKey = (group) => group.waiterId ? `waiter:${group.waiterId}` : group.userId ? `user:${group.userId}` : 'unassigned'
    const waiterIds = [...new Set(waiterGroups.map(group => group.waiterId).filter(Boolean))]
    const waiters = waiterIds.length
      ? await prisma.waiter.findMany({ where: { tenantId: scope.tenantId, id: { in: waiterIds } }, select: { id: true, name: true } })
      : []
    const waiterNameById = new Map(waiters.map(waiter => [waiter.id, waiter.name]))

    const byPerson = new Map()
    for (const group of waiterGroups) {
      const key = personKey(group)
      const row = byPerson.get(key) || { key, waiterId: group.waiterId, userId: group.userId, name: null, orders: 0, paid: 0, partial: 0, unpaid: 0, pending: 0, inProgress: 0, cancelled: 0, revenue: 0, amountDue: 0 }
      const count = group._count?._all || 0
      row.orders += count
      if (group.status === 'cancelled') row.cancelled += count
      else {
        if (group.paymentStatus === 'paid') row.paid += count
        else if (group.paymentStatus === 'partial') row.partial += count
        else if (group.paymentStatus === 'unpaid' || group.paymentStatus === 'overdue') row.unpaid += count
        if (group.status === 'pending') row.pending += count
        else if (['preparing', 'ready', 'served'].includes(group.status)) row.inProgress += count
      }
      if (group.status === 'completed') row.revenue += Number(group._sum?.total || 0)
      byPerson.set(key, row)
    }
    const dueByPerson = new Map(waiterDueGroups.map(group => [personKey(group), Number(group._sum?.total || 0)]))
    const byWaiter = [...byPerson.values()]
      .map(row => ({
        ...row,
        name: row.waiterId ? waiterNameById.get(row.waiterId) || 'Former waiter' : row.userId ? userNameById.get(row.userId) || 'Staff' : 'Unassigned',
        amountDue: money(dueByPerson.get(row.key) || 0),
        revenue: money(row.revenue),
      }))
      .sort((a, b) => b.orders - a.orders)

    const orderRows = orders.map(order => {
      const orderCreator = order.user ? [order.user.fname, order.user.lname].filter(Boolean).join(' ') || order.user.email : null
      const collectedBy = (order.saleId ? collectorNameBySaleId.get(order.saleId) : null) || orderCreator
      const barItemCount = order.items.filter(item => item.station === 'bar').reduce((sum, item) => sum + item.quantity, 0)
      const itemsSummary = order.items.map(item => `${item.quantity}× ${item.product?.name || 'Item'}`).join(', ')
      return {
        id: order.id,
        orderNo: order.orderNo,
        date: order.createdAt,
        orderType: order.orderType,
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod || null,
        table: order.table?.name || null,
        waiter: order.waiter?.name || null,
        collectedBy,
        guests: order.guestCount,
        itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
        barItems: barItemCount,
        hasBarItems: barItemCount > 0,
        itemsSummary: itemsSummary.length > 300 ? `${itemsSummary.slice(0, 297)}…` : itemsSummary,
        subtotal: money(Number(order.subtotal || 0)),
        discount: money(Number(order.discount || 0)),
        tip: money(Number(order.tipAmount || 0)),
        total: money(Number(order.total || 0)),
      }
    })

    const summary = { totalOrders: 0, paidOrders: 0, partialOrders: 0, unpaidOrders: 0, pendingOrders: 0, inProgressOrders: 0, cancelledOrders: 0 }
    for (const group of waiterGroups) {
      const count = group._count?._all || 0
      summary.totalOrders += count
      if (group.status === 'cancelled') summary.cancelledOrders += count
      else {
        if (group.paymentStatus === 'paid') summary.paidOrders += count
        else if (group.paymentStatus === 'partial') summary.partialOrders += count
        else if (group.paymentStatus === 'unpaid' || group.paymentStatus === 'overdue') summary.unpaidOrders += count
        if (group.status === 'pending') summary.pendingOrders += count
        else if (['preparing', 'ready', 'served'].includes(group.status)) summary.inProgressOrders += count
      }
    }

    // byWaiter also feeds the waiter filter dropdown on the orders report, so
    // either orders-report permission unlocks it.
    res.json(filterHospitalitySections({
      summary,
      byWaiter,
      orders: orderRows,
    }, [
      ['summary', 'hospitalityWaiterSummary'],
      ['byWaiter', ['hospitalityWaiterSummary', 'hospitalityOrdersByWaiter']],
      ['orders', 'hospitalityOrdersByWaiter'],
    ], req.hospitalityReportAccess))
  } catch (error) { handleBranchError(res, error) }
})

// Stale-order hygiene: orders a waiter never serves keep their stock
// committed (see attachMenuStockAvailability) and their tables occupied.
// Pending/preparing orders untouched for 3 hours are auto-expired; the
// business-day rollover clears anything still open from a previous service
// day, and a 12-hour backstop catches ready orders left behind. Served and
// completed orders are untouched: their stock was already relieved and their
// sale kept. Every sweep writes a tenant notification and audit record with
// the order numbers that were cancelled.
const STALE_UNTOUCHED_STATUSES = ['pending', 'preparing']
const STALE_OPEN_STATUSES = ['pending', 'preparing', 'ready']
const SWEEP_ORDER_STATUSES = ['pending', 'preparing', 'ready']
const SWEEP_ITEM_STATUSES = ['pending', 'preparing', 'ready']
const SWEEP_ORDER_SELECT = {
  id: true,
  tenantId: true,
  branchId: true,
  tableId: true,
  status: true,
  orderNo: true,
  orderType: true,
  total: true,
  createdAt: true,
}

function sweepOrderRecord(order, reason, sweptAt) {
  return {
    id: order.id,
    tenantId: order.tenantId,
    branchId: order.branchId || null,
    orderNo: order.orderNo || null,
    status: order.status,
    orderType: order.orderType || null,
    total: Number(order.total || 0),
    createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
    reason,
    sweptAt,
  }
}

function businessDayStartForTenant(tenant, now) {
  const timeZone = tenant?.timezone || 'Africa/Kampala'
  const tradingHours = tenant?.tradingHours || null
  const dayKey = businessDayKey(now, tradingHours, timeZone)
  if (!dayKey) return null
  return businessTradingDateRange(dayKey, dayKey, timeZone, tradingHours).from
}

async function cancelRestaurantOrdersForSweep(orders, reason, sweptAt) {
  const cancelled = []
  for (const order of orders) {
    try {
      const didCancel = await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM restaurant_orders WHERE id = ${order.id} AND "tenantId" = ${order.tenantId} FOR UPDATE`
        const updated = await tx.restaurantOrder.updateMany({
          where: { id: order.id, tenantId: order.tenantId, status: order.status, stockDeductedAt: null, saleId: null },
          data: { status: 'cancelled' },
        })
        if (!updated.count) return false
        await tx.restaurantOrderItem.updateMany({ where: { orderId: order.id, status: { in: SWEEP_ITEM_STATUSES } }, data: { status: 'cancelled' } })
        await updateTableAfterOrderChange(tx, order.tableId, order.tenantId, order.branchId, 'available')
        return true
      })
      if (didCancel) cancelled.push(sweepOrderRecord(order, typeof reason === 'function' ? reason(order) : reason, sweptAt.toISOString()))
    } catch (error) {
      console.error('Restaurant order sweep cancellation failed', order.id, error?.message || error)
    }
  }
  return cancelled
}

async function recordRestaurantOrderSweep(cancelledOrders) {
  const byTenant = new Map()
  for (const order of cancelledOrders) {
    if (!byTenant.has(order.tenantId)) byTenant.set(order.tenantId, [])
    byTenant.get(order.tenantId).push(order)
  }
  for (const [tenantId, orders] of byTenant) {
    const labels = orders.map(order => order.orderNo || order.id.slice(0, 8)).slice(0, 8)
    const remaining = orders.length - labels.length
    try {
      const [owners, permitted] = await Promise.all([
        prisma.user.findMany({ where: { tenantId, role: 'owner', isActive: true, isSystemUser: false }, select: { id: true } }),
        prisma.userPermission.findMany({
          where: {
            OR: [
              { canEditRestaurant: true },
              { canCancelRestaurantOrders: true },
              { canEditBarOrders: true },
              { canCancelBarOrders: true },
              { canUpdateBarQueue: true },
            ],
            user: { tenantId, isActive: true, isSystemUser: false },
          },
          select: { userId: true },
        }),
      ])
      const recipientIds = [...new Set([...owners.map(({ id }) => id), ...permitted.map(({ userId }) => userId)])]
      await Promise.all(recipientIds.map(userId => createTenantNotification({
        tenantId,
        userId,
        title: 'Stale orders auto-cancelled',
        message: `${orders.length} open restaurant/bar order${orders.length === 1 ? '' : 's'} were cancelled by the stale-order sweep: ${labels.join(', ')}${remaining > 0 ? ` and ${remaining} more` : ''}. Their stock holds were released and tables freed.`,
        type: 'warning',
        metadata: {
          link: orders.every(order => order.orderType === 'bar') ? '/tenant/bar/orders' : '/tenant/restaurant/orders',
          restaurantOrderSweep: true,
          sweptAt: orders[0]?.sweptAt || null,
          orders,
        },
      })))
    } catch (error) {
      console.error('Restaurant order sweep notification failed', tenantId, error?.message || error)
    }
    try {
      await auditLog({
        tenantId,
        userId: 'system:restaurant-order-sweep',
        userEmail: 'system',
        action: 'auto_cancel',
        model: 'RestaurantOrder',
        changes: { sweep: 'restaurant_order_expiry', orders },
        severity: 'warning',
      })
    } catch (error) {
      console.error('Restaurant order sweep audit failed', tenantId, error?.message || error)
    }
  }
}

async function findOrdersBeforeBusinessDayStart({ now, limit }) {
  const candidates = await prisma.restaurantOrder.findMany({
    where: { status: { in: SWEEP_ORDER_STATUSES }, stockDeductedAt: null, saleId: null },
    select: SWEEP_ORDER_SELECT,
    orderBy: { createdAt: 'asc' },
    take: limit,
  })
  const tenantIds = [...new Set(candidates.map(order => order.tenantId))]
  if (!tenantIds.length) return []
  const tenants = await prisma.tenant.findMany({
    where: { id: { in: tenantIds } },
    select: { id: true, timezone: true, tradingHours: true },
  })
  const tenantById = new Map(tenants.map(tenant => [tenant.id, tenant]))
  return candidates.filter(order => {
    const tenant = tenantById.get(order.tenantId)
    const dayStart = tenant ? businessDayStartForTenant(tenant, now) : null
    return Boolean(dayStart && order.createdAt < dayStart)
  })
}

export async function expireStaleRestaurantOrders({ untouchedHours = 3, openHours = 12, limit = 200, now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now)
  const nowMs = nowDate.getTime()
  const untouchedCutoff = new Date(nowMs - untouchedHours * 60 * 60 * 1000)
  const openCutoff = new Date(nowMs - openHours * 60 * 60 * 1000)
  const [timedCandidates, dayCloseCandidates] = await Promise.all([
    prisma.restaurantOrder.findMany({
      where: {
        stockDeductedAt: null,
        saleId: null,
        OR: [
          { status: { in: STALE_UNTOUCHED_STATUSES }, createdAt: { lt: untouchedCutoff } },
          { status: { in: STALE_OPEN_STATUSES }, createdAt: { lt: openCutoff } },
        ],
      },
      select: SWEEP_ORDER_SELECT,
      orderBy: { createdAt: 'asc' },
      take: limit,
    }),
    findOrdersBeforeBusinessDayStart({ now: nowDate, limit }),
  ])
  const timedStale = timedCandidates.filter(order => (
    (STALE_UNTOUCHED_STATUSES.includes(order.status) && order.createdAt < untouchedCutoff) ||
    (STALE_OPEN_STATUSES.includes(order.status) && order.createdAt < openCutoff)
  ))
  const timedCancelled = await cancelRestaurantOrdersForSweep(timedStale, order => (
    STALE_UNTOUCHED_STATUSES.includes(order.status) && order.createdAt < untouchedCutoff ? 'auto_expired' : 'open_backstop'
  ), nowDate)
  const dayCloseCancelled = await cancelRestaurantOrdersForSweep(dayCloseCandidates, 'day_close', nowDate)
  const cancelled = [...timedCancelled, ...dayCloseCancelled]
  if (cancelled.length) {
    await recordRestaurantOrderSweep(cancelled)
    console.log(`Expired ${cancelled.length} stale restaurant/bar order(s).`)
  }
  return {
    scanned: timedCandidates.length + dayCloseCandidates.length,
    expired: cancelled.length,
    autoExpired: timedCancelled.filter(order => order.reason === 'auto_expired').length,
    dayCloseCancelled: dayCloseCancelled.length,
    orders: cancelled,
  }
}

export default router
