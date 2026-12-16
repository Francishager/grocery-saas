import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const adminRoutes = await readFile(new URL('../src/routes/admin.js', import.meta.url), 'utf8')
const tenantRoutes = await readFile(new URL('../src/routes/tenants.js', import.meta.url), 'utf8')
const sharedBillingSchema = await readFile(new URL('../src/scripts/ensure-shared-subscription-schema.js', import.meta.url), 'utf8')
const provisionPage = await readFile(new URL('../../frontend/src/pages/SaaSAdmin/ProvisionPage.tsx', import.meta.url), 'utf8')
const businessesPage = await readFile(new URL('../../frontend/src/pages/SaaSAdmin/BusinessesPage.tsx', import.meta.url), 'utf8')
const subscriptionsPage = await readFile(new URL('../../frontend/src/pages/SaaSAdmin/SubscriptionsPage.tsx', import.meta.url), 'utf8')

test('shared billing provisioning requires and retains the new business own plan', () => {
  assert.match(adminRoutes, /if \(!business\?\.planId\) return res\.status\(400\)/)
  assert.match(adminRoutes, /planId: business\.planId/)
  assert.doesNotMatch(adminRoutes, /planId: billingSource\?\.planId \|\| business\.planId/)
})

test('billing attachment copies payment terms without replacing the business plan', () => {
  assert.match(adminRoutes, /const billingData = billingSnapshot\(source\);\s*delete billingData\.planId/)
  assert.match(adminRoutes, /Object\.hasOwn\(snapshot, 'planId'\)/)
  assert.match(adminRoutes, /planId: targetPlanId/)
})

test('startup restores saved local plans for legacy linked businesses without guessing missing snapshots', () => {
  assert.match(sharedBillingSchema, /subscriptionBillingSnapshot.*\? 'planId'/)
  assert.match(sharedBillingSchema, /SET "planId" = NULLIF\(tenant\."subscriptionBillingSnapshot"->>'planId', ''\)/)
  assert.match(sharedBillingSchema, /EXISTS \([\s\S]*FROM plans AS plan/)
})

test('billing-source subscription edits do not propagate the payer plan to linked businesses', () => {
  const propagationStart = adminRoutes.indexOf('await prisma.tenant.updateMany({', adminRoutes.indexOf('const shouldAutoCalculateEndDate'))
  const propagationEnd = adminRoutes.indexOf('const linkedBusinesses', propagationStart)
  const propagation = adminRoutes.slice(propagationStart, propagationEnd)
  assert.ok(propagationStart >= 0 && propagationEnd > propagationStart)
  assert.doesNotMatch(propagation, /planId: updatedTenant\.planId/)
  assert.match(adminRoutes, /independentPlanOnly[\s\S]*?data: \{ planId: targetPlanId/)
  assert.match(tenantRoutes, /Business plan updated independently\. Shared payment billing is unchanged/)
})

test('SaaS Admin copy makes plan/features independent and only shares payment billing', () => {
  assert.match(provisionPage, /Share payment billing/)
  assert.match(provisionPage, /Each business keeps its own selected plan, features, overrides, limits, and records/)
  assert.match(businessesPage, /Share payment billing/)
  assert.match(businessesPage, /This business’s plan can be changed independently/)
})

test('SaaS Admin can detach shared payment billing from the subscription editor without reversing payment history', () => {
  assert.match(subscriptionsPage, /Detach from shared payment/)
  assert.match(subscriptionsPage, /subscriptionBillingTenantId: null/)
  assert.match(subscriptionsPage, /payment history is retained/i)
  assert.match(subscriptionsPage, /api\/admin\/tenants\/\$\{selected\.tenant\.id\}\/subscription-sharing/)
  assert.match(adminRoutes, /const data = target\.subscriptionBillingSnapshot[\s\S]*?data\.subscriptionBillingTenantId = null/)
  assert.match(adminRoutes, /restoredStandaloneSnapshot/)
})
