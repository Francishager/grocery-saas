import prisma from '../db.js';
import { hasFeatureAccess } from '../../middleware/featureCheck.js';
import { isCostOfSalesAccount, postedJournalWhere } from './reportAccounting.js';

const money = (value) => Math.round((Number(value) || 0) * 100) / 100;

export const moduleDayKey = (date) => {
  const value = new Date(date);
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
};
export const moduleMonthKey = (date) => {
  const value = new Date(date);
  return `${value.getFullYear()}-${value.getMonth()}`;
};

// Journal source types whose economics are already captured by `sale`,
// `saleRecord`, `saleReturn` or `creditNote` rows. Reports that read those
// tables must not count the matching journals again as module revenue.
// Reversal entries resolve to their original's source type before matching.
const SALE_JOURNAL_SOURCE_TYPES = [
  'POS_SALE', 'RECEIVABLE_SALE',
  'BAR_WAITER_ORDER_SALE', 'RESTAURANT_SERVED_ORDER_SALE',
  'BAR_WAITER_DUE_SETTLEMENT', 'POS_SALE_RETURN',
  'RECEIVABLE_CREDIT_NOTE', 'FUEL_CUSTOMER_INVOICE',
];

function journalBranchClause(scope) {
  return scope.branchId ? [{ OR: [{ branchId: scope.branchId }, { branchId: null }] }] : [];
}

// Revenue recorded by operational modules that never touch `sale` rows or the
// journal: completed service/salon appointments (price + tip), salon package
// purchases, and rent billed on managed (owner-held) properties whose journals
// post to owner payables instead of revenue accounts. Managed-rent charges
// contribute amount net of the management fee because the fee is already
// recognized as journal revenue on the charge entry.
export async function moduleOperationalRevenue(scope, tenantFeatures, from, to) {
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
          select: { dueDate: true, amount: true, writtenOffAmount: true, managementFeeAmount: true },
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
  for (const charge of managedCharges) {
    add(charge.dueDate, Number(charge.amount || 0) - Number(charge.writtenOffAmount || 0) - Number(charge.managementFeeAmount || 0));
  }
  return { total: money(total), byDay, byMonth };
}

// Posted journal revenue/COGS that did not originate from POS or receivable
// sales rows (those are already counted from the sales tables). This captures
// module-posted revenue such as landlord-owned rent income, management fees,
// fuel, restaurant, and service journals.
export function summarizePostedFinancialEntries(entries) {
  const result = { revenue: 0, cogs: 0, hasRevenuePostings: false, hasCogsPostings: false, saleSourceIds: new Set() };
  for (const entry of entries) {
    if (SALE_JOURNAL_SOURCE_TYPES.includes(String(entry.sourceType || '').toUpperCase()) && entry.sourceId) {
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
  result.revenue = money(result.revenue);
  result.cogs = money(result.cogs);
  return result;
}

export async function postedFinancialSummary(scope, dateRange) {
  const entries = await prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      date: dateRange,
      AND: [postedJournalWhere, ...journalBranchClause(scope)],
    },
    select: {
      sourceType: true,
      sourceId: true,
      lines: { select: { debit: true, credit: true, account: { select: { name: true, type: true, subType: true } } } },
    },
  });
  return summarizePostedFinancialEntries(entries);
}

async function operationalJournalEntries(scope, dateRange) {
  return prisma.journalEntry.findMany({
    where: {
      tenantId: scope.tenantId,
      ...(dateRange ? { date: dateRange } : {}),
      AND: [postedJournalWhere, ...journalBranchClause(scope)],
    },
    select: {
      id: true,
      date: true,
      createdAt: true,
      sourceType: true,
      sourceId: true,
      reversalOfId: true,
      reference: true,
      description: true,
      status: true,
      lines: { select: { debit: true, credit: true, account: { select: { name: true, type: true, subType: true } } } },
    },
  });
  const reversalOfIds = [...new Set(entries.map((entry) => entry.reversalOfId).filter(Boolean))];
  const originals = reversalOfIds.length
    ? await prisma.journalEntry.findMany({ where: { tenantId: scope.tenantId, id: { in: reversalOfIds } }, select: { id: true, sourceType: true } })
    : [];
  const originalSourceTypeById = new Map(originals.map((original) => [original.id, original.sourceType]));
  return entries.filter((entry) => {
    const sourceType = entry.reversalOfId
      ? originalSourceTypeById.get(entry.reversalOfId) ?? entry.sourceType
      : entry.sourceType;
    return !SALE_JOURNAL_SOURCE_TYPES.includes(String(sourceType || '').toUpperCase());
  });
}

export async function postedOperationalFinancialSummary(scope, dateRange) {
  const entries = await operationalJournalEntries(scope, dateRange);
  const result = { revenue: 0, cogs: 0, hasRevenuePostings: false, hasCogsPostings: false };
  for (const entry of entries) {
    if (SALE_JOURNAL_SOURCE_TYPES.includes(String(entry.sourceType || '').toUpperCase())) continue;
    for (const line of entry.lines || []) {
      const type = String(line.account?.type || '').toLowerCase();
      if (['revenue', 'income'].includes(type)) {
        result.hasRevenuePostings = true;
        result.revenue += Number(line.credit || 0) - Number(line.debit || 0);
      } else if (['expense', 'expenses'].includes(type) && isCostOfSalesAccount(line.account)) {
        result.hasCogsPostings = true;
        result.cogs += Number(line.debit || 0) - Number(line.credit || 0);
      }
    }
  }
  result.revenue = money(result.revenue);
  result.cogs = money(result.cogs);
  return result;
}

export async function postedOperationalFinancialTrend(scope, from, to) {
  const entries = await operationalJournalEntries(scope, { gte: from, lt: to });
  const byMonth = new Map();
  for (const entry of entries) {
    if (SALE_JOURNAL_SOURCE_TYPES.includes(String(entry.sourceType || '').toUpperCase())) continue;
    const key = moduleMonthKey(entry.date);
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

export async function postedOperationalFinancialByDay(scope, from, to) {
  const entries = await operationalJournalEntries(scope, { gte: from, lt: to });
  const byDay = new Map();
  for (const entry of entries) {
    if (SALE_JOURNAL_SOURCE_TYPES.includes(String(entry.sourceType || '').toUpperCase())) continue;
    const key = moduleDayKey(entry.date);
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

const MODULE_LABELS = [
  [/^PROPERTY/i, 'Property Management'],
  [/^FUEL/i, 'Fuel Station'],
  [/^(APPOINTMENT|SALON|SERVICE)/i, 'Services'],
  [/^RENTAL/i, 'Rentals'],
  [/^SCHOOL/i, 'Education'],
  [/^RESTAURANT|^BAR/i, 'Hospitality'],
];
export function moduleSourceLabel(sourceType) {
  const value = String(sourceType || '');
  const match = MODULE_LABELS.find(([pattern]) => pattern.test(value));
  if (match) return match[1];
  return value ? value.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : 'Operations';
}

// Row-level operational revenue for reports: one row per posted journal
// entry that is not a POS/receivable sale (sale rows already represent those),
// plus the non-journal module revenue items.
export async function operationalJournalRevenueEntries(scope, dateRange = null) {
  const entries = await operationalJournalEntries(scope, dateRange);
  const rows = [];
  for (const entry of entries) {
    if (SALE_JOURNAL_SOURCE_TYPES.includes(String(entry.sourceType || '').toUpperCase())) continue;
    let amount = 0;
    for (const line of entry.lines || []) {
      const type = String(line.account?.type || '').toLowerCase();
      if (['revenue', 'income'].includes(type)) amount += Number(line.credit || 0) - Number(line.debit || 0);
    }
    amount = money(amount);
    if (!amount) continue;
    rows.push({
      id: `journal-revenue-${entry.id}`,
      date: entry.date || entry.createdAt,
      module: moduleSourceLabel(entry.sourceType),
      sourceType: entry.sourceType || 'JOURNAL',
      reference: entry.reference || entry.entryNo || entry.id,
      description: entry.description || 'Journal revenue',
      customer: '',
      amount,
      status: entry.status === 'reversed' ? 'Reversed' : 'Posted',
    });
  }
  return rows;
}

export async function nonJournalModuleRevenueEntries(scope, tenantFeatures, { from = null, to = null } = {}) {
  const has = (name) => hasFeatureAccess(tenantFeatures, name);
  const wantsService = ['service.appointments', 'salon_spa'].some(has);
  const wantsPackages = has('salon.packages');
  const wantsManagedRent = ['property_management.landlord', 'property_management.agent'].some(has);
  if (!wantsService && !wantsPackages && !wantsManagedRent) return [];

  const range = from || to ? { gte: from || new Date(0), lt: to || new Date('9999-12-31T00:00:00Z') } : null;
  const appointmentBranch = scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {};
  const [appointments, purchases, managedCharges] = await Promise.all([
    wantsService && prisma.appointment?.findMany
      ? prisma.appointment.findMany({
          where: {
            tenantId: scope.tenantId,
            status: 'completed',
            ...(range ? { completedAt: range } : {}),
            packagePurchaseId: null,
            ...appointmentBranch,
          },
          select: { id: true, completedAt: true, price: true, actualPrice: true, tipAmount: true, customerName: true, appointmentNo: true },
        })
      : [],
    wantsPackages && prisma.salonPackagePurchase?.findMany
      ? prisma.salonPackagePurchase.findMany({
          where: { tenantId: scope.tenantId, status: { not: 'cancelled' }, ...(range ? { purchasedAt: range } : {}) },
          select: { id: true, purchasedAt: true, price: true, customerName: true, package: { select: { name: true } } },
        })
      : [],
    wantsManagedRent && prisma.rentCharge?.findMany
      ? prisma.rentCharge.findMany({
          where: {
            tenantId: scope.tenantId,
            ...(range ? { dueDate: range } : {}),
            tenancy: { unit: { property: { ownerId: { not: null } } } },
          },
          select: {
            id: true, dueDate: true, period: true, amount: true, writtenOffAmount: true, managementFeeAmount: true,
            tenancy: { select: { tenantName: true, unit: { select: { unitCode: true, property: { select: { name: true } } } } } },
          },
        })
      : [],
  ]);

  const rows = [];
  for (const appointment of appointments || []) {
    const amount = money(Math.max(0, Number(appointment.actualPrice || appointment.price || 0)) + Number(appointment.tipAmount || 0));
    if (!amount) continue;
    rows.push({
      id: `appointment-${appointment.id}`,
      date: appointment.completedAt,
      module: 'Services',
      sourceType: 'APPOINTMENT',
      reference: appointment.appointmentNo || appointment.id,
      description: `Completed appointment${appointment.customerName ? ` - ${appointment.customerName}` : ''}`,
      customer: appointment.customerName || '',
      amount,
      status: 'Posted',
    });
  }
  for (const purchase of purchases || []) {
    const amount = money(purchase.price);
    if (!amount) continue;
    rows.push({
      id: `package-${purchase.id}`,
      date: purchase.purchasedAt,
      module: 'Services',
      sourceType: 'SALON_PACKAGE',
      reference: purchase.id,
      description: `Salon package purchase${purchase.package?.name ? ` - ${purchase.package.name}` : ''}${purchase.customerName ? ` - ${purchase.customerName}` : ''}`,
      customer: purchase.customerName || '',
      amount,
      status: 'Posted',
    });
  }
  for (const charge of managedCharges || []) {
    const amount = money(Number(charge.amount || 0) - Number(charge.writtenOffAmount || 0) - Number(charge.managementFeeAmount || 0));
    if (!amount) continue;
    const tenancy = charge.tenancy;
    rows.push({
      id: `rent-charge-${charge.id}`,
      date: charge.dueDate,
      module: 'Property Management',
      sourceType: 'PROPERTY_RENT_CHARGE',
      reference: `Rent ${charge.period || ''}`.trim(),
      description: `Rent ${charge.period || ''} — ${tenancy?.tenantName || 'Tenant'} (${tenancy?.unit?.property?.name || 'Property'} / ${tenancy?.unit?.unitCode || 'Unit'})`.replace(/\s+/g, ' '),
      customer: tenancy?.tenantName || '',
      amount,
      status: 'Posted',
    });
  }
  return rows;
}

// Combined module revenue (journal-posted operational revenue + non-journal
// module items) for a date range. `dateRange` uses { gte, lt } like the
// dashboard; pass null for all-time.
export async function moduleRevenueTotal(scope, tenantFeatures, dateRange = null) {
  const bounds = dateRange || { gte: new Date(0), lt: new Date('9999-12-31T00:00:00Z') };
  const [journal, nonJournal] = await Promise.all([
    postedOperationalFinancialSummary(scope, dateRange),
    nonJournalModuleRevenueEntries(scope, tenantFeatures, { from: bounds.gte, to: bounds.lt }),
  ]);
  return {
    revenue: money(journal.revenue + nonJournal.reduce((sum, row) => sum + row.amount, 0)),
    cogs: journal.cogs,
    hasRevenuePostings: journal.hasRevenuePostings,
    journalRevenue: journal.revenue,
    nonJournalRevenue: money(nonJournal.reduce((sum, row) => sum + row.amount, 0)),
    entries: nonJournal,
  };
}
