import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe('ALTER TABLE managed_properties ADD COLUMN IF NOT EXISTS "managementFeeType" TEXT')
  await prisma.$executeRawUnsafe('ALTER TABLE managed_properties ADD COLUMN IF NOT EXISTS "managementFeeValue" DOUBLE PRECISION NOT NULL DEFAULT 0')
  await prisma.$executeRawUnsafe('ALTER TABLE rent_charges ADD COLUMN IF NOT EXISTS "managementFeeAmount" DOUBLE PRECISION NOT NULL DEFAULT 0')
  console.log('Property management fee schema is ready.')
} catch (error) {
  console.error('Unable to prepare property management fee schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
