import prisma from '../db.js';

try {
  const table = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'restaurant_orders'
    ) AS exists
  `);
  const orderUserColumn = table[0]?.exists ? await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'restaurant_orders' AND column_name = 'userId'
    ) AS exists
  `) : [];
  if (orderUserColumn[0]?.exists) {
    await prisma.$executeRawUnsafe('ALTER TABLE "restaurant_orders" ALTER COLUMN "userId" DROP NOT NULL');
  }
  const waiterTable = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'waiters'
    ) AS exists
  `);
  const waiterCodeColumn = waiterTable[0]?.exists ? await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'waiters' AND column_name = 'code'
    ) AS exists
  `) : [];
  if (waiterCodeColumn[0]?.exists) {
    await prisma.$executeRawUnsafe(`
      UPDATE "waiters"
      SET "code" = 'WS-' || upper(substr(md5(random()::text || id), 1, 7))
      WHERE "code" IS NULL OR btrim("code") = ''
    `);
  }
  console.log('Waiter-only order attribution schema is ready.');
} catch (error) {
  console.error('Unable to prepare waiter-only order attribution schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
