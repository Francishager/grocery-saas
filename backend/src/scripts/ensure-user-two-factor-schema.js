import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS "loginOtpCode" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS "loginOtpExpires" TIMESTAMP(3)`)
  console.log('User two-factor schema is ready.')
} catch (error) {
  console.error('Unable to prepare user two-factor schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
