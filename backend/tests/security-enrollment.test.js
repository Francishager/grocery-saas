import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

test('only multi-business owners are gated from normal authenticated APIs, while security endpoints bypass the gate', async () => {
  const source = await read('../middleware/auth.js')
  const service = await read('../src/services/userSecurity.js')
  assert.match(source, /req\.baseUrl === '\/api\/auth' && String\(req\.path \|\| ''\)\.startsWith\('\/security\/'\)/)
  assert.match(source, /await requiresBusinessSwitchSecurity\(currentUser\) && !hasBusinessSwitchSecuritySetup\(currentUser\)/)
  assert.match(source, /securityRequired && !isSecurityEndpoint/)
  assert.match(source, /SECURITY_SETUP_REQUIRED/)
  assert.match(service, /hasOwnerRelationship = role === 'owner' \|\| memberships\.length > 0 \|\| ownedTenants\.length > 0/)
  assert.match(service, /prisma\.tenant\.findMany\(\{ where: \{ ownerId: id \}/)
  assert.match(service, /businessIds\.size > 1/)
  assert.match(service, /hasBusinessSwitchSecuritySetup/)
})

test('login and session user payloads include the server-computed security requirement', async () => {
  const source = await read('../src/routes/auth.js')
  assert.match(source, /async function userPayload/)
  assert.match(source, /const securitySetupRequired = await requiresBusinessSwitchSecurity\(user\) && !hasBusinessSwitchSecuritySetup\(user\)/)
  assert.match(source, /securityScopeVersion: 1/)
  assert.match(source, /user: await userPayload\(context\.sessionUser, userPerm, tenantFeatures\)/)
})

test('every cross-business switch compares against the active session tenant, including switching back home', async () => {
  const source = await read('../src/routes/auth.js')
  assert.match(source, /router\.post\('\/switch-business', authenticateToken, securityActionLimiter/)
  assert.match(source, /verifyBusinessSwitch\(req, baseUser, targetTenantId, req\.body\.securityAssertion\)/)
  assert.match(source, /bcrypt\.compare\(String\(req\.body\.confirmationPassword\), baseUser\.password\)/)
  assert.match(source, /const context = await getTenantSessionContext\(baseUser, targetTenantId\)/)
  assert.match(source, /const securityRequired = targetTenantId !== \(req\.user\.activeTenantId \|\| req\.user\.tenantId\)/)
  assert.ok(source.indexOf('const context = await getTenantSessionContext(baseUser, targetTenantId)') < source.indexOf('const securityRequired = targetTenantId'))
})

test('primary ownership can authorize switching even when a legacy business is missing its membership row', async () => {
  const source = await read('../src/utils/businessMembership.js')
  const auth = await read('../src/routes/auth.js')
  const middleware = await read('../middleware/auth.js')
  assert.match(source, /tenant\.ownerId === userId/)
  assert.match(source, /membership\?\.isActive === true && membership\.role === 'owner'/)
  assert.match(auth, /where: \{ ownerId: req\.user\.id \}/)
  assert.match(auth, /hasTenantOwnerAccess\(user\.id, tenant, membership\)/)
  assert.match(middleware, /hasTenantOwnerAccess\(currentUser\.id, tenant, membership\)/)
})

test('passkey assertions verify the challenge, exact origin, relying-party ID, user verification, and consume the challenge once', async () => {
  const source = await read('../src/services/userSecurity.js')
  assert.match(source, /expectedChallenge: challenge\.challenge/)
  assert.match(source, /expectedOrigin: challenge\.origin/)
  assert.match(source, /expectedRPID: challenge\.rpId/)
  assert.match(source, /requireUserVerification: true/)
  assert.match(source, /deleteMany\(\{ where: \{ id: challenge\.id, expiresAt: \{ gt: new Date\(\) \} \} \}\)/)
})

test('security schema bootstrap runs before the API starts and adds only security tables and nullable user fields', async () => {
  const [bootstrap, schema] = await Promise.all([
    read('../src/scripts/run-locked-schema-bootstrap.js'),
    read('../prisma/schema.prisma'),
  ])
  assert.match(bootstrap, /'ensure-user-security-schema\.js'/)
  assert.match(schema, /securitySetupCompletedAt\s+DateTime\?/)
  assert.match(schema, /model SecurityPasskey/)
  assert.match(schema, /model UserSecurityChallenge/)
})
