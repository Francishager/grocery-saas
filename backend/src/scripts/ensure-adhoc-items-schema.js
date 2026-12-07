import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS sale_record_items ALTER COLUMN "productId" DROP NOT NULL`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS sale_record_items ADD COLUMN IF NOT EXISTS "customName" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS supplier_purchase_items ALTER COLUMN "productId" DROP NOT NULL`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS supplier_purchase_items ADD COLUMN IF NOT EXISTS "customName" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS sale_items ALTER COLUMN "productId" DROP NOT NULL`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS sale_items ADD COLUMN IF NOT EXISTS "customName" TEXT`)
  console.log('Ad-hoc receivable/payable/POS item columns are ready.')
} catch (error) {
  console.error('Unable to prepare ad-hoc receivable/payable item columns:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
