import { linkedCashAccountId } from '../utils/accountingSync.js'

const money = (value) => Math.round((Number(value) || 0) * 100) / 100

const accountRoles = {
  floatAccountId: 'asset',
  customerFundsAccountId: 'liability',
  commissionIncomeAccountId: 'revenue',
  otherIncomeAccountId: 'revenue',
  expenseAccountId: 'expense',
  openingEquityAccountId: 'equity',
}

const roleLabels = {
  floatAccountId: 'Agent float / cash account',
  customerFundsAccountId: 'Customer funds held account',
  commissionIncomeAccountId: 'Commission income account',
  otherIncomeAccountId: 'Other income account',
  expenseAccountId: 'Operating expense account',
  openingEquityAccountId: 'Opening balance equity account',
}

export async function getFinancialServicesAccountingConfig(client, tenantId) {
  const rows = await client.$queryRaw`SELECT * FROM financial_service_account_configs WHERE "tenantId" = ${tenantId}`
  return rows[0] || null
}

// First-use provisioning: creates dedicated chart accounts and enables
// auto-posting so tenants never have to map accounts manually.
const fsAccountSpecs = [
  ['floatAccountId', 'Agent Float & Mobile Money', 'FS-1100', 'asset', 'current_asset'],
  ['customerFundsAccountId', 'Customer Funds Held (Agent Banking)', 'FS-2100', 'liability', 'current_liability'],
  ['commissionIncomeAccountId', 'Agent Commission Income', 'FS-4200', 'revenue', 'operating_revenue'],
  ['otherIncomeAccountId', 'Agent Other Income', 'FS-4210', 'revenue', 'operating_revenue'],
  ['expenseAccountId', 'Agent Operating Expenses', 'FS-5200', 'expense', 'operating_expense'],
  ['openingEquityAccountId', 'Agent Opening Balance Equity', 'FS-3200', 'equity', 'equity'],
]
const fsMarker = (role) => `JibuSales financial services role: ${role}`

async function ensureFsAccount(client, tenantId, role, name, baseCode, type, subType, allAccounts) {
  const marker = fsMarker(role)
  const existing = allAccounts.find((row) => row.description === marker)
  if (existing) {
    const postable = existing.isActive && existing.type === type && !existing.parentId && !existing._count?.children && String(existing.subType || '').toLowerCase() !== 'category'
    if (!postable) throw Object.assign(new Error(`System account “${existing.name}” for Financial Services is inactive or not postable.`), { statusCode: 409 })
    return existing
  }
  let code = baseCode, suffix = 1
  while (allAccounts.some((row) => row.code === code)) code = `${baseCode}-${suffix++}`
  const account = await client.account.create({
    data: { tenantId, code, name: `${name} (JibuSales)`, type, subType, isActive: true, isSystemManaged: true, description: marker },
    include: { _count: { select: { children: true } } },
  })
  allAccounts.push(account)
  return account
}

export async function ensureFinancialServicesLedgerSetup(client, tenantId, userId) {
  const existing = await getFinancialServicesAccountingConfig(client, tenantId)
  if (existing) {
    if (existing.openingEquityAccountId) return existing
    const accounts = await client.account.findMany({ where: { tenantId }, include: { _count: { select: { children: true } } } })
    const equity = await ensureFsAccount(client, tenantId, 'openingEquityAccountId', 'Agent Opening Balance Equity', 'FS-3200', 'equity', 'equity', accounts)
    await client.$executeRaw`UPDATE financial_service_account_configs SET "openingEquityAccountId" = ${equity.id}, "updatedAt" = ${new Date()} WHERE "tenantId" = ${tenantId}`
    return getFinancialServicesAccountingConfig(client, tenantId)
  }
  const accounts = await client.account.findMany({ where: { tenantId }, include: { _count: { select: { children: true } } } })
  const values = {}
  for (const [field, name, code, type, subType] of fsAccountSpecs) {
    values[field] = (await ensureFsAccount(client, tenantId, field, name, code, type, subType, accounts)).id
  }
  if (new Set(Object.values(values)).size !== fsAccountSpecs.length) {
    throw Object.assign(new Error('Financial Services system accounts must be distinct.'), { statusCode: 409 })
  }
  const now = new Date()
  await client.$executeRaw`INSERT INTO financial_service_account_configs ("tenantId","floatAccountId","customerFundsAccountId","commissionIncomeAccountId","otherIncomeAccountId","expenseAccountId","openingEquityAccountId","isEnabled","configuredBy","configuredAt","updatedBy","updatedAt")
    VALUES (${tenantId},${values.floatAccountId},${values.customerFundsAccountId},${values.commissionIncomeAccountId},${values.otherIncomeAccountId},${values.expenseAccountId},${values.openingEquityAccountId},TRUE,${userId},${now},${userId},${now})
    ON CONFLICT ("tenantId") DO NOTHING`
  return getFinancialServicesAccountingConfig(client, tenantId)
}

export async function saveFinancialServicesAccountingConfig(client, tenantId, userId, values) {
  const config = {
    floatAccountId: values.floatAccountId || null,
    customerFundsAccountId: values.customerFundsAccountId || null,
    commissionIncomeAccountId: values.commissionIncomeAccountId || null,
    otherIncomeAccountId: values.otherIncomeAccountId || null,
    expenseAccountId: values.expenseAccountId || null,
    openingEquityAccountId: values.openingEquityAccountId || null,
    isEnabled: Boolean(values.isEnabled),
  }
  if (config.isEnabled) {
    const missing = Object.keys(accountRoles).filter((key) => !config[key])
    if (missing.length) {
      throw Object.assign(new Error(`Map these accounts before enabling auto-posting: ${missing.map((k) => roleLabels[k]).join(', ')}.`), { statusCode: 400 })
    }
    const ids = Object.values(config).filter((v) => typeof v === 'string')
    const accounts = await client.account.findMany({
      where: { tenantId, id: { in: ids }, isActive: true },
      include: { _count: { select: { children: true } } },
    })
    const byId = new Map(accounts.map((account) => [account.id, account]))
    const errors = []
    for (const [field, expectedType] of Object.entries(accountRoles)) {
      const account = byId.get(config[field])
      if (!account) errors.push(`${roleLabels[field]} is missing, inactive, or belongs to another business`)
      else if (String(account.type).toLowerCase() !== expectedType && !(expectedType === 'expense' && String(account.type).toLowerCase() === 'expenses')) errors.push(`${account.name} must be a ${expectedType} account`)
      else if (Number(account._count?.children || 0) > 0 || String(account.subType || '').toLowerCase() === 'category') errors.push(`${account.name} is a parent account and cannot receive postings`)
      else if (linkedCashAccountId(account)) errors.push(`${account.name} is a transaction account; select a normal chart account`)
    }
    if (new Set(ids).size !== ids.length) errors.push('Each Financial Services account role must use a different account')
    if (errors.length) throw Object.assign(new Error(errors.join('. ')), { statusCode: 400 })
  }
  const now = new Date()
  await client.$executeRaw`INSERT INTO financial_service_account_configs ("tenantId","floatAccountId","customerFundsAccountId","commissionIncomeAccountId","otherIncomeAccountId","expenseAccountId","openingEquityAccountId","isEnabled","configuredBy","configuredAt","updatedBy","updatedAt")
    VALUES (${tenantId},${config.floatAccountId},${config.customerFundsAccountId},${config.commissionIncomeAccountId},${config.otherIncomeAccountId},${config.expenseAccountId},${config.openingEquityAccountId},${config.isEnabled},${userId},${now},${userId},${now})
    ON CONFLICT ("tenantId") DO UPDATE SET "floatAccountId" = EXCLUDED."floatAccountId", "customerFundsAccountId" = EXCLUDED."customerFundsAccountId", "commissionIncomeAccountId" = EXCLUDED."commissionIncomeAccountId", "otherIncomeAccountId" = EXCLUDED."otherIncomeAccountId", "expenseAccountId" = EXCLUDED."expenseAccountId", "openingEquityAccountId" = EXCLUDED."openingEquityAccountId", "isEnabled" = EXCLUDED."isEnabled", "configuredBy" = EXCLUDED."configuredBy", "configuredAt" = EXCLUDED."configuredAt", "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = EXCLUDED."updatedAt"`
  return getFinancialServicesAccountingConfig(client, tenantId)
}

// Agent-banking journal mapping. Amounts are posted in the record's reporting
// currency (reportAmount) so multi-currency agent activity lands in one ledger.
export function financialServiceRecordLines(config, record) {
  const amount = money(record.reportAmount)
  if (!Number.isFinite(amount) || amount <= 0) return null
  // A reversal record mirrors the original journal: same accounts, swapped
  // debit/credit — the ledger sees the exact opposite posting.
  const mirror = (lines) => record.reversalOfId
    ? lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }))
    : lines
  const floatAccount = config.floatAccountId
  const customerFunds = config.customerFundsAccountId
  const line = (accountId, debit, credit, description) => ({ accountId, debit, credit, description })
  switch (record.kind) {
    case 'deposit':
      // Customer cash in -> agent owes e-money/float to the customer
      return mirror([line(floatAccount, amount, 0, 'Agent float received'), line(customerFunds, 0, amount, 'Customer funds held')])
    case 'withdrawal':
    case 'bill_payment':
      // Customer redeems funds / bill paid on their behalf -> float and liability fall
      return mirror([line(customerFunds, amount, 0, 'Customer funds settled'), line(floatAccount, 0, amount, 'Agent float paid out')])
    case 'commission':
      return mirror([line(floatAccount, amount, 0, 'Commission received'), line(config.commissionIncomeAccountId, 0, amount, 'Commission income')])
    case 'income':
      return mirror([line(floatAccount, amount, 0, 'Other income received'), line(config.otherIncomeAccountId, 0, amount, 'Other income')])
    case 'expense':
      return mirror([line(config.expenseAccountId, amount, 0, 'Agent operating expense'), line(floatAccount, 0, amount, 'Float used for expense')])
    case 'transfer':
      // Movement between the agent's own wallets/providers — no P&L or liability
      // impact, so it is intentionally not posted.
      return null
    default:
      return null
  }
}

function normalBalanceDelta(account, debit, credit) {
  const debitNormal = ['asset', 'expense', 'expenses'].includes(String(account.type).toLowerCase())
  return debitNormal ? debit - credit : credit - debit
}

export async function postFinancialServiceJournal(client, {
  tenantId, branchId = null, userId, record, config, date,
}) {
  const lines = financialServiceRecordLines(config, record)
  if (!lines) return { posted: false, notApplicable: true }

  const normalized = lines.map((l) => ({
    accountId: l.accountId,
    debit: money(l.debit),
    credit: money(l.credit),
    description: l.description,
  })).filter((l) => l.debit || l.credit)
  const debitTotal = money(normalized.reduce((sum, l) => sum + l.debit, 0))
  const creditTotal = money(normalized.reduce((sum, l) => sum + l.credit, 0))
  if (!normalized.length || Math.abs(debitTotal - creditTotal) > 0.01) {
    throw Object.assign(new Error('Financial Services journal entry is not balanced.'), { statusCode: 400 })
  }

  const existing = await client.journalEntry.findFirst({ where: { tenantId, sourceType: 'FINANCIAL_SERVICE_RECORD', sourceId: record.id } })
  if (existing) return { posted: false, duplicate: true, entry: existing }

  const accounts = await client.account.findMany({ where: { tenantId, id: { in: normalized.map((l) => l.accountId) }, isActive: true } })
  if (accounts.length !== new Set(normalized.map((l) => l.accountId)).size) {
    throw Object.assign(new Error('A Financial Services journal account is missing, inactive, or belongs to another business.'), { statusCode: 409 })
  }
  const accountById = new Map(accounts.map((account) => [account.id, account]))
  const entry = await client.journalEntry.create({
    data: {
      tenantId, branchId, userId,
      sourceType: 'FINANCIAL_SERVICE_RECORD', sourceId: record.id,
      entryNo: `FS-${record.id}`.slice(0, 64),
      date: date || (record.businessDate instanceof Date ? record.businessDate : new Date(`${String(record.businessDate).slice(0, 10)}T00:00:00.000Z`)),
      currency: record.reportCurrency,
      reference: record.reference,
      description: `Financial Services ${record.kind}: ${record.description || record.reference}`,
      status: 'posted',
      lines: { create: normalized },
    },
  })
  const deltas = new Map()
  for (const line of normalized) {
    const account = accountById.get(line.accountId)
    if (linkedCashAccountId(account)) continue
    deltas.set(account.id, (deltas.get(account.id) || 0) + normalBalanceDelta(account, line.debit, line.credit))
  }
  for (const [accountId, delta] of deltas) {
    await client.account.update({ where: { id: accountId }, data: { balance: { increment: delta } } })
  }
  return { posted: true, entry }
}

// Posts the opening float journal for a registered float account:
// Dr Agent Float / Cr Agent Opening Balance Equity. Idempotent per float account.
export async function postFinancialServiceFloatOpening(client, { tenantId, branchId = null, userId, floatAccount, config, date }) {
  const amount = money(floatAccount.openingBalance)
  if (!Number.isFinite(amount) || amount <= 0) return { posted: false }
  if (!config?.isEnabled || !config.floatAccountId || !config.openingEquityAccountId) return { posted: false, skipped: true }
  const existing = await client.journalEntry.findFirst({ where: { tenantId, sourceType: 'FINANCIAL_SERVICE_FLOAT_OPENING', sourceId: floatAccount.id } })
  if (existing) return { posted: false, duplicate: true, entry: existing }
  const normalized = [
    { accountId: config.floatAccountId, debit: amount, credit: 0, description: `Opening float — ${floatAccount.name}` },
    { accountId: config.openingEquityAccountId, debit: 0, credit: amount, description: 'Opening balance equity' },
  ]
  const accounts = await client.account.findMany({ where: { tenantId, id: { in: [config.floatAccountId, config.openingEquityAccountId] }, isActive: true } })
  if (accounts.length !== 2) throw Object.assign(new Error('Financial Services journal account is missing or inactive.'), { statusCode: 409 })
  const accountById = new Map(accounts.map((account) => [account.id, account]))
  const entry = await client.journalEntry.create({
    data: {
      tenantId, branchId, userId,
      sourceType: 'FINANCIAL_SERVICE_FLOAT_OPENING', sourceId: floatAccount.id,
      entryNo: `FSF-${floatAccount.id}`.slice(0, 64),
      date: date || (floatAccount.openingDate ? new Date(`${String(floatAccount.openingDate).slice(0, 10)}T00:00:00.000Z`) : new Date()),
      currency: floatAccount.currency,
      reference: floatAccount.accountNo || floatAccount.id,
      description: `Opening float registered for ${floatAccount.name}`,
      status: 'posted',
      lines: { create: normalized },
    },
  })
  const deltas = new Map()
  for (const line of normalized) {
    const account = accountById.get(line.accountId)
    if (linkedCashAccountId(account)) continue
    deltas.set(account.id, (deltas.get(account.id) || 0) + normalBalanceDelta(account, line.debit, line.credit))
  }
  for (const [accountId, delta] of deltas) {
    await client.account.update({ where: { id: accountId }, data: { balance: { increment: delta } } })
  }
  return { posted: true, entry }
}

// Attempts to auto-post a freshly created record. Returns the postingStatus to
// store on the record. Config missing/disabled -> 'unposted'; transfer ->
// 'not_applicable'; success -> 'posted' with journalId.
export async function autoPostFinancialServiceRecord(tx, { tenantId, branchId, userId, record }) {
  let config = await getFinancialServicesAccountingConfig(tx, tenantId)
  if (!config) config = await ensureFinancialServicesLedgerSetup(tx, tenantId, userId)
  if (!config?.isEnabled) return { postingStatus: 'unposted', journalId: null }
  const lines = financialServiceRecordLines(config, record)
  if (!lines) return { postingStatus: 'not_applicable', journalId: null }
  const result = await postFinancialServiceJournal(tx, { tenantId, branchId, userId, record, config })
  if (result.posted) return { postingStatus: 'posted', journalId: result.entry.id }
  return { postingStatus: 'unposted', journalId: null }
}
