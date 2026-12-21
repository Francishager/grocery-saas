import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeBarOrders } from '../src/utils/barReportSummary.js'

test('mixed orders report only Bar revenue and allocate order adjustments', () => {
  const result = summarizeBarOrders([{
    status: 'completed', paymentStatus: 'paid', paymentMethod: 'cash', orderType: 'dine_in',
    total: 180, tax: 0, tipAmount: 0, guestCount: 2, createdAt: '2026-12-20T22:00:00Z',
    items: [
      { productId: 'b', station: 'bar', quantity: 1, price: 100, total: 100, discount: 0, product: { name: 'Bottle' } },
      { productId: 'k', station: 'kitchen', quantity: 1, price: 100, total: 100, discount: 0, product: { name: 'Meal' } },
    ],
  }], 'Africa/Kampala')
  assert.equal(result.summary.revenue, 90)
  assert.equal(result.summary.discounts, 10)
  assert.equal(result.byDay[0].day, '2026-12-21')
  assert.equal(result.byPaymentMethod[0].revenue, 90)
  assert.equal(result.topItems.length, 1)
  assert.equal(result.topItems[0].revenue, 90)
})
