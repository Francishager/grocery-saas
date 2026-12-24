import test from 'node:test'
import assert from 'node:assert/strict'
import { assertTransactionQuota, countTenantTransactions, getTransactionQuota, transactionQuotaWindowStart } from '../src/utils/transactionQuota.js'

// Minimal Prisma stub: every model count returns `counts[model]`, $queryRaw
// returns rows for clinic/school tables.
function stubClient({ counts = {}, tenant = null, topUpUnits = 0 } = {}) {
  const model = (name) => ({
    count: async ({ where } = {}) => {
      // honour the status filters used by the quota sources
      const key = `${name}:${JSON.stringify(where?.status ?? where?.OR ?? null)}`
      return counts[key] ?? counts[name] ?? 0
    },
  })
  return {
    sale: model('sale'),
    saleRecord: model('saleRecord'),
    restaurantOrder: model('restaurantOrder'),
    rental: model('rental'),
    rentalPayment: model('rentalPayment'),
    appointment: model('appointment'),
    workOrder: model('workOrder'),
    serviceJobCard: model('serviceJobCard'),
    serviceContract: model('serviceContract'),
    propertyRentPayment: model('propertyRentPayment'),
    propertySale: model('propertySale'),
    $queryRaw: async () => [{ count: counts.raw ?? 0 }],
    tenant: { findUnique: async () => tenant },
    usageTopUp: { aggregate: async () => ({ _sum: { units: topUpUnits } }) },
  }
}

const baseTenant = {
  timezone: 'Africa/Kampala',
  currency: 'UGX',
  plan: { maxTransactionsPerMonth: 100, transactionTopUpUnitSize: 50, transactionTopUpUnitPrice: 20000, currency: 'USD' },
  usageLimit: null,
}

test('window start is 30 days before now', () => {
  const now = new Date('2026-02-15T12:00:00Z')
  assert.equal(transactionQuotaWindowStart(now).toISOString(), '2026-01-16T12:00:00.000Z')
})

test('counts sum across modules and survive missing tables', async () => {
  const client = stubClient({ counts: { sale: 10, saleRecord: 5, rental: 3 } })
  const usage = await countTenantTransactions('t1', { client, now: new Date() })
  assert.equal(usage.byModule.posSales.count, 15)
  assert.equal(usage.byModule.rentals.count, 3)
  assert.equal(usage.total, 18)
})

test('effective limit combines plan base and active top-up units', async () => {
  const client = stubClient({ tenant: baseTenant, topUpUnits: 50, counts: { sale: 120 } })
  const quota = await getTransactionQuota('t1', { client })
  assert.equal(quota.baseLimit, 100)
  assert.equal(quota.limit, 150)
  assert.equal(quota.used, 120)
  assert.equal(quota.exceeded, false)
  assert.equal(quota.warn, true) // 120 >= 150*0.8
  assert.equal(quota.currency, 'UGX') // tenant currency wins over plan currency
})

test('tenant usageLimit override beats plan limit; -1 is unlimited', async () => {
  const overridden = stubClient({
    tenant: { ...baseTenant, usageLimit: { maxTransactionsPerMonth: 10 } },
    counts: { sale: 12 },
  })
  const q1 = await getTransactionQuota('t1', { client: overridden })
  assert.equal(q1.limit, 10)
  assert.equal(q1.exceeded, true)

  const unlimited = stubClient({
    tenant: { ...baseTenant, plan: { ...baseTenant.plan, maxTransactionsPerMonth: -1 } },
    counts: { sale: 99999 },
  })
  const q2 = await getTransactionQuota('t1', { client: unlimited })
  assert.equal(q2.unlimited, true)
  assert.equal(q2.exceeded, false)
})

test('assertTransactionQuota throws LIMIT_REACHED only when exceeded', async () => {
  const under = stubClient({ tenant: baseTenant, counts: { sale: 50 } })
  await assertTransactionQuota('t1', { client: under }) // resolves

  const over = stubClient({ tenant: baseTenant, counts: { sale: 100 } })
  await assert.rejects(
    () => assertTransactionQuota('t1', { client: over }),
    (err) => err.code === 'TRANSACTION_LIMIT_REACHED' && err.statusCode === 403,
  )
})
