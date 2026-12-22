import crypto from 'crypto';
import {
  getFixieDispatcher,
  normalizeMsisdn,
  normalizeRelworxStatus,
  parseRelworxSignatureHeader,
} from '../../paymentGateway.js';

// Relworx merchant adapter — mobile money collection (MTN MoMo / Airtel Money)
// and wallet payouts. Merchant credentials live on the MerchantPaymentAccount:
//   credentials.apiKey      — Relworx API key for the merchant account
//   credentials.accountNo   — Relworx account number that receives funds
//   credentials.webhookKey  — webhook signing key (falls back to RELWORX_WEBHOOK_KEY env)
//   credentials.baseUrl     — optional API base override (defaults to env/prod)
// Platform-level env credentials (RELWORX_API_KEY/RELWORX_ACCOUNT_NO) are used
// only when the account has no credentials of its own.

function apiUrl(path, credentials = {}) {
  const base = String(credentials.baseUrl || process.env.RELWORX_BASE_URL || 'https://payments.relworx.com/api').replace(/\/$/, '');
  const parsed = new URL(base);
  if (parsed.protocol !== 'https:') throw new Error('Payment provider API URL must use HTTPS');
  return `${base}${path}`;
}

function credentialsFor(account = {}) {
  const stored = account.credentials && typeof account.credentials === 'object' ? account.credentials : {};
  const plain = stored.data ? {} : stored; // already-decrypted object expected from orchestrator
  return {
    apiKey: plain.apiKey || process.env.RELWORX_API_KEY || null,
    accountNo: plain.accountNo || process.env.RELWORX_ACCOUNT_NO || null,
    webhookKey: plain.webhookKey || plain.webhookSecret || process.env.RELWORX_WEBHOOK_KEY || null,
    baseUrl: plain.baseUrl || null,
  };
}

async function relworxFetch(path, { method = 'GET', body, credentials } = {}) {
  const { apiKey } = credentialsFor(credentials);
  if (!apiKey) throw new Error('Relworx API key is not configured for this payment account');
  const response = await fetch(apiUrl(path, credentials), {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.relworx.v2',
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    dispatcher: getFixieDispatcher(),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

const STATUS_MAP = {
  COMPLETED: 'SUCCESSFUL',
  FAILED: 'FAILED',
  PENDING: 'PENDING',
};

export const relworxAdapter = {
  key: 'relworx',
  name: 'Relworx',
  supportedMethods: ['mobile_money'],
  supportedChannels: ['ussd_push'],
  supportedCountries: ['UG'],
  supportedCurrencies: ['UGX'],

  capabilities() {
    return {
      methods: ['mobile_money'],
      channels: ['ussd_push'],
      countries: ['UG'],
      currencies: ['UGX'],
      refunds: false,
      settlements: false,
      qr: false,
      terminals: false,
      softpos: false,
      payouts: true,
      walletBalance: true,
    };
  },

  isConfigured(account) {
    const creds = credentialsFor(account);
    return Boolean(creds.apiKey && creds.accountNo);
  },

  validateCredentials({ account, credentials } = {}) {
    const creds = credentialsFor({ ...(account || {}), credentials });
    return { valid: Boolean(creds.apiKey && creds.accountNo), configured: Boolean(creds.apiKey), missing: [
      ...(!creds.apiKey ? ['apiKey'] : []),
      ...(!creds.accountNo ? ['accountNo'] : []),
    ] };
  },

  async initiate({ payment, account, credentials }) {
    const creds = credentialsFor({ ...(account || {}), credentials });
    if (!creds.apiKey || !creds.accountNo) {
      throw new Error('Relworx account is not fully configured (apiKey and accountNo required)');
    }
    const amount = Number(payment.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('A valid payment amount is required');
    const msisdn = normalizeMsisdn(payment.msisdn || payment.customerPhone);
    if (!payment.reference) throw new Error('Payment reference is required');

    const { ok, data } = await relworxFetch('/mobile-money/request-payment', {
      method: 'POST',
      credentials: creds,
      body: {
        account_no: creds.accountNo,
        reference: payment.reference,
        msisdn,
        currency: String(payment.currency || 'UGX').toUpperCase(),
        amount,
        description: String(payment.description || `JibuSales payment ${payment.reference}`).slice(0, 200),
      },
    });

    if (!ok || data?.success !== true || !data?.internal_reference) {
      throw new Error(data?.message || data?.error || 'Mobile money payment request failed');
    }

    return {
      status: 'PENDING',
      providerPaymentId: String(data.internal_reference),
      providerRef: payment.reference,
      raw: data,
    };
  },

  async getStatus({ payment, account, credentials }) {
    const creds = credentialsFor({ ...(account || {}), credentials });
    // Payouts are reconciled through the merchant transaction history — the
    // request-status endpoint only covers collection requests.
    if (payment?.railType === 'payout') {
      const url = new URL(apiUrl('/payment-requests/transactions', creds));
      url.searchParams.set('account_no', String(creds.accountNo || ''));
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${creds.apiKey}`,
          Accept: 'application/vnd.relworx.v2',
          'Content-Type': 'application/json',
        },
        dispatcher: getFixieDispatcher(),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.success !== true) {
        throw new Error(data?.message || data?.error || 'Could not verify payout status');
      }
      const transactions = Array.isArray(data?.transactions) ? data.transactions : [];
      const match = transactions.find((t) =>
        String(t?.customer_reference || '') === String(payment.providerRef || payment.reference)
        && String(t?.transaction_type || '').toLowerCase() === 'payout'
      ) || (payment.providerPaymentId
        ? transactions.find((t) => String(t?.internal_reference || t?.id || '') === String(payment.providerPaymentId))
        : null);
      if (!match) return { status: payment.status, raw: data };
      const normalized = normalizeRelworxStatus(match?.status || match?.request_status || match?.payment_status || match?.transaction_status);
      return {
        status: STATUS_MAP[normalized] || 'PENDING',
        feeAmount: match?.charge != null ? Number(match.charge) : null,
        raw: match,
      };
    }
    const providerPaymentId = payment.providerPaymentId || payment.providerRef;
    if (!providerPaymentId) return { status: payment.status, raw: null };
    const url = new URL(apiUrl('/mobile-money/check-request-status', creds));
    url.searchParams.set('internal_reference', String(providerPaymentId));
    url.searchParams.set('account_no', String(creds.accountNo || ''));
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        Accept: 'application/vnd.relworx.v2',
        'Content-Type': 'application/json',
      },
      dispatcher: getFixieDispatcher(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success !== true) {
      throw new Error(data?.message || data?.error || 'Could not verify mobile money payment status');
    }
    const normalized = normalizeRelworxStatus(data?.status || data?.request_status || data?.payment_status);
    return {
      status: STATUS_MAP[normalized] || 'PENDING',
      feeAmount: data?.charge != null ? Number(data.charge) : null,
      raw: data,
    };
  },

  async cancel() {
    return { supported: false };
  },

  async refund() {
    return { supported: false };
  },

  // Disburse funds from the merchant wallet to a customer MSISDN.
  async payout({ payment, account, credentials }) {
    const creds = credentialsFor({ ...(account || {}), credentials });
    if (!creds.apiKey || !creds.accountNo) {
      throw new Error('Relworx account is not fully configured (apiKey and accountNo required)');
    }
    const amount = Number(payment.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('A valid payout amount is required');
    const msisdn = normalizeMsisdn(payment.msisdn || payment.customerPhone);
    const reference = String(payment.providerRef || payment.reference || '').slice(0, 36);
    if (reference.length < 8) throw new Error('Payout reference must be 8-36 characters');

    const { ok, status: httpStatus, data } = await relworxFetch('/mobile-money/send-payment', {
      method: 'POST',
      credentials: creds,
      body: {
        account_no: creds.accountNo,
        reference,
        msisdn,
        currency: String(payment.currency || 'UGX').toUpperCase(),
        amount,
        description: String(payment.description || `JibuSales payout ${payment.reference}`).slice(0, 200),
      },
    });

    if (!ok || data?.success !== true || !data?.internal_reference) {
      const error = new Error(data?.message || data?.error || 'Mobile money payout request failed');
      error.definitivePayoutFailure = httpStatus >= 400 && httpStatus < 500;
      throw error;
    }

    return {
      status: 'PENDING',
      providerPaymentId: String(data.internal_reference),
      providerRef: reference,
      feeAmount: data?.charge != null ? Number(data.charge) : null,
      raw: data,
    };
  },

  // Live float/wallet balance on the merchant account — used to guard payouts.
  async getWalletBalance({ account, credentials, currency = 'UGX' } = {}) {
    const creds = credentialsFor({ ...(account || {}), credentials });
    if (!creds.apiKey || !creds.accountNo) {
      throw new Error('Relworx account is not fully configured (apiKey and accountNo required)');
    }
    const url = new URL(apiUrl('/mobile-money/check-wallet-balance', creds));
    url.searchParams.set('account_no', String(creds.accountNo));
    url.searchParams.set('currency', String(currency || 'UGX').toUpperCase());
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        Accept: 'application/vnd.relworx.v2',
        'Content-Type': 'application/json',
      },
      dispatcher: getFixieDispatcher(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success !== true) {
      throw new Error(data?.message || data?.error || 'Could not retrieve wallet balance');
    }
    return { balance: Number(data?.balance ?? 0), currency: String(currency || 'UGX').toUpperCase(), raw: data };
  },

  verifyWebhook({ payload, credentials, webhookUrl }) {
    const creds = credentialsFor(credentials ? { credentials } : {});
    const key = creds.webhookKey;
    if (!key) return { valid: false, reason: 'missing_webhook_key', events: [] };

    const signatureHeader = payload?.__headers?.['x-relworx-signature'] || payload?.__headers?.['x-signature'] || null;
    const { timestamp, signature } = parseRelworxSignatureHeader(signatureHeader);
    if (!timestamp || !signature) return { valid: false, reason: 'missing_signature', events: [] };
    const timestampNumber = Number(timestamp);
    if (!Number.isInteger(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 24 * 60 * 60) {
      return { valid: false, reason: 'stale_timestamp', events: [] };
    }

    const signedPayload = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
    const params = {
      customer_reference: signedPayload?.customer_reference,
      internal_reference: signedPayload?.internal_reference,
      status: signedPayload?.status || signedPayload?.request_status || signedPayload?.payment_status,
    };
    const sortedEntries = Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null)
      .sort(([a], [b]) => a.localeCompare(b));
    const signedData = sortedEntries.reduce((acc, [key, value]) => `${acc}${key}${value}`, `${webhookUrl || ''}${timestamp}`);
    const expected = crypto.createHmac('sha256', key).update(signedData).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    const receivedBuf = Buffer.from(String(signature), 'hex');
    const valid = expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);
    if (!valid) return { valid: false, reason: 'bad_signature', events: [] };

    const body = signedPayload;
    const statusRaw = normalizeRelworxStatus(body?.status || body?.request_status || body?.payment_status);
    const status = STATUS_MAP[statusRaw] || null;
    if (!status) return { valid: true, events: [] };

    return {
      valid: true,
      events: [{
        providerEventId: body?.event_id || body?.id || body?.webhook_id || null,
        reference: body?.customer_reference || body?.reference || null,
        providerPaymentId: body?.internal_reference ? String(body.internal_reference) : null,
        status,
        feeAmount: body?.charge != null ? Number(body.charge) : null,
        raw: body,
      }],
    };
  },
};
