import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`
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
    )
  `)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "tenant_tax_components_tenantId_idx" ON "tenant_tax_components"("tenantId")`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "taxBreakdown" JSONB`)
  console.log('Tenant tax components schema is ready.')
} catch (error) {
  console.error('Unable to prepare tenant tax components schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
