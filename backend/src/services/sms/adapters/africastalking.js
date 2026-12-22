// Africa's Talking SMS adapter — the primary East-African gateway.
// Docs: https://developers.africastalking.com/docs/sms/sending
// Sends via POST /version1/messaging (form-urlencoded). Delivery receipts
// arrive on the configured callback URL as form posts (DLR).

const PROD_BASE = 'https://api.africastalking.com';
const SANDBOX_BASE = 'https://api.sandbox.africastalking.com';

function baseUrl(config = {}) {
  if (config.baseUrl) return String(config.baseUrl).replace(/\/+$/, '');
  return config.sandbox === false ? PROD_BASE : SANDBOX_BASE;
}

function authHeaders(credentials = {}) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' };
  if (credentials.apiKey) headers.apiKey = credentials.apiKey;
  return headers;
}

// AT recipient submission statuses → normalized orchestrator statuses.
function mapRecipientStatus(status, message) {
  const s = String(status || '').toLowerCase();
  if (s === 'success' || s === 'sent' || s === 'submitted' || s === 'buffered') return { status: 'sent' };
  return { status: 'failed', error: message || `Africa's Talking rejected the message (${status || 'unknown'})` };
}

export const africastalkingAdapter = {
  key: 'africastalking',
  name: "Africa's Talking",
  supportedCountries: ['*'],

  capabilities() {
    return { deliveryReceipts: true, statusPolling: false, senderId: true, unicode: true };
  },

  isConfigured(credentials = {}, config = {}) {
    return Boolean(credentials.apiKey && (credentials.username || config.username));
  },

  async send({ to, body, senderId, credentials = {}, config = {} }) {
    const username = credentials.username || config.username;
    if (!credentials.apiKey || !username) {
      return { status: 'failed', error: "Africa's Talking requires apiKey and username credentials." };
    }
    const params = new URLSearchParams({ username, to, message: body });
    const from = senderId || config.senderId;
    if (from) params.set('from', from);
    if (config.bulkSMSMode !== undefined) params.set('bulkSMSMode', String(config.bulkSMSMode));

    const response = await fetch(`${baseUrl(config)}/version1/messaging`, {
      method: 'POST',
      headers: authHeaders(credentials),
      body: params.toString(),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { status: 'failed', error: payload?.SMSMessageData?.Message || `Africa's Talking HTTP ${response.status}` };
    }
    const recipient = payload?.SMSMessageData?.Recipients?.[0];
    if (!recipient) {
      return { status: 'failed', error: "Africa's Talking returned no recipient status." };
    }
    return {
      providerMessageId: recipient.messageId || recipient.id || null,
      ...mapRecipientStatus(recipient.status, recipient.status || null),
    };
  },

  // Africa's Talking does not expose a message-status REST endpoint — delivery
  // state arrives via the DLR webhook handled by verifyWebhook.
  async fetchStatus() {
    return null;
  },

  // DLR posts: id (messageId), status, phoneNumber, retryCount, failureReason
  verifyWebhook({ body = {}, query = {} }) {
    const providerMessageId = body.id || query.id;
    if (!providerMessageId) return null;
    const raw = String(body.status || query.status || '').toLowerCase();
    const status = raw === 'success' ? 'delivered'
      : raw === 'sent' || raw === 'submitted' || raw === 'buffered' ? 'sent'
      : 'failed';
    return { providerMessageId: String(providerMessageId), status, error: body.failureReason || null };
  },
};
