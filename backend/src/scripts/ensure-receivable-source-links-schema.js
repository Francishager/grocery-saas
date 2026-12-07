import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "sale_records"
      ADD COLUMN IF NOT EXISTS "sourceType" TEXT,
      ADD COLUMN IF NOT EXISTS "sourceId" TEXT
  `)
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "sale_records_tenant_source_key"
      ON "sale_records" ("tenantId", "sourceType", "sourceId")
  `)
  console.log('Receivable source links are ready.')
} catch (error) {
  console.error('Unable to prepare receivable source links:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
