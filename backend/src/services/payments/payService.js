import prisma from '../../db.js';
import {
  initiatePayment, initiatePayout, refreshPaymentStatus,
  getPayment, listPayments, paymentSummary, cancelPayment, refundPayment,
  applyProviderWebhook, resolvePaymentAccount,
} from './orchestrator.js';
import { getAdapter } from './registry.js';
import { decryptCredentials } from './credentialCrypto.js';

// =====================================================
// JibuSales Pay service API
// =====================================================
// The single surface other modules use to move money. Callers describe the
// business intent (collect from a customer, disburse to a customer, check a
// payment, inspect connected accounts); provider/network adapters, credential
// handling, idempotency and status machines stay behind this facade. When real
// network providers are onboarded, only the adapters change — consumers do not.
// =====================================================

const fail = (message, code = 'PAY_ERROR', statusCode = 400) =>
  Object.assign(new Error(message), { code, statusCode });

// Collect money FROM a customer (agent cash-in, invoice payment, checkout).
// Defaults to a mobile-money collection; callers may pass method/channel and
// linkage fields (deviceId, saleId, invoiceId, paymentInvoiceId) — everything
// is forwarded to the orchestrator, which resolves the connected account.
export async function collect({
  tenantId, branchId = null, userId = null, accountId = null,
  amount, currency = null, country = null,
  msisdn = null, customerName = null, customerPhone = null, customerEmail = null,
  description = null, customerId = null, idempotencyKey = null, metadata = {},
  ...rest
}) {
  return initiatePayment({
    tenantId, branchId, userId, accountId,
    method: 'mobile_money', amount, currency, country,
    msisdn, customerName, customerPhone, customerEmail,
    description, customerId, idempotencyKey, metadata,
    ...rest,
  });
}

// Send money TO a customer (agent cash-out, bill payout).
export async function disburse({
  tenantId, branchId = null, userId = null, accountId = null,
  amount, currency = null, country = null,
  msisdn = null, customerName = null, customerPhone = null,
  description = null, customerId = null, idempotencyKey = null, metadata = {},
  ...rest
}) {
  return initiatePayout({
    tenantId, branchId, userId, accountId,
    amount, currency, country,
    msisdn, customerName, customerPhone,
    description, customerId, idempotencyKey, metadata,
    ...rest,
  });
}

// Poll the provider for the latest payment status (webhooks remain the
// primary sync path; this is the manual/on-demand refresh).
export async function syncStatus(tenantId, paymentId) {
  return refreshPaymentStatus(tenantId, paymentId);
}

// Which connected account would handle a payment with these characteristics —
// used before initiating when the caller wants to preview the rail.
export async function resolveAccount({ tenantId, accountId = null, method = null, channel = null, country = null, currency = null }) {
  return resolvePaymentAccount({ tenantId, accountId, method, channel, country, currency });
}

// Read a payment by id — tenant-scoped, returns null when not found.
export async function findPayment(tenantId, paymentId) {
  const payment = await getPayment(tenantId, paymentId);
  return payment || null;
}

// Search the tenant's payment ledger. Filters: status, method, provider,
// branchId, from, to (dates), search (reference/customer), page, pageSize.
export async function searchPayments(tenantId, filters = {}) {
  return listPayments(tenantId, filters);
}

// Aggregate totals for a period — used by dashboards and reconciliation.
export async function summarize(tenantId, { from = null, to = null } = {}) {
  return paymentSummary(tenantId, { from, to });
}

// Cancel a payment that has not reached a terminal state.
export async function cancel(tenantId, paymentId, { userId = null, reason = null } = {}) {
  return cancelPayment(tenantId, paymentId, { userId, reason });
}

// Refund a settled payment (full or partial).
export async function refund(tenantId, paymentId, { amount = null, reason = null, userId = null } = {}) {
  return refundPayment(tenantId, paymentId, { amount, reason, userId });
}

// Provider webhook ingress — adapters verify signatures inside; this is the
// single entry point payment providers POST to (via routes/payments webhooks).
export async function handleProviderWebhook({ provider, payload, headers = {}, rawBody = null, webhookUrl = null, tenantIdHint = null, accountIdHint = null }) {
  return applyProviderWebhook({ provider, payload, headers, rawBody, webhookUrl, tenantIdHint, accountIdHint });
}

// Connected payment accounts visible to tenant modules — non-secret metadata
// only. Used by Financial Services float linking.
export async function listConnectedAccounts(tenantId) {
  return prisma.merchantPaymentAccount.findMany({
    where: { tenantId, isActive: true },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, provider: true, adapter: true, label: true,
      country: true, currency: true, status: true, methods: true,
      accountNo: true, branchId: true, createdAt: true,
    },
  });
}

// Live balance on a connected account as reported by the provider.
// Throws PAY_ERROR when the account or adapter cannot report balances.
export async function getConnectedAccountBalance(tenantId, accountId, currency = 'UGX') {
  const account = await prisma.merchantPaymentAccount.findFirst({ where: { id: accountId, tenantId } });
  if (!account) throw fail('The connected payment account no longer exists.', 'ACCOUNT_NOT_FOUND', 404);
  const adapter = getAdapter(account.adapter);
  if (typeof adapter.getWalletBalance !== 'function') {
    throw fail(`${adapter.name || account.adapter} cannot report wallet balances.`, 'BALANCE_UNSUPPORTED');
  }
  const credentials = decryptCredentials(account.credentials) || {};
  return adapter.getWalletBalance({ account: { ...account, credentials }, credentials, currency });
}

// Pre-flight capacity check for disbursements: returns the provider-reported
// balance so callers can reject payouts the connected float cannot cover.
// supported=false means the adapter cannot report balances — callers decide
// whether to proceed.
export async function checkPayoutCapacity(tenantId, accountId, amount, currency = 'UGX') {
  try {
    const result = await getConnectedAccountBalance(tenantId, accountId, currency);
    const balance = Number(result?.balance);
    return {
      supported: true,
      balance: Number.isFinite(balance) ? balance : null,
      currency: result?.currency || currency,
      sufficient: Number.isFinite(balance) ? balance >= Number(amount) : null,
    };
  } catch (error) {
    if (error?.code === 'BALANCE_UNSUPPORTED') return { supported: false, balance: null, sufficient: null };
    throw error;
  }
}
