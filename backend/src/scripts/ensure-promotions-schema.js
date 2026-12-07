import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "promotions" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "productId" TEXT,
      "promoType" TEXT NOT NULL,
      "discountPercent" DOUBLE PRECISION,
      "promoPrice" DOUBLE PRECISION,
      "bundleSize" INTEGER,
      "bundlePrice" DOUBLE PRECISION,
      "minQuantity" INTEGER NOT NULL DEFAULT 1,
      "startTime" TEXT,
      "endTime" TEXT,
      "daysOfWeek" TEXT,
      "startDate" TIMESTAMP(3),
      "endDate" TIMESTAMP(3),
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
    )
  `)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "promotions_tenantId_idx" ON "promotions"("tenantId")`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "promoUnit" TEXT`)
  console.log('Promotions schema is ready.')
} catch (error) {
  console.error('Unable to prepare promotions schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
