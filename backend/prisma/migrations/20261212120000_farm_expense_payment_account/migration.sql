-- AlterTable
ALTER TABLE "farm_expenses" ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT;
ALTER TABLE "farm_expenses" ADD COLUMN IF NOT EXISTS "cashAccountId" TEXT;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "farm_expenses"
    ADD CONSTRAINT "farm_expenses_cashAccountId_fkey"
    FOREIGN KEY ("cashAccountId") REFERENCES "cash_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
