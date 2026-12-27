import test from 'node:test';
import assert from 'node:assert/strict';
const prisma = {};
prisma.tenant = { findUnique: async () => ({ planId: null, plan: { features: [] } }) };
prisma.planFeature = { findMany: async () => [] };
prisma.tenantFeature = { findMany: async () => [
  'reports.financial', 'sales', 'inventory', 'customers', 'customers.wallet', 'receivables', 'expenses', 'settings.taxes',
].map((name) => ({ enabled: true, feature: { name } })) };
for (const model of ['sale', 'saleRecord', 'creditNote', 'customer', 'customerPayment',
  'customerPaymentAllocation', 'customerCreditApplication', 'customerWithdrawal', 'customerWallet', 'customerWalletTransaction', 'saleReturn', 'purchase', 'supplierPurchase', 'supplier', 'expense', 'journalEntry', 'journalLine', 'account', 'product', 'rentCharge', 'propertyRentPaymentPlan', 'propertyRentPayment', 'propertyAccountingConfig', 'payablesAccountingConfig']) {
  prisma[model] = Object.fromEntries(['aggregate', 'findMany', 'groupBy', 'count'].map((method) =>
    [method, async () => { throw new Error(`Unexpected query: ${model}.${method}`); }]));
}
prisma.account.findMany = async () => [];
prisma.journalLine.groupBy = async () => [];
prisma.propertyAccountingConfig.findUnique = async () => null;
prisma.payablesAccountingConfig.findUnique = async () => null;
// Inject the database dependency before loading the endpoint; tests never connect to a real database.
globalThis.prisma = prisma;
const { default: dashboard, summarizePostedFinancialEntries } = await import('../src/routes/dashboard.js');
const { propertyRentDashboardData } = await import('../src/routes/dashboard.js');
const { canViewOperationalRevenue } = await import('../src/utils/dashboardMetrics.js');

test('module revenue access requires both an enabled feature and its matching permission', () => {
  const hasFeature = (features, feature) => features.has(feature);

  assert.equal(canViewOperationalRevenue(new Set(['fuel_station.reports']), ['canViewReportFuelSalesSummary'], hasFeature), true);
  assert.equal(canViewOperationalRevenue(new Set(['fuel_station.reports']), ['canViewFuelStationReport'], hasFeature), true);
  assert.equal(canViewOperationalRevenue(new Set(['fuel_station.reports']), ['canViewPharmacyReports'], hasFeature), false);
  assert.equal(canViewOperationalRevenue(new Set(['fuel_station.reports']), [], hasFeature), false);
  assert.equal(canViewOperationalRevenue(new Set(), ['*'], hasFeature), false);
});

test('unified financial journal totals include module income and costs while marking represented sale sources', () => {
  const totals = summarizePostedFinancialEntries([
    { sourceType: 'POS_SALE', sourceId: 'sale-1', lines: [
      { debit: 0, credit: 100, account: { type: 'revenue', name: 'Sales Revenue' } },
      { debit: 60, credit: 0, account: { type: 'expense', subType: 'cost_of_sales', name: 'Cost of Sales' } },
    ] },
    { sourceType: 'PROPERTY_RENT_CHARGE', sourceId: 'rent-1', lines: [
      { debit: 0, credit: 50, account: { type: 'revenue', name: 'Rental Income' } },
      { debit: 5, credit: 0, account: { type: 'expense', subType: 'cost_of_sales', name: 'Rental Service Cost of Sales' } },
    ] },
    { sourceType: 'PROPERTY_RENT_CORRECTION', sourceId: 'rent-correction-1', lines: [
      { debit: 10, credit: 0, account: { type: 'revenue', name: 'Rental Income' } },
    ] },
  ]);
  assert.equal(totals.revenue, 140);
  assert.equal(totals.cogs, 65);
  assert.equal(totals.hasRevenuePostings, true);
  assert.equal(totals.hasCogsPostings, true);
  assert.deepEqual([...totals.saleSourceIds], ['sale-1']);
});

test('property dashboard derives rent due from amounts, avoids active-plan double counting, and uses designated payable accounts', async (t) => {
  t.mock.method(prisma.rentCharge, 'findMany', async ({ where }) => {
    assert.equal('status' in where, false);
    return [
    { tenancyId: 'tenant-a', amount: 100, amountPaid: 40 },
    { tenancyId: 'tenant-b', amount: 50, amountPaid: 0 },
    // Amounts are authoritative when legacy charge status is stale.
    { tenancyId: 'tenant-c', amount: 30, amountPaid: 0, status: 'paid' },
    // Written-off rent is not collectible and must not inflate receivables.
    { tenancyId: 'tenant-d', amount: 70, amountPaid: 0, status: 'written_off', writtenOffAmount: 70 },
    ];
  });
  t.mock.method(prisma.propertyRentPaymentPlan, 'findMany', async () => [
    { tenancyId: 'tenant-b', totalAmount: 120, amountPaid: 25 },
  ]);
  t.mock.method(prisma.propertyRentPayment, 'aggregate', async () => ({ _sum: { amount: 300 } }));
  // Rent billed on owner-held properties posts to owner payables, so the
  // dashboard adds those charges to the rental income figure directly.
  t.mock.method(prisma.rentCharge, 'aggregate', async () => ({ _sum: { amount: 120 } }));
  t.mock.method(prisma.propertyAccountingConfig, 'findUnique', async () => ({
    rentIncomeAccountId: 'rent-income', ownerPayableAccountId: 'owner-payable', saleOwnerPayableAccountId: 'sale-owner-payable',
  }));
  t.mock.method(prisma.journalLine, 'groupBy', async ({ where }) => {
    const ids = where.accountId.in;
    return [
      ...(ids.includes('owner-payable') ? [{ accountId: 'owner-payable', _sum: { debit: 200, credit: 1000 } }] : []),
      ...(ids.includes('sale-owner-payable') ? [{ accountId: 'sale-owner-payable', _sum: { debit: 100, credit: 400 } }] : []),
      ...(ids.includes('rent-income') ? [{ accountId: 'rent-income', _sum: { debit: 20, credit: 800 } }] : []),
    ];
  });

  const result = await propertyRentDashboardData(
    { tenantId: 'business', branchId: null },
    { gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') },
    'UGX',
  );

  assert.equal(result.receivables, 235);
  assert.equal(result.tenantCount, 3);
  assert.equal(result.collected, 300);
  assert.equal(result.ownerPayables, 1100);
  assert.equal(result.income, 900);
});

test('unified dashboard totals include posted revenue and cost from non-sales modules', () => {
  const totals = summarizePostedFinancialEntries([
    { sourceType: 'FUEL_METER_SALE', sourceId: 'shift-1', lines: [
      { debit: 0, credit: 900, account: { type: 'revenue', name: 'Fuel Sales' } },
      { debit: 650, credit: 0, account: { type: 'expense', subType: 'cost_of_sales', name: 'Fuel Cost of Sales' } },
    ] },
    { sourceType: 'RENTAL_EARNED_REVENUE', sourceId: 'rental-1', lines: [
      { debit: 0, credit: 120, account: { type: 'income', name: 'Rental Hire Income' } },
    ] },
  ]);

  assert.equal(totals.revenue, 1020);
  assert.equal(totals.cogs, 650);
  assert.equal(totals.hasRevenuePostings, true);
  assert.equal(totals.hasCogsPostings, true);
});

test('dashboard recomputes legacy receivables and excludes reversed sales and sales tax from profit', async (t) => {
  const makeSale = (id, total, tax, extra = {}) => ({ id, tenantId: 'tenant', customerId: 'customer',
    total, subtotal: total - tax, tax, discount: 0, cashDiscount: 0, amountPaid: 0,
    balance: total, status: 'completed', paymentStatus: 'unpaid', paymentMethod: 'credit',
    items: [{ id: id + '-item', productId: 'product', quantity: 1, price: total, total, cost: 20, conversionFactor: 1 }],
    creditNotes: [], ...extra });
  const active = makeSale('active', 118, 18);
  const returned = makeSale('returned', 200, 0);
  const note = { id: 'note', noteNo: 'CN-1', tenantId: 'tenant', customerId: 'customer',
    saleId: returned.id, amount: 200, reason: 'sales_return', status: 'issued', createdAt: new Date() };
  returned.creditNotes = [note];
  t.mock.method(prisma.sale, 'aggregate', async ({ where, _sum }) => {
    assert.deepEqual(where.status, { notIn: ['cancelled', 'refunded'] });
    assert.equal(_sum.tax, true);
    return { _sum: { total: 118, tax: 18, discount: 0 }, _count: 1 };
  });
  t.mock.method(prisma.sale, 'findMany', async () => [{ items: active.items }]);
  t.mock.method(prisma.saleRecord, 'findMany', async () => [active, returned]);
  t.mock.method(prisma.creditNote, 'findMany', async () => [{ ...note, sale: returned }]);
  t.mock.method(prisma.customer, 'findMany', async () => [{ id: 'customer', openingBalance: 20, balance: 99999 }]);
  t.mock.method(prisma.customer, 'count', async () => 1);
  t.mock.method(prisma.customerPayment, 'findMany', async () => [{ id: 'payment', customerId: 'customer', saleId: null, allocationMode: 'legacy', amount: 50 }]);
  t.mock.method(prisma.customerPaymentAllocation, 'findMany', async () => []);
  t.mock.method(prisma.customerCreditApplication, 'findMany', async () => []);
  t.mock.method(prisma.customerPayment, 'groupBy', async () => [{ customerId: 'customer', saleId: null, _sum: { amount: 50 } }]);
  t.mock.method(prisma.customerPaymentAllocation, 'groupBy', async () => []);
  t.mock.method(prisma.customerWithdrawal, 'groupBy', async () => []);
  t.mock.method(prisma.saleReturn, 'groupBy', async () => []);
  t.mock.method(prisma.saleReturn, 'findMany', async () => []);
  t.mock.method(prisma.purchase, 'aggregate', async () => ({ _sum: { total: 0 } }));
  t.mock.method(prisma.supplierPurchase, 'aggregate', async () => ({ _sum: { total: 0 } }));
  t.mock.method(prisma.expense, 'aggregate', async () => ({ _sum: { amount: 5 } }));
  t.mock.method(prisma.journalEntry, 'findMany', async () => []);
  t.mock.method(prisma.product, 'count', async () => 0);
  t.mock.method(prisma.customerWallet, 'findMany', async () => [
    { id: 'wallet-a', customer: { id: 'customer-a', name: 'A Customer' }, branch: { name: 'Main' } },
    { id: 'wallet-b', customer: { id: 'customer-b', name: 'B Customer' }, branch: null },
  ]);
  t.mock.method(prisma.customerWalletTransaction, 'groupBy', async () => [
    { walletId: 'wallet-a', direction: 'in', _sum: { amount: 100 } },
    { walletId: 'wallet-a', direction: 'out', _sum: { amount: 30 } },
    { walletId: 'wallet-b', direction: 'in', _sum: { amount: 50 } },
  ]);
  const handler = dashboard.stack.find((layer) => layer.route?.path === '/kpis').route.stack.at(-1).handle;
  let result;
  await handler({ user: { role: 'owner', tenantId: 'tenant', permissions: ['*'] }, query: {} }, {
    json(value) { result = value; }, status(code) { throw new Error(`Unexpected HTTP ${code}`); },
  });
  assert.equal(result.receivablesOutstanding, 88);
  assert.equal(result.receivablesCount, 1);
  assert.equal(result.customerWithBalanceCount, 1);
  assert.equal(result.customerWithoutBalanceCount, 0);
  assert.equal(result.customerWalletFunds, 120);
  assert.equal(result.customerWalletCustomerCount, 2);
  assert.equal(result.revenue, 200);
  assert.equal(result.taxCollected, 36);
  assert.equal(result.salesCount, 2);
  assert.equal(result.cogs, 40);
  assert.equal(result.grossProfit, 160);
  assert.equal(result.netProfit, 155);

  let restrictedResult;
  await handler({ user: { role: 'owner', tenantId: 'tenant', permissions: ['canViewCustomer'] }, query: {} }, {
    json(value) { restrictedResult = value; }, status(code) { throw new Error(`Unexpected HTTP ${code}`); },
  });
  assert.equal(restrictedResult.customerWithBalanceCount, null);
  assert.equal(restrictedResult.customerWithoutBalanceCount, null);
  assert.equal(restrictedResult.customerWalletFunds, null);
  assert.equal(restrictedResult.customerWalletCustomerCount, null);
});

test('dashboard responses cannot be reused as cached financial balances', () => {
  const headers = {};
  let continued = false;
  dashboard.stack.find((layer) => !layer.route).handle({}, { set(key, value) { headers[key] = value; } }, () => { continued = true; });
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(continued, true);
});
