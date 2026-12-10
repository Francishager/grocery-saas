import test from 'node:test'
import assert from 'node:assert/strict'
import { countAccountingHistory, ensureTenantAccountingSetup, setupTenantAccountingSystem } from '../src/services/tenantAccountingSetupService.js'

function createDatabase({ history = 0, activeHistoryModels = null } = {}) {
  const accounts = []
  const configs = { receivables: null, payables: null }
  const db = {
    account: {
      findMany: async ({ where = {} } = {}) => {
        let rows = accounts.filter((account) => account.tenantId === where.tenantId)
        if (where.id?.in) rows = rows.filter((account) => where.id.in.includes(account.id))
        return rows.map((account) => ({ ...account, _count: { children: 0 } }))
      },
      findFirst: async ({ where }) => accounts.find((account) => account.id === where.id && account.tenantId === where.tenantId) || null,
      create: async ({ data }) => {
        const account = { id: `account-${accounts.length + 1}`, ...data, _count: { children: 0 } }
        accounts.push(account)
        return account
      },
      count: async () => activeHistoryModels ? 0 : history,
    },
    receivablesAccountingConfig: {
      findUnique: async () => configs.receivables,
      upsert: async ({ create, update }) => {
        configs.receivables = configs.receivables ? { ...configs.receivables, ...update } : { id: 'ar-config', ...create }
        return configs.receivables
      },
    },
    payablesAccountingConfig: {
      findUnique: async () => configs.payables,
      upsert: async ({ create, update }) => {
        configs.payables = configs.payables ? { ...configs.payables, ...update } : { id: 'ap-config', ...create }
        return configs.payables
      },
    },
    _accounts: accounts,
    _configs: configs,
  }
  const historyModels = ['sale', 'saleRecord', 'purchase', 'supplierPurchase', 'customerPayment', 'customerPaymentAllocation', 'customerCreditApplication', 'customerWithdrawal', 'customerWallet', 'customerWalletTransaction', 'supplierPayment', 'expense', 'journalEntry', 'creditNote', 'debitNote', 'saleReturn', 'cashTransaction', 'procurementInvoice', 'procurementPaymentApproval', 'procurementPurchaseOrder', 'procurementGoodsReceipt', 'rental', 'rentalPayment', 'rentalCreditNote', 'managedProperty', 'propertyTenancy', 'rentCharge', 'propertyRentPayment', 'propertyRentPaymentPlan', 'propertyRentPromise', 'propertyOwnerPayout', 'propertySale', 'propertySaleInstallment', 'propertySalePayment', 'propertyLandPurchase', 'propertyLandPurchasePayment', 'fuelCard', 'fuelCardTransaction', 'fuelTank', 'fuelStockMovement', 'fuelStockAdjustment', 'fuelDelivery', 'fuelMeterReading', 'fuelShiftReport', 'fuelSale', 'fuelVehicle', 'fuelMaintenanceRecord', 'fuelDipstickReading', 'fuelCompliance', 'restaurantOrder', 'reservation', 'delivery', 'appointment', 'workOrder', 'serviceContract', 'carWashRecord', 'garageService', 'salonCommission', 'serviceJobCard', 'tip']
  for (const model of [...historyModels, 'customer', 'supplier', 'product', 'cashAccount', 'auditLog', 'payroll', 'salaryAdvance']) {
    db[model] = { count: async () => activeHistoryModels ? (activeHistoryModels.includes(model) ? history : 0) : history }
  }
  return db
}

test('new tenant setup provisions valid account mappings and is idempotent', async () => {
  const db = createDatabase()
  const first = await ensureTenantAccountingSetup(db, { tenantId: 'new-tenant', userId: 'owner', enableNewSetups: true })
  assert.equal(first.receivables.isEnabled, true)
  assert.equal(first.payables.isEnabled, true)
  assert.equal(db._accounts.length, 15)
  assert.ok(first.payables.inputTaxAccountId)
  assert.ok(first.payables.freightInventoryAccountId)
  assert.ok(first.payables.freightExpenseAccountId)
  assert.ok(first.receivables.marketplaceSettlementAccountId)
  const second = await ensureTenantAccountingSetup(db, { tenantId: 'new-tenant', userId: 'owner', enableNewSetups: true })
  assert.equal(second.receivables.isEnabled, true)
  assert.equal(second.payables.isEnabled, true)
  assert.equal(db._accounts.length, 15)
})

test('concurrent setup work is serialized by the active tenant identity', async () => {
  const base = createDatabase()
  const lockKeys = []
  const db = {
    ...base,
    $transaction: async (work) => work({
      ...base,
      $queryRaw: async (strings, key) => {
        assert.match(strings.join('?'), /WITH lock AS MATERIALIZED \(SELECT pg_advisory_xact_lock\(hashtextextended\(\?, 0\)\)\) SELECT true AS locked FROM lock/)
        lockKeys.push(key)
        return [{ locked: true }]
      },
    }),
  }

  await Promise.all([
    ensureTenantAccountingSetup(db, { tenantId: 'business-a', userId: 'owner-a', enableNewSetups: true }),
    ensureTenantAccountingSetup(db, { tenantId: 'business-b', userId: 'owner-b', enableNewSetups: true }),
  ])

  assert.deepEqual(lockKeys.sort(), ['tenant-accounting-setup:business-a', 'tenant-accounting-setup:business-b'])
  assert.equal(base._accounts.filter((account) => account.tenantId === 'business-a').length, 15)
  assert.equal(base._accounts.filter((account) => account.tenantId === 'business-b').length, 15)
})

test('history detection scopes procurement records by buyer or seller business', async () => {
  const db = createDatabase()
  const seen = {}
  for (const model of ['procurementInvoice', 'procurementPaymentApproval', 'procurementPurchaseOrder']) {
    db[model].count = async ({ where }) => { seen[model] = where; return 0 }
  }

  await countAccountingHistory(db, 'business-a')

  for (const model of ['procurementInvoice', 'procurementPaymentApproval', 'procurementPurchaseOrder']) {
    assert.deepEqual(seen[model], { OR: [{ buyerTenantId: 'business-a' }, { sellerTenantId: 'business-a' }] })
  }
})

test('existing tenant with transaction history gets mappings but stays disabled for signed-off migration', async () => {
  const db = createDatabase({ history: 1 })
  const setup = await setupTenantAccountingSystem(db, { tenantId: 'legacy-tenant', userId: 'owner' })
  assert.equal(setup.historicalReviewRequired, true)
  assert.ok(setup.historicalActivityCount > 21)
  assert.equal(setup.receivables.isEnabled, false)
  assert.equal(setup.payables.isEnabled, false)
  assert.equal(db._accounts.length, 15)
})

test('existing incomplete configuration gets only missing mappings and stays disabled', async () => {
  const db = createDatabase({ history: 1 })
  const initial = await ensureTenantAccountingSetup(db, { tenantId: 'legacy-tenant', userId: 'owner', enableNewSetups: false })
  db._configs.receivables.openingBalanceEquityAccountId = null
  const accountCount = db._accounts.length
  const repaired = await ensureTenantAccountingSetup(db, { tenantId: 'legacy-tenant', userId: 'owner', enableNewSetups: false })
  assert.equal(repaired.receivables.isEnabled, false)
  assert.equal(repaired.receivables.openingBalanceEquityAccountId, initial.payables.openingBalanceEquityAccountId)
  assert.equal(db._accounts.length, accountCount)
})

test('repairs accounting mappings that point to an account no longer in the tenant chart', async () => {
  const db = createDatabase({ history: 1 })
  const initial = await ensureTenantAccountingSetup(db, { tenantId: 'legacy-tenant', userId: 'owner', enableNewSetups: false })
  db._configs.receivables.receivableAccountId = 'deleted-account'

  const repaired = await ensureTenantAccountingSetup(db, { tenantId: 'legacy-tenant', userId: 'owner', enableNewSetups: false })

  assert.notEqual(repaired.receivables.receivableAccountId, 'deleted-account')
  assert.equal(repaired.receivables.isEnabled, false)
})

test('validated mappings auto-enable posting when no accounting history exists', async () => {
  const db = createDatabase()
  await ensureTenantAccountingSetup(db, { tenantId: 'empty-tenant', userId: 'owner', enableNewSetups: false })
  assert.equal(db._configs.receivables.isEnabled, false)
  const setup = await setupTenantAccountingSystem(db, { tenantId: 'empty-tenant', userId: 'owner' })
  assert.equal(setup.historicalActivityCount, 0)
  assert.equal(setup.receivables.isEnabled, true)
  assert.equal(setup.payables.isEnabled, true)
})

test('module-only rental history prevents accounting from being auto-enabled as a new business', async () => {
  const db = createDatabase({ history: 1, activeHistoryModels: ['rentalPayment'] })
  const setup = await setupTenantAccountingSystem(db, { tenantId: 'rental-tenant', userId: 'owner' })
  assert.equal(setup.historicalActivityCount, 1)
  assert.equal(setup.historicalReviewRequired, true)
  assert.equal(setup.receivables.isEnabled, false)
  assert.equal(setup.payables.isEnabled, false)
})
