import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS tenants ADD COLUMN IF NOT EXISTS "readOnlyPeriodDays" INTEGER DEFAULT 7`)
  console.log('Tenant read-only period column is ready.')
} catch (error) {
  console.error('Unable to prepare tenant read-only period column:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
