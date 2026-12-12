import prisma from '../db.js'

const apply = process.argv.includes('--apply')
const userOwnedTables = [
  { table: 'users', ownerColumn: 'id' },
  { table: 'push_tokens', ownerColumn: 'userId' },
  { table: 'sticky_notes', ownerColumn: 'userId' },
  { table: 'calculator_history', ownerColumn: 'userId' },
  { table: 'invitations', ownerColumn: 'createdById' },
]

const tenantCandidates = `
  SELECT source.user_id, source.tenant_id
  FROM (
    SELECT u.id AS user_id, u."tenantId" AS tenant_id
    FROM users u
    JOIN tenants t ON t.id = u."tenantId"
    UNION
    SELECT m."userId" AS user_id, m."tenantId" AS tenant_id
    FROM tenant_memberships m
    JOIN tenants t ON t.id = m."tenantId"
    WHERE m."isActive" = TRUE
    UNION
    SELECT t."ownerId" AS user_id, t.id AS tenant_id
    FROM tenants t
    WHERE t."ownerId" IS NOT NULL
  ) source
`

async function reportFor(client, table, ownerColumn) {
  const rows = await client.$queryRawUnsafe(`
    WITH candidates AS (${tenantCandidates}),
    resolved AS (
      SELECT user_id, MIN(tenant_id) AS tenant_id, COUNT(DISTINCT tenant_id) AS tenant_count
      FROM candidates
      GROUP BY user_id
    )
    SELECT
      COUNT(*) FILTER (WHERE resolved.tenant_count = 1)::int AS unambiguous,
      COUNT(*) FILTER (WHERE resolved.tenant_count > 1)::int AS ambiguous,
      COUNT(*) FILTER (WHERE resolved.user_id IS NULL)::int AS no_business_link
    FROM "${table}" record
    LEFT JOIN resolved ON resolved.user_id = record."${ownerColumn}"
    WHERE record."tenantId" IS NULL
  `)
  return rows[0] || { unambiguous: 0, ambiguous: 0, no_business_link: 0 }
}

async function backfill(client, table, ownerColumn) {
  return client.$executeRawUnsafe(`
    WITH candidates AS (${tenantCandidates}),
    resolved AS (
      SELECT user_id, MIN(tenant_id) AS tenant_id
      FROM candidates
      GROUP BY user_id
      HAVING COUNT(DISTINCT tenant_id) = 1
    )
    UPDATE "${table}" AS record
    SET "tenantId" = resolved.tenant_id
    FROM resolved
    WHERE record."${ownerColumn}" = resolved.user_id
      AND record."tenantId" IS NULL
  `)
}

try {
  console.log(`Tenant ID backfill mode: ${apply ? 'APPLY' : 'DRY RUN'}`)
  const run = async client => {
    const results = []
    for (const { table, ownerColumn } of userOwnedTables) {
      const before = await reportFor(client, table, ownerColumn)
      const changed = apply && before.unambiguous ? await backfill(client, table, ownerColumn) : 0
      results.push(`${table}: ${before.unambiguous} unambiguous, ${before.ambiguous} ambiguous, ${before.no_business_link} without a business link${apply ? `, updated ${changed}` : ''}`)
    }
    return results
  }
  const results = apply ? await prisma.$transaction(run, { maxWait: 10000, timeout: 120000 }) : await run(prisma)
  for (const result of results) console.log(result)

  const templates = await prisma.emailTemplate.count({ where: { tenantId: null } })
  console.log(`email_templates: ${templates} tenantless rows left unchanged (templates have no creator/owner link to infer safely).`)
  if (!apply) console.log('No rows changed. Review the counts, then rerun with --apply to backfill only unambiguous records.')
} catch (error) {
  console.error('Tenant ID backfill stopped without broad reassignment:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
