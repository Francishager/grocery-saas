import prisma from '../db.js';

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "storehouses" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "address" TEXT,
      "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
      "createdBy" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "storehouses_pkey" PRIMARY KEY ("id")
    )`);
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "storehouse_stocks" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT NOT NULL,
      "storehouseId" TEXT NOT NULL,
      "productId" TEXT NOT NULL,
      "quantity" DECIMAL(18,6) NOT NULL DEFAULT 0,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "storehouse_stocks_pkey" PRIMARY KEY ("id")
    )`);
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "storehouse_movements" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT NOT NULL,
      "storehouseId" TEXT NOT NULL,
      "productId" TEXT NOT NULL,
      "direction" TEXT NOT NULL,
      "quantity" DECIMAL(18,6) NOT NULL,
      "reference" TEXT,
      "notes" TEXT,
      "actorId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "storehouse_movements_pkey" PRIMARY KEY ("id")
    )`);
    await tx.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "storehouse_stocks_storehouseId_productId_key" ON "storehouse_stocks"("storehouseId", "productId")');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "storehouses_tenantId_branchId_isActive_idx" ON "storehouses"("tenantId", "branchId", "isActive")');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "storehouse_stocks_tenantId_branchId_productId_idx" ON "storehouse_stocks"("tenantId", "branchId", "productId")');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "storehouse_movements_tenantId_branchId_createdAt_idx" ON "storehouse_movements"("tenantId", "branchId", "createdAt")');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "storehouse_movements_storehouseId_productId_createdAt_idx" ON "storehouse_movements"("storehouseId", "productId", "createdAt")');
    await tx.$executeRawUnsafe(`DO $storehouse_constraints$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storehouses_branchId_fkey') THEN
          ALTER TABLE "storehouses" ADD CONSTRAINT "storehouses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storehouse_stocks_storehouseId_fkey') THEN
          ALTER TABLE "storehouse_stocks" ADD CONSTRAINT "storehouse_stocks_storehouseId_fkey" FOREIGN KEY ("storehouseId") REFERENCES "storehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storehouse_stocks_productId_fkey') THEN
          ALTER TABLE "storehouse_stocks" ADD CONSTRAINT "storehouse_stocks_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storehouse_movements_storehouseId_fkey') THEN
          ALTER TABLE "storehouse_movements" ADD CONSTRAINT "storehouse_movements_storehouseId_fkey" FOREIGN KEY ("storehouseId") REFERENCES "storehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storehouse_movements_productId_fkey') THEN
          ALTER TABLE "storehouse_movements" ADD CONSTRAINT "storehouse_movements_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
        END IF;
      END
      $storehouse_constraints$`);
  }, { timeout: 30000 });

  await prisma.feature.upsert({
    where: { name: 'inventory.storehouse' },
    create: { name: 'inventory.storehouse', displayName: 'Storehouse & Internal Stock Transfers', description: 'Track stock in internal storehouses and transfer stock to or from selling inventory within the same branch.', module: 'inventory', category: 'module', isActive: true },
    update: { displayName: 'Storehouse & Internal Stock Transfers', description: 'Track stock in internal storehouses and transfer stock to or from selling inventory within the same branch.', module: 'inventory', category: 'module', isActive: true },
  });
  console.log('Storehouse tables and feature definition are ready.');
} catch (error) {
  console.error('Unable to prepare storehouse schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
