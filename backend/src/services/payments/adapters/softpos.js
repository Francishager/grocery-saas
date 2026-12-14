import crypto from 'crypto';

// SoftPOS / bank-app bridge adapter. This adapter does not move money itself:
// it creates a payment intent and returns an Android App-to-App intent payload
// for a certified SoftPOS/bank app to execute the tap/authorization on-device.
// The app callback is only a UI hint; settlement is confirmed by the provider
// webhook (or provider status API when configured).

function credentialsFor(input = {}) {
  const account = input.account || {};
  const stored = account.credentials && typeof account.credentials === 'object' ? account.credentials : {};
  const plain = stored.data ? {} : stored;
  const direct = input.credentials && typeof input.credentials === 'object' && !input.credentials.enc ? input.credentials : {};
  const merged = { ...plain, ...direct };
  return {
    merchantId: merged.merchantId || account.accountNo || account.config?.merchantId || null,
    webhookSecret: merged.webhookSecret || process.env.SOFTPOS_WEBHOOK_SECRET || null,
    apiKey: merged.apiKey || process.env.SOFTPOS_API_KEY || null,
    baseUrl: merged.baseUrl || process.env.SOFTPOS_BASE_URL || null,
  };
}

function configFor(account = {}) {
  const config = account?.config && typeof account.config === 'object' ? account.config : {};
  return {
    appPackage: config.appPackage || config.packageName || null,
    appAction: config.appAction || 'com.jibusales.pay.COLLECT',
    returnScheme: config.returnScheme || config.callbackScheme || null,
    returnHost: config.returnHost || 'payment-result',
    statusEndpoint: config.statusEndpoint || null,
  };
}

function apiBase() {
  return String(process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
}

function normalizeStatus(status) {
  const value = String(status || '').toLowerCase();
  if (['success', 'successful', 'approved', 'completed', 'paid'].includes(value)) return 'SUCCESSFUL';
  if (['failed', 'failure', 'declined', 'cancelled', 'reversed'].includes(value)) return value === 'reversed' ? 'REVERSED' : 'FAILED';
  if (['pending', 'processing', 'authorized', 'on_device_approved'].includes(value)) return value === 'authorized' ? 'AUTHORIZED' : 'PROCESSING';
  return 'PENDING';
}

export const softposAdapter = {
  key: 'softpos',
  name: 'SoftPOS / Bank App',
  supportedMethods: ['card', 'mobile_money', 'qr'],
  supportedChannels: ['softpos_intent', 'nfc', 'api'],
  supportedCountries: ['*'],
  supportedCurrencies: ['*'],

  capabilities(account) {
    const config = configFor(account);
    return {
      methods: ['card', 'mobile_money', 'qr'],
      channels: ['softpos_intent', 'nfc', 'api'],
      countries: ['*'],
      currencies: ['*'],
      refunds: false,
      settlements: true,
      qr: false,
      terminals: false,
      softpos: true,
      appPackage: config.appPackage,
    };
  },

  isConfigured(account, credentials) {
    const creds = credentialsFor({ account, credentials });
    const config = configFor(account);
    return Boolean(config.appPackage && (creds.merchantId || account?.accountNo));
  },

  validateCredentials({ account, credentials } = {}) {
    const creds = credentialsFor({ account, credentials });
    const config = configFor(account);
    return { valid: Boolean(config.appPackage && (creds.merchantId || account?.accountNo)), configured: Boolean(config.appPackage), missing: [
      ...(!config.appPackage ? ['config.appPackage'] : []),
      ...(!(creds.merchantId || account?.accountNo) ? ['merchantId'] : []),
    ] };
  },

  buildSoftPosAppIntent({ payment, account, credentials }) {
    const config = configFor(account);
    const creds = credentialsFor({ account, credentials });
    if (!config.appPackage) throw new Error('SoftPOS app package is not configured for this payment account');
    const callbackUri = `${apiBase()}/api/payments/intents/${encodeURIComponent(payment.reference)}/callback`;
    const returnUri = config.returnScheme ? `${config.returnScheme}://${config.returnHost || 'payment-result'}?reference=${encodeURIComponent(payment.reference)}` : null;
    return {
      package_name: config.appPackage,
      action: config.appAction,
      data: returnUri,
      extras: {
        amount: Number(payment.amount),
        currency: String(payment.currency || account?.currency || 'UGX').toUpperCase(),
        client_reference: payment.reference,
        callback_uri: callbackUri,
        return_uri: returnUri,
        merchant_id: creds.merchantId || account?.accountNo || null,
        description: String(payment.description || `JibuSales payment ${payment.reference}`).slice(0, 200),
        payment_invoice_id: payment.paymentInvoiceId || null,
        ...(payment.callbackToken ? { callback_token: payment.callbackToken } : {}),
      },
    };
  },

  async initiate({ payment, account, credentials, callbackUrl }) {
    const appIntent = this.buildSoftPosAppIntent({ payment, account, credentials });
    return {
      status: 'CUSTOMER_ACTION_REQUIRED',
      providerPaymentId: `softpos_${payment.reference}`,
      providerRef: payment.reference,
      checkoutUrl: null,
      appIntent,
      raw: {
        bridge: 'android_app_to_app',
        webhookUrl: `${apiBase()}/api/payments/webhooks/softpos/tenants/${payment.tenantId}`,
        callbackUrl: callbackUrl || null,
      },
    };
  },

  async getStatus({ payment, account, credentials }) {
    const config = configFor(account);
    const creds = credentialsFor({ account, credentials });
    if (!config.statusEndpoint || !creds.apiKey) {
      return { status: payment.status, raw: { bridge: 'softpos', awaitingProviderConfirmation: true } };
    }
    const response = await fetch(config.statusEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.apiKey}`,
      },
      body: JSON.stringify({ client_reference: payment.reference, provider_payment_id: payment.providerPaymentId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.message || 'SoftPOS status query failed');
    return {
      status: normalizeStatus(data?.status || data?.payment_status),
      feeAmount: data?.fee != null ? Number(data.fee) : null,
      settledGrossAmount: data?.amount != null ? Number(data.amount) : null,
      raw: data,
    };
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
    const signature = headers['x-softpos-signature'] || headers['x-signature'] || payload?.__headers?.['x-softpos-signature'];
    if (!signature) return { valid: false, reason: 'missing_signature', events: [] };
    const body = rawBody != null ? rawBody : JSON.stringify(payload);
    const expected = crypto.createHmac('sha256', secret).update(Buffer.isBuffer(body) ? body : Buffer.from(String(body))).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    const receivedBuf = Buffer.from(String(signature).replace(/^sha256=/i, ''), 'hex');
    const valid = expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);
    if (!valid) return { valid: false, reason: 'bad_signature', events: [] };

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
    return {
      valid: true,
      events: [{
        providerEventId: data.event_id || data.eventId || data.id || null,
        eventType: 'softpos.provider_callback',
        reference: data.client_reference || data.reference || null,
        providerPaymentId: data.provider_payment_id || data.providerPaymentId || null,
        status: normalizeStatus(data.status || data.payment_status),
        feeAmount: data.fee != null ? Number(data.fee) : null,
        settledGrossAmount: data.amount != null ? Number(data.amount) : null,
        raw: data,
      }],
    };
  },
};
