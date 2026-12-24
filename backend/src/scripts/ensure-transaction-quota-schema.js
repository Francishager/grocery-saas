import prisma from '../db.js';

// Additive and idempotent: -1 transaction limit means unlimited (no behavior change).
try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
    await tx.$executeRawUnsafe('ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "maxTransactionsPerMonth" INTEGER NOT NULL DEFAULT -1');
    await tx.$executeRawUnsafe('ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "transactionTopUpUnitSize" INTEGER NOT NULL DEFAULT 100');
    await tx.$executeRawUnsafe('ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "transactionTopUpUnitPrice" DOUBLE PRECISION NOT NULL DEFAULT 0');
    await tx.$executeRawUnsafe('ALTER TABLE "usage_limits" ADD COLUMN IF NOT EXISTS "maxTransactionsPerMonth" INTEGER');
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "usage_top_ups" (
      "id" TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
      "units" INTEGER NOT NULL,
      "amount" DOUBLE PRECISION NOT NULL,
      "currency" TEXT NOT NULL DEFAULT 'UGX',
      "status" TEXT NOT NULL DEFAULT 'pending',
      "note" TEXT,
      "purchasedById" TEXT,
      "activatedByEmail" TEXT,
      "activatedAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "usage_top_ups_tenantId_status_idx" ON "usage_top_ups"("tenantId", "status")');
  }, { timeout: 30000 });
  console.log('Transaction quota schema ready.');
} catch (error) {
  console.error('Unable to prepare transaction quota schema.', error.code || '');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
