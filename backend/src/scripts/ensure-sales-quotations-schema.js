import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "sales_quotations" (
      "id" TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT,
      "quoteNumber" TEXT NOT NULL,
      "customerId" TEXT,
      "customerName" TEXT NOT NULL,
      "customerEmail" TEXT,
      "customerPhone" TEXT,
      "issueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "validUntil" TIMESTAMP(3),
      "status" TEXT NOT NULL DEFAULT 'draft',
      "useBusinessBranding" BOOLEAN NOT NULL DEFAULT TRUE,
      "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "tax" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "discount" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "total" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "items" JSONB NOT NULL DEFAULT '[]'::jsonb,
      "notes" TEXT,
      "convertedSaleId" TEXT,
      "createdById" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe(`ALTER TABLE "sales_quotations" ADD COLUMN IF NOT EXISTS "useBusinessBranding" BOOLEAN NOT NULL DEFAULT TRUE`);
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "sales_quotations_tenant_quote_number_key" ON "sales_quotations" ("tenantId", "quoteNumber")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "sales_quotations_tenant_branch_status_idx" ON "sales_quotations" ("tenantId", "branchId", "status")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "sales_quotations_tenant_customer_idx" ON "sales_quotations" ("tenantId", "customerId")`);
  console.log('Sales quotation schema is ready.');
} catch (error) {
  console.error('Unable to prepare sales quotation schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
