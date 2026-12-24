import prisma from '../db.js';

export const TRANSACTION_QUOTA_WINDOW_DAYS = 30;
export const TRANSACTION_QUOTA_WARN_RATIO = 0.8;

const DAY_MS = 24 * 60 * 60 * 1000;

// Each source counts the tenant's canonical transaction record once within the
// rolling window. Records that already produced a POS Sale/SaleRecord are not
// double-counted (restaurant orders link via saleId; service job cards too).
const QUOTA_SOURCES = [
  {
    key: 'posSales',
    label: 'POS & counter sales',
    count: async (client, tenantId, since) => {
      const [sales, saleRecords] = await Promise.all([
        client.sale.count({ where: { tenantId, createdAt: { gte: since }, status: { notIn: ['cancelled', 'refunded'] } } }),
        client.saleRecord.count({ where: { tenantId, createdAt: { gte: since }, status: { notIn: ['cancelled', 'refunded'] } } }),
      ]);
      return sales + saleRecords;
    },
  },
  {
    key: 'restaurantOrders',
    label: 'Restaurant & bar orders',
    // Paid orders already appear as Sale rows; only served/recognized orders
    // without a linked sale are counted here.
    count: async (client, tenantId, since) => client.restaurantOrder.count({
      where: {
        tenantId,
        createdAt: { gte: since },
        saleId: null,
        OR: [
          { status: 'completed' },
          { status: 'served', stockDeductedAt: { not: null } },
        ],
      },
    }),
  },
  {
    key: 'rentals',
    label: 'Rental bookings & payments',
    count: async (client, tenantId, since) => {
      const [bookings, payments] = await Promise.all([
        client.rental.count({ where: { tenantId, createdAt: { gte: since }, isHistoricalRecord: false, status: { not: 'cancelled' } } }),
        client.rentalPayment.count({ where: { tenantId, createdAt: { gte: since }, status: { not: 'void' } } }),
      ]);
      return bookings + payments;
    },
  },
  {
    key: 'serviceBookings',
    label: 'Service bookings & work orders',
    count: async (client, tenantId, since) => {
      const [appointments, workOrders, jobCards, contracts] = await Promise.all([
        client.appointment.count({ where: { tenantId, createdAt: { gte: since }, status: { notIn: ['cancelled', 'no_show'] } } }),
        client.workOrder.count({ where: { tenantId, createdAt: { gte: since }, status: { not: 'cancelled' } } }),
        client.serviceJobCard.count({ where: { tenantId, createdAt: { gte: since }, saleId: null, status: { not: 'cancelled' } } }),
        client.serviceContract.count({ where: { tenantId, createdAt: { gte: since }, status: { notIn: ['cancelled', 'terminated'] } } }),
      ]);
      return appointments + workOrders + jobCards + contracts;
    },
  },
  {
    key: 'propertyTransactions',
    label: 'Property rent & sales',
    count: async (client, tenantId, since) => {
      const [rentPayments, sales] = await Promise.all([
        client.propertyRentPayment.count({ where: { tenantId, paymentDate: { gte: since }, status: { not: 'cancelled' } } }),
        client.propertySale.count({ where: { tenantId, saleDate: { gte: since }, status: { not: 'cancelled' } } }),
      ]);
      return rentPayments + sales;
    },
  },
  {
    key: 'clinicVisits',
    label: 'Clinic visits',
    // Clinic tables are managed outside Prisma models; count appointments.
    count: async (client, tenantId, since) => {
      const rows = await client.$queryRaw`
        SELECT COUNT(*)::int AS count FROM clinic_appointments
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since} AND status <> 'cancelled'
      `;
      return Number(rows?.[0]?.count || 0);
    },
  },
  {
    key: 'schoolFees',
    label: 'School fee payments',
    count: async (client, tenantId, since) => {
      const rows = await client.$queryRaw`
        SELECT COUNT(*)::int AS count FROM school_fee_payments
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since}
      `;
      return Number(rows?.[0]?.count || 0);
    },
  },
];

export function transactionQuotaWindowStart(now = new Date()) {
  return new Date(now.getTime() - TRANSACTION_QUOTA_WINDOW_DAYS * DAY_MS);
}

// Count transactions per module and in total over the rolling window.
export async function countTenantTransactions(tenantId, { now = new Date(), client = prisma } = {}) {
  const since = transactionQuotaWindowStart(now);
  const byModule = {};
  let total = 0;
  for (const source of QUOTA_SOURCES) {
    try {
      const count = await source.count(client, tenantId, since);
      byModule[source.key] = { label: source.label, count };
      total += count;
    } catch (error) {
      // A module table missing on older deployments must not break sales.
      console.warn(`Transaction quota source ${source.key} failed:`, error?.message || error);
      byModule[source.key] = { label: source.label, count: 0, error: true };
    }
  }
  return { total, byModule, windowDays: TRANSACTION_QUOTA_WINDOW_DAYS, since };
}

// Effective limit = plan/tenant override base + active purchased top-up units.
// Base -1 (or missing) means unlimited unless top-ups exist? Unlimited stays
// unlimited — top-ups are meaningless when the plan has no cap.
export async function getTransactionQuota(tenantId, { client = prisma, now = new Date() } = {}) {
  const tenant = await client.tenant.findUnique({
    where: { id: tenantId },
    select: {
      timezone: true,
      currency: true,
      plan: { select: { maxTransactionsPerMonth: true, transactionTopUpUnitSize: true, transactionTopUpUnitPrice: true, currency: true } },
      usageLimit: { select: { maxTransactionsPerMonth: true } },
    },
  });
  if (!tenant) return null;

  const baseLimit = tenant.usageLimit?.maxTransactionsPerMonth ?? tenant.plan?.maxTransactionsPerMonth ?? -1;
  const topUps = await client.usageTopUp.aggregate({
    where: { tenantId, status: 'active' },
    _sum: { units: true },
  });
  const topUpUnits = Number(topUps._sum?.units || 0);
  const unlimited = baseLimit < 0;
  const limit = unlimited ? -1 : baseLimit + topUpUnits;

  const usage = await countTenantTransactions(tenantId, { now, client });
  const used = usage.total;
  const remaining = limit < 0 ? null : Math.max(0, limit - used);
  const warn = limit >= 0 && used >= limit * TRANSACTION_QUOTA_WARN_RATIO;
  const exceeded = limit >= 0 && used >= limit;

  return {
    limit,
    baseLimit,
    topUpUnits,
    used,
    remaining,
    unlimited,
    warn,
    exceeded,
    byModule: usage.byModule,
    windowDays: usage.windowDays,
    topUpUnitSize: tenant.plan?.transactionTopUpUnitSize ?? 100,
    topUpUnitPrice: tenant.plan?.transactionTopUpUnitPrice ?? 0,
    currency: tenant.currency || tenant.plan?.currency || 'UGX',
  };
}

// Throws a 403 LIMIT_REACHED error when the tenant is over quota. Call before
// creating billable transactions. Returns the quota snapshot for reuse.
export async function assertTransactionQuota(tenantId, { client = prisma } = {}) {
  const quota = await getTransactionQuota(tenantId, { client });
  if (!quota) return null;
  if (quota.exceeded) {
    const err = new Error(
      `Monthly transaction limit reached (${quota.used}/${quota.limit} in the last ${quota.windowDays} days). ` +
      `Purchase a transaction top-up or upgrade your plan to continue.`,
    );
    err.statusCode = 403;
    err.code = 'TRANSACTION_LIMIT_REACHED';
    err.quota = { used: quota.used, limit: quota.limit, topUpUnitSize: quota.topUpUnitSize, topUpUnitPrice: quota.topUpUnitPrice };
    throw err;
  }
  return quota;
}
