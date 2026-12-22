import prisma from '../db.js';

const RENAMED_COLUMNS = [
  ['canDeactivateServer', 'canDeactivateBarServer'],
  ['canReactivateServer', 'canReactivateBarServer'],
];

async function columnExists(name) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'user_permissions' AND column_name = '${name}' LIMIT 1`,
  );
  return rows.length > 0;
}

try {
  // The lifecycle keys were renamed to canDeactivateBarServer/canReactivateBarServer.
  // Preserve any grants already stored under the old column names.
  for (const [oldName, newName] of RENAMED_COLUMNS) {
    const hasOld = await columnExists(oldName);
    const hasNew = await columnExists(newName);
    if (hasOld && !hasNew) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "user_permissions" RENAME COLUMN "${oldName}" TO "${newName}"`);
    } else if (hasOld && hasNew) {
      await prisma.$executeRawUnsafe(`UPDATE "user_permissions" SET "${newName}" = TRUE WHERE "${oldName}" = TRUE AND "${newName}" = FALSE`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "user_permissions" DROP COLUMN "${oldName}"`);
    }
  }

  // Staff who could previously delete (bar) or edit/delete (restaurant) server
  // profiles keep those lifecycle abilities under the new granular keys.
  const deactivated = await prisma.userPermission.updateMany({
    where: {
      canDeactivateBarServer: false,
      OR: [{ canDeleteBarServers: true }, { canDeleteRestaurant: true }],
    },
    data: { canDeactivateBarServer: true },
  });
  const reactivated = await prisma.userPermission.updateMany({
    where: {
      canReactivateBarServer: false,
      OR: [{ canEditBarServers: true }, { canEditRestaurant: true }],
    },
    data: { canReactivateBarServer: true },
  });
  console.log(`Server lifecycle permissions backfilled (${deactivated.count} deactivate, ${reactivated.count} reactivate).`);
} catch (error) {
  console.error('Unable to backfill server lifecycle permissions:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
