import { Router } from "express";
import prisma from "../db.js";
import { createReceivableSalesView } from '../utils/receivableSalesView.js';
import { outstandingCustomerSummary } from '../utils/customerBalance.js';
import { authenticateToken, requireAnyPermission, requirePermission } from "../../middleware/auth.js";
import { handleBranchError, resolveBranchScope, salesUserWhere, scopedWhere } from "../utils/branchAccess.js";
import { expenseDateWhere, loadJournalExpenseRows, postedJournalWhere } from '../utils/reportAccounting.js';
import { getTenantFeatures, hasFeatureAccess, requireFeature } from '../../middleware/featureCheck.js';
import { canViewOperationalRevenue, OPERATIONAL_REVENUE_PERMISSION_KEYS } from '../utils/dashboardMetrics.js';
import { businessDayKey, normalizeTradingHours } from '../utils/tradingHours.js';

const router = Router();
const salesView = createReceivableSalesView(prisma);
function hasPermission(req, permission) {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  return permissions.includes("*") || permissions.includes(permission);
}

function hasAnyReportPermission(req, reportIds) {
  return reportIds.some((id) => hasPermission(req, `canViewReport${id[0].toUpperCase()}${id.slice(1)}`));
}

function hasSalesVisibility(req) {
  return hasPermission(req, "canViewSale") || hasAnyReportPermission(req, ["salesSummary", "salesDaily"]);
}

function hasSalesFeature(features) {
  return ['sales', 'sales.pos', 'sales.orders'].some((feature) => hasFeatureAccess(features, feature));
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

function saleLineCogs(item) {
  const rawCost = item?.cost;
  if (rawCost !== null && rawCost !== undefined && rawCost !== "") {
    const savedCost = Number(rawCost);
    if (Number.isFinite(savedCost)) return savedCost * Number(item?.quantity || 0);
  }

  const productCost = Number(item?.product?.cost || 0);
  const conversionFactor = Number(item?.conversionFactor || 1);
  const effectiveCost = productCost * (Number.isFinite(conversionFactor) && conversionFactor > 0 ? conversionFactor : 1);
  return effectiveCost * Number(item?.quantity || 0);
}

function saleCogs(sale) {
  return (sale?.items || []).reduce((sum, item) => sum + saleLineCogs(item), 0);
}

const saleItemCostSelect = {
  quantity: true,
  cost: true,
  conversionFactor: true,
  product: { select: { cost: true } },
};

const aggregateTotal = (aggregate, field = "total") => Number(aggregate?._sum?.[field] || 0);
const aggregateRevenue = (aggregate) => aggregateTotal(aggregate) - aggregateTotal(aggregate, 'tax');
const aggregateCount = (aggregate) => Number(aggregate?._count || 0);

const moduleDayKey = (date) => {
  const value = new Date(date);
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
};
const moduleMonthKey = (date) => {
  const value = new Date(date);
  return `${value.getFullYear()}-${value.getMonth()}`;
};

// Revenue recorded by operational modules that never touch `sale` rows or the
// journal: completed service/salon appointments (price + tip), salon package
// purchases, and rent billed on managed (owner-held) properties whose journals
// post to owner payables instead of revenue accounts.
async function moduleOperationalRevenue(scope, tenantFeatures, from, to) {
  const has = (name) => hasFeatureAccess(tenantFeatures, name);
  const wantsService = ['service.appointments', 'salon_spa'].some(has);
  const wantsPackages = has('salon.packages');
  const wantsManagedRent = ['property_management.landlord', 'property_management.agent'].some(has);
  const byDay = new Map();
  const byMonth = new Map();
  let total = 0;
  if (!wantsService && !wantsPackages && !wantsManagedRent) return { total, byDay, byMonth };

  const appointmentBranch = scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {};
  const [appointments, purchases, managedCharges] = await Promise.all([
    wantsService
      ? prisma.appointment.findMany({
          where: {
            tenantId: scope.tenantId,
            status: 'completed',
            completedAt: { gte: from, lt: to },
            packagePurchaseId: null,
            ...appointmentBranch,
          },
          select: { completedAt: true, price: true, actualPrice: true, tipAmount: true },
        })
      : [],
    wantsPackages
      ? prisma.salonPackagePurchase.findMany({
          where: { tenantId: scope.tenantId, status: { not: 'cancelled' }, purchasedAt: { gte: from, lt: to } },
          select: { purchasedAt: true, price: true },
        })
      : [],
    wantsManagedRent
      ? prisma.rentCharge.findMany({
          where: {
            tenantId: scope.tenantId,
            dueDate: { gte: from, lt: to },
            tenancy: { unit: { property: { ownerId: { not: null } } } },
          },
          select: { dueDate: true, amount: true, writtenOffAmount: true },
        })
      : [],
  ]);

  const add = (date, amount) => {
    const value = Number(amount) || 0;
    if (!value) return;
    const when = new Date(date);
    if (Number.isNaN(when.getTime())) return;
    total += value;
    const dayKey = moduleDayKey(when);
    const monthKey = moduleMonthKey(when);
    byDay.set(dayKey, (byDay.get(dayKey) || 0) + value);
    byMonth.set(monthKey, (byMonth.get(monthKey) || 0) + value);
  };
  for (const appointment of appointments) {
    add(appointment.completedAt, Math.max(0, Number(appointment.actualPrice || appointment.price || 0)) + Number(appointment.tipAmount || 0));
  }
  for (const purchase of purchases) add(purchase.purchasedAt, purchase.price);
  for (const charge of managedCharges) add(charge.dueDate, Number(charge.amount || 0) - Number(charge.writtenOffAmount || 0));
  return { total: Math.round(total * 100) / 100, byDay, byMonth };
}

function isCostOfSalesAccount(account) {
  const label = `${account?.name || ''} ${account?.subType || ''}`.toLowerCase().replace(/[_-]+/g, ' ');
  return /\bcogs\b|\bcost of (goods )?(sold|sales)\b/.test(label);
}

async function postedFinancialSummary(scope, dateRange) {
  const entries = await prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      date: dateRange,
      AND: [postedJournalWhere, ...(scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [])],
    },
    select: {
      sourceType: true,
      sourceId: true,
      lines: { select: { debit: true, credit: true, account: { select: { name: true, type: true, subType: true } } } },
    },
  });
  return summarizePostedFinancialEntries(entries);
}

export function summarizePostedFinancialEntries(entries) {
  const result = { revenue: 0, cogs: 0, hasRevenuePostings: false, hasCogsPostings: false, saleSourceIds: new Set() };
  for (const entry of entries) {
    if (['POS_SALE', 'RECEIVABLE_SALE'].includes(String(entry.sourceType || '').toUpperCase()) && entry.sourceId) {
      result.saleSourceIds.add(String(entry.sourceId));
    }
    for (const line of entry.lines || []) {
      const type = String(line.account?.type || '').toLowerCase();
      const debit = Number(line.debit || 0);
      const credit = Number(line.credit || 0);
      if (['revenue', 'income'].includes(type)) {
        result.hasRevenuePostings = true;
        result.revenue += credit - debit;
      } else if (['expense', 'expenses'].includes(type) && isCostOfSalesAccount(line.account)) {
        result.hasCogsPostings = true;
        result.cogs += debit - credit;
      }
    }
  }
  result.revenue = Math.round(result.revenue * 100) / 100;
  result.cogs = Math.round(result.cogs * 100) / 100;
  return result;
}

async function postedOperationalFinancialTrend(scope, from, to) {
  const entries = await prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      date: { gte: from, lt: to },
      AND: [postedJournalWhere, ...(scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [])],
    },
    select: {
      date: true,
      sourceType: true,
      lines: { select: { debit: true, credit: true, account: { select: { name: true, type: true, subType: true } } } },
    },
  });
  const monthKey = (date) => {
    const value = new Date(date);
    return `${value.getFullYear()}-${value.getMonth()}`;
  };
  const byMonth = new Map();
  for (const entry of entries) {
    if (['POS_SALE', 'RECEIVABLE_SALE'].includes(String(entry.sourceType || '').toUpperCase())) continue;
    const key = monthKey(entry.date);
    const totals = byMonth.get(key) || { revenue: 0, cogs: 0 };
    for (const line of entry.lines || []) {
      const type = String(line.account?.type || '').toLowerCase();
      if (['revenue', 'income'].includes(type)) totals.revenue += Number(line.credit || 0) - Number(line.debit || 0);
      else if (['expense', 'expenses'].includes(type) && isCostOfSalesAccount(line.account)) totals.cogs += Number(line.debit || 0) - Number(line.credit || 0);
    }
    byMonth.set(key, totals);
  }
  return byMonth;
}

async function postedOperationalFinancialByDay(scope, from, to) {
  const entries = await prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      date: { gte: from, lt: to },
      AND: [postedJournalWhere, ...(scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [])],
    },
    select: {
      date: true,
      sourceType: true,
      lines: { select: { debit: true, credit: true, account: { select: { name: true, type: true, subType: true } } } },
    },
  });
  const dayKey = (date) => {
    const value = new Date(date);
    return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
  };
  const byDay = new Map();
  for (const entry of entries) {
    if (['POS_SALE', 'RECEIVABLE_SALE'].includes(String(entry.sourceType || '').toUpperCase())) continue;
    const key = dayKey(entry.date);
    const totals = byDay.get(key) || { revenue: 0, cogs: 0 };
    for (const line of entry.lines || []) {
      const type = String(line.account?.type || '').toLowerCase();
      if (['revenue', 'income'].includes(type)) totals.revenue += Number(line.credit || 0) - Number(line.debit || 0);
      else if (['expense', 'expenses'].includes(type) && isCostOfSalesAccount(line.account)) totals.cogs += Number(line.debit || 0) - Number(line.credit || 0);
    }
    byDay.set(key, totals);
  }
  return byDay;
}

async function postedControlAccountBalances(scope, accountIds, dateRange = null) {
  const ids = [...new Set((accountIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where: {
      accountId: { in: ids },
      entry: {
        tenantId: scope.tenantId,
        ...(dateRange ? { date: dateRange } : {}),
        AND: [postedJournalWhere, ...(scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [])],
      },
    },
    _sum: { debit: true, credit: true },
  });
  return new Map(rows.map(row => [row.accountId, {
    debit: Number(row._sum?.debit || 0),
    credit: Number(row._sum?.credit || 0),
  }]));
}

export async function propertyRentDashboardData(scope, dateRange, tenantCurrency) {
  const [charges, plans, payments, config, managedCharges] = await Promise.all([
    prisma.rentCharge.findMany({
      where: {
        tenantId: scope.tenantId,
        planAllocations: { none: { plan: { status: 'active' } } },
        tenancy: { currency: { equals: tenantCurrency, mode: 'insensitive' } },
      },
      select: { tenancyId: true, amount: true, amountPaid: true, status: true, writtenOffAmount: true },
    }),
    prisma.propertyRentPaymentPlan.findMany({
      where: { tenantId: scope.tenantId, status: 'active', tenancy: { currency: { equals: tenantCurrency, mode: 'insensitive' } } },
      select: { tenancyId: true, totalAmount: true, amountPaid: true },
    }),
    prisma.propertyRentPayment.aggregate({
      where: { tenantId: scope.tenantId, status: 'posted', paymentType: { in: ['rent', 'rent_plan'] }, paymentDate: dateRange,
        tenancy: { currency: { equals: tenantCurrency, mode: 'insensitive' } } },
      _sum: { amount: true },
    }),
    prisma.propertyAccountingConfig.findUnique({
      where: { tenantId: scope.tenantId },
      select: { rentIncomeAccountId: true, ownerPayableAccountId: true, saleOwnerPayableAccountId: true },
    }),
    // Rent billed on owner-held (managed) properties posts to owner payables,
    // not the rental income account, so sum the charges directly.
    prisma.rentCharge.aggregate({
      where: { tenantId: scope.tenantId, dueDate: dateRange, tenancy: { unit: { property: { ownerId: { not: null } } } } },
      _sum: { amount: true, writtenOffAmount: true },
    }),
  ]);
  const outstandingTenancies = new Set();
  let rentOutstanding = 0;
  for (const charge of charges) {
    const due = charge.status === 'written_off'
      ? 0
      : Math.max(0, Number(charge.amount || 0) - Number(charge.amountPaid || 0) - Number(charge.writtenOffAmount || 0));
    if (due > 0.01) { rentOutstanding += due; outstandingTenancies.add(charge.tenancyId); }
  }
  for (const plan of plans) {
    const due = Math.max(0, Number(plan.totalAmount || 0) - Number(plan.amountPaid || 0));
    if (due > 0.01) { rentOutstanding += due; outstandingTenancies.add(plan.tenancyId); }
  }
  const [ownerAccountBalances, rentIncomeBalances] = await Promise.all([
    postedControlAccountBalances(scope, [config?.ownerPayableAccountId, config?.saleOwnerPayableAccountId]),
    postedControlAccountBalances(scope, [config?.rentIncomeAccountId], dateRange),
  ]);
  const ownerPayables = [config?.ownerPayableAccountId, config?.saleOwnerPayableAccountId]
    .filter(Boolean)
    .reduce((sum, accountId) => {
      const balance = ownerAccountBalances.get(accountId);
      return sum + Math.max(0, Number(balance?.credit || 0) - Number(balance?.debit || 0));
    }, 0);
  return {
    receivables: Math.round(rentOutstanding * 100) / 100,
    tenantCount: outstandingTenancies.size,
    collected: Number(payments._sum?.amount || 0),
    ownerPayables: Math.round(ownerPayables * 100) / 100,
    income: Math.round((((config?.rentIncomeAccountId
      ? ((rentIncomeBalances.get(config.rentIncomeAccountId)?.credit || 0) - (rentIncomeBalances.get(config.rentIncomeAccountId)?.debit || 0))
      : 0) + Number(managedCharges._sum?.amount || 0) - Number(managedCharges._sum?.writtenOffAmount || 0)) * 100) / 100),
  };
}

function scopedExpenseWhere(scope, extra = {}) {
  const { branchId, ...rest } = extra;
  const branchScope = branchId || scope.branchId;
  const clauses = [];

  if (Object.keys(rest).length) clauses.push(rest);
  if (branchScope) clauses.push({ OR: [{ branchId: branchScope }, { branchId: null }] });

  return {
    tenantId: scope.tenantId,
    ...(clauses.length ? { AND: clauses } : {}),
  };
}

function scopedJournalWhere(scope, extra = {}) {
  const { branchId, ...rest } = extra;
  const branchScope = branchId || scope.branchId;
  const clauses = [];

  if (Object.keys(rest).length) clauses.push(rest);
  if (branchScope) clauses.push({ OR: [{ branchId: branchScope }, { branchId: null }] });

  return {
    tenantId: scope.tenantId,
    ...(clauses.length ? { AND: clauses } : {}),
  };
}

function isExpenseAccount(account) {
  return ["expense", "expenses"].includes(String(account?.type || "").trim().toLowerCase());
}

async function journalExpenseRows(scope, dateRange) {
  return loadJournalExpenseRows(prisma, scope, dateRange);
}

async function journalExpenseTotal(scope, dateRange) {
  const rows = await journalExpenseRows(scope, dateRange);
  return rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
}

function mergeGroupedTotals(groups) {
  const map = new Map();
  groups.flat().forEach((group) => {
    const key = group.productId || "unknown";
    const current = map.get(key) || { productId: group.productId, quantity: 0, revenue: 0, salesCount: 0 };
    current.quantity += Number(group._sum?.quantity || 0);
    current.revenue += Number(group._sum?.total || 0);
    current.salesCount += Number(group._count || 0);
    map.set(key, current);
  });
  return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
}

function mergePaymentMethods(groups) {
  const map = new Map();
  groups.flat().forEach((group) => {
    const key = group.paymentMethod || "cash";
    const current = map.get(key) || { method: key, total: 0, count: 0 };
    current.total += Number(group._sum?.total || 0);
    current.count += Number(group._count || 0);
    map.set(key, current);
  });
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

async function customerWalletDashboardData(scope) {
  const where = {
    tenantId: scope.tenantId,
    isActive: true,
    ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}),
  };
  const wallets = await prisma.customerWallet.findMany({
    where,
    select: {
      id: true,
      customer: { select: { id: true, name: true } },
      branch: { select: { name: true } },
    },
  });
  if (!wallets.length) return { total: 0, customerCount: 0, rows: [] };

  const transactions = await prisma.customerWalletTransaction.groupBy({
    by: ['walletId', 'direction'],
    where: { tenantId: scope.tenantId, walletId: { in: wallets.map(wallet => wallet.id) } },
    _sum: { amount: true },
  });
  const balances = new Map();
  for (const transaction of transactions) {
    const direction = transaction.direction === 'in' ? 1 : -1;
    balances.set(transaction.walletId, (balances.get(transaction.walletId) || 0) + direction * Number(transaction._sum?.amount || 0));
  }
  const rows = wallets.map(wallet => ({
    id: wallet.customer.id,
    name: wallet.customer.name,
    branch: wallet.branch?.name || null,
    balance: Math.max(0, Math.round((balances.get(wallet.id) || 0) * 100) / 100),
  })).filter(row => row.balance > 0.009).sort((a, b) => a.name.localeCompare(b.name));
  return {
    total: Math.round(rows.reduce((sum, row) => sum + row.balance, 0) * 100) / 100,
    customerCount: rows.length,
    rows,
  };
}

// Dashboard KPIs
router.get("/kpis", authenticateToken, async (req, res) => {
  if (!req.user?.tenantId) return res.status(403).json({ error: "Business account required" });
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const tenantFeatures = await getTenantFeatures(scope.tenantId);
    const financialReportsEnabled = hasFeatureAccess(tenantFeatures, 'reports.financial');
    const salesEnabled = hasSalesFeature(tenantFeatures);
    const propertyManagementEnabled = ['property_management.landlord', 'property_management.agent'].some(feature => hasFeatureAccess(tenantFeatures, feature));
    const canViewPropertyReports = propertyManagementEnabled && hasPermission(req, 'canViewPropertyReports');
    const canViewPropertyCollections = propertyManagementEnabled && hasPermission(req, 'canViewPropertyCollections');
    const canViewPropertyPayables = canViewPropertyReports;
    const educationEnabled = hasFeatureAccess(tenantFeatures, 'education_management');
    const canViewSchoolFeesDashboard = educationEnabled && (hasPermission(req, 'canViewSchoolFees') || hasPermission(req, 'canViewSchoolReports'));
    const inventoryEnabled = hasFeatureAccess(tenantFeatures, 'inventory');
    const customersEnabled = hasFeatureAccess(tenantFeatures, 'customers');
    const customerWalletEnabled = hasFeatureAccess(tenantFeatures, 'customers.wallet');
    const receivablesEnabled = hasFeatureAccess(tenantFeatures, 'receivables');
    const expensesEnabled = hasFeatureAccess(tenantFeatures, 'expenses');
    const taxEnabled = hasFeatureAccess(tenantFeatures, 'settings.taxes');
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };
    const canViewFinance = financialReportsEnabled && hasAnyReportPermission(req, ["financialProfitLoss"]);
    const canViewFinancialBalances = financialReportsEnabled && (
      hasPermission(req, 'canViewReportFinancialBalanceSheet') || hasPermission(req, 'canViewReportFinancialGeneralLedger')
    );
    const canViewSales = salesEnabled && hasSalesVisibility(req);
    const canViewBusinessRevenue = canViewSales || canViewFinance || canViewOperationalRevenue(tenantFeatures, req.user?.permissions, hasFeatureAccess);

    const [
      salesThisMonth,
      saleRecordsThisMonth,
      salesLastMonth,
      saleRecordsLastMonth,
      purchasesThisMonth,
      supplierPurchasesThisMonth,
      expensesThisMonth,
      journalExpensesThisMonth,
    ] = await Promise.all([
      prisma.sale.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }), _sum: { total: true, tax: true, discount: true }, _count: true }),
      salesView.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }), _sum: { total: true, tax: true, discount: true }, _count: true }),
      prisma.sale.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfLastMonth, lt: startOfMonth }, ...visibleSales }), _sum: { total: true, tax: true } }),
      salesView.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfLastMonth, lt: startOfMonth }, ...visibleSales }), _sum: { total: true, tax: true } }),
      prisma.purchase.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfMonth } }), _sum: { total: true } }),
      prisma.supplierPurchase.aggregate({ where: scopedWhere(scope, { createdAt: { gte: startOfMonth } }), _sum: { total: true } }),
      prisma.expense.aggregate({ where: scopedExpenseWhere(scope, expenseDateWhere({ gte: startOfMonth })), _sum: { amount: true } }),
      journalExpenseTotal(scope, { gte: startOfMonth }),
    ]);

    const [
      products,
      lowStockProducts,
      expiringProducts,
      customers,
      salesWithItemsThisMonth,
      saleRecordsWithItemsThisMonth,
    ] = await Promise.all([
      prisma.product.count({ where: scopedWhere(scope, { isActive: true }) }),
      prisma.product.count({ where: scopedWhere(scope, { isActive: true, quantity: { lte: 10 } }) }),
      prisma.product.count({ where: scopedWhere(scope, { isActive: true, expiryDate: { not: null, lte: new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000) } }) }),
      prisma.customer.count({ where: scopedWhere(scope) }),
      prisma.sale.findMany({
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }),
        select: { id: true, total: true, tax: true, items: { select: saleItemCostSelect } },
      }),
      salesView.findMany({
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }),
        select: { id: true, total: true, tax: true, items: { select: saleItemCostSelect } },
      }),
    ]);
    const [salesWithItemsLastMonth, saleRecordsWithItemsLastMonth] = canViewFinance ? await Promise.all([
      prisma.sale.findMany({ where: scopedWhere(scope, { createdAt: { gte: startOfLastMonth, lt: startOfMonth }, ...visibleSales }), select: { id: true, total: true, tax: true, items: { select: saleItemCostSelect } } }),
      salesView.findMany({ where: scopedWhere(scope, { createdAt: { gte: startOfLastMonth, lt: startOfMonth }, ...visibleSales }), select: { id: true, total: true, tax: true, items: { select: saleItemCostSelect } } }),
    ]) : [[], []];

    // The reconciliation reads several related tables; keep it out of the broad
    // dashboard fan-out so hosted databases do not exhaust their connection pool.
    const receivables = await outstandingCustomerSummary(prisma, scope);
    const canViewCustomerWallet = customerWalletEnabled && hasPermission(req, 'canViewCustomerWallet');
    const walletOverview = canViewCustomerWallet ? await customerWalletDashboardData(scope) : null;
    const [journalCurrent, journalPrevious, moduleRevenue] = await Promise.all([
      canViewBusinessRevenue ? postedFinancialSummary(scope, { gte: startOfMonth, lt: startOfNextMonth }) : null,
      canViewBusinessRevenue ? postedFinancialSummary(scope, { gte: startOfLastMonth, lt: startOfMonth }) : null,
      canViewBusinessRevenue ? moduleOperationalRevenue(scope, tenantFeatures, startOfLastMonth, startOfNextMonth) : { total: 0, byDay: new Map(), byMonth: new Map() },
    ]);
    const propertyRent = canViewPropertyReports || canViewPropertyCollections
      ? await propertyRentDashboardData(
        scope,
        { gte: startOfMonth, lt: startOfNextMonth },
        (await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { currency: true } }))?.currency || 'UGX',
      )
      : null;
    const schoolFees = canViewSchoolFeesDashboard
      ? (await prisma.$queryRaw`
        SELECT
          (SELECT COALESCE(SUM(amount), 0) FROM school_fee_payments WHERE "tenantId" = ${scope.tenantId} AND "createdAt" >= ${startOfMonth})::float AS "collectedThisMonth",
          (SELECT COALESCE(SUM(amount - "paidAmount"), 0) FROM school_fees WHERE "tenantId" = ${scope.tenantId} AND status IN ('pending', 'partial'))::float AS outstanding,
          (SELECT COUNT(*) FROM school_students WHERE "tenantId" = ${scope.tenantId} AND status = 'active')::int AS "activeStudents"
      `)[0] || null
      : null;
    const legacySalesTotals = (rows, journal, fallbackAggregate) => {
      if (!rows.some(row => row.id && row.total !== undefined && row.total !== null)) {
        return { revenue: aggregateRevenue(fallbackAggregate), cogs: rows.reduce((sum, sale) => sum + saleCogs(sale), 0) };
      }
      const unpostedSales = rows.filter(sale => !journal?.saleSourceIds.has(String(sale.id)));
      return {
        revenue: unpostedSales.reduce((sum, sale) => sum + Number(sale.total || 0) - Number(sale.tax || 0), 0),
        cogs: unpostedSales.reduce((sum, sale) => sum + saleCogs(sale), 0),
      };
    };
    const currentLegacy = [legacySalesTotals(salesWithItemsThisMonth, journalCurrent, salesThisMonth), legacySalesTotals(saleRecordsWithItemsThisMonth, journalCurrent, saleRecordsThisMonth)];
    const previousLegacy = [legacySalesTotals(salesWithItemsLastMonth, journalPrevious, salesLastMonth), legacySalesTotals(saleRecordsWithItemsLastMonth, journalPrevious, saleRecordsLastMonth)];
    const moduleThisMonth = Number(moduleRevenue.byMonth.get(moduleMonthKey(startOfMonth)) || 0);
    const moduleLastMonth = Number(moduleRevenue.byMonth.get(moduleMonthKey(startOfLastMonth)) || 0);
    const revenueThisMonth = (journalCurrent?.hasRevenuePostings
      ? Number(journalCurrent.revenue || 0) + currentLegacy.reduce((sum, row) => sum + row.revenue, 0)
      : aggregateRevenue(salesThisMonth) + aggregateRevenue(saleRecordsThisMonth)) + moduleThisMonth;
    const revenueLastMonth = (journalPrevious?.hasRevenuePostings
      ? Number(journalPrevious.revenue || 0) + previousLegacy.reduce((sum, row) => sum + row.revenue, 0)
      : aggregateRevenue(salesLastMonth) + aggregateRevenue(saleRecordsLastMonth)) + moduleLastMonth;
    const revenueChange = revenueLastMonth ? ((revenueThisMonth - revenueLastMonth) / revenueLastMonth * 100).toFixed(1) : 0;
    const totalExpenses = aggregateTotal(expensesThisMonth, "amount") + Number(journalExpensesThisMonth || 0);
    const totalPurchases = aggregateTotal(purchasesThisMonth) + aggregateTotal(supplierPurchasesThisMonth);
    const sourceCogs = currentLegacy.reduce((sum, row) => sum + row.cogs, 0);
    const cogs = journalCurrent?.hasCogsPostings ? Number(journalCurrent.cogs || 0) + sourceCogs : sourceCogs;
    const grossProfit = revenueThisMonth - cogs;
    const netProfit = grossProfit - totalExpenses;

    const canViewExpenses = expensesEnabled && hasPermission(req, "canViewExpense");
    const canViewInventory = inventoryEnabled && hasPermission(req, "canViewProduct");
    const canViewCustomers = customersEnabled && hasPermission(req, "canViewCustomer");
    const canViewReceivables = receivablesEnabled && hasPermission(req, "canViewReceivable");
    const purchasesEnabled = hasFeatureAccess(tenantFeatures, 'suppliers') || hasFeatureAccess(tenantFeatures, 'payables');
    const canViewPurchases = purchasesEnabled && (hasPermission(req, "canViewPurchase") || hasPermission(req, "canViewPayable"));
    const canViewPayables = (purchasesEnabled && hasPermission(req, 'canViewPayable')) || canViewFinancialBalances || canViewPropertyPayables;
    const canViewTradeReceivables = canViewReceivables || canViewFinancialBalances;
    const canViewPropertyReceivables = canViewPropertyReports;
    const supplierRows = canViewPayables && purchasesEnabled && (hasPermission(req, 'canViewPayable') || canViewFinancialBalances)
      ? await prisma.supplier.findMany({ where: scopedWhere(scope), select: { balance: true } })
      : [];
    const supplierPayables = supplierRows.reduce((sum, supplier) => sum + Math.max(0, Number(supplier.balance || 0)), 0);
    const configuredPayableBalance = canViewPayables && canViewFinancialBalances && !purchasesEnabled
      ? await (async () => {
        const config = await prisma.payablesAccountingConfig.findUnique({ where: { tenantId: scope.tenantId }, select: { payableAccountId: true } });
        const balances = await postedControlAccountBalances(scope, [config?.payableAccountId]);
        const balance = balances.get(config?.payableAccountId);
        return Math.max(0, Number(balance?.credit || 0) - Number(balance?.debit || 0));
      })()
      : 0;
    const propertyPayables = canViewPropertyPayables ? propertyRent?.ownerPayables || 0 : 0;
    const receivablesOutstanding = (canViewTradeReceivables ? Number(receivables._sum.balance || 0) : 0)
      + (canViewPropertyReceivables ? Number(propertyRent?.receivables || 0) : 0);
    const receivablesCount = (canViewReceivables ? Number(receivables._count || 0) : 0)
      + (canViewPropertyReceivables ? Number(propertyRent?.tenantCount || 0) : 0);

    res.json({
      revenue: canViewBusinessRevenue ? revenueThisMonth : null,
      revenueChange: canViewBusinessRevenue ? Number(revenueChange) : null,
      salesCount: canViewSales ? aggregateCount(salesThisMonth) + aggregateCount(saleRecordsThisMonth) : null,
      taxCollected: taxEnabled && hasPermission(req, "canViewTax") ? aggregateTotal(salesThisMonth, "tax") + aggregateTotal(saleRecordsThisMonth, "tax") : null,
      totalDiscount: canViewSales ? aggregateTotal(salesThisMonth, "discount") + aggregateTotal(saleRecordsThisMonth, "discount") : null,
      purchases: canViewPurchases ? totalPurchases : null,
      expenses: canViewExpenses || canViewFinance ? totalExpenses : null,
      operatingExpenses: canViewExpenses || canViewFinance ? totalExpenses : null,
      cogs: canViewFinance ? cogs : null,
      grossProfit: canViewFinance ? grossProfit : null,
      netProfit: canViewFinance ? netProfit : null,
      productCount: canViewInventory ? products : null,
      lowStockCount: canViewInventory ? lowStockProducts : null,
      expiringCount: canViewInventory ? expiringProducts : null,
      customerCount: canViewCustomers ? customers : null,
      customerWithBalanceCount: canViewCustomers && hasPermission(req, 'canViewCustomerBalance') ? receivables._count : null,
      customerWithoutBalanceCount: canViewCustomers && hasPermission(req, 'canViewCustomerBalance') ? Math.max(0, customers - receivables._count) : null,
      customerWalletFunds: walletOverview?.total ?? null,
      customerWalletCustomerCount: walletOverview?.customerCount ?? null,
      receivablesOutstanding: canViewReceivables || canViewFinancialBalances || canViewPropertyReceivables
        ? Math.round(receivablesOutstanding * 100) / 100
        : null,
      receivablesCount: canViewReceivables || canViewPropertyReceivables ? receivablesCount : null,
      payablesOutstanding: canViewPayables
        ? Math.round(((supplierRows.length || purchasesEnabled ? supplierPayables : configuredPayableBalance) + propertyPayables) * 100) / 100
        : null,
      supplierPayablesOutstanding: canViewPayables ? Math.round((supplierRows.length || purchasesEnabled ? supplierPayables : configuredPayableBalance) * 100) / 100 : null,
      propertyOwnerPayablesOutstanding: canViewPropertyPayables ? propertyPayables : null,
      propertyRentOutstanding: canViewPropertyReceivables ? Math.round(Number(propertyRent?.receivables || 0) * 100) / 100 : null,
      propertyRentTenantCount: canViewPropertyReceivables ? Number(propertyRent?.tenantCount || 0) : null,
      propertyRentCollected: canViewPropertyReports || canViewPropertyCollections ? Math.round(Number(propertyRent?.collected || 0) * 100) / 100 : null,
      propertyRentIncome: canViewPropertyReports ? Math.round(Number(propertyRent?.income || 0) * 100) / 100 : null,
      schoolFeesCollected: canViewSchoolFeesDashboard ? Math.round(Number(schoolFees?.collectedThisMonth || 0) * 100) / 100 : null,
      schoolFeesOutstanding: canViewSchoolFeesDashboard ? Math.round(Number(schoolFees?.outstanding || 0) * 100) / 100 : null,
      schoolActiveStudents: canViewSchoolFeesDashboard ? Number(schoolFees?.activeStudents || 0) : null,
    });
  } catch (err) {
    console.error("Dashboard KPIs error:", err);
    handleBranchError(res, err);
  }
});

router.get('/wallet-balances', authenticateToken, requirePermission('canViewCustomerWallet'), requireFeature('customers.wallet'), async (req, res) => {
  if (!req.user?.tenantId) return res.status(403).json({ error: 'Business account required' });
  if (!hasPermission(req, 'canViewCustomer')) return res.status(403).json({ error: 'Customer view permission is required to view wallet holders.' });
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true });
    const overview = await customerWalletDashboardData(scope);
    res.json(overview);
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Sales chart data (last 12 months)
router.get("/sales-chart", authenticateToken, requireAnyPermission(["canViewSale", "canViewReportSalesSummary", "canViewReportSalesDaily", "canViewExpense", "canViewReportFinancialProfitLoss", ...OPERATIONAL_REVENUE_PERMISSION_KEYS]), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const now = new Date();
    const labels = [];
    const revenue = [];
    const expenses = [];
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };
    const tenantFeatures = await getTenantFeatures(scope.tenantId);
    const salesEnabled = hasSalesFeature(tenantFeatures);
    const financialEnabled = hasFeatureAccess(tenantFeatures, 'reports.financial');
    const expensesEnabled = hasFeatureAccess(tenantFeatures, 'expenses');
    const canViewFinance = financialEnabled && hasPermission(req, 'canViewReportFinancialProfitLoss');
    const canViewBusinessRevenue = (salesEnabled && hasSalesVisibility(req)) || canViewOperationalRevenue(tenantFeatures, req.user?.permissions, hasFeatureAccess);
    const trendStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const trendEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const moduleTrend = canViewFinance || canViewBusinessRevenue ? await postedOperationalFinancialTrend(scope, trendStart, trendEnd) : new Map();
    const moduleRevenueTrend = canViewFinance || canViewBusinessRevenue ? await moduleOperationalRevenue(scope, tenantFeatures, trendStart, trendEnd) : { byMonth: new Map() };
    const monthKey = (date) => `${date.getFullYear()}-${date.getMonth()}`;

    for (let i = 11; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const label = start.toLocaleString("default", { month: "short" });
      labels.push(label);

      const [saleAgg, saleRecordAgg, expAgg, journalExp] = await Promise.all([
        prisma.sale.aggregate({ where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }), _sum: { total: true, tax: true } }),
        salesView.aggregate({ where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }), _sum: { total: true, tax: true } }),
        prisma.expense.aggregate({ where: scopedExpenseWhere(scope, expenseDateWhere({ gte: start, lt: end })), _sum: { amount: true } }),
        journalExpenseTotal(scope, { gte: start, lt: end }),
      ]);
      revenue.push(aggregateRevenue(saleAgg) + aggregateRevenue(saleRecordAgg) + Number(moduleTrend.get(monthKey(start))?.revenue || 0) + Number(moduleRevenueTrend.byMonth.get(monthKey(start)) || 0));
      expenses.push(aggregateTotal(expAgg, "amount") + Number(journalExp || 0));
    }

    res.json({
      labels,
      revenue: canViewBusinessRevenue || canViewFinance ? revenue : null,
      expenses: (financialEnabled && expensesEnabled && hasPermission(req, "canViewExpense")) || canViewFinance ? expenses : null,
    });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Profit & Loss summary (last 6 months)
router.get("/profit-loss", authenticateToken, requireFeature('reports.financial'), requirePermission("canViewReportFinancialProfitLoss"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const now = new Date();
    const labels = [];
    const grossProfit = [];
    const netProfit = [];
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };
    const tenantFeatures = await getTenantFeatures(scope.tenantId);
    const trendStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const trendEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const [moduleTrend, moduleRevenueTrend] = await Promise.all([
      postedOperationalFinancialTrend(scope, trendStart, trendEnd),
      moduleOperationalRevenue(scope, tenantFeatures, trendStart, trendEnd),
    ]);
    const monthKey = (date) => `${date.getFullYear()}-${date.getMonth()}`;

    for (let i = 5; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      labels.push(start.toLocaleString("default", { month: "short" }));

      const [saleAgg, saleRecordAgg, expAgg, journalExp, salesWithItems, saleRecordsWithItems] = await Promise.all([
        prisma.sale.aggregate({ where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }), _sum: { total: true, tax: true } }),
        salesView.aggregate({ where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }), _sum: { total: true, tax: true } }),
        prisma.expense.aggregate({ where: scopedExpenseWhere(scope, expenseDateWhere({ gte: start, lt: end })), _sum: { amount: true } }),
        journalExpenseTotal(scope, { gte: start, lt: end }),
        prisma.sale.findMany({
          where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }),
          select: { items: { select: saleItemCostSelect } },
        }),
        salesView.findMany({
          where: scopedWhere(scope, { createdAt: { gte: start, lt: end }, ...visibleSales }),
          select: { items: { select: saleItemCostSelect } },
        }),
      ]);
      const moduleMonth = moduleTrend.get(monthKey(start));
      const rev = aggregateRevenue(saleAgg) + aggregateRevenue(saleRecordAgg) + Number(moduleMonth?.revenue || 0) + Number(moduleRevenueTrend.byMonth.get(monthKey(start)) || 0);
      const cogs = [...salesWithItems, ...saleRecordsWithItems].reduce((sum, sale) => sum + saleCogs(sale), 0) + Number(moduleMonth?.cogs || 0);
      const exp = aggregateTotal(expAgg, "amount") + Number(journalExp || 0);
      grossProfit.push(rev - cogs);
      netProfit.push(rev - cogs - exp);
    }

    res.json({ labels, grossProfit, netProfit });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Daily performance within current month
router.get("/daily-performance", authenticateToken, requireAnyPermission(["canViewSale", "canViewReportSalesDaily", "canViewReportFinancialProfitLoss", "canViewReportFinancialExpense", ...OPERATIONAL_REVENUE_PERMISSION_KEYS]), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const tenantFeatures = await getTenantFeatures(scope.tenantId);
    const financialEnabled = hasFeatureAccess(tenantFeatures, 'reports.financial');
    const expensesEnabled = hasFeatureAccess(tenantFeatures, 'expenses');
    const salesEnabled = hasSalesFeature(tenantFeatures);
    const canViewBusinessRevenue = canViewOperationalRevenue(tenantFeatures, req.user?.permissions, hasFeatureAccess);
    const now = new Date();
    const tenant = await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { timezone: true, tradingHours: true } });
    const timeZone = tenant?.timezone || 'Africa/Kampala';
    const tradingHours = normalizeTradingHours(tenant?.tradingHours);
    // Bucket by the tenant's business day (trading hours aware) so overnight
    // trading keeps post-midnight sales on the day the business opened.
    const monthPrefix = (businessDayKey(now, null, timeZone) || '').slice(0, 7);
    const [monthYear, monthNum] = monthPrefix.split('-').map(Number);
    const dayIndexFor = (date) => {
      const key = businessDayKey(date, tradingHours, timeZone);
      if (!key || key.slice(0, 7) !== monthPrefix) return null;
      return Number(key.slice(8, 10));
    };
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };

    const [sales, saleRecords, expenses, journalExpenses] = await Promise.all([
      prisma.sale.findMany({
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth, lt: endOfMonth }, ...visibleSales }),
        select: { total: true, tax: true, createdAt: true, items: { select: saleItemCostSelect } },
        orderBy: { createdAt: "asc" },
      }),
      salesView.findMany({
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth, lt: endOfMonth }, ...visibleSales }),
        select: { total: true, tax: true, createdAt: true, items: { select: saleItemCostSelect } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.expense.findMany({
        where: scopedExpenseWhere(scope, expenseDateWhere({ gte: startOfMonth, lt: endOfMonth })),
        select: { amount: true, date: true, createdAt: true },
        orderBy: { date: "asc" },
      }),
      journalExpenseRows(scope, { gte: startOfMonth, lt: endOfMonth }),
    ]);
    const canViewFinancials = financialEnabled && hasAnyReportPermission(req, ["financialProfitLoss"]);
    const [moduleByDay, moduleRevenue] = canViewFinancials || canViewBusinessRevenue
      ? await Promise.all([
          postedOperationalFinancialByDay(scope, startOfMonth, endOfMonth),
          moduleOperationalRevenue(scope, tenantFeatures, startOfMonth, endOfMonth),
        ])
      : [new Map(), { byDay: new Map() }];

    // Build a map of day -> data
    const daysInMonth = Number.isFinite(monthYear) && Number.isFinite(monthNum)
      ? new Date(Date.UTC(monthYear, monthNum, 0)).getUTCDate()
      : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const dayMap = {};
    for (let d = 1; d <= daysInMonth; d++) {
      dayMap[d] = { day: d, label: `${d}`, revenue: 0, cogs: 0, expenses: 0, profit: 0, salesCount: 0 };
    }

    // Aggregate sales by business day
    [...sales, ...saleRecords].forEach((sale) => {
      const day = dayIndexFor(sale.createdAt);
      if (day && dayMap[day]) {
        dayMap[day].revenue += Number(sale.total || 0) - Number(sale.tax || 0);
        dayMap[day].salesCount += 1;
        dayMap[day].cogs += saleCogs(sale);
      }
    });

    for (let d = 1; d <= daysInMonth; d++) {
      const moduleTotals = moduleByDay.get(`${now.getFullYear()}-${now.getMonth()}-${d}`);
      if (moduleTotals) {
        dayMap[d].revenue += Number(moduleTotals.revenue || 0);
        dayMap[d].cogs += Number(moduleTotals.cogs || 0);
      }
    }

    for (const [key, amount] of moduleRevenue.byDay) {
      const day = Number(String(key).split('-')[2]);
      if (dayMap[day]) dayMap[day].revenue += Number(amount || 0);
    }

    // Aggregate expenses by business day
    [...expenses, ...journalExpenses].forEach((exp) => {
      const day = dayIndexFor(exp.date || exp.createdAt);
      if (day && dayMap[day]) {
        dayMap[day].expenses += Number(exp.amount || 0);
      }
    });

    // Calculate profit per day and build array (only up to today)
    const data = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const entry = dayMap[d];
      entry.profit = entry.revenue - entry.cogs - entry.expenses;
      data.push(entry);
    }

    // Summary stats
    const bestDay = data.reduce((best, d) => d.revenue > best.revenue ? d : best, { day: 0, revenue: 0 });
    const worstDay = data.reduce((worst, d) => d.revenue > 0 && (worst.day === 0 || d.revenue < worst.revenue) ? d : worst, { day: 0, revenue: 0 });
    const daysElapsed = Math.min(daysInMonth, Math.max(1, Number((businessDayKey(now, null, timeZone) || '').slice(8, 10)) || now.getDate()));
    const avgRevenue = data.reduce((sum, d) => sum + d.revenue, 0) / daysElapsed;

    const canViewSales = salesEnabled && hasSalesVisibility(req);
    const canViewExpenses = financialEnabled && expensesEnabled && hasPermission(req, "canViewExpense");
    res.json({
      data: data.map((entry) => ({
        ...entry,
        revenue: canViewSales || canViewFinancials || canViewBusinessRevenue ? entry.revenue : null,
        salesCount: canViewSales ? entry.salesCount : null,
        cogs: canViewFinancials ? entry.cogs : null,
        expenses: canViewExpenses ? entry.expenses : null,
        profit: canViewFinancials ? entry.profit : null,
      })),
      summary: {
        bestDay: (canViewSales || canViewFinancials || canViewBusinessRevenue) && bestDay.day ? { day: bestDay.day, revenue: bestDay.revenue } : null,
        worstDay: (canViewSales || canViewFinancials || canViewBusinessRevenue) && worstDay.day ? { day: worstDay.day, revenue: worstDay.revenue } : null,
        avgDailyRevenue: canViewSales || canViewFinancials || canViewBusinessRevenue ? Math.round(avgRevenue * 100) / 100 : null,
        daysElapsed: now.getDate(),
        daysInMonth,
      },
    });
  } catch (err) {
    console.error("Daily performance error:", err);
    handleBranchError(res, err);
  }
});

// Top selling products
router.get("/top-products", authenticateToken, requireAnyPermission(["canViewSale", "canViewReportSalesByProduct"]), async (req, res, next) => {
  if (!hasPermission(req, "canViewProduct")) return res.status(403).json({ message: "Permission denied", required: "canViewProduct" });
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };

    const [saleItems, saleRecordItems] = await Promise.all([
      prisma.saleItem.groupBy({
        by: ["productId"],
        where: { sale: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }) },
        _sum: { quantity: true, total: true },
        _count: true,
      }),
      salesView.itemGroupBy({
        by: ["productId"],
        where: { productId: { not: null }, sale: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }) },
        _sum: { quantity: true, total: true },
        _count: true,
      }),
    ]);

    const topItems = mergeGroupedTotals([saleItems, saleRecordItems]).slice(0, 5);
    const productIds = topItems.map((t) => t.productId).filter(Boolean);
    const products = await prisma.product.findMany({ where: scopedWhere(scope, { id: { in: productIds } }), select: { id: true, name: true } });
    const byId = new Map(products.map((p) => [p.id, p.name]));

    res.json(topItems.map((t) => ({
      productId: t.productId,
      name: byId.get(t.productId) || "Unknown",
      quantity: t.quantity,
      revenue: t.revenue,
      salesCount: t.salesCount,
    })));
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Payment method breakdown
router.get("/payment-methods", authenticateToken, requireAnyPermission(["canViewSale", "canViewReportSalesSummary"]), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const visibleSales = { ...salesUserWhere(req), status: { notIn: ['cancelled', 'refunded'] } };

    const [saleMethods, saleRecordMethods] = await Promise.all([
      prisma.sale.groupBy({
        by: ["paymentMethod"],
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }),
        _sum: { total: true },
        _count: true,
      }),
      salesView.groupBy({
        by: ["paymentMethod"],
        where: scopedWhere(scope, { createdAt: { gte: startOfMonth }, ...visibleSales }),
        _sum: { total: true },
        _count: true,
      }),
    ]);

    res.json(mergePaymentMethods([saleMethods, saleRecordMethods]));
  } catch (err) {
    handleBranchError(res, err);
  }
});

export default router;
