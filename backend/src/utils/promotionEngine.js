const toMoney = (value) => Math.round((Number(value) || 0) * 100) / 100
const norm = (value) => String(value || '').trim().toLowerCase()

// Promotion engine — applies basket/night deals and promo pricing to sale lines.
// A promotion either targets one product or every sellable item (productId null).
// Deals can be counted in any of the product's units (crate, pack, bottle...)
// via promoUnit, matching the inventory packaging structure (baseUnit,
// contentsUnit/contentsPerBaseUnit, selling units).
// The best (largest saving) matching promotion wins per line. Savings are added
// to the line's flat discount so receipts, tax base and reports stay consistent.

function minutesOf(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  return h * 60 + m
}

function localParts(date, timezone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'UTC',
      hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
    }).formatToParts(date)
    const get = (type) => parts.find((p) => p.type === type)?.value
    const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    return { minutes: Number(get('hour')) * 60 + Number(get('minute')), day: dayMap[get('weekday')] ?? new Date(date).getDay() }
  } catch {
    return { minutes: date.getHours() * 60 + date.getMinutes(), day: date.getDay() }
  }
}

function withinSchedule(promo, now, timezone) {
  const today = new Date(now)
  if (promo.startDate && today < new Date(promo.startDate)) return false
  if (promo.endDate && today > new Date(promo.endDate)) return false
  if (promo.daysOfWeek) {
    const allowed = String(promo.daysOfWeek).split(',').map((d) => Number(d.trim())).filter(Number.isFinite)
    if (allowed.length && !allowed.includes(localParts(now, timezone).day)) return false
  }
  const start = minutesOf(promo.startTime)
  const end = minutesOf(promo.endTime)
  if (start != null && end != null) {
    const { minutes } = localParts(now, timezone)
    // Overnight windows (e.g. 18:00-02:00) are supported.
    const inside = start <= end ? (minutes >= start && minutes <= end) : (minutes >= start || minutes <= end)
    if (!inside) return false
  } else if (start != null || end != null) {
    return false // half-configured window never applies
  }
  return true
}

function lineBaseTotal(item) {
  return Number(item.price || 0) * Number(item.quantity || 0)
}

// Quantity of the line expressed in the promotion's deal unit.
// item.baseQty is in base units (e.g. crates); conversionFactor maps selling
// units to base units, and contentsPerBaseUnit maps base units to contents.
export function dealQuantity(item, promo, product) {
  const sellingQty = Number(item.quantity || 0)
  const promoUnit = norm(promo?.promoUnit)
  if (!promoUnit || !product) return sellingQty

  const baseQty = Number(item.baseQty ?? (sellingQty * Number(item.conversionFactor || 1)))

  if (promoUnit === norm(product.baseUnit)) return baseQty
  if (promoUnit === norm(product.contentsUnit) && Number(product.contentsPerBaseUnit) > 0) {
    return baseQty * Number(product.contentsPerBaseUnit)
  }
  const unit = (product.units || []).find((u) => norm(u.unitName) === promoUnit)
  if (unit) {
    const factor = Number(unit.conversionFactor)
    if (Number.isFinite(factor) && factor > 0) return baseQty / factor
  }
  // Unknown unit name — fall back to the line's selling quantity.
  return sellingQty
}

// Saving this promotion would give on the line, in currency units. 0 = no deal.
export function promotionSaving(item, promo, product = null) {
  const price = Number(item.price || 0)
  if (price <= 0) return 0
  const dealQty = dealQuantity(item, promo, product)
  if (dealQty <= 0 || dealQty < (Number(promo.minQuantity) || 1)) return 0

  const lineTotal = lineBaseTotal(item)
  const pricePerDealUnit = dealQty > 0 ? lineTotal / dealQty : 0

  if (promo.promoType === 'percent_off') {
    const pct = Number(promo.discountPercent) || 0
    if (pct <= 0 || pct > 100) return 0
    return toMoney(lineTotal * pct / 100)
  }

  if (promo.promoType === 'price_override') {
    const promoPrice = Number(promo.promoPrice)
    if (!Number.isFinite(promoPrice) || promoPrice < 0 || promoPrice >= pricePerDealUnit) return 0
    return toMoney((pricePerDealUnit - promoPrice) * dealQty)
  }

  if (promo.promoType === 'bulk_price') {
    const size = Number(promo.bundleSize) || 0
    const bundlePrice = Number(promo.bundlePrice)
    if (size < 1 || !Number.isFinite(bundlePrice) || bundlePrice < 0) return 0
    const groups = Math.floor(dealQty / size)
    if (groups < 1) return 0
    const remainder = dealQty - groups * size
    const promoTotal = groups * bundlePrice + remainder * pricePerDealUnit
    return Math.max(0, toMoney(lineTotal - promoTotal))
  }

  return 0
}

export async function loadActivePromotions(db, tenantId, branchId, timezone) {
  const promos = await db.promotion.findMany({
    where: {
      tenantId,
      isActive: true,
      OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])],
    },
    select: {
      id: true, name: true, productId: true, promoUnit: true, promoType: true,
      discountPercent: true, promoPrice: true, bundleSize: true, bundlePrice: true,
      minQuantity: true, startTime: true, endTime: true, daysOfWeek: true,
      startDate: true, endDate: true,
    },
  })
  const now = new Date()
  return promos.filter((p) => withinSchedule(p, now, timezone))
}

// Applies the best matching promotion per line. Mutates item.discount and
// item.total; returns the list of applied promotions for receipts/audit.
// productById maps productId -> { baseUnit, contentsUnit, contentsPerBaseUnit, units }.
export function applyPromotionsToItems(items, promotions, productById = new Map()) {
  const applied = []
  for (const item of items) {
    const product = item.productId ? productById.get(item.productId) : null
    const candidates = promotions.filter((p) =>
      !p.productId || String(p.productId) === String(item.productId)
    )
    let best = null
    let bestSaving = 0
    for (const promo of candidates) {
      const saving = promotionSaving(item, promo, product)
      if (saving > bestSaving) { best = promo; bestSaving = saving }
    }
    if (!best || bestSaving <= 0) continue

    // Never let the promo push the line discount past the line total.
    const lineTotal = lineBaseTotal(item)
    const headroom = Math.max(0, toMoney(lineTotal - Number(item.discount || 0) - Number(item.cashDiscount || 0)))
    const saving = Math.min(bestSaving, headroom)
    if (saving <= 0) continue

    item.discount = toMoney(Number(item.discount || 0) + saving)
    item.total = Math.max(0, toMoney(lineTotal - item.discount - Number(item.cashDiscount || 0)))
    applied.push({ itemName: item.productName || item.customName || 'Item', promotionId: best.id, promotionName: best.name, amount: saving })
  }
  return applied
}
