require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
(async () => {
  const cols = await p.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_name = 'jibusales_runtime_schema_steps'");
  console.log('COLS', JSON.stringify(cols));
  const rows = await p.$queryRawUnsafe('SELECT * FROM jibusales_runtime_schema_steps ORDER BY completed_at DESC LIMIT 6');
  console.log(JSON.stringify(rows, null, 1).slice(0, 4000));
})().finally(() => p.$disconnect());
