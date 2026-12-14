import { getPesapalTransactionStatus, normalizePesapalStatus } from '../../pesapal.js';

// Pesapal adapter — hosted checkout covering mobile money and cards across
// multiple African markets. Per-merchant credentials live on the
// MerchantPaymentAccount: credentials.consumerKey / consumerSecret.
// Platform-level env credentials (PESAPAL_CONSUMER_KEY/SECRET) are used as a
// fallback for the platform's own account.

const tokenCache = new Map(); // consumerKey -> { token, expiresAt }

function pesapalBaseUrl(credentials = {}) {
  if (credentials.baseUrl) return String(credentials.baseUrl).replace(/\/$/, '');
  if (process.env.PESAPAL_BASE_URL) return process.env.PESAPAL_BASE_URL.replace(/\/$/, '');
  return String(process.env.PESAPAL_ENV || 'sandbox').toLowerCase() === 'live'
    ? 'https://pay.pesapal.com/v3'
    : 'https://cybqa.pesapal.com/pesapalv3';
}

function credentialsFor(credentials) {
  const plain = credentials && typeof credentials === 'object' && !credentials.enc ? credentials : {};
  return {
    consumerKey: plain.consumerKey || process.env.PESAPAL_CONSUMER_KEY || null,
    consumerSecret: plain.consumerSecret || process.env.PESAPAL_CONSUMER_SECRET || null,
    baseUrl: plain.baseUrl || null,
  };
}

async function pesapalFetch(path, { token, method = 'GET', body, credentials } = {}) {
  const response = await fetch(`${pesapalBaseUrl(credentials)}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error?.message) {
    throw new Error(data?.error?.message || data?.message || `Pesapal request failed (${response.status})`);
  }
  return data;
}

async function getToken(credentials) {
  const creds = credentialsFor(credentials);
  if (!creds.consumerKey || !creds.consumerSecret) throw new Error('Pesapal credentials are not configured for this payment account');
  const cached = tokenCache.get(creds.consumerKey);
  if (cached && Date.now() < cached.expiresAt - 30_000) return cached.token;
  const data = await pesapalFetch('/api/Auth/RequestToken', {
    method: 'POST',
    credentials: creds,
    body: { consumer_key: creds.consumerKey, consumer_secret: creds.consumerSecret },
  });
  if (!data?.token) throw new Error('Pesapal did not return an access token');
  const expiry = data.expiryDate ? new Date(data.expiryDate).getTime() : Date.now() + 4 * 60_000;
  tokenCache.set(creds.consumerKey, {
    token: data.token,
    expiresAt: Number.isFinite(expiry) ? expiry : Date.now() + 4 * 60_000,
  });
  return data.token;
}

const STATUS_MAP = {
  completed: 'SUCCESSFUL',
  failed: 'FAILED',
  pending: 'PENDING',
  reversed: 'REVERSED',
};

export const pesapalAdapter = {
  key: 'pesapal',
  name: 'Pesapal',
  supportedMethods: ['mobile_money', 'card', 'bank_transfer'],
  supportedChannels: ['checkout_link'],
  // Pesapal operates across East & West Africa; exact coverage depends on
  // the merchant account's registered country.
  supportedCountries: ['UG', 'KE', 'TZ', 'RW', 'GH', 'NG', 'ZA', 'EG'],
  supportedCurrencies: ['UGX', 'KES', 'TZS', 'RWF', 'GHS', 'NGN', 'ZAR', 'EGP', 'USD'],

  capabilities(account) {
    const country = String(account?.country || 'UG').toUpperCase();
    const currency = String(account?.currency || 'UGX').toUpperCase();
    return {
      methods: ['mobile_money', 'card', 'bank_transfer'],
      channels: ['checkout_link'],
      countries: this.supportedCountries,
      currencies: [currency],
      accountCountry: country,
      refunds: true,
      settlements: true,
      qr: false,
      terminals: false,
      softpos: false,
    };
  },

  isConfigured(account, credentials) {
    const creds = credentialsFor(credentials || account?.credentials);
    return Boolean(creds.consumerKey && creds.consumerSecret);
  },

  validateCredentials({ account, credentials } = {}) {
    const creds = credentialsFor(credentials || account?.credentials);
    return { valid: Boolean(creds.consumerKey && creds.consumerSecret), configured: Boolean(creds.consumerKey), missing: [
      ...(!creds.consumerKey ? ['consumerKey'] : []),
      ...(!creds.consumerSecret ? ['consumerSecret'] : []),
    ] };
  },

  async initiate({ payment, account, credentials, callbackUrl }) {
    const creds = credentialsFor(credentials);
    const token = await getToken(creds);
    const nameParts = String(payment.customerName || 'Customer').trim().split(/\s+/);
    const orderData = {
      id: payment.reference,
      currency: String(payment.currency || 'UGX').toUpperCase(),
      amount: Number(payment.amount),
      description: String(payment.description || `JibuSales payment ${payment.reference}`).slice(0, 100),
      callback_url: callbackUrl,
      redirect_mode: '',
      cancellation_url: callbackUrl,
      notification_id: '',
      branch: String(payment.reference).slice(0, 12),
      billing_address: {
        email_address: payment.customerEmail || undefined,
        phone_number: payment.msisdn || payment.customerPhone || undefined,
        country_code: String(payment.country || 'UG').toUpperCase(),
        first_name: nameParts[0] || 'Customer',
        last_name: nameParts.slice(1).join(' ') || 'JibuSales',
      },
    };
    const data = await pesapalFetch('/api/Transactions/SubmitOrderRequest', {
      token,
      method: 'POST',
      credentials: creds,
      body: { id: orderData.id, currency: orderData.currency, amount: orderData.amount, description: orderData.description, callback_url: orderData.callback_url, redirect_mode: orderData.redirect_mode, cancellation_url: orderData.cancellation_url, notification_id: orderData.notification_id, branch: orderData.branch, billing_address: orderData.billing_address },
    });
    const orderTrackingId = data?.order_tracking_id;
    const merchantReference = data?.merchant_reference || payment.reference;
    const checkoutUrl = data?.redirect_url || null;
    if (!orderTrackingId) throw new Error('Pesapal did not return an order tracking id');
    return {
      status: 'PENDING',
      providerPaymentId: String(orderTrackingId),
      providerRef: String(merchantReference),
      checkoutUrl,
      raw: { orderTrackingId, merchantReference },
    };
  },

  async getStatus({ payment, credentials }) {
    const creds = credentialsFor(credentials);
    if (!payment.providerPaymentId) return { status: payment.status, raw: null };
    // Uses env-level helper when no per-account creds; falls back to parameterized fetch below.
    try {
      const data = await getPesapalTransactionStatus(payment.providerPaymentId);
      const normalized = normalizePesapalStatus(data);
      return { status: STATUS_MAP[normalized] || 'PENDING', raw: data };
    } catch (error) {
      // Per-merchant credentials path
      const token = await getToken(creds);
      const data = await pesapalFetch(`/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(payment.providerPaymentId)}`, { token, credentials: creds });
      const normalized = normalizePesapalStatus(data);
      return { status: STATUS_MAP[normalized] || 'PENDING', raw: data };
    }
  },

  async cancel() {
    return { supported: false };
  },

  async refund() {
    return { supported: false }; // Pesapal refunds are merchant-portal operations
  },

  verifyWebhook({ payload }) {
    // Pesapal IPN payloads carry order_tracking_id / order_merchant_reference
    // and a status description. Signature verification for IPNs is limited;
    // we treat the payload as a hint and always confirm via status API.
    const trackingId = payload?.OrderTrackingId || payload?.order_tracking_id || payload?.orderTrackingId;
    const merchantRef = payload?.OrderMerchantReference || payload?.order_merchant_reference || payload?.merchant_reference;
    const statusRaw = String(payload?.OrderPaymentStatusDescription || payload?.payment_status_description || payload?.status || '').toLowerCase();
    const completed = statusRaw.includes('completed') || statusRaw.includes('success');
    const failed = statusRaw.includes('failed') || statusRaw.includes('invalid') || statusRaw.includes('reversed');
    const status = completed ? 'SUCCESSFUL' : failed ? 'FAILED' : 'PENDING';
    return {
      valid: true,
      verifyViaStatusApi: true,
      events: [{
        providerEventId: payload?.EventId || payload?.event_id || payload?.id || trackingId || null,
        reference: merchantRef || null,
        providerPaymentId: trackingId ? String(trackingId) : null,
        status,
        raw: payload,
      }],
    };
  },
};
