const sum = (aggregate, field) => Number(aggregate?._sum?.[field] || 0)

export function summarizeSalesAggregates(posAggregate, receivableAggregate, posCount, receivableCount) {
  const count = Number(posCount || 0) + Number(receivableCount || 0)
  const grossSales = sum(posAggregate, 'total') + sum(receivableAggregate, 'total')
  const totalRevenue = [posAggregate, receivableAggregate].reduce((total, aggregate) =>
    total + Math.max(0, sum(aggregate, 'total') - sum(aggregate, 'tax')), 0)
  const totalSubtotal = sum(posAggregate, 'subtotal') + sum(receivableAggregate, 'subtotal')
  const totalDiscount = ['discount', 'cashDiscount'].reduce((total, field) =>
    total + sum(posAggregate, field) + sum(receivableAggregate, field), 0)
  const totalTax = sum(posAggregate, 'tax') + sum(receivableAggregate, 'tax')

  return {
    count,
    grossSales,
    totalRevenue,
    totalSubtotal,
    totalDiscount,
    totalTax,
    avgSale: count ? totalRevenue / count : 0,
    avgGrossSale: count ? grossSales / count : 0,
  }
}
