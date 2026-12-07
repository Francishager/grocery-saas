import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { isBusinessSwitchSecurityEnabled, requiresBusinessSwitchSecurity, selectAuthenticationCredentials } from '../src/services/userSecurity.js'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

test('business-switch security is enabled by default and can be explicitly disabled', async () => {
  const previous = process.env.BUSINESS_SWITCH_SECURITY_ENABLED
  try {
    delete process.env.BUSINESS_SWITCH_SECURITY_ENABLED
    assert.equal(isBusinessSwitchSecurityEnabled(), true)
    process.env.BUSINESS_SWITCH_SECURITY_ENABLED = 'false'
    assert.equal(isBusinessSwitchSecurityEnabled(), false)
    process.env.BUSINESS_SWITCH_SECURITY_ENABLED = 'true'
    assert.equal(isBusinessSwitchSecurityEnabled(), true)
  } finally {
    if (previous === undefined) delete process.env.BUSINESS_SWITCH_SECURITY_ENABLED
    else process.env.BUSINESS_SWITCH_SECURITY_ENABLED = previous
  }
})

test('passkey switch selects credentials for the current or a compatible stored relying-party ID', () => {
  const credentials = [
    { credentialId: 'parent-domain', rpId: 'jibusales.app' },
    { credentialId: 'exact-origin', rpId: 'core.jibusales.app' },
    { credentialId: 'unrelated-domain', rpId: 'jibusales00.workers.dev' },
    { credentialId: 'sibling-domain', rpId: 'app.jibusales.app' },
  ]

  assert.deepEqual(
    selectAuthenticationCredentials(credentials, 'core.jibusales.app', 'core.jibusales.app'),
    { rpID: 'core.jibusales.app', credentials: [credentials[1]] },
  )
  assert.deepEqual(
    selectAuthenticationCredentials([credentials[0]], 'core.jibusales.app', 'core.jibusales.app'),
    { rpID: 'jibusales.app', credentials: [credentials[0]] },
  )
  assert.equal(selectAuthenticationCredentials([credentials[2]], 'core.jibusales.app', 'core.jibusales.app'), null)
  assert.equal(selectAuthenticationCredentials([credentials[3]], 'core.jibusales.app', 'core.jibusales.app'), null)
})

test('legacy passkeys without an RP ID can be challenged only against the current origin RP ID', () => {
  const legacyCredential = { credentialId: 'legacy', rpId: '' }
  assert.deepEqual(
    selectAuthenticationCredentials([legacyCredential], 'core.jibusales.app', 'core.jibusales.app'),
    { rpID: 'core.jibusales.app', credentials: [legacyCredential] },
  )
})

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
  assert.match(source, /securityScopeVersion: BUSINESS_SWITCH_SECURITY_SCOPE_VERSION/)
  assert.match(source, /user: await userPayload\(context\.sessionUser, userPerm, tenantFeatures\)/)
})

test('every cross-business switch compares against the active session tenant, including switching back home', async () => {
  const source = await read('../src/routes/auth.js')
  assert.match(source, /router\.post\('\/switch-business', authenticateToken, securityActionLimiter/)
  assert.match(source, /verifyBusinessSwitch\(req, baseUser, targetTenantId, req\.body\.securityAssertion\)/)
  assert.match(source, /bcrypt\.compare\(String\(req\.body\.confirmationPassword\), baseUser\.password\)/)
  assert.match(source, /const context = await getTenantSessionContext\(baseUser, targetTenantId\)/)
  assert.match(source, /const securityRequired = targetTenantId !== \(req\.user\.activeTenantId \|\| req\.user\.tenantId\)/)
  assert.match(source, /&& await requiresBusinessSwitchSecurity\(baseUser\)/)
  assert.ok(source.indexOf('const context = await getTenantSessionContext(baseUser, targetTenantId)') < source.indexOf('const securityRequired = targetTenantId'))
})

test('passkey and password are independent valid choices for an enrolled owner switch', async () => {
  const source = await read('../src/routes/auth.js')
  assert.doesNotMatch(source, /businessSwitchSecurityMethod !== 'passkey'/)
  assert.match(source, /passkeyAvailable/)
  assert.match(source, /if \(req\.body\?\.securityAssertion\) \{\s*await verifyBusinessSwitch/)
  assert.match(source, /else if \(req\.body\?\.confirmationPassword && await bcrypt\.compare/)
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
