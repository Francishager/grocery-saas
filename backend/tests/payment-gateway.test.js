import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  normalizeMsisdn,
  buildBillingPaymentRequest,
  getBillingGatewaySummary,
  getBillingPayoutGatewaySummary,
  normalizeRelworxStatus,
  verifyRelworxWebhookSignature,
  processTenantBillingPayment,
  sendMobileMoneyPayment,
} from '../src/services/paymentGateway.js';

test('normalizeMsisdn converts local Ugandan numbers into E.164 format', () => {
  assert.equal(normalizeMsisdn('0771234567'), '+256771234567');
  assert.equal(normalizeMsisdn('+256771234567'), '+256771234567');
});

test('buildBillingPaymentRequest returns a provider-ready reference and amount', () => {
  const request = buildBillingPaymentRequest({
    amount: 250000,
    msisdn: '0771234567',
    networkProvider: 'MTN',
    tenantId: 'tenant-123',
  });

  assert.equal(request.amount, 250000);
  assert.equal(request.msisdn, '+256771234567');
  assert.equal(request.networkProvider, 'MTN');
  assert.match(request.reference, /^BILL_/);
});

test('Relworx is the selected provider but fails closed unless gateway, webhook and Fixie secrets are configured', () => {
  const names = ['RELWORX_API_KEY', 'RELWORX_ACCOUNT_NO', 'RELWORX_WEBHOOK_KEY', 'RELWORX_WEBHOOK_URL', 'FIXIE_URL', 'FIXIE_PROXY_URL'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  const summary = getBillingGatewaySummary();
  for (const [name, value] of Object.entries(previous)) value === undefined ? delete process.env[name] : process.env[name] = value;

  assert.equal(summary.configured, false);
  assert.equal(summary.provider, 'relworx');
  assert.equal(summary.mode, 'unconfigured');
  assert.deepEqual(summary.missing.sort(), ['FIXIE_URL', 'RELWORX_ACCOUNT_NO', 'RELWORX_API_KEY', 'RELWORX_WEBHOOK_KEY', 'RELWORX_WEBHOOK_URL'].sort());
});

test('outbound payouts require the Relworx API, account and Fixie, not collection webhook secrets', () => {
  const names = ['RELWORX_API_KEY', 'RELWORX_ACCOUNT_NO', 'RELWORX_WEBHOOK_KEY', 'RELWORX_WEBHOOK_URL', 'FIXIE_URL', 'FIXIE_PROXY_URL'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  process.env.RELWORX_API_KEY = 'test-api-key';
  process.env.RELWORX_ACCOUNT_NO = 'RELTEST123';
  process.env.FIXIE_URL = 'http://user:pass@proxy.example:80';
  delete process.env.RELWORX_WEBHOOK_KEY;
  delete process.env.RELWORX_WEBHOOK_URL;
  const payout = getBillingPayoutGatewaySummary();
  const collection = getBillingGatewaySummary();
  for (const [name, value] of Object.entries(previous)) value === undefined ? delete process.env[name] : process.env[name] = value;

  assert.equal(payout.configured, true);
  assert.deepEqual(payout.missing, []);
  assert.equal(collection.configured, false);
  assert.ok(collection.missing.includes('RELWORX_WEBHOOK_KEY'));
});

test('outbound Relworx payout can be initiated without collection webhook configuration', async () => {
  const names = ['RELWORX_API_KEY', 'RELWORX_ACCOUNT_NO', 'RELWORX_WEBHOOK_KEY', 'RELWORX_WEBHOOK_URL', 'FIXIE_URL', 'FIXIE_PROXY_URL', 'RELWORX_BASE_URL'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  process.env.RELWORX_API_KEY = 'test-api-key';
  process.env.RELWORX_ACCOUNT_NO = 'RELTEST123';
  process.env.FIXIE_URL = 'http://user:pass@proxy.example:80';
  process.env.RELWORX_BASE_URL = 'https://payments.example/api';
  delete process.env.RELWORX_WEBHOOK_KEY;
  delete process.env.RELWORX_WEBHOOK_URL;
  let sentBody;
  globalThis.fetch = async (_url, options) => {
    sentBody = JSON.parse(options.body);
    return Response.json({ success: true, internal_reference: 'relworx-int-1' });
  };
  try {
    const payout = await sendMobileMoneyPayment({ amount: 5000, msisdn: '+256700000000', currency: 'UGX', reference: 'WDR_1234567890' });
    assert.equal(payout.internalReference, 'relworx-int-1');
    assert.equal(sentBody.account_no, 'RELTEST123');
    assert.equal(sentBody.reference, 'WDR_1234567890');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(previous)) value === undefined ? delete process.env[name] : process.env[name] = value;
  }
});

test('an unconfigured Relworx request is rejected instead of simulated as a completed payment', async () => {
  const names = ['RELWORX_API_KEY', 'RELWORX_ACCOUNT_NO', 'RELWORX_WEBHOOK_KEY', 'RELWORX_WEBHOOK_URL', 'FIXIE_URL', 'FIXIE_PROXY_URL'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  await assert.rejects(processTenantBillingPayment({ amount: 250000, msisdn: '0771234567', networkProvider: 'MTN', tenantId: 'tenant-1' }), /not configured/);
  for (const [name, value] of Object.entries(previous)) value === undefined ? delete process.env[name] : process.env[name] = value;
});

test('normalizeRelworxStatus maps provider values to the tenant billing state', () => {
  assert.equal(normalizeRelworxStatus('successful'), 'COMPLETED');
  assert.equal(normalizeRelworxStatus('failed'), 'FAILED');
  assert.equal(normalizeRelworxStatus('pending'), 'PENDING');
});

test('verifyRelworxWebhookSignature accepts a valid signed payload', () => {
  const webhookUrl = 'https://example.test/api/tenants/billing-reminder/relworx/webhook';
  const payload = {
    customer_reference: 'BILL_TENANT_123',
    internal_reference: 'INT_123',
    status: 'completed',
  };

  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = {
    customer_reference: payload.customer_reference,
    internal_reference: payload.internal_reference,
    status: payload.status,
  };

  const sortedEntries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b));

  const signedData = sortedEntries.reduce((acc, [key, value]) => `${acc}${key}${value}`, `${webhookUrl}${timestamp}`);
  const signature = crypto.createHmac('sha256', 'test-webhook-key').update(signedData).digest('hex');

  process.env.RELWORX_WEBHOOK_KEY = 'test-webhook-key';
  const valid = verifyRelworxWebhookSignature(`t=${timestamp},v=${signature}`, payload, webhookUrl);

  assert.equal(valid, true);
});

test('verifyRelworxWebhookSignature rejects missing authentication configuration and signatures', () => {
  const previous = process.env.RELWORX_WEBHOOK_KEY;
  delete process.env.RELWORX_WEBHOOK_KEY;
  assert.equal(verifyRelworxWebhookSignature(null, {}), false);
  process.env.RELWORX_WEBHOOK_KEY = previous || 'test-webhook-key';
  assert.equal(verifyRelworxWebhookSignature(null, {}), false);
  if (previous === undefined) delete process.env.RELWORX_WEBHOOK_KEY;
  else process.env.RELWORX_WEBHOOK_KEY = previous;
});
