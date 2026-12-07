import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS tenants ADD COLUMN IF NOT EXISTS "country" TEXT`)
  console.log('Tenant country column is ready.')
} catch (error) {
  console.error('Unable to prepare tenant country column:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
