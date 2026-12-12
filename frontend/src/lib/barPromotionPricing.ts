export interface BarPromotion {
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
    return `Regular price applies until a complete bundle of ${Number(promotion.bundleSize).toLocaleString()} ${promotion.promoUnit || 'items'} is selected. Extra items stay at regular price.`
  }
  if (Number(promotion.minQuantity) > 1) {
    return `Regular price applies below ${Number(promotion.minQuantity).toLocaleString()} ${promotion.promoUnit || 'items'}.`
  }
  return ''
}
