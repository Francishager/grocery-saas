import prisma from '../db.js'

try {
  const statements = [
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "promoUnit" TEXT',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "promoType" TEXT',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "discountPercent" DOUBLE PRECISION',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "promoPrice" DOUBLE PRECISION',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "bundleSize" DOUBLE PRECISION',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "bundlePrice" DOUBLE PRECISION',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "eligibleProductIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "minQuantity" DOUBLE PRECISION NOT NULL DEFAULT 1',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "startDate" TIMESTAMP(3)',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "endDate" TIMESTAMP(3)',
    'ALTER TABLE happy_hour_rules ADD COLUMN IF NOT EXISTS "scheduleSlots" JSONB',
  ]
  for (const statement of statements) await prisma.$executeRawUnsafe(statement)
  console.log('Flexible Bar promotion fields are ready.')
} catch (error) {
  console.error('Unable to prepare flexible Bar promotion fields:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
