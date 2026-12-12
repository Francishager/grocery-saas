import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveStaffTillAccounts } from '../src/utils/staffTill.js'

test('shared owners use the assigned cash account from the selected business', () => {
  const users = [{ id: 'owner-1', cashAccountId: 'other-business-account', cashAccount: { id: 'other-business-account', tenantId: 'tenant-a', isActive: true } }]
  const assignments = [{ userId: 'owner-1', cashAccount: { id: 'tenant-b-account', tenantId: 'tenant-b', isActive: true } }]
  const result = resolveStaffTillAccounts(users, assignments, 'tenant-b')
  assert.equal(result.length, 1)
  assert.equal(result[0].cashAccountId, 'tenant-b-account')
})

test('a cash account from another business is never included without a selected-business assignment', () => {
  const users = [{ id: 'owner-1', cashAccountId: 'tenant-a-account', cashAccount: { id: 'tenant-a-account', tenantId: 'tenant-a', isActive: true } }]
  assert.deepEqual(resolveStaffTillAccounts(users, [], 'tenant-b'), [])
})

test('active staff cash accounts owned by the selected business remain visible', () => {
  const account = { id: 'staff-account', tenantId: 'tenant-b', isActive: true }
  const users = [{ id: 'staff-1', cashAccountId: account.id, cashAccount: account }]
  assert.equal(resolveStaffTillAccounts(users, [], 'tenant-b')[0].cashAccount, account)
})
