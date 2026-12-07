import prisma from '../db.js';

const TABLE = 'subscription_payments';
const COLUMN = 'failureReason';

async function columnExists(table, column) {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT FROM information_schema.columns
      WHERE table_schema = 'public'
      AND table_name = $1
      AND column_name = $2
    ) AS exists;
  `, table, column);
  return Boolean(rows[0]?.exists);
}

try {
  if (await columnExists(TABLE, COLUMN)) {
    console.log('Subscription payment failureReason column already exists.');
  } else {
    await prisma.$executeRawUnsafe(`ALTER TABLE "${TABLE}" ADD COLUMN "${COLUMN}" TEXT`);
    console.log('Subscription payment failureReason column ready.');
  }
} catch (error) {
  console.error('Subscription payment failureReason ensure failed:', error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
