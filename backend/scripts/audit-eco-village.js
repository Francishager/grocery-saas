// One-off audit for tenant "ECO VILLAGE BAR" — orders/sales/balance consistency.
import prisma from '../src/db.js';

const TENANT_NAME = 'ECO VILLAGE BAR';
const tenant = await prisma.tenant.findFirst({ where: { name: { contains: TENANT_NAME, mode: 'insensitive' } }, select: { id: true, name: true } });
if (!tenant) { console.log('tenant not found'); process.exit(1); }
const t = tenant.id;
console.log(`Tenant: ${tenant.name} (${t})\n`);

const orders = await prisma.restaurantOrder.findMany({
  where: { tenantId: t },
  select: {
    id: true, orderNo: true, status: true, paymentStatus: true, paymentMethod: true,
    total: true, saleId: true, stockDeductedAt: true, orderType: true, createdAt: true,
  },
});
const linkedSales = await prisma.sale.findMany({
  where: { tenantId: t, id: { in: orders.map(o => o.saleId).filter(Boolean) } },
  select: { id: true, tenantId: true, status: true, paymentMethod: true, total: true, amountPaid: true, receiptNo: true },
});
const saleById = new Map(linkedSales.map(s => [s.id, s]));
for (const o of orders) o.sale = o.saleId ? saleById.get(o.saleId) || null : null;
console.log(`Restaurant orders: ${orders.length}`);
const byStatus = {};
for (const o of orders) {
  const k = `${o.status}/${o.paymentStatus || '-'}/${o.paymentMethod || '-'}`;
  byStatus[k] = (byStatus[k] || 0) + 1;
}
console.log('By status/payment:', byStatus);

// Consistency checks
const issues = [];
let servedNoStockFlag = 0, servedNoSale = 0, paidNoSale = 0, saleMismatch = 0, missingSale = 0;
for (const o of orders) {
  const served = ['served', 'completed'].includes(o.status) || o.stockDeductedAt;
  if (served && !o.stockDeductedAt) { servedNoStockFlag++; issues.push(`ORDER ${o.orderNo}: served/completed but stockDeductedAt null`); }
  if (o.status === 'served' && o.paymentStatus === 'unpaid' && !o.saleId) { servedNoSale++; issues.push(`ORDER ${o.orderNo}: served unpaid, no saleId`); }
  if (o.paymentStatus === 'paid' && !o.saleId) { paidNoSale++; issues.push(`ORDER ${o.orderNo}: paid but no saleId`); }
  if (o.saleId) {
    if (!o.sale) { missingSale++; issues.push(`ORDER ${o.orderNo}: saleId ${o.saleId} not found`); }
    else {
      if (Math.abs(Number(o.sale.total) - Number(o.total)) > 0.01 && o.paymentStatus !== 'paid') {
        saleMismatch++;
      }
      if (o.sale.status === 'cancelled') issues.push(`ORDER ${o.orderNo}: linked sale ${o.sale.receiptNo} is CANCELLED`);
      if (o.sale.tenantId !== undefined && o.sale.tenantId !== t) issues.push(`ORDER ${o.orderNo}: sale tenant mismatch`);
    }
  }
}
console.log(`\nConsistency:`);
console.log(`  served/completed w/o stockDeductedAt: ${servedNoStockFlag}`);
// Break down the missing-flag orders by month and status to distinguish legacy vs recent
const noFlag = orders.filter(o => (['served', 'completed'].includes(o.status) || o.stockDeductedAt) && !o.stockDeductedAt);
const noFlagByMonth = {};
for (const o of noFlag) { const m = o.createdAt.toISOString().slice(0, 7); noFlagByMonth[m] = (noFlagByMonth[m] || 0) + 1; }
console.log('  no-flag orders by month:', noFlagByMonth);
const flaggedByMonth = {};
for (const o of orders.filter(o => o.stockDeductedAt)) { const m = o.createdAt.toISOString().slice(0, 7); flaggedByMonth[m] = (flaggedByMonth[m] || 0) + 1; }
console.log('  flagged orders by month:', flaggedByMonth);
console.log(`  served unpaid w/o saleId: ${servedNoSale}`);
console.log(`  paid w/o saleId: ${paidNoSale}`);
console.log(`  missing linked sale: ${missingSale}`);
console.log(`  sale total != order total (unpaid): ${saleMismatch}`);

// Sales audit
const sales = await prisma.sale.findMany({
  where: { tenantId: t },
  select: { id: true, receiptNo: true, status: true, paymentMethod: true, total: true, amountPaid: true, customerId: true, createdAt: true },
});
console.log(`\nSales: ${sales.length}`);
const saleByStatus = {};
for (const s of sales) { const k = `${s.status}/${s.paymentMethod || '-'}`; saleByStatus[k] = (saleByStatus[k] || 0) + 1; }
console.log('By status/method:', saleByStatus);
const unpaidWaiterDue = sales.filter(s => s.status !== 'cancelled' && s.paymentMethod === 'waiter_due');
console.log(`Unpaid waiter_due sales (open tabs): ${unpaidWaiterDue.length}, total ${unpaidWaiterDue.reduce((a, s) => a + Number(s.total || 0), 0).toFixed(2)}`);
const paidTotal = sales.filter(s => s.status !== 'cancelled' && s.status !== 'refunded').reduce((a, s) => a + Number(s.total || 0), 0);
console.log(`Gross sale total (non-cancelled): ${paidTotal.toFixed(2)}`);

// Orphan sales: sales not linked to any order and not POS? just count
const orderSaleIds = new Set(orders.map(o => o.saleId).filter(Boolean));
const orphanSales = sales.filter(s => !orderSaleIds.has(s.id));
console.log(`Sales not linked to a restaurant order (POS/other): ${orphanSales.length}`);

// Customers with balances
const customers = await prisma.customer.findMany({
  where: { tenantId: t, balance: { not: 0 } },
  select: { id: true, name: true, balance: true },
});
console.log(`\nCustomers with non-zero stored balance: ${customers.length}`);
for (const c of customers.slice(0, 20)) console.log(`  ${c.name}: ${Number(c.balance).toFixed(2)}`);

// Suppliers with balances
const suppliers = await prisma.supplier.findMany({
  where: { tenantId: t, balance: { not: 0 } },
  select: { id: true, name: true, balance: true },
});
console.log(`Suppliers with non-zero stored balance: ${suppliers.length}`);
for (const s of suppliers.slice(0, 20)) console.log(`  ${s.name}: ${Number(s.balance).toFixed(2)}`);

// Stock sanity: products with negative qty
const negProducts = await prisma.product.findMany({ where: { tenantId: t, quantity: { lt: 0 } }, select: { name: true, quantity: true } });
console.log(`\nProducts with negative stock: ${negProducts.length}`);
negProducts.slice(0, 10).forEach(p => console.log(`  ${p.name}: ${p.quantity}`));

if (issues.length) {
  console.log(`\n=== ISSUES (${issues.length}) ===`);
  issues.slice(0, 50).forEach(i => console.log('  ' + i));
  if (issues.length > 50) console.log(`  ... and ${issues.length - 50} more`);
} else {
  console.log('\nNo order/sale linkage issues found.');
}

await prisma.$disconnect();
