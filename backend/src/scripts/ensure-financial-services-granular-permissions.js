import prisma from '../db.js';

// Backfills the granular Financial Services permissions from the legacy
// combined grants so existing staff keep the access they already had.
// Idempotent — only ever turns flags on.
const grants = [
  // View grants ← legacy canViewFinancialServices
  ['canViewFinancialServiceRecords', ['canViewFinancialServices']],
  ['canViewFinancialServiceProviders', ['canViewFinancialServices']],
  ['canViewFinancialServiceCustomers', ['canViewFinancialServices']],
  ['canViewFinancialServiceFloatAccounts', ['canViewFinancialServices']],
  ['canViewFinancialServiceReports', ['canViewFinancialServices']],
  ['canViewFinancialServicesAccounts', ['canViewFinancialServices', 'canEditFinancialServicesAccounts']],
  // Per-kind record creates ← legacy canCreateFinancialServiceRecord
  ['canCreateFinancialServiceDeposit', ['canCreateFinancialServiceRecord']],
  ['canCreateFinancialServiceWithdrawal', ['canCreateFinancialServiceRecord']],
  ['canCreateFinancialServiceTransfer', ['canCreateFinancialServiceRecord']],
  ['canCreateFinancialServiceBillPayment', ['canCreateFinancialServiceRecord']],
  ['canCreateFinancialServiceCommission', ['canCreateFinancialServiceRecord']],
  ['canCreateFinancialServiceIncome', ['canCreateFinancialServiceRecord']],
  // Reversal ← record edit / accounts management
  ['canReverseFinancialServiceRecord', ['canEditFinancialServiceRecord', 'canEditFinancialServicesAccounts']],
  // Posting, day-close and commission settlement ← accounts management
  ['canPostFinancialServiceRecords', ['canEditFinancialServicesAccounts']],
  ['canCloseFinancialServiceDay', ['canEditFinancialServicesAccounts']],
  ['canSettleFinancialServiceCommissions', ['canEditFinancialServicesAccounts']],
];

try {
  const columns = await prisma.$queryRawUnsafe(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'user_permissions'`
  );
  const present = new Set(columns.map((row) => row.column_name));

  for (const [target, sources] of grants) {
    if (!present.has(target)) continue;
    const usable = sources.filter((source) => present.has(source));
    if (!usable.length) continue;
    const condition = usable.map((source) => `"${source}" = TRUE`).join(' OR ');
    await prisma.$executeRawUnsafe(
      `UPDATE "user_permissions" SET "${target}" = TRUE WHERE "${target}" = FALSE AND (${condition})`
    );
  }
  console.log('Financial Services granular permission grants synced from legacy permissions.');
} catch (error) {
  console.error('Failed to sync Financial Services permission grants:', error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
