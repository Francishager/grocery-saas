import crypto from 'crypto';
import prisma from '../../db.js';

const MONEY_EPSILON = 0.005;
const ACTIVE_INTENT_STATUSES = ['CREATED', 'PENDING', 'CUSTOMER_ACTION_REQUIRED', 'PROCESSING', 'AUTHORIZED'];
const SETTLED_INTENT_STATUSES = ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'];

const toMoney = (value, fallback = 0) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : fallback;
};

const roundMoney = (value) => Math.round(toMoney(value) * 100) / 100;

export function paymentInvoiceStatus({ totalAmount, amountPaid }) {
  const total = roundMoney(totalAmount);
  const paid = roundMoney(amountPaid);
  if (paid > total + MONEY_EPSILON) return 'overpaid';
  if (paid >= total - MONEY_EPSILON) return total > 0 ? 'paid' : 'unpaid';
  if (paid > MONEY_EPSILON) return 'partially_paid';
  return 'unpaid';
}

export function paymentInvoiceBalance(totalAmount, amountPaid) {
  return roundMoney(Math.max(0, toMoney(totalAmount) - toMoney(amountPaid)));
}

function newInvoiceNo() {
  return `PINV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function createPaymentInvoice({
  tenantId,
  branchId = null,
  customerId = null,
  invoiceNo = null,
  currency = 'UGX',
  country = 'UG',
  totalAmount,
  description = null,
  saleId = null,
  sourceType = 'manual',
  sourceId = null,
  metadata = {},
  dueDate = null,
  status = 'unpaid',
  issuedAt = null,
  createdByUserId = null,
}) {
  const total = roundMoney(totalAmount);
  if (!Number.isFinite(total) || total <= 0) {
    const error = new Error('A valid invoice total is required');
    error.code = 'INVALID_AMOUNT';
    throw error;
  }
  const normalizedStatus = ['draft', 'unpaid'].includes(String(status || '').toLowerCase())
    ? String(status || 'unpaid').toLowerCase()
    : 'unpaid';
  const invoice = await prisma.paymentInvoice.create({
    data: {
      tenantId,
      branchId: branchId || null,
      customerId: customerId || null,
      invoiceNo: String(invoiceNo || newInvoiceNo()).trim(),
      currency: String(currency || 'UGX').toUpperCase(),
      country: String(country || 'UG').toUpperCase(),
      totalAmount: total,
      amountPaid: 0,
      balanceDue: total,
      status: normalizedStatus,
      description: description || null,
      saleId: saleId || null,
      sourceType: sourceType || 'manual',
      sourceId: sourceId || null,
      metadata: metadata || {},
      dueDate: dueDate ? new Date(dueDate) : null,
      issuedAt: issuedAt ? new Date(issuedAt) : normalizedStatus === 'draft' ? null : new Date(),
      createdByUserId: createdByUserId || null,
    },
  });
  return invoice;
}

export async function getPaymentInvoice(tenantId, invoiceId, { includeIntents = false } = {}) {
  return prisma.paymentInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    include: includeIntents
      ? {
          customer: { select: { id: true, name: true, phone: true, email: true } },
          intents: { orderBy: { createdAt: 'desc' }, take: 50 },
          _count: { select: { intents: true } },
        }
      : {
          customer: { select: { id: true, name: true, phone: true, email: true } },
          _count: { select: { intents: true } },
        },
  });
}

export async function listPaymentInvoices(tenantId, {
  status = null,
  customerId = null,
  branchId = null,
  search = null,
  from = null,
  to = null,
  page = 1,
  pageSize = 25,
} = {}) {
  const where = { tenantId };
  if (status) where.status = String(status).toLowerCase();
  if (customerId) where.customerId = customerId;
  if (branchId) where.branchId = branchId;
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
      { customer: { phone: { contains: search, mode: 'insensitive' } } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.paymentInvoice.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        _count: { select: { intents: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, Number(page) || 1) - 1) * Math.min(100, Math.max(1, Number(pageSize) || 25)),
      take: Math.min(100, Math.max(1, Number(pageSize) || 25)),
    }),
    prisma.paymentInvoice.count({ where }),
  ]);
  return { items, total, page: Math.max(1, Number(page) || 1), pageSize: Math.min(100, Math.max(1, Number(pageSize) || 25)) };
}

export async function paymentInvoiceSummary(tenantId, { from = null, to = null } = {}) {
  const where = { tenantId };
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to) where.createdAt.lte = new Date(to);
  }
  const [byStatus, totals] = await Promise.all([
    prisma.paymentInvoice.groupBy({ by: ['status'], where, _count: true, _sum: { totalAmount: true, amountPaid: true, balanceDue: true } }),
    prisma.paymentInvoice.aggregate({ where, _count: true, _sum: { totalAmount: true, amountPaid: true, balanceDue: true } }),
  ]);
  return {
    totals: {
      count: totals._count,
      invoiced: Number(totals._sum.totalAmount || 0),
      collected: Number(totals._sum.amountPaid || 0),
      outstanding: Number(totals._sum.balanceDue || 0),
    },
    byStatus: byStatus.map((row) => ({
      status: row.status,
      count: row._count,
      invoiced: Number(row._sum.totalAmount || 0),
      collected: Number(row._sum.amountPaid || 0),
      outstanding: Number(row._sum.balanceDue || 0),
    })),
  };
}

export async function updatePaymentInvoiceStatus(tenantId, invoiceId, { status, voidReason = null, userId = null } = {}) {
  const invoice = await prisma.paymentInvoice.findFirst({ where: { id: invoiceId, tenantId } });
  if (!invoice) return null;
  const normalized = String(status || '').toLowerCase();
  if (!['draft', 'unpaid', 'void'].includes(normalized)) {
    const error = new Error('Invoice status can only be manually set to draft, unpaid or void');
    error.code = 'INVALID_INVOICE_STATUS';
    throw error;
  }
  return prisma.paymentInvoice.update({
    where: { id: invoice.id },
    data: {
      status: normalized,
      voidedAt: normalized === 'void' ? new Date() : null,
      voidReason: normalized === 'void' ? voidReason || null : null,
      issuedAt: normalized === 'draft' ? invoice.issuedAt : invoice.issuedAt || new Date(),
      updatedAt: new Date(),
    },
  });
}

export async function invoiceCollectionCapacity(client, invoice) {
  const activeIntents = await client.paymentTransaction.aggregate({
    where: {
      paymentInvoiceId: invoice.id,
      tenantId: invoice.tenantId,
      status: { in: ACTIVE_INTENT_STATUSES },
    },
    _sum: { amount: true },
  });
  const paid = toMoney(invoice.amountPaid);
  const pending = toMoney(activeIntents._sum.amount);
  const remaining = roundMoney(Math.max(0, toMoney(invoice.totalAmount) - paid - pending));
  return { remaining, paid, pending };
}

async function lockInvoice(client, invoiceId) {
  const rows = await client.$queryRaw`SELECT id FROM payment_invoices WHERE id = ${invoiceId} FOR UPDATE`;
  return rows?.[0] || null;
}

export async function settlePaymentInvoice(client, payment) {
  if (!payment?.paymentInvoiceId || payment.invoiceSettledAt) return { settled: false, reason: 'already_settled_or_unlinked' };
  const invoice = await client.paymentInvoice.findFirst({
    where: { id: payment.paymentInvoiceId, tenantId: payment.tenantId },
  });
  if (!invoice) return { settled: false, reason: 'invoice_not_found' };
  if (invoice.status === 'void') return { settled: false, reason: 'invoice_void' };

  await lockInvoice(client, invoice.id);
  const locked = await client.paymentInvoice.findUnique({ where: { id: invoice.id } });
  if (!locked || locked.status === 'void') return { settled: false, reason: 'invoice_void' };

  const gross = roundMoney(payment.settledGrossAmount ?? payment.amount);
  if (gross <= 0) return { settled: false, reason: 'invalid_amount' };

  const amountPaid = roundMoney(toMoney(locked.amountPaid) + gross);
  const balanceDue = paymentInvoiceBalance(locked.totalAmount, amountPaid);
  const status = paymentInvoiceStatus({ totalAmount: locked.totalAmount, amountPaid });
  const now = new Date();
  const updatedInvoice = await client.paymentInvoice.update({
    where: { id: locked.id },
    data: {
      amountPaid,
      balanceDue,
      status,
      paidAt: status === 'paid' || status === 'overpaid' ? now : locked.paidAt,
      issuedAt: locked.issuedAt || (locked.status === 'draft' ? null : now),
      updatedAt: now,
    },
  });
  const settledPayment = await client.paymentTransaction.update({
    where: { id: payment.id },
    data: {
      invoiceSettledAt: now,
      settledGrossAmount: payment.settledGrossAmount ?? gross,
    },
  });
  await client.paymentEvent.create({
    data: {
      paymentId: payment.id,
      tenantId: payment.tenantId,
      type: 'invoice_settlement',
      fromStatus: payment.status,
      toStatus: payment.status,
      source: 'system',
      payload: {
        paymentInvoiceId: locked.id,
        invoiceNo: locked.invoiceNo,
        grossAmount: gross,
        amountPaid: updatedInvoice.amountPaid,
        balanceDue: updatedInvoice.balanceDue,
        invoiceStatus: updatedInvoice.status,
      },
    },
  });
  return { settled: true, invoice: updatedInvoice, payment: settledPayment };
}

export async function listPaymentInvoiceIntents(tenantId, invoiceId, { page = 1, pageSize = 50 } = {}) {
  const invoice = await prisma.paymentInvoice.findFirst({ where: { id: invoiceId, tenantId } });
  if (!invoice) return null;
  const [items, total] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where: { paymentInvoiceId: invoice.id, tenantId },
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, Number(page) || 1) - 1) * Math.min(100, Math.max(1, Number(pageSize) || 50)),
      take: Math.min(100, Math.max(1, Number(pageSize) || 50)),
    }),
    prisma.paymentTransaction.count({ where: { paymentInvoiceId: invoice.id, tenantId } }),
  ]);
  return { invoice, items, total, page: Math.max(1, Number(page) || 1), pageSize: Math.min(100, Math.max(1, Number(pageSize) || 50)) };
}

export { ACTIVE_INTENT_STATUSES, SETTLED_INTENT_STATUSES, toMoney as paymentMoney };
