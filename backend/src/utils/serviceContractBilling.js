export function contractPeriodDate(contract) {
  return contract.nextBillingDate || contract.startDate
}

export function advanceContractPeriod(date, cycle) {
  if (cycle === 'one_time') return null
  const months = cycle === 'quarterly' ? 3 : cycle === 'yearly' ? 12 : cycle === 'monthly' ? 1 : 0
  if (!months) throw new Error('Unsupported service contract billing cycle.')
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const day = date.getUTCDate()
  const targetMonth = month + months
  const targetYear = year + Math.floor(targetMonth / 12)
  const normalizedMonth = targetMonth % 12
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate()
  const sourceLastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(targetYear, normalizedMonth, day === sourceLastDay ? lastDay : Math.min(day, lastDay)))
}

export function isContractPeriodDue(contract, period, today = new Date()) {
  if (!(period instanceof Date) || !Number.isFinite(period.getTime())) return false
  const expected = contractPeriodDate(contract)
  if (!expected || period.toISOString().slice(0, 10) !== expected.toISOString().slice(0, 10)) return false
  const todayDate = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  const periodDate = Date.UTC(period.getUTCFullYear(), period.getUTCMonth(), period.getUTCDate())
  if (periodDate > todayDate) return false
  if (contract.endDate && periodDate > Date.UTC(contract.endDate.getUTCFullYear(), contract.endDate.getUTCMonth(), contract.endDate.getUTCDate())) return false
  return true
}
