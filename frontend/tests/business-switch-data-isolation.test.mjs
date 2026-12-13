import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')

test('offline mutations are tagged to the active business and sync is tenant-scoped', async () => {
  const sync = await read('../src/db/sync.ts')
  const database = await read('../src/db/index.ts')
  assert.match(sync, /tenantId = getActiveTenantId\(\)/)
  assert.match(sync, /filter\(item => item\.tenantId === activeTenantId\)/)
  assert.match(sync, /Some older offline changes are not linked to a business/)
  assert.match(sync, /if \(syncAllPromise\) await syncAllPromise/)
  assert.match(sync, /businessSwitchSyncPaused = true/)
  assert.match(sync, /if \(businessSwitchSyncPaused\) return/)
  assert.match(database, /preserveSyncQueue\?: boolean/)
  assert.match(database, /options\.preserveSyncQueue \? \[\] : \[db\.syncQueue\.clear\(\)\]/)
})

test('business switching flushes current pending data, clears old tenant cache, then loads the new tenant', async () => {
  const auth = await read('../src/contexts/JWTAuthContext.tsx')
  const flush = auth.indexOf('prepareBusinessSwitch')
  const switchRequest = auth.indexOf("fetch(`${resolvedApiEndpoint}/switch-business`")
  const clearCache = auth.indexOf('clearTenantData({ preserveSyncQueue: true })')
  const persistTarget = auth.indexOf('persistAuth(data.user, data.tokens)', clearCache)
  const targetSync = auth.indexOf('syncAll', persistTarget)
  assert.ok(flush > -1 && flush < switchRequest)
  assert.ok(switchRequest < clearCache && clearCache < persistTarget && persistTarget < targetSync)
  assert.match(auth, /clearTenantFormattingSettings\(\)/)
  assert.match(auth, /refreshOnboardingStatus\(data\.tokens\?\.accessToken\)/)
  assert.match(auth, /resumeDataSync\?\.\(\)/)
})

test('usage limits are cached per business so offline switching cannot reuse another plan', async () => {
  const features = await read('../src/services/featureAccessService.ts')
  const app = await read('../src/App.tsx')
  assert.match(features, /cachedUsageLimits:\$\{tenantId\}/)
  assert.doesNotMatch(features, /getItem\('cachedUsageLimits'\)/)
  assert.match(app, /<Routes key=\{user\?\.tenantId \|\| 'public'\}>/)
})

test('waiter order print uses the Sales browser receipt window without presenting a payment receipt', async () => {
  const portal = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(portal, /import \{ printReceiptInBrowser \} from '\@\/lib\/receiptPrint'/)
  assert.match(portal, /'ORDER COPY'/)
  assert.match(portal, /'UNPAID BILL'/)
  assert.match(portal, /'PAID RECEIPT'/)
  assert.match(portal, /paymentMethod: paid \? \(order\.paymentMethod \|\| 'paid'\) : 'Unpaid'/)
  assert.doesNotMatch(portal, /printTransactionReceipt/)
})
