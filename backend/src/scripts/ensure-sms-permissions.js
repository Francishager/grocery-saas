import prisma from '../db.js';

// Grants the SMS orchestrator permissions to staff who already hold the
// equivalent communication permissions or the legacy combined SMS grants, so
// enabling communication.sms does not silently lock existing users out.
// Idempotent — only ever turns flags on.
const grants = [
  ['canViewSMS', ['canViewCommunication']],
  ['canSendSMS', ['canCreateCommunication']],
  ['canCreateSMS', ['canCreateCommunication']],
  ['canEditSMS', ['canEditCommunication']],
  ['canCancelSMS', ['canEditCommunication']],
  ['canDeleteSMS', ['canDeleteCommunication']],
  // Granular SMS permissions
  ['canViewSMSMessages', ['canViewCommunication', 'canViewSMS']],
  ['canViewSMSTemplates', ['canViewCommunication', 'canViewSMS']],
  ['canViewSMSCampaigns', ['canViewCommunication', 'canViewSMS']],
  ['canViewSMSReports', ['canViewCommunication', 'canViewSMS']],
  ['canRetrySMS', ['canCreateCommunication', 'canSendSMS']],
  ['canLaunchSMSCampaign', ['canCreateCommunication', 'canSendSMS']],
  ['canCreateSMSTemplate', ['canCreateCommunication', 'canCreateSMS']],
  ['canCreateSMSCampaign', ['canCreateCommunication', 'canCreateSMS']],
  ['canEditSMSTemplate', ['canEditCommunication', 'canEditSMS']],
  ['canCancelSMSMessage', ['canEditCommunication', 'canCancelSMS']],
  ['canCancelSMSCampaign', ['canEditCommunication', 'canCancelSMS']],
  ['canDeleteSMSTemplate', ['canDeleteCommunication', 'canDeleteSMS']],
];

try {
  const columns = await prisma.$queryRawUnsafe(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'user_permissions'`
  );
  const present = new Set(columns.map((row) => row.column_name));

  for (const [target, sources] of grants) {
    if (!present.has(target)) continue;
    const usable = sources.filter((source) => present.has(source));
    if (!usable.length) continue;
    const condition = usable.map((source) => `"${source}" = TRUE`).join(' OR ');
    await prisma.$executeRawUnsafe(
      `UPDATE "user_permissions" SET "${target}" = TRUE WHERE "${target}" = FALSE AND (${condition})`
    );
  }
  console.log('SMS permission grants synced from communication permissions.');
} catch (error) {
  console.error('Failed to sync SMS permission grants:', error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
