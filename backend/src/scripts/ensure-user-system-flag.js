import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe('ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "isSystemUser" BOOLEAN NOT NULL DEFAULT false');
  console.log('User system-flag schema is ready.');
} catch (error) {
  console.error('Unable to prepare user system-flag schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
