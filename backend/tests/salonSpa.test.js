import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Salon & Spa is opt-in and server routes enforce module, subfeature, and action permissions', async () => {
  const router = await read('../routes/salon.js');
  const schemaSetup = await read('../src/scripts/ensure-salon-spa-schema.js');
  assert.match(router, /router\.use\(authenticateToken, requireTenant, requireFeature\('salon_spa'\)\)/);
  for (const permission of ['canViewSalonChair', 'canCreateSalonChair', 'canEditSalonChair', 'canDeactivateSalonChair', 'canAssignSalonChair', 'canViewSalonCommission', 'canConfigureSalonCommission', 'canApproveSalonCommission', 'canIncludeSalonCommissionInPayroll', 'canPaySalonCommission', 'canAssignSalonStylist']) {
    assert.match(router, new RegExp(permission));
    assert.match(schemaSetup, new RegExp(`'${permission}'`));
  }
  for (const permission of ['canViewSalonStylist', 'canCreateSalonStylist', 'canEditSalonStylist', 'canDeactivateSalonStylist']) {
    assert.match(router, new RegExp(permission));
    assert.match(schemaSetup, new RegExp(`'${permission}'`));
  }
  assert.match(router, /router\.get\('\/stylists'/);
  assert.match(router, /router\.post\('\/stylists'/);
  assert.match(schemaSetup, /salon\.chair_scheduling/);
  assert.match(schemaSetup, /salon\.stylist_commissions/);
  assert.doesNotMatch(schemaSetup, /tenantFeature\.create|planFeature\.create/);
});

test('Bar menu, orders, and queue use Bar-specific action permissions', async () => {
  const restaurant = await read('../routes/restaurant.js');
  const permissions = await read('../src/utils/permissions.js');
  const schema = await read('../prisma/schema.prisma');
  assert.match(restaurant, /router\.get\('\/bar\/orders'.*canViewBarQueue/);
  assert.match(restaurant, /canUpdateBarQueue/);
  for (const key of ['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu', 'canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canViewBarQueue', 'canUpdateBarQueue']) {
    assert.match(permissions, new RegExp(`"${key}"`));
    assert.match(schema, new RegExp(`${key}\\s+Boolean\\s+@default\\(false\\)`));
  }
  assert.match(restaurant, /router\.post\('\/orders'.*requireRestaurantOrBarPermission\(\['canCreateRestaurant'\], \['canCreateBarOrders'\]\)/);
  assert.match(restaurant, /router\.post\('\/menu'.*requireRestaurantOrBarPermission\(\['canCreateRestaurant', 'canCreateBarMenu'\], \['canCreateBarMenu'\]\)/);
  assert.match(restaurant, /router\.post\('\/tables'.*requireRestaurantOrBarPermission\(\['canCreateRestaurant'\], \['canCreateBarTables'\]\)/);
  assert.match(restaurant, /router\.post\('\/happy-hour'.*requireRestaurantOrBarPermission\(\['canCreateRestaurant', 'canCreateBarMenu'\], \['canCreateBarPromotions'\]\)/);
});

test('Bar add-on features are seeded, selectable in SaaS plans, routed in Bar, and enforced by module context', async () => {
  const seed = await read('../prisma/seed-features.js');
  const ensure = await read('../src/scripts/ensure-bar-feature.js');
  const routes = await read('../routes/restaurant.js');
  const plans = await read('../../frontend/src/pages/SaaSAdmin/PlansPage.tsx');
  const features = await read('../../frontend/src/pages/SaaSAdmin/FeaturesPage.tsx');
  const layout = await read('../../frontend/src/components/layout/TenantLayout.tsx');
  const api = await read('../../frontend/src/lib/api.ts');
  const barFeatures = ['bar.tables', 'bar.waiters', 'bar.reservations', 'bar.happy_hour', 'bar.recipes', 'bar.combos', 'bar.split_bills', 'bar.delivery', 'bar.tips'];
  for (const feature of barFeatures) {
    assert.ok(seed.includes(`name: '${feature}'`), `seed feature ${feature}`);
    assert.ok(ensure.includes(`'${feature}'`), `runtime feature ${feature}`);
    assert.ok(plans.includes(`name: '${feature}'`), `plan option ${feature}`);
    assert.ok(features.includes(`name: '${feature}'`), `catalog option ${feature}`);
    assert.ok(layout.includes(`feature: '${feature}'`), `Bar navigation ${feature}`);
  }
  assert.match(routes, /function requireModuleFeature\(restaurantFeature, barFeature = restaurantFeature\)/);
  assert.match(routes, /req\.headers\['x-jibusales-module'\]/);
  assert.match(routes, /requireModuleFeature\('restaurant\.split_bills', 'bar\.split_bills'\)/);
  assert.match(routes, /requireModuleFeature\('restaurant\.orders', 'bar'\)/);
  assert.match(routes, /orders\/:id\/items\/:itemId\/status.*requireModuleFeature\('restaurant\.orders', 'bar'\)/);
  assert.match(routes, /router\.get\('\/bar\/orders'.*requireModuleFeature\('restaurant\.bar', 'bar'\)/);
  const restaurantPage = await read('../../frontend/src/pages/RestaurantPage.tsx');
  assert.match(restaurantPage, /'split-bills': 'bar\.split_bills'/);
  assert.match(restaurantPage, /allowedTabs = .*'split-bills'/);
  assert.match(restaurantPage, /activeRouteTab === 'split-bills' \? 'orders'/);
  assert.match(api, /X-JibuSales-Module.*bar/);
  const platform = await read('../src/routes/platform.js');
  assert.match(platform, /tenants\.forEach\(\(\{ id \}\) => invalidateFeatureCache\(id\)\)/);
  assert.match(platform, /invalidateFeatureCache\(tenantId\)/);
});

test('chair scheduling serializes concurrent bookings and rejects overlapping time slots', async () => {
  const serviceRoutes = await read('../routes/service.js');
  assert.match(serviceRoutes, /pg_advisory_xact_lock/);
  assert.match(serviceRoutes, /WITH lock AS MATERIALIZED \(SELECT pg_advisory_xact_lock\(hashtext\(\$1\)\)\) SELECT 1 AS locked FROM lock/);
  assert.doesNotMatch(serviceRoutes, /\$queryRawUnsafe\('SELECT pg_advisory_xact_lock/);
  assert.match(serviceRoutes, /start < otherEnd && otherStart < end/);
  assert.match(serviceRoutes, /That chair is already booked during this time/);
  assert.match(serviceRoutes, /salonChairId/);
});

test('pharmacy prescription lines quote the product baseUnit column and waiter HR lookup is permission-gated', async () => {
  const pharmacyRoutes = await read('../routes/pharmacy.js');
  const restaurantRoutes = await read('../routes/restaurant.js');
  assert.match(pharmacyRoutes, /p\."baseUnit" FROM clinic_prescription_items/);
  assert.doesNotMatch(pharmacyRoutes, /p\.baseUnit FROM clinic_prescription_items/);
  assert.match(restaurantRoutes, /router\.get\('\/waiters\/hr-employees'.*requireAnyPermission\(\['canViewRestaurant', 'canCreateRestaurant', 'canEditRestaurant'\]\)/);
  assert.match(restaurantRoutes, /requireAnyPermission\(HR_WAITER_LINK_PERMISSIONS\)/);
});

test('completed appointments snapshot commissions and approved commissions can only be claimed once by payroll', async () => {
  const serviceRoutes = await read('../routes/service.js');
  const payroll = await read('../src/services/payrollService.js');
  assert.match(serviceRoutes, /saveSalonCommission\(appt\)/);
  assert.match(serviceRoutes, /serviceRevenue, commissionType: worker\.commissionType/);
  assert.match(payroll, /status: 'approved'/);
  assert.match(payroll, /status: 'included_in_payroll'/);
  assert.match(payroll, /claimed\.count !== ids\.length/);
  assert.match(payroll, /payrollAdjustment\.createMany/);
});

test('Salon walk-ins use Salon stylist profiles and do not require an HR employee', async () => {
  const serviceRoutes = await read('../routes/service.js');
  const salonRoutes = await read('../routes/salon.js');
  const schema = await read('../prisma/schema.prisma');
  const migration = await read('../src/scripts/ensure-salon-spa-schema.js');
  assert.match(serviceRoutes, /bookingType === 'walk_in' \? 'Walk-in customer'/);
  assert.match(serviceRoutes, /status: bookingType === 'walk_in' \? 'in_progress' : 'scheduled'/);
  assert.match(serviceRoutes, /appointment\.salonStylistId\s*\?/);
  assert.match(schema, /salonStylistId\s+String\?/);
  assert.match(schema, /bookingType\s+String\s+@default\("appointment"\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "salonStylistId" TEXT/);
  assert.match(schema, /salonAssistantId\s+String\?/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "salonAssistantId" TEXT/);
  assert.match(salonRoutes, /const employeeId = String\(req\.body\.employeeId \|\| ''\)\.trim\(\) \|\| null/);
  assert.match(salonRoutes, /canPaySalonCommission/);
});

test('Salon appointments can credit a shampoo assistant independently of the stylist', async () => {
  const serviceRoutes = await read('../routes/service.js');
  const salonRoutes = await read('../routes/salon.js');
  const schema = await read('../prisma/schema.prisma');
  const migration = await read('../src/scripts/ensure-salon-spa-schema.js');
  const salonPage = await read('../../frontend/src/pages/SalonPage.tsx');
  assert.match(serviceRoutes, /salonAssistantId/);
  assert.match(serviceRoutes, /salon_assistant/);
  assert.match(serviceRoutes, /isSalonAssistantRole/);
  assert.match(serviceRoutes, /appointmentId_stylistId/);
  assert.match(schema, /commissions\s+SalonCommission\[\]/);
  assert.match(schema, /@@unique\(\[appointmentId, stylistId\]\)/);
  assert.match(migration, /DROP CONSTRAINT "salon_commissions_appointmentId_key"/);
  assert.match(salonPage, /workerRole/);
  assert.match(salonPage, /Salon assistant/);
});

test('Salon assistants have a dedicated create, view, edit, deactivate, and assignment permission path', async () => {
  const permissions = await read('../src/utils/servicePermissions.js');
  const schema = await read('../prisma/schema.prisma');
  const migration = await read('../src/scripts/ensure-salon-spa-schema.js');
  const salonRoutes = await read('../routes/salon.js');
  const serviceRoutes = await read('../routes/service.js');
  const teamPage = await read('../../frontend/src/pages/SalonStylistsPage.tsx');
  const permissionKeys = ['canViewSalonAssistant', 'canCreateSalonAssistant', 'canEditSalonAssistant', 'canDeactivateSalonAssistant', 'canAssignSalonAssistant'];

  for (const key of permissionKeys) {
    assert.match(permissions, new RegExp(`id: "${key}"`));
    assert.match(schema, new RegExp(`${key}\\s+Boolean\\s+@default\\(false\\)`));
    assert.match(migration, new RegExp(`'${key}'`));
  }
  assert.match(teamPage, /Salon Assistant/);
  assert.match(salonRoutes, /salonRolePermission\(role, 'Create'\)/);
  assert.match(salonRoutes, /salonRolePermission\(technician\.role, 'Edit'\)/);
  assert.match(salonRoutes, /salonRolePermission\(person\.role, 'Deactivate'\)/);
  assert.match(salonRoutes, /visibleTechnicianIds/);
  assert.match(serviceRoutes, /canAssignSalonAssistant/);
});

test('Salon appointment booking links existing customers for authorized users and preserves walk-in entry', async () => {
  const serviceRoutes = await read('../routes/service.js');
  const servicePage = await read('../../frontend/src/pages/ServiceBusinessPage.tsx');
  assert.match(servicePage, /const canLinkCustomers = tab === 'appointments' && hasPermission\('canViewCustomer'\)/);
  assert.match(servicePage, /apiFetch\('\/api\/receivables\/customers\?limit=1000'\)/);
  assert.match(servicePage, /customerId: selected\?\.id \|\| ''/);
  assert.match(servicePage, /customerPhone: selected\?\.phone \|\| previous\.customerPhone/);
  assert.match(servicePage, /bookingType: 'walk_in'/);
  assert.match(servicePage, /JSON\.stringify\(apptForm\)/);
  assert.match(serviceRoutes, /const references = \{ customerId: 'customer'/);
  assert.match(serviceRoutes, /const data = \{ customerId: customerId \|\| null, customerName/);
  assert.match(serviceRoutes, /\['scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'\]\.includes\(status\)/);
  assert.match(servicePage, /updateApptStatus\(a\.id, 'no_show'\)/);
  assert.match(servicePage, /Mark no-show/);
});

test('direct stylist commission payouts are permission checked, idempotent GL postings and excluded from payroll', async () => {
  const salonRoutes = await read('../routes/salon.js');
  const permissions = await read('../src/utils/servicePermissions.js');
  const payroll = await read('../src/services/payrollService.js');
  assert.match(permissions, /id: "canPaySalonCommission"/);
  assert.match(salonRoutes, /requirePermission\('canPaySalonCommission'\)/);
  assert.match(salonRoutes, /canUseTransactionAccountForPayment\(req, cashAccount, cashAccount\.type\)/);
  assert.match(salonRoutes, /sourceType: 'SALON_COMMISSION_DIRECT_PAYOUT'/);
  assert.match(salonRoutes, /debit: commission\.commissionAmount/);
  assert.match(salonRoutes, /credit: commission\.commissionAmount/);
  assert.match(salonRoutes, /status: 'paid_directly'/);
  assert.match(payroll, /status: 'approved'/);
  assert.match(salonRoutes, /ensureSalonCommissionExpenseAccount/);
  assert.match(salonRoutes, /ensureSalonCashLedgerAccount/);
});

test('Salon coordinator can be delegated stylist and chair assignment separately from general appointment editing', async () => {
  const serviceRoutes = await read('../routes/service.js');
  const permissions = await read('../src/utils/servicePermissions.js');
  const frontendPermissions = await read('../../frontend/src/lib/servicePermissions.ts');
  for (const key of ['canAssignSalonStylist', 'canAssignSalonChair']) {
    assert.match(permissions, new RegExp(`id: "${key}"`));
    assert.match(frontendPermissions, new RegExp(`id: "${key}"`));
  }
  assert.match(serviceRoutes, /appointments\/:id\/salon-assignment/);
  assert.match(serviceRoutes, /You do not have permission to assign a Salon stylist/);
  assert.match(serviceRoutes, /You do not have permission to assign a Salon chair/);
  assert.match(serviceRoutes, /validateChairSlot\(tx, \{ tenantId: tenant, chairId/);
});

test('Salon team schedules query the bootstrapped time-off table and stay usable on mobile without refresh controls', async () => {
  const schema = await read('../prisma/schema.prisma');
  const runtimeSchema = await read('../src/scripts/ensure-salon-advanced-schema.js');
  const salonRoutes = await read('../routes/salon.js');
  const schedulePage = await read('../../frontend/src/pages/SalonAdvancedPage.tsx');
  const salonPages = await Promise.all([
    read('../../frontend/src/pages/SalonAdvancedPage.tsx'),
    read('../../frontend/src/pages/SalonPage.tsx'),
    read('../../frontend/src/pages/SalonStylistsPage.tsx'),
  ]);
  assert.match(runtimeSchema, /CREATE TABLE IF NOT EXISTS salon_time_offs/);
  assert.match(schema, /model SalonTimeOff\s*\{[\s\S]*?@@map\("salon_time_offs"\)/);
  assert.match(salonRoutes, /prisma\.salonTimeOff\.findMany/);
  assert.match(schedulePage, /filter\(\(person: Stylist\) => person\.isActive !== false\)/);
  assert.match(schedulePage, /setScheduleError\(message\)/);
  assert.match(schedulePage, /md:hidden/);
  assert.ok(salonPages.every(page => !page.includes('RefreshCw')));
});
