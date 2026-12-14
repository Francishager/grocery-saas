import crypto from 'crypto';

// Hubtel adapter — Ghana mobile-money collections. This adapter is registered
// so tenants can save credentials and receive webhook scaffolding, but live
// collection stays disabled until Hubtel merchant onboarding is activated for
// the deployment (credentials.config.liveEnabled === true).

function credentialsFor(input = {}) {
  const account = input.account || {};
  const stored = account.credentials && typeof account.credentials === 'object' ? account.credentials : {};
  const plain = stored.data ? {} : stored;
  const direct = input.credentials && typeof input.credentials === 'object' && !input.credentials.enc ? input.credentials : {};
  const merged = { ...plain, ...direct };
  const config = { ...(account.config || {}), ...((input.account?.config) || {}) };
  return {
    merchantId: merged.merchantId || account.accountNo || process.env.HUBTEL_MERCHANT_ID || null,
    apiKey: merged.apiKey || process.env.HUBTEL_API_KEY || null,
    webhookSecret: merged.webhookSecret || process.env.HUBTEL_WEBHOOK_SECRET || null,
    baseUrl: merged.baseUrl || process.env.HUBTEL_BASE_URL || 'https://api.hubtel.com/v1',
    liveEnabled: Boolean(config.liveEnabled === true || merged.liveEnabled === true || process.env.HUBTEL_LIVE_ENABLED === 'true'),
  };
}

function normalizeStatus(status) {
  const value = String(status || '').toLowerCase();
  if (['success', 'successful', 'paid', 'completed'].includes(value)) return 'SUCCESSFUL';
  if (['failed', 'failure', 'declined', 'cancelled'].includes(value)) return 'FAILED';
  if (['pending', 'processing', 'ongoing'].includes(value)) return 'PENDING';
  return 'PENDING';
}

export const hubtelAdapter = {
  key: 'hubtel',
  name: 'Hubtel',
  supportedMethods: ['mobile_money'],
  supportedChannels: ['ussd_push'],
  supportedCountries: ['GH'],
  supportedCurrencies: ['GHS'],

  capabilities() {
    return {
      methods: ['mobile_money'],
      channels: ['ussd_push'],
      countries: ['GH'],
      currencies: ['GHS'],
      refunds: false,
      settlements: false,
      qr: false,
      terminals: false,
      softpos: false,
      liveCollection: false,
    };
  },

  isConfigured(account, credentials) {
    const creds = credentialsFor({ account, credentials });
    return Boolean(creds.merchantId && creds.apiKey);
  },

  validateCredentials({ account, credentials } = {}) {
    const creds = credentialsFor({ account, credentials });
    return { valid: Boolean(creds.merchantId && creds.apiKey), configured: Boolean(creds.apiKey), liveEnabled: creds.liveEnabled, missing: [
      ...(!creds.merchantId ? ['merchantId'] : []),
      ...(!creds.apiKey ? ['apiKey'] : []),
    ] };
  },

  async initiate() {
    throw Object.assign(new Error('Hubtel collection is registered but not enabled for live payments yet. Finish Hubtel merchant onboarding and set liveEnabled before accepting payments.'), { code: 'HUBTEL_NOT_ENABLED' });
  },

  async getStatus({ payment }) {
    return { status: payment.status, raw: { adapter: 'hubtel', liveStatusQuery: false } };
  },

  async cancel() {
    return { supported: false };
  },

  async refund() {
    return { supported: false };
  },

  verifyWebhook({ payload, headers = {}, rawBody = null, account, credentials }) {
    const creds = credentialsFor({ account, credentials });
    const secret = creds.webhookSecret;
    if (!secret) return { valid: false, reason: 'missing_webhook_secret', events: [] };
    const signature = headers['x-hubtel-signature'] || headers['x-signature'] || payload?.__headers?.['x-hubtel-signature'];
    if (!signature) return { valid: false, reason: 'missing_signature', events: [] };
    const body = rawBody != null ? rawBody : JSON.stringify(payload);
    const expected = crypto.createHmac('sha256', secret).update(Buffer.isBuffer(body) ? body : Buffer.from(String(body))).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    const receivedBuf = Buffer.from(String(signature).replace(/^sha256=/i, ''), 'hex');
    const valid = expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);
    if (!valid) return { valid: false, reason: 'bad_signature', events: [] };

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
    const status = normalizeStatus(data.status || data.paymentStatus || data.transactionStatus);
    return {
      valid: true,
      events: [{
        providerEventId: data.eventId || data.id || data.checkoutId || null,
        eventType: 'hubtel.callback',
        reference: data.clientReference || data.reference || null,
        providerPaymentId: data.checkoutId || data.providerReference || null,
        status,
        raw: data,
      }],
    };
  },
};
