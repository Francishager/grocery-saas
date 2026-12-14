import crypto from 'crypto';
import { ProxyAgent } from 'undici';

export function relworxApiUrl(path) {
  const baseUrl = String(process.env.RELWORX_BASE_URL || 'https://payments.relworx.com/api').replace(/\/$/, '');
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('Payment provider API URL must use HTTPS');
  return `${baseUrl}${path}`;
}

export function getFixieProxyUrl() {
  const proxyUrl = String(
    process.env.FIXIE_URL || process.env.FIXIE_PROXY_URL || process.env.RELWORX_PROXY_URL || ''
  ).trim();
  if (!proxyUrl) return null;
  try {
    const parsed = new URL(proxyUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return proxyUrl;
  } catch {
    return null;
  }
}

let fixieDispatcher = null;

export function getFixieDispatcher() {
  const proxyUrl = getFixieProxyUrl();
  if (!proxyUrl) return null;
  if (!fixieDispatcher) fixieDispatcher = new ProxyAgent(proxyUrl);
  return fixieDispatcher;
}

export function normalizeMsisdn(msisdn) {
  const raw = String(msisdn || '').trim().replace(/\s+/g, '');

  if (!raw) throw new Error('Phone number is required');
  if (raw.startsWith('+')) return raw;
  if (raw.startsWith('256')) return `+${raw}`;
  if (raw.startsWith('0')) return `+256${raw.slice(1)}`;
  return `+${raw}`;
}

export function buildBillingPaymentRequest({ amount, msisdn, networkProvider, tenantId }) {
  const normalizedAmount = Number(amount || 0);
  const provider = String(networkProvider || 'MTN').toUpperCase();

  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    throw new Error('Valid billing amount is required');
  }

  return {
    tenantId: String(tenantId || 'unknown'),
    amount: normalizedAmount,
    msisdn: normalizeMsisdn(msisdn),
    networkProvider: provider,
    reference: `BILL_${String(tenantId || 'TENANT').replace(/[^A-Z0-9]/gi, '').slice(0, 12).toUpperCase()}_${Date.now().toString(36).toUpperCase()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    currency: 'UGX',
    description: `JibuSales subscription billing for tenant ${tenantId || 'tenant'}`,
  };
}

export function getBillingGatewaySummary() {
  const payoutSummary = getBillingPayoutGatewaySummary();
  const configured = Boolean(payoutSummary.configured && process.env.RELWORX_WEBHOOK_KEY && process.env.RELWORX_WEBHOOK_URL);
  return {
    configured,
    provider: 'relworx',
    mode: configured ? 'live' : 'unconfigured',
    accountNo: process.env.RELWORX_ACCOUNT_NO || null,
    missing: [
      ...(!process.env.RELWORX_API_KEY ? ['RELWORX_API_KEY'] : []),
      ...(!process.env.RELWORX_ACCOUNT_NO ? ['RELWORX_ACCOUNT_NO'] : []),
      ...(!process.env.RELWORX_WEBHOOK_KEY ? ['RELWORX_WEBHOOK_KEY'] : []),
      ...(!process.env.RELWORX_WEBHOOK_URL ? ['RELWORX_WEBHOOK_URL'] : []),
      ...(!getFixieProxyUrl() ? ['FIXIE_URL'] : []),
    ],
  };
}

export function getBillingPayoutGatewaySummary() {
  const configured = Boolean(process.env.RELWORX_API_KEY && process.env.RELWORX_ACCOUNT_NO && getFixieProxyUrl());
  return {
    configured,
    provider: 'relworx',
    mode: configured ? 'live' : 'unconfigured',
    accountNo: process.env.RELWORX_ACCOUNT_NO || null,
    missing: [
      ...(!process.env.RELWORX_API_KEY ? ['RELWORX_API_KEY'] : []),
      ...(!process.env.RELWORX_ACCOUNT_NO ? ['RELWORX_ACCOUNT_NO'] : []),
      ...(!getFixieProxyUrl() ? ['FIXIE_URL'] : []),
    ],
  };
}

export function normalizeRelworxStatus(value) {
  const status = String(value || '').trim().toLowerCase();

  if (['completed', 'successful', 'success', 'approved', 'paid'].includes(status)) return 'COMPLETED';
  if (['failed', 'rejected', 'cancelled', 'declined', 'error'].includes(status)) return 'FAILED';
  if (['pending', 'processing', 'in_progress', 'in-progress'].includes(status)) return 'PENDING';
  return 'PENDING';
}

export function parseRelworxSignatureHeader(signatureHeader) {
  if (!signatureHeader) return { timestamp: null, signature: null };

  return signatureHeader.split(',').reduce((acc, part) => {
    const [key, value] = part.split('=');
    if (!key || value === undefined) return acc;

    if (key.trim() === 't') acc.timestamp = value.trim();
    if (key.trim() === 'v') acc.signature = value.trim();
    return acc;
  }, { timestamp: null, signature: null });
}

export function verifyRelworxWebhookSignature(signatureHeader, payload, webhookUrl = process.env.RELWORX_WEBHOOK_URL || `${process.env.BASE_URL || 'http://localhost:3000'}/api/tenants/billing-reminder/relworx/webhook`) {
  const webhookKey = process.env.RELWORX_WEBHOOK_KEY;
  if (!webhookKey || !signatureHeader) return false;

  const { timestamp, signature } = parseRelworxSignatureHeader(signatureHeader);
  if (!timestamp || !signature) return false;
  const timestampNumber = Number(timestamp);
  if (!Number.isInteger(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 24 * 60 * 60) return false;

  const params = {
    customer_reference: payload?.customer_reference,
    internal_reference: payload?.internal_reference,
    status: payload?.status || payload?.request_status || payload?.payment_status,
  };

  const sortedEntries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b));

  const signedData = sortedEntries.reduce((acc, [key, value]) => `${acc}${key}${value}`, `${webhookUrl}${timestamp}`);
  const expectedSignature = crypto.createHmac('sha256', webhookKey).update(signedData).digest('hex');
  const expected = Buffer.from(expectedSignature, 'hex');
  const received = Buffer.from(signature, 'hex');
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

export async function processTenantBillingPayment({ amount, msisdn, networkProvider, tenantId, tenantName }) {
  const payload = buildBillingPaymentRequest({
    amount,
    msisdn,
    networkProvider,
    tenantId,
  });

  const summary = getBillingGatewaySummary();

  if (!summary.configured) throw new Error(`Mobile money checkout is not configured (${summary.missing.join(', ')} missing)`);

  const response = await fetch(relworxApiUrl('/mobile-money/request-payment'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RELWORX_API_KEY}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      account_no: summary.accountNo,
      reference: payload.reference,
      msisdn: payload.msisdn,
      currency: payload.currency,
      amount: Number(payload.amount),
      description: payload.description,
    }),
    dispatcher: getFixieDispatcher(),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || data?.success !== true || !data?.internal_reference) {
    const errorText = data?.message || data?.error || 'Mobile money payment request failed';
    throw new Error(errorText);
  }

  return {
    provider: 'relworx',
    mode: 'live',
    configured: true,
    paymentId: String(data.internal_reference),
    reference: payload.reference,
    amount: payload.amount,
    currency: payload.currency,
    networkProvider: payload.networkProvider,
    msisdn: payload.msisdn,
    status: 'PENDING',
    message: data?.message || 'Mobile money payment request initiated successfully.',
    rawResponse: data,
    tenantName: tenantName || tenantId || 'tenant',
    createdAt: new Date().toISOString(),
  };
}

export async function getMobileMoneyWalletBalance(currency = 'UGX') {
  const summary = getBillingPayoutGatewaySummary();
  if (!summary.configured) throw new Error(`Mobile money payouts are not configured (${summary.missing.join(', ')} missing)`);
  const url = new URL(relworxApiUrl('/mobile-money/check-wallet-balance'));
  url.searchParams.set('account_no', String(summary.accountNo));
  url.searchParams.set('currency', String(currency || 'UGX').toUpperCase());
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${process.env.RELWORX_API_KEY}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    dispatcher: getFixieDispatcher(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success !== true) {
    throw new Error(data?.message || data?.error || 'Could not retrieve mobile money wallet balance');
  }
  return { balance: Number(data?.balance ?? 0), currency: String(currency || 'UGX').toUpperCase(), raw: data };
}

export async function sendMobileMoneyPayment({ amount, msisdn, currency = 'UGX', reference, description }) {
  const summary = getBillingPayoutGatewaySummary();
  if (!summary.configured) throw new Error('Mobile money payments are not configured');
  const normalizedAmount = Number(amount || 0);
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) throw new Error('A valid payout amount is required');
  const normalizedReference = String(reference || '').trim();
  if (normalizedReference.length < 8 || normalizedReference.length > 36) throw new Error('Payout reference must be 8-36 characters');

  const response = await fetch(relworxApiUrl('/mobile-money/send-payment'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RELWORX_API_KEY}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      account_no: summary.accountNo,
      reference: normalizedReference,
      msisdn: normalizeMsisdn(msisdn),
      currency: String(currency || 'UGX').toUpperCase(),
      amount: normalizedAmount,
      description: String(description || 'JibuSales payout').slice(0, 200),
    }),
    dispatcher: getFixieDispatcher(),
  });

  const data = await response.json().catch(() => ({}));
  if (response.status >= 400 && response.status < 500 || response.ok && data?.success === false) {
    const error = new Error(data?.message || data?.error || 'Relworx rejected the payout request');
    error.definitivePayoutFailure = true;
    throw error;
  }
  if (!response.ok || data?.success !== true || !data?.internal_reference) {
    const error = new Error(data?.message || data?.error || 'Relworx response did not confirm whether the payout was accepted');
    error.uncertainPayoutOutcome = true;
    throw error;
  }

  return {
    provider: 'relworx',
    internalReference: String(data.internal_reference),
    reference: normalizedReference,
    amount: normalizedAmount,
    currency: String(currency || 'UGX').toUpperCase(),
    msisdn: normalizeMsisdn(msisdn),
    status: 'PENDING',
    message: data?.message || 'Mobile money payout initiated successfully.',
    rawResponse: data,
  };
}

export async function findRelworxPayoutByReference(reference) {
  const summary = getBillingPayoutGatewaySummary();
  if (!summary.configured) throw new Error(`Mobile money payouts are not configured (${summary.missing.join(', ')} missing)`);
  const url = new URL(relworxApiUrl('/payment-requests/transactions'));
  url.searchParams.set('account_no', String(summary.accountNo));
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${process.env.RELWORX_API_KEY}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    dispatcher: getFixieDispatcher(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success !== true) {
    throw new Error(data?.message || data?.error || 'Could not reconcile payout with Relworx transaction history');
  }
  const matches = (Array.isArray(data.transactions) ? data.transactions : []).filter(transaction =>
    String(transaction?.customer_reference || '') === String(reference)
    && String(transaction?.transaction_type || '').toLowerCase() === 'payout'
  );
  return matches.length === 1 ? matches[0] : null;
}

export async function getRelworxRequestStatus(internalReference) {
  if (!process.env.RELWORX_API_KEY || !process.env.RELWORX_ACCOUNT_NO) throw new Error('Mobile money payments are not configured');
  const url = new URL(relworxApiUrl('/mobile-money/check-request-status'));
  url.searchParams.set('internal_reference', String(internalReference));
  url.searchParams.set('account_no', String(process.env.RELWORX_ACCOUNT_NO));
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${process.env.RELWORX_API_KEY}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    dispatcher: getFixieDispatcher(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success !== true) {
    throw new Error(data?.message || data?.error || 'Could not verify mobile money payment status');
  }
  return data;
}
