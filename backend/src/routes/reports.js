import { SERVICE_REPORT_PERMISSIONS } from '../utils/servicePermissions.js';
import { getTenantFeatures, hasFeatureAccess, requireFeature, requireFeature as requireServiceFeature } from '../../middleware/featureCheck.js';
import { Router } from "express";
import prisma from "../db.js";
import { customerPaymentDisplayReference } from '../utils/customerPaymentReference.js';
import { createReceivableSalesView } from '../utils/receivableSalesView.js';
import { summarizeSalesAggregates } from '../utils/salesSummary.js';
import { outstandingCustomerSummary } from '../utils/customerBalance.js';
import { reconcileSupplierBalances, reconcileCustomerBalances, repairSupplierBalance, repairCustomerBalance } from '../utils/balanceReconciliation.js';
import { loadOutstandingReceivableRows } from '../utils/outstandingReceivables.js';
import { buildWeeklySalesTrend, currentWeekRange, percentageChange } from '../utils/weeklySalesReport.js';
import { buildAgingReport } from '../utils/agingReport.js';
import { authenticateToken, requirePermission } from "../../middleware/auth.js";
import { handleBranchError, resolveBranchScope, salesUserWhere, scopedWhere, visibleSalesUserId, tenantIdFromUser } from "../utils/branchAccess.js";
import { businessDayKey, businessTradingDateRange, normalizeTradingHours } from '../utils/tradingHours.js';
import { buildDecisionSupportSummary, buildSupplierStatementData } from "../utils/reportingHelpers.js";
import { attachCustomerReceivableBalances, calculateCustomerReceivableBalance, effectiveCreditNoteRows, receivableSaleNetTotal } from "../utils/customerBalance.js";
import {
  transformSalesData,
  transformCashFlowData,
} from "../utils/enrichedReportTransform.js";
import { saleJobInclude, saleJobReportRow } from '../services/saleServiceJobs.js';
import { LEGACY_REPORT_GROUP_PERMISSION_KEYS, userHasReportAccess } from '../utils/permissions.js';
import { expenseDateWhere, cashMovementDirection, loadJournalExpenseRows, summarizeCashMovements, accountCashBalances, loadLedgerBalances, ledgerBalanceSheet, postedJournalWhere, isCostOfSalesAccount } from '../utils/reportAccounting.js';
import { aggregateInventorySales, calendarDaysBetween, inventoryQuantityChange, isExplicitDamageReason, summarizeInventoryMovements } from '../utils/inventoryReportHelpers.js';
import { customerReceivablePaymentAmount, customerWalletDepositAmount, customerWalletDepositReferenceKeys, customerWalletReclassificationStatementRow, customerWalletWithdrawalReferenceKeys, isCustomerWalletDeposit, isCustomerWalletDepositMovement, isCustomerWalletWithdrawalMovement } from '../utils/customerWalletReporting.js';
import { stockInAuditRow, stockInPurchaseRow, stockInStorehouseRow, formatStockInRows } from '../utils/stockInReport.js';
import { nonJournalModuleRevenueEntries, operationalJournalRevenueEntries, postedOperationalFinancialSummary } from '../utils/operationalRevenue.js';
import { canViewOperationalRevenue } from '../utils/dashboardMetrics.js';

const router = Router();
const salesView = createReceivableSalesView(prisma);

// ==================== HELPERS ====================
const toMoney = (value, fallback = 0) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : fallback;
};

const EMPTY_MODULE_REVENUE = { revenue: 0, journalRevenue: 0, nonJournalRevenue: 0, rows: [] };

// Revenue earned through non-sales modules (property rent, appointments,
// packages, fuel, etc.) for report endpoints whose base data only covers
// `sale` rows. Returns zeros when the user cannot view operational revenue.
async function moduleRevenueForRequest(req, scope, dateRange = null) {
  const tenantFeatures = await getTenantFeatures(scope.tenantId);
  const permissions = req.user?.permissions || [];
  if (!canViewOperationalRevenue(tenantFeatures, permissions, hasFeatureAccess)) return EMPTY_MODULE_REVENUE;
  const bounds = dateRange && (dateRange.gte || dateRange.gt || dateRange.lte || dateRange.lt)
    ? { from: dateRange.gte || dateRange.gt || null, to: dateRange.lte || dateRange.lt || null }
    : {};
  const [journal, nonJournalRows, journalRows] = await Promise.all([
    postedOperationalFinancialSummary(scope, dateRange),
    nonJournalModuleRevenueEntries(scope, tenantFeatures, bounds),
    operationalJournalRevenueEntries(scope, dateRange),
  ]);
  const nonJournalRevenue = toMoney(nonJournalRows.reduce((sum, row) => sum + row.amount, 0));
  return {
    revenue: toMoney(journal.revenue + nonJournalRevenue),
    journalRevenue: journal.revenue,
    nonJournalRevenue,
    cogs: journal.cogs,
    rows: [...journalRows, ...nonJournalRows],
  };
}

const reportRoles = ["owner", "manager", "accountant"];
const stockLedgerSaleReturnStatuses = ["completed", "stock_adjusted"];

// Map report path prefixes to granular permissions
const reportPermMap = {
  sales: "canViewSalesReport",
  inventory: "canViewInventoryReport",
  financial: "canViewFinancialReport",
  customers: "canViewCustomerReport",
  suppliers: "canViewSupplierReport",
  receivables: "canViewReceivablesReport",
  payables: "canViewPayablesReport",
  performance: "canViewPerformanceReport",
  expenses: "canViewFinancialReport",
  profit: "canViewFinancialReport",
  purchases: "canViewPayablesReport",
  services: "canViewServiceReport",
  rentals: "canViewRentalReport",
  fuel: "canViewFuelStationReport",
  manufacturing: "canViewManufacturingReport",
  agriculture: "canViewAgricultureReport",
  "daily-business": "canViewSalesReport",
  "service-business": "canViewServiceBusinessReport",
};
const salesReportPermissionByPath = new Map([
  ['/sales/summary', 'salesSummary'], ['/sales/daily', 'salesDaily'], ['/daily-business', 'salesDaily'],
  ['/sales/weekly', 'salesWeekly'], ['/sales/monthly', 'salesMonthly'], ['/sales/by-product', 'salesByProduct'],
  ['/sales/by-category', 'salesByCategory'], ['/sales/by-customer', 'salesByCustomer'],
  ['/sales/by-user', 'salesByUser'], ['/sales/service-jobs', 'salesServiceJobs'],
  ['/sales/by-branch', 'salesByBranch'], ['/sales/discounts', 'salesDiscounts'], ['/sales/returns', 'salesReturns'],
]);
const granularReportByPath = new Map([
  ...salesReportPermissionByPath,
  ['/inventory/stock','inventoryStock'], ['/inventory/valuation','inventoryValuation'], ['/inventory/low-stock','inventoryLowStock'], ['/inventory/out-of-stock','inventoryOutOfStock'], ['/inventory/stock-movement','inventoryStockMovement'], ['/inventory/stock-in','inventoryStockIn'], ['/inventory/adjustments','inventoryAdjustments'], ['/inventory/expiry','inventoryExpiry'], ['/inventory/damaged','inventoryDamaged'], ['/inventory/fast-moving','inventoryFastMoving'], ['/inventory/slow-moving','inventorySlowMoving'], ['/inventory/product-ledger','inventoryProductLedger'],
  ['/financial/profit-loss','financialProfitLoss'], ['/financial/income','financialIncome'], ['/financial/expense','financialExpense'], ['/financial/cash-flow','financialCashFlow'], ['/financial/trial-balance','financialTrialBalance'], ['/financial/balance-sheet','financialBalanceSheet'], ['/financial/general-ledger','financialGeneralLedger'], ['/financial/bank-transactions','financialBankTransactions'], ['/financial/tax','financialTax'],
  ['/customers/list','customersList'], ['/customers/sales','customersSales'], ['/customers/balance','customersBalance'], ['/customers/receivables','customersReceivables'], ['/customers/top','customersTop'], ['/customers/ledger','customersLedger'], ['/customers/statement','customersStatement'], ['/customers/credit-notes',['customersCreditNotes','receivablesCreditNotes']],
  ['/suppliers/list','suppliersList'], ['/suppliers/purchases','suppliersPurchases'], ['/suppliers/payables','suppliersPayables'], ['/suppliers/balance','suppliersBalance'], ['/suppliers/statement','suppliersStatement'], ['/suppliers/debit-notes',['suppliersDebitNotes','payablesDebitNotes']], ['/suppliers/ledger','suppliersLedger'],
  ['/balance-reconciliation', ['financialTrialBalance', 'financialGeneralLedger']],
  ['/receivables/outstanding','receivablesOutstanding'], ['/receivables/aging','receivablesAging'], ['/receivables/collection','receivablesCollection'], ['/receivables/overdue','receivablesOverdue'],
  ['/payables/outstanding','payablesOutstanding'], ['/payables/aging','payablesAging'], ['/payables/payment-history','payablesPaymentHistory'], ['/payables/overdue','payablesOverdue'],
  ['/performance/branch','performanceBranch'], ['/performance/product','performanceProduct'], ['/performance/category','performanceCategory'], ['/performance/user-activity','performanceUserActivity'], ['/performance/top-products','performanceTopProducts'], ['/performance/least-products','performanceLeastProducts'],
  ['/services/summary','servicesSummary'], ['/services/list','servicesList'], ['/services/sales','servicesSales'], ['/services/by-category','servicesByCategory'], ['/services/by-branch','servicesByBranch'], ['/services/top','servicesTop'],
  ['/rentals/summary','rentalsSummary'], ['/rentals/list','rentalsList'], ['/rentals/by-item','rentalsByItem'], ['/rentals/by-customer','rentalsByCustomer'], ['/rentals/by-branch','rentalsByBranch'], ['/rentals/active','rentalsActive'], ['/rentals/overdue','rentalsOverdue'], ['/rentals/returns','rentalsReturns'], ['/rentals/daily','rentalsDaily'], ['/rentals/monthly','rentalsMonthly'],
  ['/fuel/sales-summary','fuelSalesSummary'], ['/fuel/sales-by-pump','fuelByPump'], ['/fuel/tank-stock','fuelByTank'], ['/fuel/deliveries','fuelDeliveries'], ['/fuel/shift-summary','fuelShiftSummary'], ['/fuel/lubricant-sales','fuelLubricantSales'], ['/fuel/car-wash-income','fuelCarWash'], ['/fuel/meter-readings','fuelMeterReadings'],
  ['/manufacturing/summary','mfgProductionSummary'], ['/manufacturing/by-product','mfgByProduct'], ['/manufacturing/waste','mfgWasteReport'], ['/manufacturing/cost-analysis','mfgCostAnalysis'], ['/manufacturing/bom','mfgBOMReport'], ['/analysis/executive-summary','executiveSummary'],
  ['/expenses','financialExpense'], ['/profit','financialProfitLoss'], ['/purchases','suppliersPurchases'], ['/decision-support','executiveSummary'],
]);

// Middleware: check granular report permission based on route prefix
function requireReportPermission(req, res, next) {
  if (req.path.split('/').filter(Boolean)[0] === 'service-business') {
    const permission = SERVICE_REPORT_PERMISSIONS[req.path.split('/').filter(Boolean)[1]];
    if (!permission) return res.status(403).json({ error: 'Service report access denied' });
    return requireServiceFeature('service.reports')(req, res, () => requirePermission(permission)(req, res, next));
  }
  // SaaS admin always has access
  if (req.user?.role === "saas_admin" || req.user?.isPlatformUser) return next();

  // Check UserPermission table for the specific report permission
  const pathSeg = req.path.split("/").filter(Boolean)[0]; // e.g. "sales", "inventory"
  const permKey = reportPermMap[pathSeg];

  if (req.path === '/sales') {
    return requirePermission('canViewSale')(req, res, next);
  }

  const reportIds = granularReportByPath.get(req.path);
  if (reportIds) {
    const candidates = Array.isArray(reportIds) ? reportIds : [reportIds];
    const requestedId = String(req.query?.reportId || '');
    const permittedCandidates = requestedId && candidates.includes(requestedId) ? [requestedId] : requestedId ? [] : candidates;
    const storedPermissionPromise = prisma.userPermission.findUnique({ where: { userId: req.user.id } });
    return storedPermissionPromise.then((record) => {
      const allowed = permittedCandidates.find((id) => userHasReportAccess(id, req.user.permissions, record));
      if (allowed) return next();
      const required = permittedCandidates[0] || candidates[0];
      return res.status(403).json({ error: 'Permission denied', required: `canViewReport${required[0].toUpperCase()}${required.slice(1)}` });
    }).catch(() => res.status(500).json({ error: 'Failed to check permission' }));
  }

  if (!permKey) {
    return res.status(403).json({ error: 'No report permission is mapped to this endpoint.' });
  }

  if (LEGACY_REPORT_GROUP_PERMISSION_KEYS.includes(permKey)) {
    return res.status(403).json({ error: 'Use the specific report permission assigned to this report.', required: 'report-specific permission' });
  }

  // Check if user has the permission in their permissions array or specific perm key
  const perms = req.user.permissions || [];
  if (perms.includes("*") || perms.includes(permKey)) return next();

  // Also check the user's UserPermission record
  prisma.userPermission.findUnique({ where: { userId: req.user.id } })
    .then((p) => {
      if (p && p[permKey]) return next();
      return res.status(403).json({ error: "Permission denied", required: permKey });
    })
    .catch(() => res.status(500).json({ error: "Failed to check permission" }));
}

// Apply granular report permission check to all routes
router.use(authenticateToken, requireReportPermission);

// Resolve the tenant's business-day context once per request so every report
// buckets sales into trading-hour days (e.g. bar nights) instead of calendar
// midnights. req.businessDayRange holds { from, toExclusive } instants.
router.use(async (req, res, next) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    const tenant = tenantId
      ? await prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true, tradingHours: true } })
      : null;
    const timeZone = tenant?.timezone || 'Africa/Kampala';
    const tradingHours = normalizeTradingHours(tenant?.tradingHours);
    req.businessDay = { timeZone, tradingHours };
    req.businessDayRange = businessTradingDateRange(req.query.from, req.query.to, timeZone, tradingHours);
  } catch (err) {
    req.businessDay = null;
    req.businessDayRange = null;
  }
  next();
});
router.use((req, res, next) => {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  const permissionRecord = req.userPermissions || {};
  const canViewCreditLimit = req.user?.role === 'owner' || req.user?.role === 'saas_admin' ||
    permissions.includes('*') || permissions.includes('canViewCustomerCreditLimit') ||
    ['canCreateCustomerCreditLimit', 'canEditCustomerCreditLimit'].some(k => permissions?.includes(k)) ||
    permissionRecord.canViewCustomerCreditLimit === true ||
    permissionRecord.canManageCustomerCreditLimit === true || permissionRecord.canCreateCustomerCreditLimit === true ||
    permissionRecord.canEditCustomerCreditLimit === true;
  if (canViewCreditLimit) return next();

  const originalJson = res.json.bind(res);
  const removeCreditLimitFields = (value) => {
    if (Array.isArray(value)) return value.map(removeCreditLimitFields);
    if (!value || typeof value !== 'object' || value instanceof Date) return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !['creditLimit', 'customerCreditLimit', 'availableLimit', 'availableCredit', 'utilizationPercent'].includes(key))
      .map(([key, item]) => [key, removeCreditLimitFields(item)]));
  };
  res.json = (body) => originalJson(removeCreditLimitFields(body));
  next();
});
router.use('/rentals', requireFeature('reports.rentals'));
router.use('/financial', requireFeature('reports.financial'));
router.use('/audit', requireFeature('reports.audit'));

const REPORT_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function df(req, field = "createdAt") {
  const { from, to } = req.query;
  const f = {};
  const bd = req.businessDayRange;
  if (from) f.gte = bd?.from || new Date(from);
  if (to) {
    if (bd?.toExclusive) {
      // Date-only `to` resolves to the end of that business date's trading
      // window (exclusive); datetime inputs stay exact instants.
      f.lte = REPORT_DATE_ONLY.test(String(to))
        ? new Date(bd.toExclusive.getTime() - 1)
        : bd.toExclusive;
    } else {
      const end = new Date(to);
      if (!Number.isNaN(end.getTime()) && String(to).length <= 10) {
        end.setHours(23, 59, 59, 999);
      }
      f.lte = end;
    }
  }
  return Object.keys(f).length ? { [field]: f } : {};
}

async function getScope(req) {
  return resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
}

function requestedSalesUserId(req) {
  return req.query.userId || req.query.staffId || null;
}

function saleVisibilityFilter(req) {
  return salesUserWhere(req, requestedSalesUserId(req));
}

function scopedSaleWhere(req, scope, extra = {}) {
  return scopedWhere(scope, { ...df(req), status: { notIn: ["cancelled", "refunded"] }, ...extra, ...saleVisibilityFilter(req) });
}

// Revenue reports are cash-basis: served tabs still marked waiter_due are
// receivables, not collected sales. Inventory/stock ledgers keep using
// scopedSaleWhere so served stock remains visible at serve time.
function scopedCollectedSaleWhere(req, scope, extra = {}) {
  return scopedSaleWhere(req, scope, { ...extra, paymentMethod: { not: "waiter_due" } });
}

async function paymentAccountDetails(tenantId, payments, expectedType) {
  const paymentReferences = (payment) => [...new Set([
    payment.reference,
    payment.id,
    payment.sale?.receiptNo,
    payment.purchase?.refNo,
  ].filter(Boolean))];
  const references = [...new Set(payments.flatMap(paymentReferences))];
  if (!references.length) return new Map();
  const movements = await prisma.cashTransaction.findMany({
    where: { tenantId, reference: { in: references }, type: expectedType },
    include: { account: { select: { name: true, type: true, accountNumber: true, bankName: true, accountHolder: true, branchName: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const byReference = new Map();
  for (const movement of movements) {
    const rows = byReference.get(movement.reference) || [];
    rows.push(movement);
    byReference.set(movement.reference, rows);
  }
  const used = new Set();
  const result = new Map();
  for (const payment of payments) {
    const candidates = paymentReferences(payment)
      .flatMap((reference) => byReference.get(reference) || [])
      .filter((movement) => !used.has(movement.id) && Math.abs(Number(movement.amount || 0) - Number(payment.amount || 0)) < 0.01)
      .sort((a, b) => Math.abs(new Date(a.createdAt) - new Date(payment.createdAt)) - Math.abs(new Date(b.createdAt) - new Date(payment.createdAt)));
    const matched = candidates[0];
    if (matched) {
      used.add(matched.id);
      result.set(payment.id, matched.account);
    }
  }
  return result;
}

function dateRangeFromQuery(req) {
  return df(req, "date").date || null;
}

function scopedExpenseWhere(scope, extra = {}) {
  const { branchId, ...rest } = extra;
  const branchScope = branchId || scope.branchId;
  const clauses = [];

  if (Object.keys(rest).length) clauses.push(rest);
  if (branchScope) {
    clauses.push({
      OR: [
        { branchId: branchScope },
        { branchId: null },
      ],
    });
  }

  return {
    tenantId: scope.tenantId,
    ...(clauses.length ? { AND: clauses } : {}),
  };
}

function positiveOpeningBalance(entity) {
  return Math.max(0, Number(entity?.openingBalance || 0));
}

function openingBalanceDate(entity) {
  return entity?.openingBalanceDate || entity?.createdAt || new Date();
}

function customerWithdrawalStatementRow(withdrawal) {
  const amount = toMoney(withdrawal.amount);
  const isWalletWithdrawal = Boolean(withdrawal.walletId);
  return {
    id: `withdrawal-${withdrawal.id}`,
    date: withdrawal.createdAt,
    type: isWalletWithdrawal ? "Wallet Withdrawal" : "Withdrawal",
    description: `${isWalletWithdrawal ? "Customer Wallet Withdrawal" : "Customer Withdrawal"} - ${withdrawal.customer?.name || "N/A"}`,
    debit: isWalletWithdrawal ? 0 : amount,
    credit: 0,
    walletDebit: isWalletWithdrawal ? amount : 0,
    reference: withdrawal.reference || withdrawal.id.substring(0, 8),
    details: `Method: ${withdrawal.paymentMethod}`,
    paymentMethod: withdrawal.paymentMethod,
  };
}

function customerWalletApplicationStatementRow(application) {
  const amount = toMoney(application.amount);
  return {
    id: `wallet-application-${application.id}`,
    date: application.createdAt,
    type: "Customer Credit Applied",
    description: `Customer Wallet Applied - ${application.customer?.name || "N/A"}`,
    debit: 0,
    credit: amount,
    walletDebit: amount,
    reference: application.sale?.receiptNo || application.saleId,
    details: "Customer wallet funds applied to a sale",
    paymentMethod: "customer_credit",
    relatedId: application.saleId,
  };
}

function customerWalletStatementRow(movement, customerName) {
  const amount = toMoney(movement.amount)
  const incoming = movement.direction === 'in'
  const labels = {
    deposit: 'Wallet Deposit',
    opening_balance: 'Wallet Opening Funds',
    legacy_opening: 'Wallet Opening Funds',
    withdrawal: 'Wallet Withdrawal',
    sale_application: 'Customer Wallet Applied',
    credit_note_refund: 'Credit Note to Wallet',
  }
  return {
    id: `wallet-${movement.id}`,
    date: movement.createdAt,
    type: labels[movement.kind] || (incoming ? 'Wallet Credit' : 'Wallet Debit'),
    description: `${labels[movement.kind] || 'Customer Wallet Activity'}${customerName ? ` - ${customerName}` : ''}`,
    debit: 0,
    credit: 0,
    walletCredit: incoming ? amount : 0,
    walletDebit: incoming ? 0 : amount,
    amount,
    reference: movement.reference || movement.payment?.reference || movement.id.slice(0, 8),
    details: movement.notes || `Wallet ${incoming ? 'credit' : 'debit'}`,
    paymentMethod: movement.paymentMethod || movement.payment?.paymentMethod || '-',
    relatedId: movement.sourceId || movement.paymentId || null,
  }
}

function isWithinDateRange(date, fromDate, toDate) {
  const value = new Date(date);
  if (fromDate && value < fromDate) return false;
  if (toDate && value > toDate) return false;
  return true;
}

function toEndOfDay(value) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isNaN(date.getTime()) && String(value).length <= 10) {
    date.setHours(23, 59, 59, 999);
  }
  return date;
}

// End-of-business-day bound honoring tenant trading hours. Falls back to the
// legacy server-local end-of-day when no business-day range was resolved.
function reportEndOfDay(req, value) {
  const bd = req.businessDayRange;
  if (value && REPORT_DATE_ONLY.test(String(value)) && bd?.toExclusive) {
    return new Date(bd.toExclusive.getTime() - 1);
  }
  return toEndOfDay(value);
}

// Period bounds derived from the same date filter used by df(), so rows built
// in JS (module transactions) honour the exact same window as the Prisma queries.
function statementPeriodBounds(req) {
  const range = df(req, "__period__").__period__ || {};
  return { gte: range.gte || null, lte: range.lte || null };
}

function statementRowInPeriod(date, bounds) {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return true;
  if (bounds.gte && value < bounds.gte) return false;
  if (bounds.lte && value > bounds.lte) return false;
  return true;
}

const RENTAL_BALANCE_REDUCING_KINDS = new Set(["rental_payment", "rental_advance", "rental_cancellation_fee"]);
const RENTAL_BALANCE_INCREASING_KINDS = new Set(["rental_advance_refund"]);

// Transaction rows for modules whose receivable is a point-in-time balance in
// calculateCustomerReceivableBalance (property plot sales, rentals). These are
// reconstructed as charge/payment flows so the statement breakdown covers every
// component of the customer balance. Rows are only emitted when their own date
// falls inside the requested period; anything earlier is absorbed by the
// brought-forward balance computed by the caller.
async function extendedCustomerStatementRows({ scope, req, customerIds, tenantFeatures }) {
  const rows = [];
  const tenantId = scope.tenantId;
  const ids = [...new Set((customerIds || []).filter(Boolean))];
  if (!tenantId || !ids.length) return rows;
  const bounds = statementPeriodBounds(req);
  const inPeriod = (date) => statementRowInPeriod(date, bounds);
  const money = (value) => Math.round(toMoney(value) * 100) / 100;
  const base = (extra) => ({ reference: "-", details: "-", paymentMethod: "-", ...extra });

  const propertyEnabled = hasFeatureAccess(tenantFeatures, "property_management.landlord")
    || hasFeatureAccess(tenantFeatures, "property_management.agent");
  const rentalsEnabled = hasFeatureAccess(tenantFeatures, "rentals");

  if (propertyEnabled) {
    const [plotSales, plotPayments] = await Promise.all([
      prisma.propertySale.findMany({
        where: { tenantId, buyerId: { in: ids }, status: "active" },
        select: { id: true, saleNo: true, salePrice: true, saleDate: true, createdAt: true, buyer: { select: { name: true } } },
      }),
      prisma.propertySalePayment.findMany({
        where: { tenantId, status: "posted", sale: { buyerId: { in: ids }, status: "active" } },
        select: { id: true, amount: true, paymentDate: true, receiptNo: true, paymentMethod: true, sale: { select: { saleNo: true, buyer: { select: { name: true } } } } },
      }),
    ]);
    for (const sale of plotSales) {
      if (!inPeriod(sale.saleDate || sale.createdAt)) continue;
      rows.push(base({
        id: `property-sale-${sale.id}`,
        date: sale.saleDate || sale.createdAt,
        type: "Property Sale",
        description: `Plot sale ${sale.saleNo} - ${sale.buyer?.name || "Customer"}`,
        debit: money(sale.salePrice),
        credit: 0,
        reference: sale.saleNo,
        details: "Property sale charge",
      }));
    }
    for (const payment of plotPayments) {
      if (!inPeriod(payment.paymentDate)) continue;
      rows.push(base({
        id: `property-payment-${payment.id}`,
        date: payment.paymentDate,
        type: "Property Sale Payment",
        description: `Plot sale payment ${payment.sale?.saleNo} - ${payment.sale?.buyer?.name || "Customer"}`,
        debit: 0,
        credit: money(payment.amount),
        reference: payment.receiptNo || "-",
        details: `Method: ${payment.paymentMethod || "-"}`,
        paymentMethod: payment.paymentMethod || "-",
      }));
    }
  }

  if (rentalsEnabled) {
    const rentalWhere = {
      tenantId,
      customerId: { in: ids },
      OR: [
        {
          status: { not: "cancelled" },
          OR: [
            { isHistoricalReceivable: true },
            { isHistoricalRecord: false, bookingState: { in: ["checked_out", "returned"] } },
          ],
        },
        { status: "cancelled", cancellationChargeAmount: { gt: 0 } },
      ],
    };
    const [rentals, refundRentals] = await Promise.all([
      prisma.rental.findMany({
        where: { ...rentalWhere, balance: { gt: 0 } },
        select: {
          id: true, rentalNo: true, customerId: true, customerName: true, balance: true,
          createdAt: true, hireDate: true, status: true,
          cancellationRefundDue: true, cancellationRefundedAmount: true, cancelledAt: true,
        },
      }),
      prisma.rental.findMany({
        where: { tenantId, customerId: { in: ids }, status: "cancelled", cancellationRefundDue: { gt: 0 } },
        select: {
          id: true, rentalNo: true, customerId: true, customerName: true,
          cancellationRefundDue: true, cancellationRefundedAmount: true, cancelledAt: true, createdAt: true,
        },
      }),
    ]);

    const allRentalIds = [...new Set([...rentals.map((r) => r.id), ...refundRentals.map((r) => r.id)])];
    const [rentalPayments, rentalCreditNotes] = allRentalIds.length ? await Promise.all([
      prisma.rentalPayment.findMany({
        where: { tenantId, rentalId: { in: allRentalIds }, status: "posted" },
        select: { id: true, rentalId: true, kind: true, amount: true, paymentDate: true, receiptNo: true, rentalCreditNoteId: true, rental: { select: { customerId: true, customerName: true, rentalNo: true } } },
      }),
      prisma.rentalCreditNote.findMany({
        where: { tenantId, rentalId: { in: allRentalIds }, OR: [{ appliedAmount: { gt: 0 } }, { status: "issued", refundDue: { gt: 0 } }] },
        select: { id: true, rentalId: true, noteNo: true, amount: true, appliedAmount: true, refundDue: true, refundedAmount: true, status: true, createdAt: true, rental: { select: { customerId: true, customerName: true, rentalNo: true } } },
      }),
    ]) : [[], []];

    const paymentsByRental = new Map();
    for (const payment of rentalPayments) {
      const list = paymentsByRental.get(payment.rentalId) || [];
      list.push(payment);
      paymentsByRental.set(payment.rentalId, list);
    }
    const notesByRental = new Map();
    for (const note of rentalCreditNotes) {
      const list = notesByRental.get(note.rentalId) || [];
      list.push(note);
      notesByRental.set(note.rentalId, list);
    }
    const rentalLabel = (r) => `${r.rentalNo || "Rental"}${r.customerName ? ` - ${r.customerName}` : ""}`;

    // Reconstruct each booking's hire charge so charge minus flows equals the
    // stored outstanding balance mirrored by the receivable calculation.
    for (const rental of rentals) {
      const pays = paymentsByRental.get(rental.id) || [];
      const reducing = pays.filter((p) => RENTAL_BALANCE_REDUCING_KINDS.has(p.kind));
      const increasing = pays.filter((p) => RENTAL_BALANCE_INCREASING_KINDS.has(p.kind));
      const notes = (notesByRental.get(rental.id) || []).filter((n) => toMoney(n.appliedAmount) > 0);
      const reduceTotal = money(reducing.reduce((a, p) => a + toMoney(p.amount), 0));
      const increaseTotal = money(increasing.reduce((a, p) => a + toMoney(p.amount), 0));
      const noteCreditTotal = money(notes.reduce((a, n) => a + toMoney(n.appliedAmount), 0));
      const charge = money(toMoney(rental.balance) + reduceTotal - increaseTotal + noteCreditTotal);
      const chargeDate = rental.createdAt || rental.hireDate;

      if (charge > 0 && inPeriod(chargeDate)) {
        rows.push(base({
          id: `rental-charge-${rental.id}`,
          date: chargeDate,
          type: "Rental Charges",
          description: `Rental booking charges - ${rentalLabel(rental)}`,
          debit: charge,
          credit: 0,
          reference: rental.rentalNo || "-",
          details: "Hire charges, fees and adjustments net of payments and credit notes",
        }));
      }
      for (const payment of reducing) {
        if (!inPeriod(payment.paymentDate)) continue;
        rows.push(base({
          id: `rental-payment-${payment.id}`,
          date: payment.paymentDate,
          type: "Rental Payment",
          description: `Rental payment - ${rentalLabel(rental)}`,
          debit: 0,
          credit: money(payment.amount),
          reference: payment.receiptNo || "-",
          details: `Kind: ${String(payment.kind || "").replaceAll("_", " ")}`,
          paymentMethod: "-",
        }));
      }
      for (const payment of increasing) {
        if (!inPeriod(payment.paymentDate)) continue;
        rows.push(base({
          id: `rental-advance-refund-${payment.id}`,
          date: payment.paymentDate,
          type: "Rental Advance Refund",
          description: `Reservation advance refunded - ${rentalLabel(rental)}`,
          debit: money(payment.amount),
          credit: 0,
          reference: payment.receiptNo || "-",
          details: "Advance refund restored to hire balance",
        }));
      }
      for (const note of notes) {
        if (!inPeriod(note.createdAt)) continue;
        rows.push(base({
          id: `rental-creditnote-${note.id}`,
          date: note.createdAt,
          type: "Rental Credit Note",
          description: `Rental credit note applied - ${rentalLabel(rental)}`,
          debit: 0,
          credit: money(note.appliedAmount),
          reference: note.noteNo || "-",
          details: `Credit note ${note.noteNo || ""} applied to booking`,
        }));
      }
    }

    // Rental credit/refund dues owed back to the customer reduce the balance.
    for (const note of rentalCreditNotes) {
      if (note.status !== "issued" || toMoney(note.refundDue) <= 0 || !inPeriod(note.createdAt)) continue;
      rows.push(base({
        id: `rental-refund-due-${note.id}`,
        date: note.createdAt,
        type: "Rental Credit Due",
        description: `Rental credit refundable - ${note.rental?.rentalNo || "Rental"}${note.rental?.customerName ? ` - ${note.rental.customerName}` : ""}`,
        debit: 0,
        credit: money(note.refundDue),
        reference: note.noteNo || "-",
        details: "Credit note refund due to customer",
      }));
      for (const payment of (paymentsByRental.get(note.rentalId) || []).filter((p) => p.kind === "rental_credit_refund" && p.rentalCreditNoteId === note.id)) {
        if (!inPeriod(payment.paymentDate)) continue;
        rows.push(base({
          id: `rental-refund-paid-${payment.id}`,
          date: payment.paymentDate,
          type: "Rental Credit Refund",
          description: `Rental credit refunded - ${note.rental?.rentalNo || "Rental"}${note.rental?.customerName ? ` - ${note.rental.customerName}` : ""}`,
          debit: money(payment.amount),
          credit: 0,
          reference: payment.receiptNo || "-",
          details: "Refund paid to customer",
        }));
      }
    }

    // Cancellation refund dues on cancelled bookings.
    for (const rental of refundRentals) {
      if (toMoney(rental.cancellationRefundDue) <= 0) continue;
      const cancelledAt = rental.cancelledAt || rental.createdAt;
      if (inPeriod(cancelledAt)) {
        rows.push(base({
          id: `rental-cancel-refund-due-${rental.id}`,
          date: cancelledAt,
          type: "Cancellation Refund Due",
          description: `Cancellation refund due - ${rentalLabel(rental)}`,
          debit: 0,
          credit: money(rental.cancellationRefundDue),
          reference: rental.rentalNo || "-",
          details: "Cancellation refund owed to customer",
        }));
      }
      for (const payment of (paymentsByRental.get(rental.id) || []).filter((p) => p.kind === "rental_cancellation_refund")) {
        if (!inPeriod(payment.paymentDate)) continue;
        rows.push(base({
          id: `rental-cancel-refund-paid-${payment.id}`,
          date: payment.paymentDate,
          type: "Cancellation Refund Paid",
          description: `Cancellation refund paid - ${rentalLabel(rental)}`,
          debit: money(payment.amount),
          credit: 0,
          reference: payment.receiptNo || "-",
          details: "Cancellation refund settled",
        }));
      }
    }
  }

  return rows;
}

// Explicit-mode receipts can hold money that is not yet allocated to an
// invoice, wallet, or account. The balance calculation counts that remainder
// as a customer credit, so the breakdown needs a matching row.
function unappliedCustomerReceiptRows(payments, creditApplications) {
  const appliedByPayment = new Map();
  for (const application of creditApplications || []) {
    if (application.sourceType !== "payment" || !application.sourceId) continue;
    appliedByPayment.set(application.sourceId, toMoney(appliedByPayment.get(application.sourceId)) + toMoney(application.amount));
  }
  const rows = [];
  for (const payment of payments || []) {
    if (payment.allocationMode !== "explicit") continue;
    const allocated = toMoney((payment.allocations || []).reduce((sum, allocation) => sum + toMoney(allocation?.amount), 0));
    const applied = toMoney(appliedByPayment.get(payment.id));
    const unapplied = Math.round((toMoney(payment.amount) - allocated - applied) * 100) / 100;
    if (unapplied <= 0.009) continue;
    rows.push({
      id: `unapplied-receipt-${payment.id}`,
      date: payment.createdAt,
      type: "Unapplied Customer Receipt",
      description: `Unapplied customer receipt - ${payment.customer?.name || "Customer"}`,
      debit: 0,
      credit: unapplied,
      reference: customerPaymentDisplayReference(payment),
      details: "Receipt funds not yet allocated to an invoice, wallet, or account",
      paymentMethod: payment.paymentMethod || "-",
    });
  }
  return rows;
}

// The receivable balance only counts a credit note's remaining usable credit.
// The statement credits the full effective amount, so these rows expose the
// portions moved to the wallet or refunded, keeping the breakdown reconciled.
function creditNoteComponentRows(creditNoteRows, withdrawalsById, inPeriod) {
  const rows = [];
  for (const note of creditNoteRows || []) {
    if (!inPeriod(note.createdAt)) continue;
    const walletAmount = toMoney(note.walletAmount);
    const recordedRefund = toMoney(note.refundAmount);
    const paidRefund = Math.min(recordedRefund, toMoney(withdrawalsById.get(note.refundWithdrawalId)));
    const push = (type, debit, credit, details) => rows.push({
      id: `creditnote-component-${note.id}-${type}`,
      date: note.createdAt,
      type,
      description: `${type} - ${note.customer?.name || "Customer"}`,
      debit,
      credit,
      reference: note.noteNo || "-",
      details,
      paymentMethod: "-",
    });
    if (walletAmount > 0.009) push("Credit Note to Wallet", walletAmount, 0, "Credit note funds moved to customer wallet");
    if (recordedRefund > 0.009) push("Credit Note Refund Recorded", recordedRefund, 0, "Refund recorded against credit note");
    if (paidRefund > 0.009) push("Credit Note Refund Paid", 0, paidRefund, "Refund paid to customer");
  }
  return rows;
}

// Guarantees the statement breakdown ends at the authoritative customer
// balance: broughtForward = snapshotBalance - net(flow rows). Any difference
// between that and the recorded opening-balance rows becomes a transparent
// brought-forward adjustment, so filtered statements open at the right balance
// and the final running balance always equals the ledger balance.
function broughtForwardAdjustment({ transactions, snapshotBalance, fallbackDate, payable = false }) {
  if (!Number.isFinite(Number(snapshotBalance))) return null;
  let flowNet = 0;
  let providedOpening = 0;
  for (const txn of transactions) {
    const net = payable
      ? toMoney(txn.credit) - toMoney(txn.debit)
      : toMoney(txn.debit) - toMoney(txn.credit);
    if (typeof txn.id === "string" && txn.id.startsWith("opening-")) providedOpening += net;
    else flowNet += net;
  }
  const needed = Math.round((toMoney(snapshotBalance) - flowNet) * 100) / 100;
  const adjustment = Math.round((needed - providedOpening) * 100) / 100;
  const row = Math.abs(adjustment) <= 0.009 ? null : {
    id: "balance-brought-forward",
    date: fallbackDate || new Date(),
    type: adjustment > 0
      ? (payable ? "Supplier Balance Brought Forward" : "Balance Brought Forward")
      : (payable ? "Supplier Credit Brought Forward" : "Customer Credit Brought Forward"),
    description: adjustment > 0
      ? (payable ? "Payable balance brought forward from prior activity" : "Balance brought forward from prior activity")
      : (payable ? "Supplier credit brought forward from prior activity" : "Customer credit brought forward from prior activity"),
    debit: payable ? Math.max(0, -adjustment) : Math.max(0, adjustment),
    credit: payable ? Math.max(0, adjustment) : Math.max(0, -adjustment),
    reference: "-",
    details: "Reconciles opening balance and prior-period activity to the current ledger balance",
    paymentMethod: "-",
  };
  return { row, broughtForward: needed, adjustment };
}

// Plot/land purchases settle through PropertyLandPurchase + its payments and
// move supplier.balance, but they are not SupplierPurchase rows. Emit them as
// charge/payment flows so the supplier statement covers every payable component.
async function extendedSupplierStatementRows({ scope, req, supplierIds, tenantFeatures }) {
  const rows = [];
  const tenantId = scope.tenantId;
  const ids = [...new Set((supplierIds || []).filter(Boolean))];
  if (!tenantId) return rows;
  const propertyEnabled = hasFeatureAccess(tenantFeatures, "property_management.landlord")
    || hasFeatureAccess(tenantFeatures, "property_management.agent");
  if (!propertyEnabled) return rows;
  const bounds = statementPeriodBounds(req);
  const inPeriod = (date) => statementRowInPeriod(date, bounds);
  const money = (value) => Math.round(toMoney(value) * 100) / 100;
  // Empty id list means tenant-wide (used by the all-suppliers ledger).
  const supplierFilter = ids.length ? { supplierId: { in: ids } } : {};

  const [landPurchases, landPayments] = await Promise.all([
    prisma.propertyLandPurchase.findMany({
      where: { tenantId, ...supplierFilter },
      select: { id: true, purchaseNo: true, purchaseDate: true, total: true, supplier: { select: { name: true } } },
    }),
    prisma.propertyLandPurchasePayment.findMany({
      where: {
        tenantId,
        status: "posted",
        ...supplierFilter,
        ...(ids.length ? { purchase: { is: { supplierId: { in: ids } } } } : {}),
      },
      select: { id: true, amount: true, paymentDate: true, receiptNo: true, paymentMethod: true, purchase: { select: { purchaseNo: true, supplier: { select: { name: true } } } } },
    }),
  ]);

  for (const purchase of landPurchases) {
    if (!inPeriod(purchase.purchaseDate)) continue;
    rows.push({
      id: `land-purchase-${purchase.id}`,
      date: purchase.purchaseDate,
      type: "Property Land Purchase",
      description: `Plot purchase ${purchase.purchaseNo} - ${purchase.supplier?.name || "Supplier"}`,
      debit: 0,
      credit: money(purchase.total),
      reference: purchase.purchaseNo || "-",
      details: "Property land purchase charge",
      paymentMethod: "-",
    });
  }
  for (const payment of landPayments) {
    if (!inPeriod(payment.paymentDate)) continue;
    rows.push({
      id: `land-payment-${payment.id}`,
      date: payment.paymentDate,
      type: "Property Land Purchase Payment",
      description: `Plot purchase payment ${payment.purchase?.purchaseNo} - ${payment.purchase?.supplier?.name || "Supplier"}`,
      debit: money(payment.amount),
      credit: 0,
      reference: payment.receiptNo || "-",
      details: `Method: ${payment.paymentMethod || "-"}`,
      paymentMethod: payment.paymentMethod || "-",
    });
  }
  return rows;
}

// Money owed to property owners (managed-rent accruals net of management fees,
// minus posted owner payouts) is not a supplier balance, so it never appeared
// in the generic payables reports. Returns one row per owner with a balance.
async function loadOwnerPayableRows(req, scope) {
  const permissions = req.user?.permissions || [];
  const canView = permissions.includes('*') || permissions.includes('canViewPropertyReports') || permissions.includes('canViewPayable');
  if (!canView) return [];
  const tenantFeatures = await getTenantFeatures(scope.tenantId);
  if (!hasFeatureAccess(tenantFeatures, 'property_management.landlord') && !hasFeatureAccess(tenantFeatures, 'property_management.agent')) return [];
  const [charges, payouts] = await Promise.all([
    prisma.rentCharge.findMany({
      where: { tenantId: scope.tenantId, tenancy: { unit: { property: { ownerId: { not: null } } } } },
      select: {
        amount: true, amountPaid: true, managementFeeAmount: true, status: true, dueDate: true,
        tenancy: { select: { unit: { select: { property: { select: { ownerId: true, owner: { select: { name: true } } } } } } } },
      },
    }),
    prisma.propertyOwnerPayout.groupBy({
      by: ['ownerId'],
      where: { tenantId: scope.tenantId, payoutType: 'rent', status: 'posted' },
      _sum: { amount: true },
    }),
  ]);
  const paidByOwner = new Map(payouts.map((row) => [row.ownerId, toMoney(row._sum?.amount)]));
  const accruedByOwner = new Map();
  const earliestByOwner = new Map();
  const ownerNameById = new Map();
  for (const charge of charges) {
    const property = charge.tenancy?.unit?.property;
    const ownerId = property?.ownerId;
    if (!ownerId) continue;
    ownerNameById.set(ownerId, property.owner?.name || 'Property owner');
    const amount = toMoney(charge.amount);
    const paid = toMoney(charge.amountPaid);
    const fee = toMoney(charge.managementFeeAmount);
    const accrued = charge.status === 'written_off'
      ? toMoney(paid - (amount > 0 ? fee * paid / amount : 0))
      : toMoney(amount - fee);
    accruedByOwner.set(ownerId, toMoney((accruedByOwner.get(ownerId) || 0) + accrued));
    const due = charge.dueDate ? new Date(charge.dueDate) : null;
    if (due && !Number.isNaN(due.getTime())) {
      const current = earliestByOwner.get(ownerId);
      if (!current || due < current) earliestByOwner.set(ownerId, due);
    }
  }
  const rows = [];
  for (const [ownerId, accrued] of accruedByOwner) {
    const balance = toMoney(accrued - (paidByOwner.get(ownerId) || 0));
    if (Math.abs(balance) <= 0.01) continue;
    rows.push({
      id: `owner-payable-${ownerId}`,
      ownerId,
      party: ownerNameById.get(ownerId) || 'Property owner',
      type: 'Landlord Payable',
      reference: 'Rent accrual',
      date: earliestByOwner.get(ownerId) || null,
      dueDate: earliestByOwner.get(ownerId) || null,
      total: accrued,
      paid: paidByOwner.get(ownerId) || 0,
      balance,
    });
  }
  return rows;
}

// Owner payouts and plot-supplier payments live outside `supplierPayment`, so
// the generic payment-history report missed them for property businesses.
async function loadModulePayablePaymentRows(req, scope, dateRange = null) {
  const permissions = req.user?.permissions || [];
  const canView = permissions.includes('*') || permissions.includes('canViewPropertyReports') || permissions.includes('canViewPayable');
  if (!canView) return [];
  const tenantFeatures = await getTenantFeatures(scope.tenantId);
  if (!hasFeatureAccess(tenantFeatures, 'property_management.landlord') && !hasFeatureAccess(tenantFeatures, 'property_management.agent')) return [];
  const range = dateRange && Object.keys(dateRange).length ? dateRange : {};
  const paymentDateRange = (field) => Object.keys(range).length ? { [field]: range } : {};
  const [ownerPayouts, landPayments] = await Promise.all([
    prisma.propertyOwnerPayout.findMany({
      where: { tenantId: scope.tenantId, ...paymentDateRange('payoutDate') },
      include: { owner: { select: { name: true } }, cashAccount: { select: { name: true, type: true } } },
      orderBy: { payoutDate: 'desc' },
    }),
    prisma.propertyLandPurchasePayment.findMany({
      where: { tenantId: scope.tenantId, status: 'posted', ...paymentDateRange('paymentDate') },
      include: { supplier: { select: { name: true } }, purchase: { select: { purchaseNo: true } }, cashAccount: { select: { name: true, type: true } } },
      orderBy: { paymentDate: 'desc' },
    }),
  ]);
  return [
    ...ownerPayouts.map((payout) => ({
      createdAt: payout.payoutDate,
      supplier: payout.owner?.name || 'Property owner',
      bill: '—',
      amount: toMoney(payout.amount),
      paymentMethod: payout.cashAccount?.type || 'bank',
      mobileProvider: null,
      phoneNumber: null,
      transactionId: null,
      reference: payout.reference || null,
      accountName: payout.cashAccount?.name || null,
      accountType: payout.cashAccount?.type || null,
      accountNumber: null,
      bankName: null,
      accountHolder: null,
      bankBranch: null,
    })),
    ...landPayments.map((payment) => ({
      createdAt: payment.paymentDate,
      supplier: payment.supplier?.name || payment.purchase?.supplier?.name || 'Supplier',
      bill: payment.purchase?.purchaseNo || '—',
      amount: toMoney(payment.amount),
      paymentMethod: payment.paymentMethod || 'cash',
      mobileProvider: null,
      phoneNumber: null,
      transactionId: payment.transactionRef || null,
      reference: payment.receiptNo || payment.reference || null,
      accountName: payment.cashAccount?.name || null,
      accountType: payment.cashAccount?.type || null,
      accountNumber: null,
      bankName: null,
      accountHolder: null,
      bankBranch: null,
    })),
  ];
}

// Start-of-business-day bound honoring tenant trading hours.
function reportStartOfDay(req, value) {
  const bd = req.businessDayRange;
  if (value && REPORT_DATE_ONLY.test(String(value)) && bd?.from) return bd.from;
  return value ? new Date(value) : null;
}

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

function saleItemProductRevenue(item) {
  const productRevenue = Number(item?.productRevenue || 0);
  const serviceRevenue = Number(item?.serviceRevenue || 0);
  if (productRevenue > 0 || serviceRevenue > 0) return toMoney(productRevenue);
  return toMoney(item?.total || 0);
}

function saleItemServiceRevenue(item) {
  return toMoney(item?.serviceRevenue || 0);
}

function saleProductRevenue(sale) {
  return toMoney((sale?.items || []).reduce((sum, item) => sum + saleItemProductRevenue(item), 0));
}

function saleServiceRevenue(sale) {
  return toMoney((sale?.items || []).reduce((sum, item) => sum + saleItemServiceRevenue(item), 0));
}

function saleNetRevenue(sale) {
  const total = Number(sale?.total || 0);
  const tax = Number(sale?.tax || 0);
  return Math.max(0, total - tax);
}

function aggregateNetRevenue(aggregate) {
  const total = Number(aggregate?._sum?.total || 0);
  const tax = Number(aggregate?._sum?.tax || 0);
  return Math.max(0, total - tax);
}

function saleItemProfit(item) {
  return saleItemProductRevenue(item) + saleItemServiceRevenue(item) - saleLineCogs(item);
}

function allocatedAmount(amount, portion, total) {
  const value = Number(amount || 0);
  const denominator = Number(total || 0);
  if (!denominator || !portion) return 0;
  return toMoney(value * Math.min(1, Math.max(0, Number(portion) / denominator)));
}

function cappedPaymentAllocations(byMethod = {}, totalPaid = 0, invoicePaid = 0) {
  const entries = Object.entries(byMethod).filter(([, amount]) => Number(amount) > 0);
  const cappedTotal = Math.min(Number(totalPaid || 0), Number(invoicePaid || 0));
  if (!entries.length || cappedTotal <= 0) return {};
  let allocated = 0;
  return Object.fromEntries(entries.map(([method, amount], index) => {
    const value = index === entries.length - 1
      ? toMoney(cappedTotal - allocated)
      : allocatedAmount(amount, cappedTotal, totalPaid);
    allocated += value;
    return [method, value];
  }));
}

function returnedInventoryCost(returnItems = [], saleItems = []) {
  const costsByProduct = new Map();
  for (const item of saleItems) {
    const factor = Number(item.conversionFactor || 1);
    const baseQuantity = Number(item.quantity || 0) * (Number.isFinite(factor) && factor > 0 ? factor : 1);
    if (baseQuantity <= 0) continue;
    const current = costsByProduct.get(item.productId) || { cost: 0, quantity: 0 };
    current.cost += saleLineCogs(item);
    current.quantity += baseQuantity;
    costsByProduct.set(item.productId, current);
  }

  return toMoney(returnItems.reduce((sum, item) => {
    const source = costsByProduct.get(item.productId);
    if (!source?.quantity) return sum;
    return sum + (source.cost / source.quantity) * Number(item.quantity || 0);
  }, 0));
}

function returnedTaxAmount(returnValue, sale) {
  const taxableSales = Math.max(0, Number(sale?.subtotal || 0) - Number(sale?.discount || 0) - Number(sale?.cashDiscount || 0));
  if (!taxableSales || !Number(sale?.tax || 0)) return 0;
  return allocatedAmount(sale.tax, returnValue, taxableSales);
}

function saleStatus(sale) {
  return sale.status || sale.paymentStatus || "Completed";
}

function normalizedPaymentMethod(value) {
  const raw = String(value || "").trim();
  if (!raw) return "cash";
  const method = raw.toLowerCase().replace(/[\s-]+/g, "_");
  if (method === "all") return "all";
  if (["mobile_money", "mobilemoney", "momo", "mtn", "mtn_momo", "airtel", "airtel_money"].includes(method)) return "mobile_money";
  if (["bank_transfer", "banktransfer", "wire_transfer", "bank", "cheque", "check"].includes(method)) return "bank";
  if (["card", "debit_card", "credit_card"].includes(method)) return "card";
  if (method === "safe") return "safe";
  if (method === "credit" || method === "on_credit") return "credit";
  if (["accrual", "non_cash", "noncash", "payable", "unpaid", "waiter_due"].includes(method)) return "accrual";
  return "cash";
}

function isUnpaidWaiterSale(sale) {
  return String(sale?.paymentMethod || "").toLowerCase() === "waiter_due";
}

function paymentAccountLabel(method) {
  const normalized = normalizedPaymentMethod(method);
  if (normalized === "mobile_money") return "Mobile Money";
  if (normalized === "bank") return "Bank";
  if (normalized === "card") return "Card Payments";
  if (normalized === "credit") return "Accounts Receivable";
  return "Cash";
}

function userLabel(user) {
  return [user?.fname, user?.lname].filter(Boolean).join(" ") || user?.email || "Unknown";
}

function saleCogsForItems(items = []) {
  return items.reduce((sum, item) => sum + saleLineCogs(item), 0);
}

function addPaymentBreakdown(target, method, amount) {
  const key = normalizedPaymentMethod(method);
  target[key] = (target[key] || 0) + Number(amount || 0);
}

function addMoneyBreakdown(target, key, amount) {
  const label = key || "Uncategorized";
  target[label] = (target[label] || 0) + Number(amount || 0);
}

function expenseReportRow(expense) {
  const amount = Number(expense?.amount || 0);
  const method = normalizedPaymentMethod(expense?.paymentMethod);
  return {
    id: expense?.id,
    kind: "expense",
    source: expense?.source || "expense",
    journalEntryId: expense?.journalEntryId || null,
    cashImpact: expense?.cashImpact !== false && method === "cash",
    date: expense?.date || expense?.createdAt,
    reference: expense?.reference || expense?.id,
    category: expense?.category || "Uncategorized",
    description: expense?.description || expense?.category || "Expense",
    paymentMethod: method,
    account: expense?.cashAccount?.name || "",
    accountType: expense?.cashAccount?.type || method,
    branch: expense?.branch?.name || "",
    staff: userLabel(expense?.User),
    staffId: expense?.User?.id || null,
    amount,
    debit: 0,
    credit: amount,
    cashAmount: expense?.cashImpact !== false && method === "cash" ? amount : 0,
    creditAmount: amount,
  };
}



async function journalExpenseRows(scope, dateWhere, { userId = null, requestedMethod = null } = {}) {
  const rows = await loadJournalExpenseRows(prisma, scope, dateWhere, { userId });
  return rows.filter((row) => paymentMethodMatches(row.paymentMethod, requestedMethod));
}

// Revenue and cost of sales recognized through journal entries rather than the
// sales tables (property rent, equipment rentals, fuel meter sales, land/plot
// sales, manual journals, etc.) so the shared P&L serves every business type.
// Source types already represented as direct rows are excluded to avoid double
// counting; reversal entries resolve to their original's source type.
const JOURNAL_REVENUE_DIRECT_SOURCE_TYPES = new Set(['POS_SALE', 'RECEIVABLE_SALE', 'SCHOOL_FEE', 'SCHOOL_FEE_PAYMENT', 'SCHOOL_FEE_WAIVER', 'FUEL_CUSTOMER_INVOICE']);
const JOURNAL_RETURN_SOURCE_TYPES = new Set(['POS_SALE_RETURN', 'RECEIVABLE_CREDIT_NOTE']);
const isRevenueAccount = (account) => ['revenue', 'revenues', 'income'].includes(String(account?.type || '').toLowerCase());

async function loadJournalOperatingRows(scope, dateWhere) {
  const entries = await prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      ...(dateWhere && Object.keys(dateWhere).length ? { date: dateWhere } : {}),
      AND: [postedJournalWhere, ...(scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [])],
      lines: { some: { OR: [
        { account: { type: { in: ['revenue', 'revenues', 'income'] } } },
        { account: { subType: 'cost_of_sales' } },
        { account: { name: { contains: 'cost of', mode: 'insensitive' } } },
      ] } },
    },
    include: {
      user: { select: { id: true, fname: true, lname: true, email: true } },
      branch: { select: { id: true, name: true } },
      lines: { include: { account: { select: { id: true, code: true, name: true, type: true, subType: true, description: true } } } },
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  if (!entries.length) return { revenueRows: [], cogsRows: [] };

  const reversalOfIds = [...new Set(entries.map((entry) => entry.reversalOfId).filter(Boolean))];
  const originals = reversalOfIds.length
    ? await prisma.journalEntry.findMany({ where: { tenantId: scope.tenantId, id: { in: reversalOfIds } }, select: { id: true, sourceType: true, sourceId: true } })
    : [];
  const originalById = new Map(originals.map((original) => [original.id, original]));
  const effectiveSource = (entry) => {
    const original = entry.reversalOfId ? originalById.get(entry.reversalOfId) : null;
    return { sourceType: original?.sourceType ?? entry.sourceType, sourceId: original?.sourceId ?? entry.sourceId };
  };

  // Returns reduce revenue/COGS through journal lines. POS returns need the
  // debit kept unless the whole sale dropped out of the revenue rows
  // (cancelled/refunded). Credit notes linked to a sale record are already netted
  // inside the receivable-sales view, so their journal lines are skipped; only
  // standalone notes (no saleId) adjust revenue here.
  const skippedReturnSources = new Set();
  const returnEntries = entries.filter((entry) => JOURNAL_RETURN_SOURCE_TYPES.has(effectiveSource(entry).sourceType));
  const posReturnIds = [...new Set(returnEntries.filter((entry) => effectiveSource(entry).sourceType === 'POS_SALE_RETURN').map((entry) => effectiveSource(entry).sourceId).filter(Boolean))];
  const creditNoteIds = [...new Set(returnEntries.filter((entry) => effectiveSource(entry).sourceType === 'RECEIVABLE_CREDIT_NOTE').map((entry) => effectiveSource(entry).sourceId).filter(Boolean))];
  if (posReturnIds.length) {
    const returns = await prisma.saleReturn.findMany({ where: { tenantId: scope.tenantId, id: { in: posReturnIds }, saleId: { not: null } }, select: { id: true, saleId: true } });
    const saleIds = [...new Set(returns.map((row) => row.saleId))];
    const deadSales = saleIds.length ? new Set((await prisma.sale.findMany({ where: { tenantId: scope.tenantId, id: { in: saleIds }, status: { in: ['cancelled', 'refunded'] } }, select: { id: true } })).map((row) => row.id)) : new Set();
    for (const row of returns) if (deadSales.has(row.saleId)) skippedReturnSources.add(row.id);
  }
  if (creditNoteIds.length) {
    const notes = await prisma.creditNote.findMany({ where: { tenantId: scope.tenantId, id: { in: creditNoteIds } }, select: { id: true, saleId: true } });
    for (const row of notes) if (row.saleId) skippedReturnSources.add(row.id);
  }

  const revenueRows = [];
  const cogsRows = [];
  const fuelMeterEntries = [];
  const baseRow = (entry, line, amount, type, account) => ({
    id: `${type === 'Cost of Goods Sold' ? 'journal-cogs' : 'journal-revenue'}-${entry.id}-${line.id}`,
    sourceId: entry.sourceId || entry.id,
    journalEntryId: entry.id,
    date: entry.date || entry.createdAt,
    type,
    account,
    description: line.description || entry.description || account,
    reference: entry.reference || entry.entryNo,
    customer: '',
    branch: branchLabel(entry),
    staff: userLabel(entry.user || entry.User),
    paymentMethod: 'accrual',
    debit: amount,
    credit: amount,
    amount,
    grossAmount: type === 'Cost of Goods Sold' ? 0 : amount,
    revenue: type === 'Cost of Goods Sold' ? 0 : amount,
    productRevenue: 0,
    serviceRevenue: type === 'Cost of Goods Sold' ? 0 : amount,
    tax: 0,
    discount: 0,
    cogs: 0,
    grossProfit: type === 'Cost of Goods Sold' ? 0 : amount,
    itemCount: 0,
    status: entry.status === 'reversed' ? 'Reversed' : 'Posted',
    details: `${account}${entry.description ? ` - ${entry.description}` : ''}`,
    items: [],
  });

  for (const entry of entries) {
    const { sourceType, sourceId } = effectiveSource(entry);
    if (sourceType && JOURNAL_REVENUE_DIRECT_SOURCE_TYPES.has(sourceType)) continue;
    if (JOURNAL_RETURN_SOURCE_TYPES.has(sourceType) && sourceId && skippedReturnSources.has(sourceId)) continue;
    let meterRevenue = 0;
    for (const line of entry.lines) {
      if (isRevenueAccount(line.account)) {
        const amount = toMoney(Number(line.credit || 0) - Number(line.debit || 0));
        if (!amount) continue;
        if (sourceType === 'FUEL_METER_SALE') { meterRevenue = toMoney(meterRevenue + amount); continue; }
        revenueRows.push(baseRow(entry, line, amount, 'Journal Revenue', line.account.name));
      } else if (isCostOfSalesAccount(line.account)) {
        const amount = toMoney(Number(line.debit || 0) - Number(line.credit || 0));
        if (!amount) continue;
        cogsRows.push(baseRow(entry, line, amount, 'Cost of Goods Sold', line.account.name));
      }
    }
    if (meterRevenue) fuelMeterEntries.push({ entry, sourceId, revenue: meterRevenue });
  }

  // Fuel meter journals recognize the full pump volume as revenue, but fuel
  // sold on credit invoices is already a direct revenue row. Consolidate each
  // shift to its unticketed (walk-in) fuel revenue only.
  if (fuelMeterEntries.length) {
    const readingIds = [...new Set(fuelMeterEntries.map((item) => item.sourceId).filter(Boolean))];
    const readings = readingIds.length
      ? await prisma.fuelMeterReading.findMany({ where: { tenantId: scope.tenantId, id: { in: readingIds } }, select: { id: true, shiftId: true } })
      : [];
    const shiftIdByReading = new Map(readings.map((row) => [row.id, row.shiftId]));
    const shiftIds = [...new Set([...shiftIdByReading.values()].filter(Boolean))];
    const [shifts, fuelSales] = await Promise.all([
      shiftIds.length ? prisma.fuelShiftReport.findMany({ where: { tenantId: scope.tenantId, id: { in: shiftIds } }, select: { id: true, shiftNo: true } }) : [],
      shiftIds.length ? prisma.fuelSale.findMany({ where: { tenantId: scope.tenantId, shiftId: { in: shiftIds } }, select: { shiftId: true, sale: { select: { total: true, status: true } } } }) : [],
    ]);
    const shiftNoById = new Map(shifts.map((row) => [row.id, row.shiftNo]));
    const ticketedByShift = new Map();
    for (const row of fuelSales) {
      if (row.sale?.status === 'completed') ticketedByShift.set(row.shiftId, toMoney((ticketedByShift.get(row.shiftId) || 0) + Number(row.sale.total || 0)));
    }
    const groups = new Map();
    for (const item of fuelMeterEntries) {
      const shiftId = item.sourceId ? shiftIdByReading.get(item.sourceId) : null;
      const key = shiftId || `entry:${item.entry.id}`;
      if (!groups.has(key)) groups.set(key, { shiftId, items: [] });
      groups.get(key).items.push(item);
    }
    for (const group of groups.values()) {
      const meterTotal = toMoney(group.items.reduce((sum, item) => sum + item.revenue, 0));
      const unticketed = Math.max(0, toMoney(meterTotal - (group.shiftId ? (ticketedByShift.get(group.shiftId) || 0) : 0)));
      if (!unticketed) continue;
      const last = group.items[group.items.length - 1].entry;
      const shiftNo = group.shiftId ? shiftNoById.get(group.shiftId) : null;
      const account = 'Fuel Sales Revenue';
      revenueRows.push({
        id: `journal-revenue-fuel-${group.shiftId || last.id}`,
        sourceId: last.sourceId || last.id,
        journalEntryId: last.id,
        date: last.date || last.createdAt,
        type: 'Journal Revenue',
        account,
        description: `Fuel sales (unticketed)${shiftNo ? ` - shift ${shiftNo}` : ''}`,
        reference: shiftNo || last.reference || last.entryNo,
        customer: '',
        branch: branchLabel(last),
        staff: userLabel(last.user || last.User),
        paymentMethod: 'accrual',
        debit: unticketed,
        credit: unticketed,
        amount: unticketed,
        grossAmount: unticketed,
        revenue: unticketed,
        productRevenue: 0,
        serviceRevenue: unticketed,
        tax: 0,
        discount: 0,
        cogs: 0,
        grossProfit: unticketed,
        itemCount: 0,
        status: last.status === 'reversed' ? 'Reversed' : 'Posted',
        details: `${account}${shiftNo ? ` - shift ${shiftNo}` : ''}`,
        items: [],
      });
    }
  }

  return { revenueRows, cogsRows };
}

function paymentMethodMatches(value, requestedMethod) {
  if (!requestedMethod || requestedMethod === "all") return true;
  return normalizedPaymentMethod(value) === requestedMethod;
}

function staffSalesValues(method, amount) {
  const value = Number(amount || 0);
  if (!value) return {};
  if (method === "cash") return { cashSales: value };
  if (method === "credit") return { creditSales: value };
  if (method === "mobile_money") return { mobileMoneySales: value };
  if (method === "bank") return { bankSales: value };
  if (method === "card") return { cardSales: value };
  return {};
}

function sourceReference(record, fallback = "") {
  const value = record?.receiptNo || record?.refNo || record?.reference || record?.transactionId || record?.entryNo || fallback || record?.id;
  return value ? String(value) : "";
}

function shortReference(record) {
  const ref = sourceReference(record);
  return ref || (record?.id ? String(record.id).slice(0, 8) : "");
}

function branchLabel(record) {
  return record?.branch?.name || record?.branchName || "Unassigned";
}

function sumFinancialRows(rows, key = "amount") {
  return toMoney((rows || []).reduce((sum, row) => sum + Number(row?.[key] || 0), 0));
}

function sortFinancialRows(rows, direction = "desc") {
  return [...(rows || [])].sort((a, b) => {
    const left = new Date(a?.date || a?.createdAt || 0).getTime();
    const right = new Date(b?.date || b?.createdAt || 0).getTime();
    return direction === "asc" ? left - right : right - left;
  });
}

function withRunningBalance(rows, openingBalance = 0) {
  let running = Number(openingBalance || 0);
  return sortFinancialRows(rows, "asc").map((row) => {
    running = toMoney(running + Number(row?.debit || 0) - Number(row?.credit || 0));
    return { ...row, balance: running };
  });
}

function compactSaleItems(items = []) {
  return (items || []).map((item) => ({
    product: item?.product?.name || item?.customName || "Unknown item",
    sku: item?.product?.sku || "",
    quantity: Number(item?.quantity || 0),
    price: Number(item?.price || 0),
    cost: Number(item?.cost ?? item?.product?.cost ?? 0),
    total: Number(item?.total || 0),
    productRevenue: saleItemProductRevenue(item),
    serviceRevenue: saleItemServiceRevenue(item),
    cogs: toMoney(saleLineCogs(item)),
    grossProfit: toMoney(saleItemProfit(item)),
  }));
}

function saleDiscountAmount(sale) {
  return toMoney(Number(sale?.discount || 0) + Number(sale?.cashDiscount || 0));
}

function financialSaleRow(sale, sourceType = "Sale") {
  const grossAmount = toMoney(sale?.total || 0);
  const tax = toMoney(sale?.tax || 0);
  const revenue = toMoney(saleNetRevenue(sale));
  const productRevenue = saleProductRevenue(sale);
  const serviceRevenue = saleServiceRevenue(sale);
  const cogs = toMoney(saleCogs(sale));
  const discount = saleDiscountAmount(sale);
  const items = compactSaleItems(sale?.items || []);
  const method = normalizedPaymentMethod(sale?.paymentMethod || (sourceType === "Credit Sale" ? "credit" : "cash"));
  const customer = sale?.customer?.name || sale?.customerName || (sourceType === "Credit Sale" ? "Unknown customer" : "Walk-in");
  return {
    id: `${sourceType.toLowerCase().replace(/\s+/g, "-")}-${sale?.id || sourceReference(sale)}`,
    sourceId: sale?.id,
    date: sale?.createdAt,
    type: sourceType,
    account: sourceType === "Credit Sale" ? "Accounts Receivable" : paymentAccountLabel(method),
    description: `${sourceType} ${sourceReference(sale)}`,
    reference: sourceReference(sale),
    customer,
    staff: userLabel(sale?.user || sale?.User),
    branch: branchLabel(sale),
    paymentMethod: method,
    debit: grossAmount,
    credit: revenue,
    amount: revenue,
    grossAmount,
    revenue,
    productRevenue,
    serviceRevenue,
    tax,
    discount,
    cogs,
    grossProfit: toMoney(revenue - cogs),
    itemCount: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    status: saleStatus(sale),
    details: `${items.length} line(s); gross ${grossAmount}, product revenue ${productRevenue}, service revenue ${serviceRevenue}, tax ${tax}, discount ${discount}, COGS ${cogs}`,
    items,
  };
}

function financialCogsRow(sale, sourceType = "Sale") {
  const base = financialSaleRow(sale, sourceType);
  return { ...base, id: `cogs-${base.sourceId || base.reference}`, type: "Cost of Goods Sold", account: "Cost of Goods Sold", description: `COGS for ${sourceType.toLowerCase()} ${base.reference}`, debit: base.cogs, credit: 0, amount: base.cogs, details: `Inventory cost issued for ${base.itemCount} unit(s) on ${base.reference}` };
}

function financialTaxRow(sale, sourceType = "Sale") {
  const base = financialSaleRow(sale, sourceType);
  if (!base.tax) return null;
  return { ...base, id: `tax-${base.sourceId || base.reference}`, type: "Sales Tax", account: "Tax Payable", description: `Tax collected on ${sourceType.toLowerCase()} ${base.reference}`, debit: 0, credit: base.tax, amount: base.tax, details: `Tax component from gross sale ${base.grossAmount}; revenue excludes tax.` };
}

function financialDiscountRow(sale, sourceType = "Sale") {
  const base = financialSaleRow(sale, sourceType);
  if (!base.discount) return null;
  return { ...base, id: `discount-${base.sourceId || base.reference}`, type: "Sales Discount", account: "Sales Discounts", description: `Discount on ${sourceType.toLowerCase()} ${base.reference}`, debit: base.discount, credit: 0, amount: base.discount, details: "Discount was applied before the net revenue figure for this sale." };
}
function financialExpenseDetailRow(expense) {
  const amount = toMoney(expense?.amount || 0);
  const isJournal = expense?.source === "journal" || String(expense?.id || "").startsWith("journal-expense-");
  const method = normalizedPaymentMethod(expense?.paymentMethod || expense?.cashAccount?.type || "cash");
  return {
    id: expense?.id,
    sourceId: expense?.journalEntryId || expense?.id,
    date: expense?.date || expense?.createdAt,
    type: isJournal ? "Journal Expense" : "Expense",
    account: expense?.category || "Operating Expense",
    description: expense?.description || expense?.category || "Expense",
    reference: sourceReference(expense, expense?.journalEntryId),
    branch: branchLabel(expense),
    staff: userLabel(expense?.User || expense?.user),
    paymentMethod: method,
    debit: amount,
    credit: 0,
    amount,
    status: expense?.status || "Posted",
    details: `${isJournal ? "Accounting journal" : "Expense"} paid through ${expense?.cashAccount?.name || paymentAccountLabel(method)}`,
  };
}

function financialCustomerPaymentRow(payment) {
  const amount = customerReceivablePaymentAmount(payment);
  return {
    id: `customer-payment-${payment?.id}`,
    sourceId: payment?.id,
    date: payment?.createdAt,
    type: "Customer Payment",
    account: "Accounts Receivable",
    description: `Customer payment - ${payment?.customer?.name || "Customer"}`,
    reference: payment?.sale?.receiptNo || customerPaymentDisplayReference(payment),
    customer: payment?.customer?.name || "Unknown customer",
    branch: branchLabel(payment),
    staff: payment?.staff || "",
    paymentMethod: normalizedPaymentMethod(payment?.paymentMethod),
    mobileProvider: payment?.mobileProvider || null,
    phoneNumber: payment?.phoneNumber || null,
    transactionId: payment?.transactionId || null,
    debit: amount,
    credit: amount,
    amount,
    status: "Received",
    details: [
      payment?.sale?.receiptNo ? `Applied to ${payment.sale.receiptNo}` : (payment?.notes || "Customer balance reduction"),
      payment?.mobileProvider ? `Provider: ${payment.mobileProvider}` : null,
      payment?.phoneNumber ? `Mobile number: ${payment.phoneNumber}` : null,
      payment?.transactionId ? `Transaction ID: ${payment.transactionId}` : null,
    ].filter(Boolean).join(" · "),
  };
}

function financialWalletDepositRow(payment) {
  const amount = customerWalletDepositAmount(payment);
  return {
    id: `wallet-deposit-${payment?.id}`,
    sourceId: payment?.id,
    date: payment?.createdAt,
    type: 'Customer Wallet Deposit',
    account: 'Customer Wallet Liability',
    description: `Wallet deposit - ${payment?.customer?.name || 'Customer'}`,
    reference: customerPaymentDisplayReference(payment),
    customer: payment?.customer?.name || 'Unknown customer',
    branch: branchLabel(payment),
    staff: payment?.staff || '',
    paymentMethod: normalizedPaymentMethod(payment?.paymentMethod),
    amount,
    status: 'Received',
    details: [payment?.notes || 'Customer funds deposited to wallet', payment?.mobileProvider ? `Provider: ${payment.mobileProvider}` : null, payment?.transactionId ? `Transaction ID: ${payment.transactionId}` : null].filter(Boolean).join(' · '),
  };
}

function financialSupplierPaymentRow(payment) {
  const amount = toMoney(payment?.amount || 0);
  return {
    id: `supplier-payment-${payment?.id}`,
    sourceId: payment?.id,
    date: payment?.createdAt,
    type: "Supplier Payment",
    account: "Accounts Payable",
    description: `Supplier payment - ${payment?.supplier?.name || "Supplier"}`,
    reference: sourceReference(payment, payment?.purchase?.refNo),
    supplier: payment?.supplier?.name || "Unknown supplier",
    branch: branchLabel(payment),
    paymentMethod: normalizedPaymentMethod(payment?.paymentMethod),
    debit: amount,
    credit: amount,
    amount,
    status: "Paid",
    details: payment?.purchase?.refNo ? `Applied to ${payment.purchase.refNo}` : (payment?.notes || "Supplier balance reduction"),
  };
}

function financialTaxPaymentRow(payment) {
  const amount = toMoney(payment?.amount || 0);
  return {
    id: `tax-payment-${payment?.id}`,
    sourceId: payment?.id,
    date: payment?.dateOfPayment || payment?.createdAt,
    type: "Tax Payment",
    account: "Tax Payable",
    description: payment?.prn ? `Tax payment PRN ${payment.prn}` : "Tax payment",
    reference: payment?.prn || shortReference(payment),
    branch: branchLabel(payment),
    paymentMethod: normalizedPaymentMethod(payment?.paymentMethod),
    debit: amount,
    credit: 0,
    amount,
    status: "Paid",
    details: [payment?.periodFrom && payment?.periodTo ? `Period ${payment.periodFrom.toISOString().slice(0, 10)} to ${payment.periodTo.toISOString().slice(0, 10)}` : null, payment?.currency ? `Currency ${payment.currency}` : null].filter(Boolean).join(", "),
  };
}

function financialCashMovementRow(movement, isWalletDeposit = false, isWalletWithdrawal = false) {
  const amount = toMoney(movement?.amount || 0);
  const rawType = String(movement?.type || "income").toLowerCase();
  const direction = cashMovementDirection(rawType);
  const isIn = direction === "in" || direction === "transfer-in";
  return {
    id: `cash-${movement?.id}`,
    sourceId: movement?.id,
    date: movement?.createdAt,
    type: direction === "transfer-in" ? "Transfer In" : direction === "transfer-out" ? "Transfer Out" : isWalletDeposit ? "Customer Wallet Deposit" : isWalletWithdrawal ? "Customer Wallet Withdrawal" : isIn ? "Cash Inflow" : "Cash Outflow",
    account: movement?.account?.name || paymentAccountLabel(movement?.account?.type || rawType),
    accountType: movement?.account?.type || "cash",
    description: movement?.description || rawType,
    reference: movement?.reference || shortReference(movement),
    staff: userLabel(movement?.User),
    branch: branchLabel(movement?.account),
    paymentMethod: normalizedPaymentMethod(movement?.account?.type || rawType),
    debit: isIn ? amount : 0,
    credit: isIn ? 0 : amount,
    amount,
    balance: toMoney(movement?.balanceAfter || 0),
    direction,
    rawType,
    walletDeposit: isWalletDeposit,
    walletWithdrawal: isWalletWithdrawal,
    status: "Cleared",
    details: `${movement?.account?.type || "cash"} account movement; after balance ${toMoney(movement?.balanceAfter || 0)}`,
  };
}

function financialBalanceRow(entity, { type, account, amount, debitSide = true, description }) {
  const value = toMoney(amount);
  return {
    id: `${type}-${entity?.id || account}`,
    sourceId: entity?.id,
    date: entity?.updatedAt || entity?.createdAt || new Date(),
    type,
    account,
    description: description || entity?.name || account,
    reference: entity?.sku || entity?.phone || entity?.accountNumber || shortReference(entity),
    customer: type === "Customer Balance" ? entity?.name : undefined,
    supplier: type === "Supplier Balance" ? entity?.name : undefined,
    branch: branchLabel(entity),
    paymentMethod: entity?.type || undefined,
    debit: debitSide ? Math.max(0, value) : 0,
    credit: debitSide ? 0 : Math.max(0, value),
    amount: Math.abs(value),
    balance: value,
    details: entity?.openingBalance ? `Opening balance ${toMoney(entity.openingBalance)}` : (entity?.description || "Current balance snapshot"),
  };
}

function financialInventoryBalanceRow(product) {
  const quantity = Number(product?.quantity || 0);
  const unitCost = Number(product?.cost || 0);
  const amount = toMoney(quantity * unitCost);
  return {
    id: `inventory-${product?.id}`,
    sourceId: product?.id,
    date: product?.updatedAt || product?.createdAt,
    type: "Inventory Balance",
    account: "Inventory",
    description: product?.name || "Inventory item",
    reference: product?.sku || product?.barcode || shortReference(product),
    branch: branchLabel(product),
    debit: amount,
    credit: 0,
    amount,
    balance: amount,
    quantity,
    unitCost,
    details: `Qty ${quantity} x cost ${toMoney(unitCost)}`,
  };
}
async function loadFinancialReportData(req, scope, createdAtRange = null) {
  const dateRange = createdAtRange !== null ? createdAtRange : dateRangeFromQuery(req);
  const createdWhere = dateRange && Object.keys(dateRange).length ? { createdAt: dateRange } : {};
  const saleWhere = scopedWhere(scope, { ...createdWhere, ...saleVisibilityFilter(req), status: { notIn: ["cancelled", "refunded"] }, paymentMethod: { not: "waiter_due" } });
  const expenseWhere = scopedExpenseWhere(scope, expenseDateWhere(dateRange || {}));
  const journalDateWhere = dateRange && Object.keys(dateRange).length ? dateRange : {};
  const taxWhere = scopedWhere(scope, dateRange && Object.keys(dateRange).length ? { dateOfPayment: dateRange } : {});

  const feeFrom = dateRange?.gte || dateRange?.gt || null;
  const feeTo = dateRange?.lte || dateRange?.lt || null;
  const tenantFeatures = await getTenantFeatures(scope.tenantId);
  const canViewModuleRevenue = canViewOperationalRevenue(tenantFeatures, req.user?.permissions || [], hasFeatureAccess);
  const [sales, saleRecords, expenses, journalRows, customerPayments, walletWithdrawals, supplierPayments, cashTransactions, taxPayments, schoolFees, farmExpenses, journalOperating, moduleRevenueRows] = await Promise.all([
    prisma.sale.findMany({ where: saleWhere, include: { user: { select: { id: true, fname: true, lname: true, email: true } }, branch: { select: { id: true, name: true } }, items: { include: { product: { select: { id: true, name: true, sku: true, cost: true } } } } }, orderBy: { createdAt: "asc" } }),
    salesView.findMany({ where: saleWhere, include: { User: { select: { id: true, fname: true, lname: true, email: true } }, customer: { select: { id: true, name: true, phone: true } }, branch: { select: { id: true, name: true } }, items: { include: { product: { select: { id: true, name: true, sku: true, cost: true } } } } }, orderBy: { createdAt: "asc" } }),
    prisma.expense.findMany({ where: expenseWhere, include: { User: { select: { id: true, fname: true, lname: true, email: true } }, branch: { select: { id: true, name: true } }, cashAccount: { select: { id: true, name: true, type: true } } }, orderBy: { date: "asc" } }),
    journalExpenseRows(scope, journalDateWhere),
    prisma.customerPayment.findMany({ where: scopedWhere(scope, createdWhere), include: { customer: { select: { id: true, name: true, phone: true } }, sale: { select: { id: true, receiptNo: true } }, branch: { select: { id: true, name: true } }, allocations: { select: { targetType: true, amount: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.customerWithdrawal.findMany({ where: scopedWhere(scope, { ...createdWhere, walletId: { not: null } }), select: { id: true, reference: true, amount: true, createdAt: true, customer: { select: { name: true } }, branch: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.supplierPayment.findMany({ where: scopedWhere(scope, createdWhere), include: { supplier: { select: { id: true, name: true, phone: true } }, purchase: { select: { id: true, refNo: true } }, branch: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.cashTransaction.findMany({ where: { tenantId: scope.tenantId, ...createdWhere, account: { tenantId: scope.tenantId, ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}) } }, include: { account: { select: { id: true, name: true, type: true, balance: true, branch: { select: { id: true, name: true } } } }, User: { select: { id: true, fname: true, lname: true, email: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.taxPayment.findMany({ where: taxWhere, include: { branch: { select: { id: true, name: true } } }, orderBy: { dateOfPayment: "asc" } }),
    prisma.$queryRaw`
      SELECT f.id, f.amount, f.status, f."paidAmount", f."createdAt", f.description,
        st."firstName" || ' ' || st."lastName" AS "studentName", c.name AS "className"
      FROM school_fees f
      JOIN school_students st ON st.id = f."studentId"
      LEFT JOIN school_classes c ON c.id = st."classId"
      WHERE f."tenantId" = ${scope.tenantId}
        AND (${feeFrom}::timestamp IS NULL OR f."createdAt" >= ${feeFrom})
        AND (${feeTo}::timestamp IS NULL OR f."createdAt" <= ${feeTo})
      ORDER BY f."createdAt" ASC`,
    prisma.farmExpense.findMany({
      where: { tenantId: scope.tenantId, ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}), ...(dateRange && Object.keys(dateRange).length ? { date: dateRange } : {}) },
      include: { branch: { select: { id: true, name: true } }, cashAccount: { select: { id: true, name: true, type: true } } },
      orderBy: { date: "asc" },
    }),
    loadJournalOperatingRows(scope, journalDateWhere),
    canViewModuleRevenue
      ? nonJournalModuleRevenueEntries(scope, tenantFeatures, { from: feeFrom, to: feeTo })
      : Promise.resolve([]),
  ]);

  const directExpenseReferences = new Set(expenses.flatMap((expense) => [expense.id, expense.reference].filter(Boolean)));
  const uniqueJournalRows = journalRows.filter((expense) => !directExpenseReferences.has(expense.reference) && !directExpenseReferences.has(expense.journalEntryId));
  const saleRows = sales.map((sale) => financialSaleRow(sale, "Sale"));
  const receivableSaleRows = saleRecords.map((sale) => financialSaleRow(sale, "Credit Sale"));
  const cogsRows = [...sales.map((sale) => financialCogsRow(sale, "Sale")), ...saleRecords.map((sale) => financialCogsRow(sale, "Credit Sale")), ...(journalOperating?.cogsRows || [])].filter((row) => row.amount !== 0);
  const taxRows = [...sales.map((sale) => financialTaxRow(sale, "Sale")), ...saleRecords.map((sale) => financialTaxRow(sale, "Credit Sale"))].filter(Boolean);
  const discountRows = [...sales.map((sale) => financialDiscountRow(sale, "Sale")), ...saleRecords.map((sale) => financialDiscountRow(sale, "Credit Sale"))].filter(Boolean);
  const schoolFeeRows = (schoolFees || []).map((fee) => {
    const revenue = fee.status === 'waived' ? toMoney(fee.paidAmount) : toMoney(fee.amount);
    if (revenue <= 0) return null;
    return {
      id: `school-fee-${fee.id}`,
      sourceId: fee.id,
      date: fee.createdAt,
      type: 'School Fee',
      account: 'Fee Revenue',
      description: `School fee - ${fee.description || fee.id}`,
      reference: fee.id,
      customer: fee.studentName || 'Student',
      branch: fee.className || '',
      paymentMethod: 'credit',
      debit: revenue,
      credit: revenue,
      amount: revenue,
      grossAmount: revenue,
      revenue,
      productRevenue: 0,
      serviceRevenue: revenue,
      tax: 0,
      discount: 0,
      cogs: 0,
      grossProfit: revenue,
      itemCount: 0,
      status: fee.status === 'waived' ? 'Waived' : 'Posted',
      details: `School fee billed to ${fee.studentName || 'student'}${fee.className ? ` (${fee.className})` : ''}`,
      items: [],
    };
  }).filter(Boolean);
  const moduleRevenueDetailRows = (moduleRevenueRows || []).map((row) => ({
    id: `module-revenue-${row.id}`,
    sourceId: row.id,
    date: row.date,
    type: row.module || 'Module Revenue',
    account: 'Module Revenue',
    description: row.description || 'Module revenue',
    reference: row.reference || '-',
    customer: row.customer || '',
    branch: '',
    paymentMethod: 'accrual',
    debit: row.amount,
    credit: row.amount,
    amount: row.amount,
    grossAmount: row.amount,
    revenue: row.amount,
    productRevenue: 0,
    serviceRevenue: row.amount,
    tax: 0,
    discount: 0,
    cogs: 0,
    grossProfit: row.amount,
    itemCount: 0,
    status: row.status || 'Posted',
    details: `${row.module || 'Module'} revenue`,
    items: [],
  })).filter((row) => row.amount !== 0);
  const expenseRows = [...expenses, ...farmExpenses, ...uniqueJournalRows].map(financialExpenseDetailRow).filter((row) => row.amount !== 0);
  const movementByReference = new Map();
  cashTransactions.forEach((movement) => {
    if (movement.reference && !movementByReference.has(movement.reference)) movementByReference.set(movement.reference, movement);
    if (!movementByReference.has(movement.id)) movementByReference.set(movement.id, movement);
  });
  const walletDepositPayments = customerPayments.filter((payment) => customerWalletDepositAmount(payment) > 0)
  const receivablePayments = customerPayments.filter((payment) => customerReceivablePaymentAmount(payment) > 0)
  const customerPaymentRows = receivablePayments.map((payment) => {
    const movement = [payment.reference, payment.id, payment.transactionId]
      .filter(Boolean)
      .map((reference) => movementByReference.get(reference))
      .find(Boolean);
    return financialCustomerPaymentRow({ ...payment, staff: movement ? userLabel(movement.User) : "" });
  }).filter((row) => row.amount > 0);
  const walletDepositRows = walletDepositPayments.map(financialWalletDepositRow).filter((row) => row.amount > 0);
  const walletWithdrawalReferences = customerWalletWithdrawalReferenceKeys(walletWithdrawals)
  const walletWithdrawalRows = walletWithdrawals.map((withdrawal) => ({
    id: `wallet-withdrawal-${withdrawal.id}`,
    sourceId: withdrawal.id,
    date: withdrawal.createdAt,
    type: 'Customer Wallet Withdrawal',
    account: 'Customer Wallet Liability',
    description: `Wallet withdrawal - ${withdrawal.customer?.name || 'Customer'}`,
    reference: withdrawal.reference || shortReference(withdrawal),
    customer: withdrawal.customer?.name || 'Unknown customer',
    branch: withdrawal.branch?.name || 'Unassigned',
    amount: toMoney(withdrawal.amount),
    status: 'Paid',
  })).filter((row) => row.amount > 0);
  const supplierPaymentRows = supplierPayments.map(financialSupplierPaymentRow).filter((row) => row.amount > 0);
  const walletDepositReferences = customerWalletDepositReferenceKeys(walletDepositPayments)
  const paymentByReference = new Map()
  customerPayments.forEach((payment) => [payment.id, payment.reference, payment.transactionId]
    .filter(Boolean).forEach((reference) => paymentByReference.set(String(reference), payment)))
  const cashRows = cashTransactions.flatMap((movement) => {
    const payment = [movement.id, movement.reference].filter(Boolean)
      .map((reference) => paymentByReference.get(String(reference))).find(Boolean)
    const isWalletDeposit = isCustomerWalletDepositMovement(movement, walletDepositReferences)
    const walletAmount = payment ? customerWalletDepositAmount(payment) : 0
    const receivableAmount = payment ? customerReceivablePaymentAmount(payment) : 0
    if (isWalletDeposit && walletAmount > 0 && receivableAmount > 0) {
      const collectionRow = financialCashMovementRow(movement)
      const walletRow = financialCashMovementRow(movement, true)
      return [
        { ...collectionRow, id: `${collectionRow.id}-receivable`, amount: receivableAmount, debit: receivableAmount, details: 'Customer receipt applied to outstanding receivables' },
        { ...walletRow, id: `${walletRow.id}-wallet`, amount: walletAmount, debit: walletAmount, details: 'Customer receipt retained as wallet funds' },
      ]
    }
    return [financialCashMovementRow(
      movement,
      isWalletDeposit,
      isCustomerWalletWithdrawalMovement(movement, walletWithdrawalReferences),
    )]
  }).filter((row) => row.amount > 0)
  const taxPaymentRows = taxPayments.map(financialTaxPaymentRow).filter((row) => row.amount > 0);

  return { sales, saleRecords, expenses, journalRows: uniqueJournalRows, saleRows, receivableSaleRows, revenueRows: [...saleRows, ...receivableSaleRows, ...schoolFeeRows, ...moduleRevenueDetailRows, ...(journalOperating?.revenueRows || [])], cogsRows, taxRows, discountRows, expenseRows, customerPaymentRows, walletDepositRows, walletWithdrawalRows, supplierPaymentRows, cashRows, taxPaymentRows };
}

function financialTotalsFromData(data) {
  const revenue = sumFinancialRows(data.revenueRows, "revenue");
  const posSalesRevenue = sumFinancialRows(data.saleRows, "revenue");
  const receivableSalesRevenue = sumFinancialRows(data.receivableSaleRows, "revenue");
  const grossSales = sumFinancialRows(data.revenueRows, "grossAmount");
  const cogs = sumFinancialRows(data.cogsRows);
  const expenses = sumFinancialRows(data.expenseRows);
  const grossProfit = toMoney(revenue - cogs);
  const netProfit = toMoney(grossProfit - expenses);
  const totalTax = sumFinancialRows(data.taxRows);
  const totalDiscount = sumFinancialRows(data.discountRows);
  const customerCollections = sumFinancialRows(data.customerPaymentRows);
  const walletDeposits = sumFinancialRows(data.walletDepositRows || []);
  const supplierPayments = sumFinancialRows(data.supplierPaymentRows);
  const taxPayments = sumFinancialRows(data.taxPaymentRows);
  return { revenue, salesRevenue: revenue, posSalesRevenue, receivableSalesRevenue, grossSales, cogs, grossProfit, expenses, totalExpense: expenses, netProfit, totalTax, totalDiscount, salesCount: data.revenueRows.length, expenseCount: data.expenseRows.length, customerPayments: customerCollections, customerCollections, walletDeposits, supplierPayments, taxPayments, totalIncome: revenue, grossMargin: revenue > 0 ? (grossProfit / revenue) * 100 : 0, netMargin: revenue > 0 ? (netProfit / revenue) * 100 : 0, cogsRatio: revenue > 0 ? (cogs / revenue) * 100 : 0, expenseRatio: revenue > 0 ? (expenses / revenue) * 100 : 0, averageSale: data.revenueRows.length ? revenue / data.revenueRows.length : 0 };
}

function financialDetailGroups(data) {
  const revenue = sortFinancialRows(data.revenueRows);
  const cogs = sortFinancialRows(data.cogsRows);
  const expenses = sortFinancialRows(data.expenseRows);
  const totalTax = sortFinancialRows(data.taxRows);
  const totalDiscount = sortFinancialRows(data.discountRows);
  const customerPayments = sortFinancialRows(data.customerPaymentRows);
  const supplierPayments = sortFinancialRows(data.supplierPaymentRows);
  const taxPayments = sortFinancialRows(data.taxPaymentRows);
  return { revenue, salesRevenue: revenue, totalIncome: revenue, posSalesRevenue: sortFinancialRows(data.saleRows), receivableSalesRevenue: sortFinancialRows(data.receivableSaleRows), cogs, grossProfit: [...revenue, ...cogs], expenses, totalExpense: expenses, netProfit: [...revenue, ...cogs, ...expenses], salesCount: revenue, totalTax, taxCollected: totalTax, totalDiscount, customerPayments, customerCollections: customerPayments, walletDeposits: sortFinancialRows(data.walletDepositRows || []), supplierPayments, taxPayments };
}

async function loadFinancialBalanceSnapshot(req, scope) {
  const [cashAccounts, customersRaw, suppliers, products] = await Promise.all([
    prisma.cashAccount.findMany({ where: { tenantId: scope.tenantId, isActive: true }, select: { id: true, name: true, type: true, accountNumber: true, bankName: true, balance: true, updatedAt: true, createdAt: true }, orderBy: { name: "asc" } }),
    prisma.customer.findMany({ where: scopedWhere(scope), select: { id: true, name: true, phone: true, balance: true, openingBalance: true, openingBalanceDate: true, updatedAt: true, createdAt: true, branch: { select: { name: true } } }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: scopedWhere(scope), select: { id: true, name: true, phone: true, balance: true, openingBalance: true, openingBalanceDate: true, updatedAt: true, createdAt: true, branch: { select: { name: true } } }, orderBy: { name: "asc" } }),
    prisma.product.findMany({ where: scopedWhere(scope, { isActive: { not: false } }), select: { id: true, name: true, sku: true, barcode: true, quantity: true, cost: true, updatedAt: true, createdAt: true, branch: { select: { name: true } } }, orderBy: { name: "asc" } }),
  ]);
  const customers = await attachCustomerReceivableBalances(prisma, scope, customersRaw);
  const cashRows = cashAccounts.map((account) => financialBalanceRow(account, { type: "Cash/Bank Balance", account: account.name, amount: account.balance, debitSide: Number(account.balance || 0) >= 0, description: account.name }));
  const receivableRows = customers.filter((customer) => Number(customer.balance || 0) !== 0).map((customer) => financialBalanceRow(customer, { type: "Customer Balance", account: "Accounts Receivable", amount: customer.balance, debitSide: true, description: customer.name }));
  const payableRows = suppliers.filter((supplier) => Number(supplier.balance || 0) !== 0).map((supplier) => financialBalanceRow(supplier, { type: "Supplier Balance", account: "Accounts Payable", amount: supplier.balance, debitSide: false, description: supplier.name }));
  const inventoryRows = products.map(financialInventoryBalanceRow).filter((row) => row.amount > 0 || row.quantity !== 0);
  return { cashRows, receivableRows, payableRows, inventoryRows, cash: sumFinancialRows(cashRows, "balance"), accountsReceivable: sumFinancialRows(receivableRows, "balance"), accountsPayable: sumFinancialRows(payableRows, "balance"), inventory: sumFinancialRows(inventoryRows) };
}

function financialSummaryLine(id, label, amount, { debit = 0, credit = 0, account = label, type = "Summary" } = {}) {
  return { id, date: new Date(), type, account, description: label, reference: id, amount: Math.abs(toMoney(amount)), debit: toMoney(debit), credit: toMoney(credit), balance: toMoney(amount), details: "Calculated financial report line" };
}

function isPaidAtSaleCustomerPayment(payment) {
  return Boolean(payment?.saleId && String(payment?.notes || "").trim().toLowerCase().startsWith("paid at sale"));
}

function localDateAt(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function zonedMidnight(dateValue, timeZone) {
  const match = String(dateValue || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return new Date(dateValue);
  const [, year, month, day] = match;
  const target = Date.UTC(Number(year), Number(month) - 1, Number(day));
  let candidate = target;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const observed = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const adjustment = target - observed;
    if (!adjustment) break;
    candidate += adjustment;
  }
  return new Date(candidate);
}

function dayRange(from, to, timeZone = "Africa/Kampala", tradingHours = null) {
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  } catch {
    timeZone = "Africa/Kampala";
  }
  const today = businessDayKey(new Date(), tradingHours, timeZone) || localDateAt(new Date(), timeZone);
  const fromDate = from || today;
  const toDate = to || fromDate;
  if (normalizeTradingHours(tradingHours)) {
    const range = businessTradingDateRange(fromDate, toDate, timeZone, tradingHours);
    if (range.from && range.toExclusive) {
      return { start: range.from, end: new Date(range.toExclusive.getTime() - 1) };
    }
  }
  const nextDate = new Date(`${toDate}T00:00:00.000Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const nextDateLabel = nextDate.toISOString().slice(0, 10);
  return {
    start: zonedMidnight(fromDate, timeZone),
    end: new Date(zonedMidnight(nextDateLabel, timeZone).getTime() - 1),
  };
}

function enrichBalanceRows(rows, { title, entityType, entityKey, balanceLabel = "Balance" }) {
  const transactions = rows.map((row) => {
    const balance = Number(row.balance || 0);
    return {
      id: row.id,
      date: row.updatedAt || row.createdAt || new Date(),
      type: balance >= 0 ? balanceLabel : "Credit Balance",
      description: `${row[entityKey] || row.name || "Unknown"} - ${balanceLabel}`,
      details: [
        row.phone ? `Phone: ${row.phone}` : null,
        row.email ? `Email: ${row.email}` : null,
        row.openingBalance ? `Opening balance: ${Number(row.openingBalance || 0)}` : null,
        row.status ? `Status: ${row.status}` : null,
      ].filter(Boolean).join(", "),
      debit: balance > 0 ? balance : 0,
      credit: balance < 0 ? Math.abs(balance) : 0,
      amount: Math.abs(balance),
      reference: row.id?.slice(-8) || "",
      balance,
      status: row.status || "active",
    };
  });

  return {
    title,
    entityType,
    currentBalance: transactions.reduce((sum, row) => sum + Number(row.balance || 0), 0),
    summary: {
      totalBalance: transactions.reduce((sum, row) => sum + Number(row.balance || 0), 0),
      [`${entityType}Count`]: transactions.length,
      count: transactions.length,
    },
    transactions,
    data: rows,
    generatedAt: new Date().toISOString(),
  };
}

// ==================== LEGACY ROUTES (backward compatibility) ====================
router.get("/sales", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const unpaidWhere = scopedSaleWhere(req, s, { paymentMethod: "waiter_due" });
    const [sales, saleRecords, unpaidSales, moduleRevenue] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } }, user: { select: { fname: true, lname: true } } }, orderBy: { createdAt: "desc" } }),
      salesView.findMany({ where, include: { items: { include: { product: true } }, User: { select: { fname: true, lname: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.sale.findMany({ where: unpaidWhere, include: { items: { include: { product: true } }, user: { select: { fname: true, lname: true } }, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      moduleRevenueForRequest(req, s, df(req, "date").date || null),
    ]);
    const allSales = [...sales, ...saleRecords];
    const grossSales = allSales.reduce((a, x) => a + Number(x.total || 0), 0);
    const totalTax = allSales.reduce((a, x) => a + Number(x.tax || 0), 0);
    const salesRevenue = Math.max(0, grossSales - totalTax);
    res.json({
      sales: allSales,
      unpaidSales,
      moduleRevenue: moduleRevenue.rows,
      summary: {
        count: allSales.length + moduleRevenue.rows.length,
        salesCount: allSales.length,
        unpaidCount: unpaidSales.length,
        unpaidTotal: toMoney(unpaidSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0)),
        grossSales: toMoney(grossSales + moduleRevenue.revenue),
        salesRevenue: toMoney(salesRevenue),
        moduleRevenue: moduleRevenue.revenue,
        totalRevenue: toMoney(salesRevenue + moduleRevenue.revenue),
        totalDiscount: allSales.reduce((a, x) => a + (x.discount || 0), 0),
        totalTax,
      },
    });
  } catch (err) { console.error("Sales report error:", err); handleBranchError(res, err); }
});

router.get("/purchases", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req));
    const [purchases, supplierPurchases] = await Promise.all([
      prisma.purchase.findMany({ where, include: { items: { include: { product: true } }, user: { select: { fname: true, lname: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.supplierPurchase.findMany({ where, include: { items: { include: { product: true } }, User: { select: { fname: true, lname: true } }, supplier: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    ]);
    const allPurchases = [...purchases, ...supplierPurchases];
    res.json({ purchases: allPurchases, summary: { count: allPurchases.length, totalCost: allPurchases.reduce((a, x) => a + x.total, 0) } });
  } catch (err) { console.error("Purchases report error:", err); handleBranchError(res, err); }
});

router.get("/expenses", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedExpenseWhere(s, expenseDateWhere(dateRangeFromQuery(req)));
    const expenses = [...await prisma.expense.findMany({ where, orderBy: { date: "desc" } }), ...await journalExpenseRows(s, dateRangeFromQuery(req))];
    const byCategory = {};
    expenses.forEach((e) => { byCategory[e.category] = (byCategory[e.category] || 0) + e.amount; });
    res.json({ expenses, summary: { count: expenses.length, totalExpenses: expenses.reduce((a, x) => a + x.amount, 0), byCategory } });
  } catch (err) { console.error("Expenses report error:", err); handleBranchError(res, err); }
});

router.get("/profit", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const revenueRange = dateRangeFromQuery(req);
    const [salesAgg, saleRecordAgg, expensesAgg, salesWithItems, saleRecordsWithItems, moduleRevenue] = await Promise.all([
      prisma.sale.aggregate({ where, _sum: { total: true, tax: true } }),
      salesView.aggregate({ where, _sum: { total: true, tax: true } }),
      prisma.expense.aggregate({ where: scopedExpenseWhere(s, expenseDateWhere(revenueRange)), _sum: { amount: true } }),
      prisma.sale.findMany({
        where,
        select: { items: { select: { quantity: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } },
      }),
      salesView.findMany({
        where,
        select: { items: { select: { quantity: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } },
      }),
      moduleRevenueForRequest(req, s, revenueRange),
    ]);
    const salesRevenue = aggregateNetRevenue(salesAgg) + aggregateNetRevenue(saleRecordAgg);
    const revenue = toMoney(salesRevenue + moduleRevenue.revenue);
    const cogs = [...salesWithItems, ...saleRecordsWithItems].reduce((sum, sale) => sum + saleCogs(sale), 0);
    const journalExpenses = await journalExpenseRows(s, revenueRange);
    const expenses = Number(expensesAgg._sum.amount || 0) + journalExpenses.reduce((sum, row) => sum + row.amount, 0);
    res.json({ revenue, salesRevenue: toMoney(salesRevenue), moduleRevenue: moduleRevenue.revenue, cogs, grossProfit: revenue - cogs, expenses, netProfit: revenue - cogs - expenses });
  } catch (err) { console.error("Profit report error:", err); handleBranchError(res, err); }
});

router.get("/daily-business", authenticateToken, async (req, res) => {
  try {
    const scope = await getScope(req);
    const tenant = await prisma.tenant.findUnique({
      where: { id: scope.tenantId },
      select: { id: true, name: true, email: true, phone: true, address: true, logo: true, timezone: true, tradingHours: true },
    });
    const timeZone = tenant?.timezone || "Africa/Kampala";
    const { start, end } = dayRange(req.query.from, req.query.to, timeZone, tenant?.tradingHours);
    const userId = visibleSalesUserId(req, requestedSalesUserId(req));
    const customerId = req.query.customerId || null;
    const normalizedRequestedMethod = req.query.paymentMethod ? normalizedPaymentMethod(req.query.paymentMethod) : null;
    const requestedMethod = normalizedRequestedMethod === "all" ? null : normalizedRequestedMethod;
    const dateWhere = { gte: start, lte: end };
    const allowedCashAccountId = userId === req.user.id ? req.user.cashAccountId : null;
    const cashAccountWhere = {
      tenantId: scope.tenantId,
      createdAt: { lte: end },
      ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}),
      ...(userId ? (allowedCashAccountId ? { id: allowedCashAccountId } : { AssignedUsers: { some: { id: userId } } }) : {}),
    };

    const selectedCustomer = customerId
        ? prisma.customer.findFirst({
            where: scopedWhere(scope, { id: customerId }),
            select: { id: true, name: true, phone: true, balance: true, openingBalance: true, creditLimit: true },
          })
        : null;
    const resolvedSelectedCustomer = await selectedCustomer;

    const saleWhere = customerId
      ? scopedWhere(scope, {
          createdAt: dateWhere,
          status: "completed",
          ...(userId ? { userId } : {}),
          ...(resolvedSelectedCustomer?.name ? { customerName: resolvedSelectedCustomer.name } : { id: "__no_matching_cash_sale__" }),
        })
      : scopedWhere(scope, { createdAt: dateWhere, status: "completed", ...(userId ? { userId } : {}) });
    const saleRecordWhere = scopedWhere(scope, {
      createdAt: dateWhere,
      status: "completed",
      ...(userId ? { userId } : {}),
      ...(customerId ? { customerId } : {}),
    });
    const paymentWhere = scopedWhere(scope, { createdAt: dateWhere, ...(customerId ? { customerId } : {}) });
    const expenseWhere = scopedExpenseWhere(scope, {
      ...expenseDateWhere(dateWhere),
      ...(userId ? { userId } : {}),
    });

    // Module revenue (rent, appointments, packages, journal-posted module
    // income) is not attributable to a staff member, customer, or payment
    // method, so it is only merged into the unfiltered day view.
    const includeModuleActivity = !requestedMethod && !customerId && !userId;
    const [sales, creditSales, payments, expenses, branches, cashAccounts, cashTransactions, laterMovements, customersForLookup, creditNotes, saleReturns, moduleRevenue, rentCollections] = await Promise.all([
      prisma.sale.findMany({
        where: saleWhere,
        include: {
          items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true, cost: true } } } },
          user: { select: { id: true, fname: true, lname: true, email: true } },
          branch: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      salesView.findMany({
        where: saleRecordWhere,
        include: {
          customer: { select: { id: true, name: true, phone: true, balance: true, openingBalance: true, creditLimit: true } },
          items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true, cost: true } } } },
          User: { select: { id: true, fname: true, lname: true, email: true } },
          branch: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.customerPayment.findMany({
        where: paymentWhere,
        include: {
          customer: { select: { id: true, name: true, phone: true, balance: true, openingBalance: true, creditLimit: true } },
          sale: { select: { id: true, receiptNo: true } },
          branch: { select: { id: true, name: true } },
          allocations: { select: { targetType: true, amount: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.expense.findMany({
        where: expenseWhere,
        include: {
          User: { select: { id: true, fname: true, lname: true, email: true } },
          cashAccount: { select: { id: true, name: true, type: true } },
          branch: { select: { id: true, name: true } },
        },
        orderBy: { date: "asc" },
      }),
      prisma.branch.findMany({
        where: { tenantId: scope.tenantId, isActive: true, ...(scope.canAccessAllBranches ? {} : { id: scope.branchId }) },
        select: { id: true, name: true },
      }),
      prisma.cashAccount.findMany({
        where: cashAccountWhere,
        select: {
          id: true,
          name: true,
          type: true,
          balance: true,
          branch: { select: { id: true, name: true } },
          AssignedUsers: { select: { id: true, fname: true, lname: true, email: true } },
        },
      }),
      prisma.cashTransaction.findMany({
        where: { tenantId: scope.tenantId, createdAt: dateWhere, account: cashAccountWhere },
        include: {
          account: { select: { id: true, name: true, type: true, branch: { select: { id: true, name: true } } } },
          User: { select: { id: true, fname: true, lname: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.cashTransaction.groupBy({
        by: ["accountId", "type"],
        where: { tenantId: scope.tenantId, createdAt: { gt: end }, account: cashAccountWhere },
        _sum: { amount: true },
      }),
      prisma.customer.findMany({
        where: scopedWhere(scope, customerId ? { id: customerId } : {}),
        select: { id: true, name: true, phone: true, balance: true, openingBalance: true, creditLimit: true },
      }),
      prisma.creditNote.findMany({
        where: scopedWhere(scope, {
          createdAt: dateWhere,
          status: { not: "cancelled" },
          ...(customerId ? { customerId } : {}),
          ...(userId ? { userId } : {}),
        }),
        include: {
          customer: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          sale: {
            include: {
              items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true, cost: true } } } },
              User: { select: { id: true, fname: true, lname: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.saleReturn.findMany({
        where: scopedWhere(scope, {
          createdAt: dateWhere,
          status: "completed",
          refundMethod: { not: "credit_note_stock" },
          ...(customerId ? { customerId } : {}),
          ...(userId ? { userId } : {}),
        }),
        include: {
          items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true } } } },
          branch: { select: { id: true, name: true } },
          sale: {
            include: {
              items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true, cost: true } } } },
              user: { select: { id: true, fname: true, lname: true, email: true } },
            },
          },
          customer: { select: { id: true, name: true } },
          user: { select: { id: true, fname: true, lname: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      includeModuleActivity ? moduleRevenueForRequest(req, scope, { gte: start, lte: end }) : Promise.resolve(EMPTY_MODULE_REVENUE),
      includeModuleActivity ? loadRentCollectionRows(scope, { gte: start, lte: end }) : Promise.resolve([]),
    ]);
    const customerRecordsById = new Map()
    for (const customer of [
      ...customersForLookup,
      ...creditSales.map((sale) => sale.customer),
      ...payments.map((payment) => payment.customer),
      resolvedSelectedCustomer,
    ]) {
      if (customer?.id) customerRecordsById.set(customer.id, customer)
    }
    const balancedCustomerRecords = await attachCustomerReceivableBalances(prisma, scope, [...customerRecordsById.values()])
    const customerBalanceById = new Map(balancedCustomerRecords.map((customer) => [customer.id, Number(customer.balance || 0)]))
    const customersByName = new Map(balancedCustomerRecords.map((customer) => [String(customer.name || "").trim().toLowerCase(), customer]))
    const stockReturnNos = creditNotes
      .filter((note) => ["sales_return", "cancellation"].includes(String(note.reason || "").toLowerCase()))
      .map((note) => `RET-${note.noteNo}`);
    const creditNoteStockReturns = stockReturnNos.length
      ? await prisma.saleReturn.findMany({
          where: { tenantId: scope.tenantId, returnNo: { in: stockReturnNos }, status: "stock_adjusted" },
          include: { items: { include: { product: { select: { id: true, name: true, sku: true, quantity: true } } } } },
        })
      : [];
    const stockReturnsByNo = new Map(creditNoteStockReturns.map((row) => [row.returnNo, row]));
    const directExpenseReferences = new Set(
      expenses.flatMap((expense) => [expense.id, expense.reference].filter(Boolean))
    );
    const accountingExpenses = (await journalExpenseRows(scope, dateWhere, {
      userId,
      requestedMethod: requestedMethod === "credit" ? null : requestedMethod,
    })).filter((expense) => (
      !directExpenseReferences.has(expense.reference) &&
      !directExpenseReferences.has(expense.journalEntryId)
    ));
    const allExpenses = [...expenses, ...accountingExpenses];

    const transactionRows = [];
    const walletDepositReferences = customerWalletDepositReferenceKeys(payments)
    const salesBreakdown = { cash: 0, credit: 0, mobile_money: 0, bank: 0, card: 0 };
    const paidAtSaleBySaleId = new Map();
    payments.forEach((payment) => {
      if (!isPaidAtSaleCustomerPayment(payment)) return;
      const method = normalizedPaymentMethod(payment.paymentMethod);
      const row = paidAtSaleBySaleId.get(payment.saleId) || { total: 0, byMethod: { cash: 0, mobile_money: 0, bank: 0, card: 0 } };
      row.total += Number(payment.amount || 0);
      if (row.byMethod[method] !== undefined) row.byMethod[method] += Number(payment.amount || 0);
      paidAtSaleBySaleId.set(payment.saleId, row);
    });
    const staffMap = new Map();
    const customerMap = new Map();
    const productMap = new Map();
    const cashMovementsByReference = new Map();
    cashTransactions.forEach((movement) => {
      [movement.reference, movement.id].filter(Boolean).forEach((reference) => {
        if (!cashMovementsByReference.has(reference)) cashMovementsByReference.set(reference, movement);
      });
    });

    let totalSales = 0;
    let netRevenue = 0;
    let taxCollected = 0;
    let cogs = 0;
    let unpaidTabCount = 0;
    let unpaidTabAmount = 0;
    let historicalCostFallbackLines = 0;

    const addStaff = (user, values = {}) => {
      const id = user?.id || "unknown";
      const row = staffMap.get(id) || {
        id,
        name: userLabel(user),
        sales: 0,
        cashSales: 0,
        creditSales: 0,
        mobileMoneySales: 0,
        bankSales: 0,
        cardSales: 0,
        collections: 0,
        expenses: 0,
        unpaidSales: 0,
        cashHeld: 0,
      };
      Object.entries(values).forEach(([key, value]) => { row[key] = Number(row[key] || 0) + Number(value || 0); });
      staffMap.set(id, row);
      return row;
    };

    const addCustomer = (customer) => {
      const id = customer?.id || (customer?.name ? `cash-name:${String(customer.name).trim().toLowerCase()}` : "walk-in");
      const row = customerMap.get(id) || {
        id,
        customerId: customer?.id || null,
        registered: Boolean(customer?.id),
        name: customer?.name || "Walk-in",
        phone: customer?.phone || null,
        cashSales: 0,
        creditSales: 0,
        unpaidSales: 0,
        payments: 0,
        currentBalance: customer?.id ? customerBalanceById.get(customer.id) ?? Number(customer.balance || 0) : 0,
        creditLimit: Number(customer?.creditLimit || 0),
        transactions: [],
      };
      if (customer?.id) {
        row.customerId = customer.id;
        row.registered = true;
        row.currentBalance = customerBalanceById.get(customer.id) ?? Number(customer.balance || 0);
        row.creditLimit = Number(customer.creditLimit || row.creditLimit || 0);
      }
      customerMap.set(id, row);
      return row;
    };

    const addProducts = (items = [], { unpaid = false } = {}) => {
      items.forEach((item) => {
        const product = item.product;
        if (!product?.id) return;
        const row = productMap.get(product.id) || {
          id: product.id,
          name: product.name,
          sku: product.sku,
          quantitySold: 0,
          unpaidQuantity: 0,
          unpaidValue: 0,
          salesValue: 0,
          cogs: 0,
          grossProfit: 0,
          currentStock: Number(product.quantity ?? 0),
        };
        const quantity = Number(item.quantity || 0);
        row.quantitySold += quantity;
        if (unpaid) {
          row.unpaidQuantity = Number(row.unpaidQuantity || 0) + quantity;
          row.unpaidValue = Number(row.unpaidValue || 0) + Number(item.total || 0);
        } else {
          row.salesValue += Number(item.total || 0);
          row.cogs += saleLineCogs(item);
          row.grossProfit = row.salesValue - row.cogs;
        }
        productMap.set(product.id, row);
      });
    };

    const subtractReturnedProducts = (returnItems = [], saleItems = [], { unpaid = false } = {}) => {
      returnItems.forEach((item) => {
        const sourceItems = saleItems.filter((saleItem) => saleItem.productId === item.productId);
        const sourceQuantity = sourceItems.reduce((sum, saleItem) => {
          const factor = Number(saleItem.conversionFactor || 1);
          return sum + Number(saleItem.quantity || 0) * (Number.isFinite(factor) && factor > 0 ? factor : 1);
        }, 0);
        const sourceSellingQuantity = sourceItems.reduce((sum, saleItem) => sum + Number(saleItem.quantity || 0), 0);
        const baseToSellingFactor = sourceSellingQuantity > 0 ? sourceQuantity / sourceSellingQuantity : 1;
        const product = item.product || sourceItems[0]?.product || {};
        const row = productMap.get(item.productId) || {
          id: item.productId,
          name: product.name || "Returned product",
          sku: product.sku || "",
          quantitySold: 0,
          unpaidQuantity: 0,
          unpaidValue: 0,
          quantityReturned: 0,
          salesValue: 0,
          cogs: 0,
          grossProfit: 0,
          currentStock: product.quantity == null ? null : Number(product.quantity),
        };
        const baseQuantity = Number(item.quantity || 0);
        const returnedCost = returnedInventoryCost([item], sourceItems);
        const soldQuantity = baseToSellingFactor > 0 ? baseQuantity / baseToSellingFactor : baseQuantity;
        row.quantityReturned = Number(row.quantityReturned || 0) + baseQuantity;
        row.quantitySold -= soldQuantity;
        if (unpaid) {
          row.unpaidQuantity = Math.max(0, Number(row.unpaidQuantity || 0) - soldQuantity);
          row.unpaidValue = Math.max(0, Number(row.unpaidValue || 0) - Number(item.total || 0));
        } else {
          row.salesValue -= Number(item.total || 0);
          row.cogs -= returnedCost;
          row.grossProfit = row.salesValue - row.cogs;
        }
        productMap.set(item.productId, row);
      });
    };

    const findMatchingMovement = (...references) => references.filter(Boolean).map((reference) => cashMovementsByReference.get(reference)).find(Boolean) || null;

    for (const sale of sales) {
      const unpaidTab = isUnpaidWaiterSale(sale);
      const method = unpaidTab ? "accrual" : normalizedPaymentMethod(sale.paymentMethod);
      if (!paymentMethodMatches(method, requestedMethod)) continue;
      const grossAmount = Number(sale.total || 0);
      const servedByName = String(sale.servedBy || "").trim();
      const distinctServer = servedByName && servedByName !== "Server not recorded" && servedByName !== userLabel(sale.user) ? servedByName : null;
      const matchedCustomer = sale.customerName ? customersByName.get(String(sale.customerName).trim().toLowerCase()) : null;
      const customer = addCustomer(matchedCustomer || (sale.customerName ? { name: sale.customerName } : null));
      if (unpaidTab) {
        unpaidTabCount += 1;
        unpaidTabAmount += grossAmount;
        addStaff(sale.user, { unpaidSales: grossAmount });
        customer.unpaidSales += grossAmount;
        const row = {
          id: sale.id,
          kind: "unpaid-sale",
          date: sale.createdAt,
          reference: sale.receiptNo,
          customer: customer.name,
          customerId: customer.customerId,
          customerBalance: customer.currentBalance,
          customerCreditLimit: customer.creditLimit,
          staff: userLabel(sale.user),
          staffId: sale.user?.id,
          servedBy: distinctServer,
          branch: sale.branch?.name || "",
          amount: grossAmount,
          amountDue: grossAmount,
          revenue: 0,
          taxAmount: 0,
          cogs: 0,
          cashAmount: 0,
          creditAmount: 0,
          debit: 0,
          credit: 0,
          paymentMethod: "accrual",
          status: "unpaid",
          saleStatus: sale.status,
          unpaidTab: true,
          items: sale.items.map((item) => ({ productId: item.product?.id, product: item.product?.name || item.customName, quantity: item.quantity, unitPrice: item.price, total: item.total, taxAmount: item.taxAmount ?? null, cost: saleLineCogs(item), profit: 0 })),
        };
        customer.transactions.push({ ...row, type: "UNPAID_TAB" });
        transactionRows.push(row);
        addProducts(sale.items, { unpaid: true });
        continue;
      }
      historicalCostFallbackLines += (sale.items || []).filter((item) => item.cost === null || item.cost === undefined || item.cost === "").length;
      totalSales += grossAmount;
      netRevenue += saleNetRevenue(sale);
      taxCollected += Number(sale.tax || 0);
      const cashAmount = method === "credit" || method === "accrual" ? 0 : grossAmount;
      const creditAmount = method === "credit" ? grossAmount : 0;
      addPaymentBreakdown(salesBreakdown, method, method === "accrual" ? grossAmount : cashAmount || creditAmount);
      cogs += saleCogsForItems(sale.items);
      addStaff(sale.user, { sales: sale.total, ...staffSalesValues(method, cashAmount || creditAmount) });
      customer[method === "credit" ? "creditSales" : "cashSales"] += cashAmount || creditAmount;
      const row = {
        id: sale.id,
        kind: method === "credit" ? "credit-sale" : "sale",
        date: sale.createdAt,
        reference: sale.receiptNo,
        customer: customer.name,
        customerId: customer.customerId,
        customerBalance: customer.currentBalance,
        customerCreditLimit: customer.creditLimit,
        staff: userLabel(sale.user),
        staffId: sale.user?.id,
        servedBy: distinctServer,
        branch: sale.branch?.name || "",
        amount: sale.total,
        revenue: saleNetRevenue(sale),
        taxAmount: Number(sale.tax || 0),
        cogs: saleCogs(sale),
        cashAmount,
        creditAmount,
        debit: cashAmount,
        credit: 0,
        paymentMethod: method,
        status: sale.status,
        items: sale.items.map((item) => ({ productId: item.product?.id, product: item.product?.name || item.customName, quantity: item.quantity, unitPrice: item.price, total: item.total, taxAmount: item.taxAmount == null ? allocatedAmount(sale.tax, item.total, sale.items.reduce((sum, line) => sum + Number(line.total || 0), 0)) : Number(item.taxAmount), cost: saleLineCogs(item), profit: saleItemProfit(item) })),
      };
      customer.transactions.push({ ...row, type: "SALE" });
      transactionRows.push(row);
      addProducts(sale.items);
    }

    for (const sale of creditSales) {
      const grossAmount = Number(sale.total || 0);
      const paidAtSale = paidAtSaleBySaleId.get(sale.id) || { total: 0, byMethod: { cash: 0, mobile_money: 0, bank: 0, card: 0 } };
      const paid = Math.min(grossAmount, Number(paidAtSale.total || 0));
      const paidByMethod = cappedPaymentAllocations(paidAtSale.byMethod, paid, paidAtSale.total);
      const creditAmount = Math.max(0, grossAmount - paid);
      const method = normalizedPaymentMethod(sale.paymentMethod);
      const selectedPortion = !requestedMethod
        ? grossAmount
        : requestedMethod === "credit"
          ? creditAmount
          : Number(paidByMethod[requestedMethod] || 0);
      if (selectedPortion <= 0) continue;
      historicalCostFallbackLines += (sale.items || []).filter((item) => item.cost === null || item.cost === undefined || item.cost === "").length;
      const allocationRatio = grossAmount > 0 ? Math.min(1, selectedPortion / grossAmount) : 0;
      const selectedByMethod = requestedMethod
        ? { [requestedMethod]: selectedPortion }
        : { ...paidByMethod, credit: creditAmount };
      totalSales += selectedPortion;
      netRevenue += allocatedAmount(saleNetRevenue(sale), selectedPortion, grossAmount);
      taxCollected += allocatedAmount(sale.tax, selectedPortion, grossAmount);
      Object.entries(selectedByMethod).forEach(([paidMethod, amount]) => addPaymentBreakdown(salesBreakdown, paidMethod, amount));
      cogs += allocatedAmount(saleCogsForItems(sale.items), selectedPortion, grossAmount);
      addStaff(sale.User, {
        sales: selectedPortion,
        ...Object.entries(selectedByMethod).reduce((values, [paidMethod, amount]) => ({ ...values, ...staffSalesValues(paidMethod, amount) }), {}),
      });
      const customer = addCustomer(sale.customer);
      customer.creditSales += requestedMethod === "credit" ? selectedPortion : requestedMethod ? 0 : creditAmount;
      customer.cashSales += requestedMethod && requestedMethod !== "credit"
        ? selectedPortion
        : requestedMethod ? 0 : paid;
      const rowPaidByMethod = requestedMethod
        ? { [requestedMethod]: selectedPortion }
        : paidByMethod;
      const row = {
        id: sale.id,
        kind: "credit-sale",
        date: sale.createdAt,
        reference: sale.receiptNo,
        customer: sale.customer?.name || "Unknown customer",
        customerId: sale.customerId,
        customerBalance: customer.currentBalance,
        customerCreditLimit: Number(sale.customer?.creditLimit || 0),
        staff: userLabel(sale.User),
        staffId: sale.User?.id,
        branch: sale.branch?.name || "",
        amount: selectedPortion,
        invoiceTotal: grossAmount,
        revenue: allocatedAmount(saleNetRevenue(sale), selectedPortion, grossAmount),
        taxAmount: allocatedAmount(sale.tax, selectedPortion, grossAmount),
        cogs: allocatedAmount(saleCogsForItems(sale.items), selectedPortion, grossAmount),
        cashAmount: requestedMethod === "credit" ? 0 : requestedMethod ? selectedPortion : paid,
        paidByMethod: rowPaidByMethod,
        creditAmount: requestedMethod === "credit" ? selectedPortion : requestedMethod ? 0 : creditAmount,
        debit: requestedMethod === "credit" ? 0 : selectedPortion,
        credit: 0,
        paymentMethod: requestedMethod || method,
        status: sale.paymentStatus,
        items: sale.items.map((item) => ({ productId: item.product?.id, product: item.product?.name || item.customName, quantity: item.quantity, unitPrice: item.price, total: allocatedAmount(item.total, selectedPortion, grossAmount), taxAmount: allocatedAmount(item.taxAmount ?? allocatedAmount(sale.tax, item.total, sale.items.reduce((sum, line) => sum + Number(line.total || 0), 0)), selectedPortion, grossAmount), cost: allocatedAmount(saleLineCogs(item), selectedPortion, grossAmount), profit: allocatedAmount(saleItemProfit(item), selectedPortion, grossAmount) })),
      };
      customer.transactions.push({ ...row, type: "SALE" });
      transactionRows.push(row);
      if (requestedMethod) {
        sale.items.forEach((item) => {
          const product = item.product;
          if (!product?.id) return;
          const productRow = productMap.get(product.id) || { id: product.id, name: product.name, sku: product.sku, quantitySold: 0, salesValue: 0, cogs: 0, grossProfit: 0, currentStock: Number(product.quantity ?? 0) };
          productRow.quantitySold += Number(item.quantity || 0) * allocationRatio;
          productRow.salesValue += allocatedAmount(item.total, selectedPortion, grossAmount);
          productRow.cogs += allocatedAmount(saleLineCogs(item), selectedPortion, grossAmount);
          productRow.grossProfit = productRow.salesValue - productRow.cogs;
          productMap.set(product.id, productRow);
        });
      } else {
        addProducts(sale.items);
      }
    }

    let salesReturns = 0;
    let creditNoteAdjustments = 0;
    let posReturnAdjustments = 0;
    let returnedTax = 0;
    let returnedCogs = 0;
    let taxSnapshotAdjustments = 0;
    let estimatedTaxAdjustments = 0;
    const effectiveCreditNotes = effectiveCreditNoteRows(creditNotes).filter((note) => note.effectiveAmount > 0);
    for (const note of effectiveCreditNotes) {
      if (!paymentMethodMatches("credit", requestedMethod)) continue;
      // Notes linked to a sale record are already netted inside the
      // receivable-sales view; only standalone notes adjust revenue here.
      if (note.saleId) continue;
      const stockReturn = stockReturnsByNo.get(`RET-${note.noteNo}`);
      const stockReturnValue = Number((stockReturn?.items || []).reduce((sum, item) => sum + Number(item.total || 0), 0));
      const adjustmentValue = stockReturn && stockReturnValue > 0 ? toMoney(stockReturnValue) : Number(note.effectiveAmount || 0);
      const noteTaxReturned = stockReturn?.taxAmount != null
        ? Number(stockReturn.taxAmount)
        : note.taxAmount != null
          ? Number(note.taxAmount)
          : returnedTaxAmount(adjustmentValue, note.sale);
      if (stockReturn?.taxAmount != null || note.taxAmount != null) taxSnapshotAdjustments += 1;
      else if (noteTaxReturned > 0) estimatedTaxAdjustments += 1;
      const noteReturnedCogs = stockReturn
        ? returnedInventoryCost(stockReturn.items, note.sale?.items || [])
        : 0;
      if (stockReturn) {
        historicalCostFallbackLines += (note.sale?.items || []).filter((item) => item.cost === null || item.cost === undefined || item.cost === "").length;
        subtractReturnedProducts(stockReturn.items, note.sale?.items || []);
      }
      salesReturns += adjustmentValue;
      creditNoteAdjustments += adjustmentValue;
      returnedTax += noteTaxReturned;
      taxCollected -= noteTaxReturned;
      netRevenue -= adjustmentValue;
      returnedCogs += noteReturnedCogs;
      cogs -= noteReturnedCogs;
      transactionRows.push({
        id: `credit-note-${note.id}`,
        kind: "sales-adjustment",
        date: note.createdAt,
        reference: note.noteNo,
        customer: note.customer?.name || "Unknown customer",
        customerId: note.customerId,
        staff: userLabel(note.sale?.User),
        staffId: note.sale?.User?.id || null,
        branch: note.branch?.name || "",
        amount: adjustmentValue,
        revenue: -adjustmentValue,
        taxAmount: -noteTaxReturned,
        taxAdjustment: -noteTaxReturned,
        cogs: -noteReturnedCogs,
        cashAmount: 0,
        creditAmount: note.effectiveAmount,
        debit: 0,
        credit: note.effectiveAmount,
        paymentMethod: "credit",
        status: note.status,
        reason: note.reason,
        adjustmentType: "Credit note",
        linkedSale: note.sale?.receiptNo || null,
        refundAmount: Number(note.refundAmount || 0),
        items: (stockReturn?.items || []).map((item) => ({
          productId: item.productId,
          product: item.product?.name || "Returned product",
          quantity: item.quantity,
          unitPrice: item.price,
          total: item.total,
          taxAmount: item.taxAmount ?? null,
          cost: returnedInventoryCost([item], note.sale?.items || []),
          profit: 0,
        })),
      });
    }

    for (const returned of saleReturns) {
      const method = normalizedPaymentMethod(returned.refundMethod);
      if (!paymentMethodMatches(method, requestedMethod)) continue;
      // Fully refunded/cancelled sales are already excluded from revenue, so
      // returning their stock must not reduce it a second time.
      if (["cancelled", "refunded"].includes(String(returned.sale?.status || "").toLowerCase())) continue;
      const amount = Number(returned.total || 0);
      // waiter_due returns reduce the linked sale's total at return time, so
      // only their inventory cost still needs to leave COGS.
      const saleTotalAlreadyReduced = String(returned.refundMethod || "").toLowerCase() === "waiter_due";
      const returnTax = returned.taxAmount != null
        ? Number(returned.taxAmount)
        : (returned.items || []).every((item) => item.taxAmount != null) && (returned.items || []).length
          ? toMoney(returned.items.reduce((sum, item) => sum + Number(item.taxAmount || 0), 0))
          : returnedTaxAmount(amount, returned.sale);
      if (returned.taxAmount != null || ((returned.items || []).length && (returned.items || []).every((item) => item.taxAmount != null))) taxSnapshotAdjustments += 1;
      else if (returnTax > 0) estimatedTaxAdjustments += 1;
      const returnCogs = returnedInventoryCost(returned.items, returned.sale?.items || []);
      const unpaidTabReturn = saleTotalAlreadyReduced && isUnpaidWaiterSale(returned.sale);
      if (returnCogs && !unpaidTabReturn) historicalCostFallbackLines += (returned.sale?.items || []).filter((item) => item.cost === null || item.cost === undefined || item.cost === "").length;
      subtractReturnedProducts(returned.items, returned.sale?.items || [], { unpaid: unpaidTabReturn });
      if (!unpaidTabReturn) {
        salesReturns += amount;
        posReturnAdjustments += amount;
      }
      if (!saleTotalAlreadyReduced) {
        returnedTax += returnTax;
        taxCollected -= returnTax;
        netRevenue -= amount;
      }
      if (!unpaidTabReturn) {
        returnedCogs += returnCogs;
        cogs -= returnCogs;
      }
      transactionRows.push({
        id: `sale-return-${returned.id}`,
        kind: unpaidTabReturn ? "unpaid-return" : "sales-adjustment",
        date: returned.createdAt,
        reference: returned.returnNo,
        customer: returned.customer?.name || returned.sale?.customerName || "Walk-in",
        customerId: returned.customerId,
        staff: userLabel(returned.user),
        staffId: returned.userId,
        branch: returned.branch?.name || "",
        amount,
        revenue: saleTotalAlreadyReduced ? 0 : -amount,
        taxAmount: saleTotalAlreadyReduced ? 0 : -returnTax,
        taxAdjustment: saleTotalAlreadyReduced ? 0 : -returnTax,
        cogs: unpaidTabReturn ? 0 : -returnCogs,
        cashAmount: 0,
        creditAmount: unpaidTabReturn ? 0 : amount,
        debit: 0,
        credit: unpaidTabReturn ? 0 : amount,
        paymentMethod: unpaidTabReturn ? "accrual" : method,
        status: returned.status,
        reason: returned.reason,
        adjustmentType: unpaidTabReturn ? "Served tab return (unpaid)" : "POS sale return",
        unpaidTab: unpaidTabReturn,
        linkedSale: returned.sale?.receiptNo || null,
        items: (returned.items || []).map((item) => ({
          productId: item.productId,
          product: item.product?.name || "Returned product",
          quantity: item.quantity,
          unitPrice: item.price,
          total: item.total,
          taxAmount: item.taxAmount ?? null,
          cost: returnedInventoryCost([item], returned.sale?.items || []),
          profit: 0,
        })),
      });
    }

    let debtCollections = 0;
    let walletDepositTotal = 0;
    let walletDepositCount = 0;
    for (const payment of payments) {
      const method = normalizedPaymentMethod(payment.paymentMethod);
      if (!paymentMethodMatches(method, requestedMethod)) continue;
      const paymentMovement = findMatchingMovement(payment.reference, payment.id, payment.transactionId);
      if (userId && paymentMovement?.userId !== userId) continue;
      const walletAmount = customerWalletDepositAmount(payment)
      const receivableAmount = customerReceivablePaymentAmount(payment)
      if (walletAmount > 0) {
        walletDepositTotal += walletAmount
        walletDepositCount += 1;
        transactionRows.push({
          id: `wallet-${payment.id}`,
          kind: 'wallet-deposit',
          date: payment.createdAt,
          reference: customerPaymentDisplayReference(payment),
          customer: payment.customer?.name || 'Unknown customer',
          customerId: payment.customerId,
          amount: walletAmount,
          debit: walletAmount,
          credit: 0,
          paymentMethod: method,
          staff: paymentMovement?.User ? userLabel(paymentMovement.User) : 'Recorded deposit',
          staffId: paymentMovement?.User?.id || null,
          branch: payment.branch?.name || '',
          notes: payment.notes || null,
          walletLiabilityIncrease: walletAmount,
        });
      }
      if (receivableAmount <= 0) continue
      if (isPaidAtSaleCustomerPayment(payment)) continue;
      debtCollections += receivableAmount;
      const paymentStaff = paymentMovement?.User || null;
      if (paymentStaff) addStaff(paymentStaff, { collections: receivableAmount });
      const customer = addCustomer(payment.customer);
      customer.payments += receivableAmount;
      const row = {
        id: payment.id,
        kind: "collection",
        date: payment.createdAt,
        reference: customerPaymentDisplayReference(payment),
        customer: payment.customer?.name || "Unknown customer",
        customerId: payment.customerId,
        customerBalance: customer.currentBalance,
        amount: receivableAmount,
        debit: receivableAmount,
        credit: 0,
        paymentMethod: method,
        staff: paymentStaff ? userLabel(paymentStaff) : "Recorded payment",
        staffId: paymentStaff?.id || null,
        branch: payment.branch?.name || "",
        transactionId: payment.transactionId,
        linkedSale: payment.sale?.receiptNo || null,
      };
      customer.transactions.push({ ...row, type: "PAYMENT" });
      transactionRows.push(row);
    }

    let cashExpenses = 0;
    const filteredExpenses = [];
    const expenseMethodFilter = requestedMethod === "credit" ? null : requestedMethod;
    for (const expense of allExpenses) {
      const method = normalizedPaymentMethod(expense.paymentMethod);
      if (!paymentMethodMatches(method, expenseMethodFilter)) continue;
      filteredExpenses.push(expense);
      const hasCashImpact = expense.cashImpact !== false && method === "cash";
      if (hasCashImpact) cashExpenses += Number(expense.amount || 0);
      addStaff(expense.User, { expenses: expense.amount });
      transactionRows.push({
        id: expense.id,
        kind: "expense",
        date: expense.date || expense.createdAt,
        reference: expense.reference || expense.id,
        category: expense.category,
        description: expense.description,
        paymentMethod: method,
        account: expense.cashAccount?.name || "",
        accountType: expense.cashAccount?.type || method,
        branch: expense.branch?.name || "",
        staff: userLabel(expense.User),
        staffId: expense.User?.id,
        source: expense.source || "expense",
        journalEntryId: expense.journalEntryId || null,
        cashImpact: hasCashImpact,
        amount: expense.amount,
        debit: 0,
        credit: expense.amount,
        cashAmount: hasCashImpact ? expense.amount : 0,
        creditAmount: expense.amount,
      });
    }

    // Module activity: accrued module revenue rows plus posted rent receipts.
    // Rent receipts also exist as cash-account movements; their references are
    // added to `knownReferences` below so they are not listed twice.
    const rentCollectionReferences = [];
    if (includeModuleActivity) {
      for (const row of rentCollections || []) {
        const amount = toMoney(row.amount);
        if (!(amount > 0)) continue;
        rentCollectionReferences.push(row.reference);
        const movement = cashMovementsByReference.get(row.reference) || cashMovementsByReference.get(row.invoice);
        const paymentStaff = movement?.User || null;
        if (paymentStaff) addStaff(paymentStaff, { collections: amount });
        const customerRow = addCustomer({ name: row.customer, id: row.customerId || null });
        customerRow.payments += amount;
        debtCollections += amount;
        transactionRows.push({
          id: `rent-payment-${row.reference || row.invoice || amount}`,
          kind: "collection",
          date: row.createdAt,
          reference: row.reference || row.invoice || null,
          customer: row.customer || "Unknown customer",
          customerId: row.customerId || null,
          customerBalance: customerRow.currentBalance,
          amount,
          debit: amount,
          credit: 0,
          paymentMethod: normalizedPaymentMethod(row.paymentMethod || "cash"),
          staff: paymentStaff ? userLabel(paymentStaff) : "Recorded payment",
          staffId: paymentStaff?.id || null,
          branch: row.branch || "",
          linkedSale: null,
        });
      }
      for (const row of moduleRevenue.rows || []) {
        const amount = toMoney(row.amount);
        if (!(amount > 0)) continue;
        transactionRows.push({
          id: row.id,
          kind: "module-revenue",
          date: row.date,
          reference: row.reference || null,
          customer: row.customer || "",
          module: row.module || "Operations",
          description: row.description || "Module revenue",
          amount,
          revenue: amount,
          taxAmount: 0,
          cogs: 0,
          cashAmount: 0,
          creditAmount: 0,
          debit: 0,
          credit: amount,
          paymentMethod: "accrual",
          status: row.status || "Posted",
        });
      }
    }

    const knownReferences = new Set([
      ...sales.flatMap((sale) => [sale.id, sale.receiptNo].filter(Boolean)),
      ...creditSales.flatMap((sale) => [sale.id, sale.receiptNo].filter(Boolean)),
      ...payments.flatMap((payment) => [payment.id, payment.reference, payment.transactionId, payment.sale?.receiptNo].filter(Boolean)),
      ...filteredExpenses.flatMap((expense) => [expense.id, expense.reference, expense.journalEntryId].filter(Boolean)),
      ...rentCollectionReferences,
    ]);
    // Actual till movements determine cash, independently of sales adjustments.
    const accountMovementMap = new Map();

    for (const movement of cashTransactions) {
      const direction = cashMovementDirection(movement.type);
      const accountType = String(movement.account?.type || "").toLowerCase();
      const amount = Number(movement.amount || 0);
      const isDebit = direction === "in" || direction === "transfer-in";
      const accountStats = accountMovementMap.get(movement.accountId) || { cashIn: 0, cashOut: 0, transferIn: 0, transferOut: 0, debit: 0, credit: 0, lastBalance: null };
      if (direction === "transfer-in") accountStats.transferIn += amount;
      else if (direction === "transfer-out") accountStats.transferOut += amount;
      else if (direction === "in") accountStats.cashIn += amount;
      else accountStats.cashOut += amount;
      if (isDebit) accountStats.debit += amount;
      else accountStats.credit += amount;
      accountStats.lastBalance = Number(movement.balanceAfter || 0);
      accountMovementMap.set(movement.accountId, accountStats);

      if (knownReferences.has(movement.reference)) continue;
      transactionRows.push({
        id: movement.id,
        kind: direction.includes("transfer") ? "transfer" : "cash-movement",
        date: movement.createdAt,
        reference: movement.reference || movement.id,
        description: movement.description,
        account: movement.account?.name,
        accountType,
        branch: movement.account?.branch?.name || "",
        staff: userLabel(movement.User),
        staffId: movement.User?.id,
        amount: movement.amount,
        debit: isDebit ? movement.amount : 0,
        credit: isDebit ? 0 : movement.amount,
        balanceAfter: movement.balanceAfter,
        direction,
        paymentMethod: normalizedPaymentMethod(movement.account?.type || "cash"),
      });
    }

    const cashSales = salesBreakdown.cash;
    const cashBalances = accountCashBalances(cashAccounts, cashTransactions, laterMovements);
    const openingByAccount = new Map([...cashBalances].map(([id, balance]) => [id, balance.opening]));
    const openingCash = cashAccounts.filter((account) => account.type === "cash")
      .reduce((sum, account) => sum + Number(openingByAccount.get(account.id) || 0), 0);
    const cashMovement = summarizeCashMovements(cashTransactions, openingCash, {
      saleReferences: new Set([
        ...sales.flatMap((sale) => [sale.id, sale.receiptNo]),
        ...payments.filter(isPaidAtSaleCustomerPayment).flatMap((payment) => [payment.id, payment.reference, payment.transactionId]),
      ].filter(Boolean)),
      collectionReferences: new Set(payments.filter((payment) => !isPaidAtSaleCustomerPayment(payment))
        .flatMap((payment) => [payment.id, payment.reference, payment.transactionId]).filter(Boolean)),
      walletDepositReferences,
      expenseReferences: new Set(allExpenses.flatMap((expense) => [expense.id, expense.reference, expense.journalEntryId]).filter(Boolean)),
    });
    const { cashReceived, cashAtHand, netCashMovement } = cashMovement;
    const cashLedger = cashTransactions.filter((movement) => movement.account?.type === "cash")
      .map((movement) => ({ ...financialCashMovementRow(movement, isCustomerWalletDepositMovement(movement, walletDepositReferences)), kind: "cash-movement" }));
    const expensesTotal = toMoney(filteredExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0));
    salesReturns = toMoney(salesReturns);
    creditNoteAdjustments = toMoney(creditNoteAdjustments);
    posReturnAdjustments = toMoney(posReturnAdjustments);
    returnedTax = toMoney(returnedTax);
    const revenue = toMoney(netRevenue);
    cogs = toMoney(cogs);
    const moduleRevenueTotal = includeModuleActivity ? toMoney(moduleRevenue.revenue || 0) : 0;
    const moduleCogsTotal = includeModuleActivity ? toMoney(moduleRevenue.cogs || 0) : 0;
    const totalRevenue = toMoney(revenue + moduleRevenueTotal);
    const totalCogs = toMoney(cogs + moduleCogsTotal);
    const grossProfit = toMoney(totalRevenue - totalCogs);
    const netProfit = toMoney(grossProfit - expensesTotal);
    const staffTills = cashAccounts.map((account) => {
      const stats = accountMovementMap.get(account.id) || { cashIn: 0, cashOut: 0, transferIn: 0, transferOut: 0, debit: 0, credit: 0, lastBalance: null };
      const netMovement = stats.cashIn + stats.transferIn - stats.cashOut - stats.transferOut;
      const closingBalance = cashBalances.get(account.id)?.closing || 0;
      const openingBalance = openingByAccount.has(account.id) ? openingByAccount.get(account.id) : closingBalance - netMovement;
      const assignedUsers = account.AssignedUsers || [];
      assignedUsers.forEach((user) => addStaff(user, { cashHeld: closingBalance / Math.max(assignedUsers.length, 1) }));
      return {
        id: account.id,
        name: account.name,
        type: account.type,
        staff: assignedUsers.map(userLabel).join(", ") || "Unassigned",
        openingCash: openingBalance,
        cashIn: stats.cashIn,
        cashOut: stats.cashOut,
        cashTransfersIn: stats.transferIn,
        cashTransfersOut: stats.transferOut,
        debit: stats.debit,
        credit: stats.credit,
        expectedClosing: closingBalance,
        balance: closingBalance,
      };
    });

    res.json({
      header: {
        date: businessDayKey(start, tenant?.tradingHours, timeZone) || localDateAt(start, timeZone),
        businessName: tenant?.name || "Business",
        businessEmail: tenant?.email || "",
        businessPhone: tenant?.phone || "",
        businessAddress: tenant?.address || "",
        branch: scope.branch?.name || "All authorized branches",
        status: "Open",
        generatedBy: userLabel(req.user),
      },
      filters: { from: start.toISOString(), to: end.toISOString(), branchId: scope.branchId || "all", userId, customerId, paymentMethod: req.query.paymentMethod || "all" },
      note: "Sales returns and credit notes reduce net revenue. Cash refunds are reconciled from their actual cash-account movements; stock-only return records are not counted as a second refund.",
      reportNotes: [
        "Sales returns and credit notes reduce net revenue. Returned inventory reduces cost of goods sold only when a linked stock return is recorded.",
        "Cash refunds are reconciled from cash-account movements and are not counted a second time as sales expenses.",
      ],
      summary: {
        totalSales: toMoney(totalSales),
        grossSales: toMoney(totalSales),
        unpaidTabCount,
        unpaidTabAmount: toMoney(unpaidTabAmount),
        salesReturns,
        creditNoteAdjustments,
        posReturnAdjustments,
        returnedTax,
        netSales: totalRevenue,
        taxCollected: toMoney(taxCollected),
        revenue: totalRevenue,
        salesRevenue: revenue,
        moduleRevenue: moduleRevenueTotal,
        cashSales: toMoney(cashSales),
        creditSales: toMoney(salesBreakdown.credit),
        accrualSales: toMoney(salesBreakdown.accrual || 0),
        mobileMoneySales: toMoney(salesBreakdown.mobile_money),
        bankSales: toMoney(salesBreakdown.bank),
        cardSales: toMoney(salesBreakdown.card),
        debtCollections: toMoney(debtCollections),
        walletDeposits: toMoney(walletDepositTotal),
        walletDepositCount,
        cashReceived,
        cashAtHand,
        netCashMovement,
        expenses: expensesTotal,
        operatingExpenses: expensesTotal,
        grossProfit,
        netProfit,
        customersServed: customerMap.size + (includeModuleActivity ? new Set((moduleRevenue.rows || []).map((row) => row.customer).filter(Boolean)).size : 0),
        transactionCount: transactionRows.length,
      },
      cashMovement,
      cashLedger,
      profitability: { grossSales: toMoney(totalSales), salesReturns, creditNoteAdjustments, posReturnAdjustments, returnedTax, netSales: totalRevenue, taxCollected: toMoney(taxCollected), revenue: totalRevenue, salesRevenue: revenue, moduleRevenue: moduleRevenueTotal, cogs: totalCogs, costOfSales: totalCogs, returnedCogs: toMoney(returnedCogs), grossProfit, expenses: expensesTotal, operatingExpenses: expensesTotal, netProfit },
      accountingReconciliation: {
        salesReturns: { creditNotes: creditNoteAdjustments, posReturns: posReturnAdjustments, total: salesReturns },
        tax: {
          returnedTax,
          snapshotAdjustments: taxSnapshotAdjustments,
          estimatedAdjustments: estimatedTaxAdjustments,
          status: estimatedTaxAdjustments ? "estimated_from_original_sale" : taxSnapshotAdjustments ? "recorded_at_transaction" : "no_return_tax_adjustment",
          note: estimatedTaxAdjustments ? "Some legacy return records do not store original line-level tax; their tax reversal is proportionally estimated from the linked sale." : null,
        },
        costing: {
          historicalCostFallbackLines,
          status: historicalCostFallbackLines ? "estimated_for_legacy_lines" : "sale_cost_snapshots_available",
        },
      },
      customerActivity: [...customerMap.values()].sort((a, b) => (b.cashSales + b.creditSales + b.payments + (b.unpaidSales || 0)) - (a.cashSales + a.creditSales + a.payments + (a.unpaidSales || 0))),
      staffActivity: [...staffMap.values()].sort((a, b) => (b.sales + (b.unpaidSales || 0)) - (a.sales + (a.unpaidSales || 0))),
      productActivity: [...productMap.values()].sort((a, b) => (b.salesValue - a.salesValue) || (b.quantitySold - a.quantitySold)),
      expenses: filteredExpenses.map(expenseReportRow),
      transactions: transactionRows
        .map((row) => ({
          ...row,
          businessDate: businessDayKey(row.date, tenant?.tradingHours, timeZone) || localDateAt(new Date(row.date), timeZone),
        }))
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
      staffTills,
      branches,
      pagination: { returned: transactionRows.length, total: transactionRows.length, truncated: false },
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Daily business report error:", err);
    handleBranchError(res, err);
  }
});

// Daily business reporting is handled above.

// ==================== SALES REPORTS ====================
router.get("/sales/summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const dateFilter = {};
    if (req.query.from || req.query.to) {
      const tenant = await prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { timezone: true, tradingHours: true } });
      const fromDate = req.query.from || req.query.to;
      const toDate = req.query.to || req.query.from;
      const { start, end } = dayRange(fromDate, toDate, tenant?.timezone || "Africa/Kampala", tenant?.tradingHours);
      dateFilter.createdAt = {
        ...(req.query.from ? { gte: start } : {}),
        ...(req.query.to ? { lte: end } : {}),
      };
    }
    const where = scopedCollectedSaleWhere(req, s, dateFilter);
    const [agg, recordAgg, count, recordCount, moduleRevenue] = await Promise.all([
      prisma.sale.aggregate({ where, _sum: { total: true, discount: true, cashDiscount: true, tax: true, subtotal: true } }),
      salesView.aggregate({ where, _sum: { total: true, discount: true, cashDiscount: true, tax: true, subtotal: true } }),
      prisma.sale.count({ where }),
      salesView.count({ where }),
      moduleRevenueForRequest(req, s, dateFilter.createdAt || null),
    ]);
    const summary = summarizeSalesAggregates(agg, recordAgg, count, recordCount);
    const totalCount = Number(count || 0) + Number(recordCount || 0) + moduleRevenue.rows.length;
    const totalRevenue = toMoney(summary.totalRevenue + moduleRevenue.revenue);
    const grossSales = toMoney(summary.grossSales + moduleRevenue.revenue);
    res.json({
      ...summary,
      count: totalCount,
      grossSales,
      totalRevenue,
      salesRevenue: summary.totalRevenue,
      moduleRevenue: moduleRevenue.revenue,
      journalRevenue: moduleRevenue.journalRevenue,
      nonJournalRevenue: moduleRevenue.nonJournalRevenue,
      avgSale: totalCount ? totalRevenue / totalCount : 0,
      avgGrossSale: totalCount ? grossSales / totalCount : 0,
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/daily", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ 
        where,
        include: { items: { include: { product: { select: { cost: true } } } } },
        orderBy: { createdAt: 'asc' }
      }),
      salesView.findMany({
        where,
        include: { items: { include: { product: { select: { cost: true } } } } },
        orderBy: { createdAt: 'asc' }
      }),
    ]);
    
    // Combine and normalize status field, then transform
    const allSales = [...sales, ...saleRecords].map(sale => ({
      ...sale,
      grossSales: Number(sale.total || 0),
      revenue: saleNetRevenue(sale),
      status: saleStatus(sale)
    })).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const enriched = transformSalesData(allSales);
    const moduleRevenue = await moduleRevenueForRequest(req, s, df(req, "date").date || null);
    const summary = allSales.reduce((result, sale) => {
      const total = Number(sale.total || 0);
      const revenue = saleNetRevenue(sale);
      const method = normalizedPaymentMethod(sale.paymentMethod);
      const paid = sale.amountPaid === undefined || sale.amountPaid === null ? total : Math.min(total, Number(sale.amountPaid || 0));
      const credit = sale.paymentStatus || sale.customerId ? Math.max(0, total - paid) : 0;
      const cogs = saleCogs(sale);

      result.totalSales += 1;
      result.grossSales += total;
      result.totalRevenue += revenue;
      result.totalTax += Number(sale.tax || 0);
      result.totalCogs += cogs;
      result.cashSales += sale.paymentStatus ? (method === 'cash' ? paid : 0) : (method === 'cash' ? total : 0);
      result.creditSales += credit;
      result.mobileMoneySales += sale.paymentStatus ? (method === 'mobile_money' ? paid : 0) : (method === 'mobile_money' ? total : 0);
      result.bankSales += sale.paymentStatus ? (method === 'bank' ? paid : 0) : (method === 'bank' ? total : 0);
      result.cardSales += sale.paymentStatus ? (method === 'card' ? paid : 0) : (method === 'card' ? total : 0);
      return result;
    }, { totalSales: 0, grossSales: 0, totalRevenue: 0, totalTax: 0, totalCogs: 0, cashSales: 0, creditSales: 0, mobileMoneySales: 0, bankSales: 0, cardSales: 0 });
    summary.grossProfit = summary.totalRevenue - summary.totalCogs;
    const totalRevenue = toMoney(summary.totalRevenue + moduleRevenue.revenue);
    const totalSalesCount = summary.totalSales + moduleRevenue.rows.length;
    enriched.summary = {
      ...(enriched.summary || {}),
      ...summary,
      totalRevenue,
      salesRevenue: toMoney(summary.totalRevenue),
      moduleRevenue: moduleRevenue.revenue,
      count: totalSalesCount,
      avgSale: totalSalesCount ? totalRevenue / totalSalesCount : 0,
    };
    enriched.moduleRevenue = moduleRevenue.rows;
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/weekly", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tenant = await prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { timezone: true, tradingHours: true } });
    const timeZone = tenant?.timezone || "Africa/Kampala";
    const defaults = currentWeekRange(businessDayKey(new Date(), tenant?.tradingHours, timeZone) || localDateAt(new Date(), timeZone));
    const from = req.query.from || defaults.from;
    const to = req.query.to || (req.query.from ? req.query.from : defaults.to);
    const { start, end } = dayRange(from, to, timeZone, tenant?.tradingHours);
    const duration = end.getTime() - start.getTime() + 1;
    const previousWhere = { gte: new Date(start.getTime() - duration), lte: new Date(start.getTime() - 1) };
    const where = scopedCollectedSaleWhere(req, s, { createdAt: { gte: start, lte: end } });
    const priorWhere = scopedCollectedSaleWhere(req, s, { createdAt: previousWhere });
    const [sales, saleRecords, previousSales, previousSaleRecords, moduleRevenue, previousModuleRevenue] = await Promise.all([
      prisma.sale.findMany({ where, select: { id: true, receiptNo: true, total: true, discount: true, cashDiscount: true, tax: true, status: true, createdAt: true, customerName: true, paymentMethod: true, items: { select: { productId: true, quantity: true, price: true, total: true, productRevenue: true, serviceRevenue: true, taxAmount: true, discount: true, cashDiscount: true, unitName: true, product: { select: { id: true, name: true, itemType: true } } } }, user: { select: { id: true, fname: true, lname: true } }, branch: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
      salesView.findMany({ where, select: { id: true, receiptNo: true, total: true, discount: true, cashDiscount: true, tax: true, paymentStatus: true, amountPaid: true, customerId: true, customer: { select: { id: true, name: true } }, status: true, createdAt: true, paymentMethod: true, items: { select: { productId: true, quantity: true, price: true, total: true, productRevenue: true, serviceRevenue: true, taxAmount: true, discount: true, cashDiscount: true, unitName: true, product: { select: { id: true, name: true, itemType: true } } } }, User: { select: { id: true, fname: true, lname: true } }, branch: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
      prisma.sale.aggregate({ where: priorWhere, _sum: { total: true, tax: true }, _count: true }),
      salesView.aggregate({ where: priorWhere, _sum: { total: true, tax: true }, _count: true }),
      moduleRevenueForRequest(req, s, { gte: start, lte: end }),
      moduleRevenueForRequest(req, s, { gte: previousWhere.gte, lte: previousWhere.lte }),
    ]);
    const allSales = [...sales, ...saleRecords].map(sale => ({
      ...sale,
      grossSales: Number(sale.total || 0),
      revenue: saleNetRevenue(sale),
      status: saleStatus(sale)
    })).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const enriched = transformSalesData(allSales);
    enriched.title = 'Weekly Sales Report';
    const saleById = new Map(allSales.map((sale) => [sale.id, sale]));
    enriched.transactions = enriched.transactions.map((transaction) => {
      const sale = saleById.get(transaction.id);
      if (!sale) return transaction;
      return {
        ...transaction,
        details: null,
        businessDate: businessDayKey(sale.createdAt, req.businessDay?.tradingHours, timeZone) || localDateAt(new Date(sale.createdAt), timeZone),
        customer: sale.customer?.name || sale.customerName || 'Walk-in',
        customerId: sale.customerId || null,
        staff: userLabel(sale.user || sale.User),
        branch: sale.branch?.name || 'Unassigned',
        paymentMethod: normalizedPaymentMethod(sale.paymentMethod),
        item: (sale.items || []).map((item) => item.product?.name || item.customName || 'Unknown item').join('\n') || '—',
        quantity: (sale.items || []).map((item) => Number(item.quantity || 0)).join('\n') || '—',
        items: (sale.items || []).map((item) => {
          const lineTotal = Number(item.total || 0);
          const lineTax = item.taxAmount == null
            ? allocatedAmount(sale.tax, lineTotal, (sale.items || []).reduce((sum, line) => sum + Number(line.total || 0), 0))
            : Number(item.taxAmount || 0);
          return {
            productId: item.product?.id || item.productId,
            product: item.product?.name || item.customName || 'Unknown item',
            itemType: item.product?.itemType || 'product',
            quantity: Number(item.quantity || 0),
            unitName: item.unitName || '',
            unitPrice: Number(item.price || 0),
            grossAmount: toMoney(lineTotal + lineTax),
            revenue: saleItemProductRevenue(item),
            serviceRevenue: saleItemServiceRevenue(item),
            tax: toMoney(lineTax),
            discount: toMoney(Number(item.discount || 0) + Number(item.cashDiscount || 0)),
          };
        }),
        grossAmount: Number(sale.total || 0),
        tax: Number(sale.tax || 0),
        discount: Number(sale.discount || 0) + Number(sale.cashDiscount || 0),
        revenue: saleNetRevenue(sale),
      };
    });
    const previousGrossSales = Number(previousSales?._sum?.total || 0) + Number(previousSaleRecords?._sum?.total || 0);
    const previousRevenue = aggregateNetRevenue(previousSales) + aggregateNetRevenue(previousSaleRecords) + previousModuleRevenue.revenue;
    const previousCount = Number(previousSales?._count || 0) + Number(previousSaleRecords?._count || 0) + previousModuleRevenue.rows.length;
    const totalRevenue = toMoney((enriched.summary?.totalRevenue || 0) + moduleRevenue.revenue);
    const totalSalesCount = (enriched.summary?.totalSales || 0) + moduleRevenue.rows.length;
    if (enriched.summary) {
      enriched.summary = {
        ...enriched.summary,
        totalRevenue,
        salesRevenue: toMoney(enriched.summary.totalRevenue || 0),
        moduleRevenue: moduleRevenue.revenue,
        totalSales: totalSalesCount,
        count: totalSalesCount,
        avgSale: totalSalesCount ? totalRevenue / totalSalesCount : 0,
      };
    }
    enriched.moduleRevenue = moduleRevenue.rows;
    const currentWeekSales = [...sales, ...saleRecords];
    const weeklyTrend = buildWeeklySalesTrend(currentWeekSales, {
      from, to, timeZone,
      resolveDayKey: (date) => businessDayKey(date, tenant?.tradingHours, timeZone) || localDateAt(date, timeZone),
    });
    const byBranch = new Map();
    const byStaff = new Map();
    currentWeekSales.forEach((sale) => {
      const revenue = saleNetRevenue(sale);
      const branchName = sale.branch?.name || 'Unassigned';
      const staffName = userLabel(sale.user || sale.User);
      const branchRow = byBranch.get(branchName) || { name: branchName, salesCount: 0, revenue: 0 };
      branchRow.salesCount += 1;
      branchRow.revenue += revenue;
      byBranch.set(branchName, branchRow);
      const staffRow = byStaff.get(staffName) || { name: staffName, salesCount: 0, revenue: 0 };
      staffRow.salesCount += 1;
      staffRow.revenue += revenue;
      byStaff.set(staffName, staffRow);
    });
    enriched.weeklyTrend = weeklyTrend;
    enriched.period = { from, to, timeZone };
    enriched.comparison = {
      previousGrossSales,
      previousRevenue,
      previousSalesCount: previousCount,
      grossSalesChange: percentageChange(enriched.summary.grossSales, previousGrossSales),
      revenueChange: percentageChange(enriched.summary.totalRevenue, previousRevenue),
      salesCountChange: percentageChange(enriched.summary.totalSales, previousCount),
    };
    enriched.breakdowns = {
      branches: [...byBranch.values()].map((row) => ({ ...row, revenue: toMoney(row.revenue) })).sort((a, b) => b.revenue - a.revenue),
      staff: [...byStaff.values()].map((row) => ({ ...row, revenue: toMoney(row.revenue) })).sort((a, b) => b.revenue - a.revenue),
    };
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/monthly", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords, moduleRevenue] = await Promise.all([
      prisma.sale.findMany({ where, select: { id: true, receiptNo: true, total: true, discount: true, tax: true, status: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      salesView.findMany({ where, select: { id: true, receiptNo: true, total: true, discount: true, tax: true, paymentStatus: true, status: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
      moduleRevenueForRequest(req, s, df(req, "date").date || null),
    ]);
    const allSales = [...sales, ...saleRecords].map(sale => ({
      ...sale,
      grossSales: Number(sale.total || 0),
      revenue: saleNetRevenue(sale),
      status: saleStatus(sale)
    })).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const enriched = transformSalesData(allSales);
    enriched.title = 'Monthly Sales Report';
    const totalRevenue = toMoney((enriched.summary?.totalRevenue || 0) + moduleRevenue.revenue);
    const totalSalesCount = (enriched.summary?.totalSales || 0) + moduleRevenue.rows.length;
    if (enriched.summary) {
      enriched.summary = {
        ...enriched.summary,
        totalRevenue,
        salesRevenue: toMoney(enriched.summary.totalRevenue || 0),
        moduleRevenue: moduleRevenue.revenue,
        totalSales: totalSalesCount,
        count: totalSalesCount,
        avgSale: totalSalesCount ? totalRevenue / totalSalesCount : 0,
      };
    }
    enriched.moduleRevenue = moduleRevenue.rows;
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/by-product", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords, moduleRevenue] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      salesView.findMany({ where, include: { items: { include: { product: true } } } }),
      moduleRevenueForRequest(req, s, df(req, "date").date || null),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const name = item.product?.name || item.customName || "Unknown";
        if (!map[name]) map[name] = { product: name, quantity: 0, revenue: 0, cost: 0, profit: 0 };
        map[name].quantity += item.quantity;
        map[name].revenue += item.total;
        map[name].cost += saleLineCogs(item);
        map[name].profit = map[name].revenue - map[name].cost;
      });
    });
    for (const row of moduleRevenue.rows) {
      const name = row.module || 'Operations';
      if (!map[name]) map[name] = { product: name, quantity: 0, revenue: 0, cost: 0, profit: 0 };
      map[name].revenue += row.amount;
      map[name].profit += row.amount;
    }
    res.json({ data: Object.values(map).map((row) => ({ ...row, revenue: toMoney(row.revenue), cost: toMoney(row.cost), profit: toMoney(row.profit) })).sort((a, b) => b.revenue - a.revenue), moduleRevenue: moduleRevenue.revenue });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/by-category", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords, moduleRevenue] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: { include: { category: true } } } } } }),
      salesView.findMany({ where, include: { items: { include: { product: { include: { category: true } } } } } }),
      moduleRevenueForRequest(req, s, df(req, "date").date || null),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const cat = item.product?.category?.name || "Uncategorized";
        if (!map[cat]) map[cat] = { category: cat, quantity: 0, revenue: 0 };
        map[cat].quantity += item.quantity;
        map[cat].revenue += item.total;
      });
    });
    for (const row of moduleRevenue.rows) {
      const cat = row.module || 'Operations';
      if (!map[cat]) map[cat] = { category: cat, quantity: 0, revenue: 0 };
      map[cat].revenue += row.amount;
    }
    res.json({ data: Object.values(map).map((row) => ({ ...row, revenue: toMoney(row.revenue) })).sort((a, b) => b.revenue - a.revenue), moduleRevenue: moduleRevenue.revenue });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/by-customer", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const [records, moduleRevenue] = await Promise.all([
      salesView.findMany({ where: scopedCollectedSaleWhere(req, s), include: { customer: true } }),
      moduleRevenueForRequest(req, s, df(req, "date").date || null),
    ]);
    const map = {};
    records.forEach((r) => {
      const name = r.customer?.name || "Walk-in";
      if (!map[name]) map[name] = { customer: name, count: 0, total: 0, balance: 0 };
      map[name].count++; map[name].total += r.total; map[name].balance += r.balance || 0;
    });
    for (const row of moduleRevenue.rows) {
      const name = row.customer || row.module || 'Operations';
      if (!map[name]) map[name] = { customer: name, count: 0, total: 0, balance: 0 };
      map[name].count++; map[name].total += row.amount;
    }
    res.json({ data: Object.values(map).map((row) => ({ ...row, total: toMoney(row.total), balance: toMoney(row.balance) })).sort((a, b) => b.total - a.total), moduleRevenue: moduleRevenue.revenue });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/by-user", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { user: { select: { fname: true, lname: true } } } }),
      salesView.findMany({ where, include: { User: { select: { fname: true, lname: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      const u = sale.user || sale.User;
      const name = `${u?.fname || ""} ${u?.lname || ""}`.trim() || "Unknown";
      if (!map[name]) map[name] = { user: name, count: 0, revenue: 0, discount: 0 };
      map[name].count++; map[name].revenue += sale.total; map[name].discount += sale.discount || 0;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/by-branch", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { branch: { select: { name: true } } } }),
      salesView.findMany({ where, include: { branch: { select: { name: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      const name = sale.branch?.name || "Unassigned";
      if (!map[name]) map[name] = { branch: name, count: 0, revenue: 0, discount: 0 };
      map[name].count++; map[name].revenue += sale.total; map[name].discount += sale.discount || 0;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/discounts", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const discountWhere = { ...df(req), OR: [{ discount: { gt: 0 } }, { cashDiscount: { gt: 0 } }] };
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({
        where: scopedCollectedSaleWhere(req, s, discountWhere),
        include: {
          items: { include: { product: { select: { name: true } } } },
          user: { select: { fname: true, lname: true } },
          branch: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      salesView.findMany({
        where: scopedCollectedSaleWhere(req, s, discountWhere),
        include: {
          items: { include: { product: { select: { name: true } } } },
          User: { select: { fname: true, lname: true } },
          branch: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const discountedRecords = [...sales, ...saleRecords].filter((sale) => {
      const invoiceDiscount = Number(sale.discount || 0) + Number(sale.cashDiscount || 0);
      const lineDiscount = (sale.items || []).reduce((sum, item) => sum + Number(item.discount || 0) + Number(item.cashDiscount || 0), 0);
      return invoiceDiscount > 0 || lineDiscount > 0;
    });

    const byUser = {};
    const byBranch = {};
    const byProduct = {};
    const byDate = {};
    const data = discountedRecords.map((sale) => {
      const userName = `${sale.user?.fname || sale.User?.fname || ""} ${sale.user?.lname || sale.User?.lname || ""}`.trim() || "Unknown";
      const branchName = sale.branch?.name || "Unassigned";
      const date = businessDayKey(sale.createdAt, req.businessDay?.tradingHours, req.businessDay?.timeZone) || new Date(sale.createdAt).toISOString().slice(0, 10);
      const invoiceDiscount = Number(sale.discount || 0) + Number(sale.cashDiscount || 0);
      const lineDiscount = (sale.items || []).reduce((sum, item) => sum + Number(item.discount || 0) + Number(item.cashDiscount || 0), 0);
      const totalDiscount = invoiceDiscount + lineDiscount;
      const productNames = (sale.items || []).filter((item) => (Number(item.discount || 0) + Number(item.cashDiscount || 0)) > 0).map((item) => item.product?.name || item.customName || "Unknown");

      byUser[userName] = (byUser[userName] || 0) + totalDiscount;
      byBranch[branchName] = (byBranch[branchName] || 0) + totalDiscount;
      byDate[date] = (byDate[date] || 0) + totalDiscount;
      productNames.forEach((pName) => {
        byProduct[pName] = (byProduct[pName] || 0) + totalDiscount / Math.max(1, productNames.length);
      });

      return {
        receiptNo: sale.receiptNo,
        status: sale.status,
        discount: totalDiscount,
        total: sale.total,
        user: userName,
        branch: branchName,
        date,
        product: productNames.length ? productNames.join(", ") : "—",
      };
    });

    const totalDiscount = data.reduce((a, x) => a + x.discount, 0);
    res.json({
      data,
      summary: {
        count: data.length,
        totalDiscount,
        grossSales: discountedRecords.reduce((a, x) => a + Number(x.subtotal || 0), 0),
        netSales: discountedRecords.reduce((a, x) => a + Number(x.total || 0), 0),
        byUser,
        byBranch,
        byProduct,
        byDate,
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/sales/returns", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const returns = await prisma.saleReturn.findMany({
      where: scopedWhere(s, {
        ...df(req),
        saleId: { not: null },
        status: "completed",
        refundMethod: { not: "credit_note_stock" },
      }),
      select: {
        id: true,
        returnNo: true,
        total: true,
        reason: true,
        refundMethod: true,
        createdAt: true,
        items: { select: { quantity: true, product: { select: { name: true } } } },
        sale: { select: { receiptNo: true, customerName: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    
    const allReturns = returns.map((ret) => ({
      id: ret.id,
      receiptNo: ret.returnNo,
      originalReceiptNo: ret.sale?.receiptNo,
      total: ret.total,
      revenue: ret.total,
      tax: 0,
      discount: 0,
      paymentMethod: ret.refundMethod,
      status: "Returned",
      createdAt: ret.createdAt,
      itemCount: ret.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      items: ret.items.map((item) => item.product?.name).filter(Boolean).join(", "),
      customerName: ret.sale?.customerName || "Walk-in Customer",
      reason: ret.reason || "",
    }));
    
    const enriched = transformSalesData(allReturns);
    enriched.title = 'Returns & Refunds Report';
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

// ==================== MANUFACTURING REPORTS ====================
router.get("/manufacturing/summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req));
    const [orders, waste, recipes] = await Promise.all([
      prisma.productionOrder.findMany({ where, include: { product: true } }),
      prisma.productionWaste.findMany({ where, include: { product: true } }),
      prisma.recipe.findMany({ where, include: { product: true, ingredients: true } }),
    ]);

    const summary = {
      count: orders.length,
      completedCount: orders.filter((o) => o.status === "completed").length,
      inProgressCount: orders.filter((o) => o.status === "in_progress").length,
      totalQuantity: orders.reduce((sum, order) => sum + Number(order.quantity || 0), 0),
      actualQuantity: orders.reduce((sum, order) => sum + Number(order.actualQuantity || 0), 0),
      totalStandardCost: orders.reduce((sum, order) => sum + Number(order.standardCost || 0), 0),
      totalActualCost: orders.reduce((sum, order) => sum + Number(order.actualCost || order.totalCost || 0), 0),
      totalLaborCost: orders.reduce((sum, order) => sum + Number(order.laborCost || 0), 0),
      totalOverheadCost: orders.reduce((sum, order) => sum + Number(order.overheadCost || 0), 0),
      costVariance: orders.reduce((sum, order) => sum + (Number(order.actualCost || order.totalCost || 0) - Number(order.standardCost || 0)), 0),
      totalExpectedYield: orders.reduce((sum, order) => sum + Number(order.expectedYield || 0), 0),
      totalActualYield: orders.reduce((sum, order) => sum + Number(order.actualYield || 0), 0),
      passedQc: orders.filter((o) => o.qualityStatus === "passed").length,
      failedQc: orders.filter((o) => o.qualityStatus === "failed").length,
      wasteQty: waste.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      wasteCost: waste.reduce((sum, item) => sum + Number(item.totalCost || 0), 0),
      recipeCount: recipes.length,
    };

    res.json({ data: [{ ...summary }], summary });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/manufacturing/by-product", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const orders = await prisma.productionOrder.findMany({ where: scopedWhere(s, df(req)), include: { product: true } });
    const grouped = Object.values(orders.reduce((acc, order) => {
      const key = order.product?.name || "Unknown";
      if (!acc[key]) acc[key] = { product: key, orders: 0, quantity: 0, actualQuantity: 0, totalCost: 0, standardCost: 0, actualCost: 0, costVariance: 0, completed: 0, passedQc: 0, failedQc: 0 };
      acc[key].orders += 1;
      acc[key].quantity += Number(order.quantity || 0);
      acc[key].actualQuantity += Number(order.actualQuantity || 0);
      acc[key].totalCost += Number(order.totalCost || 0);
      acc[key].standardCost += Number(order.standardCost || 0);
      acc[key].actualCost += Number(order.actualCost || order.totalCost || 0);
      acc[key].costVariance += Number(order.actualCost || order.totalCost || 0) - Number(order.standardCost || 0);
      if (order.status === "completed") acc[key].completed += 1;
      if (order.qualityStatus === "passed") acc[key].passedQc += 1;
      if (order.qualityStatus === "failed") acc[key].failedQc += 1;
      return acc;
    }, {}));
    res.json({ data: grouped.sort((a, b) => b.totalCost - a.totalCost) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/manufacturing/waste", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const waste = await prisma.productionWaste.findMany({ where: scopedWhere(s, df(req)), include: { productionOrder: true, product: true } });
    const data = waste.map((item) => ({ orderNo: item.productionOrder?.orderNo || "—", product: item.product?.name || "Unspecified", quantity: item.quantity, totalCost: item.totalCost, reason: item.reason || "—", date: item.createdAt }));
    res.json({ data, summary: { count: data.length, totalWasteQty: data.reduce((sum, item) => sum + Number(item.quantity || 0), 0), totalWasteCost: data.reduce((sum, item) => sum + Number(item.totalCost || 0), 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/manufacturing/cost-analysis", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const orders = await prisma.productionOrder.findMany({ where: scopedWhere(s, df(req)), include: { product: true, recipe: true, wasteRecords: true } });
    const data = orders.map((order) => ({
      orderNo: order.orderNo,
      product: order.product?.name || "Unknown",
      quantity: order.quantity,
      actualQuantity: order.actualQuantity || 0,
      standardCost: Number(order.standardCost || 0),
      actualCost: Number(order.actualCost || order.totalCost || 0),
      costVariance: Number(order.actualCost || order.totalCost || 0) - Number(order.standardCost || 0),
      laborCost: Number(order.laborCost || 0),
      overheadCost: Number(order.overheadCost || 0),
      totalCost: order.totalCost,
      wasteQty: order.wasteQty || 0,
      wasteCost: order.wasteRecords.reduce((sum, item) => sum + Number(item.totalCost || 0), 0),
      expectedYield: Number(order.expectedYield || 0),
      actualYield: Number(order.actualYield || 0),
      yieldVariance: Number(order.actualYield || 0) - Number(order.expectedYield || 0),
      qualityStatus: order.qualityStatus || "pending",
      batchNumber: order.batchNumber || "—",
      recipe: order.recipe?.name || "—",
    }));
    res.json({ data, summary: {
      count: data.length,
      totalCost: data.reduce((sum, item) => sum + Number(item.totalCost || 0), 0),
      totalStandardCost: data.reduce((sum, item) => sum + item.standardCost, 0),
      totalActualCost: data.reduce((sum, item) => sum + item.actualCost, 0),
      totalCostVariance: data.reduce((sum, item) => sum + item.costVariance, 0),
      totalLaborCost: data.reduce((sum, item) => sum + item.laborCost, 0),
      totalOverheadCost: data.reduce((sum, item) => sum + item.overheadCost, 0),
      totalWasteCost: data.reduce((sum, item) => sum + Number(item.wasteCost || 0), 0),
      passedQc: data.filter((item) => item.qualityStatus === "passed").length,
      failedQc: data.filter((item) => item.qualityStatus === "failed").length,
    } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/manufacturing/bom", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const recipes = await prisma.recipe.findMany({ where: scopedWhere(s, df(req)), include: { product: true, ingredients: { include: { product: true } } } });
    const data = recipes.map((recipe) => ({
      name: recipe.name,
      product: recipe.product?.name || "Unknown",
      yield: recipe.yield || "—",
      ingredientCount: recipe.ingredients.length,
      ingredientCost: recipe.ingredients.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    }));
    res.json({ data, summary: { count: data.length } });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== INVENTORY REPORTS ====================
router.get("/inventory/stock", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" } }), include: { category: true, branch: { select: { name: true } } }, orderBy: { name: "asc" } });
    const data = products.map((p) => ({ name: p.name, category: p.category?.name || "Uncategorized", quantity: Number(p.quantity || 0), baseUnit: p.baseUnit || "Piece", cost: Number(p.cost || 0), price: Number(p.price || 0), sku: p.sku || "", branch: p.branch?.name || "Unassigned" }));
    res.json({ data, summary: { count: data.length, totalValue: data.reduce((a, p) => a + p.cost * p.quantity, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/valuation", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" } }), include: { category: true, branch: { select: { name: true } } } });
    const byCategoryAndUnit = new Map();
    let totalValue = 0;
    products.forEach((p) => {
      const quantity = Number(p.quantity || 0);
      const cost = Number(p.cost || 0);
      const price = Number(p.price || 0);
      const val = cost * quantity;
      totalValue += val;
      const cat = p.category?.name || "Uncategorized";
      const unit = p.baseUnit || "Piece";
      const key = `${cat}\u0000${unit}`;
      if (!byCategoryAndUnit.has(key)) byCategoryAndUnit.set(key, { category: cat, baseUnit: unit, quantity: 0, costValue: 0, retailValue: 0, productCount: 0 });
      const row = byCategoryAndUnit.get(key);
      row.quantity += quantity;
      row.costValue += val;
      row.retailValue += price * quantity;
      row.productCount += 1;
    });
    res.json({ data: [...byCategoryAndUnit.values()], summary: { totalCostValue: totalValue, totalRetailValue: products.reduce((a, p) => a + Number(p.price || 0) * Number(p.quantity || 0), 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/low-stock", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const allProducts = await prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" } }), include: { category: true, branch: { select: { name: true } } }, orderBy: { quantity: "asc" } });
    const filtered = allProducts.filter((p) => Number(p.quantity || 0) <= Number(p.minStock || 0));
    const data = filtered.map((p) => ({ name: p.name, category: p.category?.name || "Uncategorized", quantity: Number(p.quantity || 0), baseUnit: p.baseUnit || "Piece", minStock: Number(p.minStock || 0), branch: p.branch?.name || "Unassigned" }));
    res.json({ data, summary: { count: data.length } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/out-of-stock", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({
      where: scopedWhere(s, { quantity: { lte: 0 }, itemType: { not: "service" } }),
      include: { category: true, branch: { select: { name: true } } },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
    const data = products.map((p) => ({
      name: p.name,
      sku: p.sku || "",
      category: p.category?.name || "Uncategorized",
      quantity: p.quantity,
      minStock: p.minStock,
      cost: p.cost || 0,
      price: p.price || 0,
      stockValue: Number(p.cost || 0) * Number(p.quantity || 0),
      branch: p.branch?.name || "Unassigned",
      status: p.isActive ? "Active" : "Inactive",
      updatedAt: p.updatedAt,
    }));
    res.json({ data, summary: { count: data.length, activeOutOfStock: data.filter((p) => p.status === "Active").length } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/stock-in", authenticateToken, async (req, res) => {
  try {
    const scope = await getScope(req);
    const [products, purchases, supplierPurchases, storehouseOpenings, branches] = await Promise.all([
      prisma.product.findMany({ where: scopedWhere(scope), select: { id: true, name: true, baseUnit: true, branch: { select: { name: true } } } }),
      prisma.purchaseItem.findMany({ where: { purchase: scopedWhere(scope, df(req)) }, include: { product: { select: { name: true, baseUnit: true } }, purchase: { include: { branch: { select: { name: true } } } } } }),
      prisma.supplierPurchaseItem.findMany({ where: { productId: { not: null }, purchase: scopedWhere(scope, df(req)) }, include: { product: { select: { name: true, baseUnit: true } }, purchase: { include: { branch: { select: { name: true } } } } } }),
      prisma.storehouseMovement.findMany({ where: scopedWhere(scope, { direction: 'opening_stock', ...df(req) }), include: { product: { select: { name: true, baseUnit: true } }, storehouse: { select: { name: true } } } }),
      prisma.branch.findMany({ where: { tenantId: scope.tenantId }, select: { id: true, name: true } }),
    ]);
    const byId = new Map(products.map(product => [product.id, product]));
    const logs = products.length ? await prisma.auditLog.findMany({
      where: { tenantId: scope.tenantId, model: "Product", action: "update", recordId: { in: [...byId.keys()] }, ...df(req) },
    }) : [];
    const rows = [
      ...logs.map(log => {
        const product = byId.get(log.recordId);
        return stockInAuditRow(log, product, log.branchName || product?.branch?.name);
      }),
      ...purchases.map(item => stockInPurchaseRow(item, item.purchase, "Purchase")),
      ...supplierPurchases.map(item => stockInPurchaseRow(item, item.purchase, "Supplier purchase")),
      ...storehouseOpenings.map(movement => stockInStorehouseRow({ ...movement, branchName: branches.find(branch => branch.id === movement.branchId)?.name })),
    ].filter(Boolean);
    const actorIds = [...new Set(rows.map(row => row.actorId).filter(Boolean))];
    const actors = actorIds.length ? await prisma.user.findMany({
      where: { id: { in: actorIds }, OR: [{ tenantId: scope.tenantId }, { ownedTenants: { some: { id: scope.tenantId } } }] },
      select: { id: true, fname: true, lname: true, email: true },
    }) : [];
    const data = formatStockInRows(rows, new Map(actors.map(actor => [actor.id, actor])), req.businessDay?.timeZone || 'Africa/Kampala');
    res.json({ data, summary: { count: data.length }, timeZone: req.businessDay?.timeZone || 'Africa/Kampala' });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/stock-movement", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const [products, sales, receivableSales, purchases, supplierPurchases, saleReturns, transfers, productionOrders, productionWaste] = await Promise.all([
      prisma.product.findMany({ where: scopedWhere(s, { itemType: { not: "service" } }), select: { id: true } }),
      prisma.saleItem.findMany({
        where: { sale: scopedSaleWhere(req, s) },
        include: { product: { select: { id: true, name: true, baseUnit: true } }, sale: { select: { id: true, receiptNo: true, createdAt: true, branch: { select: { name: true } } } } },
      }),
      prisma.saleRecordItem.findMany({
        where: { productId: { not: null }, sale: scopedSaleWhere(req, s) },
        include: { product: { select: { id: true, name: true, baseUnit: true } }, sale: { select: { id: true, receiptNo: true, createdAt: true, branch: { select: { name: true } } } } },
      }),
      prisma.purchaseItem.findMany({
        where: { purchase: scopedWhere(s, df(req)) },
        include: { product: { select: { id: true, name: true, baseUnit: true } }, purchase: { select: { id: true, refNo: true, createdAt: true, branch: { select: { name: true } } } } },
      }),
      prisma.supplierPurchaseItem.findMany({
        where: { productId: { not: null }, purchase: scopedWhere(s, df(req)) },
        include: { product: { select: { id: true, name: true, baseUnit: true } }, purchase: { select: { id: true, refNo: true, createdAt: true, branch: { select: { name: true } } } } },
      }),
      prisma.saleReturnItem.findMany({
        where: { return: scopedWhere(s, { ...df(req), status: { in: stockLedgerSaleReturnStatuses } }) },
        include: { product: { select: { id: true, name: true, baseUnit: true } }, return: { select: { id: true, returnNo: true, createdAt: true, branch: { select: { name: true } } } } },
      }),
      prisma.stockTransferItem.findMany({ where: { transfer: { tenantId: s.tenantId, status: { in: ["in_transit", "received", "cancelled"] }, ...(s.branchId ? { OR: [{ fromBranchId: s.branchId }, { toBranchId: s.branchId }] } : {}) } }, include: { product: { select: { id: true, name: true, baseUnit: true } }, destinationProduct: { select: { id: true, name: true, baseUnit: true } }, transfer: { select: { id: true, transferNo: true, createdAt: true, updatedAt: true, status: true, fromBranchId: true, toBranchId: true, fromBranch: { select: { name: true } }, toBranch: { select: { name: true } } } } } }),
      prisma.productionOrder.findMany({ where: scopedWhere(s, { status: "completed", ...df(req, "updatedAt") }), include: { product: { select: { id: true, name: true, baseUnit: true } }, branch: { select: { name: true } } } }),
      prisma.productionWaste.findMany({ where: { tenantId: s.tenantId, ...df(req), ...(s.branchId ? { productionOrder: { branchId: s.branchId } } : {}) }, include: { product: { select: { id: true, name: true, baseUnit: true } }, productionOrder: { select: { orderNo: true, branch: { select: { name: true } } } } } }),
    ]);
    const productIds = products.map((p) => p.id);
    const adjustmentLogs = productIds.length ? await prisma.auditLog.findMany({ where: { tenantId: s.tenantId, model: "Product", action: "update", recordId: { in: productIds }, ...df(req, "createdAt") }, orderBy: { createdAt: "asc" } }) : [];
    const movements = [];
    const addItemMovement = (item, parent, { type, inbound, quantity, reference }) => movements.push({
      id: `${type}-${parent.id}-${item.id}`, date: parent.createdAt, type, product: item.product?.name || "Unknown",
      quantity, inQty: inbound ? quantity : 0, outQty: inbound ? 0 : quantity, baseUnit: item.product?.baseUnit || "Piece",
      reference: reference || parent.id.slice(-8), branch: parent.branch?.name || "Unassigned",
    });
    for (const item of sales) addItemMovement(item, item.sale, { type: "Sale", inbound: false, quantity: Number(item.quantity || 0) * Number(item.conversionFactor || 1), reference: item.sale.receiptNo });
    for (const item of receivableSales) addItemMovement(item, item.sale, { type: "Credit Sale", inbound: false, quantity: Number(item.quantity || 0) * Number(item.conversionFactor || 1), reference: item.sale.receiptNo });
    for (const item of purchases) addItemMovement(item, item.purchase, { type: "Purchase", inbound: true, quantity: Number(item.quantity || 0), reference: item.purchase.refNo });
    for (const item of supplierPurchases) addItemMovement(item, item.purchase, { type: "Supplier Purchase", inbound: true, quantity: Number(item.quantity || 0), reference: item.purchase.refNo });
    for (const item of saleReturns) addItemMovement(item, item.return, { type: "Sale Return", inbound: true, quantity: Number(item.quantity || 0), reference: item.return.returnNo });
    const inRange = (date) => {
      const range = df(req).createdAt;
      const value = new Date(date).getTime();
      return (!range?.gte || value >= range.gte.getTime()) && (!range?.lte || value <= range.lte.getTime());
    };
    for (const item of transfers) {
      const transfer = item.transfer;
      const addTransfer = (product, date, inbound, branchName, branchId) => {
        if (!product || !inRange(date) || (s.branchId && branchId !== s.branchId)) return;
        const quantity = Number(item.quantity || 0);
        movements.push({ id: `transfer-${transfer.id}-${product.id}-${inbound ? "in" : "out"}`, date, type: inbound ? "Transfer In" : "Transfer Out", product: product.name || "Unknown", quantity, inQty: inbound ? quantity : 0, outQty: inbound ? 0 : quantity, baseUnit: product.baseUnit || "Piece", reference: transfer.transferNo || transfer.id.slice(-8), branch: branchName || "Unassigned" });
      };
      addTransfer(item.product, transfer.createdAt, false, transfer.fromBranch?.name, transfer.fromBranchId);
      if (transfer.status === "cancelled") addTransfer(item.product, transfer.updatedAt, true, transfer.fromBranch?.name, transfer.fromBranchId);
      if (transfer.status === "received") addTransfer(item.destinationProduct || item.product, transfer.updatedAt, true, transfer.toBranch?.name, transfer.toBranchId);
    }
    for (const order of productionOrders) {
      const quantity = Number(order.actualQuantity || order.quantity || 0);
      if (quantity > 0) movements.push({ id: `production-${order.id}`, date: order.updatedAt, type: "Production In", product: order.product?.name || "Unknown", quantity, inQty: quantity, outQty: 0, baseUnit: order.product?.baseUnit || "Piece", reference: order.orderNo, branch: order.branch?.name || "Unassigned" });
    }
    for (const waste of productionWaste) {
      const quantity = Number(waste.quantity || 0);
      if (quantity > 0 && waste.productId) movements.push({ id: `waste-${waste.id}`, date: waste.createdAt, type: "Production Waste", product: waste.product?.name || "Unknown", quantity, inQty: 0, outQty: quantity, baseUnit: waste.product?.baseUnit || "Piece", reference: waste.productionOrder?.orderNo || waste.id.slice(-8), branch: waste.productionOrder?.branch?.name || "Unassigned", reason: waste.reason || "Production waste" });
    }
    const changes = adjustmentLogs.map((log) => ({ log, change: inventoryQuantityChange(log) })).filter(({ change }) => change);
    const adjustmentProducts = changes.length ? await prisma.product.findMany({ where: scopedWhere(s, { id: { in: [...new Set(changes.map(({ log }) => log.recordId))] } }), select: { id: true, name: true, baseUnit: true, branch: { select: { name: true } } } }) : [];
    const byProductId = new Map(adjustmentProducts.map((product) => [product.id, product]));
    for (const { log, change } of changes) {
      const product = byProductId.get(log.recordId);
      if (!product) continue;
      movements.push({ id: `adjustment-${log.id}`, date: log.createdAt, type: "Stock Adjustment", product: product.name, quantity: Math.abs(change.delta), inQty: Math.max(0, change.delta), outQty: Math.max(0, -change.delta), baseUnit: product.baseUnit || "Piece", reference: log.id.slice(-8), branch: product.branch?.name || "Unassigned", reason: log.changes?.stockMovement?.reason || "Manual stock adjustment" });
    }
    movements.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.id.localeCompare(b.id));
    const transactions = movements.map((movement) => {
      return { id: movement.id, date: movement.date, type: movement.type, description: `${movement.product} · ${movement.type}`, details: `Qty: ${movement.quantity} ${movement.baseUnit}${movement.reason ? ` · ${movement.reason}` : ""}`, reference: movement.reference, status: "Recorded", debit: movement.inQty, credit: movement.outQty };
    });
    res.json({ data: movements, summary: summarizeInventoryMovements(movements), transactions, generatedAt: new Date().toISOString() });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/adjustments", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({ where: scopedWhere(s), select: { id: true, name: true, baseUnit: true, branch: { select: { name: true } } } });
    const byId = new Map(products.map((product) => [product.id, product]));
    const logs = products.length ? await prisma.auditLog.findMany({ where: { tenantId: s.tenantId, model: "Product", action: "update", recordId: { in: products.map((product) => product.id) }, ...df(req, "createdAt") }, orderBy: { createdAt: "desc" } }) : [];
    const timeZone = req.businessDay?.timeZone || 'Africa/Kampala';
    let formatter;
    try {
      formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    } catch {
      formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    }
    const data = logs.map((log) => {
      const change = inventoryQuantityChange(log);
      if (!change) return null;
      const product = byId.get(log.recordId);
      const parts = Object.fromEntries(formatter.formatToParts(log.createdAt).map(part => [part.type, part.value]));
      return { id: log.id, product: product?.name || "Unknown", branch: product?.branch?.name || "Unassigned", action: log.changes?.stockMovement?.type || (change.delta > 0 ? "stock_in" : "stock_out"), reason: log.changes?.stockMovement?.reason || "Manual stock adjustment", userEmail: log.userEmail || "Unknown", quantityChange: change.delta, baseUnit: product?.baseUnit || "Piece", beforeQuantity: change.before, afterQuantity: change.after, createdAt: log.createdAt, date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
    }).filter(Boolean);
    res.json({ data, summary: { count: data.length, totalStockIn: data.reduce((sum, row) => sum + Math.max(0, row.quantityChange), 0), totalStockOut: data.reduce((sum, row) => sum + Math.max(0, -row.quantityChange), 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/expiry", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" }, expiryDate: { not: null } }), include: { category: true, branch: { select: { name: true } } }, orderBy: { expiryDate: "asc" } });
    const now = new Date();
    const data = products.map((p) => ({ name: p.name, category: p.category?.name || "Uncategorized", quantity: Number(p.quantity || 0), baseUnit: p.baseUnit || "Piece", branch: p.branch?.name || "Unassigned", expiryDate: p.expiryDate, daysUntilExpiry: calendarDaysBetween(p.expiryDate, now), isExpired: calendarDaysBetween(p.expiryDate, now) < 0 }));
    res.json({ data, summary: { count: data.length, expired: data.filter((p) => p.isExpired).length, expiringSoon: data.filter((p) => !p.isExpired && p.daysUntilExpiry <= 60).length } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/damaged", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const products = await prisma.product.findMany({ where: scopedWhere(s), select: { id: true, name: true, baseUnit: true, branch: { select: { name: true } } } });
    const byId = new Map(products.map((product) => [product.id, product]));
    const logs = products.length ? await prisma.auditLog.findMany({ where: { tenantId: s.tenantId, model: "Product", action: "update", recordId: { in: products.map((product) => product.id) }, ...df(req, "createdAt") }, orderBy: { createdAt: "desc" } }) : [];
    const data = logs.flatMap((log) => {
      const change = inventoryQuantityChange(log);
      const product = byId.get(log.recordId);
      const movement = log.changes?.stockMovement || {};
      if (!change || change.delta >= 0 || !isExplicitDamageReason(movement.reason || log.changes?.reason)) return [];
      return [{ id: log.id, product: product?.name || "Unknown", branch: product?.branch?.name || "Unassigned", reason: movement.reason || log.changes?.reason, quantity: Math.abs(change.delta), baseUnit: product?.baseUnit || "Piece", beforeQuantity: change.before, afterQuantity: change.after, userEmail: log.userEmail || "Unknown", createdAt: log.createdAt }];
    });
    res.json({ data, summary: { count: data.length, quantityLost: data.reduce((sum, row) => sum + row.quantity, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/fast-moving", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedSaleWhere(req, s);
    const [sales, products] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" } }), include: { branch: { select: { name: true } } } }),
    ]);
    const saleRecords = await prisma.saleRecord.findMany({ where, include: { items: { include: { product: true } } } });
    const data = aggregateInventorySales([...sales, ...saleRecords], products).sort((a, b) => b.quantity - a.quantity || a.product.localeCompare(b.product));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/inventory/slow-moving", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedSaleWhere(req, s);
    const [sales, products] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false }, itemType: { not: "service" } }), include: { branch: { select: { name: true } } } }),
    ]);
    const saleRecords = await prisma.saleRecord.findMany({ where, include: { items: { include: { product: true } } } });
    const data = aggregateInventorySales([...sales, ...saleRecords], products, { includeUnsold: true }).sort((a, b) => a.quantity - b.quantity || a.product.localeCompare(b.product));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== FINANCIAL REPORTS ====================
router.get("/financial/profit-loss", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { from, to } = req.query;
    let curStart, curEnd, prevStart, prevEnd;
    if (from && to) {
      curStart = reportStartOfDay(req, from);
      curEnd = reportEndOfDay(req, to);
      const duration = curEnd - curStart;
      prevEnd = new Date(curStart.getTime() - 1);
      prevStart = new Date(prevEnd.getTime() - duration);
    } else {
      const now = new Date();
      curStart = new Date(now.getFullYear(), now.getMonth(), 1);
      curEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      prevEnd = curStart;
    }

    const currentRange = from && to ? { gte: curStart, lte: curEnd } : { gte: curStart, lt: curEnd };
    const [currentData, previousData] = await Promise.all([
      loadFinancialReportData(req, s, currentRange),
      loadFinancialReportData(req, s, { gte: prevStart, lt: prevEnd }),
    ]);
    const current = financialTotalsFromData(currentData);
    const previousTotals = financialTotalsFromData(previousData);
    const pct = (cur, prev) => prev !== 0 ? ((cur - prev) / Math.abs(prev) * 100) : (cur > 0 ? 100 : 0);

    const commentary = [];
    if (previousTotals.revenue > 0) {
      const revChange = pct(current.revenue, previousTotals.revenue);
      if (revChange > 10) commentary.push(`Revenue grew ${revChange.toFixed(1)}% vs previous period.`);
      else if (revChange < -10) commentary.push(`Revenue declined ${revChange.toFixed(1)}% vs previous period.`);
    }
    if (previousTotals.cogs !== 0) {
      const cogsChange = pct(current.cogs, previousTotals.cogs);
      const revChange = pct(current.revenue, previousTotals.revenue);
      if (cogsChange > revChange && cogsChange > 5) commentary.push(`COGS increased faster than revenue (${cogsChange.toFixed(1)}% vs ${revChange.toFixed(1)}%), review price and cost changes.`);
      else if (cogsChange < revChange && cogsChange < 0) commentary.push("COGS reduced while revenue held up, improving gross margin.");
    }
    if (previousTotals.expenses !== 0) {
      const expChange = pct(current.expenses, previousTotals.expenses);
      if (expChange > 20) commentary.push(`Operating expenses increased ${expChange.toFixed(1)}%; open the expense line to inspect categories and staff.`);
      else if (expChange < -15) commentary.push(`Operating expenses reduced by ${Math.abs(expChange).toFixed(1)}%.`);
    }
    if (previousTotals.netProfit !== 0) {
      const profitChange = pct(current.netProfit, previousTotals.netProfit);
      if (profitChange > 15) commentary.push(`Net profit improved ${profitChange.toFixed(1)}%.`);
      else if (profitChange < -15) commentary.push(`Net profit dropped ${profitChange.toFixed(1)}%; inspect revenue, COGS, and expense source rows.`);
    }
    const marginShift = current.netMargin - previousTotals.netMargin;
    if (Math.abs(marginShift) > 2) commentary.push(`Net margin ${marginShift > 0 ? "improved" : "contracted"} by ${Math.abs(marginShift).toFixed(1)} percentage points.`);

    const detailGroups = financialDetailGroups(currentData);
    res.json({
      ...current,
      previous: {
        revenue: previousTotals.revenue,
        cogs: previousTotals.cogs,
        grossProfit: previousTotals.grossProfit,
        expenses: previousTotals.expenses,
        netProfit: previousTotals.netProfit,
        salesCount: previousTotals.salesCount,
        grossMargin: previousTotals.grossMargin,
        netMargin: previousTotals.netMargin,
      },
      changes: {
        revenue: pct(current.revenue, previousTotals.revenue),
        cogs: pct(current.cogs, previousTotals.cogs),
        grossProfit: pct(current.grossProfit, previousTotals.grossProfit),
        expenses: pct(current.expenses, previousTotals.expenses),
        netProfit: pct(current.netProfit, previousTotals.netProfit),
      },
      commentary,
      periods: { current: { from: curStart, to: curEnd }, previous: { from: prevStart, to: prevEnd } },
      ratios: { grossMargin: current.grossMargin, netMargin: current.netMargin, cogsRatio: current.cogsRatio, expenseRatio: current.expenseRatio, averageSale: current.averageSale },
      detailGroups,
      transactions: sortFinancialRows([...detailGroups.revenue, ...detailGroups.cogs, ...detailGroups.expenses]),
      data: [
        financialSummaryLine("sales-revenue", "Sales Revenue", current.revenue, { credit: current.revenue, account: "Sales Revenue", type: "Income" }),
        financialSummaryLine("cogs", "Cost of Sales (COGS)", current.cogs, { debit: current.cogs, account: "Cost of Sales (COGS)", type: "Cost of Sales" }),
        financialSummaryLine("gross-profit", "Gross Profit", current.grossProfit, { credit: Math.max(0, current.grossProfit), debit: Math.max(0, -current.grossProfit), account: "Gross Profit", type: "Subtotal" }),
        financialSummaryLine("operating-expenses", "Operating Expenses", current.expenses, { debit: current.expenses, account: "Operating Expenses", type: "Expense" }),
        financialSummaryLine("net-profit", "Net Profit", current.netProfit, { credit: Math.max(0, current.netProfit), debit: Math.max(0, -current.netProfit), account: "Net Profit", type: "Result" }),
      ],
      summary: current,
      reportingBasis: "Accrual basis: sales are recognized when recorded; customer repayments are cash collections, not additional income.",
      generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/income", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const data = await loadFinancialReportData(req, s);
    const totals = financialTotalsFromData(data);
    const detailGroups = financialDetailGroups(data);
    res.json({
      salesRevenue: totals.salesRevenue,
      posSalesRevenue: totals.posSalesRevenue,
      receivableSalesRevenue: totals.receivableSalesRevenue,
      grossSales: totals.grossSales,
      totalTax: totals.totalTax,
      totalDiscount: totals.totalDiscount,
      customerPayments: totals.customerPayments,
      customerCollections: totals.customerCollections,
      walletDeposits: totals.walletDeposits,
      totalIncome: totals.totalIncome,
      salesCount: totals.salesCount,
      averageSale: totals.averageSale,
      summary: { salesRevenue: totals.salesRevenue, posSalesRevenue: totals.posSalesRevenue, receivableSalesRevenue: totals.receivableSalesRevenue, customerCollections: totals.customerCollections, walletDeposits: totals.walletDeposits, totalIncome: totals.totalIncome, salesCount: totals.salesCount },
      detailGroups,
      transactions: sortFinancialRows([...detailGroups.revenue, ...detailGroups.customerPayments, ...detailGroups.walletDeposits]),
      data: sortFinancialRows(detailGroups.revenue),
      reportingBasis: "Accrual income report: revenue comes from sales; customer payments are shown separately as receivable collections.",
      generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/expense", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const data = await loadFinancialReportData(req, s);
    const totals = financialTotalsFromData(data);
    const categoryBreakdown = {};
    data.expenseRows.forEach((row) => addMoneyBreakdown(categoryBreakdown, row.account, row.amount));
    const transactions = withRunningBalance(data.expenseRows.map((row) => ({ ...row, credit: 0, debit: row.amount })));
    res.json({
      title: "Expense Report",
      currentBalance: totals.expenses,
      totalExpense: totals.expenses,
      expenseCount: totals.expenseCount,
      summary: { totalExpense: totals.expenses, expenseCount: totals.expenseCount, byCategory: categoryBreakdown },
      detailGroups: { expenses: sortFinancialRows(data.expenseRows), totalExpense: sortFinancialRows(data.expenseRows) },
      transactions,
      data: sortFinancialRows(data.expenseRows),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/cash-flow", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const data = await loadFinancialReportData(req, s);
    const groups = { sales: [], customerPayments: [], walletDeposits: [], otherInflows: [], purchases: [], expenses: [], supplierPayments: [], walletWithdrawals: [], otherOutflows: [], transfersIn: [], transfersOut: [] };
    const details = { sales: 0, customerPayments: 0, walletDeposits: 0, otherInflows: 0, purchases: 0, expenses: 0, supplierPayments: 0, walletWithdrawals: 0, otherOutflows: 0, transfersIn: 0, transfersOut: 0 };
    for (const row of data.cashRows) {
      const type = String(row.rawType || "").toLowerCase();
      const direction = row.direction;
      let key = "otherInflows";
      if (direction === "transfer-in") key = "transfersIn";
      else if (direction === "transfer-out") key = "transfersOut";
      else if (direction === "in") key = type === "sale" ? "sales" : row.walletDeposit ? "walletDeposits" : (type === "receipt" || type === "collection" ? "customerPayments" : "otherInflows");
      else key = row.walletWithdrawal ? "walletWithdrawals" : type === "expense" ? "expenses" : (type === "purchase" ? "purchases" : (type === "payment" ? "supplierPayments" : "otherOutflows"));
      details[key] += Number(row.amount || 0);
      groups[key].push(row);
    }
    const inflow = toMoney(details.sales + details.customerPayments + details.walletDeposits + details.otherInflows);
    const outflow = toMoney(details.purchases + details.expenses + details.supplierPayments + details.walletWithdrawals + details.otherOutflows);
    const transfersIn = toMoney(details.transfersIn);
    const transfersOut = toMoney(details.transfersOut);
    const netCashFlow = toMoney(inflow - outflow);
    const netAccountMovement = toMoney(inflow + transfersIn - outflow - transfersOut);
    const transactions = withRunningBalance(data.cashRows);
    res.json({
      inflow,
      outflow,
      netCashFlow,
      transfersIn,
      transfersOut,
      netAccountMovement,
      details,
      summary: { inflow, outflow, netCashFlow, transfersIn, transfersOut, netAccountMovement, ...details },
      detailGroups: {
        inflow: sortFinancialRows([...groups.sales, ...groups.customerPayments, ...groups.walletDeposits, ...groups.otherInflows]),
        outflow: sortFinancialRows([...groups.purchases, ...groups.expenses, ...groups.supplierPayments, ...groups.walletWithdrawals, ...groups.otherOutflows]),
        netCashFlow: sortFinancialRows(data.cashRows.filter((row) => row.direction === "in" || row.direction === "out")),
        netAccountMovement: sortFinancialRows(data.cashRows),
        transfersIn: sortFinancialRows(groups.transfersIn),
        transfersOut: sortFinancialRows(groups.transfersOut),
        sales: sortFinancialRows(groups.sales),
        customerPayments: sortFinancialRows(groups.customerPayments),
        walletDeposits: sortFinancialRows(groups.walletDeposits),
        walletWithdrawals: sortFinancialRows(groups.walletWithdrawals),
        expenses: sortFinancialRows(groups.expenses),
        supplierPayments: sortFinancialRows(groups.supplierPayments),
      },
      transactions,
      data: sortFinancialRows(data.cashRows),
      reportingBasis: "Cash flow basis: only actual cash, bank, card, mobile money, and transfer movements are included.",
      generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/trial-balance", authenticateToken, async (req, res) => {
  try {
    const scope = await getScope(req);
    const asOf = reportEndOfDay(req, req.query.to);
    const accounts = await loadLedgerBalances(prisma, scope, asOf);
    const totalDebit = sumFinancialRows(accounts, "debit");
    const totalCredit = sumFinancialRows(accounts, "credit");
    const difference = toMoney(totalDebit - totalCredit);
    res.json({ accounts, totalDebit, totalCredit, difference, isBalanced: Math.abs(difference) < 0.01,
      detailGroups: Object.fromEntries(accounts.map((account) => [account.key, account.details])),
      summary: { totalDebit, totalCredit, difference, accountCount: accounts.length },
      reportingBasis: "Recorded chart-of-accounts balances as of the report end date. Opening and non-journal balances are identified in account details.",
      asOf, generatedAt: new Date().toISOString() });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/balance-sheet", authenticateToken, async (req, res) => {
  try {
    const scope = await getScope(req);
    const asOf = reportEndOfDay(req, req.query.to);
    const accounts = await loadLedgerBalances(prisma, scope, asOf);
    const sheet = ledgerBalanceSheet(accounts);
    const line = (account) => ({ key: account.id, label: account.code + " - " + account.name, amount: account.balance });
    const detailGroups = Object.fromEntries(accounts.map((account) => [account.id, account.details]));
    detailGroups.retainedEarnings = [...sheet.revenue, ...sheet.expenses].flatMap((account) => account.details);
    detailGroups.totalAssets = sheet.assets.flatMap((account) => account.details);
    detailGroups.totalLiabilities = sheet.liabilities.flatMap((account) => account.details);
    detailGroups.totalEquity = [...sheet.equity.flatMap((account) => account.details), ...detailGroups.retainedEarnings];
    res.json({
      assets: { totalAssets: sheet.totalAssets },
      liabilities: { totalLiabilities: sheet.totalLiabilities },
      equity: { retainedEarnings: sheet.retainedEarnings, totalEquity: sheet.totalEquity },
      lineItems: {
        assets: sheet.assets.map(line),
        liabilities: sheet.liabilities.map(line),
        equity: [...sheet.equity.map(line), { key: "retainedEarnings", label: "Unclosed Earnings", amount: sheet.retainedEarnings }],
      },
      detailGroups,
      difference: sheet.difference, isBalanced: sheet.isBalanced,
      summary: { totalAssets: sheet.totalAssets, totalLiabilities: sheet.totalLiabilities, totalEquity: sheet.totalEquity,
        retainedEarnings: sheet.retainedEarnings, difference: sheet.difference },
      reportingBasis: "Recorded general ledger balances, including unclosed earnings. Differences and non-journal balances require reconciliation.",
      asOf, generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/general-ledger", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { customerId, branchId } = req.query;
    const customerFilter = customerId ? { customerId } : {};
    const branchFilter = branchId ? { branchId } : {};
    const saleUserFilter = saleVisibilityFilter(req);
    const [sales, saleRecords, purchases, supplierPurchases, expenses, customerPayments, supplierPayments, creditNotes, debitNotes, saleReturns, openingCustomers, openingSuppliers] = await Promise.all([
      // POS sales
      prisma.sale.findMany({ where: scopedWhere(s, { ...df(req), ...branchFilter, ...saleUserFilter, ...(customerId ? { id: "__no_matching_cash_sale__" } : {}) }), select: { id: true, receiptNo: true, total: true, tax: true, paymentMethod: true, createdAt: true, items: { select: { quantity: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } }, orderBy: { createdAt: "desc" } }),
      // Credit sales (SaleRecord)
      prisma.saleRecord.findMany({ where: scopedWhere(s, { ...df(req), ...customerFilter, ...branchFilter, ...saleUserFilter }), select: { id: true, receiptNo: true, total: true, tax: true, paymentMethod: true, createdAt: true, items: { select: { quantity: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } }, orderBy: { createdAt: "desc" } }),
      // Quick purchases
      prisma.purchase.findMany({ where: scopedWhere(s, { ...df(req), ...branchFilter }), select: { id: true, refNo: true, total: true, paymentMethod: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
      // Credit purchases (SupplierPurchase)
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, { ...df(req), ...branchFilter }), select: { id: true, refNo: true, total: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
      // Expenses
      prisma.expense.findMany({ where: scopedExpenseWhere(s, { ...expenseDateWhere(dateRangeFromQuery(req)), ...branchFilter }), select: { id: true, reference: true, category: true, amount: true, date: true, createdAt: true }, orderBy: { date: "desc" } }),
      // Customer payments
      prisma.customerPayment.findMany({ where: scopedWhere(s, { ...df(req), ...customerFilter, ...branchFilter }), select: { id: true, amount: true, paymentMethod: true, createdAt: true, allocations: { select: { targetType: true, amount: true } } }, orderBy: { createdAt: "desc" } }),
      // Supplier payments
      prisma.supplierPayment.findMany({ where: scopedWhere(s, { ...df(req), ...branchFilter }), select: { id: true, amount: true, paymentMethod: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
      // Credit notes
      prisma.creditNote.findMany({ where: scopedWhere(s, { ...df(req), ...customerFilter, ...branchFilter, ...saleUserFilter, status: { not: "cancelled" } }), select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true, saleId: true, sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true } } }, orderBy: { createdAt: "desc" } }),
      // Debit notes
      prisma.debitNote.findMany({ where: scopedWhere(s, { ...df(req), ...branchFilter, ...saleUserFilter, status: { not: "cancelled" } }), select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
      // Sale returns
      prisma.saleReturn.findMany({ where: scopedWhere(s, { ...df(req), ...customerFilter, ...branchFilter, ...saleUserFilter, status: "completed" }), select: { id: true, returnNo: true, total: true, reason: true, refundMethod: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
      // Customer opening balances
      prisma.customer.findMany({ where: scopedWhere(s, { ...(customerId ? { id: customerId } : {}), ...branchFilter, openingBalance: { gt: 0 } }), select: { id: true, name: true, openingBalance: true, openingBalanceDate: true, createdAt: true }, orderBy: { name: "asc" } }),
      // Supplier opening balances
      prisma.supplier.findMany({ where: scopedWhere(s, { ...branchFilter, openingBalance: { gt: 0 } }), select: { id: true, name: true, openingBalance: true, openingBalanceDate: true, createdAt: true }, orderBy: { name: "asc" } }),
    ]);
    const recordedJournals = await prisma.journalEntry.findMany({
      where: {
        tenantId: s.tenantId, ...df(req, "date"),
        AND: [postedJournalWhere, ...(s.branchId ? [{ OR: [{ branchId: s.branchId }, { branchId: null }] }] : [])],
      },
      include: { lines: { include: { account: { select: { name: true, code: true } } } } },
    });
    const representedReferences = new Set([...sales, ...saleRecords, ...purchases, ...supplierPurchases,
      ...expenses, ...customerPayments, ...supplierPayments, ...creditNotes, ...debitNotes, ...saleReturns]
      .flatMap((row) => [row.id, row.receiptNo, row.refNo, row.reference, row.noteNo, row.returnNo]).filter(Boolean));
    const journalEntries = customerId ? [] : recordedJournals
      .filter((entry) => ![entry.id, entry.sourceId, entry.reference].some((reference) => reference && representedReferences.has(reference)))
      .flatMap((entry) => entry.lines.map((line) => ({
        id: line.id, date: entry.date, account: line.account.code + " - " + line.account.name,
        description: line.description || entry.description, reference: entry.reference || entry.entryNo,
        debit: Number(line.debit), credit: Number(line.credit),
      })));
    const { from, to } = req.query;
    const fromDate = reportStartOfDay(req, from);
    const toDate = reportEndOfDay(req, to);
    const effectiveCreditNotes = effectiveCreditNoteRows(creditNotes).filter((x) => x.effectiveAmount > 0);
    const entries = [
      ...journalEntries,
      // Customer opening balances: debit AR, credit opening balance equity
      ...openingCustomers.filter((x) => isWithinDateRange(openingBalanceDate(x), fromDate, toDate)).flatMap((x) => [
        { date: openingBalanceDate(x), account: "Accounts Receivable", description: `Customer Opening Balance - ${x.name}`, debit: positiveOpeningBalance(x), credit: 0 },
        { date: openingBalanceDate(x), account: "Opening Balance Equity", description: `Customer Opening Balance - ${x.name}`, debit: 0, credit: positiveOpeningBalance(x) },
      ]),
      // Supplier opening balances: credit AP, debit opening balance equity
      ...openingSuppliers.filter((x) => isWithinDateRange(openingBalanceDate(x), fromDate, toDate)).flatMap((x) => [
        { date: openingBalanceDate(x), account: "Opening Balance Equity", description: `Supplier Opening Balance - ${x.name}`, debit: positiveOpeningBalance(x), credit: 0 },
        { date: openingBalanceDate(x), account: "Accounts Payable", description: `Supplier Opening Balance - ${x.name}`, debit: 0, credit: positiveOpeningBalance(x) },
      ]),
      // POS Sales: credit Sales Revenue, debit COGS (perpetual inventory)
      ...sales.flatMap((x) => {
        const cogs = saleCogs(x);
        const grossAmount = Number(x.total || 0);
        const taxAmount = Number(x.tax || 0);
        const revenue = saleNetRevenue(x);
        return [
          { date: x.createdAt, account: normalizedPaymentMethod(x.paymentMethod) === "bank" ? "Bank" : "Cash", description: `Sale ${x.receiptNo}`, debit: grossAmount, credit: 0 },
          { date: x.createdAt, account: "Sales Revenue", description: `Sale ${x.receiptNo}`, debit: 0, credit: revenue },
          ...(taxAmount > 0 ? [{ date: x.createdAt, account: "Tax Payable", description: `Sale tax ${x.receiptNo}`, debit: 0, credit: taxAmount }] : []),
          { date: x.createdAt, account: "Cost of Goods Sold", description: `Sale ${x.receiptNo}`, debit: cogs, credit: 0 },
          { date: x.createdAt, account: "Inventory", description: `Inventory issued ${x.receiptNo}`, debit: 0, credit: cogs },
        ];
      }),
      // Credit Sales (SaleRecord): credit Sales Revenue, debit COGS + Accounts Receivable
      ...saleRecords.flatMap((x) => {
        const cogs = saleCogs(x);
        const grossAmount = Number(x.total || 0);
        const taxAmount = Number(x.tax || 0);
        const revenue = saleNetRevenue(x);
        return [
          { date: x.createdAt, account: "Accounts Receivable", description: `Credit Sale ${x.receiptNo}`, debit: grossAmount, credit: 0 },
          { date: x.createdAt, account: "Sales Revenue", description: `Credit Sale ${x.receiptNo}`, debit: 0, credit: revenue },
          ...(taxAmount > 0 ? [{ date: x.createdAt, account: "Tax Payable", description: `Credit sale tax ${x.receiptNo}`, debit: 0, credit: taxAmount }] : []),
          { date: x.createdAt, account: "Cost of Goods Sold", description: `Credit Sale ${x.receiptNo}`, debit: cogs, credit: 0 },
          { date: x.createdAt, account: "Inventory", description: `Inventory issued ${x.receiptNo}`, debit: 0, credit: cogs },
        ];
      }),
      // Quick Purchases: debit Inventory
      ...purchases.flatMap((x) => [
        { date: x.createdAt, account: "Inventory", description: `Purchase ${x.refNo || ""}`, debit: x.total, credit: 0 },
        { date: x.createdAt, account: normalizedPaymentMethod(x.paymentMethod) === "bank" ? "Bank" : "Cash", description: `Purchase payment ${x.refNo || ""}`, debit: 0, credit: x.total },
      ]),
      // Credit Purchases (SupplierPurchase): debit Inventory, credit Accounts Payable
      ...supplierPurchases.flatMap((x) => [
        { date: x.createdAt, account: "Inventory", description: `Supplier Purchase ${x.refNo || ""}`, debit: x.total, credit: 0 },
        { date: x.createdAt, account: "Accounts Payable", description: `Supplier Purchase ${x.refNo || ""}`, debit: 0, credit: x.total },
      ]),
      // Expenses: debit expense category, credit payment account
      ...expenses.flatMap((x) => [
        { date: x.date, account: x.category, description: "Expense", debit: x.amount, credit: 0 },
        { date: x.date, account: "Cash/Bank", description: "Expense payment", debit: 0, credit: x.amount },
      ]),
      // Customer payments: debit Cash, credit Accounts Receivable
      ...customerPayments.flatMap((x) => {
        const amount = customerReceivablePaymentAmount(x)
        const walletAmount = customerWalletDepositAmount(x)
        return amount > 0 ? [
          { date: x.createdAt, account: "Cash", description: "Customer Payment", debit: Number(x.amount || 0), credit: 0 },
          { date: x.createdAt, account: "Accounts Receivable", description: "Customer Payment", debit: 0, credit: amount },
          ...(walletAmount > 0 ? [{ date: x.createdAt, account: "Customer Wallet Liability", description: "Customer Wallet Deposit", debit: 0, credit: walletAmount }] : []),
        ] : walletAmount > 0 ? [
          { date: x.createdAt, account: "Cash", description: "Customer Wallet Deposit", debit: walletAmount, credit: 0 },
          { date: x.createdAt, account: "Customer Wallet Liability", description: "Customer Wallet Deposit", debit: 0, credit: walletAmount },
        ] : []
      }),
      // Supplier payments: debit Accounts Payable, credit Cash
      ...supplierPayments.flatMap((x) => [
        { date: x.createdAt, account: "Accounts Payable", description: "Supplier Payment", debit: x.amount, credit: 0 },
        { date: x.createdAt, account: "Cash", description: "Supplier Payment", debit: 0, credit: x.amount },
      ]),
      // Credit notes are adjustment documents, not credit sales.
      ...effectiveCreditNotes.flatMap((x) => [
        { date: x.createdAt, account: "Sales Allowances", description: `Credit Note Adjustment ${x.noteNo} (${x.reason})`, debit: x.effectiveAmount, credit: 0 },
        { date: x.createdAt, account: "Accounts Receivable", description: `Credit Note Adjustment ${x.noteNo} (${x.reason})`, debit: 0, credit: x.effectiveAmount },
      ]),
      // Debit notes are supplier adjustment documents, not purchases.
      ...debitNotes.flatMap((x) => [
        { date: x.createdAt, account: "Accounts Payable", description: `Debit Note Adjustment ${x.noteNo} (${x.reason})`, debit: x.amount, credit: 0 },
        { date: x.createdAt, account: "Purchase Returns & Allowances", description: `Debit Note Adjustment ${x.noteNo} (${x.reason})`, debit: 0, credit: x.amount },
      ]),
      // POS sale returns: debit Sales Returns (contra-revenue), credit the refund account.
      // Credit sale reductions are handled by credit notes above.
      ...saleReturns.flatMap((x) => [
        { date: x.createdAt, account: "Sales Returns", description: `Sales Return ${x.returnNo} (${x.reason || ""})`, debit: x.total, credit: 0 },
        { date: x.createdAt, account: paymentAccountLabel(x.refundMethod), description: `Sales Return ${x.returnNo}`, debit: 0, credit: x.total },
      ]),
    ].sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json({ data: entries });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/bank-transactions", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const end = reportEndOfDay(req, req.query.to) || new Date();
    const accountWhere = { tenantId: s.tenantId, type: "bank", createdAt: { lte: end },
      ...(s.branchId ? { OR: [{ branchId: s.branchId }, { branchId: null }] } : {}) };
    const [accounts, transactions, laterMovements] = await Promise.all([
      prisma.cashAccount.findMany({ where: accountWhere }),
      prisma.cashTransaction.findMany({
        where: { tenantId: s.tenantId, ...df(req), account: accountWhere },
        include: { account: { select: { name: true, type: true, balance: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      prisma.cashTransaction.groupBy({
        by: ["accountId", "type"], where: { tenantId: s.tenantId, createdAt: { gt: end }, account: accountWhere },
        _sum: { amount: true },
      }),
    ]);
    const balances = accountCashBalances(accounts, transactions, laterMovements);
    const openingBalance = [...balances.values()].reduce((sum, balance) => sum + balance.opening, 0);
    
    const enriched = transformCashFlowData({
      openingBalance,
      data: transactions.map(t => ({
        id: t.id,
        date: t.createdAt,
        type: ['in', 'transfer-in'].includes(cashMovementDirection(t.type)) ? 'Inflow' : 'Outflow',
        description: t.description || t.type,
        amount: t.amount,
        paymentMethod: t.account?.name || 'Bank',
        reference: t.reference || t.id.substring(0, 8),
      })),
    });
    const inflowRows = enriched.transactions.filter((row) => Number(row.debit || 0) > 0);
    const outflowRows = enriched.transactions.filter((row) => Number(row.credit || 0) > 0);
    res.json({
      ...enriched,
      detailGroups: {
        inflow: inflowRows,
        totalInflow: inflowRows,
        outflow: outflowRows,
        totalOutflow: outflowRows,
        closingBalance: enriched.transactions,
        transactions: enriched.transactions,
      },
      data: enriched.transactions,
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/financial/tax", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const data = await loadFinancialReportData(req, s);
    const totals = financialTotalsFromData(data);
    const taxPaid = totals.taxPayments;
    const taxPayable = Math.max(0, toMoney(totals.totalTax - taxPaid));
    const detailGroups = { ...financialDetailGroups(data), taxPayments: sortFinancialRows(data.taxPaymentRows), taxPayable: sortFinancialRows([...data.taxRows, ...data.taxPaymentRows]) };
    res.json({
      grossSales: totals.grossSales,
      totalRevenue: totals.salesRevenue,
      totalTax: totals.totalTax,
      taxPaid,
      taxPayable,
      totalDiscount: totals.totalDiscount,
      salesCount: totals.salesCount,
      averageTaxRate: totals.salesRevenue ? Number(((totals.totalTax / totals.salesRevenue) * 100).toFixed(2)) : 0,
      summary: { grossSales: totals.grossSales, totalRevenue: totals.salesRevenue, totalTax: totals.totalTax, taxPaid, taxPayable, totalDiscount: totals.totalDiscount, salesCount: totals.salesCount },
      detailGroups,
      transactions: sortFinancialRows([...data.taxRows, ...data.taxPaymentRows]),
      data: sortFinancialRows([...data.taxRows, ...data.taxPaymentRows]),
      reportingBasis: "Tax report shows tax collected from sales separately from tax payments already recorded.",
      generatedAt: new Date().toISOString(),
    });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== CUSTOMER REPORTS ====================
router.get("/customers/list", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const customersRaw = await prisma.customer.findMany({ where: scopedWhere(s), include: { branch: { select: { name: true } } }, orderBy: { name: "asc" } });
    const customers = await attachCustomerReceivableBalances(prisma, s, customersRaw);
    const data = customers.map((c) => ({ name: c.name, phone: c.phone || "", email: c.email || "", balance: Number(c.balance || 0) }));
    res.json({ data, summary: { count: data.length, totalBalance: data.reduce((a, c) => a + c.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/customers/sales", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const records = await salesView.findMany({ where: scopedSaleWhere(req, s), include: { customer: true } });
    const map = {};
    records.forEach((r) => {
      const name = r.customer?.name || "Walk-in";
      if (!map[name]) map[name] = { customer: name, count: 0, total: 0, paid: 0, balance: 0 };
      map[name].count++; map[name].total += r.total; map[name].paid += r.amountPaid; map[name].balance += r.balance || 0;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.total - a.total) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/customers/balance", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const customersRaw = await prisma.customer.findMany({
      where: scopedWhere(s),
      include: { branch: { select: { name: true } } },
      orderBy: [{ name: "asc" }],
    });
    const customers = await attachCustomerReceivableBalances(prisma, s, customersRaw);
    const rows = customers.map((customer) => ({
      id: customer.id,
      customer: customer.name,
      name: customer.name,
      phone: customer.phone || "",
      email: customer.email || "",
      branch: customer.branch?.name || "Unassigned",
      openingBalance: Number(customer.openingBalance || 0),
      creditLimit: Number(customer.creditLimit || 0),
      balance: Number(customer.balance || 0),
      status: customer.status,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    }));
    const enriched = enrichBalanceRows(rows, {
      title: "Customer Balance Report",
      entityType: "customer",
      entityKey: "customer",
      balanceLabel: "Customer Balance",
    });
    enriched.summary.totalOpeningBalance = rows.reduce((a, c) => a + c.openingBalance, 0);
    enriched.summary.customerCount = rows.length;
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

router.get("/customers/receivables", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rows = await loadOutstandingReceivableRows(prisma, salesView, s);
    const range = df(req).createdAt;
    const data = rows.filter((row) => !range || ((!range.gte || new Date(row.date) >= range.gte)
      && (!range.lte || new Date(row.date) <= range.lte)));
    res.json({ data, summary: { count: data.length, totalReceivable: data.reduce((sum, row) => sum + row.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/customers/top", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const records = await salesView.findMany({ where: scopedSaleWhere(req, s), include: { customer: true } });
    const map = {};
    records.forEach((r) => {
      const name = r.customer?.name || "Walk-in";
      if (!map[name]) map[name] = { customer: name, count: 0, total: 0 };
      map[name].count++; map[name].total += r.total;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.total - a.total).slice(0, 20) });
  } catch (err) { handleBranchError(res, err); }
});

// Customer Ledger — all transactions (sales + payments) with running balance
router.get("/customers/ledger", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tenantFeatures = await getTenantFeatures(s.tenantId);
    const { customerId } = req.query;
    const custFilter = customerId ? { customerId } : {};
    const saleUserFilter = saleVisibilityFilter(req);
    const customerOpeningFilter = customerId ? { id: customerId } : {};
    const periodBounds = statementPeriodBounds(req);
    const inPeriod = (date) => statementRowInPeriod(date, periodBounds);

    let customer = null;
    if (customerId) {
      customer = await prisma.customer.findFirst({ where: scopedWhere(s, { id: customerId }) });
      if (!customer) return res.status(404).json({ error: "Customer not found" });
    }

    const [sales, payments, withdrawals, creditNotes, saleReturns, creditApplications, openingCustomers] = await Promise.all([
      prisma.saleRecord.findMany({
        where: scopedSaleWhere(req, s, custFilter),
        orderBy: { createdAt: "asc" },
        select: { id: true, receiptNo: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true, createdAt: true, paymentMethod: true, customer: { select: { id: true, name: true } } },
      }),
      prisma.customerPayment.findMany({
        where: scopedWhere(s, { ...custFilter, ...df(req) }),
        orderBy: { createdAt: "asc" },
        select: { id: true, amount: true, paymentMethod: true, reference: true, transactionId: true, createdAt: true, customer: { select: { id: true, name: true } }, allocations: { select: { targetType: true, amount: true } }, allocationMode: true },
      }),
      prisma.customerWithdrawal.findMany({
        where: scopedWhere(s, { ...custFilter, ...df(req), walletId: null }),
        orderBy: { createdAt: "asc" },
        select: { id: true, amount: true, paymentMethod: true, reference: true, createdAt: true, customer: { select: { id: true, name: true } } },
      }),
      prisma.creditNote.findMany({
        where: scopedWhere(s, { ...custFilter, ...df(req), ...saleUserFilter, status: { not: "cancelled" } }),
        orderBy: { createdAt: "asc" },
        select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true, saleId: true, walletAmount: true, refundAmount: true, refundWithdrawalId: true, customer: { select: { id: true, name: true } }, sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true } } },
      }),
      prisma.saleReturn.findMany({
        where: scopedWhere(s, { ...custFilter, ...df(req), ...saleUserFilter, status: "completed" }),
        orderBy: { createdAt: "asc" },
        select: { id: true, returnNo: true, total: true, reason: true, refundMethod: true, createdAt: true, customer: { select: { id: true, name: true } } },
      }),
      prisma.customerCreditApplication.findMany({
        where: scopedWhere(s, { ...custFilter, ...df(req) }),
        orderBy: { createdAt: "asc" },
        select: { id: true, sourceType: true, sourceId: true, amount: true, createdAt: true, sale: { select: { receiptNo: true } }, customer: { select: { name: true } } },
      }),
      prisma.customer.findMany({
        where: scopedWhere(s, customerOpeningFilter),
        select: { id: true, name: true, phone: true, openingBalance: true, openingBalanceDate: true, openingBalanceNote: true, createdAt: true, wallet: { select: { migratedLegacyAmount: true, createdAt: true } } },
        orderBy: { name: "asc" },
      }),
    ]);

    // Build ledger entries
    const entries = [];
    const balancedOpeningCustomers = await attachCustomerReceivableBalances(prisma, s, openingCustomers);
    const snapshotTotal = balancedOpeningCustomers.reduce((sum, row) => sum + toMoney(row.balance), 0);
    const displayCreditNotes = effectiveCreditNoteRows(creditNotes).filter((x) => x.effectiveAmount > 0);
    const withdrawalsById = new Map(withdrawals.map((w) => [w.id, toMoney(w.amount)]));

    for (const c of openingCustomers) {
      const amount = toMoney(c.openingBalance);
      const date = openingBalanceDate(c);
      if (amount !== 0 && inPeriod(date)) {
        entries.push({
          date,
          refNo: "OPENING",
          type: amount < 0 ? "Customer Credit Opening Balance" : "Opening Balance",
          description: customerId ? "Opening Balance" : `Opening Balance - ${c.name}`,
          debit: Math.max(0, amount),
          credit: Math.max(0, -amount),
          balance: 0,
          isSystem: true,
          systemTransaction: true,
        });
      }
    }

    for (const sale of sales) {
      entries.push({
        date: sale.createdAt,
        refNo: sale.receiptNo,
        description: customerId ? "Sale" : `Sale — ${sale.customer?.name || 'Walk-in'}`,
        debit: receivableSaleNetTotal(sale),
        credit: 0,
        balance: 0,
      });
    }
    for (const payment of payments) {
      const receivableAmount = customerReceivablePaymentAmount(payment)
      if (receivableAmount <= 0) continue
      entries.push({
        date: payment.createdAt,
        refNo: customerPaymentDisplayReference(payment),
        description: customerId ? "Payment" : `Payment — ${payment.customer?.name || 'N/A'}`,
        debit: 0,
        credit: receivableAmount,
        balance: 0,
      });
    }
    for (const withdrawal of withdrawals) {
      entries.push({
        date: withdrawal.createdAt,
        refNo: withdrawal.reference || withdrawal.id.slice(-6),
        description: customerId ? "Withdrawal" : `Withdrawal — ${withdrawal.customer?.name || 'N/A'}`,
        debit: withdrawal.amount,
        credit: 0,
        balance: 0,
      });
    }
    for (const cn of displayCreditNotes) {
      entries.push({
        date: cn.createdAt,
        refNo: cn.noteNo,
        description: `Credit Note — ${cn.customer?.name || 'N/A'} (${cn.reason})`,
        debit: 0,
        credit: cn.effectiveAmount,
        balance: 0,
      });
    }
    for (const sr of saleReturns.filter((row) => row.refundMethod === "credit")) {
      entries.push({
        date: sr.createdAt,
        refNo: sr.returnNo,
        description: `Sales Return — ${sr.customer?.name || 'N/A'} (${sr.refundMethod})`,
        debit: 0,
        credit: sr.total,
        balance: 0,
      });
    }
    for (const application of creditApplications) {
      // Only wallet-sourced applications move the receivable balance; other
      // sources are already represented by their credit note / return / receipt rows.
      const isWalletApplication = application.sourceType === "wallet";
      entries.push({
        date: application.createdAt,
        refNo: application.sale?.receiptNo || application.id.slice(-6),
        description: `Customer Credit Applied — ${application.customer?.name || 'N/A'} (${application.sourceType.replace('_', ' ')})`,
        debit: 0,
        credit: isWalletApplication ? toMoney(application.amount) : 0,
        amount: application.amount,
        balance: 0,
        paymentMethod: 'customer_credit',
      });
    }

    // Module flows (property sales, rentals, wallet reclassifications, unapplied
    // receipts, credit-note components) that move the receivable balance.
    const moduleStatementRows = [
      ...await extendedCustomerStatementRows({ scope: s, req, customerIds: openingCustomers.map((c) => c.id), tenantFeatures }),
      ...unappliedCustomerReceiptRows(payments, creditApplications),
      ...creditNoteComponentRows(displayCreditNotes, withdrawalsById, inPeriod),
    ];
    for (const row of moduleStatementRows) {
      entries.push({
        date: row.date,
        refNo: row.reference || "-",
        description: row.description,
        debit: row.debit,
        credit: row.credit,
        balance: 0,
      });
    }
    for (const c of openingCustomers) {
      const reclass = customerWalletReclassificationStatementRow(c, c.wallet);
      if (reclass && inPeriod(reclass.date)) {
        entries.push({
          date: reclass.date,
          refNo: reclass.reference,
          description: reclass.description,
          debit: reclass.debit,
          credit: reclass.credit,
          balance: 0,
        });
      }
    }

    // Brought-forward balance: snapshot minus the period's net movement, so the
    // ledger always closes on the authoritative customer balance.
    const periodNet = entries.reduce((sum, e) => sum + toMoney(e.debit) - toMoney(e.credit), 0);
    const openingBalance = Math.round((snapshotTotal - periodNet) * 100) / 100;

    // Sort by date
    entries.sort((a, b) => new Date(a.date) - new Date(b.date));

    // Recalculate running balance in date order
    let bal = openingBalance;
    for (const e of entries) {
      bal += e.debit - e.credit;
      e.balance = bal;
    }

    res.json({
      customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone || "" } : null,
      openingBalance,
      closingBalance: snapshotTotal,
      data: entries,
      summary: {
        totalDebit: entries.reduce((a, e) => a + e.debit, 0),
        totalCredit: entries.reduce((a, e) => a + e.credit, 0),
        entryCount: entries.length,
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

// Customer Statement — comprehensive bank statement with all transactions and running balance
router.get("/customers/statement", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { customerId } = req.query;
    const walletPermission = req.user?.role === 'owner' || req.user?.role === 'saas_admin' || req.user?.isPlatformUser
      || (req.user?.permissions || []).some((permission) => ['*', 'canViewCustomerWallet'].includes(permission))
      || req.userPermissions?.canViewCustomerWallet === true;
    const tenantFeatures = await getTenantFeatures(s.tenantId);
    const walletStatementEnabled = walletPermission
      && hasFeatureAccess(tenantFeatures, 'customers.wallet');
    const walletScopeFilter = customerId ? { wallet: { is: { customerId: String(customerId) } } } : {};
    const walletDateFilter = df(req);
    const walletMovements = walletStatementEnabled ? await prisma.customerWalletTransaction.findMany({
      where: scopedWhere(s, { ...walletDateFilter, ...walletScopeFilter, kind: { notIn: ['sale_application', 'withdrawal'] } }),
      include: {
        wallet: { select: { customer: { select: { name: true } } } },
        payment: { select: { reference: true, paymentMethod: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }) : [];
    const walletBalanceGroups = walletStatementEnabled ? await prisma.customerWalletTransaction.groupBy({
      by: ['direction'],
      where: scopedWhere(s, walletScopeFilter),
      _sum: { amount: true },
    }) : [];
    const currentWalletBalance = walletBalanceGroups.reduce((balance, group) =>
      balance + (group.direction === 'in' ? 1 : -1) * toMoney(group._sum.amount), 0);
    let openingWalletBalance = 0;
    if (walletStatementEnabled && req.query.from) {
      const fromDate = reportStartOfDay(req, req.query.from);
      if (fromDate && !Number.isNaN(fromDate.getTime())) {
        const beforeGroups = await prisma.customerWalletTransaction.groupBy({
          by: ['direction'],
          where: scopedWhere(s, { ...walletScopeFilter, createdAt: { lt: fromDate } }),
          _sum: { amount: true },
        });
        openingWalletBalance = beforeGroups.reduce((balance, group) =>
          balance + (group.direction === 'in' ? 1 : -1) * toMoney(group._sum.amount), 0);
      }
    }
    const walletStatementRows = walletMovements.map((movement) => customerWalletStatementRow(
      movement,
      customerId ? undefined : movement.wallet?.customer?.name,
    ));
    if (!customerId) {
      const saleUserFilter = saleVisibilityFilter(req);
      const [customersRaw, sales, payments, withdrawals, creditNotes, saleReturns, creditApplications] = await Promise.all([
        prisma.customer.findMany({ where: scopedWhere(s), orderBy: { name: "asc" }, include: { wallet: { select: { migratedLegacyAmount: true, createdAt: true } } } }),
        prisma.saleRecord.findMany({ where: scopedSaleWhere(req, s), include: { customer: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.customerPayment.findMany({ where: scopedWhere(s, df(req)), include: { customer: { select: { id: true, name: true } }, allocations: { select: { targetType: true, amount: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.customerWithdrawal.findMany({ where: scopedWhere(s, df(req)), include: { customer: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.creditNote.findMany({ where: scopedWhere(s, { ...df(req), ...saleUserFilter, status: { not: "cancelled" } }), include: { customer: { select: { id: true, name: true } }, sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.saleReturn.findMany({ where: scopedWhere(s, { ...df(req), ...saleUserFilter, status: "completed", refundMethod: "credit" }), include: { customer: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
        prisma.customerCreditApplication.findMany({ where: scopedWhere(s, df(req)), include: { customer: { select: { name: true } }, sale: { select: { id: true, receiptNo: true } } }, orderBy: { createdAt: "asc" } }),
      ]);
      const customers = await attachCustomerReceivableBalances(prisma, s, customersRaw);
      const tradePayments = payments.filter((payment) => customerReceivablePaymentAmount(payment) > 0)
      const visibleSaleIds = new Set(sales.map((sale) => sale.id))
      const walletApplications = creditApplications.filter((application) => (
        application.sourceType === "wallet" && visibleSaleIds.has(application.saleId)
      ))

      const transactions = [
        ...customers.filter((customer) => Number(customer.openingBalance || 0) !== 0).map((customer) => ({
          id: `opening-${customer.id}`,
          date: openingBalanceDate(customer),
          type: Number(customer.openingBalance) < 0 ? "Customer Credit Opening Balance" : "Opening Balance",
          description: `Opening Balance - ${customer.name}`,
          debit: Math.max(0, Number(customer.openingBalance || 0)),
          credit: Math.max(0, -Number(customer.openingBalance || 0)),
          reference: "-",
          details: customer.openingBalanceNote || "-",
          paymentMethod: "-",
        })),
        ...customers.map((customer) => customerWalletReclassificationStatementRow(customer, customer.wallet))
          .filter((row) => row && statementRowInPeriod(row.date, statementPeriodBounds(req))),
        ...sales.map((sale) => ({
          id: sale.id,
          date: sale.createdAt,
          type: "Sale",
          description: `Sale Invoice - ${sale.customer?.name || "Walk-in"}`,
          debit: receivableSaleNetTotal(sale),
          credit: 0,
          reference: sale.receiptNo,
          details: `Status: ${sale.paymentStatus}, Paid: ${sale.amountPaid}, Balance: ${sale.balance}`,
          paymentMethod: sale.paymentMethod || "-",
        })),
        ...tradePayments.map((payment) => ({
          id: `payment-${payment.id}`,
          date: payment.createdAt,
          type: "Payment Received",
          description: `Payment Received - ${payment.customer?.name || "N/A"}`,
          debit: 0,
          credit: customerReceivablePaymentAmount(payment),
          reference: customerPaymentDisplayReference(payment),
          details: `Method: ${payment.paymentMethod}`,
          paymentMethod: payment.paymentMethod,
        })),
        ...walletApplications.map(customerWalletApplicationStatementRow),
        ...walletStatementRows,
        ...withdrawals.map(customerWithdrawalStatementRow),
        ...effectiveCreditNoteRows(creditNotes).filter((cn) => cn.effectiveAmount > 0).map((cn) => ({
          id: `creditnote-${cn.id}`,
          date: cn.createdAt,
          type: "Credit Note",
          description: `Credit Adjustment - ${cn.customer?.name || "N/A"}`,
          debit: 0,
          credit: cn.effectiveAmount,
          reference: cn.noteNo,
          details: `Reason: ${cn.reason}${cn.effectiveAmount !== toMoney(cn.amount) ? `, Adjusted from recorded ${cn.amount}` : ""}`,
          paymentMethod: "-",
        })),
        ...saleReturns.map((ret) => ({
          id: `return-${ret.id}`,
          date: ret.createdAt,
          type: "Return/Refund",
          description: `Sale Return - ${ret.customer?.name || "N/A"}`,
          debit: 0,
          credit: Number(ret.total || 0),
          reference: ret.returnNo,
          details: `Reason: ${ret.reason || "-"}, Refund: ${ret.refundMethod}`,
          paymentMethod: ret.refundMethod || "-",
        })),
      ];

      const periodBounds = statementPeriodBounds(req);
      const inPeriod = (date) => statementRowInPeriod(date, periodBounds);
      const effectiveNotes = effectiveCreditNoteRows(creditNotes).filter((cn) => cn.effectiveAmount > 0);
      const extendedRows = await extendedCustomerStatementRows({ scope: s, req, customerIds: customers.map((customer) => customer.id), tenantFeatures });
      const saleById = new Map(sales.map((sale) => [sale.id, sale]));
      const recoveryRows = customers.flatMap((customer) => (
        (customer.balanceComponents?.paymentReconciliationIssues || []).flatMap((issue) => {
          const recoveredAmount = issue.status === "missing_explicit_payment_allocation"
            ? toMoney(issue.recoveredAmount)
            : ["missing_payment_rows", "source_mismatch"].includes(issue.status)
              ? Math.max(0, toMoney(issue.recordedSaleAmountPaid) - toMoney(issue.linkedPaymentTotal))
              : 0;
          if (recoveredAmount <= 0) return [];
          const sale = saleById.get(issue.saleId);
          if (sale && !inPeriod(sale.createdAt)) return [];
          return [{
            id: `sale-paid-recovery-${issue.saleId}-${customer.id}`,
            date: sale?.createdAt || new Date(),
            type: "Sale Payment",
            description: `Payment reflected in the sale balance - ${customer.name}`,
            debit: 0,
            credit: recoveredAmount,
            reference: sale?.receiptNo || "-",
            details: "Reconciled from the sale's recorded paid amount; payment-allocation detail is missing and should be reviewed.",
            paymentMethod: "-",
            relatedId: issue.saleId,
          }];
        })
      ));
      const withdrawalsById = new Map(withdrawals.filter((w) => !w.walletId).map((w) => [w.id, toMoney(w.amount)]));
      transactions.push(
        ...extendedRows,
        ...unappliedCustomerReceiptRows(payments, creditApplications),
        ...creditNoteComponentRows(effectiveNotes, withdrawalsById, inPeriod),
        ...recoveryRows,
      );
      const snapshotTotal = customers.reduce((a, x) => a + toMoney(x.balance), 0);
      const broughtForward = broughtForwardAdjustment({
        transactions,
        snapshotBalance: snapshotTotal,
        fallbackDate: req.query.from ? reportStartOfDay(req, req.query.from) : new Date(),
      });
      if (broughtForward?.row) transactions.push(broughtForward.row);
      transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

      let runningBalance = 0;
      let runningWalletBalance = openingWalletBalance;
      transactions.forEach((txn) => {
        runningBalance += Number(txn.debit || 0) - Number(txn.credit || 0);
        txn.balance = runningBalance;
        runningWalletBalance += Number(txn.walletCredit || 0) - Number(txn.walletDebit || 0);
        if (walletStatementEnabled && (txn.walletCredit || txn.walletDebit)) txn.walletBalance = toMoney(runningWalletBalance);
      });

      res.json({
        customer: { id: "all", name: "All Customers", phone: "", email: "" },
        generatedAt: new Date().toISOString(),
        summary: {
          openingBalance: customers.reduce((a, x) => a + positiveOpeningBalance(x), 0),
          ...(broughtForward && { balanceBroughtForward: broughtForward.broughtForward, reconciliationAdjustment: broughtForward.adjustment }),
          totalSales: sales.reduce((a, x) => a + receivableSaleNetTotal(x), 0),
          salesCount: sales.length,
          totalPayments: tradePayments.reduce((a, x) => a + customerReceivablePaymentAmount(x), 0),
          paymentCount: tradePayments.length,
          totalWithdrawals: withdrawals.filter((x) => !x.walletId).reduce((a, x) => a + Number(x.amount || 0), 0),
          totalWalletWithdrawals: withdrawals.filter((x) => x.walletId).reduce((a, x) => a + Number(x.amount || 0), 0),
          totalCreditNotes: effectiveNotes.reduce((a, x) => a + x.effectiveAmount, 0),
          totalSaleReturns: saleReturns.reduce((a, x) => a + Number(x.total || 0), 0),
          totalReturns: saleReturns.reduce((a, x) => a + Number(x.total || 0), 0),
          currentBalance: snapshotTotal,
          ...(walletStatementEnabled && { currentWalletBalance: toMoney(currentWalletBalance) }),
          totalTransactions: transactions.length,
          customerCount: customers.length,
        },
        transactions,
      });
      return;
    }

    const customer = await prisma.customer.findFirst({ where: scopedWhere(s, { id: customerId }), include: { wallet: { select: { migratedLegacyAmount: true, createdAt: true } } } });
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const saleUserFilter = saleVisibilityFilter(req);
    const [sales, payments, withdrawals, creditNotes, saleReturns, creditApplications] = await Promise.all([
      prisma.saleRecord.findMany({
        where: scopedSaleWhere(req, s, { customerId }),
        include: { items: { include: { product: { select: { name: true } } } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.customerPayment.findMany({
        where: scopedWhere(s, { customerId, ...df(req) }),
        orderBy: { createdAt: "asc" },
        include: { allocations: { select: { targetType: true, amount: true } } },
      }),
      prisma.customerWithdrawal.findMany({
        where: scopedWhere(s, { customerId, ...df(req) }),
        orderBy: { createdAt: "asc" },
      }),
      prisma.creditNote.findMany({
        where: scopedWhere(s, { customerId, ...df(req), ...saleUserFilter, status: { not: "cancelled" } }),
        orderBy: { createdAt: "asc" },
        select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true, saleId: true, walletAmount: true, refundAmount: true, refundWithdrawalId: true, customer: { select: { name: true } }, sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true } } },
      }),
      prisma.saleReturn.findMany({
        where: scopedWhere(s, { customerId, ...df(req), ...saleUserFilter, status: "completed", refundMethod: "credit" }),
        orderBy: { createdAt: "asc" },
        select: { id: true, returnNo: true, total: true, reason: true, refundMethod: true, createdAt: true },
      }),
      prisma.customerCreditApplication.findMany({
        where: scopedWhere(s, { customerId, ...df(req) }),
        orderBy: { createdAt: "asc" },
        include: { sale: { select: { id: true, receiptNo: true } } },
      }),

    ]);
    const tradePayments = payments.filter((payment) => customerReceivablePaymentAmount(payment) > 0)
    const visibleSaleIds = new Set(sales.map((sale) => sale.id))
    const walletApplications = creditApplications.filter((application) => (
      application.sourceType === "wallet" && visibleSaleIds.has(application.saleId)
    ))

    // Compile all transactions chronologically
    const transactions = [];
    const openingBalanceAmount = toMoney(customer.openingBalance);
    
    // Add opening balance as first transaction
    if (openingBalanceAmount !== 0) {
      transactions.push({
        id: `opening-${customer.id}`,
        date: openingBalanceDate(customer),
        type: openingBalanceAmount < 0 ? "Customer Credit Opening Balance" : "Opening Balance",
        description: "Opening Balance",
        debit: Math.max(0, openingBalanceAmount),
        credit: Math.max(0, -openingBalanceAmount),
        reference: "-",
        details: customer.openingBalanceNote || "-",
        paymentMethod: "-",
        relatedId: null,
      });
    }
    const periodBounds = statementPeriodBounds(req);
    const inPeriod = (date) => statementRowInPeriod(date, periodBounds);
    const walletReclassification = customerWalletReclassificationStatementRow(customer, customer.wallet)
    if (walletReclassification && inPeriod(walletReclassification.date)) transactions.push(walletReclassification)

    // Add sales as debits (charges). Sale totals are already net of invoice discounts.
    sales.forEach((sale) => {
      const saleDiscount = toMoney(sale.discount) + toMoney(sale.cashDiscount);
      transactions.push({
        id: sale.id,
        date: sale.createdAt,
        type: "Sale",
        description: `Sale Invoice - ${sale.paymentStatus}`,
        debit: receivableSaleNetTotal(sale),
        credit: 0,
        reference: sale.receiptNo,
        details: `Status: ${sale.paymentStatus}, Paid: ${sale.amountPaid}, Balance: ${sale.balance}${saleDiscount > 0 ? `, Discount included: ${saleDiscount}` : ""}`,
        paymentMethod: sale.paymentMethod || "-",
        relatedId: sale.id,
      });
    });

    // Add payments as credits
    tradePayments.forEach((payment) => {
      transactions.push({
        id: `payment-${payment.id}`,
        date: payment.createdAt,
        type: "Payment Received",
        description: "Payment Received",
        debit: 0,
        credit: customerReceivablePaymentAmount(payment),
        reference: customerPaymentDisplayReference(payment),
        details: `Method: ${payment.paymentMethod}`,
        paymentMethod: payment.paymentMethod,
        relatedId: payment.id,
      });
    });

    walletApplications.forEach((application) => {
      transactions.push(customerWalletApplicationStatementRow(application));
    });

    transactions.push(...walletStatementRows);

    // Add withdrawals as debits
    withdrawals.forEach((withdrawal) => {
      transactions.push({
        ...customerWithdrawalStatementRow(withdrawal),
        relatedId: withdrawal.id,
      });
    });

    const creditNoteRows = effectiveCreditNoteRows(creditNotes).filter((cn) => cn.effectiveAmount > 0);

    // Add credit notes (allowances/adjustments)
    creditNoteRows.forEach((cn) => {
      transactions.push({
        id: `creditnote-${cn.id}`,
        date: cn.createdAt,
        type: "Credit Note",
        description: "Credit Adjustment",
        debit: 0,
        credit: cn.effectiveAmount,
        reference: cn.noteNo,
        details: `Reason: ${cn.reason}${cn.effectiveAmount !== toMoney(cn.amount) ? `, Adjusted to net sale balance from recorded ${cn.amount}` : ""}`,
        paymentMethod: "-",
        relatedId: cn.id,
      });
    });

    // Add sale returns as credits
    saleReturns.forEach((ret) => {
      transactions.push({
        id: `return-${ret.id}`,
        date: ret.createdAt,
        type: "Return/Refund",
        description: "Sale Return",
        debit: 0,
        credit: ret.total,
        reference: ret.returnNo,
        details: `Reason: ${ret.reason}, Refund: ${ret.refundMethod}`,
        paymentMethod: ret.refundMethod || "-",
        relatedId: ret.id,
      });
    });

    const balanceSnapshot = await calculateCustomerReceivableBalance(prisma, s, customerId);
    for (const issue of balanceSnapshot?.components?.paymentReconciliationIssues || []) {
      const recoveredAmount = issue.status === 'missing_explicit_payment_allocation'
        ? toMoney(issue.recoveredAmount)
        : ['missing_payment_rows', 'source_mismatch'].includes(issue.status)
          ? Math.max(0, toMoney(issue.recordedSaleAmountPaid) - toMoney(issue.linkedPaymentTotal))
          : 0;
      if (recoveredAmount <= 0) continue;
      const sale = sales.find((row) => row.id === issue.saleId);
      if (sale && !inPeriod(sale.createdAt)) continue;
      transactions.push({
        id: `sale-paid-recovery-${issue.saleId}`,
        date: sale?.createdAt || new Date(),
        type: 'Sale Payment',
        description: 'Payment reflected in the sale balance',
        debit: 0,
        credit: recoveredAmount,
        reference: sale?.receiptNo || '-',
        details: "Reconciled from the sale's recorded paid amount; payment-allocation detail is missing and should be reviewed.",
        paymentMethod: '-',
        relatedId: issue.saleId,
      });
    }

    const [extendedRows] = await Promise.all([
      extendedCustomerStatementRows({ scope: s, req, customerIds: [customerId], tenantFeatures }),
    ]);
    const withdrawalsById = new Map(withdrawals.filter((w) => !w.walletId).map((w) => [w.id, toMoney(w.amount)]));
    transactions.push(
      ...extendedRows,
      ...unappliedCustomerReceiptRows(payments, creditApplications),
      ...creditNoteComponentRows(creditNoteRows, withdrawalsById, inPeriod),
    );
    const broughtForward = broughtForwardAdjustment({
      transactions,
      snapshotBalance: balanceSnapshot?.balance,
      fallbackDate: req.query.from ? reportStartOfDay(req, req.query.from) : new Date(),
    });
    if (broughtForward?.row) transactions.push(broughtForward.row);

    // Sort by date
    transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

    // Calculate running balances - START with opening balance
    let runningBalance = 0;
    let runningWalletBalance = openingWalletBalance;
    transactions.forEach((txn) => {
      runningBalance = runningBalance + txn.debit - txn.credit;
      txn.balance = runningBalance;
      runningWalletBalance += Number(txn.walletCredit || 0) - Number(txn.walletDebit || 0);
      if (walletStatementEnabled && (txn.walletCredit || txn.walletDebit)) txn.walletBalance = toMoney(runningWalletBalance);
    });

    const totalSales = sales.reduce((a, x) => a + receivableSaleNetTotal(x), 0);
    const totalPayments = tradePayments.reduce((a, x) => a + customerReceivablePaymentAmount(x), 0);
    const totalWithdrawals = withdrawals.filter((x) => !x.walletId).reduce((a, x) => a + x.amount, 0);
    const totalWalletWithdrawals = withdrawals.filter((x) => x.walletId).reduce((a, x) => a + x.amount, 0);
    const totalCreditNotes = creditNoteRows.reduce((a, x) => a + x.effectiveAmount, 0);
    const totalSaleReturns = saleReturns.reduce((a, x) => a + x.total, 0);
    const totalDiscounts = sales.reduce((a, x) => a + toMoney(x.discount) + toMoney(x.cashDiscount), 0);
    const currentBalance = Number(balanceSnapshot?.balance ?? runningBalance);

    res.json({
      customer: { id: customer.id, name: customer.name, phone: customer.phone || "", email: customer.email || "", address: customer.address || "" },
      generatedAt: new Date().toISOString(),
      summary: {
        openingBalance: openingBalanceAmount,
        ...(broughtForward && { balanceBroughtForward: broughtForward.broughtForward, reconciliationAdjustment: broughtForward.adjustment }),
        totalSales,
        salesCount: sales.length,
        totalDiscounts,
        totalPayments,
        paymentCount: tradePayments.length,
        totalWithdrawals,
        totalWalletWithdrawals,
        totalCreditNotes,
        totalReturns: totalSaleReturns,
        totalSaleReturns,
        currentBalance,
        ...(walletStatementEnabled && { currentWalletBalance: toMoney(currentWalletBalance) }),
        totalTransactions: transactions.length,
        lastUpdated: customer.updatedAt,
      },
      transactions,
      // Legacy format for backward compatibility
      sales: sales.map((x) => ({
        id: x.id,
        receiptNo: x.receiptNo,
        total: x.total,
        amountPaid: x.amountPaid,
        balance: x.balance,
        paymentStatus: x.paymentStatus,
        discount: x.discount,
        cashDiscount: x.cashDiscount,
        createdAt: x.createdAt,
        items: x.items.map((i) => ({ name: i.product?.name || "N/A", quantity: i.quantity, total: i.total })),
      })),
      payments: payments.map((x) => ({
        id: x.id,
        amount: x.amount,
        paymentMethod: x.paymentMethod,
        reference: x.reference,
        createdAt: x.createdAt,
      })),
      withdrawals: withdrawals.map((x) => ({
        id: x.id,
        amount: x.amount,
        paymentMethod: x.paymentMethod,
        reference: x.reference,
        createdAt: x.createdAt,
      })),
      creditNotes: creditNoteRows.map((x) => ({
        id: x.id,
        noteNo: x.noteNo,
        amount: x.effectiveAmount,
        recordedAmount: x.amount,
        reason: x.reason,
        createdAt: x.createdAt,
      })),
      saleReturns: saleReturns.map((x) => ({
        id: x.id,
        returnNo: x.returnNo,
        total: x.total,
        reason: x.reason,
        refundMethod: x.refundMethod,
        createdAt: x.createdAt,
      })),
    });
  } catch (err) { handleBranchError(res, err); }
});

// Credit Notes Report — list all credit notes
router.get("/customers/credit-notes", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { customerId } = req.query;
    const where = scopedWhere(s, { ...df(req), status: { not: "cancelled" }, ...(customerId ? { customerId } : {}) });
    const creditNotes = await prisma.creditNote.findMany({
      where,
      include: {
        customer: { select: { name: true, phone: true } },
        sale: { select: { receiptNo: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, balance: true, status: true, createdAt: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const data = effectiveCreditNoteRows(creditNotes).filter((cn) => cn.effectiveAmount > 0).map((cn) => ({
      noteNo: cn.noteNo,
      customer: cn.customer?.name || "N/A",
      originalSale: cn.sale?.receiptNo || "Unlinked",
      originalSaleTotal: cn.sale ? receivableSaleNetTotal(cn.sale) : 0,
      amount: cn.effectiveAmount,
      recordedAmount: cn.amount,
      reason: cn.reason,
      status: cn.status,
      date: cn.createdAt,
      documentType: "Credit Note Adjustment",
      affectsCreditSales: false,
    }));
    res.json({
      data,
      summary: {
        count: data.length,
        totalAmount: data.reduce((a, x) => a + x.amount, 0),
        note: "Credit notes are receivable adjustments, not credit sales.",
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== SUPPLIER REPORTS ====================
router.get("/suppliers/list", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const suppliers = await prisma.supplier.findMany({ where: scopedWhere(s), include: { branch: { select: { name: true } } }, orderBy: { name: "asc" } });
    const data = suppliers.map((sup) => ({ name: sup.name, phone: sup.phone || "", email: sup.email || "", balance: sup.balance || 0 }));
    res.json({ data, summary: { count: data.length, totalBalance: data.reduce((a, sup) => a + sup.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/suppliers/purchases", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const purchases = await prisma.supplierPurchase.findMany({ where: scopedWhere(s, df(req)), include: { supplier: true, items: { include: { product: { select: { name: true } } } } }, orderBy: { createdAt: "desc" } });
    const map = {};
    purchases.forEach((p) => {
      const name = p.supplier?.name || "Unknown";
      if (!map[name]) map[name] = { supplier: name, count: 0, total: 0 };
      map[name].count++; map[name].total += p.total;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.total - a.total) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/suppliers/payables", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const [purchases, suppliers] = await Promise.all([
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, { ...df(req), balance: { gt: 0 } }), include: { supplier: true }, orderBy: { createdAt: "desc" } }),
      prisma.supplier.findMany({ where: scopedWhere(s, { openingBalance: { gt: 0 }, balance: { gt: 0 } }), select: { id: true, name: true, balance: true, openingBalance: true, openingBalanceDate: true, createdAt: true } }),
    ]);
    const purchaseBalanceBySupplier = new Map();
    purchases.forEach((p) => purchaseBalanceBySupplier.set(p.supplierId, (purchaseBalanceBySupplier.get(p.supplierId) || 0) + Number(p.balance || 0)));
    const openingRows = suppliers.map((sup) => {
      const historicalBalance = Math.max(0, Number(sup.balance || 0) - (purchaseBalanceBySupplier.get(sup.id) || 0));
      return { supplier: sup.name, total: historicalBalance, balance: historicalBalance, source: "Opening Balance", createdAt: openingBalanceDate(sup) };
    }).filter((row) => row.balance > 0);
    const data = purchases.map((p) => ({ supplier: p.supplier?.name || "Unknown", total: p.total, balance: p.balance, createdAt: p.createdAt }));
    const combined = [...openingRows, ...data];
    res.json({ data: combined, summary: { count: combined.length, totalPayable: combined.reduce((a, p) => a + p.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/suppliers/balance", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const suppliers = await prisma.supplier.findMany({
      where: scopedWhere(s),
      include: { branch: { select: { name: true } } },
      orderBy: [{ balance: "desc" }, { name: "asc" }],
    });
    const rows = suppliers.map((supplier) => ({
      id: supplier.id,
      supplier: supplier.name,
      name: supplier.name,
      phone: supplier.phone || "",
      email: supplier.email || "",
      branch: supplier.branch?.name || "Unassigned",
      openingBalance: Number(supplier.openingBalance || 0),
      balance: Number(supplier.balance || 0),
      status: supplier.status,
      createdAt: supplier.createdAt,
      updatedAt: supplier.updatedAt,
    }));
    const enriched = enrichBalanceRows(rows, {
      title: "Supplier Balance Report",
      entityType: "supplier",
      entityKey: "supplier",
      balanceLabel: "Supplier Balance",
    });
    enriched.summary.totalOpeningBalance = rows.reduce((a, sup) => a + sup.openingBalance, 0);
    enriched.summary.supplierCount = rows.length;
    res.json(enriched);
  } catch (err) { handleBranchError(res, err); }
});

router.get("/suppliers/statement", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tenantFeatures = await getTenantFeatures(s.tenantId);
    const { supplierId } = req.query;

    if (!supplierId) {
      const [suppliers, purchases, payments, debitNotes] = await Promise.all([
        prisma.supplier.findMany({ where: scopedWhere(s), orderBy: { name: "asc" } }),
        prisma.supplierPurchase.findMany({
          where: scopedWhere(s, df(req)),
          include: { supplier: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        }),
        prisma.supplierPayment.findMany({
          where: scopedWhere(s, df(req)),
          include: { supplier: { select: { id: true, name: true } }, purchase: { select: { id: true, refNo: true } } },
          orderBy: { createdAt: "asc" },
        }),
        prisma.debitNote.findMany({
          where: scopedWhere(s, { ...df(req), status: { not: "cancelled" } }),
          include: { supplier: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        }),
      ]);

      const transactions = [
        ...suppliers.filter((supplier) => positiveOpeningBalance(supplier) > 0).map((supplier) => ({
          id: `opening-${supplier.id}`,
          date: openingBalanceDate(supplier),
          type: "Opening Balance",
          description: `Opening Balance - ${supplier.name}`,
          debit: 0,
          credit: positiveOpeningBalance(supplier),
          reference: "-",
          details: supplier.openingBalanceNote || "-",
          paymentMethod: "-",
        })),
        ...purchases.map((purchase) => ({
          id: purchase.id,
          date: purchase.createdAt,
          type: "Purchase",
          description: `Purchase Bill - ${purchase.supplier?.name || "Unknown"}`,
          debit: 0,
          credit: Number(purchase.total || 0),
          reference: purchase.refNo || purchase.id.slice(-6),
          details: `Status: ${purchase.paymentStatus}, Paid: ${purchase.amountPaid}, Balance: ${purchase.balance}`,
          paymentMethod: "-",
        })),
        ...payments.map((payment) => ({
          id: `payment-${payment.id}`,
          date: payment.createdAt,
          type: "Payment Made",
          description: `Payment Made - ${payment.supplier?.name || "Unknown"}`,
          debit: Number(payment.amount || 0),
          credit: 0,
          reference: customerPaymentDisplayReference(payment),
          details: `Method: ${payment.paymentMethod}`,
          paymentMethod: payment.paymentMethod,
        })),
        ...debitNotes.map((dn) => ({
          id: `debitnote-${dn.id}`,
          date: dn.createdAt,
          type: "Debit Note",
          description: `Debit Adjustment - ${dn.supplier?.name || "Unknown"}`,
          debit: Number(dn.amount || 0),
          credit: 0,
          reference: dn.noteNo,
          details: `Reason: ${dn.reason}`,
          paymentMethod: "-",
        })),
        ...await extendedSupplierStatementRows({ scope: s, req, supplierIds: suppliers.map((supplier) => supplier.id), tenantFeatures }),
      ];

      const snapshotTotal = suppliers.reduce((a, x) => a + toMoney(x.balance), 0);
      const broughtForward = broughtForwardAdjustment({
        transactions,
        snapshotBalance: snapshotTotal,
        fallbackDate: req.query.from ? reportStartOfDay(req, req.query.from) : new Date(),
        payable: true,
      });
      if (broughtForward?.row) transactions.push(broughtForward.row);
      transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

      let runningBalance = 0;
      transactions.forEach((txn) => {
        runningBalance += Number(txn.credit || 0) - Number(txn.debit || 0);
        txn.balance = runningBalance;
      });

      res.json({
        supplier: { id: "all", name: "All Suppliers", phone: "", email: "" },
        generatedAt: new Date().toISOString(),
        summary: {
          openingBalance: suppliers.reduce((a, x) => a + positiveOpeningBalance(x), 0),
          ...(broughtForward && { balanceBroughtForward: broughtForward.broughtForward, reconciliationAdjustment: broughtForward.adjustment }),
          totalPurchases: purchases.reduce((a, x) => a + Number(x.total || 0), 0),
          totalPayments: payments.reduce((a, x) => a + Number(x.amount || 0), 0),
          totalDebitNotes: debitNotes.reduce((a, x) => a + Number(x.amount || 0), 0),
          openBalance: runningBalance,
          currentBalance: snapshotTotal,
          totalTransactions: transactions.length,
          supplierCount: suppliers.length,
          purchaseCount: purchases.length,
          paymentCount: payments.length,
          debitNoteCount: debitNotes.length,
        },
        transactions,
      });
      return;
    }

    const [supplier, purchases, payments, debitNotes] = await Promise.all([
      prisma.supplier.findFirst({ where: scopedWhere(s, { id: supplierId }) }),
      prisma.supplierPurchase.findMany({
        where: scopedWhere(s, { supplierId, ...df(req) }),
        include: { supplier: true, fuelDelivery: { include: { tank: { select: { name: true, fuelType: true } } } }, items: { include: { product: { select: { id: true, name: true, sku: true } } } } },
        orderBy: { createdAt: "desc" }
      }),
      prisma.supplierPayment.findMany({
        where: scopedWhere(s, { supplierId, ...df(req) }),
        include: { supplier: true, purchase: { select: { id: true, refNo: true } } },
        orderBy: { createdAt: "desc" }
      }),
      prisma.debitNote.findMany({
        where: scopedWhere(s, { supplierId, ...df(req), status: { not: "cancelled" } }),
        orderBy: { createdAt: "desc" },
        select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true },
      })
    ]);

    if (!supplier) {
      return res.status(404).json({ error: "Supplier not found" });
    }

    const stmtData = buildSupplierStatementData(supplier, purchases, payments);
    const totalDebitNotes = debitNotes.reduce((a, x) => a + x.amount, 0);
    const transactions = [];
    const openingBalanceAmount = positiveOpeningBalance(supplier);

    if (openingBalanceAmount > 0) {
      transactions.push({
        id: `opening-${supplier.id}`,
        date: openingBalanceDate(supplier),
        type: "Opening Balance",
        description: "Opening Balance",
        debit: 0,
        credit: openingBalanceAmount,
        reference: "-",
        details: supplier.openingBalanceNote || "-",
        paymentMethod: "-",
        relatedId: null,
      });
    }

    purchases.forEach((purchase) => {
      transactions.push({
        id: purchase.id,
        date: purchase.createdAt,
        type: "Purchase",
        description: purchase.fuelDelivery ? `Fuel delivery: ${purchase.fuelDelivery.litres} L ${purchase.fuelDelivery.tank.fuelType} - ${purchase.fuelDelivery.tank.name}` : "Purchase Bill",
        debit: 0,
        credit: Number(purchase.total || 0),
        reference: purchase.refNo || purchase.id.slice(-6),
        details: `Status: ${purchase.paymentStatus}, Paid: ${Number(purchase.amountPaid || 0)}, Balance: ${Number(purchase.balance || 0)}`,
        paymentMethod: "-",
        relatedId: purchase.id,
      });
    });

    payments.forEach((payment) => {
      transactions.push({
        id: `payment-${payment.id}`,
        date: payment.createdAt,
        type: "Payment Made",
        description: "Payment Made",
        debit: Number(payment.amount || 0),
        credit: 0,
          reference: customerPaymentDisplayReference(payment),
        details: `Method: ${payment.paymentMethod}`,
        paymentMethod: payment.paymentMethod,
        relatedId: payment.id,
      });
    });

    debitNotes.forEach((dn) => {
      transactions.push({
        id: `debitnote-${dn.id}`,
        date: dn.createdAt,
        type: "Debit Note",
        description: "Debit Adjustment",
        debit: Number(dn.amount || 0),
        credit: 0,
        reference: dn.noteNo,
        details: `Reason: ${dn.reason}`,
        paymentMethod: "-",
        relatedId: dn.id,
      });
    });

    transactions.push(...await extendedSupplierStatementRows({ scope: s, req, supplierIds: [supplier.id], tenantFeatures }));
    const broughtForward = broughtForwardAdjustment({
      transactions,
      snapshotBalance: supplier.balance,
      fallbackDate: req.query.from ? reportStartOfDay(req, req.query.from) : new Date(),
      payable: true,
    });
    if (broughtForward?.row) transactions.push(broughtForward.row);

    transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

    let runningBalance = 0;
    transactions.forEach((txn) => {
      runningBalance = runningBalance + Number(txn.credit || 0) - Number(txn.debit || 0);
      txn.balance = runningBalance;
    });

    res.json({
      ...stmtData,
      supplier: { ...stmtData.supplier, phone: supplier.phone || "", email: supplier.email || "" },
      summary: {
        ...stmtData.summary,
        ...(broughtForward && { balanceBroughtForward: broughtForward.broughtForward, reconciliationAdjustment: broughtForward.adjustment }),
        totalDebitNotes,
        currentBalance: supplier.balance || 0,
        totalTransactions: transactions.length,
        debitNoteCount: debitNotes.length,
      },
      transactions,
      debitNotes: debitNotes.map((x) => ({
        id: x.id,
        noteNo: x.noteNo,
        amount: x.amount,
        reason: x.reason,
        createdAt: x.createdAt,
      })),
    });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Balance reconciliation — detects drift between stored balance counters
// (supplier.balance, customer.balance) and the values recomputed from source
// documents. GET reports drift; POST repairs the drifted stored fields.
router.get("/balance-reconciliation", authenticateToken, async (req, res) => {
  try {
    const scope = await getScope(req);
    const supplierIds = String(req.query.supplierIds || "").split(",").map((v) => v.trim()).filter(Boolean);
    const customerIds = String(req.query.customerIds || "").split(",").map((v) => v.trim()).filter(Boolean);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 2000);

    const [suppliers, customers] = await Promise.all([
      reconcileSupplierBalances(prisma, scope, { supplierIds, limit }),
      reconcileCustomerBalances(prisma, scope, { customerIds, limit }),
    ]);

    res.json({
      suppliers: { checked: suppliers.checked, driftCount: suppliers.drifted.length, drifted: suppliers.drifted },
      customers: {
        checked: customers.checked,
        driftCount: customers.drifted.length,
        saleReconciliationIssues: customers.saleReconciliationIssues,
        drifted: customers.drifted,
      },
    });
  } catch (err) {
    handleBranchError(res, err);
  }
});

router.post("/balance-reconciliation/repair", authenticateToken, requirePermission("canEditSettings"), async (req, res) => {
  try {
    const scope = await getScope(req);
    const type = String(req.body?.type || "");
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((v) => String(v)).filter(Boolean) : [];
    if (!["suppliers", "customers", "all"].includes(type)) {
      return res.status(400).json({ error: "type must be 'suppliers', 'customers', or 'all'" });
    }

    const repaired = { suppliers: [], customers: [] };

    if (type === "suppliers" || type === "all") {
      const report = await reconcileSupplierBalances(prisma, scope, { supplierIds: ids, limit: 2000 });
      for (const drift of report.drifted) {
        const result = await repairSupplierBalance(prisma, scope.tenantId, drift.id);
        if (result) repaired.suppliers.push(result);
      }
    }

    if (type === "customers" || type === "all") {
      const report = await reconcileCustomerBalances(prisma, scope, { customerIds: ids, limit: 2000 });
      for (const drift of report.drifted) {
        const result = await repairCustomerBalance(prisma, scope.tenantId, drift.id);
        if (result) repaired.customers.push(result);
      }
    }

    res.json({ repaired });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Supplier Ledger — all transactions (purchases + payments) with running balance
router.get("/suppliers/ledger", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tenantFeatures = await getTenantFeatures(s.tenantId);
    const { supplierId } = req.query;
    const supFilter = supplierId ? { supplierId } : {};
    const supplierOpeningFilter = supplierId ? { id: supplierId } : { openingBalance: { gt: 0 } };
    const periodBounds = statementPeriodBounds(req);
    const inPeriod = (date) => statementRowInPeriod(date, periodBounds);

    let supplier = null;
    if (supplierId) {
      supplier = await prisma.supplier.findFirst({ where: scopedWhere(s, { id: supplierId }) });
      if (!supplier) return res.status(404).json({ error: "Supplier not found" });
    }

    const [purchases, payments, debitNotes, openingSuppliers, supplierBalanceAgg, landRows] = await Promise.all([
      prisma.supplierPurchase.findMany({
        where: scopedWhere(s, { ...supFilter, ...df(req) }),
        orderBy: { createdAt: "asc" },
        select: { id: true, refNo: true, total: true, createdAt: true, supplier: { select: { id: true, name: true } } },
      }),
      prisma.supplierPayment.findMany({
        where: scopedWhere(s, { ...supFilter, ...df(req) }),
        orderBy: { createdAt: "asc" },
        select: { id: true, amount: true, paymentMethod: true, reference: true, createdAt: true, supplier: { select: { id: true, name: true } } },
      }),
      prisma.debitNote.findMany({
        where: scopedWhere(s, { ...supFilter, ...df(req), status: { not: "cancelled" } }),
        orderBy: { createdAt: "asc" },
        select: { id: true, noteNo: true, amount: true, reason: true, createdAt: true, supplier: { select: { id: true, name: true } } },
      }),
      prisma.supplier.findMany({
        where: scopedWhere(s, supplierOpeningFilter),
        select: { id: true, name: true, phone: true, openingBalance: true, openingBalanceDate: true, openingBalanceNote: true, createdAt: true },
        orderBy: { name: "asc" },
      }),
      supplierId
        ? Promise.resolve(null)
        : prisma.supplier.aggregate({ where: scopedWhere(s), _sum: { balance: true } }),
      extendedSupplierStatementRows({
        scope: s,
        req,
        supplierIds: supplierId ? [supplierId] : undefined,
        tenantFeatures,
      }),
    ]);

    const snapshotTotal = supplierId
      ? toMoney(supplier.balance)
      : toMoney(supplierBalanceAgg?._sum?.balance);

    const entries = [];
    for (const sup of openingSuppliers) {
      const amount = positiveOpeningBalance(sup);
      const date = openingBalanceDate(sup);
      if (amount > 0 && inPeriod(date)) {
        entries.push({
          date,
          refNo: "OPENING",
          type: "Opening Balance",
          description: supplierId ? "Opening Balance" : `Opening Balance - ${sup.name}`,
          debit: 0,
          credit: amount,
          balance: 0,
          isSystem: true,
          systemTransaction: true,
        });
      }
    }
    for (const p of purchases) {
      entries.push({
        date: p.createdAt,
        refNo: p.refNo || p.id.slice(-6),
        description: supplierId ? "Purchase" : `Purchase — ${p.supplier?.name || 'N/A'}`,
        debit: 0,
        credit: p.total,
        balance: 0,
      });
    }
    for (const p of payments) {
      entries.push({
        date: p.createdAt,
        refNo: p.reference || p.id.slice(-6),
        description: supplierId ? "Payment" : `Payment — ${p.supplier?.name || 'N/A'}`,
        debit: p.amount,
        credit: 0,
        balance: 0,
      });
    }
    for (const dn of debitNotes) {
      entries.push({
        date: dn.createdAt,
        refNo: dn.noteNo,
        description: `Debit Note — ${dn.supplier?.name || 'N/A'} (${dn.reason})`,
        debit: dn.amount,
        credit: 0,
        balance: 0,
      });
    }
    for (const row of landRows) {
      entries.push({
        date: row.date,
        refNo: row.reference || "-",
        description: row.description,
        debit: row.debit,
        credit: row.credit,
        balance: 0,
      });
    }

    // Brought-forward payable: supplier balance snapshot minus the period's net
    // movement (credit - debit), so the ledger closes on the maintained balance.
    const periodNet = entries.reduce((sum, e) => sum + toMoney(e.credit) - toMoney(e.debit), 0);
    const openingBalance = Math.round((snapshotTotal - periodNet) * 100) / 100;

    entries.sort((a, b) => new Date(a.date) - new Date(b.date));

    // For supplier ledger: balance = credit - debit (positive = we owe them)
    let bal = openingBalance;
    for (const e of entries) {
      bal += e.credit - e.debit;
      e.balance = bal;
    }

    res.json({
      supplier: supplier ? { id: supplier.id, name: supplier.name, phone: supplier.phone || "" } : null,
      openingBalance,
      closingBalance: entries.length ? entries[entries.length - 1].balance : openingBalance,
      data: entries,
      summary: {
        totalDebit: entries.reduce((a, e) => a + e.debit, 0),
        totalCredit: entries.reduce((a, e) => a + e.credit, 0),
        entryCount: entries.length,
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

// Debit Notes Report — list all debit notes
router.get("/suppliers/debit-notes", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { supplierId } = req.query;
    const where = scopedWhere(s, { ...df(req), status: { not: "cancelled" }, ...(supplierId ? { supplierId } : {}) });
    const debitNotes = await prisma.debitNote.findMany({
      where,
      include: {
        supplier: { select: { name: true, phone: true } },
        purchase: { select: { refNo: true, total: true, balance: true, createdAt: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const data = debitNotes.map((dn) => ({
      noteNo: dn.noteNo,
      supplier: dn.supplier?.name || "N/A",
      originalPurchase: dn.purchase?.refNo || "Unlinked",
      originalPurchaseTotal: dn.purchase?.total || 0,
      amount: dn.amount,
      reason: dn.reason,
      status: dn.status,
      date: dn.createdAt,
    }));
    res.json({
      data,
      summary: {
        count: data.length,
        totalAmount: data.reduce((a, x) => a + x.amount, 0),
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

// Product Ledger — stock movement history for a specific product
router.get("/inventory/product-ledger", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { productId } = req.query;
    const saleUserFilter = saleVisibilityFilter(req);

    if (!productId) return res.status(400).json({ error: "Select a product to view its stock ledger" });

    let product = null;
    product = await prisma.product.findFirst({ where: scopedWhere(s, { id: productId }) });
    if (!product) return res.status(404).json({ error: "Product not found" });

    const saleItemQuery = { where: { productId }, select: { quantity: true, conversionFactor: true } };
    const purchaseItemQuery = { where: { productId }, select: { quantity: true, enteredQuantity: true, unitName: true, conversionFactor: true } };
    const returnItemQuery = { where: { productId }, select: { quantity: true, enteredQuantity: true, unitName: true, conversionFactor: true } };
    const scopedProductIds = [product.id];

    const [sales, saleRecords, purchases, supplierPurchases, adjustments, saleReturns, transfers, productionOrders, productionWaste] = await Promise.all([
      // POS sales
      prisma.sale.findMany({
        where: scopedSaleWhere(req, s),
        select: { id: true, receiptNo: true, createdAt: true, items: saleItemQuery },
        orderBy: { createdAt: "asc" },
      }),
      // Credit sales (SaleRecord)
      prisma.saleRecord.findMany({
        where: scopedSaleWhere(req, s),
        select: { id: true, receiptNo: true, createdAt: true, items: saleItemQuery },
        orderBy: { createdAt: "asc" },
      }),
      // Quick purchases
      prisma.purchase.findMany({
        where: scopedWhere(s, df(req)),
        select: { id: true, refNo: true, createdAt: true, items: purchaseItemQuery },
        orderBy: { createdAt: "asc" },
      }),
      // Credit purchases (SupplierPurchase)
      prisma.supplierPurchase.findMany({
        where: scopedWhere(s, df(req)),
        select: { id: true, refNo: true, createdAt: true, items: purchaseItemQuery },
        orderBy: { createdAt: "asc" },
      }),
      // Stock adjustments
      scopedProductIds.length ? prisma.auditLog.findMany({
        where: { tenantId: s.tenantId, model: "Product", action: "update", recordId: { in: scopedProductIds }, ...df(req, "createdAt") },
        orderBy: { createdAt: "asc" },
      }) : Promise.resolve([]),
      // Sale returns (stock comes back in)
      prisma.saleReturn.findMany({
        where: scopedWhere(s, { ...df(req), ...saleUserFilter, status: { in: stockLedgerSaleReturnStatuses } }),
        select: { id: true, returnNo: true, createdAt: true, items: returnItemQuery },
        orderBy: { createdAt: "asc" },
      }),
      prisma.stockTransferItem.findMany({
        where: {
          OR: [{ productId }, { destinationProductId: productId }],
          transfer: {
            tenantId: s.tenantId,
            status: { in: ["in_transit", "received", "cancelled"] },
            ...(s.branchId ? { OR: [{ fromBranchId: s.branchId }, { toBranchId: s.branchId }] } : {}),
          },
        },
        select: {
          quantity: true,
          productId: true,
          destinationProductId: true,
          transfer: { select: { id: true, transferNo: true, status: true, createdAt: true, updatedAt: true, fromBranchId: true, toBranchId: true, fromBranch: { select: { name: true } }, toBranch: { select: { name: true } } } },
        },
      }),
      prisma.productionOrder.findMany({
        where: scopedWhere(s, { productId, status: "completed" }),
        select: { id: true, orderNo: true, actualQuantity: true, quantity: true, updatedAt: true, branch: { select: { name: true } } },
      }),
      prisma.productionWaste.findMany({
        where: { tenantId: s.tenantId, productId, ...(s.branchId ? { productionOrder: { branchId: s.branchId } } : {}) },
        select: { id: true, quantity: true, reason: true, createdAt: true, productionOrder: { select: { orderNo: true, branch: { select: { name: true } } } } },
      }),
    ]);

    const allAdjustmentWhere = { tenantId: s.tenantId, model: "Product", action: "update", recordId: { in: scopedProductIds } };

    const [allSales, allSaleRecords, allPurchases, allSupplierPurchases, allSaleReturns, allAdjustments] = await Promise.all([
      prisma.sale.findMany({
        where: scopedWhere(s, { ...saleUserFilter, status: { notIn: ["cancelled", "refunded"] } }),
        select: { createdAt: true, items: saleItemQuery },
      }),
      prisma.saleRecord.findMany({
        where: scopedWhere(s, { ...saleUserFilter, status: { notIn: ["cancelled", "refunded"] } }),
        select: { createdAt: true, items: saleItemQuery },
      }),
      prisma.purchase.findMany({
        where: scopedWhere(s),
        select: { createdAt: true, items: purchaseItemQuery },
      }),
      prisma.supplierPurchase.findMany({
        where: scopedWhere(s),
        select: { createdAt: true, items: purchaseItemQuery },
      }),
      prisma.saleReturn.findMany({
        where: scopedWhere(s, { ...saleUserFilter, status: { in: stockLedgerSaleReturnStatuses } }),
        select: { createdAt: true, items: returnItemQuery },
      }),
      scopedProductIds.length ? prisma.auditLog.findMany({
        where: allAdjustmentWhere,
        select: { createdAt: true, changes: true },
      }) : Promise.resolve([]),
    ]);

    const { from, to } = req.query;
    const fromDate = reportStartOfDay(req, from);
    const toDate = to ? reportEndOfDay(req, to) : null;
    const inReportRange = (date) => (!fromDate || new Date(date) >= fromDate) && (!toDate || new Date(date) <= toDate);
    const sumQtyBefore = (records, dateField = "createdAt", convertSalesUnit = false) =>
      records.reduce((a, r) => a + (new Date(r[dateField]) < fromDate ? r.items.reduce((sum, item) => {
        const quantity = Number(item.quantity || 0);
        const factor = Number(item.conversionFactor || 1);
        return sum + quantity * (convertSalesUnit && Number.isFinite(factor) && factor > 0 ? factor : 1);
      }, 0) : 0), 0);
    const unitSnapshot = (item) => {
      if (item.enteredQuantity == null || !item.unitName) return "";
      const factor = Number(item.conversionFactor || 1);
      const factorText = factor !== 1 ? ` x ${factor} ${product.baseUnit || "base units"}` : "";
      return ` (${item.enteredQuantity} ${item.unitName}${factorText})`;
    };
    const sumAdjustmentBefore = (logs) =>
      logs.reduce((sum, log) => {
        const beforeQty = Number(log.changes?.before?.quantity);
        const afterQty = Number(log.changes?.after?.quantity);
        if (!Number.isFinite(beforeQty) || !Number.isFinite(afterQty) || new Date(log.createdAt) >= fromDate) return sum;
        return sum + (afterQty - beforeQty);
      }, 0);
    const openingFromRecordedMovements = fromDate
      ? (sumQtyBefore(allPurchases) + sumQtyBefore(allSupplierPurchases) + sumQtyBefore(allSaleReturns)) -
      (sumQtyBefore(allSales, "createdAt", true) + sumQtyBefore(allSaleRecords, "createdAt", true)) +
        sumAdjustmentBefore(allAdjustments)
      : 0;

    const entries = [];

    // POS sales (stock out)
    for (const sale of sales) {
      for (const item of sale.items) {
        entries.push({
          date: sale.createdAt,
          refNo: sale.receiptNo,
          description: "Sale (out)",
          inQty: 0,
          outQty: Number(item.quantity || 0) * Number(item.conversionFactor || 1),
          balance: 0,
        });
      }
    }
    // Credit sales (stock out)
    for (const sale of saleRecords) {
      for (const item of sale.items) {
        entries.push({
          date: sale.createdAt,
          refNo: sale.receiptNo,
          description: "Credit Sale (out)",
          inQty: 0,
          outQty: Number(item.quantity || 0) * Number(item.conversionFactor || 1),
          balance: 0,
        });
      }
    }
    // Quick purchases (stock in)
    for (const purchase of purchases) {
      for (const item of purchase.items) {
        entries.push({
          date: purchase.createdAt,
          refNo: purchase.refNo || purchase.id.slice(-6),
          description: `Purchase (in)${unitSnapshot(item)}`,
          inQty: item.quantity,
          outQty: 0,
          balance: 0,
        });
      }
    }
    // Credit purchases (stock in)
    for (const purchase of supplierPurchases) {
      for (const item of purchase.items) {
        entries.push({
          date: purchase.createdAt,
          refNo: purchase.refNo || purchase.id.slice(-6),
          description: `Supplier Purchase (in)${unitSnapshot(item)}`,
          inQty: item.quantity,
          outQty: 0,
          balance: 0,
        });
      }
    }
    for (const adj of adjustments) {
      const change = inventoryQuantityChange(adj);
      if (!change) continue;
      const quantityDelta = change.delta;
      const stockMovement = adj.changes?.stockMovement || {};
      const movementLabel = stockMovement.reason || stockMovement.reference || adj.action;
      const enteredStock = stockMovement.enteredQuantity != null && stockMovement.unitName
        ? ` (${stockMovement.enteredQuantity} ${stockMovement.unitName}; ${Math.abs(quantityDelta)} ${product?.baseUnit || stockMovement.baseUnit || 'base units'})`
        : '';
      entries.push({
        date: adj.createdAt,
        refNo: stockMovement.reference || adj.id.slice(-6),
        description: `Adjustment: ${movementLabel}${enteredStock}`,
        inQty: Math.max(0, quantityDelta),
        outQty: Math.max(0, -quantityDelta),
        balance: 0,
      });
    }
    // Sale returns (stock comes back in)
    for (const sr of saleReturns) {
      for (const item of sr.items) {
        entries.push({
          date: sr.createdAt,
          refNo: sr.returnNo,
          description: `Sale Return (in)${unitSnapshot(item)}`,
          inQty: item.quantity,
          outQty: 0,
          balance: 0,
        });
      }
    }

    const transferMovements = [];
    for (const item of transfers) {
      const transfer = item.transfer;
      const addTransferMovement = (date, direction, branchName, branchId, description) => {
        if (s.branchId && branchId !== s.branchId) return;
        transferMovements.push({
          date,
          refNo: transfer.transferNo || transfer.id.slice(-6),
          description,
          inQty: direction === "in" ? Number(item.quantity || 0) : 0,
          outQty: direction === "out" ? Number(item.quantity || 0) : 0,
          branch: branchName || "Unassigned",
        });
      };
      if (item.productId === productId) {
        addTransferMovement(transfer.createdAt, "out", transfer.fromBranch?.name, transfer.fromBranchId, "Branch transfer (out)");
        if (transfer.status === "cancelled") {
          addTransferMovement(transfer.updatedAt, "in", transfer.fromBranch?.name, transfer.fromBranchId, "Cancelled transfer (restored)");
        }
      }
      if (transfer.status === "received" && (item.destinationProductId === productId || (!item.destinationProductId && item.productId === productId))) {
        addTransferMovement(transfer.updatedAt, "in", transfer.toBranch?.name, transfer.toBranchId, "Branch transfer (in)");
      }
    }
    entries.push(...transferMovements.filter((movement) => inReportRange(movement.date)));

    const productionMovements = [
      ...productionOrders.map((order) => ({
        date: order.updatedAt,
        refNo: order.orderNo,
        description: "Production completed (in)",
        inQty: Number(order.actualQuantity || order.quantity || 0),
        outQty: 0,
        branch: order.branch?.name || "Unassigned",
      })),
      ...productionWaste.map((waste) => ({
        date: waste.createdAt,
        refNo: waste.productionOrder?.orderNo || waste.id.slice(-6),
        description: `Production waste (out)${waste.reason ? `: ${waste.reason}` : ""}`,
        inQty: 0,
        outQty: Number(waste.quantity || 0),
        branch: waste.productionOrder?.branch?.name || "Unassigned",
      })),
    ];
    entries.push(...productionMovements.filter((movement) => inReportRange(movement.date)));

    const priorTransferNet = transferMovements
      .filter((movement) => fromDate && new Date(movement.date) < fromDate)
      .reduce((sum, movement) => sum + movement.inQty - movement.outQty, 0);
    const priorProductionNet = productionMovements
      .filter((movement) => fromDate && new Date(movement.date) < fromDate)
      .reduce((sum, movement) => sum + movement.inQty - movement.outQty, 0);
    const openingStock = openingFromRecordedMovements + priorTransferNet + priorProductionNet;

    entries.sort((a, b) => new Date(a.date) - new Date(b.date));

    let bal = openingStock;
    for (const e of entries) {
      bal += e.inQty - e.outQty;
      e.balance = bal;
    }

    res.json({
      product: product ? { id: product.id, name: product.name, sku: product.sku || "", baseUnit: product.baseUnit || "Piece", currentStock: Number(product.quantity || 0) } : null,
      openingStock,
      closingStock: entries.length ? entries[entries.length - 1].balance : openingStock,
      data: entries,
      note: "The ledger shows recorded movements. Opening quantities entered before movement history was captured may not have a dated ledger entry.",
      summary: {
        totalIn: entries.reduce((a, e) => a + e.inQty, 0),
        totalOut: entries.reduce((a, e) => a + e.outQty, 0),
        entryCount: entries.length,
        currentStock: Number(product.quantity || 0),
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/decision-support", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords, purchases, products, expenses, suppliers, salesWithItems, saleRecordsWithItems] = await Promise.all([
      prisma.sale.findMany({ where: saleWhere, select: { total: true, tax: true } }),
      salesView.findMany({ where: saleWhere, select: { total: true, tax: true } }),
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, df(req)), select: { total: true } }),
      prisma.product.findMany({ where: scopedWhere(s, { isActive: { not: false } }), select: { quantity: true, minStock: true, expiryDate: true } }),
      prisma.expense.findMany({ where: scopedExpenseWhere(s, expenseDateWhere(dateRangeFromQuery(req))), select: { amount: true } }),
      prisma.supplier.findMany({ where: scopedWhere(s), select: { balance: true } }),
      prisma.sale.findMany({
        where: saleWhere,
        select: { items: { select: { quantity: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } },
      }),
      salesView.findMany({
        where: saleWhere,
        select: { items: { select: { quantity: true, cost: true, conversionFactor: true, product: { select: { cost: true } } } } },
      }),
    ]);

    const cogs = [...salesWithItems, ...saleRecordsWithItems].reduce((sum, sale) => sum + saleCogs(sale), 0);

    const summary = buildDecisionSupportSummary({
      sales: [...sales, ...saleRecords],
      purchases,
      products,
      expenses: [...expenses, ...await journalExpenseRows(s, dateRangeFromQuery(req))],
      suppliers,
      cogs,
    });

    res.json({ data: summary, summary });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// ==================== RECEIVABLES REPORTS ====================
router.get("/receivables/outstanding", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const data = await loadOutstandingReceivableRows(prisma, salesView, s, saleVisibilityFilter(req));
    res.json({ data, summary: { count: data.length, totalOutstanding: data.reduce((sum, row) => sum + row.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/receivables/aging", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rows = await loadOutstandingReceivableRows(prisma, salesView, s, saleVisibilityFilter(req));
    const range = df(req).createdAt;
    const filteredRows = rows.filter((row) => !range || ((!range.gte || new Date(row.date) >= range.gte)
      && (!range.lte || new Date(row.date) <= range.lte)));
    res.json(buildAgingReport(filteredRows.map((row) => ({
      ...row,
      customerId: row.customerId,
      documentDate: row.date,
      dueDate: row.dueDate || null,
      originalAmount: Number(row.total || 0),
      paidAmount: Number(row.amountPaid || 0),
      reference: row.reference || `INV-${String(row.id || '').slice(-8).toUpperCase()}`,
      documentType: row.type,
      status: row.status,
    })), {
      entityKey: 'customer', entityIdKey: 'customerId', asOfDate: new Date(), title: 'Customer Aging Report',
    }));
  } catch (err) { handleBranchError(res, err); }
});

router.get("/receivables/collection", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const payments = await prisma.customerPayment.findMany({ where: scopedWhere(s, df(req)), include: { customer: { select: { name: true } }, sale: { select: { receiptNo: true } }, branch: { select: { name: true } }, allocations: { select: { targetType: true, amount: true } } }, orderBy: { createdAt: "desc" } });
    const accounts = await paymentAccountDetails(s.tenantId, payments, 'receipt');
    const paymentReferences = payments.flatMap((payment) => [payment.reference, payment.id, payment.transactionId]).filter(Boolean);
    const movements = paymentReferences.length ? await prisma.cashTransaction.findMany({
      where: { tenantId: s.tenantId, OR: [{ id: { in: paymentReferences } }, { reference: { in: paymentReferences } }] },
      include: { User: { select: { id: true, fname: true, lname: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }) : [];
    const movementByPaymentRef = new Map();
    movements.forEach((movement) => {
      if (movement.reference && !movementByPaymentRef.has(movement.reference)) movementByPaymentRef.set(movement.reference, movement);
      if (!movementByPaymentRef.has(movement.id)) movementByPaymentRef.set(movement.id, movement);
    });
    const receivablePayments = payments.filter((payment) => customerReceivablePaymentAmount(payment) > 0)
    const walletDeposits = payments.filter((payment) => customerWalletDepositAmount(payment) > 0)
    const rentCollections = await loadRentCollectionRows(s, df(req).createdAt || df(req).paymentDate || null);
    const data = [...receivablePayments.map((p) => {
      const account = accounts.get(p.id);
      const movement = [p.reference, p.id, p.transactionId].filter(Boolean).map((ref) => movementByPaymentRef.get(ref)).find(Boolean);
      return {
        createdAt: p.createdAt,
        customer: p.customer?.name || "Unknown customer",
        branch: p.branch?.name || "Unassigned",
        staff: movement ? userLabel(movement.User) : "",
        invoice: p.sale?.receiptNo || '—',
        amount: customerReceivablePaymentAmount(p),
        paymentMethod: p.paymentMethod || "cash",
        mobileProvider: p.mobileProvider || null,
        phoneNumber: p.phoneNumber || null,
        transactionId: String(p.transactionId || '').slice(0, 40) || null,
        reference: customerPaymentDisplayReference(p),
        accountName: account?.name || null,
        accountType: account?.type || null,
        accountNumber: account?.accountNumber || null,
        bankName: account?.bankName || null,
        accountHolder: account?.accountHolder || null,
        bankBranch: account?.branchName || null,
      };
    }), ...rentCollections].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ data, walletDeposits: walletDeposits.map((payment) => ({
      createdAt: payment.createdAt,
      customer: payment.customer?.name || 'Unknown customer',
      branch: payment.branch?.name || 'Unassigned',
      amount: customerWalletDepositAmount(payment),
      paymentMethod: payment.paymentMethod || 'cash',
      reference: customerPaymentDisplayReference(payment),
      notes: payment.notes || null,
    })), summary: {
      count: data.length,
      totalCollected: data.reduce((sum, payment) => sum + payment.amount, 0),
      walletDepositCount: walletDeposits.length,
      totalWalletDeposits: walletDeposits.reduce((sum, payment) => sum + customerWalletDepositAmount(payment), 0),
    } });
  } catch (err) { handleBranchError(res, err); }
});

// Posted property-rent receipts are stored outside `customerPayment`, so
// collections reports missed them for property-management businesses.
async function loadRentCollectionRows(scope, dateRange = null) {
  const tenantFeatures = await getTenantFeatures(scope.tenantId);
  if (!hasFeatureAccess(tenantFeatures, 'property_management.landlord') && !hasFeatureAccess(tenantFeatures, 'property_management.agent')) return [];
  if (!prisma.propertyRentPayment?.findMany) return [];
  const range = dateRange && Object.keys(dateRange).length ? { paymentDate: dateRange } : {};
  const payments = await prisma.propertyRentPayment.findMany({
    where: {
      tenantId: scope.tenantId,
      status: 'posted',
      ...range,
      ...(scope.branchId ? { tenancy: { unit: { property: { branchId: scope.branchId } } } } : {}),
    },
    include: {
      tenancy: { select: { tenantName: true, customerId: true, customer: { select: { name: true } }, unit: { select: { unitCode: true, property: { select: { name: true } } } } } },
      cashAccount: { select: { name: true, type: true } },
    },
    orderBy: { paymentDate: 'desc' },
  });
  return payments.map((payment) => ({
    createdAt: payment.paymentDate,
    customer: payment.tenancy?.customer?.name || payment.tenancy?.tenantName || 'Tenant',
    customerId: payment.tenancy?.customerId || null,
    branch: payment.tenancy?.unit?.property?.name ? `${payment.tenancy.unit.property.name} / ${payment.tenancy.unit.unitCode || 'Unit'}` : 'Property',
    staff: '',
    invoice: payment.receiptNo || '—',
    amount: toMoney(payment.amount),
    paymentMethod: payment.paymentMethod || 'cash',
    mobileProvider: payment.mobileProvider || null,
    phoneNumber: payment.phoneNumber || null,
    transactionId: String(payment.transactionRef || '').slice(0, 40) || null,
    reference: payment.receiptNo || null,
    accountName: payment.cashAccount?.name || null,
    accountType: payment.cashAccount?.type || null,
    accountNumber: null,
    bankName: null,
    accountHolder: null,
    bankBranch: null,
  }));
}

router.get("/receivables/overdue", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const now = new Date();
    const rows = await loadOutstandingReceivableRows(prisma, salesView, s, saleVisibilityFilter(req));
    const data = rows
      .filter((row) => Number(row.balance) > 0 && row.dueDate && new Date(row.dueDate) < now)
      .map((row) => ({
        customer: row.customer || 'Unknown',
        customerId: row.customerId,
        balance: Number(row.balance || 0),
        dueDate: row.dueDate,
        source: row.type || 'Receivable',
        reference: row.reference || null,
        daysOverdue: Math.max(0, Math.floor((now.getTime() - new Date(row.dueDate).getTime()) / 86400000)),
      }))
      .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
    res.json({ data, summary: { count: data.length, totalOverdue: data.reduce((a, r) => a + r.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== PAYABLES REPORTS ====================
router.get("/payables/outstanding", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const [purchases, suppliers] = await Promise.all([
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, { balance: { gt: 0 } }), include: { supplier: true }, orderBy: { createdAt: "asc" } }),
      prisma.supplier.findMany({ where: scopedWhere(s, { openingBalance: { gt: 0 }, balance: { gt: 0 } }), select: { id: true, name: true, balance: true, openingBalanceDate: true, createdAt: true } }),
    ]);
    const purchaseBalanceBySupplier = new Map();
    purchases.forEach((p) => purchaseBalanceBySupplier.set(p.supplierId, (purchaseBalanceBySupplier.get(p.supplierId) || 0) + Number(p.balance || 0)));
    const openingRows = suppliers.map((sup) => {
      const historicalBalance = Math.max(0, Number(sup.balance || 0) - (purchaseBalanceBySupplier.get(sup.id) || 0));
      return { supplier: sup.name, total: historicalBalance, balance: historicalBalance, source: "Opening Balance", createdAt: openingBalanceDate(sup) };
    }).filter((row) => row.balance > 0);
    const data = purchases.map((p) => ({ supplier: p.supplier?.name || "Unknown", total: p.total, balance: p.balance, createdAt: p.createdAt }));
    const ownerPayables = await loadOwnerPayableRows(req, s);
    const combined = [...openingRows, ...data, ...ownerPayables.map((row) => ({ supplier: row.party, total: row.balance, balance: row.balance, createdAt: row.date || new Date(0), source: row.type }))];
    res.json({ data: combined, summary: { count: combined.length, totalOutstanding: combined.reduce((a, p) => a + p.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/payables/aging", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const suppliers = await prisma.supplier.findMany({
      where: scopedWhere(s, { balance: { gt: 0 } }),
      include: {
        purchases: {
          where: { balance: { gt: 0 } },
          select: { id: true, supplierId: true, refNo: true, balance: true, dueDate: true, createdAt: true, total: true, amountPaid: true, paymentStatus: true },
        },
      },
      orderBy: { name: 'asc' },
    });
    const range = df(req).createdAt;
    const allTransactions = [];
    for (const supplier of suppliers) {
      const allOpenPurchaseBalance = supplier.purchases.reduce((sum, purchase) => sum + Number(purchase.balance || 0), 0);
      const openingResidual = Math.max(0, Number(supplier.balance || 0) - allOpenPurchaseBalance);
      const openingDate = supplier.openingBalanceDate || supplier.createdAt;
      if (openingResidual > 0 && (!range || ((!range.gte || openingDate >= range.gte) && (!range.lte || openingDate <= range.lte)))) {
        allTransactions.push({
          id: `opening-${supplier.id}`, supplierId: supplier.id, supplier: supplier.name,
          documentType: 'Opening Balance', reference: 'Opening Balance', documentDate: openingDate,
          agingBasis: supplier.openingBalanceDate ? 'Opening balance date' : 'Supplier record date (no opening date set)',
          dueDate: null, originalAmount: Number(supplier.openingBalance || openingResidual),
          paidAmount: Math.max(0, Number(supplier.openingBalance || 0) - openingResidual), balance: openingResidual,
          status: 'opening_balance',
        });
      }
      for (const purchase of supplier.purchases) {
        if (range && ((range.gte && purchase.createdAt < range.gte) || (range.lte && purchase.createdAt > range.lte))) continue;
        allTransactions.push({
          id: purchase.id, supplierId: supplier.id, supplier: supplier.name,
          documentType: 'Supplier Bill', reference: purchase.refNo || purchase.id.slice(-6),
          documentDate: purchase.createdAt, dueDate: purchase.dueDate || null,
          originalAmount: Number(purchase.total || 0), paidAmount: Number(purchase.amountPaid || 0),
          balance: Number(purchase.balance || 0), status: purchase.paymentStatus,
        });
      }
    }
    const ownerPayables = await loadOwnerPayableRows(req, s);
    for (const row of ownerPayables) {
      allTransactions.push({
        id: row.id, supplierId: row.ownerId, supplier: row.party,
        documentType: 'Landlord Payable', reference: row.reference || 'Rent accrual',
        documentDate: row.date || new Date(), dueDate: row.dueDate || null,
        originalAmount: row.total, paidAmount: row.paid,
        balance: row.balance, status: 'outstanding',
      });
    }
    res.json(buildAgingReport(allTransactions, {
      entityKey: 'supplier', entityIdKey: 'supplierId', asOfDate: new Date(), title: 'Supplier Aging Report',
    }));
  } catch (err) { handleBranchError(res, err); }
});

router.get("/payables/payment-history", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const payments = await prisma.supplierPayment.findMany({ where: scopedWhere(s, df(req)), include: { supplier: { select: { name: true } }, purchase: { select: { refNo: true } } }, orderBy: { createdAt: "desc" } });
    const accounts = await paymentAccountDetails(s.tenantId, payments, 'payment');
    const modulePayments = await loadModulePayablePaymentRows(req, s, df(req).createdAt || null);
    const data = [
      ...payments.map((p) => {
        const account = accounts.get(p.id);
        return {
          createdAt: p.createdAt,
          supplier: p.supplier?.name || "Unknown",
          bill: p.purchase?.refNo || '—',
          amount: p.amount,
          paymentMethod: p.paymentMethod || "cash",
          mobileProvider: p.mobileProvider || null,
          phoneNumber: p.phoneNumber || null,
          transactionId: p.transactionId || null,
          reference: p.reference || null,
          accountName: account?.name || null,
          accountType: account?.type || null,
          accountNumber: account?.accountNumber || null,
          bankName: account?.bankName || null,
          accountHolder: account?.accountHolder || null,
          bankBranch: account?.branchName || null,
        };
      }),
      ...modulePayments,
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ data, summary: { count: data.length, totalPaid: data.reduce((a, p) => a + p.amount, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/payables/overdue", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const now = new Date();
    const [purchases, openPurchases, suppliers] = await Promise.all([
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, { balance: { gt: 0 }, dueDate: { lt: now } }), include: { supplier: true }, orderBy: { dueDate: "asc" } }),
      prisma.supplierPurchase.findMany({ where: scopedWhere(s, { balance: { gt: 0 } }), select: { supplierId: true, balance: true } }),
      prisma.supplier.findMany({
        where: scopedWhere(s, { openingBalance: { gt: 0 }, balance: { gt: 0 } }),
        select: { id: true, name: true, balance: true, openingBalance: true, openingBalanceDate: true, createdAt: true },
      }),
    ]);
    const openPurchasesBySupplier = new Map();
    openPurchases.forEach((purchase) => openPurchasesBySupplier.set(purchase.supplierId, (openPurchasesBySupplier.get(purchase.supplierId) || 0) + Number(purchase.balance || 0)));
    const openingRows = suppliers.map((supplier) => {
      const dueDate = openingBalanceDate(supplier);
      const historicalBalance = Math.max(0, Number(supplier.balance || 0) - (openPurchasesBySupplier.get(supplier.id) || 0));
      return {
        supplier: supplier.name,
        balance: historicalBalance,
        dueDate,
        source: "Opening Balance",
        daysOverdue: Math.max(0, Math.floor((now.getTime() - new Date(dueDate).getTime()) / 86400000)),
      };
    }).filter((row) => row.balance > 0 && new Date(row.dueDate) < now);
    const ownerPayables = (await loadOwnerPayableRows(req, s))
      .filter((row) => row.dueDate && new Date(row.dueDate) < now)
      .map((row) => ({
        supplier: row.party,
        balance: row.balance,
        dueDate: row.dueDate,
        source: "Landlord Payable",
        daysOverdue: Math.max(0, Math.floor((now.getTime() - new Date(row.dueDate).getTime()) / 86400000)),
      }));
    const data = [
      ...openingRows,
      ...purchases.map((p) => ({
        supplier: p.supplier?.name || "Unknown",
        balance: Number(p.balance || 0),
        dueDate: p.dueDate,
        source: "Bill",
        daysOverdue: p.dueDate ? Math.max(0, Math.floor((now.getTime() - new Date(p.dueDate).getTime()) / 86400000)) : 0,
      })),
      ...ownerPayables,
    ].sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
    res.json({ data, summary: { count: data.length, totalOverdue: data.reduce((a, p) => a + p.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== BUSINESS PERFORMANCE REPORTS ====================
router.get("/performance/branch", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { branch: { select: { name: true } } } }),
      salesView.findMany({ where, include: { branch: { select: { name: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      const name = sale.branch?.name || "Unassigned";
      if (!map[name]) map[name] = { branch: name, count: 0, revenue: 0, discount: 0, avgSale: 0 };
      map[name].count++; map[name].revenue += sale.total; map[name].discount += sale.discount || 0;
    });
    Object.values(map).forEach((b) => { b.avgSale = b.count ? b.revenue / b.count : 0; });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/performance/product", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      salesView.findMany({ where, include: { items: { include: { product: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const name = item.product?.name || item.customName || "Unknown";
        if (!map[name]) map[name] = { product: name, quantity: 0, revenue: 0, profit: 0, transactions: 0 };
        map[name].quantity += item.quantity;
        map[name].revenue += item.total;
        map[name].profit += saleItemProfit(item);
        map[name].transactions++;
      });
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/performance/category", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: { include: { category: true } } } } } }),
      salesView.findMany({ where, include: { items: { include: { product: { include: { category: true } } } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const cat = item.product?.category?.name || "Uncategorized";
        if (!map[cat]) map[cat] = { category: cat, quantity: 0, revenue: 0, profit: 0 };
        map[cat].quantity += item.quantity;
        map[cat].revenue += item.total;
        map[cat].profit += saleItemProfit(item);
      });
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/performance/user-activity", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const logs = await prisma.auditLog.findMany({ where: { tenantId: s.tenantId, ...df(req, "createdAt") }, orderBy: { createdAt: "desc" }, take: 500 });
    const map = {};
    logs.forEach((l) => {
      const email = l.userEmail || "Unknown";
      if (!map[email]) map[email] = { user: email, actions: 0, models: new Set() };
      map[email].actions++;
      map[email].models.add(l.model);
    });
    const data = Object.values(map).map((x) => ({ ...x, models: [...x.models] }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/performance/top-products", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      salesView.findMany({ where, include: { items: { include: { product: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const name = item.product?.name || item.customName || "Unknown";
        if (!map[name]) map[name] = { product: name, quantity: 0, revenue: 0, profit: 0 };
        map[name].quantity += item.quantity;
        map[name].revenue += item.total;
        map[name].profit += saleItemProfit(item);
      });
    });
    res.json({ data: Object.values(map).sort((a, b) => b.quantity - a.quantity).slice(0, 20) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/performance/least-products", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedCollectedSaleWhere(req, s);
    const [sales, saleRecords] = await Promise.all([
      prisma.sale.findMany({ where, include: { items: { include: { product: true } } } }),
      salesView.findMany({ where, include: { items: { include: { product: true } } } }),
    ]);
    const map = {};
    [...sales, ...saleRecords].forEach((sale) => {
      sale.items.forEach((item) => {
        const name = item.product?.name || item.customName || "Unknown";
        if (!map[name]) map[name] = { product: name, quantity: 0, revenue: 0, profit: 0 };
        map[name].quantity += item.quantity;
        map[name].revenue += item.total;
        map[name].profit += saleItemProfit(item);
      });
    });
    res.json({ data: Object.values(map).sort((a, b) => a.quantity - b.quantity).slice(0, 20) });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== SERVICE REPORTS ====================
router.get("/services/summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = { ...scopedWhere(s), itemType: "service", isActive: { not: false } };
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const [agg, count] = await Promise.all([
      prisma.product.aggregate({ where, _sum: { price: true }, _avg: { price: true } }),
      prisma.product.count({ where }),
    ]);
    // Count how many times services were sold
    const saleItemWhere = { product: { ...scopedWhere(s), itemType: "service" }, sale: saleWhere };
    const saleItems = await prisma.saleItem.findMany({
      where: saleItemWhere,
      include: { product: { select: { name: true } } },
    });
    const totalRevenue = saleItems.reduce((a, i) => a + i.total, 0);
    const totalQuantity = saleItems.reduce((a, i) => a + i.quantity, 0);
    res.json({
      count,
      totalRevenue,
      totalQuantity,
      avgPrice: agg._avg.price || 0,
      salesCount: saleItems.length,
    });
  } catch (err) { console.error("services/summary error:", err); handleBranchError(res, err); }
});

router.get("/services/list", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const services = await prisma.product.findMany({
      where: scopedWhere(s, { itemType: "service", isActive: { not: false } }),
      include: { category: true, branch: { select: { name: true } } },
      orderBy: { name: "asc" },
    });
    const data = services.map((p) => ({
      name: p.name,
      category: p.serviceCategory || p.category?.name || "Uncategorized",
      price: p.price || 0,
      estimatedHours: p.estimatedHours || 0,
      branch: p.branch?.name || "Unassigned",
    }));
    res.json({ data, summary: { count: data.length, totalValue: data.reduce((a, p) => a + p.price, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/services/sales", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const saleItems = await prisma.saleItem.findMany({
      where: { product: { ...scopedWhere(s), itemType: "service" }, sale: saleWhere },
      include: { product: { select: { name: true, serviceCategory: true } }, sale: { select: { receiptNo: true, createdAt: true } } },
      orderBy: { createdAt: "desc" },
    });
    const data = saleItems.map((i) => ({
      service: i.product?.name || "Unknown",
      category: i.product?.serviceCategory || "Uncategorized",
      receiptNo: i.sale?.receiptNo || "",
      customer: "Walk-in",
      quantity: i.quantity,
      total: i.total,
      date: i.createdAt,
    }));
    res.json({ data, summary: { count: data.length, totalRevenue: data.reduce((a, d) => a + d.total, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/services/by-category", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const saleItems = await prisma.saleItem.findMany({
      where: { product: { ...scopedWhere(s), itemType: "service" }, sale: saleWhere },
      include: { product: { select: { name: true, serviceCategory: true } } },
    });
    const map = {};
    saleItems.forEach((i) => {
      const cat = i.product?.serviceCategory || "Uncategorized";
      if (!map[cat]) map[cat] = { category: cat, quantity: 0, revenue: 0, count: 0 };
      map[cat].quantity += i.quantity;
      map[cat].revenue += i.total;
      map[cat].count++;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/services/by-branch", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const saleItems = await prisma.saleItem.findMany({
      where: { product: { ...scopedWhere(s), itemType: "service" }, sale: saleWhere },
      include: { product: { select: { name: true } }, sale: { select: { branch: { select: { name: true } } } } },
    });
    const map = {};
    saleItems.forEach((i) => {
      const branch = i.sale?.branch?.name || "Unassigned";
      if (!map[branch]) map[branch] = { branch, count: 0, revenue: 0 };
      map[branch].count++;
      map[branch].revenue += i.total;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/services/top", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const saleWhere = scopedCollectedSaleWhere(req, s);
    const saleItems = await prisma.saleItem.findMany({
      where: { product: { ...scopedWhere(s), itemType: "service" }, sale: saleWhere },
      include: { product: { select: { name: true } } },
    });
    const map = {};
    saleItems.forEach((i) => {
      const name = i.product?.name || "Unknown";
      if (!map[name]) map[name] = { service: name, quantity: 0, revenue: 0 };
      map[name].quantity += i.quantity;
      map[name].revenue += i.total;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue).slice(0, 20) });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== SERVICE BUSINESS REPORTS ====================
router.get("/service-business/appointments", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req, "scheduledDate"));
    const [total, scheduled, confirmed, inProgress, completed, cancelled, noShow] = await Promise.all([
      prisma.appointment.count({ where }),
      prisma.appointment.count({ where: { ...where, status: "scheduled" } }),
      prisma.appointment.count({ where: { ...where, status: "confirmed" } }),
      prisma.appointment.count({ where: { ...where, status: "in_progress" } }),
      prisma.appointment.count({ where: { ...where, status: "completed" } }),
      prisma.appointment.count({ where: { ...where, status: "cancelled" } }),
      prisma.appointment.count({ where: { ...where, status: "no_show" } }),
    ]);
    const revenueAgg = await prisma.appointment.aggregate({ where: { ...where, status: "completed" }, _sum: { actualPrice: true, price: true } });
    res.json({ total, scheduled, confirmed, inProgress, completed, cancelled, noShow, completedRevenue: revenueAgg._sum.actualPrice || revenueAgg._sum.price || 0 });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/service-business/technicians", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s);
    const techs = await prisma.serviceTechnician.findMany({ where, include: { _count: { select: { jobCards: true } } } });
    const data = techs.map(t => ({ id: t.id, name: t.name, role: t.role, rating: t.rating, totalJobs: t.totalJobs, completedJobs: t.completedJobs, jobCards: t._count.jobCards, availability: t.availability, hourlyRate: t.hourlyRate }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/service-business/contracts", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req, "startDate"));
    const [total, active, expired, terminated, pendingRenewal] = await Promise.all([
      prisma.serviceContract.count({ where }),
      prisma.serviceContract.count({ where: { ...where, status: "active" } }),
      prisma.serviceContract.count({ where: { ...where, status: "expired" } }),
      prisma.serviceContract.count({ where: { ...where, status: "terminated" } }),
      prisma.serviceContract.count({ where: { ...where, status: "pending_renewal" } }),
    ]);
    const valueAgg = await prisma.serviceContract.aggregate({ where: { ...where, status: "active" }, _sum: { value: true } });
    res.json({ total, active, expired, terminated, pendingRenewal, activeValue: valueAgg._sum.value || 0 });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/service-business/feedback", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req, "createdAt"));
    const [total, avgAgg] = await Promise.all([
      prisma.serviceFeedback.count({ where }),
      prisma.serviceFeedback.aggregate({ where, _avg: { rating: true, serviceQuality: true, timeliness: true, professionalism: true, valueForMoney: true } }),
    ]);
    const ratingDist = await Promise.all([1, 2, 3, 4, 5].map(r => prisma.serviceFeedback.count({ where: { ...where, rating: r } })));
    const recommendCount = await prisma.serviceFeedback.count({ where: { ...where, wouldRecommend: true } });
    res.json({
      total,
      avgRating: avgAgg._avg.rating || 0,
      avgServiceQuality: avgAgg._avg.serviceQuality || 0,
      avgTimeliness: avgAgg._avg.timeliness || 0,
      avgProfessionalism: avgAgg._avg.professionalism || 0,
      avgValueForMoney: avgAgg._avg.valueForMoney || 0,
      ratingDist: { 1: ratingDist[0], 2: ratingDist[1], 3: ratingDist[2], 4: ratingDist[3], 5: ratingDist[4] },
      recommendRate: total > 0 ? (recommendCount / total) * 100 : 0,
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get('/sales/service-jobs', requireServiceFeature('service.job_cards'), async (req, res) => {
  try {
    const scope = await getScope(req);
    const cards = await prisma.serviceJobCard.findMany({ where: scopedWhere(scope, { sale: scopedCollectedSaleWhere(req, scope), saleId: { not: null } }), include: saleJobInclude, orderBy: { createdAt: 'desc' } });
    res.json({ data: cards.map(saleJobReportRow) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/service-business/job-cards", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, df(req, "createdAt"));
    const [total, pending, inProgress, onHold, completed, cancelled] = await Promise.all([
      prisma.serviceJobCard.count({ where }),
      prisma.serviceJobCard.count({ where: { ...where, status: "pending" } }),
      prisma.serviceJobCard.count({ where: { ...where, status: "in_progress" } }),
      prisma.serviceJobCard.count({ where: { ...where, status: "on_hold" } }),
      prisma.serviceJobCard.count({ where: { ...where, status: "completed" } }),
      prisma.serviceJobCard.count({ where: { ...where, status: "cancelled" } }),
    ]);
    const costAgg = await prisma.serviceJobCard.aggregate({ where: { ...where, status: "completed" }, _sum: { laborCost: true, partsCost: true, totalCost: true } });
    const cards = await prisma.serviceJobCard.findMany({ where, include: saleJobInclude, orderBy: { createdAt: 'desc' } });
    res.json({ data: cards.map(saleJobReportRow), total, pending, inProgress, onHold, completed, cancelled, laborCost: costAgg._sum.laborCost || 0, partsCost: costAgg._sum.partsCost || 0, totalCost: costAgg._sum.totalCost || 0 });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/service-business/work-orders", authenticateToken, async (req,res) => {
  try {
    const s = await getScope(req);
    const where = scopedWhere(s, { ...df(req, "createdAt"), serviceKind: "work_order" });
    const [total, open, inProgress, onHold, completed, cancelled] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.count({ where: { ...where, status: "open" } }),
      prisma.workOrder.count({ where: { ...where, status: "in_progress" } }),
      prisma.workOrder.count({ where: { ...where, status: "on_hold" } }),
      prisma.workOrder.count({ where: { ...where, status: "completed" } }),
      prisma.workOrder.count({ where: { ...where, status: "cancelled" } }),
    ]);
    const costAgg = await prisma.workOrder.aggregate({ where: { ...where, status: "completed" }, _sum: { estimatedCost: true, actualCost: true, laborCost: true, partsCost: true } });
    res.json({ total, open, inProgress, onHold, completed, cancelled, estimatedCost: costAgg._sum.estimatedCost || 0, actualCost: costAgg._sum.actualCost || 0, laborCost: costAgg._sum.laborCost || 0, partsCost: costAgg._sum.partsCost || 0 });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== RENTAL REPORTS ====================
router.get("/rentals/summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const reportDateScope = df(req, "hireDate");
    const where = scopedWhere(s, { ...reportDateScope, isHistoricalRecord: false });
    const historicalWhere = scopedWhere(s, { ...reportDateScope, isHistoricalRecord: true });
    const [agg, count, activeCount, returnedCount, cancelledCount, bookingLines, historicalCount, historicalAmountNotPosted, historicalReceivableOutstanding] = await Promise.all([
      prisma.rental.aggregate({ where, _sum: { totalAmount: true, depositAmount: true, amountPaid: true, balance: true, discount: true, taxAmount: true } }),
      prisma.rental.count({ where }),
      prisma.rental.count({ where: { ...where, status: "active" } }),
      prisma.rental.count({ where: { ...where, status: "returned" } }),
      prisma.rental.count({ where: { ...where, status: "cancelled" } }),
      prisma.rental.findMany({ where, select: { totalAmount: true, taxAmount: true, items: { select: { netAmount: true } }, chargeLines: { select: { lineType: true, quantity: true, unitCost: true, netAmount: true, taxAmount: true, stockConsumedAt: true } } } }),
      prisma.rental.count({ where: historicalWhere }),
      prisma.rental.aggregate({ where: { ...historicalWhere, isHistoricalReceivable: false }, _sum: { totalAmount: true } }),
      prisma.rental.aggregate({ where: { ...historicalWhere, isHistoricalReceivable: true }, _sum: { balance: true } }),
    ]);
    const goodsBookedAmount = bookingLines.reduce((sum, rental) => sum + rental.chargeLines.filter(line => line.lineType === "consumable").reduce((lineSum, line) => lineSum + Number(line.netAmount || 0) + Number(line.taxAmount || 0), 0), 0);
    const totalBookedAmount = bookingLines.reduce((sum, rental) => sum + Number(rental.totalAmount || 0), 0);
    const consumablesIssuedCost = bookingLines.reduce((sum, rental) => sum + rental.chargeLines.filter(line => line.lineType === "consumable" && line.stockConsumedAt).reduce((lineSum, line) => lineSum + Number(line.unitCost || 0) * Number(line.quantity || 0), 0), 0);
    res.json({
      count,
      totalRevenue: agg._sum.totalAmount || 0,
      totalDeposit: agg._sum.depositAmount || 0,
      totalPaid: agg._sum.amountPaid || 0,
      totalBalance: agg._sum.balance || 0,
      totalDiscount: agg._sum.discount || 0,
      totalTax: agg._sum.taxAmount || 0,
      goodsBookedAmount,
      serviceAndHireBookedAmount: Math.max(0, totalBookedAmount - goodsBookedAmount),
      consumablesIssuedCost,
      historicalCount,
      historicalAmountNotPosted: historicalAmountNotPosted._sum.totalAmount || 0,
      historicalReceivableOutstanding: historicalReceivableOutstanding._sum.balance || 0,
      activeCount,
      returnedCount,
      cancelledCount,
    });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/list", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { ...df(req, "hireDate"), isHistoricalRecord: false }),
      include: { customer: { select: { name: true, phone: true } }, branch: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { hireDate: "desc" },
    });
    const data = rentals.map((r) => ({
      rentalNo: r.rentalNo,
      customer: r.customer?.name || r.customerName || "Walk-in",
      item: r.items.map((item) => item.product?.name || "Unknown item").join("\n") || "—",
      quantity: r.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      phone: r.customer?.phone || r.customerPhone || "",
      branch: r.branch?.name || "Unassigned",
      hireDate: r.hireDate,
      expectedReturnDate: r.expectedReturnDate,
      actualReturnDate: r.actualReturnDate,
      status: r.status,
      totalAmount: r.totalAmount,
      deposit: r.depositAmount,
      paid: r.amountPaid,
      balance: r.balance,
      itemCount: r.items.length,
    }));
    res.json({ data, summary: { count: data.length, totalRevenue: data.reduce((a, d) => a + d.totalAmount, 0), totalDeposit: data.reduce((a, d) => a + d.deposit, 0), totalBalance: data.reduce((a, d) => a + d.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/by-item", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { ...df(req, "hireDate"), isHistoricalRecord: false }),
      include: { items: { include: { product: { select: { name: true } } } } },
    });
    const map = {};
    rentals.forEach((r) => {
      r.items.forEach((i) => {
        const name = i.product?.name || "Unknown";
        if (!map[name]) map[name] = { item: name, hireCount: 0, totalRevenue: 0, totalDeposit: 0 };
        map[name].hireCount++;
        map[name].totalRevenue += i.totalAmount;
        map[name].totalDeposit += r.depositAmount || 0;
      });
    });
    res.json({ data: Object.values(map).sort((a, b) => b.totalRevenue - a.totalRevenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/by-customer", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { ...df(req, "hireDate"), isHistoricalRecord: false }),
      include: { customer: { select: { name: true } } },
    });
    const map = {};
    rentals.forEach((r) => {
      const name = r.customer?.name || r.customerName || "Walk-in";
      if (!map[name]) map[name] = { customer: name, count: 0, totalRevenue: 0, totalDeposit: 0, balance: 0 };
      map[name].count++;
      map[name].totalRevenue += r.totalAmount;
      map[name].totalDeposit += r.depositAmount;
      map[name].balance += r.balance;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.totalRevenue - a.totalRevenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/by-branch", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { ...df(req, "hireDate"), isHistoricalRecord: false }),
      include: { branch: { select: { name: true } } },
    });
    const map = {};
    rentals.forEach((r) => {
      const name = r.branch?.name || "Unassigned";
      if (!map[name]) map[name] = { branch: name, count: 0, revenue: 0, deposit: 0 };
      map[name].count++;
      map[name].revenue += r.totalAmount;
      map[name].deposit += r.depositAmount;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.revenue - a.revenue) });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/active", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { isHistoricalRecord: false, status: "active" }),
      include: { customer: { select: { name: true, phone: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { expectedReturnDate: "asc" },
    });
    const now = new Date();
    const data = rentals.map((r) => ({
      rentalNo: r.rentalNo,
      customer: r.customer?.name || r.customerName || "Walk-in",
      phone: r.customer?.phone || r.customerPhone || "",
      hireDate: r.hireDate,
      expectedReturnDate: r.expectedReturnDate,
      daysOverdue: r.expectedReturnDate < now ? Math.floor((now - new Date(r.expectedReturnDate)) / 86400000) : 0,
      totalAmount: r.totalAmount,
      balance: r.balance,
      itemCount: r.items.length,
    }));
    res.json({ data, summary: { count: data.length, overdue: data.filter((d) => d.daysOverdue > 0).length, totalBalance: data.reduce((a, d) => a + d.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/overdue", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const now = new Date();
    const rentals = await prisma.rental.findMany({
      where: { ...scopedWhere(s, { isHistoricalRecord: false, status: "active" }), expectedReturnDate: { lt: now } },
      include: { customer: { select: { name: true, phone: true } }, items: { include: { product: { select: { name: true } } } } },
      orderBy: { expectedReturnDate: "asc" },
    });
    const data = rentals.map((r) => ({
      rentalNo: r.rentalNo,
      customer: r.customer?.name || r.customerName || "Walk-in",
      phone: r.customer?.phone || r.customerPhone || "",
      hireDate: r.hireDate,
      expectedReturnDate: r.expectedReturnDate,
      daysOverdue: Math.floor((now - new Date(r.expectedReturnDate)) / 86400000),
      totalAmount: r.totalAmount,
      balance: r.balance,
      itemCount: r.items.length,
    }));
    res.json({ data, summary: { count: data.length, totalBalance: data.reduce((a, d) => a + d.balance, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/returns", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({
      where: scopedWhere(s, { ...df(req, "actualReturnDate"), isHistoricalRecord: false, status: "returned" }),
      include: { customer: { select: { name: true } }, items: true },
      orderBy: { actualReturnDate: "desc" },
    });
    const data = rentals.map((r) => ({
      rentalNo: r.rentalNo,
      customer: r.customer?.name || r.customerName || "Walk-in",
      hireDate: r.hireDate,
      actualReturnDate: r.actualReturnDate,
      totalAmount: r.totalAmount,
      depositStatus: r.depositStatus,
      damageFees: r.items.reduce((a, i) => a + (i.damageFee || 0), 0),
    }));
    res.json({ data, summary: { count: data.length, totalDamageFees: data.reduce((a, d) => a + d.damageFees, 0) } });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/daily", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tenant = await prisma.tenant.findUnique({ where: { id: s.tenantId }, select: { timezone: true, tradingHours: true } });
    const timeZone = tenant?.timezone || "Africa/Kampala";
    const defaultDay = localDateAt(new Date(), timeZone);
    const from = req.query.from || req.query.to || defaultDay;
    const to = req.query.to || from;
    const { start, end } = dayRange(from, to, timeZone, tenant?.tradingHours);
    const hireRange = { hireDate: { gte: start, lte: end } };
    const paymentRange = { paymentDate: { gte: start, lte: end } };
    const returnDateRange = { gte: start, lte: end };
    const [rentals, payments, returns] = await Promise.all([
      prisma.rental.findMany({
        where: scopedWhere(s, { ...hireRange, isHistoricalRecord: false }),
        include: { customer: { select: { name: true } }, branch: { select: { name: true } }, User: { select: { fname: true, lname: true } }, items: { include: { product: { select: { name: true } } } } },
        orderBy: { hireDate: "asc" },
      }),
      prisma.rentalPayment.findMany({
        where: { tenantId: s.tenantId, status: "posted", ...paymentRange, ...(s.branchId ? { rental: { branchId: s.branchId } } : {}) },
        include: { user: { select: { fname: true, lname: true } }, rental: { select: { rentalNo: true, customerName: true, customer: { select: { name: true } }, branch: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } } } },
        orderBy: { paymentDate: "asc" },
      }),
      prisma.rental.findMany({
        where: scopedWhere(s, { isHistoricalRecord: false, status: "returned", actualReturnDate: { ...returnDateRange, not: null } }),
        include: { customer: { select: { name: true } }, branch: { select: { name: true } }, User: { select: { fname: true, lname: true } }, items: { include: { product: { select: { name: true } } } } },
        orderBy: { actualReturnDate: "asc" },
      }),
    ]);
    const itemSummary = (items = []) => ({
      item: items.map((item) => item.product?.name || "Unknown item").join("\n") || "—",
      quantity: items.map((item) => Number(item.quantity || 0)).join("\n") || "—",
      itemCount: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    });
    const transactions = [];
    const pushTransaction = (row) => transactions.push({ ...row, date: row.date, amount: Number(row.amount || 0) });
    rentals.forEach((rental) => pushTransaction({
      id: `rental-${rental.id}`, date: rental.hireDate, type: rental.bookingState === "reserved" ? "Reservation" : "Rental Started",
      reference: rental.rentalNo, customer: rental.customer?.name || rental.customerName || "Walk-in", staff: [rental.User?.fname, rental.User?.lname].filter(Boolean).join(" ") || "—",
      branch: rental.branch?.name || "Unassigned", paymentMethod: rental.paymentMethod || "—", amount: rental.totalAmount,
      balance: rental.balance, status: rental.status, ...itemSummary(rental.items),
    }));
    payments.forEach((payment) => {
      const receivedKinds = ["rental_payment", "rental_advance", "deposit"];
      const refundKinds = ["deposit_refund", "rental_advance_refund"];
      const type = payment.kind === "deposit" ? "Deposit Received"
        : payment.kind === "deposit_refund" ? "Deposit Refund"
          : payment.kind === "rental_advance_refund" ? "Advance Refund"
            : payment.kind === "rental_advance" ? "Rental Advance" : "Rental Payment";
      pushTransaction({
        id: `rental-payment-${payment.id}`, date: payment.paymentDate, type, reference: payment.receiptNo,
        customer: payment.rental?.customer?.name || payment.rental?.customerName || "Walk-in",
        staff: [payment.user?.fname, payment.user?.lname].filter(Boolean).join(" ") || "—",
        branch: payment.rental?.branch?.name || "Unassigned", paymentMethod: payment.paymentMethod || "—",
        amount: payment.amount, direction: refundKinds.includes(payment.kind) ? "out" : receivedKinds.includes(payment.kind) ? "in" : "neutral",
        status: payment.status, ...itemSummary(payment.rental?.items),
      });
    });
    returns.forEach((rental) => pushTransaction({
      id: `rental-return-${rental.id}`, date: rental.actualReturnDate, type: "Rental Returned", reference: rental.rentalNo,
      customer: rental.customer?.name || rental.customerName || "Walk-in", staff: [rental.User?.fname, rental.User?.lname].filter(Boolean).join(" ") || "—",
      branch: rental.branch?.name || "Unassigned", paymentMethod: "—", amount: (rental.items || []).reduce((sum, item) => sum + Number(item.damageFee || 0), 0),
      status: rental.status, ...itemSummary(rental.items),
    }));
    transactions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const summary = {
      rentalsStarted: rentals.length,
      rentalCharges: rentals.reduce((sum, rental) => sum + Number(rental.totalAmount || 0), 0),
      rentalPayments: payments.filter((payment) => ["rental_payment", "rental_advance"].includes(payment.kind)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      depositsReceived: payments.filter((payment) => payment.kind === "deposit").reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      depositsRefunded: payments.filter((payment) => ["deposit_refund", "rental_advance_refund"].includes(payment.kind)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      returns: returns.length,
      damageFees: returns.reduce((sum, rental) => sum + (rental.items || []).reduce((itemSum, item) => itemSum + Number(item.damageFee || 0), 0), 0),
      outstandingBalance: rentals.reduce((sum, rental) => sum + Math.max(0, Number(rental.balance || 0)), 0),
      overdueRentals: rentals.filter((rental) => rental.status === "active" && rental.expectedReturnDate < new Date()).length,
    };
    const dailyMap = new Map();
    for (const transaction of transactions) {
      const day = businessDayKey(transaction.date, req.businessDay?.tradingHours, timeZone) || localDateAt(new Date(transaction.date), timeZone);
      const point = dailyMap.get(day) || { date: day, rentals: 0, rentalCharges: 0, payments: 0, deposits: 0, refunds: 0, returns: 0 };
      if (transaction.type === "Rental Started" || transaction.type === "Reservation") { point.rentals += 1; point.rentalCharges += transaction.amount; }
      if (["Rental Payment", "Rental Advance"].includes(transaction.type)) point.payments += transaction.amount;
      if (transaction.type === "Deposit Received") point.deposits += transaction.amount;
      if (["Deposit Refund", "Advance Refund"].includes(transaction.type)) point.refunds += transaction.amount;
      if (transaction.type === "Rental Returned") point.returns += 1;
      dailyMap.set(day, point);
    }
    res.json({ title: "Daily Rental Report", summary, data: [...dailyMap.values()], transactions, period: { from, to, timeZone }, generatedAt: new Date().toISOString() });
  } catch (err) { handleBranchError(res, err); }
});

router.get("/rentals/monthly", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const rentals = await prisma.rental.findMany({ where: scopedWhere(s, { ...df(req, "hireDate"), isHistoricalRecord: false }), orderBy: { hireDate: "asc" } });
    const map = {};
    rentals.forEach((r) => {
      const m = new Date(r.hireDate).toISOString().slice(0, 7);
      if (!map[m]) map[m] = { month: m, count: 0, revenue: 0, deposit: 0 };
      map[m].count++;
      map[m].revenue += r.totalAmount;
      map[m].deposit += r.depositAmount;
    });
    res.json({ data: Object.values(map) });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== FUEL STATION REPORTS ====================

// Fuel Sales Summary
router.get("/fuel/sales-summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const shifts = await prisma.fuelShiftReport.findMany({
      where: scopedWhere(s, df(req, "startDate")),
    });
    const totalLitres = shifts.reduce((a, x) => a + (x.litresSold || 0), 0);
    const cashSales = shifts.reduce((a, x) => a + (x.cashSales || 0), 0);
    const mobileSales = shifts.reduce((a, x) => a + (x.mobileSales || 0), 0);
    const creditSales = shifts.reduce((a, x) => a + (x.creditSales || 0), 0);
    const totalSales = shifts.reduce((a, x) => a + (x.totalSales || 0), 0);
    const lubricantSales = shifts.reduce((a, x) => a + (x.lubricantSales || 0), 0);
    const carWashIncome = shifts.reduce((a, x) => a + (x.carWashIncome || 0), 0);
    const expenses = shifts.reduce((a, x) => a + (x.expenses || 0), 0);
    const netAmount = shifts.reduce((a, x) => a + (x.netAmount || 0), 0);
    const reconciliationVariance = shifts.reduce((a, x) => a + (x.reconciliationVariance || 0), 0);
    const shiftsAwaitingReview = shifts.filter(x => x.status === 'review_required').length;
    res.json({
      data: {
        shiftCount: shifts.length,
        totalLitres,
        cashSales,
        mobileSales,
        creditSales,
        totalSales,
        lubricantSales,
        carWashIncome,
        expenses,
        netAmount,
        reconciliationVariance,
        shiftsAwaitingReview,
      },
    });
  } catch (err) { handleBranchError(res, err); }
});

// Fuel Sales by Pump
router.get("/fuel/sales-by-pump", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const readings = await prisma.fuelMeterReading.findMany({
      where: scopedWhere(s, df(req, "readingDate")),
      include: { pump: { select: { name: true } } },
    });
    const map = {};
    readings.forEach((r) => {
      const name = r.pump?.name || "Unknown";
      if (!map[name]) map[name] = { pump: name, litresSold: 0, amount: 0, readings: 0 };
      map[name].litresSold += r.litresSold || 0;
      map[name].amount += r.amount || 0;
      map[name].readings += 1;
    });
    res.json({ data: Object.values(map).sort((a, b) => b.amount - a.amount) });
  } catch (err) { handleBranchError(res, err); }
});

// Tank Stock Report
router.get("/fuel/tank-stock", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const tanks = await prisma.fuelTank.findMany({
      where: scopedWhere(s),
      orderBy: { name: "asc" },
    });
    const data = tanks.map((t) => ({
      tank: t.name,
      fuelType: t.fuelType,
      capacity: t.capacity,
      currentStock: t.currentStock,
      unitCost: t.unitCost,
      stockValue: (t.currentStock || 0) * (t.unitCost || 0),
      fillPercent: t.capacity > 0 ? Math.round((t.currentStock / t.capacity) * 100) : 0,
      isActive: t.isActive,
    }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// Fuel Deliveries Report
router.get("/fuel/deliveries", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const deliveries = await prisma.fuelDelivery.findMany({
      where: scopedWhere(s, df(req, "deliveryDate")),
      include: { tank: { select: { name: true, fuelType: true } } },
      orderBy: { deliveryDate: "desc" },
    });
    const data = deliveries.map((d) => ({
      tank: d.tank?.name || "—",
      fuelType: d.tank?.fuelType || "—",
      supplierName: d.supplierName || "—",
      invoiceNo: d.invoiceNo || "—",
      litres: d.litres,
      unitCost: d.unitCost,
      totalCost: d.totalCost,
      deliveryDate: d.deliveryDate,
    }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// Shift Summary Report
router.get("/fuel/shift-summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const shifts = await prisma.fuelShiftReport.findMany({
      where: scopedWhere(s, df(req, "startDate")),
      include: {
        pump: { select: { name: true } },
        user: { select: { fname: true, lname: true } },
      },
      orderBy: { startDate: "desc" },
    });
    const data = shifts.map((sh) => ({
      shiftNo: sh.shiftNo,
      pump: sh.pump?.name || "—",
      attendant: sh.user ? `${sh.user.fname} ${sh.user.lname}`.trim() : "—",
      openingReading: sh.openingReading,
      closingReading: sh.closingReading,
      litresSold: sh.litresSold,
      cashSales: sh.cashSales,
      mobileSales: sh.mobileSales,
      creditSales: sh.creditSales,
      totalSales: sh.totalSales,
      expectedFuelSales: sh.expectedFuelSales,
      actualTenderTotal: sh.actualTenderTotal,
      reportedSalesTotal: sh.reportedSalesTotal,
      reconciliationVariance: sh.reconciliationVariance,
      varianceReason: sh.varianceReason,
      expenses: sh.expenses,
      netAmount: sh.netAmount,
      status: sh.status,
      startDate: sh.startDate,
      endDate: sh.endDate,
    }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// Lubricant Sales Report
router.get("/fuel/lubricant-sales", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const shifts = await prisma.fuelShiftReport.findMany({
      where: scopedWhere(s, df(req, "startDate")),
      include: { pump: { select: { name: true } }, user: { select: { fname: true, lname: true } } },
      orderBy: { startDate: "desc" },
    });
    const data = shifts
      .filter((sh) => (sh.lubricantSales || 0) > 0)
      .map((sh) => ({
        shiftNo: sh.shiftNo,
        pump: sh.pump?.name || "—",
        attendant: sh.user ? `${sh.user.fname} ${sh.user.lname}`.trim() : "—",
        lubricantSales: sh.lubricantSales,
        startDate: sh.startDate,
      }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// Car Wash Income Report
router.get("/fuel/car-wash-income", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const shifts = await prisma.fuelShiftReport.findMany({
      where: scopedWhere(s, df(req, "startDate")),
      include: { pump: { select: { name: true } }, user: { select: { fname: true, lname: true } } },
      orderBy: { startDate: "desc" },
    });
    const data = shifts
      .filter((sh) => (sh.carWashIncome || 0) > 0)
      .map((sh) => ({
        shiftNo: sh.shiftNo,
        pump: sh.pump?.name || "—",
        attendant: sh.user ? `${sh.user.fname} ${sh.user.lname}`.trim() : "—",
        carWashIncome: sh.carWashIncome,
        startDate: sh.startDate,
      }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// Meter Readings Report
router.get("/fuel/meter-readings", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const readings = await prisma.fuelMeterReading.findMany({
      where: scopedWhere(s, df(req, "readingDate")),
      include: { pump: { select: { name: true } } },
      orderBy: { readingDate: "desc" },
    });
    const data = readings.map((r) => ({
      pump: r.pump?.name || "—",
      openingReading: r.openingReading,
      closingReading: r.closingReading,
      litresSold: r.litresSold,
      amount: r.amount,
      readingDate: r.readingDate,
    }));
    res.json({ data });
  } catch (err) { handleBranchError(res, err); }
});

// ==================== BUSINESS ANALYSIS & INSIGHTS ====================
router.get("/analysis/executive-summary", authenticateToken, async (req, res) => {
  try {
    const s = await getScope(req);
    const { from, to } = req.query;
    const tenant = await prisma.tenant.findUnique({
      where: { id: s.tenantId },
      select: { currency: true },
    }).catch(() => null);
    const reportCurrency = tenant?.currency || "UGX";
    const fmtTenantCurrency = (value) => fmtCurrency(value, reportCurrency);

    // Determine current and previous period
    let curStart, curEnd, prevStart, prevEnd;
    if (from && to) {
      curStart = new Date(from);
      curEnd = new Date(to + "T23:59:59");
      const duration = curEnd - curStart;
      prevEnd = new Date(curStart.getTime() - 1);
      prevStart = new Date(prevEnd.getTime() - duration);
    } else {
      const now = new Date();
      curStart = new Date(now.getFullYear(), now.getMonth(), 1);
      curEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      prevEnd = curStart;
    }

    const curWhere = scopedWhere(s, { createdAt: { gte: curStart, lt: curEnd } });
    const prevWhere = scopedWhere(s, { createdAt: { gte: prevStart, lt: prevEnd } });
    const saleScope = saleVisibilityFilter(req);
    const curSaleWhere = scopedWhere(s, { createdAt: { gte: curStart, lt: curEnd }, status: { notIn: ["cancelled", "refunded"] }, ...saleScope });
    const prevSaleWhere = scopedWhere(s, { createdAt: { gte: prevStart, lt: prevEnd }, status: { notIn: ["cancelled", "refunded"] }, ...saleScope });
    const curExpWhere = scopedExpenseWhere(s, expenseDateWhere({ gte: curStart, lt: curEnd }));
    const prevExpWhere = scopedExpenseWhere(s, expenseDateWhere({ gte: prevStart, lt: prevEnd }));

    const [
      curSalesAgg, curSaleRecordsAgg, prevSalesAgg, prevSaleRecordsAgg, curExpAgg, prevExpAgg,
      curSalesItems, curSaleRecordItems, prevSalesItems, prevSaleRecordItems,
      curSalesFull, curSaleRecordsFull, prevSalesFull, prevSaleRecordsFull,
      curPurchasesAgg, curSupplierPurchasesAgg, prevPurchasesAgg, prevSupplierPurchasesAgg,
      products, lowStockProducts, expiringProducts,
      customers, curReceivables, curCashAccounts,
    ] = await Promise.all([
      prisma.sale.aggregate({ where: curSaleWhere, _sum: { total: true, discount: true, tax: true }, _count: true }),
      salesView.aggregate({ where: curSaleWhere, _sum: { total: true, discount: true, tax: true }, _count: true }),
      prisma.sale.aggregate({ where: prevSaleWhere, _sum: { total: true, discount: true, tax: true }, _count: true }),
      salesView.aggregate({ where: prevSaleWhere, _sum: { total: true, discount: true, tax: true }, _count: true }),
      prisma.expense.aggregate({ where: curExpWhere, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: prevExpWhere, _sum: { amount: true } }),
      prisma.sale.findMany({ where: curSaleWhere, select: { items: { select: { quantity: true, productId: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true, name: true, category: { select: { name: true } } } } } } } }),
      salesView.findMany({ where: curSaleWhere, select: { items: { select: { quantity: true, productId: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true, name: true, category: { select: { name: true } } } } } } } }),
      prisma.sale.findMany({ where: prevSaleWhere, select: { items: { select: { quantity: true, productId: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true, name: true, category: { select: { name: true } } } } } } } }),
      salesView.findMany({ where: prevSaleWhere, select: { items: { select: { quantity: true, productId: true, total: true, cost: true, conversionFactor: true, product: { select: { cost: true, name: true, category: { select: { name: true } } } } } } } }),
      prisma.sale.findMany({ where: curSaleWhere, select: { total: true, tax: true, paymentMethod: true, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      salesView.findMany({ where: curSaleWhere, select: { total: true, tax: true, paymentMethod: true, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.sale.findMany({ where: prevSaleWhere, select: { total: true, tax: true, paymentMethod: true, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      salesView.findMany({ where: prevSaleWhere, select: { total: true, tax: true, paymentMethod: true, branch: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.purchase.aggregate({ where: curWhere, _sum: { total: true } }),
      prisma.supplierPurchase.aggregate({ where: curWhere, _sum: { total: true } }),
      prisma.purchase.aggregate({ where: prevWhere, _sum: { total: true } }),
      prisma.supplierPurchase.aggregate({ where: prevWhere, _sum: { total: true } }),
      prisma.product.count({ where: scopedWhere(s, { isActive: { not: false } }) }),
      prisma.product.count({ where: scopedWhere(s, { isActive: { not: false }, quantity: { lte: 10 } }) }),
      prisma.product.count({ where: scopedWhere(s, { isActive: { not: false }, expiryDate: { not: null, lte: new Date(Date.now() + 60 * 86400000) } }) }),
      prisma.customer.count({ where: scopedWhere(s) }),
      outstandingCustomerSummary(prisma, s),
      prisma.cashAccount.aggregate({ where: { tenantId: s.tenantId, isActive: true }, _sum: { balance: true } }),
    ]);

    const curSalesAllItems = [...curSalesItems, ...curSaleRecordItems];
    const prevSalesAllItems = [...prevSalesItems, ...prevSaleRecordItems];
    const curSalesAllFull = [...curSalesFull, ...curSaleRecordsFull];
    const prevSalesAllFull = [...prevSalesFull, ...prevSaleRecordsFull];

    // Calculate COGS
    const curCogs = curSalesAllItems.reduce((sum, sale) => sum + saleCogs(sale), 0);
    const prevCogs = prevSalesAllItems.reduce((sum, sale) => sum + saleCogs(sale), 0);

    // Core metrics
    const curRevenue = aggregateNetRevenue(curSalesAgg) + aggregateNetRevenue(curSaleRecordsAgg);
    const prevRevenue = aggregateNetRevenue(prevSalesAgg) + aggregateNetRevenue(prevSaleRecordsAgg);
    const curJournalExpenses = await journalExpenseRows(s, { gte: curStart, lt: curEnd });
    const prevJournalExpenses = await journalExpenseRows(s, { gte: prevStart, lt: prevEnd });
    const curExpenses = Number(curExpAgg._sum.amount || 0) + curJournalExpenses.reduce((sum, row) => sum + row.amount, 0);
    const prevExpenses = Number(prevExpAgg._sum.amount || 0) + prevJournalExpenses.reduce((sum, row) => sum + row.amount, 0);
    const curGrossProfit = curRevenue - curCogs;
    const prevGrossProfit = prevRevenue - prevCogs;
    const curNetProfit = curGrossProfit - curExpenses;
    const prevNetProfit = prevGrossProfit - prevExpenses;
    const curSalesCount = (curSalesAgg._count || 0) + (curSaleRecordsAgg._count || 0);
    const prevSalesCount = (prevSalesAgg._count || 0) + (prevSaleRecordsAgg._count || 0);
    const curAvgSale = curSalesCount > 0 ? curRevenue / curSalesCount : 0;
    const prevAvgSale = prevSalesCount > 0 ? prevRevenue / prevSalesCount : 0;

    // Helper: percentage change
    const pct = (cur, prev) => prev !== 0 ? ((cur - prev) / Math.abs(prev) * 100) : (cur > 0 ? 100 : 0);
    const fmtPct = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;

    // Build comparison cards
    const comparisons = [
      { metric: 'Revenue', current: curRevenue, previous: prevRevenue, change: pct(curRevenue, prevRevenue), format: 'currency' },
      { metric: 'COGS', current: curCogs, previous: prevCogs, change: pct(curCogs, prevCogs), format: 'currency' },
      { metric: 'Gross Profit', current: curGrossProfit, previous: prevGrossProfit, change: pct(curGrossProfit, prevGrossProfit), format: 'currency' },
      { metric: 'Operating Expenses', current: curExpenses, previous: prevExpenses, change: pct(curExpenses, prevExpenses), format: 'currency' },
      { metric: 'Net Profit', current: curNetProfit, previous: prevNetProfit, change: pct(curNetProfit, prevNetProfit), format: 'currency' },
      { metric: 'Sales Count', current: curSalesCount, previous: prevSalesCount, change: pct(curSalesCount, prevSalesCount), format: 'number' },
      { metric: 'Avg Sale Value', current: curAvgSale, previous: prevAvgSale, change: pct(curAvgSale, prevAvgSale), format: 'currency' },
      { metric: 'Purchases', current: (curPurchasesAgg._sum.total || 0) + (curSupplierPurchasesAgg._sum.total || 0), previous: (prevPurchasesAgg._sum.total || 0) + (prevSupplierPurchasesAgg._sum.total || 0), change: pct((curPurchasesAgg._sum.total || 0) + (curSupplierPurchasesAgg._sum.total || 0), (prevPurchasesAgg._sum.total || 0) + (prevSupplierPurchasesAgg._sum.total || 0)), format: 'currency' },
    ];

    // Product-level driver analysis (what drove the revenue change)
    const curProductMap = {};
    curSalesAllItems.forEach(sale => {
      sale.items.forEach(item => {
        const name = item.product?.name || 'Unknown';
        const cat = item.product?.category?.name || 'Uncategorized';
        if (!curProductMap[item.productId]) curProductMap[item.productId] = { name, category: cat, revenue: 0, qty: 0, cogs: 0 };
        curProductMap[item.productId].revenue += item.total || 0;
        curProductMap[item.productId].qty += item.quantity || 0;
        curProductMap[item.productId].cogs += saleLineCogs(item);
      });
    });
    const prevProductMap = {};
    prevSalesAllItems.forEach(sale => {
      sale.items.forEach(item => {
        const name = item.product?.name || 'Unknown';
        const cat = item.product?.category?.name || 'Uncategorized';
        if (!prevProductMap[item.productId]) prevProductMap[item.productId] = { name, category: cat, revenue: 0, qty: 0, cogs: 0 };
        prevProductMap[item.productId].revenue += item.total || 0;
        prevProductMap[item.productId].qty += item.quantity || 0;
        prevProductMap[item.productId].cogs += saleLineCogs(item);
      });
    });

    const allProductIds = new Set([...Object.keys(curProductMap), ...Object.keys(prevProductMap)]);
    const productDrivers = [];
    allProductIds.forEach(id => {
      const cur = curProductMap[id] || { name: 'Unknown', category: '—', revenue: 0, qty: 0, cogs: 0 };
      const prev = prevProductMap[id] || { name: cur.name, category: cur.category, revenue: 0, qty: 0, cogs: 0 };
      const revChange = cur.revenue - prev.revenue;
      productDrivers.push({
        name: cur.name,
        category: cur.category,
        currentRevenue: cur.revenue,
        previousRevenue: prev.revenue,
        revenueChange: revChange,
        currentQty: cur.qty,
        previousQty: prev.qty,
        qtyChange: cur.qty - prev.qty,
        currentProfit: cur.revenue - cur.cogs,
        previousProfit: prev.revenue - prev.cogs,
      });
    });

    // Top growers and decliners
    const topGrowers = productDrivers
      .filter(d => d.revenueChange > 0)
      .sort((a, b) => b.revenueChange - a.revenueChange)
      .slice(0, 5);
    const topDecliners = productDrivers
      .filter(d => d.revenueChange < 0)
      .sort((a, b) => a.revenueChange - b.revenueChange)
      .slice(0, 5);

    // Category analysis
    const curCatMap = {};
    const prevCatMap = {};
    productDrivers.forEach(d => {
      if (!curCatMap[d.category]) curCatMap[d.category] = { revenue: 0, profit: 0, qty: 0 };
      if (!prevCatMap[d.category]) prevCatMap[d.category] = { revenue: 0, profit: 0, qty: 0 };
      curCatMap[d.category].revenue += d.currentRevenue;
      curCatMap[d.category].profit += d.currentProfit;
      curCatMap[d.category].qty += d.currentQty;
      prevCatMap[d.category].revenue += d.previousRevenue;
      prevCatMap[d.category].profit += d.previousProfit;
      prevCatMap[d.category].qty += d.previousQty;
    });
    const categoryAnalysis = Object.keys(curCatMap).map(cat => ({
      category: cat,
      currentRevenue: curCatMap[cat].revenue,
      previousRevenue: prevCatMap[cat]?.revenue || 0,
      change: pct(curCatMap[cat].revenue, prevCatMap[cat]?.revenue || 0),
      currentProfit: curCatMap[cat].profit,
      currentQty: curCatMap[cat].qty,
    })).sort((a, b) => b.currentRevenue - a.currentRevenue);

    // Branch analysis
    const curBranchMap = {};
    const prevBranchMap = {};
    curSalesAllFull.forEach(sale => {
      const name = sale.branch?.name || 'Main';
      if (!curBranchMap[name]) curBranchMap[name] = { revenue: 0, count: 0 };
      curBranchMap[name].revenue += saleNetRevenue(sale);
      curBranchMap[name].count += 1;
    });
    prevSalesAllFull.forEach(sale => {
      const name = sale.branch?.name || 'Main';
      if (!prevBranchMap[name]) prevBranchMap[name] = { revenue: 0, count: 0 };
      prevBranchMap[name].revenue += saleNetRevenue(sale);
      prevBranchMap[name].count += 1;
    });
    const branchAnalysis = Object.keys(curBranchMap).map(name => ({
      branch: name,
      currentRevenue: curBranchMap[name].revenue,
      previousRevenue: prevBranchMap[name]?.revenue || 0,
      change: pct(curBranchMap[name].revenue, prevBranchMap[name]?.revenue || 0),
      salesCount: curBranchMap[name].count,
    })).sort((a, b) => b.currentRevenue - a.currentRevenue);

    // Payment method analysis
    const curPayMap = {};
    curSalesAllFull.forEach(sale => {
      const m = sale.paymentMethod || 'cash';
      if (!curPayMap[m]) curPayMap[m] = { total: 0, count: 0 };
      curPayMap[m].total += saleNetRevenue(sale);
      curPayMap[m].count += 1;
    });
    const paymentMethodAnalysis = Object.keys(curPayMap).map(m => ({
      method: m,
      total: curPayMap[m].total,
      count: curPayMap[m].count,
      share: curRevenue > 0 ? (curPayMap[m].total / curRevenue * 100) : 0,
    })).sort((a, b) => b.total - a.total);

    // Generate auto-insights (the "why" and "how")
    const insights = [];
    const revChangePct = pct(curRevenue, prevRevenue);
    const profitChangePct = pct(curNetProfit, prevNetProfit);
    const expChangePct = pct(curExpenses, prevExpenses);
    const marginChange = (curRevenue > 0 ? curNetProfit / curRevenue * 100 : 0) - (prevRevenue > 0 ? prevNetProfit / prevRevenue * 100 : 0);

    // Revenue insight
    if (prevRevenue > 0) {
      if (revChangePct > 10) {
        insights.push({ type: 'positive', icon: 'trend-up', title: 'Revenue Growth', text: `Revenue grew ${fmtPct(revChangePct)} compared to the previous period. ${topGrowers.length > 0 ? `Top contributor: ${topGrowers[0].name} (+${fmtTenantCurrency(topGrowers[0].revenueChange)}).` : ''}` });
      } else if (revChangePct < -10) {
        insights.push({ type: 'negative', icon: 'trend-down', title: 'Revenue Decline', text: `Revenue dropped ${fmtPct(revChangePct)} compared to the previous period. ${topDecliners.length > 0 ? `Biggest decline: ${topDecliners[0].name} (${fmtTenantCurrency(topDecliners[0].revenueChange)}).` : 'Investigate market conditions or stock availability.'}` });
      } else {
        insights.push({ type: 'neutral', icon: 'info', title: 'Revenue Stable', text: `Revenue changed by ${fmtPct(revChangePct)} — relatively stable period-over-period.` });
      }
    }

    // Profitability insight
    if (prevNetProfit !== 0) {
      if (profitChangePct > 15) {
        insights.push({ type: 'positive', icon: 'trend-up', title: 'Profitability Improvement', text: `Net profit increased ${fmtPct(profitChangePct)}. ${expChangePct < 0 ? `Expenses were reduced by ${fmtPct(Math.abs(expChangePct))}, contributing to better margins.` : curCogs < prevCogs ? `Lower COGS (by ${fmtTenantCurrency(prevCogs - curCogs)}) improved gross margins.` : 'Revenue growth outpaced cost increases.'}` });
      } else if (profitChangePct < -15) {
        const reasons = [];
        if (expChangePct > 10) reasons.push(`expenses rose ${fmtPct(expChangePct)}`);
        if (curCogs > prevCogs && pct(curCogs, prevCogs) > revChangePct) reasons.push(`COGS grew faster than revenue`);
        insights.push({ type: 'negative', icon: 'trend-down', title: 'Profitability Concern', text: `Net profit declined ${fmtPct(profitChangePct)}. ${reasons.length ? `Key factor(s): ${reasons.join(', ')}.` : 'Review pricing strategy and cost control.'}` });
      }
    }

    // Margin insight
    if (Math.abs(marginChange) > 2) {
      insights.push({
        type: marginChange > 0 ? 'positive' : 'negative',
        icon: marginChange > 0 ? 'trend-up' : 'trend-down',
        title: 'Profit Margin Shift',
        text: `Net profit margin ${marginChange > 0 ? 'improved' : 'contracted'} by ${Math.abs(marginChange).toFixed(1)}pp (from ${(prevRevenue > 0 ? prevNetProfit / prevRevenue * 100 : 0).toFixed(1)}% to ${(curRevenue > 0 ? curNetProfit / curRevenue * 100 : 0).toFixed(1)}%).`,
      });
    }

    // Expense insight
    if (expChangePct > 20) {
      insights.push({ type: 'warning', icon: 'alert', title: 'Expense Surge', text: `Operating expenses jumped ${fmtPct(expChangePct)} (${fmtTenantCurrency(prevExpenses)} -> ${fmtTenantCurrency(curExpenses)}). Review expense categories for cost-saving opportunities.` });
    } else if (expChangePct < -15) {
      insights.push({ type: 'positive', icon: 'trend-down', title: 'Expense Reduction', text: `Operating expenses decreased by ${fmtPct(Math.abs(expChangePct))}. Good cost discipline maintained.` });
    }

    // Inventory alerts
    if (lowStockProducts > 0) {
      insights.push({ type: 'warning', icon: 'alert', title: 'Low Stock Alert', text: `${lowStockProducts} product(s) are at or below minimum stock level. Reorder soon to avoid stockouts.` });
    }
    if (expiringProducts > 0) {
      insights.push({ type: 'warning', icon: 'clock', title: 'Expiry Warning', text: `${expiringProducts} product(s) expire within 60 days. Consider promotions to clear stock before expiry.` });
    }

    // Avg sale insight
    if (prevAvgSale > 0 && Math.abs(pct(curAvgSale, prevAvgSale)) > 10) {
      const dir = curAvgSale > prevAvgSale ? 'increased' : 'decreased';
      insights.push({
        type: curAvgSale > prevAvgSale ? 'positive' : 'negative',
        icon: curAvgSale > prevAvgSale ? 'trend-up' : 'trend-down',
        title: 'Average Transaction Value',
        text: `Average sale ${dir} from ${fmtTenantCurrency(prevAvgSale)} to ${fmtTenantCurrency(curAvgSale)} (${fmtPct(pct(curAvgSale, prevAvgSale))}). ${curAvgSale > prevAvgSale ? 'Customers are spending more per visit.' : 'Consider upselling strategies or bundle offers.'}`,
      });
    }

    // Discount insight
    const curDiscount = (curSalesAgg._sum.discount || 0) + (curSaleRecordsAgg._sum.discount || 0);
    const prevDiscount = (prevSalesAgg._sum.discount || 0) + (prevSaleRecordsAgg._sum.discount || 0);
    const curDiscRate = curRevenue > 0 ? (curDiscount / curRevenue * 100) : 0;
    const prevDiscRate = prevRevenue > 0 ? (prevDiscount / prevRevenue * 100) : 0;
    if (Math.abs(curDiscRate - prevDiscRate) > 2) {
      insights.push({
        type: curDiscRate > prevDiscRate ? 'warning' : 'positive',
        icon: curDiscRate > prevDiscRate ? 'alert' : 'trend-up',
        title: 'Discount Rate Change',
        text: `Discount rate ${curDiscRate > prevDiscRate ? 'increased' : 'decreased'} from ${prevDiscRate.toFixed(1)}% to ${curDiscRate.toFixed(1)}% of revenue. ${curDiscRate > prevDiscRate ? 'Higher discounts may be eroding margins.' : 'Better pricing discipline is protecting margins.'}`,
      });
    }

    // Category driver insight
    if (categoryAnalysis.length > 0) {
      const topCat = categoryAnalysis[0];
      if (topCat.change > 20) {
        insights.push({ type: 'positive', icon: 'trend-up', title: 'Category Performance', text: `${topCat.category} is your top revenue category (${fmtTenantCurrency(topCat.currentRevenue)}) and grew ${fmtPct(topCat.change)} period-over-period.` });
      } else if (topCat.change < -15) {
        insights.push({ type: 'warning', icon: 'trend-down', title: 'Category Concern', text: `Your top category ${topCat.category} declined ${fmtPct(topCat.change)}. Investigate demand, pricing, or competition in this segment.` });
      }
    }

    // Operational snapshot
    const snapshot = {
      productCount: products,
      lowStockCount: lowStockProducts,
      expiringCount: expiringProducts,
      customerCount: customers,
      receivablesOutstanding: curReceivables._sum.balance || 0,
      receivablesCount: curReceivables._count,
      cashOnHand: curCashAccounts._sum.balance || 0,
      curDiscount,
      curTax: (curSalesAgg._sum.tax || 0) + (curSaleRecordsAgg._sum.tax || 0),
      grossMargin: curRevenue > 0 ? (curGrossProfit / curRevenue * 100) : 0,
      netMargin: curRevenue > 0 ? (curNetProfit / curRevenue * 100) : 0,
    };

    res.json({
      comparisons,
      insights,
      topGrowers,
      topDecliners,
      categoryAnalysis,
      branchAnalysis,
      paymentMethodAnalysis,
      snapshot,
      currency: reportCurrency,
      periods: {
        current: { from: curStart, to: curEnd },
        previous: { from: prevStart, to: prevEnd },
      },
    });
  } catch (err) {
    console.error("Executive summary error:", err);
    handleBranchError(res, err);
  }
});

// Helper for currency formatting in insights
function fmtCurrency(value, currency = "UGX") {
  const normalizedCurrency = /^[A-Z]{3}$/.test(String(currency || "")) ? currency : "UGX";
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: normalizedCurrency, minimumFractionDigits: 0 }).format(value || 0);
}

export default router;
