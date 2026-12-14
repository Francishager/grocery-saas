import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const frontend = await readFile(new URL('../src/pages/CRMPage.tsx', import.meta.url), 'utf8')
const settingsPage = await readFile(new URL('../src/pages/BusinessSettingsPage.tsx', import.meta.url), 'utf8')
const campaignForm = await readFile(new URL('../src/components/EmailCampaignForm.tsx', import.meta.url), 'utf8')
const adminFeatures = await readFile(new URL('../src/pages/SaaSAdmin/FeaturesPage.tsx', import.meta.url), 'utf8')
const adminTenantDetail = await readFile(new URL('../src/pages/SaaSAdmin/TenantDetailPage.tsx', import.meta.url), 'utf8')
const backend = await readFile(new URL('../../backend/routes/rentals.js', import.meta.url), 'utf8')
const emailSenderBackend = await readFile(new URL('../../backend/src/routes/emailSender.js', import.meta.url), 'utf8')
const emailSenderFeatureSeed = await readFile(new URL('../../backend/src/scripts/ensure-email-marketing-permissions-schema.js', import.meta.url), 'utf8')
const businessSettingsBackend = await readFile(new URL('../../backend/src/routes/settings.js', import.meta.url), 'utf8')
const platformTenantBackend = await readFile(new URL('../../backend/routes/platform-new.js', import.meta.url), 'utf8')

test('CRM lead ownership is editable only through the existing CRM edit permission', () => {
  assert.match(frontend, /canEdit && <Field label="Opportunity owner">/)
  assert.match(frontend, /assignedTo: form\.assignedTo \|\| null/)
  assert.match(frontend, /teamMembers\.find\(member => member\.id === lead\.assignedTo\)/)
})

test('CRM assignees are active business users and branch-bound on reads and writes', () => {
  assert.match(backend, /tenantId: scope\.tenantId, isActive: true/)
  assert.match(backend, /branches: \{ some: \{ branchId: scope\.branchId \} \}/)
  assert.match(backend, /Choose an active team member assigned to this branch\./)
  assert.match(backend, /\["title", "prospectName", "customerId", "contactName", "contactPhone", "contactEmail", "stage", "source", "estimatedValue", "notes", "assignedTo", "nextAction", "nextActionAt"\]/)
})

test('CRM stage age uses persisted stage history with a legacy timestamp fallback', () => {
  assert.match(frontend, /In stage since \{dateLabel\(lead\.stageHistory\?\.\[lead\.stageHistory\.length - 1\]\?\.at \|\| lead\.updatedAt \|\| lead\.createdAt\)\}/)
})

test('CRM Marketing links to sender configuration in Business Settings', () => {
  assert.doesNotMatch(frontend, /EmailSenderSettings/)
  assert.match(frontend, /email-sender-settings/)
  assert.match(frontend, /Settings2/)
})

test('email sender stays in Business Settings under CRM or Email Marketing access', () => {
  assert.match(adminFeatures, /customers\.email_marketing/)
  assert.doesNotMatch(adminFeatures, /customers\.email_sender/)
  assert.doesNotMatch(emailSenderFeatureSeed, /customers\.email_sender/)
  assert.match(settingsPage, /import EmailSenderSettings from '@\/components\/EmailSenderSettings'/)
  assert.match(settingsPage, /hasFeature\('crm'\) \|\| hasFeature\('customers\.email_marketing'\)/)
  assert.match(emailSenderBackend, /requireAnyFeature\(\['crm', 'customers\.email_marketing'\]\)/)
  assert.match(emailSenderBackend, /requirePermission\('canEditEmailCampaign'\)/)
})

test('business capabilities are editable by SaaS Admin, not by business settings users', () => {
  for (const capability of ['sellsGoods', 'offersServices', 'managesProperty', 'sellsFuel', 'hospitality', 'clinic', 'pharmacy', 'education']) {
    assert.match(adminTenantDetail, new RegExp(capability))
  }
  assert.match(adminTenantDetail, /handleSaveBusinessProfile/)
  assert.match(adminTenantDetail, /Save capabilities/)
  assert.match(platformTenantBackend, /businessProfile\[key\].*boolean/)
  assert.match(businessSettingsBackend, /Business capabilities are managed by SaaS Admin/)
  assert.doesNotMatch(settingsPage, /Business Capabilities/)
  assert.match(settingsPage, /delete payload\.businessProfile/)
})

test('uploaded Cloudinary logo addresses stay hidden while retaining the logo for campaign data', () => {
  assert.match(campaignForm, /const isManagedLogoUrl =/)
  assert.match(campaignForm, /value=\{logoIsUploaded \? '' : logoUrl\}/)
  assert.match(campaignForm, /logoUrl,\s*businessName/)
})

test('sender verification can be completed from the email link and sends a confirmation', () => {
  assert.match(emailSenderBackend, /router\.post\('\/verify\/complete', async/)
  assert.match(emailSenderBackend, /Business email verified - JibuSales/)
  assert.match(emailSenderBackend, /confirmationSent/)
})
