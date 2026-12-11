CREATE TABLE IF NOT EXISTS "user_cash_account_assignments" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "cashAccountId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_cash_account_assignments_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "user_cash_account_assignments"
    ADD CONSTRAINT "user_cash_account_assignments_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "user_cash_account_assignments"
    ADD CONSTRAINT "user_cash_account_assignments_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "user_cash_account_assignments"
    ADD CONSTRAINT "user_cash_account_assignments_cashAccountId_fkey"
    FOREIGN KEY ("cashAccountId") REFERENCES "cash_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "user_cash_account_assignments_tenantId_userId_key"
  ON "user_cash_account_assignments"("tenantId", "userId");
CREATE INDEX IF NOT EXISTS "user_cash_account_assignments_tenantId_cashAccountId_idx"
  ON "user_cash_account_assignments"("tenantId", "cashAccountId");

CREATE UNIQUE INDEX IF NOT EXISTS "products_active_tenant_branch_sku_key"
  ON "products"("tenantId", "branchId", "sku")
  WHERE "isActive" = true AND "sku" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "products_active_tenant_branch_barcode_key"
  ON "products"("tenantId", "branchId", "barcode")
  WHERE "isActive" = true AND "barcode" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "cash_accounts_active_tenant_name_key"
  ON "cash_accounts"("tenantId", "name")
  WHERE "isActive" = true;

ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_tenantId_branchId_sku_key";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_tenantId_branchId_barcode_key";
DROP INDEX IF EXISTS "products_tenantId_sku_key";
DROP INDEX IF EXISTS "products_tenantId_barcode_key";
DROP INDEX IF EXISTS "products_tenantId_branchId_sku_key";
DROP INDEX IF EXISTS "products_tenantId_branchId_barcode_key";
ALTER TABLE "cash_accounts" DROP CONSTRAINT IF EXISTS "cash_accounts_tenantId_name_key";
DROP INDEX IF EXISTS "cash_accounts_tenantId_name_key";
