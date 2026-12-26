import prisma from '../db.js';

// Additive and idempotent: businessType NULL = guide step applies to every business type;
// audience 'tenant' (default) = business users, 'admin' = SaaS admin trainee guide.
try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '15s'");
    await tx.$executeRawUnsafe('ALTER TABLE "user_guide_steps" ADD COLUMN IF NOT EXISTS "businessType" TEXT');
    await tx.$executeRawUnsafe('ALTER TABLE "user_guide_steps" ADD COLUMN IF NOT EXISTS "audience" TEXT NOT NULL DEFAULT \'tenant\'');
    await tx.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "user_guide_steps_audience_businessType_idx" ON "user_guide_steps"("audience", "businessType")');
  }, { timeout: 30000 });
  console.log('User guide schema ready.');
} catch (error) {
  console.error('Unable to prepare user guide schema.', error.code || '');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
