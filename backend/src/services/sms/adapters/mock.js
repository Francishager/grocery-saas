// Deterministic sandbox adapter for development, demos and automated tests.
// Never contacts a real provider. In production it only runs when the
// provider row is explicitly created with the mock adapter.

const memory = new Map(); // providerMessageId -> status

export function resetMockSmsState() {
  memory.clear();
}

// Test/dev helper: force a sandbox message's provider-side status.
export function setMockSmsStatus(providerMessageId, status) {
  const entry = memory.get(providerMessageId);
  if (entry) entry.status = String(status || 'sent').toLowerCase();
  return Boolean(entry);
}

export const mockAdapter = {
  key: 'mock',
  name: 'JibuSales SMS Sandbox',
  supportedCountries: ['*'],

  capabilities() {
    return { deliveryReceipts: true, statusPolling: true, senderId: true, unicode: true, sandbox: true };
  },

  isConfigured() {
    return true;
  },

  async send({ body }) {
    if (!body || !String(body).trim()) return { status: 'failed', error: 'Empty message body.' };
    const providerMessageId = `smsmock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    memory.set(providerMessageId, { status: 'sent' });
    return { providerMessageId, status: 'sent' };
  },

  async fetchStatus({ providerMessageId }) {
    const entry = memory.get(providerMessageId);
    if (!entry) return null;
    return { status: entry.status === 'delivered' ? 'delivered' : entry.status === 'failed' ? 'failed' : 'sent' };
  },

  verifyWebhook({ body = {} }) {
    const providerMessageId = body.providerMessageId || body.id;
    if (!providerMessageId) return null;
    return { providerMessageId: String(providerMessageId), status: String(body.status || 'delivered') };
  },
};
