import { notifyOwnerOfLowStock } from '../utils/notifications.js'

// Menu availability must mirror deductRestaurantOrderInventory: items with an
// active recipe are limited by their ingredients' stock, everything else by
// the product's own quantity. Stock already committed to open orders
// (pending/preparing/ready — not yet served, so not yet deducted) is
// subtracted so waiters cannot oversell what earlier orders already claimed;
// cancelling an order releases its commitment. Returns null for service items.
export async function attachMenuStockAvailability(db, tenantId, entries) {
  const productIds = [...new Set(entries.map(entry => entry.productId).filter(Boolean))]
  if (!productIds.length) return entries
  const openItems = await db.restaurantOrderItem.findMany({
    where: { order: { tenantId, stockDeductedAt: null, status: { notIn: ['completed', 'cancelled'] } } },
    select: { productId: true, quantity: true, product: { select: { itemType: true } } },
    take: 5000,
  })
  const openProductIds = [...new Set(openItems.map(item => item.productId).filter(Boolean))]
  const recipeProductIds = [...new Set([...productIds, ...openProductIds])]
  const recipes = await db.recipe.findMany({
    where: { tenantId, productId: { in: recipeProductIds }, isActive: true },
    include: { ingredients: { include: { product: { select: { quantity: true } } } } },
  })
  const recipeByProduct = new Map(recipes.filter(recipe => recipe.ingredients.length > 0).map(recipe => [recipe.productId, recipe]))
  const itemTypeByProduct = new Map()
  for (const entry of entries) if (entry.product?.itemType) itemTypeByProduct.set(entry.productId, entry.product.itemType)
  for (const item of openItems) {
    if (item.product?.itemType && !itemTypeByProduct.has(item.productId)) itemTypeByProduct.set(item.productId, item.product.itemType)
  }
  // Committed stock units per inventory product, resolved through recipes the
  // same way deduction resolves them.
  const committed = new Map()
  const addCommitted = (productId, qty) => committed.set(productId, (committed.get(productId) || 0) + qty)
  for (const item of openItems) {
    const qty = Number(item.quantity || 0)
    if (!Number.isFinite(qty) || qty <= 0) continue
    const recipe = recipeByProduct.get(item.productId)
    if (recipe) {
      for (const ingredient of recipe.ingredients) {
        const need = Number(ingredient.quantity || 0)
        if (need > 0) addCommitted(ingredient.productId, need * qty)
      }
    } else if (itemTypeByProduct.get(item.productId) !== 'service') {
      addCommitted(item.productId, qty)
    }
  }
  // Per menu item: which inventory products it consumes and how much per unit.
  const consumptionOf = (productId) => {
    const recipe = recipeByProduct.get(productId)
    if (recipe) return recipe.ingredients.filter(i => Number(i.quantity || 0) > 0).map(i => ({ productId: i.productId, perItem: Number(i.quantity) }))
    if (itemTypeByProduct.get(productId) === 'service') return []
    return [{ productId, perItem: 1 }]
  }
  // Stock on hand per inventory product (entries carry their own product row;
  // ingredient products are read from the recipe include above).
  const stockByProduct = new Map()
  for (const entry of entries) {
    if (entry.product?.itemType !== 'service') stockByProduct.set(entry.productId, Number(entry.product?.quantity ?? 0))
  }
  for (const recipe of recipes) {
    for (const ingredient of recipe.ingredients) {
      stockByProduct.set(ingredient.productId, Number(ingredient.product?.quantity ?? 0))
    }
  }
  for (const entry of entries) {
    if (entry.product?.itemType === 'service') {
      entry.availableQuantity = null
      continue
    }
    const consumed = consumptionOf(entry.productId)
    if (!consumed.length) {
      entry.availableQuantity = null
      continue
    }
    let available = Infinity
    for (const use of consumed) {
      const stock = stockByProduct.get(use.productId)
      if (stock === undefined) continue
      const free = Math.max(0, stock - (committed.get(use.productId) || 0))
      available = Math.min(available, Math.floor(free / use.perItem))
    }
    entry.availableQuantity = available === Infinity ? null : Math.max(0, available)
  }
  return entries
}

export async function deductRestaurantOrderInventory(tx, tenantId, items) {
  const requiredByProduct = new Map()

  for (const item of items) {
    const recipe = await tx.recipe.findFirst({
      where: { productId: item.productId, tenantId, isActive: true },
      include: { ingredients: true },
    })
    // A recipe only takes over deduction when it actually lists ingredients;
    // an empty recipe must not silently exempt the item from stock relief.
    if (recipe && recipe.ingredients.length > 0) {
      for (const ingredient of recipe.ingredients) {
        const required = Number(ingredient.quantity || 0) * Number(item.quantity || 0)
        requiredByProduct.set(ingredient.productId, (requiredByProduct.get(ingredient.productId) || 0) + required)
      }
    } else if (item.product?.itemType !== 'service') {
      requiredByProduct.set(item.productId, (requiredByProduct.get(item.productId) || 0) + Number(item.quantity || 0))
    }
  }

  for (const [productId, quantity] of requiredByProduct) {
    if (!Number.isFinite(quantity) || quantity <= 0) continue
    const result = await tx.product.updateMany({
      where: { id: productId, tenantId, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    })
    if (result.count !== 1) {
      const product = await tx.product.findFirst({ where: { id: productId, tenantId }, select: { name: true, quantity: true } })
      const error = new Error(`${product?.name || 'An inventory item'} has insufficient stock to complete this order.`)
      error.statusCode = 409
      throw error
    }
    const updated = await tx.product.findFirst({
      where: { id: productId, tenantId },
      select: { id: true, name: true, quantity: true, minStock: true, baseUnit: true },
    })
    if (updated && Number(updated.quantity) <= Number(updated.minStock || 0)) {
      await notifyOwnerOfLowStock({ prismaClient: tx, tenantId, product: updated }).catch(() => {})
    }
  }
}
