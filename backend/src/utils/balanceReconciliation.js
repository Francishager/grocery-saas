import { getCustomerReceivableBalanceMap } from './customerBalance.js';

const toMoney = (value, fallback = 0) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : fallback;
};
const roundMoney = (value) => Math.round(toMoney(value) * 100) / 100;
const DRIFT_TOLERANCE = 0.01;

// supplier.balance is a maintained counter written by many transaction paths
// (procurement invoices, payments, debit notes, rentals outsourcing, fuel
// purchases, property land purchases). This derives what it SHOULD be from the
// source documents so drift from any write path — legacy data or a future
// unguarded update — becomes visible instead of silent.
//
// expected = openingBalance + purchases.total - payments.amount
//          - active debit notes.amount + land purchases.total - land payments.amount
export async function expectedSupplierBalance(client, tenantId, supplierId) {
  const supplier = await client.supplier.findFirst({
    where: { id: supplierId, tenantId },
    select: { id: true, name: true, balance: true, openingBalance: true },
  });
  if (!supplier) return null;

  const [purchases, payments, debitNotes, landPurchases, landPayments] = await Promise.all([
    client.supplierPurchase.aggregate({ where: { tenantId, supplierId }, _sum: { total: true } }),
    client.supplierPayment.aggregate({ where: { tenantId, supplierId }, _sum: { amount: true } }),
    client.debitNote.aggregate({ where: { tenantId, supplierId, status: { not: 'cancelled' } }, _sum: { amount: true } }),
    client.propertyLandPurchase?.aggregate
      ? client.propertyLandPurchase.aggregate({ where: { tenantId, supplierId }, _sum: { total: true } }).catch(() => ({ _sum: { total: 0 } }))
      : Promise.resolve({ _sum: { total: 0 } }),
    client.propertyLandPurchasePayment?.aggregate
      ? client.propertyLandPurchasePayment.aggregate({ where: { tenantId, supplierId, status: 'posted' }, _sum: { amount: true } }).catch(() => ({ _sum: { amount: 0 } }))
      : Promise.resolve({ _sum: { amount: 0 } }),
  ]);

  const expected = roundMoney(
    toMoney(supplier.openingBalance)
    + toMoney(purchases._sum?.total)
    - toMoney(payments._sum?.amount)
    - toMoney(debitNotes._sum?.amount)
    + toMoney(landPurchases._sum?.total)
    - toMoney(landPayments._sum?.amount),
  );

  return { supplier, expectedBalance: expected };
}

export async function reconcileSupplierBalances(client, scope, { supplierIds = [], limit = 500 } = {}) {
  const suppliers = await client.supplier.findMany({
    where: {
      tenantId: scope.tenantId,
      ...(supplierIds.length ? { id: { in: supplierIds } } : {}),
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    },
    select: { id: true, name: true, balance: true },
    take: limit,
    orderBy: { name: 'asc' },
  });

  const drifted = [];
  for (const supplier of suppliers) {
    const result = await expectedSupplierBalance(client, scope.tenantId, supplier.id);
    if (!result) continue;
    const storedBalance = roundMoney(supplier.balance);
    const difference = roundMoney(storedBalance - result.expectedBalance);
    if (Math.abs(difference) > DRIFT_TOLERANCE) {
      drifted.push({
        id: supplier.id,
        name: supplier.name,
        storedBalance,
        expectedBalance: result.expectedBalance,
        difference,
      });
    }
  }

  return { checked: suppliers.length, drifted };
}

export async function reconcileCustomerBalances(client, scope, { customerIds = [], limit = 500 } = {}) {
  const customers = await client.customer.findMany({
    where: {
      tenantId: scope.tenantId,
      ...(customerIds.length ? { id: { in: customerIds } } : {}),
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    },
    select: { id: true, name: true, balance: true },
    take: limit,
    orderBy: { name: 'asc' },
  });

  const derivedMap = await getCustomerReceivableBalanceMap(client, scope, customers);

  const drifted = [];
  let saleReconciliationIssues = 0;
  for (const customer of customers) {
    const derived = derivedMap.get(customer.id);
    const derivedBalance = roundMoney(derived?.balance ?? 0);
    const storedBalance = roundMoney(customer.balance);
    const difference = roundMoney(storedBalance - derivedBalance);
    const issueCount = derived?.components?.paymentReconciliationIssues?.length || 0;
    saleReconciliationIssues += issueCount;
    if (Math.abs(difference) > DRIFT_TOLERANCE || issueCount > 0) {
      drifted.push({
        id: customer.id,
        name: customer.name,
        storedBalance,
        derivedBalance,
        difference,
        saleReconciliationIssues: issueCount,
      });
    }
  }

  return { checked: customers.length, drifted, saleReconciliationIssues };
}

// Repairs stored balance fields to their recomputed source-of-truth values.
// Returns per-entity results; only entities that currently drift are touched.
export async function repairSupplierBalance(client, tenantId, supplierId) {
  const result = await expectedSupplierBalance(client, tenantId, supplierId);
  if (!result) return null;
  const updated = await client.supplier.update({
    where: { id: supplierId },
    data: { balance: result.expectedBalance },
    select: { id: true, name: true, balance: true },
  });
  return { id: updated.id, name: updated.name, previousBalance: roundMoney(result.supplier.balance), balance: roundMoney(updated.balance) };
}

export async function repairCustomerBalance(client, tenantId, customerId) {
  const customers = await client.customer.findMany({
    where: { id: customerId, tenantId },
    select: { id: true, name: true, balance: true },
  });
  if (!customers.length) return null;
  const derivedMap = await getCustomerReceivableBalanceMap(client, { tenantId }, customers);
  const derived = derivedMap.get(customerId);
  if (!derived) return null;
  const updated = await client.customer.update({
    where: { id: customerId },
    data: { balance: roundMoney(derived.balance) },
    select: { id: true, name: true, balance: true },
  });
  return {
    id: updated.id,
    name: updated.name,
    previousBalance: roundMoney(customers[0].balance),
    balance: roundMoney(updated.balance),
    saleReconciliationIssues: derived.components?.paymentReconciliationIssues?.length || 0,
  };
}
