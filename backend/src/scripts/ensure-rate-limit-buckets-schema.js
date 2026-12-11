import prisma from '../db.js';

// Shared rate-limit counters for RATE_LIMIT_STORE=db (multi-replica safe).
const bucketKeyColumn = await prisma.$queryRawUnsafe(`
  SELECT 1 FROM information_schema.columns
  WHERE table_name = 'rate_limit_buckets' AND column_name = 'bucket_key'
`);

if (bucketKeyColumn.length === 0) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      bucket_key VARCHAR(400) PRIMARY KEY,
      reset_at TIMESTAMPTZ NOT NULL,
      count INTEGER NOT NULL DEFAULT 0
    )
  `);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset ON rate_limit_buckets (reset_at)`);
  console.log('rate_limit_buckets table ready.');
} else {
  console.log('=== Schema already ready: ensure-rate-limit-buckets-schema.js ===');
}

await prisma.$disconnect();
