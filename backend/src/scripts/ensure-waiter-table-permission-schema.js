import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "waiters"
    ADD COLUMN IF NOT EXISTS "canManageTables" BOOLEAN NOT NULL DEFAULT false
  `);
  console.log('Waiter table-management permissions are ready.');
} catch (error) {
  console.error('Unable to prepare waiter table-management permissions:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
