-- Add granular maintenance request permissions
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canCreateMaintenanceRequests" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canEditMaintenanceRequests" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canDeleteMaintenanceRequests" BOOLEAN NOT NULL DEFAULT FALSE;

-- Add granular tenancy document permissions
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canUploadTenancyDocuments" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canDeleteTenancyDocuments" BOOLEAN NOT NULL DEFAULT FALSE;
