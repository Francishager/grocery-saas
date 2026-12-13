import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS "businessProfile" JSONB');
  console.log('ensure-business-profile-schema: ok');
} catch (error) {
  console.error('ensure-business-profile-schema failed:', error?.message || error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
