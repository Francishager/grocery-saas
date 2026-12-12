const money = value => Math.round((Number(value) || 0) * 100) / 100

function localScheduleParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'Africa/Kampala',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = type => parts.find(part => part.type === type)?.value
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return { day: days[get('weekday')], minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

function parseDays(value) {
  if (!value || !String(value).trim()) return []
  return [...new Set(String(value).split(',').map(day => Number(day.trim())).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))]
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
  const days = parseDays(rule.daysOfWeek)
  if (!days.length) return start <= end ? local.minutes >= start && local.minutes < end : local.minutes >= start || local.minutes < end
  if (start <= end) return days.includes(local.day) && local.minutes >= start && local.minutes < end
  if (local.minutes >= start) return days.includes(local.day)
  if (local.minutes < end) return days.includes((local.day + 6) % 7)
  return false
}

export function happyHourSaving(unitPrice, quantity, rule) {
  const lineValue = Math.max(0, money(unitPrice) * Math.max(0, Number(quantity) || 0))
  const discountValue = Number(rule?.discountValue)
  if (!lineValue || !Number.isFinite(discountValue) || discountValue <= 0) return 0
  if (rule.discountType === 'percentage') return money(Math.min(lineValue, lineValue * Math.min(discountValue, 100) / 100))
  if (rule.discountType === 'fixed') return money(Math.min(lineValue, discountValue * Math.max(0, Number(quantity) || 0)))
  return 0
}

export function bestHappyHourForItem(item, rules) {
  let best = null
  for (const rule of rules) {
    if (rule.productId && rule.productId !== item.productId) continue
    const saving = happyHourSaving(item.price, item.quantity, rule)
    if (saving > (best?.saving || 0)) best = { rule, saving }
  }
  return best
}

export function applyHappyHourToItems(items, rules) {
  return items.map(item => {
    if (item.station !== 'bar') return item
    const match = bestHappyHourForItem(item, rules)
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
    const match = bestHappyHourForItem({ productId: entry.productId, price: entry.price, quantity: 1 }, rules)
    if (!match) return entry
    return {
      ...entry,
      effectivePrice: money(Math.max(0, Number(entry.price) - match.saving)),
      activePromotion: {
        name: match.rule.name,
        discountType: match.rule.discountType,
        discountValue: Number(match.rule.discountValue),
      },
    }
  })
}

export async function loadActiveHappyHourRules(db, { tenantId, branchId, timezone, now = new Date() }) {
  const rules = await db.happyHourRule.findMany({
    where: { tenantId, isActive: true, OR: [{ branchId: null }, ...(branchId ? [{ branchId }] : [])] },
  })
  return rules.filter(rule => isHappyHourActive(rule, now, timezone))
}
