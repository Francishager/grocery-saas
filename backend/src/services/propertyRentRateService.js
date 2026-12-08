const monthKey = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
const amount = value => Math.round((Number(value) || 0) * 100) / 100

export async function recordTenancyRentRate(tx, { tenancy, newAmount, changedById, effectivePeriod, changeSource, note }) {
  const nextAmount = amount(newAmount)
  let baseline = await tx.propertyRentRateHistory.findFirst({
    where: { tenancyId: tenancy.id },
    orderBy: [{ effectivePeriod: 'desc' }, { sequence: 'desc' }],
    select: { id: true, newAmount: true, effectivePeriod: true },
  })

  if (!baseline) {
    const startingAmount = amount(tenancy.rentAmount)
    baseline = await tx.propertyRentRateHistory.create({ data: {
      tenantId: tenancy.tenantId,
      unitId: tenancy.unitId,
      tenancyId: tenancy.id,
      previousAmount: startingAmount,
      newAmount: startingAmount,
      effectivePeriod: monthKey(tenancy.startDate),
      changedById,
      changeSource: 'legacy_baseline',
      note: 'Baseline captured when rent-rate history tracking began.',
    } })
  }

  const previousRate = await tx.propertyRentRateHistory.findFirst({
    where: { tenancyId: tenancy.id, effectivePeriod: { lte: effectivePeriod } },
    orderBy: [{ effectivePeriod: 'desc' }, { sequence: 'desc' }],
    select: { newAmount: true },
  })
  const previousAmount = previousRate ? amount(previousRate.newAmount) : amount(tenancy.rentAmount)
  if (previousAmount === nextAmount) return null

  return tx.propertyRentRateHistory.create({ data: {
    tenantId: tenancy.tenantId,
    unitId: tenancy.unitId,
    tenancyId: tenancy.id,
    previousAmount,
    newAmount: nextAmount,
    effectivePeriod,
    changedById,
    changeSource,
    note: note || null,
  } })
}

export async function nextRentRatePeriod(tx, tenancyId, period) {
  const next = await tx.propertyRentRateHistory.findFirst({
    where: { tenancyId, effectivePeriod: { gt: period } },
    orderBy: [{ effectivePeriod: 'asc' }, { sequence: 'asc' }],
    select: { effectivePeriod: true },
  })
  return next?.effectivePeriod || null
}

export async function rentAmountForPeriod(tx, tenancy, period) {
  const rate = await tx.propertyRentRateHistory.findFirst({
    where: { tenantId: tenancy.tenantId, tenancyId: tenancy.id, effectivePeriod: { lte: period } },
    orderBy: [{ effectivePeriod: 'desc' }, { sequence: 'desc' }],
    select: { newAmount: true },
  })
  return rate ? amount(rate.newAmount) : amount(tenancy.rentAmount)
}

export function correctedRentChargeValues(charge, periodAmount, now = new Date()) {
  const nextAmount = amount(periodAmount)
  const amountPaid = amount(charge.amountPaid)
  if (amountPaid > nextAmount + 0.01) {
    throw Object.assign(new Error('Payments already recorded exceed the rent for the corrected month. Reconcile the excess as tenant rent advance before correcting this period.'), { statusCode: 409 })
  }
  const dueDate = new Date(charge.dueDate)
  const status = amountPaid + 0.001 >= nextAmount ? 'paid'
    : amountPaid > 0 ? 'partial'
      : dueDate < now ? 'overdue' : 'unpaid'
  return { amount: nextAmount, status }
}

export function rentLateFeeAmount({ type, value, overdueAmount }) {
  const feeValue = Number(value)
  const unpaid = amount(overdueAmount)
  if (!Number.isFinite(feeValue) || feeValue <= 0 || unpaid <= 0) return 0
  if (type === 'fixed') return amount(feeValue)
  if (type === 'percent') return amount(unpaid * Math.min(feeValue, 100) / 100)
  return 0
}

export async function recordUnitRentRate(tx, { tenantId, unitId, previousAmount, newAmount, changedById, effectivePeriod }) {
  const before = amount(previousAmount)
  const after = amount(newAmount)
  if (before === after) return null
  return tx.propertyRentRateHistory.create({ data: {
    tenantId,
    unitId,
    previousAmount: before,
    newAmount: after,
    effectivePeriod,
    changedById,
    changeSource: 'unit_edit',
    note: 'Default unit rent changed; active tenancy rates are recorded separately.',
  } })
}

export { monthKey }
