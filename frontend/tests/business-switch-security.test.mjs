import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

test('app enables business-switch security by default and preserves its owner-only verification gate', async () => {
  const app = await read('../src/App.tsx')
  const config = await read('../src/lib/businessSwitchSecurity.ts')
  assert.match(app, /SecurityEnrollmentGate/)
  assert.match(config, /VITE_BUSINESS_SWITCH_SECURITY_ENABLED !== 'false'/)
  assert.match(app, /BUSINESS_SWITCH_SECURITY_ENABLED &&/)
  assert.match(app, /user\?\.role === 'owner' \|\| Boolean\(user\?\.securitySetupRequired\)/)
  assert.match(app, /\/security\/status/)
  assert.match(app, /state === 'error'/)
  assert.match(app, /<SecurityEnrollmentPage onCompleted=/)
  assert.match(app, /!shouldCheckSecurity \|\| isPlatformUser\(\)/)
})

test('security setup offers server-verified passkey enrollment and password-confirmation fallback', async () => {
  const page = await read('../src/pages/auth/SecurityEnrollmentPage.tsx')
  const profile = await read('../src/pages/UserProfilePage.tsx')
  const app = await read('../src/App.tsx')
  assert.match(page, /startRegistration\(\{ optionsJSON: options \}\)/)
  assert.match(page, /security\/passkey\/register\/verify/)
  assert.match(page, /security\/password-method/)
  assert.match(page, /autoComplete="current-password"/)
  assert.match(page, /id="passkey-security-password"[\s\S]*Set up device verification/)
  assert.match(page, /onSubmit=\{enrollPasskey\}/)
  assert.match(profile, /navigate\('\/tenant\/profile\/security'\)/)
  assert.match(app, /path="profile\/security" element=\{user\?\.role === 'owner' \? <SecurityEnrollmentPage \/> : <Navigate to="\/tenant\/profile" replace \/>\}/)
  assert.doesNotMatch(page, /status && !status\.setupRequired\) return/)
})

test('Android and iOS native app bridge cryptographically verified device passkeys', async () => {
  const app = await read('../../mobile/src/app/index.tsx')
  assert.match(app, /type:'passkey\.get'/)
  assert.match(app, /type:'passkey\.create'/)
  assert.match(app, /Passkey\.get\(request\.options as unknown as PasskeyGetRequest\)/)
  assert.match(app, /Passkey\.create\(request\.options as unknown as PasskeyCreateRequest\)/)
  const getPasskey = app.slice(app.indexOf("if (request.type === 'passkey.get')"), app.indexOf("} else if (request.type === 'passkey.create')"))
  assert.match(getPasskey, /request\.options\.userVerification !== 'required'/)
  assert.doesNotMatch(getPasskey, /LocalAuthentication|authenticateAsync/)
  assert.match(getPasskey, /assertion\.response\?\.signature/)
  const appConfig = JSON.parse(await read('../../mobile/app.json'))
  assert.ok(appConfig.expo.ios.associatedDomains.includes('webcredentials:core.jibusales.app'))
  assert.match(appConfig.expo.ios.infoPlist.NSFaceIDUsageDescription, /switching business accounts/)
})

test('Android Digital Asset Links associates the app with the JibuSales passkey origin', async () => {
  const links = JSON.parse(await read('../public/.well-known/assetlinks.json'))
  assert.ok(links.some((entry) =>
    entry.relation.includes('delegate_permission/common.get_login_creds') &&
    entry.target.namespace === 'android_app' &&
    entry.target.package_name === 'com.jibusales.app' &&
    entry.target.sha256_cert_fingerprints.includes('8F:9F:AC:5C:60:51:B4:7A:C5:10:23:CC:15:1A:FC:2D:4C:FC:F8:E4:39:5D:C7:1B:AA:D7:D1:64:2A:B8:1C:01')
  ))
})

test('business switch offers native passkey verification and a password fallback', async () => {
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  const layout = await read('../src/components/layout/TenantLayout.tsx')
  assert.match(auth, /startAuthentication\(\{ optionsJSON: options as unknown as Parameters/)
  assert.match(auth, /securityAssertion/)
  assert.match(auth, /JibuNativePasskey\?\.get/)
  assert.match(auth, /authenticateWithBusinessPasskey\(options\)/)
  assert.match(auth, /const statusResponse = await fetch\(`\$\{resolvedApiEndpoint\}\/security\/status`/)
  assert.match(layout, /JibuSales needs to verify it’s you/)
  assert.match(layout, /Use Face ID, fingerprint or passkey/)
  assert.match(layout, /usePasskey \|\| code === 'PASSKEY_NOT_REGISTERED_FOR_APP'/)
  assert.match(layout, /!switchPasskeyUnavailable/)
  assert.match(layout, /autoComplete="username"/)
  assert.match(layout, /autoComplete="current-password"/)
  assert.match(layout, /if \(!confirmationPassword && !usePasskey\) \{\s*setPendingBusinessTarget\(nextTenantId\)/)
  assert.doesNotMatch(auth, /Complete account security setup before switching businesses\./)
})

test('explicitly disabled verification and non-owner switching do not display owner security prompts', async () => {
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  const layout = await read('../src/components/layout/TenantLayout.tsx')
  assert.match(auth, /if \(BUSINESS_SWITCH_SECURITY_ENABLED\) \{[\s\S]*security\/status/)
  assert.match(layout, /const securityBypass = !BUSINESS_SWITCH_SECURITY_ENABLED \|\| user\?\.role !== 'owner'[\s\S]*if \(securityBypass\) \{[\s\S]*await switchBusiness\(nextTenantId\)/)
})

test('server refuses to switch unless the assertion has a fresh challenge and verified user presence', async () => {
  const security = await read('../../backend/src/services/userSecurity.js')
  const route = await read('../../backend/src/routes/auth.js')
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  assert.match(security, /purpose: 'business-switch', targetTenantId, expiresAt: \{ gt: new Date\(\) \}/)
  assert.match(security, /requireUserVerification: true/)
  assert.match(security, /!result\.verified \|\| !result\.authenticationInfo\.userVerified/)
  assert.match(security, /Business-switch confirmation was already used/)
  assert.match(route, /if \(req\.body\?\.securityAssertion\) \{\s*await verifyBusinessSwitch/)
  assert.match(route, /else if \(req\.body\?\.confirmationPassword && await bcrypt\.compare/)
  assert.match(route, /Confirm with your device passkey or account password\. The business was not switched\./)
  assert.match(route, /PASSKEY_NOT_REGISTERED_FOR_APP/)
  assert.match(route, /Login error:", err\?\.code \|\| err\?\.name \|\| "UNKNOWN_ERROR"/)
  assert.doesNotMatch(route, /console\.error\("Refresh token error:", err\)/)
  assert.match(auth, /passkeyError\.code = options\.code \|\| 'PASSKEY_CHALLENGE_FAILED'/)
})

test('Apple passkey association is served from the app Worker using configured team and bundle IDs', async () => {
  const worker = await read('../src/worker.ts')
  assert.match(worker, /APPLE_TEAM_ID/)
  assert.match(worker, /apple-app-site-association/)
  assert.match(worker, /webcredentials: \{ apps: \[`\$\{teamId\}\.\$\{bundleId\}`\] \}/)
})

test('security enrollment is server-scoped to owners with multiple businesses and requires a configured method', async () => {
  const service = await read('../../backend/src/services/userSecurity.js')
  const middleware = await read('../../backend/middleware/auth.js')
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  assert.match(service, /requiresBusinessSwitchSecurity/)
  assert.match(service, /hasOwnerRelationship = role === 'owner' \|\| memberships\.length > 0 \|\| ownedTenants\.length > 0/)
  assert.match(service, /prisma\.tenant\.findMany\(\{ where: \{ ownerId: id \}/)
  assert.match(service, /businessIds\.size > 1/)
  assert.match(service, /hasBusinessSwitchSecuritySetup/)
  assert.match(middleware, /await requiresBusinessSwitchSecurity\(currentUser\) && !hasBusinessSwitchSecuritySetup\(currentUser\)/)
  assert.match(middleware, /securityRequired && !isSecurityEndpoint/)
  const route = await read('../../backend/src/routes/auth.js')
  assert.match(route, /const context = await getTenantSessionContext\(baseUser, targetTenantId\)/)
  assert.match(route, /const securityRequired = targetTenantId !== \(req\.user\.activeTenantId \|\| req\.user\.tenantId\)/)
  assert.match(auth, /fetch\(`\$\{resolvedApiEndpoint\}\/security\/status`/)
  assert.match(auth, /requireVerification && !securityMethod/)
  const enrollment = await read('../src/pages/auth/SecurityEnrollmentPage.tsx')
  assert.match(enrollment, /JibuNativePasskey\?\.create/)
  assert.match(enrollment, /nativeCreate\(options as Record<string, unknown>\)/)
  assert.match(auth, /if \(data\.code === 'SECURITY_SETUP_REQUIRED'\)/)
})

test('fresh server-scoped security status avoids a verification screen for single-business users', async () => {
  const app = await read('../src/App.tsx')
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  assert.match(auth, /securityScopeVersion\?: number/)
  assert.match(app, /user\.securityScopeVersion === 2/)
  assert.match(app, /if \(!user\.securitySetupRequired\) return <>{children}<\/>/)
  assert.ok(auth.indexOf('const updateUser = useCallback') < auth.indexOf('const switchBusiness = useCallback'))
})
