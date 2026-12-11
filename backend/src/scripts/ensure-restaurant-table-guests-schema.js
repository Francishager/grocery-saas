import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "restaurant_orders"
    ADD COLUMN IF NOT EXISTS "guestCount" INTEGER NOT NULL DEFAULT 1
  `);
  console.log('Restaurant table guest counts are ready.');
} catch (error) {
  console.error('Unable to prepare restaurant table guest counts:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
