import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('branch creation advisory lock returns a Prisma-readable value and stays tenant-scoped', async () => {
  const source = await readFile(new URL('../src/routes/branches.js', import.meta.url), 'utf8')
  assert.match(source, /WITH lock AS MATERIALIZED \(SELECT pg_advisory_xact_lock\(hashtext\(\$\{req\.tenantId\}\), hashtext\('branch-create'\)\)\) SELECT true AS locked FROM lock/)
  assert.doesNotMatch(source, /SELECT pg_advisory_xact_lock\(hashtext\(\$\{req\.tenantId\}\), hashtext\('branch-create'\)\)`/)
})
