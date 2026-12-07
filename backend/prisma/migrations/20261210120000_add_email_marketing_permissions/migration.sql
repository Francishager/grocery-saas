-- Add dedicated email marketing permissions so business owners can grant
-- campaign access independently from general CRM permissions.
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canViewEmailMarketing" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canCreateEmailCampaign" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canEditEmailCampaign" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "canDeleteEmailCampaign" BOOLEAN NOT NULL DEFAULT FALSE;
