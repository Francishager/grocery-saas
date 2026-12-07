import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe('ALTER TABLE "waiters" ADD COLUMN IF NOT EXISTS "cashAccountId" TEXT');
  await prisma.$executeRawUnsafe('ALTER TABLE "cash_transactions" ADD COLUMN IF NOT EXISTS "waiterId" TEXT');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "waiters_cashaccountid_idx" ON "waiters"("cashAccountId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "cash_transactions_waiterid_idx" ON "cash_transactions"("waiterId")');

  const constraints = [
    ['waiters_cashaccountid_fkey', 'ALTER TABLE "waiters" ADD CONSTRAINT "waiters_cashaccountid_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE'],
    ['cash_transactions_waiterid_fkey', 'ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_waiterid_fkey" FOREIGN KEY ("waiterId") REFERENCES "waiters"("id") ON DELETE SET NULL ON UPDATE CASCADE'],
  ];
  for (const [name, ddl] of constraints) {
    const found = await prisma.$queryRawUnsafe(
      'SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = to_regclass($2) LIMIT 1',
      name,
      name.startsWith('waiters_') ? 'waiters' : 'cash_transactions',
    );
    if (!found.length) await prisma.$executeRawUnsafe(ddl);
  }
  console.log('Waiter collection account schema is ready.');
} catch (error) {
  console.error('Unable to prepare waiter collection account schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
