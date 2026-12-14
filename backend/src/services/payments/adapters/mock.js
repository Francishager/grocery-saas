// Deterministic sandbox adapter used for development, demos and automated
// tests. It never contacts a real provider. Accounts using this adapter must
// set config.sandbox = true; the API refuses to create initiate/refund
// calls against it in production unless PAYMENTS_ENABLE_MOCK=true.

const memory = new Map(); // providerPaymentId -> { status, feeAmount }

export function resetMockAdapterState() {
  memory.clear();
}

// Test/dev helper: force a sandbox payment's provider-side status so status
// polling and webhook flows can be exercised without a real gateway.
export function setMockPaymentStatus(providerPaymentId, status) {
  const entry = memory.get(providerPaymentId);
  if (entry) entry.status = String(status || 'PENDING').toUpperCase();
  return Boolean(entry);
}

export const mockAdapter = {
  key: 'mock',
  name: 'JibuSales Pay Sandbox',
  supportedMethods: ['mobile_money', 'card', 'qr', 'bank_transfer'],
  supportedChannels: ['ussd_push', 'qr', 'checkout_link', 'api'],
  supportedCountries: ['*'],
  supportedCurrencies: ['*'],

  capabilities() {
    return {
      methods: ['mobile_money', 'card', 'qr', 'bank_transfer'],
      channels: ['ussd_push', 'qr', 'checkout_link', 'api'],
      countries: ['*'],
      currencies: ['*'],
      refunds: true,
      settlements: true,
      qr: true,
      terminals: false,
      softpos: false,
      sandbox: true,
    };
  },

  isConfigured() {
    return true;
  },

  async initiate({ payment }) {
    const providerPaymentId = `mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const outcome = payment.metadata?.mockOutcome || 'pending';
    const status = outcome === 'success' ? 'SUCCESSFUL' : outcome === 'failed' ? 'FAILED' : 'PENDING';
    memory.set(providerPaymentId, { status, paymentId: payment.id || null });
    return {
      status,
      providerPaymentId,
      providerRef: payment.reference,
      checkoutUrl: payment.channel === 'checkout_link' ? `https://sandbox.jibusales.app/pay/${providerPaymentId}` : null,
      raw: { sandbox: true, outcome },
    };
  },

  async getStatus({ payment }) {
    const entry = memory.get(payment.providerPaymentId);
    if (!entry) return { status: payment.status, raw: { sandbox: true, missing: true } };
    return { status: entry.status, raw: { sandbox: true } };
  },

  async cancel({ payment }) {
    const entry = memory.get(payment.providerPaymentId);
    if (entry && ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING'].includes(entry.status)) {
      entry.status = 'CANCELLED';
    }
    return { status: entry?.status || 'CANCELLED', raw: { sandbox: true } };
  },

  async refund({ payment, amount }) {
    const entry = memory.get(payment.providerPaymentId);
    if (!entry) throw new Error('Unknown mock payment');
    entry.status = 'REFUNDED';
    return { status: 'SUCCESSFUL', providerRefundId: `mock_refund_${Date.now().toString(36)}`, refundedAmount: Number(amount), raw: { sandbox: true } };
  },

  verifyWebhook({ payload }) {
    // Sandbox webhook: { reference|providerPaymentId, status }
    const status = String(payload?.status || '').toUpperCase();
    const allowed = ['PENDING', 'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED'];
    if (!allowed.includes(status)) return { valid: false, reason: 'bad_status', events: [] };
    return {
      valid: true,
      events: [{
        reference: payload?.reference || null,
        providerPaymentId: payload?.providerPaymentId || null,
        status,
        raw: payload,
      }],
    };
  },
};
