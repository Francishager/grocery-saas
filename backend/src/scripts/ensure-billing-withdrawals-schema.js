import prisma from '../db.js';

const WITHDRAWALS_TABLE = 'billing_withdrawals';

async function tableExists(table) {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT FROM information_schema.tables
      WHERE table_schema = 'public'
      AND table_name = $1
    ) AS exists;
  `, table);
  return Boolean(rows[0]?.exists);
}

try {
  if (await tableExists(WITHDRAWALS_TABLE)) {
    console.log('Billing withdrawals schema already exists.');
  } else {
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
      await tx.$executeRawUnsafe(`
        CREATE TABLE "${WITHDRAWALS_TABLE}" (
          "id" TEXT NOT NULL,
          "amount" DECIMAL(18,2) NOT NULL,
          "currency" TEXT NOT NULL DEFAULT 'UGX',
          "msisdn" TEXT NOT NULL,
          "networkProvider" TEXT,
          "reference" TEXT NOT NULL,
          "internalReference" TEXT,
          "status" TEXT NOT NULL DEFAULT 'pending',
          "failureReason" TEXT,
          "notes" TEXT,
          "requestedById" TEXT,
          "requestedByEmail" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL,
          "completedAt" TIMESTAMP(3),

          CONSTRAINT "billing_withdrawals_pkey" PRIMARY KEY ("id")
        )
      `);
      await tx.$executeRawUnsafe(`CREATE UNIQUE INDEX "billing_withdrawals_reference_key" ON "${WITHDRAWALS_TABLE}"("reference")`);
      await tx.$executeRawUnsafe(`CREATE INDEX "billing_withdrawals_status_createdAt_idx" ON "${WITHDRAWALS_TABLE}"("status", "createdAt")`);
    });
    console.log('Billing withdrawals schema ready.');
  }
  await prisma.$executeRawUnsafe(`ALTER TABLE "${WITHDRAWALS_TABLE}" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT`);
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "billing_withdrawals_idempotencyKey_key" ON "${WITHDRAWALS_TABLE}"("idempotencyKey")`);
} catch (error) {
  console.error('Billing withdrawals schema ensure failed:', error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
