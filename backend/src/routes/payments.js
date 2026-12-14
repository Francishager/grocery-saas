import { Router } from 'express';
import prisma from '../db.js';
import { authenticateToken, requirePermission, requireAnyPermission, requireTenant, requireFeature } from '../../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { handleBranchError, resolveBranchScope } from '../utils/branchAccess.js';
import { auditLog } from '../utils/audit.js';
import {
  applyMobilePaymentCallback,
  applyProviderWebhook,
  buildQrPayload,
  cancelPayment,
  createMerchantAccount,
  expireStalePayments,
  getPayment,
  initiatePayment,
  listDevices,
  listMerchantAccounts,
  listPayments,
  listAdapters,
  paymentSummary,
  reconciliationData,
  refreshPaymentStatus,
  refundPayment,
  registerDevice,
  updateMerchantAccount,
  validateMerchantAccount,
} from '../services/payments/orchestrator.js';
import { PUBLIC_PAYMENT_STATUSES } from '../services/payments/orchestrator.js';
import {
  createPaymentInvoice,
  getPaymentInvoice,
  invoiceCollectionCapacity,
  listPaymentInvoiceIntents,
  listPaymentInvoices,
  paymentInvoiceSummary,
  updatePaymentInvoiceStatus,
} from '../services/payments/paymentInvoices.js';

const router = Router();

const initiateLimiter = createRateLimiter({ windowMs: 60_000, max: 30, policyName: 'payments-initiate' });
const webhookLimiter = createRateLimiter({ windowMs: 60_000, max: 600, policyName: 'payments-webhook' });
const callbackLimiter = createRateLimiter({ windowMs: 60_000, max: 120, policyName: 'payments-callback' });

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Provider webhooks (unauthenticated, signature-verified) ----------
// Mounted BEFORE tenant auth — providers call this directly. The tenant-scoped
// URL is the one merchants should configure in their gateway dashboard.
const handleProviderWebhook = asyncHandler(async (req, res) => {
  const result = await applyProviderWebhook({
    provider: req.params.provider,
    payload: req.body,
    headers: req.headers,
    rawBody: req.rawBody || null,
    webhookUrl: `${process.env.BASE_URL || `${req.protocol}://${req.get('host')}`}/api/payments/webhooks/${req.params.provider}${req.params.tenantId ? `/tenants/${req.params.tenantId}` : ''}`,
    tenantIdHint: req.params.tenantId || null,
  });
  if (!result.accepted) {
    return res.status(401).json({ error: 'Webhook verification failed', reason: result.reason });
  }
  res.json({ received: true, applied: result.applied, duplicates: result.duplicates || 0 });
});
router.post('/webhooks/:provider/tenants/:tenantId', webhookLimiter, handleProviderWebhook);
router.post('/webhooks/:provider', webhookLimiter, handleProviderWebhook);

// ---------- Mobile SoftPOS app callback (token-scoped, UI hint only) ----------
router.post('/intents/:reference/callback', callbackLimiter, asyncHandler(async (req, res) => {
  const result = await applyMobilePaymentCallback(req.params.reference, {
    status: req.body?.status || req.body?.payment_status || req.body?.result || null,
    callbackToken: req.body?.callback_token || req.body?.callbackToken || req.get('x-payment-callback-token') || null,
    raw: req.body || null,
  });
  if (!result.accepted) {
    const status = result.reason === 'payment_not_found' ? 404 : 401;
    return res.status(status).json({ error: result.reason });
  }
  res.json({ received: true, hintApplied: Boolean(result.hintApplied), status: result.payment?.status || null });
}));

// ---------- All routes below require an authenticated tenant user ----------
router.use(authenticateToken, requireTenant, requireFeature('jibusales_pay'));

// Provider/adapter capability catalog (drives the UI method picker)
router.get('/providers', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const accounts = await listMerchantAccounts(req.tenantId);
  res.json({
    adapters: listAdapters(),
    accounts,
    statuses: [...PUBLIC_PAYMENT_STATUSES],
  });
}));

// ---------- Merchant payment accounts ----------
router.get('/accounts', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  res.json({ accounts: await listMerchantAccounts(req.tenantId) });
}));

// BYOG gateway vault alias — same encrypted MerchantPaymentAccount store,
// exposed with the tenant-scoped webhook URL merchants must configure.
router.get('/gateways', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  res.json({ gateways: await listMerchantAccounts(req.tenantId) });
}));

router.post('/accounts/:id/validate', requireAnyPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']), asyncHandler(async (req, res) => {
  const result = await validateMerchantAccount(req.tenantId, req.params.id);
  if (!result) return res.status(404).json({ error: 'Payment account not found' });
  res.json(result);
}));

router.post('/accounts', requireAnyPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']), asyncHandler(async (req, res) => {
  const { provider, adapter, label, country, currency, accountNo, credentials, methods, branchId, settlementAccount, config, status } = req.body || {};
  if (!provider && !adapter) return res.status(400).json({ error: 'provider or adapter is required' });
  const account = await createMerchantAccount({
    tenantId: req.tenantId,
    userId: req.user?.id,
    provider, adapter, label, country, currency, accountNo,
    credentials: credentials || {}, methods: methods || [],
    branchId: branchId || null, settlementAccount, config, status,
  });
  await auditLog({ action: 'payment_account.create', model: 'MerchantPaymentAccount', recordId: account.id, changes: { provider: account.provider, adapter: account.adapter, country: account.country, currency: account.currency }, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.status(201).json({ account });
}));

router.patch('/accounts/:id', requireAnyPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']), asyncHandler(async (req, res) => {
  const account = await updateMerchantAccount(req.tenantId, req.params.id, req.body || {});
  if (!account) return res.status(404).json({ error: 'Payment account not found' });
  await auditLog({ action: 'payment_account.update', model: 'MerchantPaymentAccount', recordId: account.id, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.json({ account });
}));

// ---------- Payment invoices & multi-rail intents ----------
router.get('/payment-invoices/summary', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  res.json(await paymentInvoiceSummary(req.tenantId, { from: req.query.from || null, to: req.query.to || null }));
}));

router.get('/payment-invoices', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const scope = await resolveBranchScope(prisma, req, { source: 'query' }).catch(() => null);
  res.json(await listPaymentInvoices(scope?.tenantId || req.tenantId, {
    status: req.query.status,
    customerId: req.query.customerId || null,
    branchId: scope?.branchId || req.query.branchId || null,
    search: req.query.search,
    from: req.query.from,
    to: req.query.to,
    page: Number(req.query.page) || 1,
    pageSize: Number(req.query.pageSize) || 25,
  }));
}));

router.post('/payment-invoices', requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  const scope = await resolveBranchScope(prisma, req, { source: 'body' }).catch(() => null);
  const body = req.body || {};
  const invoice = await createPaymentInvoice({
    tenantId: scope?.tenantId || req.tenantId,
    branchId: scope?.branchId || body.branchId || null,
    customerId: body.customerId || null,
    invoiceNo: body.invoiceNo || null,
    currency: body.currency || (await prisma.tenant.findUnique({ where: { id: scope?.tenantId || req.tenantId }, select: { currency: true } }))?.currency || 'UGX',
    country: body.country || null,
    totalAmount: body.totalAmount ?? body.amount ?? body.total,
    description: body.description || null,
    saleId: body.saleId || null,
    sourceType: body.sourceType || 'manual',
    sourceId: body.sourceId || null,
    metadata: body.metadata || {},
    dueDate: body.dueDate || null,
    status: body.status || 'unpaid',
    createdByUserId: req.user?.id,
  });
  await auditLog({ action: 'payment_invoice.create', model: 'PaymentInvoice', recordId: invoice.id, changes: { invoiceNo: invoice.invoiceNo, totalAmount: Number(invoice.totalAmount) }, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.status(201).json({ invoice });
}));

router.get('/payment-invoices/:id', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const invoice = await getPaymentInvoice(req.tenantId, req.params.id, { includeIntents: true });
  if (!invoice) return res.status(404).json({ error: 'Payment invoice not found' });
  res.json({ invoice });
}));

router.get('/payment-invoices/:id/intents', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const result = await listPaymentInvoiceIntents(req.tenantId, req.params.id, { page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 50 });
  if (!result) return res.status(404).json({ error: 'Payment invoice not found' });
  res.json(result);
}));

router.patch('/payment-invoices/:id/status', requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  try {
    const invoice = await updatePaymentInvoiceStatus(req.tenantId, req.params.id, {
      status: req.body?.status,
      voidReason: req.body?.reason || req.body?.voidReason || null,
      userId: req.user?.id,
    });
    if (!invoice) return res.status(404).json({ error: 'Payment invoice not found' });
    res.json({ invoice });
  } catch (error) {
    if (error.code === 'INVALID_INVOICE_STATUS') return res.status(400).json({ error: error.message, code: error.code });
    throw error;
  }
}));

async function initiateInvoicePayment(req, res, { forceSoftPos = false } = {}) {
  const scope = await resolveBranchScope(prisma, req, { source: 'body' }).catch(() => null);
  const invoice = await getPaymentInvoice(scope?.tenantId || req.tenantId, req.params.id);
  if (!invoice) return res.status(404).json({ error: 'Payment invoice not found' });
  const body = req.body || {};
  const capacity = await invoiceCollectionCapacity(prisma, invoice);
  const amount = body.amount ?? body.amountToCollect ?? capacity.remaining;
  const { payment, deduplicated } = await initiatePayment({
    tenantId: scope?.tenantId || req.tenantId,
    branchId: scope?.branchId || body.branchId || invoice.branchId || null,
    userId: req.user?.id,
    accountId: body.accountId || null,
    deviceId: body.deviceId || null,
    paymentInvoiceId: invoice.id,
    method: forceSoftPos ? 'card' : body.method,
    channel: forceSoftPos ? 'softpos_intent' : body.channel || null,
    amount,
    currency: body.currency || invoice.currency || null,
    country: body.country || invoice.country || null,
    msisdn: body.msisdn || body.phone || null,
    customerName: body.customerName || invoice.customer?.name || null,
    customerPhone: body.customerPhone || null,
    customerEmail: body.customerEmail || invoice.customer?.email || null,
    description: body.description || `Payment for ${invoice.invoiceNo}`,
    saleId: body.saleId || invoice.saleId || null,
    customerId: body.customerId || invoice.customerId || null,
    idempotencyKey: body.idempotencyKey || req.get('idempotency-key') || null,
    metadata: { ...(body.metadata || {}), paymentInvoiceNo: invoice.invoiceNo },
  });
  await auditLog({ action: forceSoftPos ? 'payment_invoice.softpos_intent' : 'payment_invoice.intent', model: 'PaymentTransaction', recordId: payment.id, changes: { invoiceId: invoice.id, reference: payment.reference, amount: Number(payment.amount), status: payment.status }, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.status(deduplicated ? 200 : 201).json({
    payment,
    invoice,
    deduplicated,
    remainingBefore: capacity.remaining,
    ...(payment?._softPosIntent ? { softPosIntent: payment._softPosIntent } : {}),
    ...(payment?._callbackToken ? { callbackToken: payment._callbackToken } : {}),
  });
}

router.post('/payment-invoices/:id/intents', initiateLimiter, requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  try {
    await initiateInvoicePayment(req, res);
  } catch (error) {
    if (['INVALID_AMOUNT', 'METHOD_REQUIRED', 'INVOICE_NOT_FOUND', 'INVOICE_VOID', 'INVOICE_BALANCE_EXCEEDED', 'NO_PAYMENT_ACCOUNT', 'ACCOUNT_NOT_ACTIVE'].includes(error.code)) {
      return res.status(error.code === 'INVOICE_NOT_FOUND' ? 404 : 400).json({ error: error.message, code: error.code, remaining: error.remaining });
    }
    throw error;
  }
}));

router.post('/payment-invoices/:id/intents/softpos', initiateLimiter, requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  try {
    await initiateInvoicePayment(req, res, { forceSoftPos: true });
  } catch (error) {
    if (['INVALID_AMOUNT', 'METHOD_REQUIRED', 'INVOICE_NOT_FOUND', 'INVOICE_VOID', 'INVOICE_BALANCE_EXCEEDED', 'NO_PAYMENT_ACCOUNT', 'ACCOUNT_NOT_ACTIVE'].includes(error.code)) {
      return res.status(error.code === 'INVOICE_NOT_FOUND' ? 404 : 400).json({ error: error.message, code: error.code, remaining: error.remaining });
    }
    throw error;
  }
}));

// ---------- Devices ----------
router.get('/devices', requirePermission('canViewPaymentDevices'), asyncHandler(async (req, res) => {
  res.json({ devices: await listDevices(req.tenantId, { branchId: req.query.branchId || null }) });
}));

router.post('/devices', requireAnyPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']), asyncHandler(async (req, res) => {
  const { provider, name, deviceRef, accountId, branchId, meta } = req.body || {};
  if (!provider || !name) return res.status(400).json({ error: 'provider and name are required' });
  const device = await registerDevice({
    tenantId: req.tenantId,
    provider, name, deviceRef, accountId, branchId,
    meta: meta || {},
  });
  await auditLog({ action: 'payment_device.register', model: 'PaymentDevice', recordId: device.id, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.status(201).json({ device });
}));

// ---------- Payments ----------
router.get('/payments', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const scope = await resolveBranchScope(prisma, req, { source: 'query' }).catch(() => null);
  const result = await listPayments(scope?.tenantId || req.tenantId, {
    status: req.query.status,
    method: req.query.method,
    provider: req.query.provider,
    branchId: scope?.branchId || req.query.branchId || null,
    from: req.query.from,
    to: req.query.to,
    search: req.query.search,
    page: Number(req.query.page) || 1,
    pageSize: Number(req.query.pageSize) || 25,
  });
  res.json(result);
}));

router.get('/payments/summary', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  res.json(await paymentSummary(req.tenantId, { from: req.query.from || null, to: req.query.to || null }));
}));

router.post('/payments/initiate', initiateLimiter, requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  const scope = await resolveBranchScope(prisma, req, { source: 'body' }).catch(() => null);
  const body = req.body || {};
  const { payment, deduplicated } = await initiatePayment({
    tenantId: scope?.tenantId || req.tenantId,
    branchId: scope?.branchId || body.branchId || null,
    userId: req.user?.id,
    accountId: body.accountId || null,
    deviceId: body.deviceId || null,
    method: body.method,
    channel: body.channel || null,
    amount: body.amount,
    currency: body.currency || null,
    country: body.country || null,
    msisdn: body.msisdn || body.phone || null,
    customerName: body.customerName || null,
    customerPhone: body.customerPhone || null,
    customerEmail: body.customerEmail || null,
    description: body.description || null,
    saleId: body.saleId || null,
    invoiceId: body.invoiceId || null,
    paymentInvoiceId: body.paymentInvoiceId || body.paymentInvoice?.id || null,
    customerId: body.customerId || null,
    idempotencyKey: body.idempotencyKey || req.get('idempotency-key') || null,
    metadata: body.metadata || {},
  });
  await auditLog({ action: 'payment.initiate', model: 'PaymentTransaction', recordId: payment.id, changes: { reference: payment.reference, method: payment.method, amount: Number(payment.amount), status: payment.status }, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
  res.status(deduplicated ? 200 : 201).json({
    payment,
    deduplicated,
    ...(payment?._softPosIntent ? { softPosIntent: payment._softPosIntent } : {}),
    ...(payment?._callbackToken ? { callbackToken: payment._callbackToken } : {}),
  });
}));

router.get('/payments/:id', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  let payment = await getPayment(req.tenantId, req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  // Opportunistic status refresh for non-terminal payments.
  if (!['SUCCESSFUL', 'SETTLED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(payment.status)) {
    payment = await refreshPaymentStatus(req.tenantId, req.params.id) || payment;
  }
  const events = await prisma.paymentEvent.findMany({
    where: { paymentId: payment.id },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  const refunds = await prisma.paymentRefund.findMany({ where: { paymentId: payment.id }, orderBy: { createdAt: 'desc' } });
  res.json({ payment, events, refunds });
}));

router.get('/payments/:id/status', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const payment = await refreshPaymentStatus(req.tenantId, req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  res.json({
    id: payment.id,
    reference: payment.reference,
    status: payment.status,
    amount: Number(payment.amount),
    currency: payment.currency,
    method: payment.method,
    provider: payment.provider,
    failureReason: payment.failureReason,
    checkoutUrl: payment.checkoutUrl,
    qrPayload: payment.qrPayload,
  });
}));

router.post('/payments/:id/cancel', requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  const payment = await cancelPayment(req.tenantId, req.params.id, { userId: req.user?.id, reason: req.body?.reason || null });
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  res.json({ payment });
}));

router.post('/payments/:id/refund', requirePermission('canRefundPayments'), asyncHandler(async (req, res) => {
  try {
    const result = await refundPayment(req.tenantId, req.params.id, {
      amount: req.body?.amount ?? null,
      reason: req.body?.reason || null,
      userId: req.user?.id,
    });
    if (!result) return res.status(404).json({ error: 'Payment not found' });
    await auditLog({ action: 'payment.refund', model: 'PaymentTransaction', recordId: result.payment.id, changes: { refundId: result.refund.id, amount: Number(result.refund.amount) }, userId: req.user?.id, userEmail: req.user?.email, tenantId: req.tenantId, ip: req.ip });
    res.json(result);
  } catch (error) {
    if (error.code === 'INVALID_STATUS_TRANSITION' || error.code === 'INVALID_AMOUNT') {
      return res.status(400).json({ error: error.message, code: error.code });
    }
    throw error;
  }
}));

// QR payload for merchant-presented QR payments
router.get('/payments/:id/qr', requirePermission('canViewPayments'), asyncHandler(async (req, res) => {
  const payment = await getPayment(req.tenantId, req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  const payload = payment.qrPayload || buildQrPayload(payment);
  res.json({
    reference: payment.reference,
    payload,
    amount: Number(payment.amount),
    currency: payment.currency,
    status: payment.status,
  });
}));

// ---------- Settlements & reconciliation ----------
router.get('/settlements', requirePermission('canViewPaymentSettlements'), asyncHandler(async (req, res) => {
  const settlements = await prisma.paymentSettlement.findMany({
    where: { tenantId: req.tenantId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({ settlements });
}));

router.get('/reconciliation', requirePermission('canViewPaymentSettlements'), asyncHandler(async (req, res) => {
  res.json(await reconciliationData(req.tenantId));
}));

// Manual sweep trigger (also runs on a schedule server-side)
router.post('/sweep', requireAnyPermission(['canCreatePaymentAccount', 'canEditPaymentAccount']), asyncHandler(async (req, res) => {
  res.json(await expireStalePayments({ olderThanMinutes: Number(req.body?.olderThanMinutes) || 10 }));
}));

// Mock-adapter simulation hook — only for sandbox accounts, never production.
router.post('/payments/:id/simulate', requirePermission('canCreatePayments'), asyncHandler(async (req, res) => {
  if (process.env.NODE_ENV === 'production' && process.env.PAYMENTS_ENABLE_MOCK !== 'true') {
    return res.status(404).json({ error: 'Not found' });
  }
  const payment = await getPayment(req.tenantId, req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (payment.adapter !== 'mock') return res.status(400).json({ error: 'Only sandbox payments can be simulated' });
  const result = await applyProviderWebhook({
    provider: 'mock',
    payload: {
      reference: payment.reference,
      providerPaymentId: payment.providerPaymentId,
      status: String(req.body?.status || 'SUCCESSFUL').toUpperCase(),
    },
    headers: {},
  });
  res.json(result);
}));

export default router;
