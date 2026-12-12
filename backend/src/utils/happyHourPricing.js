import { dealQuantity } from './promotionEngine.js'

const money = value => Math.round((Number(value) || 0) * 100) / 100

function localScheduleParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Africa/Kampala',
    year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = type => parts.find(part => part.type === type)?.value
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return {
    day: days[get('weekday')],
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  }
}

function parseDays(value) {
  if (!value || !String(value).trim()) return []
  return [...new Set(String(value).split(',').map(day => Number(day.trim())).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))]
}

function dateKey(value) {
  if (!value) return null
  if (typeof value === 'string') return value.slice(0, 10)
  return new Date(value).toISOString().slice(0, 10)
}

function timeMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''))
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null
}

export function isHappyHourActive(rule, now = new Date(), timezone = 'Africa/Kampala') {
  if (!rule?.isActive) return false
  const start = timeMinutes(rule.startTime)
  const end = timeMinutes(rule.endTime)
  if (start == null || end == null) return false
  let local
  try { local = localScheduleParts(now, timezone) } catch { local = localScheduleParts(now, 'Africa/Kampala') }
  const startDate = dateKey(rule.startDate)
  const endDate = dateKey(rule.endDate)
  if (startDate && local.date < startDate) return false
  if (endDate && local.date > endDate) return false
  const days = parseDays(rule.daysOfWeek)
  if (!days.length) return start <= end ? local.minutes >= start && local.minutes < end : local.minutes >= start || local.minutes < end
  if (start <= end) return days.includes(local.day) && local.minutes >= start && local.minutes < end
  if (local.minutes >= start) return days.includes(local.day)
  if (local.minutes < end) return days.includes((local.day + 6) % 7)
  return false
}

function normalizedRule(rule) {
  const legacyType = rule.discountType === 'percentage' ? 'percent_off' : 'fixed_off'
  return {
    ...rule,
    promoType: rule.promoType || legacyType,
    discountPercent: rule.discountPercent ?? (legacyType === 'percent_off' ? rule.discountValue : null),
    promoPrice: rule.promoPrice ?? null,
    bundleSize: rule.bundleSize ?? null,
    bundlePrice: rule.bundlePrice ?? null,
    minQuantity: Number(rule.minQuantity) || 1,
  }
}

function promotionSaving(item, rule, product) {
  const price = Number(item.price || 0)
  const quantity = Number(item.quantity || 0)
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) return 0
  const dealQty = dealQuantity(item, rule, product)
  if (!Number.isFinite(dealQty) || dealQty < rule.minQuantity) return 0
  const lineTotal = money(price * quantity)
  const unitPrice = dealQty ? lineTotal / dealQty : 0
  if (rule.promoType === 'percent_off') {
    const percent = Number(rule.discountPercent)
    return Number.isFinite(percent) && percent > 0 && percent <= 100 ? money(lineTotal * percent / 100) : 0
  }
  if (rule.promoType === 'fixed_off') {
    const amount = Number(rule.discountValue)
    return Number.isFinite(amount) && amount > 0 ? money(Math.min(lineTotal, amount * dealQty)) : 0
  }
  if (rule.promoType === 'price_override') {
    const promoPrice = Number(rule.promoPrice)
    return Number.isFinite(promoPrice) && promoPrice >= 0 && promoPrice < unitPrice
      ? money((unitPrice - promoPrice) * dealQty)
      : 0
  }
  if (rule.promoType === 'bulk_price') {
    const size = Number(rule.bundleSize)
    const bundlePrice = Number(rule.bundlePrice)
    if (!Number.isFinite(size) || size < 1 || !Number.isFinite(bundlePrice) || bundlePrice < 0) return 0
    const bundles = Math.floor(dealQty / size)
    if (!bundles) return 0
    const remainder = dealQty - bundles * size
    return Math.max(0, money(lineTotal - (bundles * bundlePrice + remainder * unitPrice)))
  }
  return 0
}

function bestHappyHourForItem(item, rules, product) {
  let best = null
  for (const source of rules) {
    const rule = normalizedRule(source)
    if (rule.productId && rule.productId !== item.productId) continue
    const saving = promotionSaving(item, rule, product)
    if (saving > (best?.saving || 0)) best = { rule, saving }
  }
  return best
}

export function happyHourSaving(unitPrice, quantity, rule, product = null) {
  return promotionSaving({ price: unitPrice, quantity, productId: rule?.productId }, normalizedRule(rule || {}), product)
}

export function applyHappyHourToItems(items, rules, productById = new Map()) {
  return items.map(item => {
    if (item.station !== 'bar') return item
    const product = productById.get(item.productId)
    const match = bestHappyHourForItem(item, rules, product)
    if (!match) return item
    const base = money(Number(item.price) * Number(item.quantity))
    const existingDiscount = Math.max(0, Number(item.discount) || 0)
    const saving = Math.min(match.saving, Math.max(0, base - existingDiscount))
    if (!saving) return item
    return {
      ...item,
      discount: money(existingDiscount + saving),
      total: money(Math.max(0, base - existingDiscount - saving)),
      promotionName: match.rule.name,
    }
  })
}

export function annotateHappyHourEntries(entries, rules) {
  return entries.map(entry => {
    if (entry.station !== 'bar') return entry
    const applicable = (rules || [])
      .filter(rule => !rule.productId || rule.productId === entry.productId)
      .map(source => {
        const rule = normalizedRule(source)
        return { rule, saving: promotionSaving({ productId: entry.productId, price: entry.price, quantity: 1 }, rule, entry.product) }
      })
      .sort((a, b) => b.saving - a.saving)
    if (!applicable.length) return entry
    const summary = ({ rule }) => ({
      name: rule.name,
      promoType: rule.promoType,
      discountType: rule.discountType,
      discountValue: Number(rule.discountValue),
      promoUnit: rule.promoUnit || null,
      discountPercent: rule.discountPercent,
      promoPrice: rule.promoPrice,
      bundleSize: rule.bundleSize,
      bundlePrice: rule.bundlePrice,
      minQuantity: rule.minQuantity,
      startTime: rule.startTime,
      endTime: rule.endTime,
    })
    const best = applicable[0]
    return {
      ...entry,
      effectivePrice: money(Math.max(0, Number(entry.price) - best.saving)),
      activePromotion: summary(best),
      activePromotions: applicable.map(summary),
    }
  })
}

export async function loadActiveHappyHourRules(db, { tenantId, branchId, timezone, now = new Date() }) {
  const rules = await db.happyHourRule.findMany({
    where: { tenantId, isActive: true, OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])] },
  })
  return rules.filter(rule => isHappyHourActive(rule, now, timezone))
}
