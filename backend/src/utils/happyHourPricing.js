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
  if (Array.isArray(rule.scheduleSlots) && rule.scheduleSlots.length) {
    let local
    try { local = localScheduleParts(now, timezone) } catch { local = localScheduleParts(now, 'Africa/Kampala') }
    return rule.scheduleSlots.some(slot => {
      const start = timeMinutes(slot?.startTime)
      const end = timeMinutes(slot?.endTime)
      if (start == null || end == null) return false
      if (slot.mode === 'date') {
        const scheduledDate = dateKey(slot.date)
        if (!scheduledDate) return false
        if (local.date === scheduledDate) return start <= end ? local.minutes >= start && local.minutes < end : local.minutes >= start
        if (start > end && local.minutes < end) {
          const previousDay = new Date(`${local.date}T12:00:00.000Z`)
          previousDay.setUTCDate(previousDay.getUTCDate() - 1)
          return previousDay.toISOString().slice(0, 10) === scheduledDate
        }
        return false
      }
      const slotRule = {
        ...rule,
        scheduleSlots: null,
        startTime: slot.startTime,
        endTime: slot.endTime,
        daysOfWeek: slot.mode === 'weekly' ? slot.daysOfWeek : null,
        startDate: slot.startDate || null,
        endDate: slot.endDate || null,
      }
      return isHappyHourActive(slotRule, now, timezone)
    })
  }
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

function ruleProductIds(rule) {
  const ids = Array.isArray(rule?.eligibleProductIds) ? rule.eligibleProductIds.filter(Boolean) : []
  return ids.length ? ids : rule?.productId ? [rule.productId] : []
}

function ruleMatchesProduct(rule, productId) {
  const ids = ruleProductIds(rule)
  return !ids.length || ids.includes(productId)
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
  const selectedId = item.promotionId && item.promotionId !== 'none' ? item.promotionId : null
  let best = null
  for (const source of rules) {
    const rule = normalizedRule(source)
    if (rule.promoType === 'bulk_price' && (!rule.productId || (rule.eligibleProductIds || []).length > 1)) continue
    if (!ruleMatchesProduct(rule, item.productId)) continue
    if (selectedId && rule.id !== selectedId) continue
    const saving = promotionSaving(item, rule, product)
    if (saving > (best?.saving || 0)) best = { rule, saving }
  }
  return best
}

function allProductBundleAllocations(items, rules, pricedItems) {
  const barLines = items
    .map((item, index) => ({ item, index }))
    // Lines explicitly set to "no promotion" stay out of the bundle; every other
    // bar line — auto or with a chosen offer — can mix into the bundle while
    // keeping its own promotion discount.
    .filter(({ item }) => item.station === 'bar' && item.promotionId !== 'none' && Number(item.quantity) > 0 && Number(item.price) >= 0)
  if (!barLines.length) return []

  return rules
    .map(normalizedRule)
    .filter(rule => rule.promoType === 'bulk_price' && (!rule.productId || ruleProductIds(rule).length > 1) && Number(rule.bundleSize) >= 1 && Number(rule.bundlePrice) >= 0)
    .map(rule => {
      const bundleSize = Number(rule.bundleSize)
      const eligibleLines = barLines.filter(({ item }) => {
        const selectedId = item.promotionId && item.promotionId !== 'none' ? item.promotionId : null
        return (!selectedId || selectedId === rule.id) && ruleMatchesProduct(rule, item.productId)
      })
      const totalQuantity = eligibleLines.reduce((sum, { item }) => sum + Number(item.quantity), 0)
      if (totalQuantity < Number(rule.minQuantity || 1)) return { rule, allocations: new Map(), replacedDiscounts: new Map(), savingTotal: 0, netSaving: 0 }
      const bundleCount = Math.floor(totalQuantity / bundleSize)
      const allocations = new Map()
      const replacedDiscounts = new Map()
      let remaining = eligibleLines.map(({ item, index }) => ({ index, quantity: Number(item.quantity), price: Number(item.price) }))
      let savingTotal = 0

      for (let bundle = 0; bundle < bundleCount; bundle += 1) {
        let need = bundleSize
        const segments = []
        for (const line of remaining) {
          if (need <= 0) break
          const quantity = Math.min(line.quantity, need)
          if (quantity > 0) segments.push({ index: line.index, quantity, price: line.price })
          line.quantity -= quantity
          need -= quantity
        }
        remaining = remaining.filter(line => line.quantity > 0)
        const gross = money(segments.reduce((sum, segment) => sum + segment.price * segment.quantity, 0))
        const saving = money(Math.min(gross, Math.max(0, gross - Number(rule.bundlePrice))))
        if (!saving || !gross) continue
        savingTotal = money(savingTotal + saving)
        for (const segment of segments) {
          const source = items[segment.index]
          const lineQuantity = Number(source.quantity) || 0
          const autoDiscount = Math.max(0, money(Number(pricedItems?.[segment.index]?.discount || 0) - Number(source.discount || 0)))
          const replaced = lineQuantity > 0 ? money(autoDiscount * segment.quantity / lineQuantity) : 0
          replacedDiscounts.set(segment.index, money((replacedDiscounts.get(segment.index) || 0) + replaced))
        }
        let allocated = 0
        segments.forEach((segment, position) => {
          const share = position === segments.length - 1
            ? money(saving - allocated)
            : money(saving * (segment.price * segment.quantity) / gross)
          allocated = money(allocated + share)
          allocations.set(segment.index, money((allocations.get(segment.index) || 0) + share))
        })
      }
      const replacedDiscountTotal = money([...replacedDiscounts.values()].reduce((sum, amount) => sum + amount, 0))
      return { rule, allocations, replacedDiscounts, savingTotal, netSaving: money(savingTotal - replacedDiscountTotal) }
    })
    .sort((a, b) => b.netSaving - a.netSaving)
}

export function happyHourSaving(unitPrice, quantity, rule, product = null) {
  return promotionSaving({ price: unitPrice, quantity, productId: rule?.productId }, normalizedRule(rule || {}), product)
}

export function applyHappyHourToItems(items, rules, productById = new Map()) {
  const priced = items.map(item => {
    if (item.station !== 'bar' || item.promotionId === 'none') return item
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

  const bundleOffers = allProductBundleAllocations(items, rules, priced)
  const bestBundle = bundleOffers[0]
  if (!bestBundle) return priced

  // The bundle replaces per-item discounts on its units; extras retain their
  // individual offers and excluded products remain untouched.
  if (bestBundle.netSaving <= 0) return priced

  return priced.map((item, index) => {
    const source = items[index]
    if (source.station !== 'bar' || source.promotionId === 'none') return item
    const share = bestBundle.allocations.get(index) || 0
    const base = money(Number(item.price) * Number(item.quantity))
    const originalDiscount = Math.max(0, Number(source.discount) || 0)
    const autoDiscount = Math.max(0, money(Number(item.discount || 0) - originalDiscount))
    const replacedDiscount = Math.min(autoDiscount, bestBundle.replacedDiscounts.get(index) || 0)
    const retainedDiscount = Math.max(0, Number(item.discount || 0) - replacedDiscount)
    const saving = Math.min(share, Math.max(0, base - retainedDiscount))
    if (saving <= 0 && replacedDiscount <= 0) return item
    return {
      ...item,
      discount: money(retainedDiscount + saving),
      total: money(Math.max(0, base - retainedDiscount - saving)),
      promotionName: bestBundle.rule.name,
    }
  })
}

export function annotateHappyHourEntries(entries, rules) {
  return entries.map(entry => {
    if (entry.station !== 'bar') return entry
    const applicable = (rules || [])
      .filter(rule => ruleMatchesProduct(rule, entry.productId))
      .map(source => {
        const rule = normalizedRule(source)
        return { rule, saving: promotionSaving({ productId: entry.productId, price: entry.price, quantity: 1 }, rule, entry.product) }
      })
      .sort((a, b) => b.saving - a.saving)
    if (!applicable.length) return entry
    const summary = ({ rule }) => ({
      id: rule.id,
      productId: rule.productId || null,
      eligibleProductIds: ruleProductIds(rule),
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
