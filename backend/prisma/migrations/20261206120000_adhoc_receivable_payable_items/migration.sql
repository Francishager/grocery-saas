ALTER TABLE "sale_record_items" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "sale_record_items" ADD COLUMN IF NOT EXISTS "customName" TEXT;
ALTER TABLE "supplier_purchase_items" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "supplier_purchase_items" ADD COLUMN IF NOT EXISTS "customName" TEXT;
ALTER TABLE "sale_items" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "customName" TEXT;
