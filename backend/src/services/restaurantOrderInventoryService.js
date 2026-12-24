import { notifyOwnerOfLowStock } from '../utils/notifications.js'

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
