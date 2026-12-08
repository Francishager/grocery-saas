import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS customers ADD COLUMN IF NOT EXISTS "groupId" TEXT`)
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "customer_groups" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "description" TEXT,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "customer_groups_pkey" PRIMARY KEY ("id")
    )
  `)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "customer_groups_tenantId_name_key" ON "customer_groups"("tenantId", "name")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "customer_groups_tenantId_idx" ON "customer_groups"("tenantId")`)
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "customer_group_prices" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "groupId" TEXT NOT NULL,
      "productId" TEXT NOT NULL,
      "price" DOUBLE PRECISION NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "customer_group_prices_pkey" PRIMARY KEY ("id")
    )
  `)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "customer_group_prices_groupId_productId_key" ON "customer_group_prices"("groupId", "productId")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "customer_group_prices_tenantId_idx" ON "customer_group_prices"("tenantId")`)
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_groupId_fkey') THEN ALTER TABLE "customers" ADD CONSTRAINT "customers_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "customer_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE; END IF; END $$`)
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_groups_tenantId_fkey') THEN ALTER TABLE "customer_groups" ADD CONSTRAINT "customer_groups_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$`)
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_group_prices_tenantId_fkey') THEN ALTER TABLE "customer_group_prices" ADD CONSTRAINT "customer_group_prices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$`)
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_group_prices_groupId_fkey') THEN ALTER TABLE "customer_group_prices" ADD CONSTRAINT "customer_group_prices_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "customer_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$`)
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_group_prices_productId_fkey') THEN ALTER TABLE "customer_group_prices" ADD CONSTRAINT "customer_group_prices_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$`)
  console.log('Customer groups schema is ready.')
} catch (error) {
  console.error('Unable to prepare customer groups schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
