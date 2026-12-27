import { attachCustomerReceivableBalances, rentalModuleEnabled } from './customerBalance.js';
import { scopedWhere } from './branchAccess.js';
import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export async function propertyManagementModuleEnabled(tenantId) {
  const features = await getTenantFeatures(tenantId);
  return hasFeatureAccess(features, 'property_management.landlord') || hasFeatureAccess(features, 'property_management.agent');
}

export function buildOutstandingReceivableRows(customers, sales, rentalReceivables = [], propertyReceivables = []) {
  const result = [];
  for (const customer of customers) {
    const rows = [];
    if (Number(customer.openingBalance) > 0) rows.push({ id: `opening-${customer.id}`,
      reference: 'Opening Balance', date: customer.openingBalanceDate || customer.createdAt,
      dueDate: customer.openingBalanceDate || customer.createdAt, type: 'Opening Balance',
      agingBasis: customer.openingBalanceDate ? 'Opening balance date' : 'Customer record date (no opening date set)',
      status: 'opening_balance', total: money(customer.openingBalance), amountPaid: 0,
      balance: money(customer.openingBalance) });
    rows.push(...sales.filter((sale) => sale.customerId === customer.id && sale.balance > 0)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      .map((sale) => ({ id: sale.id, reference: sale.receiptNo, date: sale.createdAt,
        dueDate: sale.dueDate || sale.createdAt,
        agingBasis: sale.dueDate ? 'Due date' : 'Invoice date (no due date set)', type: 'Invoice', status: sale.paymentStatus,
        total: sale.total, amountPaid: sale.amountPaid, balance: sale.balance })));
    rows.push(...rentalReceivables.filter((rental) => rental.customerId === customer.id && Number(rental.balance) > 0)
      .map((rental) => {
        const historical = rental.isHistoricalReceivable === true || Number(rental.historicalReceivableAmount) > 0
        const total = money(historical ? rental.historicalReceivableAmount : rental.totalAmount)
        return {
          id: rental.id,
          reference: rental.historicalReference || rental.rentalNo,
          date: rental.hireDate,
          dueDate: rental.expectedReturnDate || rental.hireDate,
          agingBasis: rental.expectedReturnDate ? 'Expected rental return date' : 'Rental booking date',
          type: historical ? 'Historical Rental Receivable' : 'Rental Receivable',
          status: Number(rental.balance) < total ? 'partial' : 'unpaid',
          total,
          amountPaid: money(Math.max(0, total - Number(rental.balance))),
          balance: money(rental.balance),
        }
      }));
    rows.push(...propertyReceivables.filter((row) => row.customerId === customer.id && Number(row.balance) > 0));
    // Apply existing customer credit to the oldest debt for the aging view only.
    let availableCredit = money(Math.max(0, rows.reduce((sum, row) => sum + row.balance, 0) - Math.max(0, customer.balance)));
    for (const row of rows) {
      const creditApplied = money(Math.min(availableCredit, row.balance));
      availableCredit = money(availableCredit - creditApplied);
      const balance = money(row.balance - creditApplied);
      if (balance <= 0) continue;
      result.push({ ...row, customer: customer.name, customerId: customer.id,
        description: `${row.type} - ${customer.name}`, debit: row.total,
        credit: money(Number(row.amountPaid || 0) + creditApplied), creditApplied, balance });
    }
  }
  return result;
}

async function loadPropertyReceivableRows(client, scope, customerIds) {
  const ids = [...new Set((customerIds || []).filter(Boolean))];
  if (!ids.length || !client.rentCharge?.findMany) return [];
  const tenancyScope = { tenancy: { customerId: { in: ids } } };
  const [charges, plans] = await Promise.all([
    client.rentCharge.findMany({
      where: {
        tenantId: scope.tenantId,
        ...tenancyScope,
        status: { not: 'written_off' },
        planAllocations: { none: { plan: { status: 'active' } } },
      },
      select: {
        id: true, period: true, dueDate: true, createdAt: true, amount: true, amountPaid: true, writtenOffAmount: true, status: true,
        tenancy: { select: { customerId: true, tenantName: true, unit: { select: { unitCode: true, property: { select: { name: true } } } } } },
      },
      orderBy: { dueDate: 'asc' },
    }),
    client.propertyRentPaymentPlan?.findMany
      ? client.propertyRentPaymentPlan.findMany({
          where: { tenantId: scope.tenantId, status: 'active', tenancy: { customerId: { in: ids } } },
          select: {
            id: true, planNo: true, totalAmount: true, amountPaid: true, createdAt: true,
            tenancy: { select: { customerId: true, tenantName: true, unit: { select: { unitCode: true, property: { select: { name: true } } } } } },
          },
          orderBy: { createdAt: 'asc' },
        })
      : [],
  ]);
  const rows = [];
  for (const charge of charges) {
    const total = money(charge.amount);
    const balance = money(Math.max(0, Number(charge.amount || 0) - Number(charge.amountPaid || 0) - Number(charge.writtenOffAmount || 0)));
    if (balance <= 0) continue;
    const tenancy = charge.tenancy;
    rows.push({
      id: `rent-charge-${charge.id}`,
      customerId: tenancy?.customerId,
      reference: `Rent ${charge.period || ''}`.trim() || charge.id,
      date: charge.createdAt || charge.dueDate,
      dueDate: charge.dueDate || charge.createdAt,
      agingBasis: charge.dueDate ? 'Rent due date' : 'Charge date',
      type: 'Rent Charge',
      status: charge.status === 'overdue' ? 'overdue' : Number(charge.amountPaid || 0) > 0 ? 'partial' : 'unpaid',
      total,
      amountPaid: money(charge.amountPaid),
      balance,
      descriptionDetail: `Rent ${charge.period || ''} — ${tenancy?.tenantName || 'Tenant'} (${tenancy?.unit?.property?.name || 'Property'} / ${tenancy?.unit?.unitCode || 'Unit'})`,
    });
  }
  for (const plan of plans || []) {
    const total = money(plan.totalAmount);
    const balance = money(Math.max(0, total - Number(plan.amountPaid || 0)));
    if (balance <= 0) continue;
    const tenancy = plan.tenancy;
    rows.push({
      id: `rent-plan-${plan.id}`,
      customerId: tenancy?.customerId,
      reference: plan.planNo || plan.id,
      date: plan.createdAt,
      dueDate: plan.createdAt,
      agingBasis: 'Plan creation date',
      type: 'Rent Payment Plan',
      status: 'partial',
      total,
      amountPaid: money(plan.amountPaid),
      balance,
      descriptionDetail: `Rent payment plan ${plan.planNo || ''} — ${tenancy?.tenantName || 'Tenant'}`,
    });
  }
  return rows;
}

export async function loadOutstandingReceivableRows(client, salesView, scope, saleWhere = {}) {
  const [rawCustomers, sales] = await Promise.all([
    client.customer.findMany({ where: scopedWhere(scope), select: { id: true, name: true,
      openingBalance: true, openingBalanceDate: true, createdAt: true } }),
    salesView.findMany({ where: scopedWhere(scope, saleWhere), orderBy: { createdAt: 'asc' } }),
  ]);
  const customers = await attachCustomerReceivableBalances(client, scope, rawCustomers);
  const customerIds = rawCustomers.map(customer => customer.id);
  const [rentalReceivables, propertyReceivables] = await Promise.all([
    client.rental?.findMany && await rentalModuleEnabled(scope.tenantId)
      ? client.rental.findMany({
        where: scopedWhere(scope, { customerId: { in: customerIds }, status: { not: 'cancelled' }, balance: { gt: 0 }, OR: [{ isHistoricalReceivable: true }, { isHistoricalRecord: false, bookingState: { in: ['checked_out', 'returned'] } }] }),
        select: { id: true, customerId: true, rentalNo: true, historicalReference: true, isHistoricalReceivable: true, historicalReceivableAmount: true, totalAmount: true, hireDate: true, expectedReturnDate: true, balance: true },
        orderBy: { hireDate: 'asc' },
      })
      : [],
    (await propertyManagementModuleEnabled(scope.tenantId)) ? loadPropertyReceivableRows(client, scope, customerIds) : [],
  ]);
  return buildOutstandingReceivableRows(customers, sales, rentalReceivables, propertyReceivables);
}
