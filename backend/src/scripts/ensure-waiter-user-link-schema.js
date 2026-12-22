import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe('ALTER TABLE "waiters" ADD COLUMN IF NOT EXISTS "userId" TEXT');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "waiters_userid_idx" ON "waiters"("userId")');

  const found = await prisma.$queryRawUnsafe(
    'SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = to_regclass($2) LIMIT 1',
    'waiters_userid_fkey',
    'waiters',
  );
  if (!found.length) {
    await prisma.$executeRawUnsafe('ALTER TABLE "waiters" ADD CONSTRAINT "waiters_userid_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE');
  }

  // Backfill from the HR employee link: employees already carry an optional
  // staff userId, so waiters linked to HR inherit the same attribution.
  await prisma.$executeRawUnsafe(`
    UPDATE "waiters" w
    SET "userId" = e."userId"
    FROM "employees" e
    WHERE w."employeeId" = e."id" AND e."userId" IS NOT NULL AND w."userId" IS NULL
  `);

  console.log('Waiter staff-account link schema is ready.');
} catch (error) {
  console.error('Unable to prepare waiter staff-account link schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
