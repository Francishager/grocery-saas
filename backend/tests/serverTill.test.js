import test from 'node:test'
import assert from 'node:assert/strict'
import { buildServerTillRows } from '../src/utils/serverTill.js'

const account = { id: 'server-account', tenantId: 'tenant-1', isActive: true, balance: 12000, name: 'Server Till' }
const waiter = (overrides = {}) => ({ id: 'waiter-1', name: 'Alex Server', cashAccountId: account.id, cashAccount: account, ...overrides })
const transaction = (overrides = {}) => ({
  id: 'txn-1', accountId: account.id, waiterId: 'waiter-1', userId: 'owner-1', type: 'sale',
  amount: 5000, balanceAfter: 12000, reference: 'ORD-1', description: 'Order collected',
  account: { id: account.id, name: account.name, type: 'cash' }, createdAt: new Date('2026-12-12T10:00:00Z'),
  ...overrides,
})

test('server till includes the waiter-assigned account and its waiter-attributed collections', () => {
  const [row] = buildServerTillRows([waiter()], [transaction()])
  assert.equal(row.staff.role, 'Server')
  assert.equal(row.cashAccount.id, account.id)
  assert.equal(row.currentBalance, account.balance)
  assert.equal(row.totalCredited, 5000)
  assert.equal(row.transactionCount, 1)
})

test('unattributed account transactions are not duplicated when an account is shared', () => {
  const shared = waiter({ id: 'waiter-2', name: 'Sam Server' })
  const rows = buildServerTillRows([waiter(), shared], [transaction({ id: 'unattributed', waiterId: null })])
  assert.deepEqual(rows.map(row => row.transactionCount), [0, 0])
})

test('unattributed activity on a dedicated server account is included once', () => {
  const rows = buildServerTillRows([waiter()], [transaction({ id: 'unattributed', waiterId: null })])
  assert.equal(rows[0].transactionCount, 1)
})

test('staff-assigned accounts are not duplicated as server account activity', () => {
  const rows = buildServerTillRows([waiter()], [transaction({ waiterId: null })], new Set([account.id]))
  assert.equal(rows[0].transactionCount, 0)
})
