CREATE TABLE IF NOT EXISTS "tenant_tax_components" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tenant_tax_components_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tenant_tax_components_tenantId_idx" ON "tenant_tax_components"("tenantId");
ALTER TABLE "tenant_tax_components" ADD CONSTRAINT "tenant_tax_components_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "taxBreakdown" JSONB;
