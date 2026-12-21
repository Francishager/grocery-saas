import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { resolveBranchScope } from '../src/utils/branchAccess.js';
import {
  getFinancialServicesAccountingConfig,
  saveFinancialServicesAccountingConfig,
  ensureFinancialServicesLedgerSetup,
  financialServiceRecordLines,
  postFinancialServiceJournal,
  autoPostFinancialServiceRecord,
} from '../src/services/financialServicesAccountingService.js';

const router = Router();
router.use(authenticateToken, requireFeature('financial_services'));
const fail = (res, error) => res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Financial Services request could not be completed.' });
const bad = message => Object.assign(new Error(message), { statusCode: 400 });
const categories = ['bank', 'mobile_money', 'transfer', 'bill_payment', 'other'];
const kinds = ['deposit', 'withdrawal', 'transfer', 'bill_payment', 'commission', 'income', 'expense'];
const currency = value => {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw bad('Enter a three-letter currency code.');
  return code;
};
const date = value => {
  const result = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0, 10) !== result) throw bad('Enter a valid date.');
  return result;
};
const amount = value => {
  let number;
  try { number = new Prisma.Decimal(String(value)); } catch { throw bad('Enter a valid positive amount.'); }
  if (!number.isFinite() || !number.gt(0) || number.decimalPlaces() > 6 || number.gte('1000000000000000000')) throw bad('Amount must be positive with at most six decimal places.');
  return number;
};
// Financial Services is a tenant-level register: owners without a branch
// selection (or tenants with no branches) operate tenant-wide, so a null
// branchId must not be treated as "no data".
const branchScope = async req => {
  const s = await resolveBranchScope(prisma, req, { requireBranch: false, source: req.method === 'GET' ? 'query' : 'body' });
  if (s.branchId || req.method === 'GET') return s;
  const fallback = await prisma.branch.findFirst({ where: { tenantId: s.tenantId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
  return fallback ? { ...s, branchId: fallback.id, branch: fallback } : s;
};
const branchCond = (alias, scope) => Prisma.sql`(${scope.branchId}::text IS NULL OR ${Prisma.raw(alias ? `${alias}."branchId"` : '"branchId"')} = ${scope.branchId})`;
const recordSelect = `r.*, p.name AS "providerName"`;
const recordFrom = `financial_service_records r LEFT JOIN financial_service_providers p ON p.id = r."providerId" AND p."tenantId" = r."tenantId"`;
const customerFundsKinds = new Set(['deposit', 'withdrawal', 'bill_payment']);
const feeTypes = ['percent', 'fixed'];

const providerFees = (body = {}) => {
  const out = {};
  for (const [typeKey, valueKey] of [['commissionType', 'commissionValue'], ['chargeType', 'chargeValue']]) {
    const type = body[typeKey] ? String(body[typeKey]) : null;
    if (type && !feeTypes.includes(type)) throw bad('Commission and charge types must be percent or fixed.');
    out[typeKey] = type;
    out[valueKey] = type ? amount(body[valueKey] ?? 0).toFixed(6) : null;
  }
  return out;
};

const computeFees = (provider, base) => {
  const fees = { commissionAmount: 0, chargeAmount: 0 };
  if (!provider) return fees;
  for (const [typeKey, valueKey, target] of [['commissionType', 'commissionValue', 'commissionAmount'], ['chargeType', 'chargeValue', 'chargeAmount']]) {
    const type = provider[typeKey], value = Number(provider[valueKey]) || 0;
    if (!type || value <= 0) continue;
    const raw = type === 'percent' ? base * value / 100 : value;
    fees[target] = Math.min(Math.max(Math.round(raw * 1000000) / 1000000, 0), base);
  }
  return fees;
};

// ---------- Providers ----------

router.get('/providers', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT * FROM financial_service_providers WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} ORDER BY name`;
    res.json(rows);
  } catch (e) { fail(res, e); }
});

router.post('/providers', requireFeature('financial_services.providers'), requirePermission('canCreateFinancialProvider'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, category, country, reference, notes } = req.body;
    if (!String(name || '').trim() || !categories.includes(category) || !/^[A-Z]{2}$/.test(String(country || ''))) throw bad('Enter a provider name, category and two-letter country code.');
    const fees = providerFees(req.body);
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO financial_service_providers (id,"tenantId","branchId",name,category,country,reference,notes,"commissionType","commissionValue","chargeType","chargeValue") VALUES (${id},${s.tenantId},${s.branchId},${String(name).trim()},${category},${country},${reference || null},${notes || null},${fees.commissionType},${fees.commissionValue},${fees.chargeType},${fees.chargeValue})`;
    res.status(201).json({ id });
  } catch (e) { fail(res, e); }
});

router.patch('/providers/:id', requireFeature('financial_services.providers'), requirePermission('canCreateFinancialProvider'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Provider not found.'), { statusCode: 404 });
    const { name, category, country, reference, notes, active } = req.body;
    const hasFees = ['commissionType', 'commissionValue', 'chargeType', 'chargeValue'].some((k) => k in req.body);
    const fees = hasFees ? providerFees(req.body) : null;
    await prisma.$executeRaw`UPDATE financial_service_providers SET
      name = COALESCE(${name ? String(name).trim() : null}, name),
      category = COALESCE(${category || null}, category),
      country = COALESCE(${country || null}, country),
      reference = COALESCE(${reference ?? null}, reference),
      notes = COALESCE(${notes ?? null}, notes),
      active = COALESCE(${active === undefined ? null : Boolean(active)}, active),
      "commissionType" = ${fees ? fees.commissionType : Prisma.sql`"commissionType"`},
      "commissionValue" = ${fees ? fees.commissionValue : Prisma.sql`"commissionValue"`},
      "chargeType" = ${fees ? fees.chargeType : Prisma.sql`"chargeType"`},
      "chargeValue" = ${fees ? fees.chargeValue : Prisma.sql`"chargeValue"`}
      WHERE id = ${req.params.id}`;
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

// ---------- Customers (wallets) ----------

router.get('/customers', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT c.*, COUNT(r.id)::int AS "transactionCount" FROM financial_service_customers c LEFT JOIN financial_service_records r ON r."customerId" = c.id AND r."tenantId" = c."tenantId" WHERE c."tenantId" = ${s.tenantId} AND ${branchCond('c', s)} GROUP BY c.id ORDER BY c.name`;
    res.json(rows.map(r => ({ ...r, walletBalance: String(r.walletBalance) })));
  } catch (e) { fail(res, e); }
});

router.post('/customers', requireFeature('financial_services.customers'), requirePermission('canCreateFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, phone, email, idNumber, address, notes, currency: ccy } = req.body;
    if (!String(name || '').trim()) throw bad('Customer name is required.');
    const walletCurrency = ccy ? currency(ccy) : 'UGX';
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO financial_service_customers (id,"tenantId","branchId",name,phone,email,"idNumber",address,notes,currency,"walletBalance") VALUES (${id},${s.tenantId},${s.branchId},${String(name).trim()},${phone || null},${email || null},${idNumber || null},${address || null},${notes || null},${walletCurrency},0)`;
    res.status(201).json({ id });
  } catch (e) { fail(res, e); }
});

router.patch('/customers/:id', requireFeature('financial_services.customers'), requirePermission('canCreateFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT id FROM financial_service_customers WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Customer not found.'), { statusCode: 404 });
    const { name, phone, email, idNumber, address, notes, active } = req.body;
    await prisma.$executeRaw`UPDATE financial_service_customers SET
      name = COALESCE(${name ? String(name).trim() : null}, name),
      phone = COALESCE(${phone ?? null}, phone),
      email = COALESCE(${email ?? null}, email),
      "idNumber" = COALESCE(${idNumber ?? null}, "idNumber"),
      address = COALESCE(${address ?? null}, address),
      notes = COALESCE(${notes ?? null}, notes),
      active = COALESCE(${active === undefined ? null : Boolean(active)}, active),
      "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${req.params.id}`;
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

router.get('/customers/:id/transactions', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND r."customerId" = ${req.params.id} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 200`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// ---------- Provider reconciliation ----------

const reconciliationSelect = `x.*, p.name AS "providerName"`;
const reconciliationFrom = `financial_service_reconciliations x JOIN financial_service_providers p ON p.id = x."providerId"`;

router.get('/reconciliations', requireFeature('financial_services.reconciliation'), requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { providerId } = req.query;
    const conditions = [Prisma.sql`x."tenantId" = ${s.tenantId}`, branchCond('x', s)];
    if (providerId) conditions.push(Prisma.sql`x."providerId" = ${providerId}`);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(reconciliationSelect)} FROM ${Prisma.raw(reconciliationFrom)} WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY x."periodEnd" DESC LIMIT 200`;
    res.json(rows.map(r => ({ ...r, registerTotal: String(r.registerTotal), statementTotal: String(r.statementTotal), difference: String(r.difference) })));
  } catch (e) { fail(res, e); }
});

router.post('/reconciliations', requireFeature('financial_services.reconciliation'), requirePermission('canManageFinancialServicesAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { providerId } = req.body;
    const start = date(req.body.periodStart), end = date(req.body.periodEnd);
    if (end < start) throw bad('Period end must be on or after period start.');
    const statement = amount(req.body.statementTotal);
    if (!providerId) throw bad('Select a provider to reconcile.');
    const provider = await prisma.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND active = TRUE`;
    if (!provider.length) throw bad('Select an active provider for this business.');
    const totals = await prisma.$queryRaw`SELECT
      COALESCE(SUM(CASE WHEN kind = 'deposit' THEN "reportAmount" ELSE 0 END),0)::float AS deposits,
      COALESCE(SUM(CASE WHEN kind IN ('withdrawal','bill_payment') THEN "reportAmount" ELSE 0 END),0)::float AS payouts,
      COALESCE(SUM(CASE WHEN kind = 'commission' THEN "reportAmount" ELSE 0 END),0)::float AS commissions,
      COALESCE(SUM(CASE WHEN kind = 'income' THEN "reportAmount" ELSE 0 END),0)::float AS otherIncome,
      COALESCE(SUM(CASE WHEN kind = 'expense' THEN "reportAmount" ELSE 0 END),0)::float AS expenses
      FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND "providerId" = ${providerId} AND "businessDate" >= ${start}::date AND "businessDate" <= ${end}::date`;
    const t = totals[0] || {};
    const netFloat = (Number(t.deposits) || 0) - (Number(t.payouts) || 0);
    const netActivity = netFloat + (Number(t.commissions) || 0) + (Number(t.otherIncome) || 0) - (Number(t.expenses) || 0);
    const registerTotal = new Prisma.Decimal(netActivity.toFixed(6));
    const difference = statement.minus(registerTotal).toDecimalPlaces(6);
    const status = difference.abs().lt('0.01') ? 'matched' : 'variance';
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO financial_service_reconciliations (id,"tenantId","branchId","providerId","periodStart","periodEnd","registerTotal","statementTotal","difference",status,notes,"createdBy") VALUES (${id},${s.tenantId},${s.branchId},${providerId},${start}::date,${end}::date,${registerTotal.toFixed(6)}::numeric,${statement.toFixed(6)}::numeric,${difference.toFixed(6)}::numeric,${status},${req.body.notes || null},${req.user.id})`;
    res.status(201).json({ id, registerTotal: registerTotal.toFixed(6), difference: difference.toFixed(6), status });
  } catch (e) { fail(res, e); }
});

// ---------- Accounting configuration ----------

router.get('/accounting-config', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    await ensureFinancialServicesLedgerSetup(prisma, s.tenantId, req.user.id);
    const [config, accounts] = await Promise.all([
      getFinancialServicesAccountingConfig(prisma, s.tenantId),
      prisma.account.findMany({
        where: { tenantId: s.tenantId, isActive: true, parentId: null },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, name: true, type: true, subType: true },
      }),
    ]);
    res.json({ config, accounts });
  } catch (e) { fail(res, e); }
});

router.put('/accounting-config', requireFeature('financial_services.reports'), requirePermission('canManageFinancialServicesAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const config = await saveFinancialServicesAccountingConfig(prisma, s.tenantId, req.user.id, req.body || {});
    res.json({ config });
  } catch (e) { fail(res, e); }
});

// ---------- Overview dashboard ----------

router.get('/overview', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    await ensureFinancialServicesLedgerSetup(prisma, s.tenantId, req.user.id);
    const [totals, byDay, providers, pendingPosting, recent, wallets] = await Promise.all([
      prisma.$queryRaw`SELECT kind, "reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM("reportAmount"),0)::float AS amount FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} GROUP BY kind, "reportCurrency" ORDER BY kind, "reportCurrency"`,
      prisma.$queryRaw`SELECT "businessDate"::text AS day, kind, "reportCurrency" AS currency, COALESCE(SUM("reportAmount"),0)::float AS amount FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND "businessDate" >= CURRENT_DATE - INTERVAL '30 days' GROUP BY "businessDate", kind, "reportCurrency" ORDER BY "businessDate"`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM financial_service_providers WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND "postingStatus" = 'unposted'`,
      prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND ${branchCond('r', s)} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 8`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS customers, COALESCE(SUM(c."walletBalance"),0)::float AS totalBalance, c.currency FROM financial_service_customers c WHERE c."tenantId" = ${s.tenantId} AND ${branchCond('c', s)} AND c.active = TRUE GROUP BY c.currency`,
    ]);
    res.json({
      totals: totals.map(t => ({ ...t, amount: Number(t.amount) })),
      byDay,
      providers: providers[0]?.count || 0,
      pendingPosting: pendingPosting[0]?.count || 0,
      wallets,
      recent: recent.map(r => ({ ...r, amount: String(r.amount), reportAmount: String(r.reportAmount) })),
    });
  } catch (e) { fail(res, e); }
});

// ---------- Reports ----------

router.get('/reports', requireFeature('financial_services.reports'), requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { from, to, providerId, kind } = req.query;
    const fromDay = from ? date(from) : null;
    const toDay = to ? date(to) : null;
    if (kind && !kinds.includes(kind)) throw bad('Choose a valid record type.');
    const conditions = [
      Prisma.sql`r."tenantId" = ${s.tenantId}`,
      branchCond('r', s),
    ];
    if (fromDay) conditions.push(Prisma.sql`r."businessDate" >= ${fromDay}::date`);
    if (toDay) conditions.push(Prisma.sql`r."businessDate" <= ${toDay}::date`);
    if (providerId) conditions.push(Prisma.sql`r."providerId" = ${providerId}`);
    if (kind) conditions.push(Prisma.sql`r.kind = ${kind}`);
    const where = Prisma.join(conditions, ' AND ');
    const fromSql = Prisma.raw(recordFrom);
    const [summary, byDay, byProvider, floatByDay, wallets, fees] = await Promise.all([
      prisma.$queryRaw`SELECT r.kind, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(r."reportAmount"),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY r.kind, r."reportCurrency" ORDER BY r.kind, r."reportCurrency"`,
      prisma.$queryRaw`SELECT r."businessDate"::text AS day, r.kind, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(r."reportAmount"),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY r."businessDate", r.kind, r."reportCurrency" ORDER BY r."businessDate"`,
      prisma.$queryRaw`SELECT COALESCE(p.name, 'Unassigned') AS provider, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(r."reportAmount"),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY p.name, r."reportCurrency" ORDER BY amount DESC`,
      prisma.$queryRaw`SELECT p.id AS "providerId", COALESCE(p.name, 'Unassigned') AS provider, r."businessDate"::text AS day, r."reportCurrency" AS currency,
        COALESCE(SUM(CASE WHEN r.kind = 'deposit' THEN r."reportAmount" ELSE 0 END),0)::float AS deposits,
        COALESCE(SUM(CASE WHEN r.kind IN ('withdrawal','bill_payment') THEN r."reportAmount" ELSE 0 END),0)::float AS payouts,
        COALESCE(SUM(CASE WHEN r.kind = 'commission' THEN r."reportAmount" ELSE 0 END),0)::float AS commissions,
        COALESCE(SUM(CASE WHEN r.kind IN ('deposit','commission','income') THEN r."reportAmount" WHEN r.kind IN ('withdrawal','bill_payment','expense') THEN -r."reportAmount" ELSE 0 END),0)::float AS net
        FROM ${fromSql} WHERE ${where} GROUP BY p.id, p.name, r."businessDate", r."reportCurrency" ORDER BY r."businessDate" DESC`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS customers, COUNT(*) FILTER (WHERE c.active)::int AS active, COALESCE(SUM(c."walletBalance"),0)::float AS totalBalance, c.currency FROM financial_service_customers c WHERE c."tenantId" = ${s.tenantId} AND ${branchCond('c', s)} GROUP BY c.currency`,
      prisma.$queryRaw`SELECT COALESCE(SUM(r."commissionAmount"),0)::float AS commissions, COALESCE(SUM(r."chargeAmount"),0)::float AS charges, r."reportCurrency" AS currency FROM ${fromSql} WHERE ${where} GROUP BY r."reportCurrency"`,
    ]);
    res.json({
      summary: summary.map(r => ({ ...r, amount: Number(r.amount) })),
      byDay,
      byProvider: byProvider.map(r => ({ ...r, amount: Number(r.amount) })),
      floatByDay,
      wallets,
      fees: fees.map(f => ({ ...f, commissions: Number(f.commissions), charges: Number(f.charges) })),
    });
  } catch (e) { fail(res, e); }
});

// ---------- Records ----------

router.get('/records', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND ${branchCond('r', s)} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 500`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// Transaction principal is a register entry only. It must not be posted as revenue
// outside the double-entry journal created by the accounting config.
router.post('/records', requirePermission('canCreateFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { reference, kind, businessDate, providerId, description, sourceReference, rateDate } = req.body;
    if (!kinds.includes(kind)) throw bad('Choose a valid record type.');
    if (kind === 'expense') throw bad('Record expenses under Accounting → Expenses so they post through the standard expense journal.');
    if (!String(reference || '').trim()) throw bad('A unique reference is required.');
    const value = amount(req.body.amount), rate = amount(req.body.exchangeRate || 1);
    const original = currency(req.body.currency), reporting = currency(req.body.reportCurrency);
    if (original === reporting && !rate.eq(1)) throw bad('Use a rate of 1 for the same currency.');
    if (original !== reporting && (!req.body.exchangeRate || !rateDate)) throw bad('Provide the approved conversion rate and its date.');
    const day = date(businessDate), rateDay = date(rateDate || businessDate);
    const converted = value.mul(rate).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
    const customerId = req.body.customerId || null;
    if (customerId && !customerFundsKinds.has(kind)) throw bad('Customers can only be linked to deposits, withdrawals and bill payments.');
    const id = randomUUID();
    const result = await prisma.$transaction(async tx => {
      let provider = null;
      if (providerId) {
        const providers = await tx.$queryRaw`SELECT * FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`;
        if (!providers.length) throw bad('Select an active provider for this branch.');
        provider = providers[0];
      }
      let customer = null, walletDelta = null, walletAfter = null;
      if (customerId) {
        const customers = await tx.$queryRaw`SELECT * FROM financial_service_customers WHERE id = ${customerId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE FOR UPDATE`;
        if (!customers.length) throw bad('Select an active customer for this branch.');
        customer = customers[0];
        if (String(customer.currency).toUpperCase() !== reporting) throw bad(`This customer\u2019s wallet uses ${customer.currency}; record the transaction in that currency or update the customer.`);
        walletDelta = kind === 'deposit' ? converted.toNumber() : -converted.toNumber();
        if (walletDelta < 0 && Number(customer.walletBalance) + walletDelta < -0.000001) throw bad(`${customer.name} has insufficient wallet balance (${customer.walletBalance} ${customer.currency}).`);
        const updated = await tx.$queryRaw`UPDATE financial_service_customers SET "walletBalance" = "walletBalance" + ${walletDelta}::numeric, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${customerId} RETURNING "walletBalance"`;
        walletAfter = Number(updated[0].walletBalance);
      }
      const fees = computeFees(provider, converted.toNumber());
      const hasFees = provider && customerFundsKinds.has(kind) && (fees.commissionAmount > 0 || fees.chargeAmount > 0);
      await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","customerId","customerName","commissionAmount","chargeAmount","walletBalanceAfter") VALUES (${id},${s.tenantId},${s.branchId},${providerId || null},${req.user.id},${String(reference).trim()},${kind},${day}::date,${original},${value.toFixed(6)}::numeric,${reporting},${rate.toFixed(6)}::numeric,${rateDay}::date,${converted.toFixed(6)}::numeric,${description || null},${sourceReference || null},${customerId},${customer ? String(customer.name) : null},${hasFees ? fees.commissionAmount.toFixed(6) : null}::numeric,${hasFees ? fees.chargeAmount.toFixed(6) : null}::numeric,${walletAfter}::numeric)`;
      const record = {
        id, kind, businessDate: day, reportCurrency: reporting,
        reportAmount: converted.toNumber(), reference: String(reference).trim(), description: description || null,
      };
      const posting = await autoPostFinancialServiceRecord(tx, { tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id, record });
      if (posting.journalId || posting.postingStatus !== 'unposted') {
        await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = ${posting.postingStatus}, "journalId" = ${posting.journalId}, "postedAt" = ${posting.postingStatus === 'posted' ? new Date() : null}, "postedBy" = ${posting.postingStatus === 'posted' ? req.user.id : null} WHERE id = ${id}`;
      }
      return posting;
    });
    res.status(201).json({ id, postingStatus: result.postingStatus });
  } catch (e) { if (e.code === 'P2010' && e.meta?.code === '23505') return res.status(409).json({ error: 'This reference already exists.' }); fail(res, e); }
});

async function postRecordById(recordId, scope, userId) {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw`SELECT * FROM financial_service_records WHERE id = ${recordId} AND "tenantId" = ${scope.tenantId} AND ${branchCond('', scope)} FOR UPDATE`;
    const record = rows[0];
    if (!record) throw Object.assign(new Error('Record not found.'), { statusCode: 404 });
    if (record.postingStatus === 'posted') throw Object.assign(new Error('This record is already posted.'), { statusCode: 409 });
    if (record.postingStatus === 'not_applicable') throw Object.assign(new Error('Internal transfers are not posted to the ledger.'), { statusCode: 409 });
    const config = await ensureFinancialServicesLedgerSetup(tx, scope.tenantId, userId);
    if (!config?.isEnabled) throw Object.assign(new Error('Financial Services posting is disabled.'), { statusCode: 409 });
    const lines = financialServiceRecordLines(config, record);
    if (!lines) {
      await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = 'not_applicable' WHERE id = ${recordId}`;
      return { postingStatus: 'not_applicable' };
    }
    const recordDate = record.businessDate instanceof Date ? record.businessDate : new Date(`${String(record.businessDate).slice(0, 10)}T00:00:00.000Z`)
    const result = await postFinancialServiceJournal(tx, {
      tenantId: scope.tenantId, branchId: scope.branchId, userId,
      record, config, date: recordDate,
    });
    if (!result.posted) throw Object.assign(new Error(result.duplicate ? 'This record is already posted.' : 'Record could not be posted.'), { statusCode: 409 });
    await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = 'posted', "journalId" = ${result.entry.id}, "postedAt" = ${new Date()}, "postedBy" = ${userId} WHERE id = ${recordId}`;
    return { postingStatus: 'posted', journalId: result.entry.id };
  });
}

router.post('/records/:id/post', requireFeature('financial_services.reports'), requirePermission('canManageFinancialServicesAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const result = await postRecordById(req.params.id, s, req.user.id);
    res.json(result);
  } catch (e) { fail(res, e); }
});

router.post('/records/post-pending', requireFeature('financial_services.reports'), requirePermission('canManageFinancialServicesAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const pending = await prisma.$queryRaw`SELECT id FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND "postingStatus" = 'unposted' ORDER BY "businessDate" LIMIT 200`;
    const results = { posted: 0, failed: 0, errors: [] };
    for (const row of pending) {
      try {
        const r = await postRecordById(row.id, s, req.user.id);
        if (r.postingStatus === 'posted') results.posted += 1; else results.failed += 1;
      } catch (e) {
        results.failed += 1;
        results.errors.push({ id: row.id, error: e?.message || 'Post failed' });
      }
    }
    res.json(results);
  } catch (e) { fail(res, e); }
});

// ---------- Chart of accounts for mapping UI ----------

router.get('/accounts', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const accounts = await prisma.account.findMany({
      where: { tenantId: s.tenantId, isActive: true },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, type: true, subType: true, balance: true },
    });
    res.json(accounts);
  } catch (e) { fail(res, e); }
});

export default router;
