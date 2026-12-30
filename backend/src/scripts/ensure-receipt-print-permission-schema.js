import prisma from '../db.js';

const permissionColumns = ['canPrintReceipt'];

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(2026123017)');
    const existingColumns = await tx.$queryRaw`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'user_permissions'
    `;
    const existing = new Set(existingColumns.map((row) => row.column_name));
    for (const column of permissionColumns) {
      await tx.$executeRawUnsafe(`ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "${column}" BOOLEAN NOT NULL DEFAULT false`);
    }
    // Preserve existing behavior: anyone who could reach the receipt print
    // endpoints before keeps printing until the owner revokes the grant.
    if (!existing.has('canPrintReceipt')) {
      await tx.$executeRawUnsafe(`UPDATE "user_permissions" SET "canPrintReceipt" =
        "canViewReceipt" OR "canCreateReceipt" OR "canCreateSale" OR "canViewSale"`);
    }
  }, { timeout: 30000 });
  console.log('Receipt print permission column is ready.');
} catch (error) {
  console.error('Failed to ensure receipt print permission column:', error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
