import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS usage_limits ADD COLUMN IF NOT EXISTS "maxTransactionAccounts" INTEGER NOT NULL DEFAULT 10`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS plans ADD COLUMN IF NOT EXISTS "maxTransactionAccounts" INTEGER NOT NULL DEFAULT 10`)
  console.log('Transaction accounts usage-limit schema is ready.')
} catch (error) {
  console.error('Unable to prepare transaction accounts usage-limit schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
