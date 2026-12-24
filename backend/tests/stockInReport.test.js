import test from 'node:test';
import assert from 'node:assert/strict';
import { stockInAuditRow, stockInPurchaseRow, formatStockInRows } from '../src/utils/stockInReport.js';

test('manual and procurement receipts retain entered and base quantities and actor', () => {
  const log = { id: 'log1', userId: 'u1', createdAt: '2026-01-09T22:30:00Z', changes: {
    before: { quantity: 2 }, after: { quantity: 3 },
    stockMovement: { type: 'stock_in', enteredQuantity: 12, unitName: 'Piece', baseUnit: 'Carton', reason: 'Restock' },
  } };
  const row = stockInAuditRow(log, { name: 'Rice' }, 'Main');
  assert.equal(row.quantity, 1);
  assert.equal(row.enteredQuantity, 12);
  assert.equal(row.actorId, 'u1');
  assert.equal(stockInAuditRow({ ...log, changes: { ...log.changes, stockMovement: { type: 'stock_out' } } }), null);
  const [formatted] = formatStockInRows([row], new Map([['u1', { fname: 'Ada' }]]), 'Africa/Kampala');
  assert.equal(formatted.date, '2026-01-10');
  assert.equal(formatted.time, '01:30:00');
  assert.equal(formatted.user, 'Ada');
});

test('purchase rows use the purchase actor and skip non-inventory lines', () => {
  const purchase = { id: 'p1', userId: 'u2', createdAt: '2026-01-01T00:00:00Z', refNo: 'PUR-1' };
  assert.equal(stockInPurchaseRow({ id: 'i1', productId: 'x', quantity: 3, product: { name: 'Oil' } }, purchase, 'Purchase').actorId, 'u2');
  assert.equal(stockInPurchaseRow({ id: 'i2', quantity: 3 }, purchase, 'Purchase'), null);
});
