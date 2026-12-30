import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { withPostgresAdvisoryLock } from '../utils/postgresAdvisoryLock.js';
import { runSchemaGroup } from '../utils/runtimeSchemaBootstrap.js';

const requiredScripts = [
  'ensure-user-security-schema.js',
  'ensure-user-permission-columns.js',
  'ensure-sale-tax-schema.js',
  'ensure-branch-attendance-schema.js',
  'ensure-trash-schema.js',
  'ensure-tenant-cash-account-schema.js',
  'ensure-property-management-feature.js',
  'ensure-property-tenancy-alternate-phone-schema.js',
  'ensure-property-rent-rate-history-schema.js',
  'ensure-property-rent-promises-schema.js',
  'ensure-property-tenant-notes-schema.js',
  'ensure-payment-permissions-and-rent-mobile-schema.js',
  'ensure-customer-credit-applications-schema.js',
  'ensure-customer-wallet-schema.js',
  'ensure-receivable-source-links-schema.js',
  'ensure-pos-sale-customer-link.js',
  'ensure-credit-note-settlement-schema.js',
  'ensure-customer-payment-creator-schema.js',
  'ensure-customer-alternate-phone-schema.js',
  'ensure-user-theme-schema.js',
  'ensure-fractional-product-stock-schema.js',
  'ensure-inventory-line-unit-snapshots-schema.js',
  'ensure-fuel-stock-schema.js',
  'ensure-fuel-subledger-schema.js',
  'ensure-fuel-fleet-maintenance-schema.js',
  'ensure-advisor-daily-tip-content-schema.js',
  'ensure-salon-spa-schema.js',
  'ensure-salon-advanced-schema.js',
  'ensure-tenant-memberships-schema.js',
  'ensure-shared-subscription-schema.js',
  'ensure-tenant-contact-email-nonunique.js',
  'ensure-bar-feature.js',
  'ensure-waiter-order-attribution-schema.js',
  'ensure-waiter-cash-account-schema.js',
  'ensure-waiter-user-link-schema.js',
  'ensure-user-system-flag.js',
  'ensure-server-lifecycle-permissions.js',
  'ensure-clinic-pharmacy-schema.js',
  'ensure-financial-services-schema.js',
  'ensure-financial-services-granular-permissions.js',
  'ensure-business-messaging-schema.js',
  'ensure-jibu-network-schema.js',
  'ensure-financial-year-close-schema.js',
  'ensure-working-hours-schema.js',
  'ensure-accounting-cutover-schema.js',
  'ensure-stock-transfer-schema.js',
  'ensure-subscription-payment-refunds-schema.js',
  'ensure-audit-subject-branch-schema.js',
  'ensure-business-type-categories-schema.js',
  'ensure-granular-sales-report-permissions-schema.js',
  'ensure-unified-chat-schema.js',
  'ensure-sales-quotations-schema.js',
  'ensure-customer-profile-permissions-schema.js',
  'ensure-receipt-print-permission-schema.js',
  'ensure-order-adjust-permission-schema.js',
  'ensure-restaurant-menu-schema.js',
  'ensure-restaurant-table-guests-schema.js',
  'ensure-waiter-table-permission-schema.js',
  'ensure-customer-credit-limits-feature.js',
  'ensure-rental-crm-schema.js',
  'ensure-subscription-payment-requests-schema.js',
  'ensure-billing-withdrawals-schema.js',
  'ensure-subscription-payment-failure-reason.js',
  'ensure-user-security-scope.js',
  'ensure-adhoc-items-schema.js',
  'ensure-tenant-country-schema.js',
  'ensure-tax-components-schema.js',
  'ensure-promotions-schema.js',
  'ensure-tenant-readonly-period-schema.js',
  'ensure-property-maintenance-schema.js',
  'ensure-email-marketing-permissions-schema.js',
  'ensure-customer-groups-schema.js',
  'ensure-customer-email-consent-schema.js',
  'ensure-bar-promotion-flex-schema.js',
  'ensure-rate-limit-buckets-schema.js',
  'ensure-user-two-factor-schema.js',
  'ensure-transaction-accounts-limit-schema.js',
  'ensure-business-profile-schema.js',
  'ensure-trading-hours-schema.js',
  'ensure-transaction-quota-schema.js',
  'ensure-jibusales-pay-schema.js',
  'ensure-sms-orchestrator-schema.js',
  'ensure-sms-permissions.js',
  'ensure-agriculture-schema.js',
  'ensure-education-schema.js',
];

const optionalScripts = [
  'ensure-storehouse-schema.js',
  'ensure-rental-runtime-schema.js',
  'ensure-rental-mixed-booking-schema.js',
  'ensure-rental-historical-entry-schema.js',
  'ensure-rental-credit-notes-schema.js',
  'ensure-rental-credit-note-permissions-schema.js',
  'ensure-rental-cancellation-schema.js',
];

function runScript(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`src/scripts/${script}`], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) return resolve();
      const error = new Error(`${script} exited with ${signal ? `signal ${signal}` : `status ${code}`}`);
      error.exitCode = code || 1;
      reject(error);
    });
  });
}

await withPostgresAdvisoryLock({
  key: 73110402,
  wait: true,
  task: async ({ client }) => {
    console.log('Acquired exclusive runtime schema preparation lock.');
    const runGroup = (scripts, optional = false) => runSchemaGroup({
      client,
      scripts,
      optional,
      runScript,
      readScript: async (script) => {
        const contents = await readFile(new URL(`./${script}`, import.meta.url));
        if (script !== 'ensure-user-permission-columns.js') return contents;
        const schema = await readFile(new URL('../../prisma/schema.prisma', import.meta.url));
        return Buffer.concat([contents, schema]);
      },
    });
    await runGroup(requiredScripts);
    await runGroup(optionalScripts, true);
  },
});
