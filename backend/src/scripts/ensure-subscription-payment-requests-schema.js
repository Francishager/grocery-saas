import prisma from '../db.js';

const PAYMENT_REQUESTS_TABLE = 'subscription_payment_requests';
const INSTALLMENT_OPTIONS_COLUMN = 'installmentOptions';

async function columnExists(table, column) {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT FROM information_schema.columns
      WHERE table_schema = 'public'
      AND table_name = $1
      AND column_name = $2
    ) AS exists;
  `, table, column);
  return Boolean(rows[0]?.exists);
}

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
  if (await columnExists('plans', INSTALLMENT_OPTIONS_COLUMN)) {
    console.log('Plan installment options column already exists.');
  } else {
    await prisma.$executeRawUnsafe(`ALTER TABLE "plans" ADD COLUMN "${INSTALLMENT_OPTIONS_COLUMN}" JSONB`);
    console.log('Plan installment options column ready.');
  }

  if (await tableExists(PAYMENT_REQUESTS_TABLE)) {
    console.log('Subscription payment requests schema already exists.');
  } else {
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
      await tx.$executeRawUnsafe(`
        CREATE TABLE "${PAYMENT_REQUESTS_TABLE}" (
          "id" TEXT NOT NULL,
          "tenantId" TEXT NOT NULL,
          "amount" DECIMAL(18,2) NOT NULL,
          "currency" TEXT NOT NULL,
          "description" TEXT,
          "status" TEXT NOT NULL DEFAULT 'pending',
          "paymentId" TEXT,
          "requestedById" TEXT,
          "requestedByEmail" TEXT,
          "paidAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL,

          CONSTRAINT "subscription_payment_requests_pkey" PRIMARY KEY ("id")
        )
      `);
      await tx.$executeRawUnsafe(`
        CREATE INDEX "subscription_payment_requests_tenantId_status_idx"
        ON "${PAYMENT_REQUESTS_TABLE}"("tenantId", "status")
      `);
      await tx.$executeRawUnsafe(`
        ALTER TABLE "${PAYMENT_REQUESTS_TABLE}"
        ADD CONSTRAINT "subscription_payment_requests_tenantId_fkey"
        FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE
      `);
    }, { timeout: 30000 });
    console.log('Subscription payment requests schema ready.');
  }
} catch (error) {
  console.error('Unable to prepare subscription payment requests schema.', error.code || '');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
