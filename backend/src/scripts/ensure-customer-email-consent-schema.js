import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS customers ADD COLUMN IF NOT EXISTS "emailConsent" BOOLEAN`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS customers ADD COLUMN IF NOT EXISTS "emailConsentAt" TIMESTAMP(3)`)
  console.log('Customer email consent schema is ready.')
} catch (error) {
  console.error('Unable to prepare customer email consent schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
