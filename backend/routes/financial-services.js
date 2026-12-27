import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission, resolveReqPermissions } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { resolveBranchScope } from '../src/utils/branchAccess.js';
import {
  getFinancialServicesAccountingConfig,
  saveFinancialServicesAccountingConfig,
  ensureFinancialServicesLedgerSetup,
  autoPostFinancialServiceRecord,
  postFinancialServiceFloatOpening,
} from '../src/services/financialServicesAccountingService.js';
import { openCustomerWallet, getCustomerWalletBalance } from '../src/services/customerWalletService.js';
import * as pay from '../src/services/payments/payService.js';
import { syncFinancialServiceRecordExecution, postFinancialServiceRecordCore } from '../src/services/financialServiceExecutionService.js';
import { notifyFsCustomerBySms } from '../src/services/financialServiceSms.js';
import { insertAutoCommissionRecord } from '../src/services/financialServiceAutoCommission.js';

const router = Router();
router.use(authenticateToken, requireFeature('financial_services'));
const fail = (res, error) => res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Financial Services request could not be completed.' });
const bad = message => Object.assign(new Error(message), { statusCode: 400 });
const notifyAgent = (tenantId, userId, title, message, type = 'success', metadata = {}) =>
  prisma.notification.create({ data: { tenantId, userId, channel: 'in_app', title, message, type, metadata } }).catch(() => {});
const categories = ['bank', 'mobile_money', 'transfer', 'bill_payment', 'other'];
const kinds = ['deposit', 'withdrawal', 'transfer', 'bill_payment', 'commission', 'income', 'expense'];
// Each record kind has its own create permission — no single bundled grant.
const recordKindPermissions = {
  deposit: 'canCreateFinancialServiceDeposit',
  withdrawal: 'canCreateFinancialServiceWithdrawal',
  transfer: 'canCreateFinancialServiceTransfer',
  bill_payment: 'canCreateFinancialServiceBillPayment',
  commission: 'canCreateFinancialServiceCommission',
  income: 'canCreateFinancialServiceIncome',
};
const requireRecordKindPermission = async (req, res, next) => {
  try {
    const required = recordKindPermissions[String(req.body?.kind || '')];
    if (!required) return next(); // unknown kinds are rejected by route validation
    const fallback = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
    if (fallback.includes(required) || fallback.includes('*')) return next();
    const effective = await resolveReqPermissions(req);
    if (effective.includes(required) || effective.includes('*')) return next();
    return res.status(403).json({ message: 'Permission denied', required });
  } catch (e) { next(e); }
};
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
// Reversal rows mirror the original register entry: they carry a positive
// reportAmount plus reversalOfId, so every total must negate them explicitly.
const signedReportAmount = Prisma.sql`CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END`;
const optionalAmount = value => {
  if (value === undefined || value === null || value === '') return null;
  return amount(value).toFixed(6);
};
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

router.get('/providers', requirePermission('canViewFinancialServiceProviders'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const [rows, activity, volumes, floats] = await Promise.all([
      prisma.$queryRaw`SELECT * FROM financial_service_providers WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} ORDER BY name`,
      prisma.$queryRaw`SELECT "providerId", COUNT(*)::int AS "transactionCount", MAX("businessDate")::text AS "lastActivity"
        FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} GROUP BY "providerId"`,
      prisma.$queryRaw`SELECT "providerId", "reportCurrency" AS currency, COALESCE(SUM(${signedReportAmount}),0)::float AS amount
        FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} GROUP BY "providerId", "reportCurrency"`,
      prisma.$queryRaw`SELECT f."providerId", COUNT(*)::int AS count FROM financial_service_float_accounts f
        WHERE f."tenantId" = ${s.tenantId} AND ${branchCond('f', s)} AND f."providerId" IS NOT NULL GROUP BY f."providerId"`,
    ]);
    const actMap = new Map(activity.map(a => [a.providerId, a]));
    const volMap = new Map();
    for (const v of volumes) {
      const list = volMap.get(v.providerId) || [];
      list.push({ currency: v.currency, amount: Number(v.amount) || 0 });
      volMap.set(v.providerId, list);
    }
    const floatMap = new Map(floats.map(f => [f.providerId, f.count]));
    res.json(rows.map(p => ({
      ...p,
      transactionCount: actMap.get(p.id)?.transactionCount || 0,
      lastActivity: actMap.get(p.id)?.lastActivity || null,
      volumes: volMap.get(p.id) || [],
      floatCount: floatMap.get(p.id) || 0,
    })));
  } catch (e) { fail(res, e); }
});

router.post('/providers', requireFeature('financial_services.providers'), requirePermission('canCreateFinancialProvider'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, category, country, network, reference, notes, dailyLimit } = req.body;
    if (!String(name || '').trim() || !categories.includes(category) || !/^[A-Z]{2}$/.test(String(country || ''))) throw bad('Enter a provider name, category and two-letter country code.');
    if (network && !floatNetworks.includes(network)) throw bad('Choose a valid provider network.');
    const fees = providerFees(req.body);
    const limit = optionalAmount(dailyLimit);
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO financial_service_providers (id,"tenantId","branchId",name,category,country,network,reference,notes,"commissionType","commissionValue","chargeType","chargeValue","dailyLimit") VALUES (${id},${s.tenantId},${s.branchId},${String(name).trim()},${category},${country},${network || null},${reference || null},${notes || null},${fees.commissionType},${fees.commissionValue},${fees.chargeType},${fees.chargeValue},${limit}::numeric)`;
    res.status(201).json({ id });
  } catch (e) { fail(res, e); }
});

router.patch('/providers/:id', requireFeature('financial_services.providers'), requirePermission('canEditFinancialProvider'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Provider not found.'), { statusCode: 404 });
    const { name, category, country, network, reference, notes, active, dailyLimit } = req.body;
    if (network && !floatNetworks.includes(network)) throw bad('Choose a valid provider network.');
    const hasFees = ['commissionType', 'commissionValue', 'chargeType', 'chargeValue'].some((k) => k in req.body);
    const fees = hasFees ? providerFees(req.body) : null;
    const hasLimit = dailyLimit !== undefined;
    const limit = hasLimit ? optionalAmount(dailyLimit) : null;
    await prisma.$executeRaw`UPDATE financial_service_providers SET
      name = COALESCE(${name ? String(name).trim() : null}, name),
      category = COALESCE(${category || null}, category),
      country = COALESCE(${country || null}, country),
      network = COALESCE(${network || null}, network),
      reference = COALESCE(${reference ?? null}, reference),
      notes = COALESCE(${notes ?? null}, notes),
      active = COALESCE(${active === undefined ? null : Boolean(active)}, active),
      "dailyLimit" = ${hasLimit ? Prisma.sql`${limit}::numeric` : Prisma.sql`"dailyLimit"`},
      "commissionType" = ${fees ? fees.commissionType : Prisma.sql`"commissionType"`},
      "commissionValue" = ${fees ? fees.commissionValue : Prisma.sql`"commissionValue"`},
      "chargeType" = ${fees ? fees.chargeType : Prisma.sql`"chargeType"`},
      "chargeValue" = ${fees ? fees.chargeValue : Prisma.sql`"chargeValue"`}
      WHERE id = ${req.params.id}`;
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

// ---------- Customers (wallets) ----------

// Customers are the shared receivables Customer records; wallet balances live
// in customer_wallet_transactions (direction in/out) via customerWalletService.
const roundMoney = value => Math.round((Number(value) || 0) * 100) / 100;
const customerBranchWhere = scope => scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {};

router.get('/customers', requirePermission('canViewFinancialServiceCustomers'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const [customers, tenant, fsCounts] = await Promise.all([
      prisma.customer.findMany({
        where: { tenantId: s.tenantId, ...customerBranchWhere(s) },
        orderBy: { name: 'asc' },
        include: { wallet: { select: { id: true, isActive: true } } },
      }),
      prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { currency: true } }),
      prisma.$queryRaw`SELECT "customerId", COUNT(*)::int AS count FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND "customerId" IS NOT NULL GROUP BY "customerId"`,
    ]);
    const walletIds = customers.map(c => c.wallet?.isActive ? c.wallet.id : null).filter(Boolean);
    const txnGroups = walletIds.length
      ? await prisma.customerWalletTransaction.groupBy({ by: ['walletId', 'direction'], where: { tenantId: s.tenantId, walletId: { in: walletIds } }, _sum: { amount: true } })
      : [];
    const balances = new Map();
    for (const g of txnGroups) balances.set(g.walletId, roundMoney((balances.get(g.walletId) || 0) + (g.direction === 'in' ? 1 : -1) * Number(g._sum.amount || 0)));
    const countMap = new Map(fsCounts.map(r => [r.customerId, r.count]));
    const currency = String(tenant?.currency || 'UGX').toUpperCase();
    res.json(customers.map(c => ({
      id: c.id, name: c.name, phone: c.phone, email: c.email, idNumber: c.nin,
      address: c.address, notes: c.notes, currency,
      walletBalance: String(balances.get(c.wallet?.id) || 0),
      transactionCount: countMap.get(c.id) || 0,
      active: c.status === 'active', status: c.status,
      walletEnabled: Boolean(c.wallet?.isActive),
      receivableBalance: c.balance,
    })));
  } catch (e) { fail(res, e); }
});

router.post('/customers', requireFeature('financial_services.customers'), requirePermission('canCreateFinancialServiceCustomer'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, phone, email, idNumber, address, notes } = req.body;
    if (!String(name || '').trim()) throw bad('Customer name is required.');
    const customer = await prisma.customer.create({ data: {
      tenantId: s.tenantId, branchId: s.branchId,
      name: String(name).trim(), phone: phone || null, email: email || null,
      nin: idNumber || null, address: address || null, notes: notes || null,
    } });
    res.status(201).json({ id: customer.id });
  } catch (e) { fail(res, e); }
});

router.patch('/customers/:id', requireFeature('financial_services.customers'), requirePermission('canEditFinancialServiceCustomer'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const existing = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: s.tenantId } });
    if (!existing) throw Object.assign(new Error('Customer not found.'), { statusCode: 404 });
    const { name, phone, email, idNumber, address, notes, active } = req.body;
    await prisma.customer.update({ where: { id: existing.id }, data: {
      ...(name !== undefined ? { name: String(name).trim() } : {}),
      ...(phone !== undefined ? { phone: phone || null } : {}),
      ...(email !== undefined ? { email: email || null } : {}),
      ...(idNumber !== undefined ? { nin: idNumber || null } : {}),
      ...(address !== undefined ? { address: address || null } : {}),
      ...(notes !== undefined ? { notes: notes || null } : {}),
      ...(active !== undefined ? { status: active ? 'active' : 'inactive' } : {}),
    } });
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

router.get('/customers/:id/transactions', requirePermission('canViewFinancialServiceRecords'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND r."customerId" = ${req.params.id} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 200`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// ---------- Provider reconciliation ----------

const reconciliationSelect = `x.*, p.name AS "providerName"`;
const reconciliationFrom = `financial_service_reconciliations x JOIN financial_service_providers p ON p.id = x."providerId"`;

router.get('/reconciliations', requireFeature('financial_services.reconciliation'), requirePermission('canViewFinancialServiceReports'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { providerId } = req.query;
    const conditions = [Prisma.sql`x."tenantId" = ${s.tenantId}`, branchCond('x', s)];
    if (providerId) conditions.push(Prisma.sql`x."providerId" = ${providerId}`);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(reconciliationSelect)} FROM ${Prisma.raw(reconciliationFrom)} WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY x."periodEnd" DESC LIMIT 200`;
    res.json(rows.map(r => ({ ...r, registerTotal: String(r.registerTotal), statementTotal: String(r.statementTotal), difference: String(r.difference) })));
  } catch (e) { fail(res, e); }
});

router.post('/reconciliations', requireFeature('financial_services.reconciliation'), requirePermission('canCreateFinancialServiceReconciliation'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { providerId } = req.body;
    const start = date(req.body.periodStart), end = date(req.body.periodEnd);
    if (end < start) throw bad('Period end must be on or after period start.');
    const statement = amount(req.body.statementTotal);
    if (!providerId) throw bad('Select a provider to reconcile.');
    const provider = await prisma.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND active = TRUE`;
    if (!provider.length) throw bad('Select an active provider for this business.');
    const signed = Prisma.sql`CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END`;
    const totals = await prisma.$queryRaw`SELECT
      COALESCE(SUM(CASE WHEN kind = 'deposit' THEN ${signed} ELSE 0 END),0)::float AS deposits,
      COALESCE(SUM(CASE WHEN kind IN ('withdrawal','bill_payment') THEN ${signed} ELSE 0 END),0)::float AS payouts,
      COALESCE(SUM(CASE WHEN kind = 'commission' THEN ${signed} ELSE 0 END),0)::float AS commissions,
      COALESCE(SUM(CASE WHEN kind = 'income' THEN ${signed} ELSE 0 END),0)::float AS otherIncome,
      COALESCE(SUM(CASE WHEN kind = 'expense' THEN ${signed} ELSE 0 END),0)::float AS expenses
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

const floatNetworks = ['mtn_momo', 'airtel_money', 'mpesa', 'mixx', 'halopesa', 'orange_money', 'bank', 'cash', 'other'];
const floatSelect = `f.*, p.name AS "providerName", p.category AS "providerCategory", ma.label AS "merchantAccountLabel", ma.status AS "merchantAccountStatus"`;
const floatFrom = `financial_service_float_accounts f LEFT JOIN financial_service_providers p ON p.id = f."providerId" AND p."tenantId" = f."tenantId" LEFT JOIN merchant_payment_accounts ma ON ma.id = f."merchantAccountId" AND ma."tenantId" = f."tenantId"`;

// Agent float moves opposite to the customer wallet on digital rails: a customer
// cash-in (deposit) makes the agent disburse e-money (float down); a cash-out
// (withdrawal) makes the agent collect e-money (float up). Live execution flips
// deposit/withdrawal because the provider moves the money itself. Cash tills
// always move with physical cash. Returns +1 (float in), -1 (float out), 0.
const floatMovementSign = (kind, network, executionMode) => {
  const digital = network !== 'cash';
  const live = executionMode === 'live';
  if (kind === 'deposit') return digital ? (live ? 1 : -1) : 1;
  if (kind === 'withdrawal') return digital ? (live ? -1 : 1) : -1;
  if (kind === 'bill_payment' || kind === 'expense') return -1;
  if (kind === 'commission' || kind === 'income') return 1;
  return 0;
};

// Signed float movement per account, grouped per kind + execution mode +
// reporting currency so the sign can be applied per record (live vs manual
// flips deposit/withdrawal). A float only tracks records reported in its own
// currency — other-currency rows are ignored rather than mixed into the balance.
const floatMovementQuery = (scope) => prisma.$queryRaw`
  SELECT "floatAccountId", kind, "executionMode", "reportCurrency", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
    FROM financial_service_records
    WHERE "tenantId" = ${scope.tenantId} AND "floatAccountId" IS NOT NULL AND ${branchCond('', scope)}
    GROUP BY "floatAccountId", kind, "executionMode", "reportCurrency"`;

const sameCurrency = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

const withFloatBalances = async (scope, rows) => {
  const movements = await floatMovementQuery(scope);
  const floatById = new Map((rows || []).map(f => [f.id, f]));
  const moveMap = new Map();
  for (const m of movements) {
    const f = floatById.get(m.floatAccountId);
    if (!f || !sameCurrency(f.currency, m.reportCurrency)) continue;
    const sign = floatMovementSign(m.kind, f.network, m.executionMode);
    moveMap.set(m.floatAccountId, (moveMap.get(m.floatAccountId) || 0) + sign * (Number(m.amount) || 0));
  }
  return (rows || []).map(f => ({ ...f, openingBalance: Number(f.openingBalance) || 0, balance: Math.round(((Number(f.openingBalance) || 0) + (moveMap.get(f.id) || 0)) * 100) / 100 }));
};

router.get('/float-accounts', requirePermission('canViewFinancialServiceFloatAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(floatSelect)} FROM ${Prisma.raw(floatFrom)} WHERE f."tenantId" = ${s.tenantId} AND ${branchCond('f', s)} ORDER BY f.name`;
    res.json(await withFloatBalances(s, rows));
  } catch (e) { fail(res, e); }
});

router.post('/float-accounts', requireFeature('financial_services.float_accounts'), requirePermission('canCreateFinancialServiceFloat'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, network, accountNo, currency: ccy, providerId, merchantAccountId, openingBalance, openingDate, notes, dailyLimit } = req.body;
    if (!String(name || '').trim()) throw bad('Float account name is required.');
    if (!floatNetworks.includes(network)) throw bad('Choose a valid float network.');
    const walletCurrency = ccy ? currency(ccy) : 'UGX';
    const opening = openingBalance === undefined || openingBalance === null || openingBalance === '' ? new Prisma.Decimal(0) : new Prisma.Decimal(String(openingBalance));
    if (!opening.isFinite() || opening.isNegative() || opening.decimalPlaces() > 6) throw bad('Opening balance must be zero or positive.');
    if (providerId) {
      const providers = await prisma.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
      if (!providers.length) throw bad('Select a provider for this branch.');
    }
    if (merchantAccountId) {
      const accounts = await prisma.merchantPaymentAccount.findFirst({ where: { id: merchantAccountId, tenantId: s.tenantId, isActive: true, status: 'active' } });
      if (!accounts) throw bad('Select an active connected payment account for live execution.');
      if (String(accounts.currency).toUpperCase() !== walletCurrency) throw bad(`The linked payment account uses ${accounts.currency}; match the float currency.`);
    }
    const id = randomUUID();
    const created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO financial_service_float_accounts (id,"tenantId","branchId","providerId",name,network,"accountNo",currency,"merchantAccountId","openingBalance","openingDate",notes,"dailyLimit","createdBy") VALUES (${id},${s.tenantId},${s.branchId},${providerId || null},${String(name).trim()},${network},${accountNo || null},${walletCurrency},${merchantAccountId || null},${opening.toFixed(6)}::numeric,${openingDate ? date(openingDate) : null}::date,${notes || null},${optionalAmount(dailyLimit)}::numeric,${req.user.id})`;
      const config = await ensureFinancialServicesLedgerSetup(tx, s.tenantId, req.user.id);
      if (opening.gt(0)) {
        await postFinancialServiceFloatOpening(tx, {
          tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id,
          floatAccount: { id, name: String(name).trim(), currency: walletCurrency, accountNo: accountNo || null, openingBalance: opening.toNumber(), openingDate: openingDate || null },
          config,
        });
      }
      return { id };
    });
    res.status(201).json(created);
  } catch (e) { fail(res, e); }
});

router.patch('/float-accounts/:id', requireFeature('financial_services.float_accounts'), requirePermission('canEditFinancialServiceFloat'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT * FROM financial_service_float_accounts WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Float account not found.'), { statusCode: 404 });
    const { name, network, accountNo, providerId, merchantAccountId, notes, active, dailyLimit } = req.body;
    if (network && !floatNetworks.includes(network)) throw bad('Choose a valid float network.');
    const hasLimit = dailyLimit !== undefined;
    const limit = hasLimit ? optionalAmount(dailyLimit) : null;
    if (merchantAccountId) {
      const accounts = await prisma.merchantPaymentAccount.findFirst({ where: { id: merchantAccountId, tenantId: s.tenantId, isActive: true, status: 'active' } });
      if (!accounts) throw bad('Select an active connected payment account for live execution.');
      if (String(accounts.currency).toUpperCase() !== String(rows[0].currency).toUpperCase()) throw bad(`The linked payment account uses ${accounts.currency}; match the float currency.`);
    }
    await prisma.$executeRaw`UPDATE financial_service_float_accounts SET
      name = COALESCE(${name ? String(name).trim() : null}, name),
      network = COALESCE(${network || null}, network),
      "accountNo" = COALESCE(${accountNo ?? null}, "accountNo"),
      "providerId" = COALESCE(${providerId ?? null}, "providerId"),
      "merchantAccountId" = ${merchantAccountId === undefined ? rows[0].merchantAccountId : merchantAccountId},
      notes = COALESCE(${notes ?? null}, notes),
      "dailyLimit" = ${hasLimit ? Prisma.sql`${limit}::numeric` : Prisma.sql`"dailyLimit"`},
      active = COALESCE(${active === undefined ? null : Boolean(active)}, active),
      "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${req.params.id}`;
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

router.get('/float-accounts/:id/transactions', requirePermission('canViewFinancialServiceRecords'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const floats = await prisma.$queryRaw`SELECT id FROM financial_service_float_accounts WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!floats.length) throw Object.assign(new Error('Float account not found.'), { statusCode: 404 });
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND r."floatAccountId" = ${req.params.id} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 200`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// Live float balance on the linked payment account (provider-side truth).
router.get('/float-accounts/:id/provider-balance', requirePermission('canViewFinancialServiceFloatAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT * FROM financial_service_float_accounts WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Float account not found.'), { statusCode: 404 });
    const float = rows[0];
    if (!float.merchantAccountId) throw bad('This float is not linked to a connected payment account.');
    const account = await prisma.merchantPaymentAccount.findFirst({ where: { id: float.merchantAccountId, tenantId: s.tenantId } });
    if (!account) throw bad('The linked payment account no longer exists.');
    const result = await pay.getConnectedAccountBalance(s.tenantId, account.id, float.currency);
    res.json(result);
  } catch (e) { fail(res, e); }
});

// Connected payment accounts an agent float can link to for live execution.
// Exposes only non-secret metadata — credentials stay in the payments vault.
router.get('/payment-accounts', requirePermission('canViewFinancialServiceFloatAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    res.json(await pay.listConnectedAccounts(s.tenantId));
  } catch (e) { fail(res, e); }
});

// ---------- Accounting configuration ----------

router.get('/accounting-config', requirePermission('canViewFinancialServicesAccounts'), async (req, res) => {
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

router.put('/accounting-config', requireFeature('financial_services.reports'), requirePermission('canEditFinancialServicesAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const config = await saveFinancialServicesAccountingConfig(prisma, s.tenantId, req.user.id, req.body || {});
    res.json({ config });
  } catch (e) { fail(res, e); }
});

// ---------- Overview dashboard ----------

router.get('/overview', requirePermission('canViewFinancialServiceReports'), async (req, res) => {
  try {
    const s = await branchScope(req);
    await ensureFinancialServicesLedgerSetup(prisma, s.tenantId, req.user.id);
    const [totals, byDay, providers, pendingPosting, recent, walletStats, tenant] = await Promise.all([
      prisma.$queryRaw`SELECT kind, "reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(${signedReportAmount}),0)::float AS amount FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} GROUP BY kind, "reportCurrency" ORDER BY kind, "reportCurrency"`,
      prisma.$queryRaw`SELECT "businessDate"::text AS day, kind, "reportCurrency" AS currency, COALESCE(SUM(${signedReportAmount}),0)::float AS amount FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND "businessDate" >= CURRENT_DATE - INTERVAL '30 days' GROUP BY "businessDate", kind, "reportCurrency" ORDER BY "businessDate"`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM financial_service_providers WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND "postingStatus" = 'unposted'`,
      prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND ${branchCond('r', s)} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 8`,
      prisma.customerWalletTransaction.groupBy({ by: ['direction'], where: { tenantId: s.tenantId, ...(s.branchId ? { branchId: s.branchId } : {}) }, _sum: { amount: true } }),
      prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { currency: true } }),
    ]);
    const walletBalance = roundMoney((walletStats || []).reduce((sum, g) => sum + (g.direction === 'in' ? 1 : -1) * Number(g._sum.amount || 0), 0));
    const walletCustomers = await prisma.customer.count({ where: { tenantId: s.tenantId, walletEnabled: true, ...customerBranchWhere(s) } });
    const wallets = [{ customers: walletCustomers, active: walletCustomers, totalBalance: walletBalance, currency: String(tenant?.currency || 'UGX').toUpperCase() }];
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

router.get('/reports', requireFeature('financial_services.reports'), requirePermission('canViewFinancialServiceReports'), async (req, res) => {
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
    const [summary, byDay, byProvider, floatByDay, walletGroups, fees, tenant, floatRows] = await Promise.all([
      prisma.$queryRaw`SELECT r.kind, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(${Prisma.sql`CASE WHEN r."reversalOfId" IS NOT NULL THEN -r."reportAmount" ELSE r."reportAmount" END`}),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY r.kind, r."reportCurrency" ORDER BY r.kind, r."reportCurrency"`,
      prisma.$queryRaw`SELECT r."businessDate"::text AS day, r.kind, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(${Prisma.sql`CASE WHEN r."reversalOfId" IS NOT NULL THEN -r."reportAmount" ELSE r."reportAmount" END`}),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY r."businessDate", r.kind, r."reportCurrency" ORDER BY r."businessDate"`,
      prisma.$queryRaw`SELECT COALESCE(p.name, 'Unassigned') AS provider, r."reportCurrency" AS currency, COUNT(*)::int AS count, COALESCE(SUM(${Prisma.sql`CASE WHEN r."reversalOfId" IS NOT NULL THEN -r."reportAmount" ELSE r."reportAmount" END`}),0)::float AS amount FROM ${fromSql} WHERE ${where} GROUP BY p.name, r."reportCurrency" ORDER BY amount DESC`,
      // Provider rails are digital, so wallet movement is the mirror of the
      // register: customer deposits disburse e-money (wallet down), withdrawals
      // collect it (wallet up); bill payments and expenses draw the wallet down.
      prisma.$queryRaw`SELECT p.id AS "providerId", COALESCE(p.name, 'Unassigned') AS provider, r."businessDate"::text AS day, r."reportCurrency" AS currency,
        COALESCE(SUM(CASE WHEN r.kind = 'deposit' THEN r."reportAmount" ELSE 0 END),0)::float AS deposits,
        COALESCE(SUM(CASE WHEN r.kind = 'withdrawal' THEN r."reportAmount" ELSE 0 END),0)::float AS withdrawals,
        COALESCE(SUM(CASE WHEN r.kind = 'bill_payment' THEN r."reportAmount" ELSE 0 END),0)::float AS bill_payments,
        COALESCE(SUM(CASE WHEN r.kind IN ('commission','income') THEN r."reportAmount" ELSE 0 END),0)::float AS earnings,
        COALESCE(SUM(CASE WHEN r.kind = 'expense' THEN r."reportAmount" ELSE 0 END),0)::float AS expenses,
        COALESCE(SUM(CASE WHEN r."reversalOfId" IS NOT NULL THEN -(
          CASE
            WHEN r.kind = 'deposit' AND r."executionMode" = 'live' THEN r."reportAmount"
            WHEN r.kind = 'deposit' THEN -r."reportAmount"
            WHEN r.kind = 'withdrawal' AND r."executionMode" = 'live' THEN -r."reportAmount"
            WHEN r.kind = 'withdrawal' THEN r."reportAmount"
            WHEN r.kind IN ('bill_payment','expense') THEN -r."reportAmount"
            WHEN r.kind IN ('commission','income') THEN r."reportAmount"
            ELSE 0 END) ELSE (
          CASE
            WHEN r.kind = 'deposit' AND r."executionMode" = 'live' THEN r."reportAmount"
            WHEN r.kind = 'deposit' THEN -r."reportAmount"
            WHEN r.kind = 'withdrawal' AND r."executionMode" = 'live' THEN -r."reportAmount"
            WHEN r.kind = 'withdrawal' THEN r."reportAmount"
            WHEN r.kind IN ('bill_payment','expense') THEN -r."reportAmount"
            WHEN r.kind IN ('commission','income') THEN r."reportAmount"
            ELSE 0 END) END),0)::float AS net
        FROM ${fromSql} WHERE ${where} GROUP BY p.id, p.name, r."businessDate", r."reportCurrency" ORDER BY r."businessDate" DESC`,
      prisma.customerWalletTransaction.groupBy({ by: ['direction'], where: { tenantId: s.tenantId, ...(s.branchId ? { branchId: s.branchId } : {}) }, _sum: { amount: true } }),
      prisma.$queryRaw`SELECT COALESCE(SUM(r."commissionAmount"),0)::float AS commissions, COALESCE(SUM(r."chargeAmount"),0)::float AS charges, r."reportCurrency" AS currency FROM ${fromSql} WHERE ${where} GROUP BY r."reportCurrency"`,
      prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { currency: true } }),
      prisma.$queryRaw`SELECT ${Prisma.raw(floatSelect)} FROM ${Prisma.raw(floatFrom)} WHERE f."tenantId" = ${s.tenantId} AND ${branchCond('f', s)} ORDER BY f.name`,
    ]);
    const floats = await withFloatBalances(s, floatRows);
    const walletBalance = roundMoney((walletGroups || []).reduce((sum, g) => sum + (g.direction === 'in' ? 1 : -1) * Number(g._sum.amount || 0), 0));
    const walletCustomers = await prisma.customer.count({ where: { tenantId: s.tenantId, walletEnabled: true, ...customerBranchWhere(s) } });
    const wallets = [{ customers: walletCustomers, active: walletCustomers, totalBalance: walletBalance, currency: String(tenant?.currency || 'UGX').toUpperCase() }];
    res.json({
      summary: summary.map(r => ({ ...r, amount: Number(r.amount) })),
      byDay,
      byProvider: byProvider.map(r => ({ ...r, amount: Number(r.amount) })),
      floatByDay: floatByDay.map(d => ({ ...d, net: Math.round((Number(d.net) || 0) * 100) / 100 })),
      floats,
      wallets,
      fees: fees.map(f => ({ ...f, commissions: Number(f.commissions), charges: Number(f.charges) })),
    });
  } catch (e) { fail(res, e); }
});

// ---------- Records ----------

router.get('/records', requirePermission('canViewFinancialServiceRecords'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE r."tenantId" = ${s.tenantId} AND ${branchCond('r', s)} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 500`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// Transaction principal is a register entry only. It must not be posted as revenue
// outside the double-entry journal created by the accounting config.
router.post('/records', requireRecordKindPermission, async (req, res) => {
  try {
    const s = await branchScope(req);
    const { reference, kind, businessDate, providerId, description, sourceReference, counterpartyRef, rateDate, floatAccountId } = req.body;
    const counterparty = String(counterpartyRef || '').trim().slice(0, 80) || null;
    if (!kinds.includes(kind)) throw bad('Choose a valid record type.');
    if (kind === 'expense') throw bad('Record expenses under Accounting → Expenses so they post through the standard expense journal.');
    const executionMode = req.body.executionMode === 'live' ? 'live' : 'manual';
    const liveAllowed = customerFundsKinds.has(kind) && Boolean(req.body.customerId);
    if (executionMode === 'live') {
      if (!liveAllowed) throw bad('Live execution is only available for deposits, withdrawals and bill payments linked to a customer.');
      if (!req.tenantFeatures?.has('financial_services.live')) throw Object.assign(new Error('Live provider execution is not enabled for this business.'), { statusCode: 403 });
    }
    if (!String(reference || '').trim()) throw bad('A unique reference is required.');
    const value = amount(req.body.amount), rate = amount(req.body.exchangeRate || 1);
    const original = currency(req.body.currency), reporting = currency(req.body.reportCurrency);
    if (original === reporting && !rate.eq(1)) throw bad('Use a rate of 1 for the same currency.');
    if (original !== reporting && (!req.body.exchangeRate || !rateDate)) throw bad('Provide the approved conversion rate and its date.');
    const day = date(businessDate), rateDay = date(rateDate || businessDate);
    const converted = value.mul(rate).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
    const customerId = req.body.customerId || null;
    if (customerId && !customerFundsKinds.has(kind)) throw bad('Customers can only be linked to deposits, withdrawals and bill payments.');
    let floatAccount = null;
    if (floatAccountId) {
      const floats = await prisma.$queryRaw`SELECT * FROM financial_service_float_accounts WHERE id = ${floatAccountId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`;
      if (!floats.length) throw bad('Select an active float account for this branch.');
      floatAccount = floats[0];
    }
    const id = randomUUID();
    const result = await prisma.$transaction(async tx => {
      let provider = null;
      if (providerId) {
        const providers = await tx.$queryRaw`SELECT * FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`;
        if (!providers.length) throw bad('Select an active provider for this branch.');
        provider = providers[0];
      }
      let customer = null, wallet = null, walletAmount = null, walletBalanceBefore = null;
      if (customerId) {
        customer = await tx.customer.findFirst({
          where: { id: customerId, tenantId: s.tenantId, status: 'active', ...customerBranchWhere(s) },
        });
        if (!customer) throw bad('Select an active customer for this branch.');
        if (executionMode === 'live' && !customer.phone && !counterparty) throw bad('The customer needs a MoMo number (on their profile or as the counterparty reference) for live execution.');
        const opened = await openCustomerWallet(tx, { scope: { tenantId: s.tenantId, branchId: s.branchId }, customerId, userId: req.user.id, branchId: s.branchId, allowLegacyMigration: false });
        wallet = opened.wallet;
        walletBalanceBefore = await getCustomerWalletBalance(tx, s.tenantId, wallet.id);
        walletAmount = converted.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const delta = kind === 'deposit' ? walletAmount.toNumber() : -walletAmount.toNumber();
        if (delta < 0 && roundMoney(walletBalanceBefore + delta) < -0.005) throw bad(`${customer.name} has insufficient wallet balance (${walletBalanceBefore}).`);
      }
      // Float guard: any movement that takes money OUT of a registered float
      // must not exceed its balance — opening float plus signed register
      // movement. On digital rails that is mostly customer deposits (the agent
      // disburses e-money); live payouts and cash-till withdrawals also draw
      // the float down. The row lock serializes concurrent postings.
      if (floatAccount) {
        const locked = await tx.$queryRaw`SELECT network, currency, "openingBalance" FROM financial_service_float_accounts WHERE id = ${floatAccount.id} FOR UPDATE`;
        const fnet = locked[0]?.network || floatAccount.network;
        // The guard only applies when the record is reported in the float's own
        // currency — there is no conversion rate to the float currency.
        if (floatMovementSign(kind, fnet, executionMode) < 0 && sameCurrency(locked[0]?.currency || floatAccount.currency, reporting)) {
          const move = await tx.$queryRaw`SELECT kind, "executionMode", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
            FROM financial_service_records
            WHERE "tenantId" = ${s.tenantId} AND "floatAccountId" = ${floatAccount.id} AND "reportCurrency" = ${reporting}
            GROUP BY kind, "executionMode"`;
          let balance = Number(locked[0]?.openingBalance || 0);
          for (const m of move) balance += floatMovementSign(m.kind, fnet, m.executionMode) * (Number(m.amount) || 0);
          const available = roundMoney(balance);
          const required = roundMoney(converted.toNumber());
          if (required > available + 0.005) {
            throw bad(`${floatAccount.name} has insufficient float — available ${available}, required ${required}. Top it up or choose another float.`);
          }
        }
      }
      // Daily limits: provider and float caps bound the day's register volume
      // in reporting currency; reversals net out of the total.
      if (req.tenantFeatures?.has('financial_services.limits')) {
        for (const [column, idValue, label, cap] of [
          ['"providerId"', provider?.id, provider?.name, provider?.dailyLimit],
          ['"floatAccountId"', floatAccount?.id, floatAccount?.name, floatAccount?.dailyLimit],
        ]) {
          const capNum = Number(cap);
          if (!idValue || !Number.isFinite(capNum) || capNum <= 0) continue;
          const usedRows = await tx.$queryRaw`SELECT COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS total
            FROM financial_service_records
            WHERE "tenantId" = ${s.tenantId} AND "businessDate" = ${day}::date AND "reportCurrency" = ${reporting} AND ${Prisma.raw(column)} = ${idValue}`;
          const projected = roundMoney((Number(usedRows[0]?.total) || 0) + converted.toNumber());
          if (projected > capNum + 0.005) {
            throw bad(`${label} has reached its daily limit — ${capNum} ${reporting} allowed, ${roundMoney(Number(usedRows[0]?.total) || 0)} already used today.`);
          }
        }
      }
      const fees = computeFees(provider, converted.toNumber());
      const hasFees = provider && customerFundsKinds.has(kind) && (fees.commissionAmount > 0 || fees.chargeAmount > 0);
      await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus") VALUES (${id},${s.tenantId},${s.branchId},${providerId || null},${req.user.id},${String(reference).trim()},${kind},${day}::date,${original},${value.toFixed(6)}::numeric,${reporting},${rate.toFixed(6)}::numeric,${rateDay}::date,${converted.toFixed(6)}::numeric,${description || null},${sourceReference || null},${counterparty},${customerId},${customer ? String(customer.name) : null},${hasFees ? fees.commissionAmount.toFixed(6) : null}::numeric,${hasFees ? fees.chargeAmount.toFixed(6) : null}::numeric,${floatAccount?.id || null},${executionMode},${executionMode === 'live' ? 'initiating' : null})`;
      // Provider commission (percent/fixed on the provider) is booked
      // automatically as its own register row so it moves float and posts
      // commission income — manual entries only; live parents earn it once the
      // provider confirms (see the execution sync).
      if (executionMode === 'manual' && customerFundsKinds.has(kind) && fees.commissionAmount > 0) {
        await insertAutoCommissionRecord(tx, {
          tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id,
          parentId: id, providerId: provider?.id || null, floatAccountId: floatAccount?.id || null,
          businessDate: day, reportCurrency: reporting, commissionAmount: fees.commissionAmount,
          parentReference: String(reference).trim(), parentKind: kind,
        });
      }
      if (wallet) {
        await tx.customerWalletTransaction.create({ data: {
          tenantId: s.tenantId,
          branchId: s.branchId || wallet.branchId || customer.branchId || null,
          walletId: wallet.id,
          userId: req.user.id,
          kind: `financial_service_${kind}`,
          direction: kind === 'deposit' ? 'in' : 'out',
          amount: walletAmount.toFixed(2),
          reference: String(reference).trim(),
          sourceType: 'financial_service_record',
          sourceId: id,
          notes: description || null,
        } });
        const walletAfter = await getCustomerWalletBalance(tx, s.tenantId, wallet.id);
        await tx.$executeRaw`UPDATE financial_service_records SET "walletBalanceAfter" = ${walletAfter}::numeric WHERE id = ${id}`;
      }
      const record = {
        id, kind, businessDate: day, reportCurrency: reporting,
        reportAmount: converted.toNumber(), reference: String(reference).trim(), description: description || null,
      };
      // Live records post their journal only after the provider confirms —
      // the execution sync calls postFinancialServiceRecordCore on success.
      if (executionMode === 'live') {
        return { postingStatus: 'unposted', live: true, record, customer, floatAccount, converted };
      }
      const posting = await autoPostFinancialServiceRecord(tx, { tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id, record });
      if (posting.journalId || posting.postingStatus !== 'unposted') {
        await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = ${posting.postingStatus}, "journalId" = ${posting.journalId}, "postedAt" = ${posting.postingStatus === 'posted' ? new Date() : null}, "postedBy" = ${posting.postingStatus === 'posted' ? req.user.id : null} WHERE id = ${id}`;
      }
      return posting;
    });
    if (result.live) {
      try {
        const payArgs = {
          tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id,
          accountId: result.floatAccount?.merchantAccountId || null,
          amount: result.converted.toNumber(), currency: reporting,
          msisdn: counterparty || result.customer?.phone, customerName: result.customer?.name,
          customerPhone: counterparty || result.customer?.phone, customerId,
          description: description || null,
          idempotencyKey: `fs-${id}`,
          metadata: { financialServiceRecordId: id, financialServiceKind: kind },
        };
        if (kind !== 'deposit' && result.floatAccount?.merchantAccountId) {
          const capacity = await pay.checkPayoutCapacity(s.tenantId, result.floatAccount.merchantAccountId, payArgs.amount, reporting);
          if (capacity.supported && capacity.sufficient === false) {
            await prisma.$executeRaw`UPDATE financial_service_records SET "executionStatus" = 'failed' WHERE id = ${id}`;
            return res.status(201).json({ id, postingStatus: 'unposted', executionStatus: 'failed', warning: `Connected wallet balance (${capacity.balance} ${reporting}) is below the payout amount.` });
          }
        }
        const initiated = kind === 'deposit'
          ? await pay.collect(payArgs)
          : await pay.disburse(payArgs);
        const p = initiated.payment;
        const execStatus = ['SUCCESSFUL', 'SETTLED'].includes(p.status) ? 'successful' : ['FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(p.status) ? 'failed' : 'pending';
        await prisma.$executeRaw`UPDATE financial_service_records SET "paymentId" = ${p.id}, "executionStatus" = ${execStatus} WHERE id = ${id}`;
        await syncFinancialServiceRecordExecution(p, { userId: req.user.id }).catch(() => {});
        const fresh = await prisma.$queryRaw`SELECT "executionStatus","postingStatus" FROM financial_service_records WHERE id = ${id}`;
        if (fresh[0]?.executionStatus === 'successful' && req.tenantFeatures?.has('financial_services.notifications')) {
          notifyAgent(s.tenantId, req.user.id, 'Live transaction confirmed', `${kind === 'deposit' ? 'Collection' : 'Payout'} of ${reporting} ${result.converted.toNumber()} (${reference}) was confirmed by the provider.`, 'success', { financialServiceRecordId: id, paymentId: p.id });
        }
        return res.status(201).json({ id, postingStatus: fresh[0]?.postingStatus || 'unposted', executionStatus: fresh[0]?.executionStatus || execStatus, paymentId: p.id });
      } catch (e) {
        await prisma.$executeRaw`UPDATE financial_service_records SET "executionStatus" = 'failed' WHERE id = ${id}`.catch(() => {});
        return res.status(201).json({ id, postingStatus: 'unposted', executionStatus: 'failed', warning: e?.message || 'Live execution could not be started.' });
      }
    }
    if (result.postingStatus === 'posted' && req.tenantFeatures?.has('financial_services.notifications')) {
      notifyAgent(s.tenantId, req.user.id, 'Transaction posted', `${kind} of ${reporting} ${converted.toNumber()} (${String(reference).trim()}) was recorded.`, 'success', { financialServiceRecordId: id });
    }
    if (customerId && customerFundsKinds.has(kind)) {
      const custRows = await prisma.$queryRaw`SELECT phone FROM customers WHERE id = ${customerId} AND "tenantId" = ${s.tenantId}`.catch(() => []);
      await notifyFsCustomerBySms({
        tenantId: s.tenantId, customerId, phone: custRows[0]?.phone || counterparty || null,
        kind, amount: converted.toNumber(), currency: reporting,
        reference: String(reference).trim(), branchId: s.branchId,
        createdBy: req.user.id, features: req.tenantFeatures,
      });
    }
    res.status(201).json({ id, postingStatus: result.postingStatus });
  } catch (e) { if (e.code === 'P2010' && e.meta?.code === '23505') return res.status(409).json({ error: 'This reference already exists.' }); fail(res, e); }
});

// ---------- End-of-day summary entries ----------
// Busy agents often can't key in every transaction. This records the day's
// totals per kind as ONE aggregated register row (entryMode='summary' with
// transactionCount), so float balances, reports and journals stay truthful
// without fake per-customer rows. One summary per float+kind+day is enforced
// by a partial unique index — reverse it before re-entering.
const summaryKinds = ['deposit', 'withdrawal', 'bill_payment', 'commission', 'income'];

router.post('/records/summary', async (req, res) => {
  try {
    const s = await branchScope(req);
    const { businessDate, floatAccountId, providerId } = req.body || {};
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (!entries.length) throw bad('Add at least one kind total to summarize.');
    if (entries.length > 10) throw bad('Too many entries — summarize up to 10 kinds per call.');
    const day = date(businessDate);
    if (!floatAccountId) throw bad('Select the float account these totals belong to.');

    // Permission: the caller needs the create permission for EVERY kind summed.
    const effective = new Set(await resolveReqPermissions(req));
    for (const e of entries) {
      const k = String(e?.kind || '');
      if (!summaryKinds.includes(k)) throw bad(`"${k || 'unknown'}" cannot be summarized — use single transactions for transfers and expenses.`);
      const perm = recordKindPermissions[k];
      if (!effective.has(perm) && !effective.has('*')) {
        return res.status(403).json({ message: 'Permission denied', required: perm });
      }
    }
    // Duplicate kinds in one call would race the unique index — merge first.
    const merged = new Map();
    for (const e of entries) {
      const k = String(e.kind);
      const count = Number(e.transactionCount);
      const total = amount(e.amount);
      if (!Number.isInteger(count) || count < 1 || count > 100000) throw bad(`Enter a valid transaction count for ${k}.`);
      const prev = merged.get(k) || { kind: k, transactionCount: 0, amount: new Prisma.Decimal(0) };
      prev.transactionCount += count;
      prev.amount = prev.amount.plus(total);
      merged.set(k, prev);
    }

    const floats = await prisma.$queryRaw`SELECT * FROM financial_service_float_accounts WHERE id = ${floatAccountId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`;
    if (!floats.length) throw bad('Select an active float account for this branch.');
    const floatAccount = floats[0];
    let provider = null;
    if (providerId) {
      const providers = await prisma.$queryRaw`SELECT * FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} AND active = TRUE`;
      if (!providers.length) throw bad('Select an active provider for this branch.');
      provider = providers[0];
    }

    // Summaries are recorded in the float's own currency — the agent's daily
    // totals are counted in the money they physically hold.
    const reporting = currency(floatAccount.currency);
    const note = String(req.body?.notes || '').trim().slice(0, 300) || null;
    const created = [];

    await prisma.$transaction(async tx => {
      for (const entry of merged.values()) {
        const kind = entry.kind;
        const converted = entry.amount.toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
        const id = randomUUID();
        const reference = `EOD-${day}-${kind}-${floatAccount.id.slice(0, 8)}`.slice(0, 64);
        const description = `End-of-day summary: ${entry.transactionCount} ${kind.replace('_', ' ')} transaction${entry.transactionCount === 1 ? '' : 's'}${note ? ` — ${note}` : ''}`;

        // Same overdraw guard as single records, evaluated against the float's
        // live balance inside this transaction (earlier summary rows included).
        const locked = await tx.$queryRaw`SELECT network, currency, "openingBalance" FROM financial_service_float_accounts WHERE id = ${floatAccount.id} FOR UPDATE`;
        const fnet = locked[0]?.network || floatAccount.network;
        if (floatMovementSign(kind, fnet, 'manual') < 0 && sameCurrency(locked[0]?.currency || floatAccount.currency, reporting)) {
          const move = await tx.$queryRaw`SELECT kind, "executionMode", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
            FROM financial_service_records
            WHERE "tenantId" = ${s.tenantId} AND "floatAccountId" = ${floatAccount.id} AND "reportCurrency" = ${reporting}
            GROUP BY kind, "executionMode"`;
          let balance = Number(locked[0]?.openingBalance || 0);
          for (const m of move) balance += floatMovementSign(m.kind, fnet, m.executionMode) * (Number(m.amount) || 0);
          const available = roundMoney(balance);
          const required = roundMoney(converted.toNumber());
          if (required > available + 0.005) {
            throw bad(`${floatAccount.name} has insufficient float for the ${kind} summary — available ${available}, required ${required}.`);
          }
        }
        // Daily limits count summary totals the same as single records.
        if (req.tenantFeatures?.has('financial_services.limits')) {
          for (const [column, idValue, label, cap] of [
            ['"providerId"', provider?.id, provider?.name, provider?.dailyLimit],
            ['"floatAccountId"', floatAccount.id, floatAccount.name, floatAccount.dailyLimit],
          ]) {
            const capNum = Number(cap);
            if (!idValue || !Number.isFinite(capNum) || capNum <= 0) continue;
            const usedRows = await tx.$queryRaw`SELECT COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS total
              FROM financial_service_records
              WHERE "tenantId" = ${s.tenantId} AND "businessDate" = ${day}::date AND "reportCurrency" = ${reporting} AND ${Prisma.raw(column)} = ${idValue}`;
            const projected = roundMoney((Number(usedRows[0]?.total) || 0) + converted.toNumber());
            if (projected > capNum + 0.005) {
              throw bad(`${label} has reached its daily limit — ${capNum} ${reporting} allowed, ${roundMoney(Number(usedRows[0]?.total) || 0)} already used on ${day}.`);
            }
          }
        }

        const fees = computeFees(provider, converted.toNumber());
        const feeable = provider && customerFundsKinds.has(kind) && (fees.commissionAmount > 0 || fees.chargeAmount > 0);
        await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus","entryMode","transactionCount") VALUES (${id},${s.tenantId},${s.branchId},${provider?.id || null},${req.user.id},${reference},${kind},${day}::date,${reporting},${converted.toFixed(6)}::numeric,${reporting},1::numeric,${day}::date,${converted.toFixed(6)}::numeric,${description},${null},${null},${null},${null},${null},${null},${feeable ? fees.commissionAmount.toFixed(6) : null}::numeric,${feeable ? fees.chargeAmount.toFixed(6) : null}::numeric,${floatAccount.id},'manual',NULL,'summary',${entry.transactionCount})`;

        const record = { id, kind, businessDate: day, reportCurrency: reporting, reportAmount: converted.toNumber(), reference, description };
        const posting = await autoPostFinancialServiceRecord(tx, { tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id, record });
        if (posting.journalId || posting.postingStatus !== 'unposted') {
          await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = ${posting.postingStatus}, "journalId" = ${posting.journalId}, "postedAt" = ${posting.postingStatus === 'posted' ? new Date() : null}, "postedBy" = ${posting.postingStatus === 'posted' ? req.user.id : null} WHERE id = ${id}`;
        }
        // Same auto-commission rule as single records: the provider's percent /
        // fixed commission on the day's totals posts as its own register row.
        let commissionId = null;
        if (feeable && fees.commissionAmount > 0) {
          const comm = await insertAutoCommissionRecord(tx, {
            tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id,
            parentId: id, providerId: provider?.id || null, floatAccountId: floatAccount.id,
            businessDate: day, reportCurrency: reporting, commissionAmount: fees.commissionAmount,
            parentReference: reference, parentKind: kind,
            description: `Commission earned on ${kind} day summary ${reference}`,
          });
          commissionId = comm?.id || null;
        }
        created.push({ id, kind, transactionCount: entry.transactionCount, reportAmount: converted.toNumber(), reference, postingStatus: posting.postingStatus, commissionId });
      }
    });

    res.status(201).json({ businessDate: day, floatAccountId: floatAccount.id, records: created });
  } catch (e) {
    if (e.code === 'P2010' && e.meta?.code === '23505') return res.status(409).json({ error: 'A summary for this float, kind and date already exists — reverse it first to re-enter.' });
    fail(res, e);
  }
});

// Manual status refresh for live records — polls the provider and posts the
// journal once the provider confirms success.
router.post('/records/:id/sync-execution', requirePermission('canEditFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT "paymentId" FROM financial_service_records WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!rows.length) throw Object.assign(new Error('Record not found.'), { statusCode: 404 });
    if (!rows[0].paymentId) throw bad('This record has no live payment to sync.');
    const payment = await pay.syncStatus(s.tenantId, rows[0].paymentId);
    if (payment) await syncFinancialServiceRecordExecution(payment, { userId: req.user.id });
    const fresh = await prisma.$queryRaw`SELECT "executionStatus","postingStatus" FROM financial_service_records WHERE id = ${req.params.id}`;
    res.json({ executionStatus: fresh[0]?.executionStatus || null, postingStatus: fresh[0]?.postingStatus || null });
  } catch (e) { fail(res, e); }
});

async function postRecordById(recordId, scope, userId) {
  const rows = await prisma.$queryRaw`SELECT id, "postingStatus" FROM financial_service_records WHERE id = ${recordId} AND "tenantId" = ${scope.tenantId} AND ${branchCond('', scope)}`;
  const record = rows[0];
  if (!record) throw Object.assign(new Error('Record not found.'), { statusCode: 404 });
  if (record.postingStatus === 'posted') throw Object.assign(new Error('This record is already posted.'), { statusCode: 409 });
  if (record.postingStatus === 'not_applicable') throw Object.assign(new Error('Internal transfers are not posted to the ledger.'), { statusCode: 409 });
  const result = await postFinancialServiceRecordCore(recordId, { tenantId: scope.tenantId, branchId: scope.branchId }, userId);
  if (result?.duplicate) throw Object.assign(new Error('This record is already posted.'), { statusCode: 409 });
  return result;
}

router.post('/records/:id/post', requireFeature('financial_services.reports'), requirePermission('canPostFinancialServiceRecords'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const result = await postRecordById(req.params.id, s, req.user.id);
    res.json(result);
  } catch (e) { fail(res, e); }
});

router.post('/records/post-pending', requireFeature('financial_services.reports'), requirePermission('canPostFinancialServiceRecords'), async (req, res) => {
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

// ---------- Transaction reversal ----------

// Reverses a register entry: mirrors the wallet movement, float movement and
// journal (debit/credit swapped), and marks the original as reversed. Live
// records may only be reversed after the provider confirms success — the
// provider-side refund is a separate payments operation.
router.post('/records/:id/reverse', requireFeature('financial_services.reversals'), requirePermission('canReverseFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const reason = String(req.body?.reason || '').trim().slice(0, 300) || null;
    const reversalDay = date(req.body?.businessDate || new Date().toISOString().slice(0, 10));
    const result = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw`SELECT * FROM financial_service_records WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)} FOR UPDATE`;
      const orig = rows[0];
      if (!orig) throw Object.assign(new Error('Record not found.'), { statusCode: 404 });
      if (orig.reversedAt) throw bad('This record has already been reversed.');
      if (orig.reversalOfId) throw bad('A reversal entry cannot itself be reversed — post a correcting entry instead.');
      // Live records may only be reversed once the provider outcome is known:
      // 'successful' needs a provider-side refund (separate payments operation),
      // while 'failed'/'expired'/'cancelled' moved no money provider-side so the
      // reversal only compensates the local wallet/float/register entries that
      // were written optimistically at creation. Pending states stay blocked.
      if (orig.executionMode === 'live' && !['successful', 'failed'].includes(orig.executionStatus)) {
        throw bad('Only resolved live records can be reversed — sync the payment status first.');
      }
      let reference = `REV-${orig.reference}`.slice(0, 80);
      const dup = await tx.$queryRaw`SELECT id FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND reference = ${reference}`;
      if (dup.length) reference = `${reference}-${randomUUID().slice(0, 8)}`.slice(0, 80);
      const rid = randomUUID();
      let walletAfter = null;
      if (orig.customerId && customerFundsKinds.has(orig.kind)) {
        const customer = await tx.customer.findFirst({ where: { id: orig.customerId, tenantId: s.tenantId } });
        if (customer) {
          const opened = await openCustomerWallet(tx, { scope: { tenantId: s.tenantId, branchId: s.branchId }, customerId: orig.customerId, userId: req.user.id, branchId: s.branchId || orig.branchId, allowLegacyMigration: false });
          const wallet = opened.wallet;
          const before = await getCustomerWalletBalance(tx, s.tenantId, wallet.id);
          const walletAmount = new Prisma.Decimal(String(orig.reportAmount)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const direction = orig.kind === 'deposit' ? 'out' : 'in';
          const delta = direction === 'in' ? walletAmount.toNumber() : -walletAmount.toNumber();
          if (delta < 0 && roundMoney(before + delta) < -0.005) throw bad(`${customer.name} has insufficient wallet balance (${before}) to reverse this record.`);
          await tx.customerWalletTransaction.create({ data: {
            tenantId: s.tenantId,
            branchId: s.branchId || wallet.branchId || customer.branchId || null,
            walletId: wallet.id,
            userId: req.user.id,
            kind: `financial_service_${orig.kind}_reversal`,
            direction,
            amount: walletAmount.toFixed(2),
            reference,
            sourceType: 'financial_service_record',
            sourceId: rid,
            notes: `Reversal of ${orig.reference}${reason ? ` — ${reason}` : ''}`,
          } });
          walletAfter = await getCustomerWalletBalance(tx, s.tenantId, wallet.id);
        }
      }
      // Auto-booked provider commissions reverse together with their parent so
      // commission income cannot outlive the transaction that earned it.
      const commissionChildren = await tx.$queryRaw`SELECT id, "providerId", reference, kind, amount, "reportAmount", "reportCurrency", "exchangeRate", currency, "rateDate", "businessDate", "floatAccountId", "executionMode", "postingStatus" FROM financial_service_records WHERE "tenantId" = ${s.tenantId} AND "commissionOfId" = ${orig.id} AND kind = 'commission' AND "reversalOfId" IS NULL`;
      // The reversal's effective float movement is the mirror of the original;
      // when that draws the float down it must not overdraw it. Commission
      // children always draw the float down on reversal (commission sign is +1).
      if (orig.floatAccountId) {
        const locked = await tx.$queryRaw`SELECT network, currency, "openingBalance" FROM financial_service_float_accounts WHERE id = ${orig.floatAccountId} FOR UPDATE`;
        const fnet = locked[0]?.network;
        const origDraws = fnet ? -floatMovementSign(orig.kind, fnet, orig.executionMode) < 0 : false;
        const childDraw = fnet ? commissionChildren
          .filter((c) => c.floatAccountId === orig.floatAccountId)
          .reduce((sum, c) => sum + (-floatMovementSign(c.kind, fnet, c.executionMode) < 0 ? Number(c.reportAmount) || 0 : 0), 0)
          : 0;
        if ((origDraws || childDraw > 0) && sameCurrency(locked[0]?.currency, orig.reportCurrency)) {
          const move = await tx.$queryRaw`SELECT kind, "executionMode", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
            FROM financial_service_records
            WHERE "tenantId" = ${s.tenantId} AND "floatAccountId" = ${orig.floatAccountId} AND "reportCurrency" = ${orig.reportCurrency}
            GROUP BY kind, "executionMode"`;
          let balance = Number(locked[0]?.openingBalance || 0);
          for (const m of move) balance += floatMovementSign(m.kind, fnet, m.executionMode) * (Number(m.amount) || 0);
          const required = roundMoney((origDraws ? Number(orig.reportAmount) : 0) + childDraw);
          if (required > roundMoney(balance) + 0.005) {
            throw bad(`Reversing this record would overdraw the linked float — available ${roundMoney(balance)}, required ${required}.`);
          }
        }
      }
      await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus","reversalOfId","reversalReason","walletBalanceAfter","commissionSettledAt","commissionSettledBy") VALUES (${rid},${s.tenantId},${s.branchId},${orig.providerId},${req.user.id},${reference},${orig.kind},${reversalDay}::date,${orig.currency},${orig.amount}::numeric,${orig.reportCurrency},${orig.exchangeRate}::numeric,${orig.rateDate}::date,${orig.reportAmount}::numeric,${`Reversal${reason ? `: ${reason}` : ''}`},${orig.sourceReference},${orig.counterpartyRef},${orig.customerId},${orig.customerName},${orig.commissionAmount === null ? null : (-Number(orig.commissionAmount)).toFixed(6)}::numeric,${orig.chargeAmount === null ? null : (-Number(orig.chargeAmount)).toFixed(6)}::numeric,${orig.floatAccountId},${orig.executionMode},NULL,${orig.id},${reason},${walletAfter === null ? null : walletAfter}::numeric,${orig.commissionSettledAt || null},${orig.commissionSettledBy || null})`;
      const commissionReversalIds = [];
      for (const child of commissionChildren) {
        const crid = randomUUID();
        const cref = `REV-${child.reference}`.slice(0, 80);
        await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus","reversalOfId","reversalReason","commissionOfId") VALUES (${crid},${s.tenantId},${s.branchId},${child.providerId},${req.user.id},${cref},'commission',${reversalDay}::date,${child.currency},${child.amount}::numeric,${child.reportCurrency},${child.exchangeRate}::numeric,${child.rateDate}::date,${child.reportAmount}::numeric,${`Reversal${reason ? `: ${reason}` : ''}`},${null},${null},${null},${null},${null},${null},${child.floatAccountId},${child.executionMode},NULL,${child.id},${reason},${orig.id})`;
        commissionReversalIds.push({ id: crid, originalId: child.id, postingStatus: child.postingStatus });
      }
      await tx.$executeRaw`UPDATE financial_service_records SET "reversedAt" = CURRENT_TIMESTAMP, "reversedBy" = ${req.user.id} WHERE id = ${orig.id}`;
      // Post the original first when it was never posted, then the mirrored
      // reversal — the ledger nets to zero either way. Failures leave the
      // entries unposted for the manual post-pending flow.
      try {
        if (orig.postingStatus === 'unposted') {
          await postFinancialServiceRecordCore(orig.id, { tenantId: s.tenantId, branchId: s.branchId }, req.user.id);
        }
        await postFinancialServiceRecordCore(rid, { tenantId: s.tenantId, branchId: s.branchId }, req.user.id);
        for (const childRev of commissionReversalIds) {
          if (childRev.postingStatus === 'unposted') {
            await postFinancialServiceRecordCore(childRev.originalId, { tenantId: s.tenantId, branchId: s.branchId }, req.user.id);
          }
          await postFinancialServiceRecordCore(childRev.id, { tenantId: s.tenantId, branchId: s.branchId }, req.user.id);
        }
      } catch { /* posting stays 'unposted' — retry via Post Pending */ }
      return { id: rid, reference };
    });
    res.status(201).json(result);
  } catch (e) { if (e.code === 'P2010' && e.meta?.code === '23505') return res.status(409).json({ error: 'This reference already exists.' }); fail(res, e); }
});

// ---------- End-of-day closing ----------

// Expected float balances at the end of a business date: opening float plus
// all signed register movement up to and including that date.
const expectedFloatBalances = async (scope, day) => {
  const floats = await prisma.$queryRaw`SELECT f.* FROM financial_service_float_accounts f WHERE f."tenantId" = ${scope.tenantId} AND ${branchCond('f', scope)} ORDER BY f.name`;
  const moves = await prisma.$queryRaw`SELECT "floatAccountId", kind, "executionMode", "reportCurrency", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
    FROM financial_service_records
    WHERE "tenantId" = ${scope.tenantId} AND "floatAccountId" IS NOT NULL AND "businessDate" <= ${day}::date AND ${branchCond('', scope)}
    GROUP BY "floatAccountId", kind, "executionMode", "reportCurrency"`;
  const byFloat = new Map(floats.map(f => [f.id, f]));
  const totals = new Map();
  for (const m of moves) {
    const f = byFloat.get(m.floatAccountId);
    if (!f || !sameCurrency(f.currency, m.reportCurrency)) continue;
    totals.set(m.floatAccountId, (totals.get(m.floatAccountId) || 0) + floatMovementSign(m.kind, f.network, m.executionMode) * (Number(m.amount) || 0));
  }
  return floats.map(f => ({
    id: f.id, name: f.name, network: f.network, currency: f.currency, active: f.active,
    openingBalance: Number(f.openingBalance) || 0,
    expected: roundMoney((Number(f.openingBalance) || 0) + (totals.get(f.id) || 0)),
  }));
};

router.get('/day-close', requireFeature('financial_services.day_close'), requirePermission('canViewFinancialServiceReports'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const from = req.query.from ? date(req.query.from) : null;
    const to = req.query.to ? date(req.query.to) : null;
    const conditions = [Prisma.sql`"tenantId" = ${s.tenantId}`, branchCond('', s)];
    if (from) conditions.push(Prisma.sql`"businessDate" >= ${from}::date`);
    if (to) conditions.push(Prisma.sql`"businessDate" <= ${to}::date`);
    const rows = await prisma.$queryRaw`SELECT * FROM financial_service_day_closes WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY "businessDate" DESC LIMIT 100`;
    res.json(rows);
  } catch (e) { fail(res, e); }
});

router.get('/day-close/preview', requireFeature('financial_services.day_close'), requirePermission('canViewFinancialServiceReports'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const day = date(req.query.date || new Date().toISOString().slice(0, 10));
    res.json({ businessDate: day, floats: await expectedFloatBalances(s, day) });
  } catch (e) { fail(res, e); }
});

const nonNegativeAmount = value => {
  let number;
  try { number = new Prisma.Decimal(String(value)); } catch { throw bad('Enter a valid counted balance.'); }
  if (!number.isFinite() || number.isNegative() || number.decimalPlaces() > 6) throw bad('Counted balance must be zero or positive.');
  return number.toFixed(6);
};

router.post('/day-close', requireFeature('financial_services.day_close'), requirePermission('canCloseFinancialServiceDay'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const day = date(req.body?.businessDate || new Date().toISOString().slice(0, 10));
    const existing = await prisma.$queryRaw`SELECT id FROM financial_service_day_closes WHERE "tenantId" = ${s.tenantId} AND "businessDate" = ${day}::date AND ("branchId" = ${s.branchId} OR ("branchId" IS NULL AND ${s.branchId}::text IS NULL))`;
    if (existing.length) throw Object.assign(new Error('This business date is already closed.'), { statusCode: 409 });
    const expected = await expectedFloatBalances(s, day);
    const counts = Array.isArray(req.body?.counts) ? req.body.counts : [];
    const countMap = new Map(counts.map(c => [String(c?.floatAccountId || ''), c?.countedBalance]));
    const expectedMap = new Map(expected.map(f => [f.id, f.expected]));
    const variances = expected.map(f => {
      const countedRaw = countMap.get(f.id);
      const counted = countedRaw === undefined || countedRaw === null || countedRaw === '' ? null : Number(nonNegativeAmount(countedRaw));
      return { floatAccountId: f.id, name: f.name, expected: f.expected, counted, variance: counted === null ? null : roundMoney(counted - f.expected) };
    });
    const postAdjustments = req.body?.postAdjustments === true;
    const id = randomUUID();
    await prisma.$transaction(async tx => {
      // Optional: bring each float's register in line with the physical count.
      // Surplus posts as 'income', shortage as 'expense' — the variance stays
      // visible in the close record AND the books get an explicit adjustment
      // entry instead of a silently overwritten balance.
      if (postAdjustments) {
        for (const v of variances) {
          if (v.variance === null || Math.abs(v.variance) <= 0.005) continue;
          const float = expected.find(f => f.id === v.floatAccountId);
          const adjKind = v.variance > 0 ? 'income' : 'expense';
          const adjAmount = new Prisma.Decimal(Math.abs(v.variance).toFixed(6));
          const adjId = randomUUID();
          const adjRef = `DC-${day}-${(s.branchId || 'all').slice(0, 8)}-${v.floatAccountId.slice(0, 8)}`.slice(0, 64);
          const adjDesc = `Day-close variance adjustment for ${day} — counted ${v.counted}, expected ${v.expected} (${float?.name || 'float'})`;
          await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus","entryMode","transactionCount") VALUES (${adjId},${s.tenantId},${s.branchId},${null},${req.user.id},${adjRef},${adjKind},${day}::date,${float.currency},${adjAmount.toFixed(6)}::numeric,${float.currency},1::numeric,${day}::date,${adjAmount.toFixed(6)}::numeric,${adjDesc},${null},${null},${null},${null},${null},${null},${v.floatAccountId},'manual',NULL,'adjustment',NULL)`;
          const record = { id: adjId, kind: adjKind, businessDate: day, reportCurrency: float.currency, reportAmount: adjAmount.toNumber(), reference: adjRef, description: adjDesc };
          const posting = await autoPostFinancialServiceRecord(tx, { tenantId: s.tenantId, branchId: s.branchId, userId: req.user.id, record });
          if (posting.journalId || posting.postingStatus !== 'unposted') {
            await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = ${posting.postingStatus}, "journalId" = ${posting.journalId}, "postedAt" = ${posting.postingStatus === 'posted' ? new Date() : null}, "postedBy" = ${posting.postingStatus === 'posted' ? req.user.id : null} WHERE id = ${adjId}`;
          }
        }
      }
      await tx.$executeRaw`INSERT INTO financial_service_day_closes (id,"tenantId","branchId","businessDate",status,counts,expected,variances,notes,"createdBy") VALUES (${id},${s.tenantId},${s.branchId},${day}::date,'closed',${JSON.stringify(counts)}::jsonb,${JSON.stringify(expected)}::jsonb,${JSON.stringify(variances)}::jsonb,${req.body?.notes || null},${req.user.id})`;
    }, { timeout: 30000 });
    res.status(201).json({ id, businessDate: day, variances, adjustmentsPosted: postAdjustments });
  } catch (e) { fail(res, e); }
});

// ---------- Float statements ----------

router.get('/float-accounts/:id/statement', requireFeature('financial_services.statements'), requirePermission('canViewFinancialServiceFloatAccounts'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const floats = await prisma.$queryRaw`SELECT * FROM financial_service_float_accounts WHERE id = ${req.params.id} AND "tenantId" = ${s.tenantId} AND ${branchCond('', s)}`;
    if (!floats.length) throw Object.assign(new Error('Float account not found.'), { statusCode: 404 });
    const float = floats[0];
    const from = req.query.from ? date(req.query.from) : null;
    const to = req.query.to ? date(req.query.to) : null;
    const conditions = [
      Prisma.sql`r."tenantId" = ${s.tenantId}`,
      Prisma.sql`r."floatAccountId" = ${float.id}`,
      Prisma.sql`r."reportCurrency" = ${String(float.currency || '').toUpperCase()}`,
      branchCond('r', s),
    ];
    if (from) conditions.push(Prisma.sql`r."businessDate" >= ${from}::date`);
    if (to) conditions.push(Prisma.sql`r."businessDate" <= ${to}::date`);
    const where = Prisma.join(conditions, ' AND ');
    const [openingMoves, rows] = await Promise.all([
      from
        ? prisma.$queryRaw`SELECT kind, "executionMode", COALESCE(SUM(CASE WHEN "reversalOfId" IS NOT NULL THEN -"reportAmount" ELSE "reportAmount" END),0)::float AS amount
            FROM financial_service_records
            WHERE "tenantId" = ${s.tenantId} AND "floatAccountId" = ${float.id} AND "reportCurrency" = ${String(float.currency || '').toUpperCase()} AND "businessDate" < ${from}::date AND ${branchCond('', s)}
            GROUP BY kind, "executionMode"`
        : Promise.resolve([]),
      prisma.$queryRaw`SELECT ${Prisma.raw(recordSelect)} FROM ${Prisma.raw(recordFrom)} WHERE ${where} ORDER BY r."businessDate", r."createdAt"`,
    ]);
    let opening = Number(float.openingBalance) || 0;
    for (const m of openingMoves) opening += floatMovementSign(m.kind, float.network, m.executionMode) * (Number(m.amount) || 0);
    let running = opening;
    const lines = rows.map(r => {
      const sign = floatMovementSign(r.kind, float.network, r.executionMode) * (r.reversalOfId ? -1 : 1);
      const movement = roundMoney(sign * (Number(r.reportAmount) || 0));
      running = roundMoney(running + movement);
      return {
        id: r.id, businessDate: r.businessDate, reference: r.reference, kind: r.kind,
        description: r.description, counterpartyRef: r.counterpartyRef, providerName: r.providerName,
        reversalOfId: r.reversalOfId || null, amount: movement, balance: running,
      };
    });
    const statement = {
      float: { id: float.id, name: float.name, network: float.network, accountNo: float.accountNo, currency: float.currency },
      from, to, openingBalance: roundMoney(opening), closingBalance: running, lines,
    };
    if (req.query.format === 'csv') {
      const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [
        `Float Statement,${esc(float.name)}`, `Account,${esc(float.accountNo || float.id)}`, `Currency,${float.currency}`, `From,${from || ''}`, `To,${to || ''}`, '',
        ['Date', 'Reference', 'Type', 'Description', 'Counterparty', 'Provider', 'Amount', 'Balance'].join(','),
        ...lines.map(l => [l.businessDate instanceof Date ? l.businessDate.toISOString().slice(0, 10) : String(l.businessDate).slice(0, 10), l.reference, l.kind, l.description, l.counterpartyRef, l.providerName, l.amount.toFixed(2), l.balance.toFixed(2)].map(esc).join(',')),
        '', ['Opening Balance', '', '', '', '', '', '', statement.openingBalance.toFixed(2)].map(esc).join(','),
        ['Closing Balance', '', '', '', '', '', '', statement.closingBalance.toFixed(2)].map(esc).join(','),
      ].join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="float-statement-${float.id}.csv"`);
      return res.send(csv);
    }
    res.json(statement);
  } catch (e) { fail(res, e); }
});

// ---------- Commission settlement ----------

router.get('/commissions', requireFeature('financial_services.commissions'), requirePermission('canViewFinancialServiceReports'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const conditions = [Prisma.sql`"tenantId" = ${s.tenantId}`, branchCond('', s), Prisma.sql`"commissionAmount" IS NOT NULL`, Prisma.sql`"commissionAmount" <> 0`];
    if (req.query.from) conditions.push(Prisma.sql`"businessDate" >= ${date(req.query.from)}::date`);
    if (req.query.to) conditions.push(Prisma.sql`"businessDate" <= ${date(req.query.to)}::date`);
    const rows = await prisma.$queryRaw`SELECT "userId",
        COUNT(*)::int AS "recordCount",
        COALESCE(SUM(COALESCE("commissionAmount",0)) FILTER (WHERE "commissionSettledAt" IS NULL),0)::float AS pending,
        COALESCE(SUM(COALESCE("commissionAmount",0)) FILTER (WHERE "commissionSettledAt" IS NOT NULL),0)::float AS settled
      FROM financial_service_records WHERE ${Prisma.join(conditions, ' AND ')} GROUP BY "userId" ORDER BY pending DESC`;
    const users = await prisma.user.findMany({ where: { id: { in: rows.map(r => r.userId).filter(Boolean) } }, select: { id: true, name: true, email: true } });
    const nameMap = new Map(users.map(u => [u.id, u.name || u.email]));
    res.json(rows.map(r => ({ userId: r.userId, userName: nameMap.get(r.userId) || 'Unknown', recordCount: r.recordCount, pending: Number(r.pending) || 0, settled: Number(r.settled) || 0 })));
  } catch (e) { fail(res, e); }
});

router.post('/commissions/settle', requireFeature('financial_services.settlements'), requirePermission('canSettleFinancialServiceCommissions'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const conditions = [Prisma.sql`"tenantId" = ${s.tenantId}`, branchCond('', s), Prisma.sql`"commissionAmount" IS NOT NULL`, Prisma.sql`"commissionAmount" <> 0`, Prisma.sql`"commissionSettledAt" IS NULL`];
    if (req.body?.from) conditions.push(Prisma.sql`"businessDate" >= ${date(req.body.from)}::date`);
    if (req.body?.to) conditions.push(Prisma.sql`"businessDate" <= ${date(req.body.to)}::date`);
    if (req.body?.userId) conditions.push(Prisma.sql`"userId" = ${String(req.body.userId)}`);
    const where = Prisma.join(conditions, ' AND ');
    const totals = await prisma.$queryRaw`SELECT COUNT(*)::int AS count, COALESCE(SUM("commissionAmount"),0)::float AS amount FROM financial_service_records WHERE ${where}`;
    const updated = await prisma.$executeRaw`UPDATE financial_service_records SET "commissionSettledAt" = CURRENT_TIMESTAMP, "commissionSettledBy" = ${req.user.id} WHERE ${where}`;
    res.json({ settledCount: totals[0]?.count || 0, settledAmount: Number(totals[0]?.amount) || 0, updated });
  } catch (e) { fail(res, e); }
});

// ---------- Chart of accounts for mapping UI ----------

router.get('/accounts', requirePermission('canViewFinancialServicesAccounts'), async (req, res) => {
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
