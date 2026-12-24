import { inventoryQuantityChange } from './inventoryReportHelpers.js';

const roundQty = value => Number(Number(value || 0).toFixed(6));

export function stockInAuditRow(log, product, branchName) {
  const movement = log.changes?.stockMovement;
  if (movement?.type !== 'stock_in') return null;
  const change = inventoryQuantityChange(log);
  const quantity = change?.delta ?? Number(movement.baseQuantity ?? movement.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  return {
    id: `audit-${log.id}`, timestamp: log.createdAt, product: movement.productName || product?.name || 'Unknown',
    quantity: roundQty(quantity), baseUnit: movement.baseUnit || product?.baseUnit || 'Piece',
    enteredQuantity: movement.enteredQuantity ?? quantity, unitName: movement.unitName || movement.baseUnit || product?.baseUnit || 'Piece',
    source: movement.source === 'procurement_receipt' || movement.reason === 'Procurement goods receipt' ? 'Goods receipt' : 'Stock in',
    reference: movement.reference || log.id.slice(-8), branch: branchName || 'Unassigned',
    actorId: log.userId, actorEmail: log.userEmail, reason: movement.reason || '',
  };
}

export function stockInPurchaseRow(item, purchase, source) {
  const quantity = Number(item.quantity || 0);
  if (!item.productId || !Number.isFinite(quantity) || quantity <= 0) return null;
  return {
    id: `${source}-${item.id}`, timestamp: purchase.createdAt, product: item.product?.name || 'Unknown',
    quantity: roundQty(quantity), baseUnit: item.product?.baseUnit || 'Piece',
    enteredQuantity: item.enteredQuantity ?? quantity, unitName: item.unitName || item.product?.baseUnit || 'Piece',
    source, reference: purchase.refNo || purchase.id.slice(-8), branch: purchase.branch?.name || 'Unassigned',
    actorId: purchase.userId, reason: purchase.notes || '',
  };
}

export function stockInStorehouseRow(movement) {
  const quantity = Number(movement.quantity);
  if (movement.direction !== 'opening_stock' || !Number.isFinite(quantity) || quantity <= 0) return null;
  return {
    id: `storehouse-${movement.id}`, timestamp: movement.createdAt, product: movement.product?.name || 'Unknown',
    quantity: roundQty(quantity), baseUnit: movement.product?.baseUnit || 'Piece',
    enteredQuantity: roundQty(quantity), unitName: movement.product?.baseUnit || 'Piece',
    source: 'Storehouse opening', reference: movement.reference || movement.storehouse?.name || '',
    branch: movement.branchName || 'Unassigned', actorId: movement.actorId, reason: movement.notes || '',
  };
}

export function formatStockInRows(rows, users, timeZone) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  }
  return rows.map(row => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(row.timestamp)).map(part => [part.type, part.value]));
    const user = users.get(row.actorId);
    return { ...row, date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}`,
      user: [user?.fname, user?.lname].filter(Boolean).join(' ') || user?.email || row.actorEmail || 'Unknown' };
  }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp) || a.id.localeCompare(b.id));
}
