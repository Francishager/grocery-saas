import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prisma from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, '../../prisma/schema.prisma');

try {
  const schema = fs.readFileSync(schemaPath, 'utf8');
  const block = schema.match(/model UserPermission \{([\s\S]*?)\n\}/);
  if (!block) throw new Error('UserPermission model not found in schema.prisma');

  const fields = [...block[1].matchAll(/^\s*(\w+)\s+Boolean(?:\s+@default\((true|false)\))?/gm)]
    .map(([, name, fallback]) => ({ name, fallback: (fallback ?? 'false').toUpperCase() }));

  const existing = await prisma.$queryRawUnsafe(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'user_permissions'`
  );
  const present = new Set(existing.map((row) => row.column_name));

  let added = 0;
  for (const field of fields) {
    if (present.has(field.name)) continue;
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "user_permissions" ADD COLUMN IF NOT EXISTS "${field.name}" BOOLEAN NOT NULL DEFAULT ${field.fallback}`
    );
    added += 1;
  }

  console.log(`UserPermission columns ready (${fields.length} in schema, ${added} added).`);
} catch (error) {
  console.error('Unable to prepare user permission columns:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
