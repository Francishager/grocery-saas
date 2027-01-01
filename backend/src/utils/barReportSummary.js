import { businessDayKey, normalizeTradingHours } from './tradingHours.js';

// Allocate order-level adjustments proportionally to each line's net value.
// Revenue is cash-basis: only completed (paid) orders count. Served unpaid
// tabs stay visible as amountDue instead of inflating sales totals.
export function summarizeBarOrders(orders, timeZone = 'UTC', tradingHours = null) {
  const summary = { completedOrders: 0, revenue: 0, averageBill: 0, covers: 0, subtotal: 0, tax: 0, tips: 0, discounts: 0, cancelledOrders: 0, cancelledValue: 0, unpaidOrders: 0, unpaidValue: 0 };
  const days = new Map(), types = new Map(), statuses = new Map(), methods = new Map(), products = new Map();
  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hours = normalizeTradingHours(tradingHours);
  const dayKey = date => hours
    ? (businessDayKey(date, hours, timeZone) || dayFormat.format(new Date(date)))
    : dayFormat.format(new Date(date));
  const add = (map, key, initial, values) => {
    const row = map.get(key) || initial;
    for (const [field, value] of Object.entries(values)) row[field] += value;
    map.set(key, row);
  };
  for (const order of orders) {
    const lines = order.items.filter(item => item.station === 'bar');
    if (!lines.length) continue;
    const allNet = order.items.reduce((sum, item) => sum + Number(item.total || 0), 0);
    const barNet = lines.reduce((sum, item) => sum + Number(item.total || 0), 0);
    const share = allNet > 0 ? barNet / allNet : (lines.length === order.items.length ? 1 : 0);
    const revenue = Number(order.total || 0) * share;
    const cancelled = order.status === 'cancelled';
    const collected = order.status === 'completed';
    const servedUnpaid = order.status === 'served' && order.paymentStatus !== 'paid';
    add(statuses, order.paymentStatus, { paymentStatus: order.paymentStatus, orders: 0, revenue: 0, amountDue: 0 }, {
      orders: 1,
      revenue: collected ? revenue : 0,
      amountDue: servedUnpaid ? revenue : 0,
    });
    if (cancelled) {
      summary.cancelledOrders++;
      summary.cancelledValue += revenue;
      continue;
    }
    if (servedUnpaid) {
      summary.unpaidOrders++;
      summary.unpaidValue += revenue;
      continue;
    }
    if (!collected) continue;
    summary.completedOrders++;
    summary.revenue += revenue;
    summary.covers += Number(order.guestCount || 0);
    summary.subtotal += lines.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
    summary.discounts += lines.reduce((sum, item) => sum + Number(item.discount || 0), 0) + Math.max(0, allNet + Number(order.tax || 0) + Number(order.tipAmount || 0) - Number(order.total || 0)) * share;
    summary.tax += Number(order.tax || 0) * share;
    summary.tips += Number(order.tipAmount || 0) * share;
    const day = dayKey(order.createdAt);
    add(days, day, { day, orders: 0, revenue: 0, covers: 0 }, { orders: 1, revenue, covers: Number(order.guestCount || 0) });
    add(types, order.orderType, { orderType: order.orderType, orders: 0, revenue: 0, covers: 0 }, { orders: 1, revenue, covers: Number(order.guestCount || 0) });
    const method = order.paymentMethod || 'unspecified';
    add(methods, method, { method, orders: 0, revenue: 0 }, { orders: 1, revenue });
    const seen = new Set();
    for (const item of lines) {
      const key = item.productId;
      const product = item.product?.name || 'Item';
      add(products, key, { product, quantity: 0, revenue: 0, orders: 0 }, {
        quantity: Number(item.quantity || 0), revenue: allNet > 0 ? Number(order.total || 0) * Number(item.total || 0) / allNet : 0,
        orders: seen.has(key) ? 0 : 1,
      });
      seen.add(key);
    }
  }
  summary.averageBill = summary.completedOrders ? summary.revenue / summary.completedOrders : 0;
  return { summary, byDay: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 62),
    byOrderType: [...types.values()], byPaymentStatus: [...statuses.values()],
    byPaymentMethod: [...methods.values()].sort((a, b) => b.revenue - a.revenue),
    topItems: [...products.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 15) };
}
