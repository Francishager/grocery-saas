import prisma from '../db.js'

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'")
    
    // Add recipientIds column to email_campaigns
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_campaigns" 
      ADD COLUMN IF NOT EXISTS "recipientIds" TEXT[]
    `)
    
    // Add branding column to email_campaigns
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_campaigns" 
      ADD COLUMN IF NOT EXISTS "branding" JSONB NOT NULL DEFAULT '{}'
    `)
    
    // Make segmentCriteria nullable to support specific recipients
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_campaigns" 
      ALTER COLUMN "segmentCriteria" DROP NOT NULL
    `)
    
    // Update default for segmentCriteria to NULL
    await tx.$executeRawUnsafe(`
      ALTER TABLE "email_campaigns" 
      ALTER COLUMN "segmentCriteria" SET DEFAULT NULL
    `)
    
    console.log('Email marketing advanced schema ready (recipientIds, branding columns added).')
  }, { timeout: 30000 })
} catch (error) {
  console.error('Unable to prepare email marketing advanced schema.', error.code || '')
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
