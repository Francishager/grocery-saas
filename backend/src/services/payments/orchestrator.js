import crypto from 'crypto';
import prisma from '../../db.js';
import { getAdapter, listAdapters, adapterSupports } from './registry.js';
import { decryptCredentials, encryptCredentials } from './credentialCrypto.js';
import { invoiceCollectionCapacity, settlePaymentInvoice } from './paymentInvoices.js';
import { postPaymentIntentJournal, retryPaymentLedger } from './paymentAccounting.js';
import { syncFinancialServiceRecordExecution } from '../financialServiceExecutionService.js';

// =====================================================
// JibuSales Pay — payment orchestrator
// Owns the payment state machine, provider routing, idempotency,
// webhook processing and the immutable payment event ledger.
// Payment status is ONLY ever changed here, from verified provider
// evidence — never directly by API clients.
// =====================================================

export const PAYMENT_STATUSES = [
  'CREATED', 'PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED',
  'SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED',
  'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED',
];

const TERMINAL_STATUSES = new Set(['FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED']);

// Valid state transitions. Anything not listed is rejected.
const TRANSITIONS = {
  CREATED: ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'CANCELLED'],
  PENDING: ['CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED'],
  CUSTOMER_ACTION_REQUIRED: ['PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED'],
  PROCESSING: ['AUTHORIZED', 'SUCCESSFUL', 'SETTLED', 'FAILED', 'CANCELLED'],
  AUTHORIZED: ['SUCCESSFUL', 'SETTLED', 'FAILED', 'REVERSED'],
  SUCCESSFUL: ['SETTLED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED', 'REVERSED'],
  SETTLED: ['PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED', 'REVERSED'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'DISPUTED'],
  DISPUTED: ['REVERSED', 'SETTLED'],
  FAILED: ['SUCCESSFUL', 'SETTLED'], // late provider confirmation — flagged in event payload
  EXPIRED: ['SUCCESSFUL', 'SETTLED'],
  CANCELLED: ['SUCCESSFUL', 'SETTLED'],
};

const PUBLIC_PAYMENT_STATUSES = new Set(PAYMENT_STATUSES);

export function isValidTransition(from, to) {
  if (from === to) return false;
  return (TRANSITIONS[from] || []).includes(to);
}

function newReference() {
  return `JBP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function qrPayloadFor(payment) {
  return `JBS-PAY|${payment.reference}|${payment.amount}|${payment.currency}`;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function stripSoftPosCallbackToken(intent) {
  if (!intent || typeof intent !== 'object' || !intent.extras || typeof intent.extras !== 'object') return intent || null;
  const extras = { ...intent.extras };
  delete extras.callback_token;
  return { ...intent, extras };
}

async function recordEvent(payment, { type = 'status_change', fromStatus = null, toStatus = null, source = 'system', payload = null, client = prisma } = {}) {
  await client.paymentEvent.create({
    data: {
      paymentId: payment.id,
      tenantId: payment.tenantId,
      type,
      fromStatus,
      toStatus,
      source,
      payload: payload ?? undefined,
    },
  });
}

// POS gateway sales are created with amountPaid=null (receivable). When the
// linked payment intent succeeds, apply the collected amount to the sale.
async function applySaleCollection(client, payment, { source = 'system' } = {}) {
  if (!payment?.saleId) return;
  const sale = await client.sale.findFirst({
    where: { id: payment.saleId, tenantId: payment.tenantId },
    select: { id: true, total: true, amountPaid: true },
  });
  if (!sale) return;
  const outstanding = Math.max(0, Number(sale.total || 0) - Number(sale.amountPaid || 0));
  const applied = Math.min(Number(payment.amount || 0), outstanding);
  if (applied <= 0.0001) return;
  await client.sale.update({
    where: { id: sale.id },
    data: { amountPaid: Number(sale.amountPaid || 0) + applied },
  });
  await recordEvent(payment, {
    type: 'sale_collection_applied',
    source,
    payload: { saleId: sale.id, applied },
    client,
  }).catch(() => {});
}

async function afterSuccessfulTransition(client, payment, { source = 'system', payload = null } = {}) {
  let current = payment;
  try {
    const invoiceResult = await settlePaymentInvoice(client, current);
    if (invoiceResult?.payment) current = invoiceResult.payment;
  } catch (error) {
    await recordEvent(current, {
      type: 'invoice_settlement_failed',
      source,
      payload: { paymentInvoiceId: current.paymentInvoiceId || null, error: String(error?.message || 'Invoice settlement failed').slice(0, 300) },
      client,
    }).catch(() => {});
  }
  await applySaleCollection(client, current, { source }).catch((error) => {
    console.error('Failed to apply sale collection for payment', current?.id, error?.message || error);
  });
  if (current.metadata?.financialServiceRecordId) {
    // Agent-banking records post their own journal (agent float / customer
    // funds) — the generic payment-collection journal must not double-post.
    await syncFinancialServiceRecordExecution(current, { userId: current.createdByUserId }).catch((error) => {
      console.error('Financial Services execution sync failed', current?.id, error?.message || error);
    });
  } else {
    await postPaymentIntentJournal(client, {
      tenantId: current.tenantId,
      branchId: current.branchId,
      userId: current.createdByUserId,
      payment: current,
      providerLabel: current.provider || current.adapter,
    });
  }
  return current;
}

function amountUpdatesFromPayload(payload = {}) {
  const data = {};
  if (payload?.settledGrossAmount != null && Number.isFinite(Number(payload.settledGrossAmount))) data.settledGrossAmount = Number(payload.settledGrossAmount);
  const fee = payload?.gatewayFeeAmount ?? payload?.feeAmount;
  if (fee != null && Number.isFinite(Number(fee))) {
    data.gatewayFeeAmount = Number(fee);
    data.feeAmount = Number(fee);
  }
  if (payload?.netPayoutAmount != null && Number.isFinite(Number(payload.netPayoutAmount))) data.netPayoutAmount = Number(payload.netPayoutAmount);
  if (payload?.providerEventId != null) data.providerEventId = String(payload.providerEventId);
  return data;
}

// Transition a payment status with validation + immutable event.
// Returns { payment, applied } — applied=false when the transition is a no-op
// or rejected (rejected transitions throw unless `soft` is set).
export async function transitionStatus(payment, toStatus, { source = 'system', payload = null, soft = false, client = prisma } = {}) {
  const fromStatus = payment.status;
  if (fromStatus === toStatus) return { payment, applied: false };
  if (!isValidTransition(fromStatus, toStatus)) {
    if (soft) return { payment, applied: false };
    const error = new Error(`Invalid payment status transition: ${fromStatus} -> ${toStatus}`);
    error.code = 'INVALID_STATUS_TRANSITION';
    throw error;
  }
  const lateConfirmation = TERMINAL_STATUSES.has(fromStatus) && ['SUCCESSFUL', 'SETTLED'].includes(toStatus);
  const updated = await client.paymentTransaction.update({
    where: { id: payment.id },
    data: {
      status: toStatus,
      ...amountUpdatesFromPayload(payload),
      ...(toStatus === 'SUCCESSFUL' || toStatus === 'SETTLED' ? { completedAt: payment.completedAt || new Date() } : {}),
      ...(toStatus === 'FAILED' || toStatus === 'EXPIRED' || toStatus === 'CANCELLED' ? { failureReason: payload?.reason || payment.failureReason } : {}),
    },
  });
  await recordEvent(updated, {
    fromStatus,
    toStatus,
    source,
    payload: lateConfirmation ? { ...(payload || {}), lateConfirmation: true } : payload,
    client,
  });
  if (['SUCCESSFUL', 'SETTLED'].includes(toStatus)) {
    const settled = await afterSuccessfulTransition(client, updated, { source, payload });
    return { payment: settled, applied: true };
  }
  return { payment: updated, applied: true };
}

function decryptAccountCredentials(account) {
  return decryptCredentials(account?.credentials);
}

function serializeAccount(account) {
  if (!account) return account;
  const { credentials, ...rest } = account;
  let credentialHints = {};
  let environment = account.config?.environment || 'live';
  try {
    const plain = decryptCredentials(credentials) || {};
    environment = plain.environment || account.config?.environment || environment;
    for (const [key, value] of Object.entries(plain)) {
      if (typeof value === 'string' && value) credentialHints[key] = `****${value.slice(-4)}`;
      else if (value && typeof value === 'object') credentialHints[key] = '****';
    }
  } catch { /* encrypted credentials unavailable — still return safe account shape */ }
  const baseUrl = String(process.env.BASE_URL || '').replace(/\/$/, '');
  return {
    ...rest,
    hasCredentials: Boolean(credentials && typeof credentials === 'object' && credentials.enc),
    credentialHints,
    environment,
    webhookUrl: baseUrl ? `${baseUrl}/api/payments/webhooks/${account.adapter}/tenants/${account.tenantId}` : null,
    methods: Array.isArray(account.methods) ? account.methods : [],
    capabilities: account.capabilities || {},
    config: account.config || {},
  };
}

// ---------- Merchant payment accounts ----------

export async function listMerchantAccounts(tenantId) {
  const accounts = await prisma.merchantPaymentAccount.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'asc' },
  });
  return accounts.map(serializeAccount);
}

export async function createMerchantAccount({ tenantId, userId, provider, adapter, label, country = 'UG', currency = 'UGX', accountNo, credentials = {}, methods = [], branchId = null, settlementAccount = null, config = {}, status = 'pending' }) {
  const adapterKey = String(adapter || provider || '').toLowerCase();
  const adapterImpl = getAdapter(adapterKey);
  if (adapterKey === 'mock' && process.env.NODE_ENV === 'production' && process.env.PAYMENTS_ENABLE_MOCK !== 'true') {
    const error = new Error('Sandbox payment accounts are not allowed in production');
    error.code = 'MOCK_NOT_ALLOWED';
    throw error;
  }
  let account = await prisma.merchantPaymentAccount.create({
    data: {
      tenantId,
      branchId: branchId || null,
      provider: String(provider || adapterKey),
      adapter: adapterKey,
      label: String(label || adapterImpl.name || adapterKey),
      country: String(country || 'UG').toUpperCase(),
      currency: String(currency || 'UGX').toUpperCase(),
      accountNo: accountNo || null,
      credentials: encryptCredentials(credentials || {}),
      methods: Array.isArray(methods) ? methods : [],
      capabilities: adapterImpl.capabilities ? adapterImpl.capabilities({ country, currency }) : {},
      status: ['pending', 'active', 'suspended', 'disabled'].includes(status) ? status : 'pending',
      settlementAccount: settlementAccount || null,
      config: config || {},
      createdByUserId: userId || null,
    },
  });
  if (account.status === 'active' && typeof adapterImpl.isConfigured === 'function') {
    const configured = adapterImpl.isConfigured({ ...account, credentials: credentials || {} }, credentials || {});
    if (!configured) {
      account = await prisma.merchantPaymentAccount.update({
        where: { id: account.id },
        data: { status: 'pending' },
      });
    }
  }
  return serializeAccount(account);
}

export async function updateMerchantAccount(tenantId, accountId, updates = {}) {
  const existing = await prisma.merchantPaymentAccount.findFirst({ where: { id: accountId, tenantId } });
  if (!existing) return null;
  const data = {};
  for (const key of ['label', 'country', 'currency', 'accountNo', 'settlementAccount', 'branchId']) {
    if (updates[key] !== undefined) data[key] = updates[key];
  }
  if (updates.country) data.country = String(updates.country).toUpperCase();
  if (updates.currency) data.currency = String(updates.currency).toUpperCase();
  if (updates.methods !== undefined) data.methods = Array.isArray(updates.methods) ? updates.methods : [];
  if (updates.config !== undefined) data.config = updates.config || {};
  if (updates.credentials && typeof updates.credentials === 'object' && Object.keys(updates.credentials).length) {
    data.credentials = encryptCredentials(updates.credentials);
  }
  if (updates.status && ['pending', 'active', 'suspended', 'disabled'].includes(updates.status)) {
    data.status = updates.status;
    data.isActive = updates.status !== 'disabled';
  }
  if (updates.isActive !== undefined) data.isActive = Boolean(updates.isActive);
  const account = await prisma.merchantPaymentAccount.update({ where: { id: accountId }, data });
  return serializeAccount(account);
}

export async function validateMerchantAccount(tenantId, accountId) {
  const account = await prisma.merchantPaymentAccount.findFirst({ where: { id: accountId, tenantId } });
  if (!account) return null;
  const adapter = getAdapter(account.adapter);
  const credentials = decryptAccountCredentials(account);
  const result = typeof adapter.validateCredentials === 'function'
    ? adapter.validateCredentials({ account: { ...account, credentials }, credentials })
    : { valid: typeof adapter.isConfigured === 'function' ? adapter.isConfigured({ ...account, credentials }, credentials) : true, missing: [] };
  return { account: serializeAccount(account), ...result };
}

export async function resolvePaymentAccount({ tenantId, accountId = null, method = null, channel = null, country = null, currency = null }) {
  if (accountId) {
    const account = await prisma.merchantPaymentAccount.findFirst({
      where: { id: accountId, tenantId, isActive: true, status: 'active' },
    });
    if (!account) {
      const error = new Error('Selected payment account is not active');
      error.code = 'ACCOUNT_NOT_ACTIVE';
      throw error;
    }
    return account;
  }
  const candidates = await prisma.merchantPaymentAccount.findMany({
    where: { tenantId, isActive: true, status: 'active' },
    orderBy: { createdAt: 'asc' },
  });
  const match = candidates.find((account) => {
    const adapter = getAdapter(account.adapter);
    const accountMethods = Array.isArray(account.methods) ? account.methods : [];
    if (method && accountMethods.length && !accountMethods.includes(method)) return false;
    return adapterSupports(adapter, { method, channel, country: country || account.country, currency: currency || account.currency });
  });
  if (!match) {
    const error = new Error('No active payment account supports this payment method, country and currency');
    error.code = 'NO_PAYMENT_ACCOUNT';
    throw error;
  }
  return match;
}

// ---------- Payment lifecycle ----------

export async function initiatePayment({
  tenantId, branchId = null, userId = null, accountId = null, deviceId = null,
  method, channel = null, amount, currency = null, country = null,
  msisdn = null, customerName = null, customerPhone = null, customerEmail = null,
  description = null, saleId = null, invoiceId = null, paymentInvoiceId = null, customerId = null,
  idempotencyKey = null, metadata = {},
}) {
  const normalizedAmount = Number(amount);
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    const error = new Error('A valid payment amount is required');
    error.code = 'INVALID_AMOUNT';
    throw error;
  }
  const normalizedMethod = String(method || '').toLowerCase();
  if (!normalizedMethod) {
    const error = new Error('Payment method is required');
    error.code = 'METHOD_REQUIRED';
    throw error;
  }

  if (idempotencyKey) {
    const existing = await prisma.paymentTransaction.findFirst({
      where: { tenantId, idempotencyKey: String(idempotencyKey) },
    });
    if (existing) return { payment: existing, deduplicated: true };
  }

  let paymentInvoice = null;
  if (paymentInvoiceId) {
    paymentInvoice = await prisma.paymentInvoice.findFirst({
      where: { id: paymentInvoiceId, tenantId },
      include: { customer: true },
    });
    if (!paymentInvoice) {
      const error = new Error('Payment invoice not found');
      error.code = 'INVOICE_NOT_FOUND';
      throw error;
    }
    if (paymentInvoice.status === 'void') {
      const error = new Error('Cannot collect against a void payment invoice');
      error.code = 'INVOICE_VOID';
      throw error;
    }
    const capacity = await invoiceCollectionCapacity(prisma, paymentInvoice);
    if (normalizedAmount > capacity.remaining + 0.005) {
      const error = new Error(`Payment amount exceeds the invoice balance (${capacity.remaining} ${paymentInvoice.currency} remaining)`);
      error.code = 'INVOICE_BALANCE_EXCEEDED';
      error.remaining = capacity.remaining;
      throw error;
    }
  }

  // Resolve account first so currency/country defaults come from it.
  const probeAccount = accountId
    ? await prisma.merchantPaymentAccount.findFirst({ where: { id: accountId, tenantId } })
    : null;
  const effectiveCountry = country || paymentInvoice?.country || probeAccount?.country || null;
  const effectiveCurrency = currency || paymentInvoice?.currency || probeAccount?.currency || null;
  const account = await resolvePaymentAccount({
    tenantId, accountId, method: normalizedMethod, channel, country: effectiveCountry, currency: effectiveCurrency,
  });
  const resolvedCountry = effectiveCountry || account.country || 'UG';
  const resolvedCurrency = effectiveCurrency || account.currency || 'UGX';

  const adapter = getAdapter(account.adapter);
  const resolvedChannel = channel || (normalizedMethod === 'qr' ? 'qr' : adapter.supportedChannels?.[0] || 'api');
  const isSoftPosIntent = ['softpos_intent', 'nfc'].includes(resolvedChannel) || (adapter.key === 'softpos' && resolvedChannel === 'api');
  const railType = isSoftPosIntent ? 'nfc_softpos_intent' : paymentInvoice ? 'split' : 'standard';
  const callbackToken = isSoftPosIntent ? crypto.randomBytes(24).toString('base64url') : null;
  const callbackTokenHash = callbackToken ? sha256(callbackToken) : null;

  customerName = customerName || paymentInvoice?.customer?.name || null;
  customerPhone = customerPhone || msisdn || paymentInvoice?.customer?.phone || null;
  customerId = customerId || paymentInvoice?.customerId || null;
  description = description || paymentInvoice?.description || (paymentInvoice ? `Payment for ${paymentInvoice.invoiceNo}` : null);

  const payment = await prisma.paymentTransaction.create({
    data: {
      tenantId,
      branchId: branchId || paymentInvoice?.branchId || account.branchId || null,
      accountId: account.id,
      deviceId: deviceId || null,
      createdByUserId: userId || null,
      reference: newReference(),
      idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
      provider: account.provider,
      adapter: account.adapter,
      method: normalizedMethod,
      channel: resolvedChannel,
      railType,
      country: String(resolvedCountry).toUpperCase(),
      currency: String(resolvedCurrency).toUpperCase(),
      amount: normalizedAmount,
      status: 'CREATED',
      msisdn: msisdn ? String(msisdn) : null,
      customerName,
      customerPhone,
      description,
      saleId: saleId || paymentInvoice?.saleId || null,
      invoiceId: invoiceId || null,
      paymentInvoiceId: paymentInvoice?.id || null,
      customerId,
      callbackTokenHash,
      nextPollAt: new Date(Date.now() + 15_000),
      metadata: metadata || {},
      expiresAt: ['ussd_push', 'qr', 'softpos_intent', 'nfc'].includes(resolvedChannel)
        ? new Date(Date.now() + (resolvedChannel === 'softpos_intent' || resolvedChannel === 'nfc' ? 5 : 10) * 60 * 1000)
        : null,
    },
  });
  if (callbackToken) payment.callbackToken = callbackToken;
  // QR payload needs the persisted reference.
  if (resolvedChannel === 'qr') {
    await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: { qrPayload: qrPayloadFor(payment) },
    });
    payment.qrPayload = qrPayloadFor(payment);
  }
  await recordEvent(payment, { type: 'status_change', toStatus: 'CREATED', source: 'api', payload: { method: normalizedMethod, channel: resolvedChannel } });

  const credentials = decryptAccountCredentials(account);
  try {
    const result = await adapter.initiate({
      payment,
      account,
      credentials,
      callbackUrl: `${process.env.BASE_URL || 'http://localhost:3000'}/api/payments/webhooks/${account.adapter}/tenants/${account.tenantId}`,
      mobileCallbackUrl: `${process.env.BASE_URL || 'http://localhost:3000'}/api/payments/intents/${encodeURIComponent(payment.reference)}/callback`,
      callbackToken,
    });
    const mappedStatus = ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'FAILED'].includes(result?.status)
      ? result.status
      : 'PENDING';
    const storedAppIntent = stripSoftPosCallbackToken(result?.appIntent);
    const updated = await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: result?.providerPaymentId ? String(result.providerPaymentId) : null,
        providerRef: result?.providerRef ? String(result.providerRef) : null,
        checkoutUrl: result?.checkoutUrl || null,
        feeAmount: result?.feeAmount != null ? Number(result.feeAmount) : null,
        gatewayFeeAmount: result?.gatewayFeeAmount ?? (result?.feeAmount != null ? Number(result.feeAmount) : null),
        settledGrossAmount: result?.settledGrossAmount != null ? Number(result.settledGrossAmount) : null,
        netPayoutAmount: result?.netPayoutAmount != null ? Number(result.netPayoutAmount) : null,
        metadata: {
          ...(payment.metadata || {}),
          ...(result?.raw != null ? { providerResponse: result.raw } : {}),
          ...(storedAppIntent ? { appIntent: storedAppIntent } : {}),
        },
      },
    });
    const { payment: transitioned } = await transitionStatus(updated, mappedStatus, {
      source: 'api',
      payload: {
        provider: account.provider,
        providerPaymentId: updated.providerPaymentId,
        settledGrossAmount: result?.settledGrossAmount,
        gatewayFeeAmount: result?.gatewayFeeAmount ?? result?.feeAmount,
        netPayoutAmount: result?.netPayoutAmount,
      },
    });
    transitioned._softPosIntent = result?.appIntent || null;
    transitioned._callbackToken = callbackToken;
    return { payment: transitioned, deduplicated: false };
  } catch (error) {
    const failed = await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: { failureReason: String(error?.message || 'Payment initiation failed').slice(0, 500) },
    });
    const { payment: transitioned } = await transitionStatus(failed, 'FAILED', {
      source: 'api',
      payload: { reason: String(error?.message || 'Payment initiation failed').slice(0, 300) },
    });
    transitioned._initiationError = error?.message;
    return { payment: transitioned, deduplicated: false };
  }
}

// Disbursement rail — sends money OUT to a customer (agent-banking payouts,
// refunds to wallets). Mirrors initiatePayment but has no invoice/sale linkage
// and calls the adapter's payout capability instead of a collection charge.
export async function initiatePayout({
  tenantId, branchId = null, userId = null, accountId = null,
  amount, currency = null, country = null,
  msisdn = null, customerName = null, customerPhone = null,
  description = null, customerId = null, idempotencyKey = null, metadata = {},
}) {
  const normalizedAmount = Number(amount);
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    const error = new Error('A valid payout amount is required');
    error.code = 'INVALID_AMOUNT';
    throw error;
  }
  if (!msisdn && !customerPhone) {
    const error = new Error('A destination phone number is required for mobile money payouts');
    error.code = 'MSISDN_REQUIRED';
    throw error;
  }
  if (idempotencyKey) {
    const existing = await prisma.paymentTransaction.findFirst({
      where: { tenantId, idempotencyKey: String(idempotencyKey) },
    });
    if (existing) return { payment: existing, deduplicated: true };
  }

  const probeAccount = accountId
    ? await prisma.merchantPaymentAccount.findFirst({ where: { id: accountId, tenantId } })
    : null;
  const effectiveCountry = country || probeAccount?.country || null;
  const effectiveCurrency = currency || probeAccount?.currency || null;
  const account = await resolvePaymentAccount({
    tenantId, accountId, method: 'mobile_money', country: effectiveCountry, currency: effectiveCurrency,
  });
  const adapter = getAdapter(account.adapter);
  if (typeof adapter.payout !== 'function') {
    const error = new Error(`${adapter.name || account.adapter} does not support payouts yet`);
    error.code = 'PAYOUT_NOT_SUPPORTED';
    throw error;
  }
  const resolvedCountry = effectiveCountry || account.country || 'UG';
  const resolvedCurrency = effectiveCurrency || account.currency || 'UGX';
  customerPhone = customerPhone || msisdn || null;

  const payment = await prisma.paymentTransaction.create({
    data: {
      tenantId,
      branchId: branchId || account.branchId || null,
      accountId: account.id,
      createdByUserId: userId || null,
      reference: newReference(),
      idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
      provider: account.provider,
      adapter: account.adapter,
      method: 'mobile_money',
      channel: 'api',
      railType: 'payout',
      country: String(resolvedCountry).toUpperCase(),
      currency: String(resolvedCurrency).toUpperCase(),
      amount: normalizedAmount,
      status: 'CREATED',
      msisdn: msisdn ? String(msisdn) : (customerPhone ? String(customerPhone) : null),
      customerName,
      customerPhone,
      description,
      customerId,
      metadata: metadata || {},
      nextPollAt: new Date(Date.now() + 15_000),
    },
  });
  await recordEvent(payment, { type: 'status_change', toStatus: 'CREATED', source: 'api', payload: { railType: 'payout' } });

  const credentials = decryptAccountCredentials(account);
  try {
    const result = await adapter.payout({ payment, account, credentials });
    const mappedStatus = ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'SUCCESSFUL', 'FAILED'].includes(result?.status)
      ? result.status
      : 'PENDING';
    const updated = await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: result?.providerPaymentId ? String(result.providerPaymentId) : null,
        providerRef: result?.providerRef ? String(result.providerRef) : payment.reference,
        feeAmount: result?.feeAmount != null ? Number(result.feeAmount) : null,
        gatewayFeeAmount: result?.gatewayFeeAmount ?? (result?.feeAmount != null ? Number(result.feeAmount) : null),
        metadata: {
          ...(payment.metadata || {}),
          ...(result?.raw != null ? { providerResponse: result.raw } : {}),
        },
      },
    });
    const { payment: transitioned } = await transitionStatus(updated, mappedStatus, {
      source: 'api',
      payload: {
        provider: account.provider,
        providerPaymentId: updated.providerPaymentId,
        railType: 'payout',
      },
    });
    return { payment: transitioned, deduplicated: false };
  } catch (error) {
    const failed = await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: { failureReason: String(error?.message || 'Payout initiation failed').slice(0, 500) },
    });
    const { payment: transitioned } = await transitionStatus(failed, 'FAILED', {
      source: 'api',
      payload: { reason: String(error?.message || 'Payout initiation failed').slice(0, 300), railType: 'payout' },
    });
    transitioned._initiationError = error?.message;
    return { payment: transitioned, deduplicated: false };
  }
}

export async function getPayment(tenantId, paymentId) {
  return prisma.paymentTransaction.findFirst({ where: { id: paymentId, tenantId } });
}

export async function listPayments(tenantId, { status = null, method = null, provider = null, branchId = null, from = null, to = null, search = null, page = 1, pageSize = 25 } = {}) {
  const where = { tenantId };
  if (status) where.status = String(status).toUpperCase();
  if (method) where.method = String(method).toLowerCase();
  if (provider) where.provider = String(provider).toLowerCase();
  if (branchId) where.branchId = branchId;
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to) where.createdAt.lte = new Date(to);
  }
  if (search) {
    where.OR = [
      { reference: { contains: search, mode: 'insensitive' } },
      { customerName: { contains: search, mode: 'insensitive' } },
      { customerPhone: { contains: search, mode: 'insensitive' } },
      { msisdn: { contains: search, mode: 'insensitive' } },
      { providerPaymentId: { contains: search, mode: 'insensitive' } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, page) - 1) * pageSize,
      take: Math.min(100, Math.max(1, pageSize)),
    }),
    prisma.paymentTransaction.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function paymentSummary(tenantId, { from = null, to = null } = {}) {
  const where = { tenantId };
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to) where.createdAt.lte = new Date(to);
  }
  const [byStatus, byMethod, byProvider, totals] = await Promise.all([
    prisma.paymentTransaction.groupBy({ by: ['status'], where, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.groupBy({ by: ['method'], where, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.groupBy({ by: ['provider'], where, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.aggregate({ where, _sum: { amount: true, feeAmount: true }, _count: true }),
  ]);
  const successfulWhere = { ...where, status: { in: ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'] } };
  const [successful, pending, failed, refundedAgg] = await Promise.all([
    prisma.paymentTransaction.aggregate({ where: successfulWhere, _sum: { amount: true, feeAmount: true }, _count: true }),
    prisma.paymentTransaction.count({ where: { ...where, status: { in: ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'CREATED'] } } }),
    prisma.paymentTransaction.count({ where: { ...where, status: { in: ['FAILED', 'EXPIRED', 'CANCELLED'] } } }),
    prisma.paymentRefund.aggregate({ where: { tenantId, status: 'SUCCESSFUL', ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}) }, _sum: { amount: true } }),
  ]);
  return {
    totals: {
      count: totals._count,
      volume: Number(totals._sum.amount || 0),
      fees: Number(totals._sum.feeAmount || 0),
    },
    successful: {
      count: successful._count,
      volume: Number(successful._sum.amount || 0),
      fees: Number(successful._sum.feeAmount || 0),
    },
    pendingCount: pending,
    failedCount: failed,
    refunded: Number(refundedAgg._sum.amount || 0),
    byStatus: byStatus.map((row) => ({ status: row.status, count: row._count, volume: Number(row._sum.amount || 0) })),
    byMethod: byMethod.map((row) => ({ method: row.method, count: row._count, volume: Number(row._sum.amount || 0) })),
    byProvider: byProvider.map((row) => ({ provider: row.provider, count: row._count, volume: Number(row._sum.amount || 0) })),
  };
}

const POLL_DELAYS_MS = [15_000, 45_000, 120_000, 300_000, 900_000];
const MAX_POLL_ATTEMPTS = 20;

function nextPollTime(pollAttempts, terminal = false) {
  if (terminal || pollAttempts >= MAX_POLL_ATTEMPTS) return null;
  const delay = POLL_DELAYS_MS[Math.min(POLL_DELAYS_MS.length - 1, Math.max(0, pollAttempts - 1))];
  return new Date(Date.now() + delay);
}

export async function refreshPaymentStatus(tenantId, paymentId) {
  const payment = await prisma.paymentTransaction.findFirst({ where: { id: paymentId, tenantId } });
  if (!payment) return null;
  if (['SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(payment.status)) {
    return payment; // terminal-ish states are not re-queried except late-confirmation handling
  }
  const account = payment.accountId
    ? await prisma.merchantPaymentAccount.findUnique({ where: { id: payment.accountId } })
    : null;
  const adapter = getAdapter(payment.adapter);
  const credentials = decryptAccountCredentials(account);
  try {
    const result = await adapter.getStatus({ payment, account, credentials });
    const pollAttempts = Number(payment.pollAttempts || 0) + 1;
    const targetStatus = result?.status && result.status !== payment.status && isValidTransition(payment.status, result.status)
      ? result.status
      : payment.status;
    const terminal = ['SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(targetStatus);
    const updated = await prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        lastPolledAt: new Date(),
        pollAttempts,
        nextPollAt: nextPollTime(pollAttempts, terminal),
        ...(result?.feeAmount != null && payment.feeAmount == null ? { feeAmount: Number(result.feeAmount), gatewayFeeAmount: Number(result.feeAmount) } : {}),
        ...(result?.gatewayFeeAmount != null ? { gatewayFeeAmount: Number(result.gatewayFeeAmount) } : {}),
        ...(result?.settledGrossAmount != null ? { settledGrossAmount: Number(result.settledGrossAmount) } : {}),
        ...(result?.netPayoutAmount != null ? { netPayoutAmount: Number(result.netPayoutAmount) } : {}),
      },
    });
    if (targetStatus !== payment.status) {
      const { payment: transitioned } = await transitionStatus(updated, targetStatus, {
        source: 'system',
        payload: {
          via: 'status_query',
          provider: payment.provider,
          settledGrossAmount: result?.settledGrossAmount,
          gatewayFeeAmount: result?.gatewayFeeAmount ?? result?.feeAmount,
          netPayoutAmount: result?.netPayoutAmount,
        },
      });
      return transitioned;
    }
    return updated;
  } catch {
    return payment; // status query failure never breaks the read path
  }
}

export async function cancelPayment(tenantId, paymentId, { userId = null, reason = null } = {}) {
  const payment = await prisma.paymentTransaction.findFirst({ where: { id: paymentId, tenantId } });
  if (!payment) return null;
  if (!['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED', 'CREATED'].includes(payment.status)) {
    const error = new Error(`Payment cannot be cancelled from status ${payment.status}`);
    error.code = 'INVALID_STATUS_TRANSITION';
    throw error;
  }
  const account = payment.accountId ? await prisma.merchantPaymentAccount.findUnique({ where: { id: payment.accountId } }) : null;
  const adapter = getAdapter(payment.adapter);
  let providerCancelled = false;
  try {
    const result = await adapter.cancel({ payment, account, credentials: decryptAccountCredentials(account) });
    providerCancelled = result?.supported !== false;
  } catch { /* provider cancel is best-effort */ }
  const { payment: updated } = await transitionStatus(payment, 'CANCELLED', {
    source: 'api',
    payload: { reason: reason || null, providerCancelSupported: providerCancelled, cancelledBy: userId },
  });
  return updated;
}

export async function refundPayment(tenantId, paymentId, { amount = null, reason = null, userId = null } = {}) {
  const payment = await prisma.paymentTransaction.findFirst({
    where: { id: paymentId, tenantId },
    include: { refunds: true },
  });
  if (!payment) return null;
  if (!['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
    const error = new Error(`Payment in status ${payment.status} cannot be refunded`);
    error.code = 'INVALID_STATUS_TRANSITION';
    throw error;
  }
  const refundedTotal = payment.refunds.filter((r) => r.status === 'SUCCESSFUL').reduce((sum, r) => sum + Number(r.amount), 0);
  const refundable = Number(payment.amount) - refundedTotal;
  const refundAmount = amount == null ? refundable : Number(amount);
  if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > refundable + 0.0001) {
    const error = new Error(`Refund amount must be between 0 and ${refundable}`);
    error.code = 'INVALID_AMOUNT';
    throw error;
  }

  const refund = await prisma.paymentRefund.create({
    data: {
      paymentId: payment.id,
      tenantId,
      amount: refundAmount,
      currency: payment.currency,
      status: 'PENDING',
      reason: reason || null,
      createdByUserId: userId || null,
    },
  });

  const account = payment.accountId ? await prisma.merchantPaymentAccount.findUnique({ where: { id: payment.accountId } }) : null;
  const adapter = getAdapter(payment.adapter);
  try {
    const result = await adapter.refund({
      payment,
      amount: refundAmount,
      account,
      credentials: decryptAccountCredentials(account),
    });
    if (result?.supported === false) throw new Error('Provider does not support refunds via API');
    const newRefundedTotal = refundedTotal + refundAmount;
    const isFull = newRefundedTotal >= Number(payment.amount) - 0.0001;
    await prisma.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'SUCCESSFUL', providerRefundId: result?.providerRefundId || null },
    });
    const { payment: updated } = await transitionStatus(payment, isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED', {
      source: 'api',
      payload: { refundId: refund.id, amount: refundAmount, providerRefundId: result?.providerRefundId || null },
    });
    return { refund: await prisma.paymentRefund.findUnique({ where: { id: refund.id } }), payment: updated };
  } catch (error) {
    await prisma.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'FAILED' },
    });
    await recordEvent(payment, {
      type: 'refund',
      source: 'api',
      payload: { refundId: refund.id, amount: refundAmount, error: String(error?.message || 'Refund failed').slice(0, 300) },
    });
    const err = new Error(error?.message || 'Refund failed');
    err.code = 'REFUND_FAILED';
    err.refund = refund;
    throw err;
  }
}

// ---------- Webhooks ----------

function webhookPayloadHash(rawBody, payload) {
  const raw = rawBody != null ? rawBody : JSON.stringify(payload ?? {});
  return crypto.createHash('sha256').update(Buffer.isBuffer(raw) ? raw : String(raw)).digest('hex');
}

function webhookDedupeId(provider, event, index, payloadHash) {
  const explicit = event?.providerEventId || event?.raw?.event_id || event?.raw?.id || event?.raw?.eventId;
  if (explicit != null && String(explicit).trim()) return `${provider}:${String(explicit).slice(0, 180)}`;
  return `${provider}:payload:${payloadHash}:${index}`;
}

function webhookReferenceCandidates(payload) {
  const probe = payload?.data && typeof payload.data === 'object' ? payload.data : payload || {};
  const outer = payload && typeof payload === 'object' ? payload : {};
  return {
    reference: probe?.customer_reference || probe?.reference || probe?.merchant_reference || probe?.client_reference || probe?.clientReference || probe?.order_merchant_reference || probe?.OrderMerchantReference || probe?.transaction_reference || outer?.reference || null,
    providerPaymentId: probe?.internal_reference || probe?.order_tracking_id || probe?.OrderTrackingId || probe?.providerPaymentId || probe?.provider_payment_id || probe?.checkoutId || probe?.checkout_id || probe?.transaction_reference || null,
  };
}

async function resolveWebhookAccount({ adapterKey, reference, providerPaymentId, tenantIdHint = null, accountIdHint = null }) {
  if (reference || providerPaymentId) {
    const existing = await prisma.paymentTransaction.findFirst({
      where: {
        OR: [
          ...(reference ? [{ reference: String(reference) }] : []),
          ...(providerPaymentId ? [{ providerPaymentId: String(providerPaymentId) }] : []),
          ...(providerPaymentId ? [{ providerRef: String(providerPaymentId) }] : []),
        ],
      },
      include: { account: true },
    });
    if (existing) return { account: existing.account || null, tenantId: existing.tenantId };
  }
  if (accountIdHint) {
    const hinted = await prisma.merchantPaymentAccount.findFirst({
      where: { id: accountIdHint, ...(tenantIdHint ? { tenantId: tenantIdHint } : {}), adapter: adapterKey },
    });
    if (hinted) return { account: hinted, tenantId: hinted.tenantId };
  }
  if (tenantIdHint) {
    const candidates = await prisma.merchantPaymentAccount.findMany({
      where: { tenantId: tenantIdHint, adapter: adapterKey, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    const account = candidates.find((candidate) => candidate.status === 'active') || candidates[0] || null;
    if (account) return { account, tenantId: tenantIdHint };
  }
  return { account: null, tenantId: tenantIdHint || null };
}

// Process an inbound provider webhook. Verifies the signature through the
// adapter, logs the raw payload, dedupes provider event ids, resolves the
// payment and applies verified status transitions inside a DB transaction.
export async function applyProviderWebhook({ provider, payload, headers = {}, rawBody = null, webhookUrl = null, tenantIdHint = null, accountIdHint = null }) {
  const adapterKey = String(provider || '').toLowerCase();
  const adapter = getAdapter(adapterKey);
  const enrichedPayload = payload && typeof payload === 'object'
    ? { ...payload, __headers: headers }
    : { data: payload, __headers: headers };
  const { reference, providerPaymentId } = webhookReferenceCandidates(payload);
  const resolved = await resolveWebhookAccount({ adapterKey, reference, providerPaymentId, tenantIdHint, accountIdHint });
  let account = resolved.account;
  let tenantId = resolved.tenantId;

  const credentials = decryptAccountCredentials(account);
  const verification = adapter.verifyWebhook
    ? adapter.verifyWebhook({
        payload: enrichedPayload,
        headers,
        rawBody,
        account,
        credentials,
        webhookUrl: webhookUrl || `${process.env.BASE_URL || ''}/api/payments/webhooks/${adapterKey}`,
      })
    : { valid: false, reason: 'adapter_does_not_verify', events: [] };

  const payloadHash = webhookPayloadHash(rawBody, payload);
  const log = await prisma.paymentWebhookLog.create({
    data: {
      provider: adapterKey,
      tenantId,
      signatureValid: Boolean(verification.valid),
      payload: payload ?? {},
      processed: false,
    },
  });

  if (!verification.valid) {
    await prisma.paymentWebhookLog.update({ where: { id: log.id }, data: { error: verification.reason || 'invalid_signature' } });
    return { accepted: false, reason: verification.reason || 'invalid_signature', logId: log.id };
  }

  const events = Array.isArray(verification.events) ? verification.events : [];
  const prepared = [];
  let duplicates = 0;
  for (const [index, event] of events.entries()) {
    const providerEventId = webhookDedupeId(adapterKey, event, index, payloadHash);
    const existingEvent = await prisma.paymentWebhookEvent.findUnique({
      where: { provider_providerEventId: { provider: adapterKey, providerEventId } },
    });
    if (existingEvent?.status === 'processed') {
      duplicates += 1;
      continue;
    }
    if (!existingEvent) {
      await prisma.paymentWebhookEvent.create({
        data: {
          provider: adapterKey,
          providerEventId,
          eventType: event?.eventType || event?.raw?.event || null,
          tenantId,
          signatureValid: true,
          status: 'received',
          payloadHash,
          payload: event?.raw ?? event ?? {},
        },
      });
    }

    const payment = await prisma.paymentTransaction.findFirst({
      where: {
        OR: [
          ...(event.providerPaymentId ? [{ providerPaymentId: String(event.providerPaymentId) }] : []),
          ...(event.reference ? [{ reference: String(event.reference) }] : []),
          ...(event.providerRef ? [{ providerRef: String(event.providerRef) }] : []),
        ],
      },
      include: { account: true },
    });
    if (!payment) {
      await prisma.paymentWebhookEvent.update({
        where: { provider_providerEventId: { provider: adapterKey, providerEventId } },
        data: { status: 'failed', error: 'payment_not_found', processedAt: new Date() },
      }).catch(() => {});
      continue;
    }

    let targetStatus = event.status;
    let statusResult = null;
    // For providers that ask us to confirm via status API (e.g. Pesapal IPN),
    // never trust the webhook status alone.
    if (verification.verifyViaStatusApi) {
      const eventAccount = payment.account || account;
      const eventCredentials = decryptAccountCredentials(eventAccount);
      try {
        statusResult = await adapter.getStatus({ payment, account: eventAccount, credentials: eventCredentials });
        if (statusResult?.status) targetStatus = statusResult.status;
      } catch { /* keep webhook-derived status */ }
    }
    if (!targetStatus || !PUBLIC_PAYMENT_STATUSES.has(targetStatus)) {
      await prisma.paymentWebhookEvent.update({
        where: { provider_providerEventId: { provider: adapterKey, providerEventId } },
        data: { status: 'failed', error: 'invalid_or_missing_status', paymentId: payment.id, tenantId: payment.tenantId, processedAt: new Date() },
      }).catch(() => {});
      continue;
    }

    prepared.push({
      providerEventId,
      event,
      payment,
      targetStatus,
      payload: {
        provider: adapterKey,
        providerEvent: event.raw ?? null,
        providerEventId,
        viaStatusApi: Boolean(verification.verifyViaStatusApi),
        settledGrossAmount: statusResult?.settledGrossAmount ?? event.settledGrossAmount,
        gatewayFeeAmount: statusResult?.gatewayFeeAmount ?? statusResult?.feeAmount ?? event.gatewayFeeAmount ?? event.feeAmount,
        netPayoutAmount: statusResult?.netPayoutAmount ?? event.netPayoutAmount,
      },
    });
    tenantId = tenantId || payment.tenantId;
  }

  let applied = 0;
  if (prepared.length) {
    await prisma.$transaction(async (tx) => {
      for (const job of prepared) {
        await tx.$queryRaw`SELECT id FROM payment_transactions WHERE id = ${job.payment.id} FOR UPDATE`;
        const lockedPayment = await tx.paymentTransaction.findUnique({ where: { id: job.payment.id } });
        if (!lockedPayment) continue;
        const { applied: didApply } = await transitionStatus(lockedPayment, job.targetStatus, {
          source: 'webhook',
          payload: job.payload,
          soft: true,
          client: tx,
        });
        if (didApply) applied += 1;
        await tx.paymentWebhookEvent.update({
          where: { provider_providerEventId: { provider: adapterKey, providerEventId: job.providerEventId } },
          data: { status: 'processed', paymentId: lockedPayment.id, tenantId: lockedPayment.tenantId, processedAt: new Date(), error: null },
        });
      }
    });
  }

  await prisma.paymentWebhookLog.update({ where: { id: log.id }, data: { processed: true, tenantId: tenantId || undefined } });
  return { accepted: true, applied, duplicates, logId: log.id };
}

// Mobile app-to-app callback. This is deliberately only a UI hint: it can move
// an intent to PROCESSING (or FAILED for an on-device decline), but it can
// never mark a payment successful. Settlement still requires a verified
// provider webhook or an authoritative provider status response.
export async function applyMobilePaymentCallback(reference, { status = null, callbackToken = null, raw = null } = {}) {
  const payment = await prisma.paymentTransaction.findUnique({ where: { reference: String(reference || '') } });
  if (!payment) return { accepted: false, reason: 'payment_not_found' };
  if (!payment.callbackTokenHash) return { accepted: false, reason: 'callback_not_supported' };
  const providedHash = callbackToken ? sha256(callbackToken) : null;
  const validToken = providedHash && providedHash.length === payment.callbackTokenHash.length && crypto.timingSafeEqual(Buffer.from(providedHash), Buffer.from(payment.callbackTokenHash));
  if (!validToken) return { accepted: false, reason: 'invalid_callback_token' };

  await recordEvent(payment, {
    type: 'mobile_callback',
    source: 'mobile_app',
    payload: { status: status || null, uiHint: true, raw: raw || null },
  });

  const normalized = String(status || '').toLowerCase();
  let targetStatus = null;
  if (['approved', 'processing', 'on_device_approved', 'success_pending_confirmation'].includes(normalized)) targetStatus = 'PROCESSING';
  if (['failed', 'declined', 'cancelled', 'canceled', 'timeout'].includes(normalized)) targetStatus = 'FAILED';
  if (!targetStatus) return { accepted: true, payment, hintApplied: false };

  const { payment: updated, applied } = await transitionStatus(payment, targetStatus, {
    source: 'mobile_app',
    payload: { uiHint: true, callbackStatus: normalized, raw: raw || null },
    soft: true,
  });
  return { accepted: true, payment: updated, hintApplied: applied };
}

// ---------- QR ----------

export function buildQrPayload(payment) {
  return qrPayloadFor(payment);
}

// ---------- Sweeper ----------

// Expire stale pending intents. Called by the scheduled task; also runnable
// on demand. Late provider confirmations still land via webhook/status query.
export async function expireStalePayments({ olderThanMinutes = 10 } = {}) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  const stale = await prisma.paymentTransaction.findMany({
    where: {
      status: { in: ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'CREATED'] },
      createdAt: { lt: cutoff },
      OR: [{ expiresAt: null }, { expiresAt: { lt: new Date() } }],
    },
    take: 200,
  });
  let expired = 0;
  for (const payment of stale) {
    try {
      await transitionStatus(payment, 'EXPIRED', {
        source: 'sweep',
        payload: { reason: 'Payment request expired before provider confirmation' },
      });
      expired += 1;
    } catch { /* invalid transition — skip */ }
  }
  return { expired, scanned: stale.length };
}

// ---------- Reconciliation polling ----------

// Poll providers for intents whose webhook may have been dropped. Backoff is
// per-payment via nextPollAt; successful/terminal intents are not re-polled.
export async function pollDuePayments({ limit = 50 } = {}) {
  const now = new Date();
  const payments = await prisma.paymentTransaction.findMany({
    where: {
      status: { in: ['CREATED', 'PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED'] },
      OR: [{ nextPollAt: null }, { nextPollAt: { lte: now } }],
      pollAttempts: { lt: MAX_POLL_ATTEMPTS },
    },
    orderBy: [{ nextPollAt: 'asc' }, { createdAt: 'asc' }],
    take: Math.min(200, Math.max(1, Number(limit) || 50)),
  });
  let refreshed = 0;
  let transitioned = 0;
  for (const payment of payments) {
    const before = payment.status;
    const updated = await refreshPaymentStatus(payment.tenantId, payment.id);
    if (updated) refreshed += 1;
    if (updated && updated.status !== before) transitioned += 1;
  }
  return { scanned: payments.length, refreshed, transitioned };
}

export async function runScheduledPaymentMaintenance({ olderThanMinutes = 10, pollLimit = 50 } = {}) {
  const [sweep, poll, ledger] = await Promise.all([
    expireStalePayments({ olderThanMinutes }),
    pollDuePayments({ limit: pollLimit }),
    retryPaymentLedger({ limit: 50 }),
  ]);
  return { sweep, poll, ledger };
}

// ---------- Reconciliation ----------

export async function reconciliationData(tenantId) {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - 15 * 60 * 1000);
  const [byStatus, stalePending, missingProviderRef, successfulUnsettled, recentInvalidWebhooks, refunds] = await Promise.all([
    prisma.paymentTransaction.groupBy({ by: ['status'], where: { tenantId }, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.findMany({
      where: { tenantId, status: { in: ['PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING'] }, createdAt: { lt: staleCutoff } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    }),
    prisma.paymentTransaction.count({ where: { tenantId, status: { in: ['PENDING', 'CUSTOMER_ACTION_REQUIRED'] }, providerPaymentId: null, createdAt: { lt: staleCutoff } } }),
    prisma.paymentTransaction.findMany({
      where: { tenantId, status: { in: ['SUCCESSFUL'] } },
      orderBy: { completedAt: 'asc' },
      take: 50,
    }),
    prisma.paymentWebhookLog.count({
      where: { tenantId, signatureValid: false, receivedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
    }),
    prisma.paymentRefund.groupBy({ by: ['status'], where: { tenantId }, _count: true, _sum: { amount: true } }),
  ]);
  return {
    byStatus: byStatus.map((row) => ({ status: row.status, count: row._count, volume: Number(row._sum.amount || 0) })),
    stalePending,
    missingProviderRefCount: missingProviderRef,
    successfulAwaitingSettlement: successfulUnsettled,
    invalidWebhooks24h: recentInvalidWebhooks,
    refunds: refunds.map((row) => ({ status: row.status, count: row._count, volume: Number(row._sum.amount || 0) })),
  };
}

// ---------- Devices ----------

export async function registerDevice({ tenantId, branchId = null, accountId = null, provider, name, deviceRef = null, meta = {} }) {
  return prisma.paymentDevice.create({
    data: {
      tenantId,
      branchId: branchId || null,
      accountId: accountId || null,
      provider: String(provider || '').toLowerCase(),
      name: String(name || 'Payment device'),
      deviceRef: deviceRef || null,
      meta: meta || {},
    },
  });
}

export async function listDevices(tenantId, { branchId = null } = {}) {
  return prisma.paymentDevice.findMany({
    where: { tenantId, ...(branchId ? { branchId } : {}) },
    orderBy: { createdAt: 'desc' },
  });
}

export { listAdapters, PUBLIC_PAYMENT_STATUSES };
