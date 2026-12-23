import prisma from '../db.js';

// Additive and idempotent: NULL means reports keep calendar-day (midnight) boundaries.
try {
  const columns = await prisma.$queryRaw`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'tenants' AND column_name = 'tradingHours'
  `;
  if (columns.length === 0) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
      await tx.$executeRaw`ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "tradingHours" JSONB`;
    }, { timeout: 30000 });
  }
  console.log('Tenant trading hours schema ready.');
} catch (error) {
  console.error('Unable to prepare tenant trading hours schema.', error.code || '');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
