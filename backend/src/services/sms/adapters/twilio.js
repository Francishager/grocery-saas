import crypto from 'crypto';

// Twilio SMS adapter — global fallback provider.
// Docs: https://www.twilio.com/docs/messaging/api/message-resource

const API_BASE = 'https://api.twilio.com';

function messageUrl(credentials = {}, messageSid) {
  return `${API_BASE}/2010-04-01/Accounts/${credentials.accountSid}/Messages/${messageSid}.json`;
}

function mapTwilioStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered') return 'delivered';
  if (s === 'undelivered' || s === 'failed') return s;
  if (['queued', 'accepted', 'sending', 'sent', 'receiving', 'received', 'read', 'partially_delivered'].includes(s)) return 'sent';
  if (s === 'scheduled') return 'sent';
  return 'sent';
}

function basicAuth(credentials = {}) {
  return 'Basic ' + Buffer.from(`${credentials.accountSid}:${credentials.authToken}`).toString('base64');
}

export const twilioAdapter = {
  key: 'twilio',
  name: 'Twilio',
  supportedCountries: ['*'],

  capabilities() {
    return { deliveryReceipts: true, statusPolling: true, senderId: true, unicode: true };
  },

  isConfigured(credentials = {}) {
    return Boolean(credentials.accountSid && credentials.authToken);
  },

  async send({ to, body, senderId, credentials = {}, config = {}, statusCallbackUrl }) {
    if (!credentials.accountSid || !credentials.authToken) {
      return { status: 'failed', error: 'Twilio requires accountSid and authToken credentials.' };
    }
    const params = new URLSearchParams({ To: to, Body: body });
    const from = senderId || config.senderId;
    if (from) params.set('From', from);
    if (statusCallbackUrl) params.set('StatusCallback', statusCallbackUrl);

    const response = await fetch(`${API_BASE}/2010-04-01/Accounts/${credentials.accountSid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: basicAuth(credentials), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { status: 'failed', error: payload?.message || `Twilio HTTP ${response.status}` };
    }
    return {
      providerMessageId: payload.sid || null,
      status: payload.error_code ? 'failed' : mapTwilioStatus(payload.status),
      error: payload.error_message || null,
    };
  },

  async fetchStatus({ providerMessageId, credentials = {} }) {
    if (!providerMessageId || !credentials.accountSid || !credentials.authToken) return null;
    const response = await fetch(messageUrl(credentials, providerMessageId), {
      headers: { Authorization: basicAuth(credentials) },
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => ({}));
    return {
      status: mapTwilioStatus(payload.status),
      error: payload.error_message || null,
    };
  },

  // Twilio signs webhooks: X-Twilio-Signature = base64(HMAC-SHA1(authToken, url + sortedParams))
  verifyWebhook({ headers = {}, body = {}, query = {}, rawBody = '', url = '', credentials = {} }) {
    const params = { ...query };
    for (const [k, v] of Object.entries(body || {})) if (v !== undefined) params[k] = String(v);
    const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
    const expected = crypto.createHmac('sha1', credentials.authToken || '').update(data).digest('base64');
    const signature = headers['x-twilio-signature'] || headers['X-Twilio-Signature'] || '';
    if (!signature || signature !== expected) return { invalid: true };
    const providerMessageId = params.SmsSid || params.MessageSid || params.SmsMessageSid;
    if (!providerMessageId) return null;
    const raw = String(params.MessageStatus || params.SmsStatus || '').toLowerCase();
    const status = raw === 'delivered' ? 'delivered'
      : raw === 'undelivered' || raw === 'failed' ? 'failed'
      : 'sent';
    return { providerMessageId, status, error: params.ErrorMessage || null };
  },
};
