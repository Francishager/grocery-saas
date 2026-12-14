import { Router } from 'express';
import prisma from '../db.js';
import { authenticateToken, requirePlatformAdmin } from '../../middleware/auth.js';
import { auditLog } from '../utils/audit.js';
import {
  createMerchantAccount,
  listAdapters,
  updateMerchantAccount,
  validateMerchantAccount,
} from '../services/payments/orchestrator.js';

// SaaS-admin visibility into JibuSales Pay across all tenants.
// Read-only: platform admins observe payment activity; they never initiate,
// refund or modify merchant payments.

const router = Router();
router.use(authenticateToken, requirePlatformAdmin);

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function dayRange(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  const start = new Date(d); start.setHours(0, 0, 0, 0);
  const end = new Date(d); end.setHours(23, 59, 59, 999);
  return { gte: start, lte: end };
}

router.get('/overview', asyncHandler(async (req, res) => {
  const today = dayRange(req.query.date);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);

  const base = { tenant: { select: { id: true, name: true } } };
  const [todayAgg, monthAgg, byStatus, byMethod, byProvider, accounts, devices, tenantsWithPayments, invalidWebhooks, invoiceStatus] = await Promise.all([
    prisma.paymentTransaction.aggregate({
      where: { createdAt: today, status: { in: ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'] } },
      _sum: { amount: true, feeAmount: true }, _count: true,
    }),
    prisma.paymentTransaction.aggregate({
      where: { createdAt: { gte: monthStart }, status: { in: ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'] } },
      _sum: { amount: true, feeAmount: true }, _count: true,
    }),
    prisma.paymentTransaction.groupBy({ by: ['status'], _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.groupBy({ by: ['method'], _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.groupBy({ by: ['provider'], _count: true, _sum: { amount: true } }),
    prisma.merchantPaymentAccount.groupBy({ by: ['status'], _count: true }),
    prisma.paymentDevice.count({ where: { status: 'active' } }),
    prisma.paymentTransaction.groupBy({ by: ['tenantId'], _count: true }),
    prisma.paymentWebhookLog.count({ where: { signatureValid: false, receivedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }),
    prisma.paymentInvoice.groupBy({ by: ['status'], _count: true, _sum: { totalAmount: true, amountPaid: true, balanceDue: true } }),
  ]);

  res.json({
    today: { count: todayAgg._count, volume: Number(todayAgg._sum.amount || 0), fees: Number(todayAgg._sum.feeAmount || 0) },
    month: { count: monthAgg._count, volume: Number(monthAgg._sum.amount || 0), fees: Number(monthAgg._sum.feeAmount || 0) },
    byStatus: byStatus.map((r) => ({ status: r.status, count: r._count, volume: Number(r._sum.amount || 0) })),
    byMethod: byMethod.map((r) => ({ method: r.method, count: r._count, volume: Number(r._sum.amount || 0) })),
    byProvider: byProvider.map((r) => ({ provider: r.provider, count: r._count, volume: Number(r._sum.amount || 0) })),
    accounts: accounts.map((r) => ({ status: r.status, count: r._count })),
    activeDevices: devices,
    tenantsWithPayments: tenantsWithPayments.length,
    invalidWebhooks24h: invalidWebhooks,
    invoices: invoiceStatus.map((r) => ({ status: r.status, count: r._count, invoiced: Number(r._sum.totalAmount || 0), collected: Number(r._sum.amountPaid || 0), outstanding: Number(r._sum.balanceDue || 0) })),
  });
}));

router.get('/transactions', asyncHandler(async (req, res) => {
  const { status, method, provider, tenantId, search, from, to, page = 1, pageSize = 50 } = req.query;
  const where = {};
  if (status) where.status = String(status).toUpperCase();
  if (method) where.method = String(method).toLowerCase();
  if (provider) where.provider = String(provider).toLowerCase();
  if (tenantId) where.tenantId = String(tenantId);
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
      skip: (Math.max(1, Number(page)) - 1) * Math.min(100, Number(pageSize) || 50),
      take: Math.min(100, Number(pageSize) || 50),
      include: { tenant: { select: { id: true, name: true } }, account: { select: { id: true, label: true, provider: true } } },
    }),
    prisma.paymentTransaction.count({ where }),
  ]);
  res.json({ items, total, page: Number(page), pageSize: Number(pageSize) || 50 });
}));

router.get('/accounts', asyncHandler(async (req, res) => {
  const accounts = await prisma.merchantPaymentAccount.findMany({
    orderBy: [{ tenantId: 'asc' }, { createdAt: 'asc' }],
    include: {
      tenant: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      _count: { select: { transactions: true } },
    },
  });
  res.json({
    accounts: accounts.map(({ credentials, ...rest }) => ({
      ...rest,
      hasCredentials: Boolean(credentials && typeof credentials === 'object' && credentials.enc),
    })),
  });
}));

router.get('/webhooks', asyncHandler(async (req, res) => {
  const logs = await prisma.paymentWebhookLog.findMany({
    orderBy: { receivedAt: 'desc' },
    take: Math.min(200, Number(req.query.limit) || 100),
  });
  res.json({ logs });
}));

router.get('/payment-invoices', asyncHandler(async (req, res) => {
  const { status, tenantId, search, from, to, page = 1, pageSize = 50 } = req.query;
  const where = {};
  if (status) where.status = String(status).toLowerCase();
  if (tenantId) where.tenantId = String(tenantId);
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to) where.createdAt.lte = new Date(to);
  }
  if (search) {
    where.OR = [
      { invoiceNo: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
      { customer: { name: { contains: search, mode: 'insensitive' } } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.paymentInvoice.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, Number(page)) - 1) * Math.min(100, Number(pageSize) || 50),
      take: Math.min(100, Number(pageSize) || 50),
      include: {
        tenant: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true, phone: true } },
        _count: { select: { intents: true } },
      },
    }),
    prisma.paymentInvoice.count({ where }),
  ]);
  res.json({ items, total, page: Number(page), pageSize: Number(pageSize) || 50 });
}));

router.get('/settlements', asyncHandler(async (req, res) => {
  const settlements = await prisma.paymentSettlement.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { tenant: { select: { id: true, name: true } } },
  });
  res.json({ settlements });
}));

router.get('/tenants/:tenantId', asyncHandler(async (req, res) => {
  const tenantId = req.params.tenantId;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, country: true } });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  const [accounts, devices, byStatus, byMethod, recent, invoices] = await Promise.all([
    prisma.merchantPaymentAccount.findMany({ where: { tenantId }, select: { id: true, provider: true, adapter: true, label: true, country: true, currency: true, status: true, methods: true, accountNo: true, createdAt: true } }),
    prisma.paymentDevice.findMany({ where: { tenantId }, select: { id: true, provider: true, name: true, deviceRef: true, status: true, branchId: true } }),
    prisma.paymentTransaction.groupBy({ by: ['status'], where: { tenantId }, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.groupBy({ by: ['method'], where: { tenantId }, _count: true, _sum: { amount: true } }),
    prisma.paymentTransaction.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 25 }),
    prisma.paymentInvoice.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 25, include: { customer: { select: { id: true, name: true, phone: true } }, _count: { select: { intents: true } } } }),
  ]);
  res.json({
    tenant,
    accounts,
    devices,
    byStatus: byStatus.map((r) => ({ status: r.status, count: r._count, volume: Number(r._sum.amount || 0) })),
    byMethod: byMethod.map((r) => ({ method: r.method, count: r._count, volume: Number(r._sum.amount || 0) })),
    recent,
    invoices,
  });
}));

// ---------- Admin-assisted BYOG onboarding ----------
// Platform admins can connect a gateway on behalf of a business during
// onboarding. Credentials are encrypted by the same vault path the tenant
// uses; raw secrets are never returned.

router.get('/adapters', asyncHandler(async (_req, res) => {
  res.json({ adapters: listAdapters() });
}));

async function requireTenantOr404(tenantId, res) {
  const tenant = await prisma.tenant.findUnique({ where: { id: String(tenantId) }, select: { id: true, name: true } });
  if (!tenant) {
    res.status(404).json({ error: 'Business not found' });
    return null;
  }
  return tenant;
}

router.post('/tenants/:tenantId/accounts', asyncHandler(async (req, res) => {
  const tenant = await requireTenantOr404(req.params.tenantId, res);
  if (!tenant) return;
  const { provider, adapter, label, country, currency, accountNo, credentials, methods, branchId, settlementAccount, config, status } = req.body || {};
  if (!provider && !adapter) return res.status(400).json({ error: 'provider or adapter is required' });
  try {
    const account = await createMerchantAccount({
      tenantId: tenant.id,
      userId: req.user?.id || null,
      provider, adapter, label, country, currency, accountNo,
      credentials: credentials || {}, methods: methods || [],
      branchId: branchId || null, settlementAccount, config, status,
    });
    await auditLog({
      action: 'platform_payment_account.create', model: 'MerchantPaymentAccount', recordId: account.id,
      changes: { tenantId: tenant.id, provider: account.provider, adapter: account.adapter, status: account.status },
      userId: req.user?.id, userEmail: req.user?.email, tenantId: 'platform', ip: req.ip,
    });
    res.status(201).json({ account });
  } catch (error) {
    if (error.code === 'MOCK_NOT_ALLOWED') return res.status(400).json({ error: error.message, code: error.code });
    throw error;
  }
}));

router.patch('/tenants/:tenantId/accounts/:accountId', asyncHandler(async (req, res) => {
  const tenant = await requireTenantOr404(req.params.tenantId, res);
  if (!tenant) return;
  const account = await updateMerchantAccount(tenant.id, req.params.accountId, req.body || {});
  if (!account) return res.status(404).json({ error: 'Payment account not found' });
  await auditLog({
    action: 'platform_payment_account.update', model: 'MerchantPaymentAccount', recordId: account.id,
    changes: { tenantId: tenant.id, status: account.status },
    userId: req.user?.id, userEmail: req.user?.email, tenantId: 'platform', ip: req.ip,
  });
  res.json({ account });
}));

router.post('/tenants/:tenantId/accounts/:accountId/validate', asyncHandler(async (req, res) => {
  const tenant = await requireTenantOr404(req.params.tenantId, res);
  if (!tenant) return;
  const result = await validateMerchantAccount(tenant.id, req.params.accountId);
  if (!result) return res.status(404).json({ error: 'Payment account not found' });
  res.json(result);
}));

export default router;
