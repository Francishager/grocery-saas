import prisma from '../db.js';

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(2026121101)');
    await tx.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "user_cash_account_assignments" (
        "id" TEXT NOT NULL,
        "tenantId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "cashAccountId" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "user_cash_account_assignments_pkey" PRIMARY KEY ("id")
      )
    `);
    await tx.$executeRawUnsafe(`DO $$ BEGIN
      ALTER TABLE "user_cash_account_assignments" ADD CONSTRAINT "user_cash_account_assignments_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await tx.$executeRawUnsafe(`DO $$ BEGIN
      ALTER TABLE "user_cash_account_assignments" ADD CONSTRAINT "user_cash_account_assignments_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await tx.$executeRawUnsafe(`DO $$ BEGIN
      ALTER TABLE "user_cash_account_assignments" ADD CONSTRAINT "user_cash_account_assignments_cashAccountId_fkey"
      FOREIGN KEY ("cashAccountId") REFERENCES "cash_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await tx.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "user_cash_account_assignments_tenantId_userId_key" ON "user_cash_account_assignments"("tenantId", "userId")');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "user_cash_account_assignments_tenantId_cashAccountId_idx" ON "user_cash_account_assignments"("tenantId", "cashAccountId")');

    await tx.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "products_active_tenant_branch_sku_key" ON "products"("tenantId", "branchId", "sku") WHERE "isActive" = true AND "sku" IS NOT NULL');
    await tx.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "products_active_tenant_branch_barcode_key" ON "products"("tenantId", "branchId", "barcode") WHERE "isActive" = true AND "barcode" IS NOT NULL');
    await tx.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "cash_accounts_active_tenant_name_key" ON "cash_accounts"("tenantId", "name") WHERE "isActive" = true');

    await tx.$executeRawUnsafe('ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_tenantId_branchId_sku_key"');
    await tx.$executeRawUnsafe('ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_tenantId_branchId_barcode_key"');
    await tx.$executeRawUnsafe('DROP INDEX IF EXISTS "products_tenantId_sku_key"');
    await tx.$executeRawUnsafe('DROP INDEX IF EXISTS "products_tenantId_barcode_key"');
    await tx.$executeRawUnsafe('DROP INDEX IF EXISTS "products_tenantId_branchId_sku_key"');
    await tx.$executeRawUnsafe('DROP INDEX IF EXISTS "products_tenantId_branchId_barcode_key"');
    await tx.$executeRawUnsafe('ALTER TABLE "cash_accounts" DROP CONSTRAINT IF EXISTS "cash_accounts_tenantId_name_key"');
    await tx.$executeRawUnsafe('DROP INDEX IF EXISTS "cash_accounts_tenantId_name_key"');
  }, { timeout: 30000 });
  console.log('Tenant-scoped cash assignments and active-only item/account identifiers are ready.');
} catch (error) {
  console.error('Unable to prepare tenant cash-account schema:', error.code || '', error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
