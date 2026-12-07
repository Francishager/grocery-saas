CREATE TABLE IF NOT EXISTS "property_maintenance_requests" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "propertyId" TEXT,
  "unitId" TEXT,
  "tenancyId" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "category" TEXT NOT NULL DEFAULT 'general',
  "priority" TEXT NOT NULL DEFAULT 'normal',
  "status" TEXT NOT NULL DEFAULT 'open',
  "reportedByName" TEXT,
  "contactPhone" TEXT,
  "assignedTo" TEXT,
  "cost" DOUBLE PRECISION,
  "resolutionNotes" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "property_maintenance_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_status_priority_idx" ON "property_maintenance_requests"("tenantId", "status", "priority");
CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_propertyId_unitId_idx" ON "property_maintenance_requests"("tenantId", "propertyId", "unitId");
CREATE INDEX IF NOT EXISTS "property_maintenance_requests_tenantId_tenancyId_idx" ON "property_maintenance_requests"("tenantId", "tenancyId");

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
);
CREATE INDEX IF NOT EXISTS "property_tenancy_documents_tenantId_tenancyId_kind_idx" ON "property_tenancy_documents"("tenantId", "tenancyId", "kind");

ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeType" TEXT;
ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeValue" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "property_tenancies" ADD COLUMN IF NOT EXISTS "lateFeeGraceDays" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canViewMaintenanceRequests" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canManageMaintenanceRequests" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canViewTenancyDocuments" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canManageTenancyDocuments" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canManageRentLateFees" BOOLEAN NOT NULL DEFAULT FALSE;
