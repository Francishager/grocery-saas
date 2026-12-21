import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { resolveBranchScope } from '../src/utils/branchAccess.js';
import { getReceivablesAccountingConfig, postReceivablesJournal } from '../src/services/receivablesAccountingService.js';

const router = Router();
router.use(authenticateToken, requireFeature('financial_services'));
const fail = (res, error) => res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Financial Services request could not be completed.' });
const bad = message => Object.assign(new Error(message), { statusCode: 400 });
const categories = ['bank', 'mobile_money', 'transfer', 'bill_payment', 'other'];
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
const branchScope = async req => resolveBranchScope(prisma, req, { requireBranch: true, source: req.method === 'GET' ? 'query' : 'body' });

router.get('/providers', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT * FROM financial_service_providers WHERE "tenantId" = ${s.tenantId} AND "branchId" = ${s.branchId} ORDER BY name`;
    res.json(rows);
  } catch (e) { fail(res, e); }
});

router.post('/providers', requireFeature('financial_services.providers'), requirePermission('canCreateFinancialProvider'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { name, category, country, reference, notes } = req.body;
    if (!String(name || '').trim() || !categories.includes(category) || !/^[A-Z]{2}$/.test(String(country || ''))) throw bad('Enter a provider name, category and two-letter country code.');
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO financial_service_providers (id,"tenantId","branchId",name,category,country,reference,notes) VALUES (${id},${s.tenantId},${s.branchId},${String(name).trim()},${category},${country},${reference || null},${notes || null})`;
    res.status(201).json({ id });
  } catch (e) { fail(res, e); }
});

router.get('/records', requirePermission('canViewFinancialServices'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const rows = await prisma.$queryRaw`SELECT r.*, p.name AS "providerName" FROM financial_service_records r LEFT JOIN financial_service_providers p ON p.id = r."providerId" AND p."tenantId" = r."tenantId" WHERE r."tenantId" = ${s.tenantId} AND r."branchId" = ${s.branchId} ORDER BY r."businessDate" DESC, r."createdAt" DESC LIMIT 500`;
    res.json(rows.map(r => ({ ...r, amount: String(r.amount), exchangeRate: String(r.exchangeRate), reportAmount: String(r.reportAmount) })));
  } catch (e) { fail(res, e); }
});

// Transaction principal is a register entry only. It must not be posted as revenue.
router.post('/records', requirePermission('canCreateFinancialServiceRecord'), async (req, res) => {
  try {
    const s = await branchScope(req);
    const { reference, kind, businessDate, providerId, description, sourceReference, rateDate } = req.body;
    if (!['deposit', 'withdrawal', 'transfer', 'bill_payment', 'commission', 'income', 'expense'].includes(kind)) throw bad('Choose a valid record type.');
    if (!String(reference || '').trim()) throw bad('A unique reference is required.');
    const value = amount(req.body.amount), rate = amount(req.body.exchangeRate || 1);
    const original = currency(req.body.currency), reporting = currency(req.body.reportCurrency);
    if (original === reporting && !rate.eq(1)) throw bad('Use a rate of 1 for the same currency.');
    if (original !== reporting && (!req.body.exchangeRate || !rateDate)) throw bad('Provide the approved conversion rate and its date.');
    const day = date(businessDate), rateDay = date(rateDate || businessDate);
    const converted = value.mul(rate).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
    const id = randomUUID();
    await prisma.$transaction(async tx => {
      if (providerId) {
        const providers = await tx.$queryRaw`SELECT id FROM financial_service_providers WHERE id = ${providerId} AND "tenantId" = ${s.tenantId} AND "branchId" = ${s.branchId} AND active = TRUE`;
        if (!providers.length) throw bad('Select an active provider for this branch.');
      }
      await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference") VALUES (${id},${s.tenantId},${s.branchId},${providerId || null},${req.user.id},${String(reference).trim()},${kind},${day}::date,${original},${value.toFixed(6)}::numeric,${reporting},${rate.toFixed(6)}::numeric,${rateDay}::date,${converted.toFixed(6)}::numeric,${description || null},${sourceReference || null})`;
    });
    res.status(201).json({ id, postingStatus: 'unposted' });
  } catch (e) { if (e.code === 'P2010' && e.meta?.code === '23505') return res.status(409).json({ error: 'This reference already exists.' }); fail(res, e); }
});

export default router;
