import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe('ALTER TABLE rent_charges ADD COLUMN IF NOT EXISTS "writtenOffAmount" DOUBLE PRECISION NOT NULL DEFAULT 0')
  await prisma.$executeRawUnsafe('ALTER TABLE rent_charges ADD COLUMN IF NOT EXISTS "writtenOffAt" TIMESTAMP(3)')
  await prisma.$executeRawUnsafe('ALTER TABLE rent_charges ADD COLUMN IF NOT EXISTS "writeOffReason" TEXT')
  await prisma.$executeRawUnsafe('ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "canWriteOffRentCharges" BOOLEAN NOT NULL DEFAULT FALSE')
  await prisma.$executeRawUnsafe('UPDATE user_permissions SET "canWriteOffRentCharges" = TRUE WHERE "canEndTenancies" = TRUE AND "canWriteOffRentCharges" = FALSE')
  console.log('Property rent write-off schema and permission are ready.')
} catch (error) {
  console.error('Unable to prepare property rent write-off schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
