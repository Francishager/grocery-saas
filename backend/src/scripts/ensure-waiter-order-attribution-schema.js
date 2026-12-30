import prisma from '../db.js';

try {
  const table = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'restaurant_orders'
    ) AS exists
  `);
  const orderUserColumn = table[0]?.exists ? await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'restaurant_orders' AND column_name = 'userId'
    ) AS exists
  `) : [];
  if (orderUserColumn[0]?.exists) {
    await prisma.$executeRawUnsafe('ALTER TABLE "restaurant_orders" ALTER COLUMN "userId" DROP NOT NULL');
  }
  const waiterTable = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'waiters'
    ) AS exists
  `);
  const waiterCodeColumn = waiterTable[0]?.exists ? await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'waiters' AND column_name = 'code'
    ) AS exists
  `) : [];
  if (waiterCodeColumn[0]?.exists) {
    await prisma.$executeRawUnsafe(`
      UPDATE "waiters"
      SET "code" = 'WS-' || upper(substr(md5(random()::text || id), 1, 7))
      WHERE "code" IS NULL OR btrim("code") = ''
    `);
  }
  const salesTable = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'sales'
    ) AS exists
  `);
  if (salesTable[0]?.exists) {
    await prisma.$executeRawUnsafe('ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "collectedById" TEXT');
    await prisma.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE lower(conname) = lower('sales_collectedById_fkey')
          AND conrelid = 'sales'::regclass
      ) THEN
        ALTER TABLE "sales" ADD CONSTRAINT "sales_collectedById_fkey"
          FOREIGN KEY ("collectedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
      END IF;
    END $$`);
    // Backfill: the staff member who recorded the collection payment is the
    // cashier who should see the receipt in their own sales lists.
    await prisma.$executeRawUnsafe(`
      UPDATE "sales" AS sale
      SET "collectedById" = txn."userId"
      FROM (
        SELECT DISTINCT ON ("tenantId", reference) "tenantId", reference, "userId"
        FROM "cash_transactions"
        WHERE type = 'sale' AND reference IS NOT NULL
        ORDER BY "tenantId", reference, "createdAt" DESC
      ) AS txn
      WHERE sale."tenantId" = txn."tenantId"
        AND sale."receiptNo" = txn.reference
        AND sale."collectedById" IS NULL
    `);
    // Branchless served-order sales are invisible to branch-restricted staff.
    // Attribute them to the branch of the account the collection landed in.
    const cashTable = await prisma.$queryRawUnsafe(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'cash_accounts'
      ) AS exists
    `);
    if (cashTable[0]?.exists) {
      await prisma.$executeRawUnsafe(`
        UPDATE "sales" AS sale
        SET "branchId" = acct."branchId"
        FROM (
          SELECT DISTINCT ON (ct."tenantId", ct.reference) ct."tenantId", ct.reference, ca."branchId"
          FROM "cash_transactions" AS ct
          JOIN "cash_accounts" AS ca ON ca.id = ct."accountId"
          WHERE ct.type = 'sale' AND ct.reference IS NOT NULL AND ca."branchId" IS NOT NULL
          ORDER BY ct."tenantId", ct.reference, ct."createdAt" DESC
        ) AS acct
        WHERE sale."tenantId" = acct."tenantId"
          AND sale."receiptNo" = acct.reference
          AND sale."branchId" IS NULL
      `);
    }
  }
  console.log('Waiter-only order attribution schema is ready.');
} catch (error) {
  console.error('Unable to prepare waiter-only order attribution schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
