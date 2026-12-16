import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS farm_fields (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    "areaSize" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "areaUnit" TEXT NOT NULL DEFAULT 'acre',
    "cropType" TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS livestock (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    breed TEXT,
    count INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS harvests (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "fieldId" TEXT REFERENCES farm_fields(id) ON DELETE SET NULL,
    "livestockId" TEXT REFERENCES livestock(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    "productName" TEXT,
    "productId" TEXT REFERENCES products(id) ON DELETE SET NULL,
    quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'kg',
    quality TEXT,
    "harvestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS farm_expenses (
    id TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    "fieldId" TEXT REFERENCES farm_fields(id) ON DELETE SET NULL,
    "livestockId" TEXT REFERENCES livestock(id) ON DELETE SET NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    "paymentMethod" TEXT,
    "cashAccountId" TEXT REFERENCES cash_accounts(id) ON DELETE SET NULL,
    date TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // Backfill columns for databases where the tables already existed.
  await prisma.$executeRawUnsafe(`ALTER TABLE farm_expenses ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE farm_expenses ADD COLUMN IF NOT EXISTS "cashAccountId" TEXT`);
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    ALTER TABLE farm_expenses
      ADD CONSTRAINT "farm_expenses_cashAccountId_fkey"
      FOREIGN KEY ("cashAccountId") REFERENCES cash_accounts(id) ON DELETE SET NULL ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`);

  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS farm_fields_tenant_idx ON farm_fields("tenantId", "branchId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS livestock_tenant_idx ON livestock("tenantId", "branchId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS harvests_tenant_idx ON harvests("tenantId", "branchId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS farm_expenses_tenant_idx ON farm_expenses("tenantId", "branchId")');

  for (const feature of [
    { name: 'agriculture', displayName: 'Agriculture', description: 'Agriculture module' },
    { name: 'agriculture.fields', displayName: 'Field Management', description: 'Manage farm fields' },
    { name: 'agriculture.livestock', displayName: 'Livestock', description: 'Manage livestock' },
    { name: 'agriculture.harvests', displayName: 'Harvest Records', description: 'Record harvests and yields' },
    { name: 'agriculture.expenses', displayName: 'Farm Expenses', description: 'Track farm expenses' },
    { name: 'agriculture.reports', displayName: 'Agriculture Reports', description: 'Agriculture-specific reports' },
  ]) {
    await prisma.feature.upsert({
      where: { name: feature.name },
      create: { ...feature, module: 'agriculture', category: 'advanced', isActive: true },
      update: { ...feature, module: 'agriculture', category: 'advanced', isActive: true },
    });
  }
  console.log('Agriculture additive schema and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare Agriculture schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
