import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS "securityScopeVersion" INTEGER NOT NULL DEFAULT 0`)
  console.log('User security scope version column is ready.')
} catch (error) {
  console.error('Unable to prepare user security scope version column:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
