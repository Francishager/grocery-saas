import crypto from 'crypto';

// Paystack adapter — card, mobile money and bank-transfer checkout for the
// markets Paystack supports. Merchant credentials live on the
// MerchantPaymentAccount: credentials.secretKey / publicKey / webhookSecret.
// Platform env fallbacks are only used for JibuSales' own platform account.

const tokenCache = new Map();

function baseUrl(credentials = {}) {
  const configured = credentials.baseUrl || process.env.PAYSTACK_BASE_URL;
  return String(configured || 'https://api.paystack.co').replace(/\/$/, '');
}

function credentialsFor(input = {}) {
  const account = input.account || {};
  const stored = account.credentials && typeof account.credentials === 'object' ? account.credentials : {};
  const plain = stored.data ? {} : stored;
  const direct = input.credentials && typeof input.credentials === 'object' && !input.credentials.enc ? input.credentials : {};
  const merged = { ...plain, ...direct };
  return {
    secretKey: merged.secretKey || process.env.PAYSTACK_SECRET_KEY || null,
    publicKey: merged.publicKey || process.env.PAYSTACK_PUBLIC_KEY || null,
    webhookSecret: merged.webhookSecret || process.env.PAYSTACK_WEBHOOK_SECRET || null,
    baseUrl: merged.baseUrl || null,
  };
}

async function paystackFetch(path, { method = 'GET', body, credentials } = {}) {
  const creds = credentialsFor({ credentials });
  if (!creds.secretKey) throw new Error('Paystack secret key is not configured for this payment account');
  const response = await fetch(`${baseUrl(creds)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${creds.secretKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.status === false) {
    throw new Error(data?.message || `Paystack request failed (${response.status})`);
  }
  return data;
}

function subunitAmount(amount, currency) {
  const normalized = String(currency || 'NGN').toUpperCase();
  // Paystack expects the smallest currency unit for all supported currencies.
  return Math.round(Number(amount) * 100);
}

function majorAmount(amount) {
  const value = Number(amount);
  return Number.isFinite(value) ? value / 100 : null;
}

const CHANNEL_BY_METHOD = {
  mobile_money: ['mobile_money'],
  card: ['card'],
  bank_transfer: ['bank_transfer'],
  qr: ['card'],
};

function normalizedStatus(status) {
  const value = String(status || '').toLowerCase();
  if (['success', 'successful', 'completed', 'paid'].includes(value)) return 'SUCCESSFUL';
  if (['failed', 'failure', 'reversed', 'declined'].includes(value)) return 'FAILED';
  if (['abandoned', 'expired', 'cancelled'].includes(value)) return 'EXPIRED';
  if (['pending', 'ongoing', 'processing'].includes(value)) return 'PENDING';
  return 'PENDING';
}

export const paystackAdapter = {
  key: 'paystack',
  name: 'Paystack',
  supportedMethods: ['mobile_money', 'card', 'bank_transfer'],
  supportedChannels: ['checkout_link', 'api'],
  supportedCountries: ['NG', 'GH', 'KE', 'ZA', 'EG'],
  supportedCurrencies: ['NGN', 'GHS', 'KES', 'ZAR', 'USD', 'EGP'],

  capabilities(account) {
    return {
      methods: ['mobile_money', 'card', 'bank_transfer'],
      channels: ['checkout_link', 'api'],
      countries: this.supportedCountries,
      currencies: [String(account?.currency || 'NGN').toUpperCase()],
      refunds: true,
      settlements: true,
      qr: false,
      terminals: false,
      softpos: false,
    };
  },

  isConfigured(account, credentials) {
    const creds = credentialsFor({ account, credentials });
    return Boolean(creds.secretKey && creds.publicKey);
  },

  validateCredentials({ account, credentials } = {}) {
    const creds = credentialsFor({ account, credentials });
    return { valid: Boolean(creds.secretKey && creds.publicKey), configured: Boolean(creds.secretKey), missing: [
      ...(!creds.secretKey ? ['secretKey'] : []),
      ...(!creds.publicKey ? ['publicKey'] : []),
    ] };
  },

  async initiate({ payment, account, credentials, callbackUrl }) {
    const creds = credentialsFor({ account, credentials });
    const currency = String(payment.currency || account?.currency || 'NGN').toUpperCase();
    const channels = CHANNEL_BY_METHOD[String(payment.method || '').toLowerCase()] || ['card', 'bank_transfer'];
    const data = await paystackFetch('/transaction/initialize', {
      method: 'POST',
      credentials: creds,
      body: {
        email: payment.customerEmail || `${String(payment.reference).toLowerCase()}@jibusales.local`,
        amount: subunitAmount(payment.amount, currency),
        currency,
        reference: payment.reference,
        callback_url: callbackUrl,
        channels,
        metadata: {
          custom_fields: [
            { display_name: 'JibuSales Reference', variable_name: 'reference', value: payment.reference },
            ...(payment.paymentInvoiceId ? [{ display_name: 'Payment Invoice', variable_name: 'payment_invoice_id', value: payment.paymentInvoiceId }] : []),
          ],
        },
      },
    });
    const authorizationUrl = data?.data?.authorization_url || null;
    if (!authorizationUrl) throw new Error('Paystack did not return a checkout URL');
    return {
      status: 'PENDING',
      providerPaymentId: String(data?.data?.reference || payment.reference),
      providerRef: payment.reference,
      checkoutUrl: authorizationUrl,
      raw: { accessCode: data?.data?.access_code || null },
    };
  },

  async getStatus({ payment, account, credentials }) {
    const creds = credentialsFor({ account, credentials });
    const reference = payment.providerPaymentId || payment.providerRef || payment.reference;
    const data = await paystackFetch(`/transaction/verify/${encodeURIComponent(reference)}`, { credentials: creds });
    const transaction = data?.data || {};
    return {
      status: normalizedStatus(transaction.status),
      feeAmount: majorAmount(transaction.fees ?? transaction.fee ?? null),
      settledGrossAmount: majorAmount(transaction.amount ?? null),
      raw: { id: transaction.id || null, reference: transaction.reference || null, status: transaction.status || null },
    };
  },

  async cancel() {
    return { supported: false };
  },

  async refund({ payment, amount, account, credentials }) {
    const creds = credentialsFor({ account, credentials });
    const data = await paystackFetch('/refund', {
      method: 'POST',
      credentials: creds,
      body: {
        transaction: payment.providerPaymentId || payment.providerRef || payment.reference,
        amount: subunitAmount(amount, payment.currency || 'NGN'),
      },
    });
    const refund = data?.data || {};
    return {
      supported: true,
      providerRefundId: refund?.id ? String(refund.id) : refund?.transaction?.reference ? String(refund.transaction.reference) : null,
      status: String(refund?.status || 'pending').toLowerCase(),
      raw: refund,
    };
  },

  verifyWebhook({ payload, headers = {}, rawBody = null, account, credentials }) {
    const creds = credentialsFor({ account, credentials });
    const secret = creds.webhookSecret;
    if (!secret) return { valid: false, reason: 'missing_webhook_secret', events: [] };
    const signature = headers['x-paystack-signature'] || headers['X-Paystack-Signature'] || payload?.__headers?.['x-paystack-signature'];
    if (!signature) return { valid: false, reason: 'missing_signature', events: [] };

    const body = rawBody != null ? rawBody : JSON.stringify(payload?.event ? payload : payload?.data ? payload.data : payload);
    const expected = crypto.createHmac('sha512', secret).update(Buffer.isBuffer(body) ? body : Buffer.from(String(body))).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    const receivedBuf = Buffer.from(String(signature), 'hex');
    const valid = expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);
    if (!valid) return { valid: false, reason: 'bad_signature', events: [] };

    const event = payload?.event ? payload : payload?.data && payload?.data?.event ? payload.data : payload;
    const eventName = String(event?.event || payload?.event || '').toLowerCase();
    if (!eventName.startsWith('charge.')) return { valid: true, events: [] };
    const data = event?.data || {};
    const status = eventName.includes('success') ? 'SUCCESSFUL' : eventName.includes('failed') || eventName.includes('failure') ? 'FAILED' : normalizedStatus(data.status);
    return {
      valid: true,
      events: [{
        providerEventId: event?.id || data?.id || null,
        eventType: eventName,
        reference: data.reference || data.metadata?.reference || null,
        providerPaymentId: data.reference || data.id ? String(data.reference || data.id) : null,
        status,
        feeAmount: majorAmount(data.fees ?? data.fee ?? null),
        settledGrossAmount: majorAmount(data.amount ?? null),
        raw: event,
      }],
    };
  },
};
