export interface BarPromotion {
  id?: string
  productId?: string | null
  eligibleProductIds?: string[]
  name: string
  startTime?: string | null
  endTime?: string | null
  promoType?: string | null
  discountType?: string | null
  discountValue?: number | null
  discountPercent?: number | null
  promoPrice?: number | null
  bundleSize?: number | null
  bundlePrice?: number | null
  minQuantity?: number | null
  promoUnit?: string | null
}

export interface BarPromotionProduct {
  baseUnit?: string | null
  contentsUnit?: string | null
  contentsPerBaseUnit?: number | null
  units?: Array<{ unitName: string; conversionFactor?: number | null }>
}

const roundMoney = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100
const normalize = (value: unknown) => String(value || '').trim().toLowerCase()

function quantityInPromotionUnit(quantity: number, promotion: BarPromotion, product: BarPromotionProduct) {
  const unit = normalize(promotion.promoUnit)
  if (!unit) return quantity
  if (unit === normalize(product.baseUnit)) return quantity
  if (unit === normalize(product.contentsUnit) && Number(product.contentsPerBaseUnit) > 0) {
    return quantity * Number(product.contentsPerBaseUnit)
  }
  const configuredUnit = product.units?.find(candidate => normalize(candidate.unitName) === unit)
  const factor = Number(configuredUnit?.conversionFactor)
  if (Number.isFinite(factor) && factor > 0) return quantity / factor
  return quantity
}

export function calculateBarLineTotal(price: number, quantity: number, product: BarPromotionProduct = {}, promotions: BarPromotion[] = []) {
  const unitPrice = Number(price) || 0
  const count = Number(quantity) || 0
  const gross = roundMoney(unitPrice * count)
  let bestSaving = 0

  for (const promotion of promotions) {
    const dealQuantity = quantityInPromotionUnit(count, promotion, product)
    const minimum = Number(promotion.minQuantity) || 1
    if (dealQuantity <= 0 || dealQuantity < minimum) continue
    let saving = 0
    const type = promotion.promoType || (promotion.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
    const pricePerDealUnit = gross / dealQuantity

    if (type === 'percent_off') {
      const percent = Number(promotion.discountPercent ?? promotion.discountValue)
      if (percent > 0 && percent <= 100) saving = gross * percent / 100
    } else if (type === 'fixed_off') {
      const amount = Number(promotion.discountValue)
      if (amount > 0) saving = Math.min(gross, amount * dealQuantity)
    } else if (type === 'price_override') {
      const dealPrice = Number(promotion.promoPrice)
      if (dealPrice >= 0 && dealPrice < pricePerDealUnit) saving = (pricePerDealUnit - dealPrice) * dealQuantity
    } else if (type === 'bulk_price') {
      const bundleSize = Number(promotion.bundleSize)
      const bundlePrice = Number(promotion.bundlePrice)
      if (bundleSize >= 1 && bundlePrice >= 0) {
        const bundles = Math.floor(dealQuantity / bundleSize)
        if (bundles > 0) {
          const remainder = dealQuantity - bundles * bundleSize
          saving = gross - (bundles * bundlePrice + remainder * pricePerDealUnit)
        }
      }
    }
    bestSaving = Math.max(bestSaving, Math.min(gross, saving))
  }

  return roundMoney(Math.max(0, gross - bestSaving))
}

export function calculateBarOrderTotal(lines: Array<{ price: number; quantity: number; productId?: string; product?: BarPromotionProduct; promotions?: BarPromotion[]; promotionId?: string | null }>) {
  const effectivePromotions = (line: { promotions?: BarPromotion[]; promotionId?: string | null }) => {
    const promos = line.promotions || []
    if (line.promotionId === 'none') return []
    if (line.promotionId) return promos.filter(promotion => promotion.id === line.promotionId)
    return promos
  }
  const gross = roundMoney(lines.reduce((sum, line) => sum + Math.max(0, Number(line.price) || 0) * Math.max(0, Number(line.quantity) || 0), 0))
  const lineDiscounts = lines.map(line => {
    const promotions = effectivePromotions(line)
    const nonBasketBundles = promotions.filter(promotion => !(promotion.promoType === 'bulk_price' && (!promotion.productId || (promotion.eligibleProductIds?.length || 0) > 1)))
    const lineGross = roundMoney(Math.max(0, Number(line.price) || 0) * Math.max(0, Number(line.quantity) || 0))
    return Math.max(0, lineGross - calculateBarLineTotal(line.price, line.quantity, line.product, nonBasketBundles))
  })
  const lineSavings = roundMoney(lineDiscounts.reduce((sum, amount) => sum + amount, 0))

  const rules = new Map<string, BarPromotion>()
  for (const line of lines) {
    if (line.promotionId === 'none') continue
    for (const promotion of line.promotions || []) {
      if (promotion.promoType !== 'bulk_price' || (promotion.productId && (promotion.eligibleProductIds?.length || 0) <= 1)) continue
      const key = promotion.id || JSON.stringify([promotion.name, promotion.bundleSize, promotion.bundlePrice, promotion.startTime, promotion.endTime])
      rules.set(key, promotion)
    }
  }

  let bestBasketNetSaving = 0
  for (const promotion of rules.values()) {
    const size = Number(promotion.bundleSize)
    const bundlePrice = Number(promotion.bundlePrice)
    if (!Number.isFinite(size) || size < 1 || !Number.isFinite(bundlePrice) || bundlePrice < 0) continue
    const eligible = lines
      .map((line, index) => ({ index, productId: line.productId, quantity: Math.max(0, Number(line.quantity) || 0), price: Math.max(0, Number(line.price) || 0), promotions: line.promotions || [], promotionId: line.promotionId ?? null }))
      .map(line => {
        const matches = line.promotionId !== 'none' && line.promotions.some(candidate => candidate.id && promotion.id
          ? candidate.id === promotion.id
          : candidate.name === promotion.name && candidate.promoType === 'bulk_price' && (!candidate.productId || (candidate.eligibleProductIds?.length || 0) > 1))
        const selectedOfferMatches = !line.promotionId || line.promotionId === promotion.id
        const eligibleProduct = !promotion.eligibleProductIds?.length || promotion.eligibleProductIds.includes(line.productId || '')
        return matches && selectedOfferMatches && eligibleProduct ? line : { ...line, quantity: 0 }
      })
    if (eligible.reduce((sum, line) => sum + line.quantity, 0) < (Number(promotion.minQuantity) || 1)) continue
    const bundleCount = Math.floor(eligible.reduce((sum, line) => sum + line.quantity, 0) / size)
    let saving = 0
    let replacedItemDiscount = 0
    for (let bundle = 0; bundle < bundleCount; bundle += 1) {
      let need = size
      let bundleGross = 0
      for (const line of eligible) {
        if (need <= 0) break
        const used = Math.min(line.quantity, need)
        bundleGross += used * line.price
        const sourceQuantity = Math.max(0, Number(lines[line.index].quantity) || 0)
        if (sourceQuantity > 0) replacedItemDiscount += lineDiscounts[line.index] * used / sourceQuantity
        line.quantity -= used
        need -= used
      }
      saving += Math.max(0, bundleGross - bundlePrice)
    }
    bestBasketNetSaving = Math.max(bestBasketNetSaving, roundMoney(saving - replacedItemDiscount))
  }

  return roundMoney(Math.max(0, gross - lineSavings - Math.max(0, bestBasketNetSaving)))
}

export function barPromotionLabel(promotion: BarPromotion) {
  const type = promotion.promoType || (promotion.discountType === 'percentage' ? 'percent_off' : 'fixed_off')
  const unit = promotion.promoUnit ? ` ${promotion.promoUnit}` : ''
  if (type === 'percent_off') return `${Number(promotion.discountPercent ?? promotion.discountValue).toLocaleString()}% off`
  if (type === 'fixed_off') return `${Number(promotion.discountValue).toLocaleString()} off${unit ? ` per${unit}` : ''}`
  if (type === 'price_override') return `${Number(promotion.promoPrice).toLocaleString()} per ${promotion.promoUnit || 'unit'}`
  if (type === 'bulk_price') return `${Number(promotion.bundleSize).toLocaleString()}${unit ? `${unit}${unit.endsWith('s') ? '' : 's'}` : ' items'} for ${Number(promotion.bundlePrice).toLocaleString()}`
  return 'Promotion'
}

export function barPromotionThresholdNote(promotion: BarPromotion) {
  if (promotion.promoType === 'bulk_price' && Number(promotion.bundleSize) > 0) {
    if ((promotion.eligibleProductIds?.length || 0) > 1) return `Mix the selected Bar items to complete a bundle of ${Number(promotion.bundleSize).toLocaleString()} items. Other items do not count; extras stay at their regular or selected offer price.`
    if (!promotion.productId) return `Mix eligible Bar items to complete a bundle of ${Number(promotion.bundleSize).toLocaleString()} items. Extra items stay at regular price.`
    return `Regular price applies until a complete bundle of ${Number(promotion.bundleSize).toLocaleString()} ${promotion.promoUnit || 'items'} is selected. Extra items stay at regular price.`
  }
  if (Number(promotion.minQuantity) > 1) {
    return `Regular price applies below ${Number(promotion.minQuantity).toLocaleString()} ${promotion.promoUnit || 'items'}.`
  }
  return ''
}
