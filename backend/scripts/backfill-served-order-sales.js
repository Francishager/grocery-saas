// Backfill: create the unpaid waiter_due Sale (and deduct stock when the flag is
// missing) for orders stuck at `served`/unpaid with no saleId — i.e. orders
// served before serve-time recognition existed. Reuses recognizeServedOrder so
// the sale shape, journal and stock behavior are identical to live serves.
//
// Usage: node scripts/backfill-served-order-sales.js [--apply] [--tenant <id>]
// Default is a dry run.
import prisma from '../src/db.js';
import { recognizeServedOrder } from '../routes/restaurant.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const tenantFlag = args.indexOf('--tenant');
const onlyTenant = tenantFlag >= 0 ? args[tenantFlag + 1] : null;

const orders = await prisma.restaurantOrder.findMany({
  where: {
    status: 'served',
    paymentStatus: 'unpaid',
    saleId: null,
    ...(onlyTenant ? { tenantId: onlyTenant } : {}),
  },
  include: {
    items: { include: { product: { select: { cost: true } } } },
    waiter: { select: { id: true, name: true, userId: true, cashAccountId: true } },
    customer: { select: { name: true } },
    table: { select: { id: true, name: true } },
    tenant: { select: { id: true, name: true } },
  },
  orderBy: { createdAt: 'asc' },
});

console.log(`${apply ? 'APPLY' : 'DRY RUN'} — ${orders.length} served/unpaid orders without a sale`);
if (orders.length === 0) { await prisma.$disconnect(); process.exit(0); }

// Resolve an actor user per order: waiter's linked staff account, then the
// order's own userId, then the tenant owner as last resort.
const userIds = new Set();
for (const o of orders) {
  if (o.waiter?.userId) userIds.add(o.waiter.userId);
  if (o.userId) userIds.add(o.userId);
}
const users = await prisma.user.findMany({
  where: { id: { in: [...userIds] } },
  select: { id: true, fname: true, lname: true, email: true, tenantId: true },
});
const userById = new Map(users.map(u => [u.id, u]));
const ownerByTenant = new Map();
const ownerIds = [...new Set(orders.map(o => o.tenantId))];
const owners = await prisma.user.findMany({
  where: { tenantId: { in: ownerIds }, role: 'owner' },
  select: { id: true, fname: true, lname: true, email: true, tenantId: true },
  orderBy: { createdAt: 'asc' },
});
for (const u of owners) if (!ownerByTenant.has(u.tenantId)) ownerByTenant.set(u.tenantId, u);

let created = 0, stockDeducted = 0, skipped = 0;
const failures = [];
for (const order of orders) {
  const actor = (order.waiter?.userId && userById.get(order.waiter.userId))
    || (order.userId && userById.get(order.userId))
    || ownerByTenant.get(order.tenantId)
    || null;
  const label = `${order.tenant?.name || order.tenantId} ${order.orderNo} (total ${order.total}, stockFlag=${Boolean(order.stockDeductedAt)})`;
  if (!actor) { skipped++; failures.push(`SKIP no actor user — ${label}`); continue; }
  if (!apply) {
    created++;
    if (!order.stockDeductedAt) stockDeducted++;
    console.log(`WOULD CREATE sale for ${label} as ${actor.fname || actor.email}`);
    continue;
  }
  try {
    const before = Boolean(order.stockDeductedAt);
    await prisma.$transaction(async (tx) => {
      await recognizeServedOrder(tx, actor, order);
    }, { isolationLevel: 'Serializable', timeout: 60000, maxWait: 15000 });
    created++;
    if (!before) stockDeducted++;
    console.log(`CREATED sale for ${label}`);
  } catch (err) {
    skipped++;
    failures.push(`FAIL ${label}: ${err.message}`);
  }
}

console.log(`\nDone. ${apply ? 'Created' : 'Would create'}: ${created}, stock deductions applied: ${stockDeducted}, skipped/failed: ${skipped}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach(f => console.log('  ' + f)); }
await prisma.$disconnect();
process.exit(failures.length ? 1 : 0);
