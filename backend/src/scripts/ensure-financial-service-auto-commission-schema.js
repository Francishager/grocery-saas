import prisma from '../db.js';

// Adds "commissionOfId" to financial_service_records so provider commissions
// auto-booked from percent/fixed provider settings link back to the parent
// transaction. Idempotent — safe to run on every boot.
try {
  await prisma.$executeRawUnsafe(`ALTER TABLE financial_service_records ADD COLUMN IF NOT EXISTS "commissionOfId" TEXT`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS financial_service_record_commission_of_idx ON financial_service_records ("tenantId", "commissionOfId")`);
  console.log('Financial Services auto-commission schema ready.');
} catch (error) {
  console.error('Financial Services auto-commission schema failed:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
