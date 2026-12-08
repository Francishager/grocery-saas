import prisma from '../db.js'

try {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "property_maintenance_requests" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "propertyId" TEXT,
      "unitId" TEXT,
      "tenancyId" TEXT,
      "title" TEXT NOT NULL,
      "description" TEXT,
      "category" TEXT NOT NULL DEFAULT 'general',
      "requestType" TEXT NOT NULL DEFAULT 'corrective',
      "priority" TEXT NOT NULL DEFAULT 'normal',
      "status" TEXT NOT NULL DEFAULT 'open',
      "scheduledFor" TIMESTAMP(3),
      "dueAt" TIMESTAMP(3),
      "reportedByName" TEXT,
      "contactPhone" TEXT,
      "assignedTo" TEXT,
      "vendorName" TEXT,
      "estimatedCost" DOUBLE PRECISION,
      "actualCost" DOUBLE PRECISION,
      "cost" DOUBLE PRECISION,
      "resolutionNotes" TEXT,
      "completedAt" TIMESTAMP(3),
      "createdById" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "property_maintenance_requests_pkey" PRIMARY KEY ("id")
    )
  `)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "requestType" TEXT NOT NULL DEFAULT 'corrective'`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "scheduledFor" TIMESTAMP(3)`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "dueAt" TIMESTAMP(3)`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "vendorName" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "estimatedCost" DOUBLE PRECISION`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_maintenance_requests" ADD COLUMN IF NOT EXISTS "actualCost" DOUBLE PRECISION`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_status_priority_idx" ON "property_maintenance_requests"("tenantId", "status", "priority")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_status_dueAt_idx" ON "property_maintenance_requests"("tenantId", "status", "dueAt")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_propertyId_unitId_idx" ON "property_maintenance_requests"("tenantId", "propertyId", "unitId")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_tenancyId_idx" ON "property_maintenance_requests"("tenantId", "tenancyId")`)

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "property_tenancy_documents" (
      "id" TEXT NOT NULL,
      "tenantId" TEXT NOT NULL,
      "tenancyId" TEXT NOT NULL,
      "kind" TEXT NOT NULL DEFAULT 'other',
      "title" TEXT NOT NULL,
      "fileUrl" TEXT NOT NULL,
      "fileName" TEXT,
      "mimeType" TEXT,
      "sizeBytes" INTEGER,
      "cloudinaryPublicId" TEXT,
      "uploadedById" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "property_tenancy_documents_pkey" PRIMARY KEY ("id")
    )
  `)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "property_tenancy_documents_tenantId_tenancyId_kind_idx" ON "property_tenancy_documents"("tenantId", "tenancyId", "kind")`)

  await prisma.$executeRawUnsafe(`ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeType" TEXT`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeValue" DOUBLE PRECISION NOT NULL DEFAULT 0`)
  await prisma.$executeRawUnsafe(`ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeGraceDays" INTEGER NOT NULL DEFAULT 0`)

  for (const column of ['canViewMaintenanceRequests', 'canCreateMaintenanceRequests', 'canEditMaintenanceRequests', 'canDeleteMaintenanceRequests', 'canViewTenancyDocuments', 'canUploadTenancyDocuments', 'canDeleteTenancyDocuments', 'canManageRentLateFees']) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "${column}" BOOLEAN NOT NULL DEFAULT FALSE`)
  }

  console.log('Property maintenance & tenancy document schema is ready.')
} catch (error) {
  console.error('Unable to prepare property maintenance schema:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
