import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_providers (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL, name TEXT NOT NULL, category TEXT NOT NULL,
    country TEXT NOT NULL, reference TEXT, notes TEXT, active BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_provider_scope_idx ON financial_service_providers ("tenantId", "branchId")`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_records (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "providerId" TEXT REFERENCES financial_service_providers(id) ON DELETE RESTRICT,
    "userId" TEXT NOT NULL REFERENCES users(id), reference TEXT NOT NULL, kind TEXT NOT NULL,
    "businessDate" DATE NOT NULL, currency TEXT NOT NULL, amount NUMERIC(24,6) NOT NULL,
    "reportCurrency" TEXT NOT NULL, "exchangeRate" NUMERIC(24,10) NOT NULL,
    "rateDate" DATE NOT NULL, "reportAmount" NUMERIC(24,6) NOT NULL,
    description TEXT, "sourceReference" TEXT, "counterpartyRef" TEXT, "journalId" TEXT REFERENCES journal_entries(id),
    "postingStatus" TEXT NOT NULL DEFAULT 'unposted', "postedAt" TIMESTAMP(3), "postedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE ("tenantId", reference))`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_record_scope_idx ON financial_service_records ("tenantId", "branchId", "businessDate")`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "postingStatus" TEXT NOT NULL DEFAULT 'unposted'`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "postedAt" TIMESTAMP(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "postedBy" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "commissionType" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "commissionValue" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "chargeType" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "chargeValue" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "network" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "customerId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "customerName" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "commissionAmount" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "chargeAmount" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "walletBalanceAfter" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "counterpartyRef" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "floatAccountId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "executionMode" TEXT NOT NULL DEFAULT 'manual'`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "paymentId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "executionStatus" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "executedAt" TIMESTAMP(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMP(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "reversedBy" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "reversalOfId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "reversalReason" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "commissionSettledAt" TIMESTAMP(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "commissionSettledBy" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_providers ADD COLUMN IF NOT EXISTS "dailyLimit" NUMERIC(24,6)`);
  // Tiered capture: 'single' = one recorded transaction, 'summary' = end-of-day
  // aggregate (transactionCount transactions totalling reportAmount),
  // 'adjustment' = day-close variance posted against the counted balance.
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "entryMode" TEXT NOT NULL DEFAULT 'single'`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "transactionCount" INTEGER`);
  // Links an automatically booked provider-commission row to its parent transaction.
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "commissionOfId" TEXT`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_record_commission_of_idx ON financial_service_records ("tenantId", "commissionOfId")`);
  // One summary per float+kind+day so busy agents can't double-count a batch.
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS financial_service_records_summary_uniq ON financial_service_records ("tenantId", "floatAccountId", kind, "businessDate") WHERE "entryMode" = 'summary'`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_day_closes (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "businessDate" DATE NOT NULL, status TEXT NOT NULL DEFAULT 'closed',
    counts JSONB, expected JSONB, variances JSONB,
    notes TEXT, "createdBy" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_day_close_scope_idx ON financial_service_day_closes ("tenantId", "branchId", "businessDate")`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_float_accounts (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "providerId" TEXT REFERENCES financial_service_providers(id) ON DELETE SET NULL,
    name TEXT NOT NULL, network TEXT NOT NULL, "accountNo" TEXT, currency TEXT NOT NULL,
    "merchantAccountId" TEXT, "openingBalance" NUMERIC(24,6) NOT NULL DEFAULT 0,
    "openingDate" DATE, notes TEXT, active BOOLEAN NOT NULL DEFAULT TRUE,
    "createdBy" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_float_scope_idx ON financial_service_float_accounts ("tenantId", "branchId")`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_float_accounts ADD COLUMN IF NOT EXISTS "dailyLimit" NUMERIC(24,6)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_reconciliations (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "providerId" TEXT NOT NULL REFERENCES financial_service_providers(id) ON DELETE CASCADE,
    "periodStart" DATE NOT NULL, "periodEnd" DATE NOT NULL,
    "registerTotal" NUMERIC(24,6) NOT NULL, "statementTotal" NUMERIC(24,6) NOT NULL,
    "difference" NUMERIC(24,6) NOT NULL, status TEXT NOT NULL,
    notes TEXT, "createdBy" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_reconciliation_scope_idx ON financial_service_reconciliations ("tenantId", "providerId", "periodStart")`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS financial_service_account_configs (
    "tenantId" TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    "floatAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "customerFundsAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "commissionIncomeAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "otherIncomeAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "expenseAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "openingEquityAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
    "configuredBy" TEXT, "configuredAt" TIMESTAMP(3), "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_account_configs ADD COLUMN IF NOT EXISTS "openingEquityAccountId" TEXT REFERENCES accounts(id) ON DELETE SET NULL`);
  for (const [name, displayName] of [
    ['financial_services', 'Financial Services'],
    ['financial_services.providers', 'Provider Directory'],
    ['financial_services.commissions', 'Commission Register'],
    ['financial_services.transactions', 'Customer Transaction Register'],
    ['financial_services.customers', 'Customer Wallets'],
    ['financial_services.reconciliation', 'Provider Reconciliation'],
    ['financial_services.reports', 'Financial Services Reports'],
    ['financial_services.live', 'Live Provider Execution'],
    ['financial_services.float_accounts', 'Float Accounts'],
    ['financial_services.reversals', 'Transaction Reversal'],
    ['financial_services.limits', 'Transaction & Float Limits'],
    ['financial_services.day_close', 'End-of-Day Closing'],
    ['financial_services.statements', 'Float Statements'],
    ['financial_services.settlements', 'Commission Settlement'],
    ['financial_services.notifications', 'Agent Notifications'],
  ]) {
    await prisma.feature.upsert({ where: { name }, create: { name, displayName, category: 'module', module: 'financial_services', isActive: true }, update: { displayName, isActive: true } });
  }
  console.log('Financial Services additive schema and feature catalog ready.');
} catch (error) {
  console.error('Financial Services schema preparation failed:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
