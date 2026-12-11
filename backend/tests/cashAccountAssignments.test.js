import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveCashAccountAssignee, assignCashAccount } from '../src/services/cashAccountAssignments.js'

function clientFor(user, tenant = null, branchAssignment = null) {
  return {
    user: { findFirst: async () => user },
    userBranch: { findFirst: async () => branchAssignment },
    tenant: { findFirst: async () => tenant },
  }
}

test('cross-business owner can be assigned a business-specific cash account', async () => {
  const result = await resolveCashAccountAssignee(
    clientFor({ id: 'owner', tenantId: 'business-a', role: 'owner' }, { id: 'business-b' }),
    'owner', 'business-b', 'branch-b',
  )
  assert.equal(result.crossTenantOwner, true)
})

test('cross-business staff and unrelated owners cannot be assigned', async () => {
  const staff = await resolveCashAccountAssignee(
    clientFor({ id: 'staff', tenantId: 'business-a', role: 'attendant' }, { id: 'business-b' }),
    'staff', 'business-b', 'branch-b',
  )
  const owner = await resolveCashAccountAssignee(
    clientFor({ id: 'owner', tenantId: 'business-a', role: 'owner' }),
    'owner', 'business-b', 'branch-b',
  )
  assert.equal(staff, null)
  assert.equal(owner, null)
})

test('same-business staff must be assigned to the account branch', async () => {
  const result = await resolveCashAccountAssignee(
    clientFor({ id: 'staff', tenantId: 'business-a', role: 'attendant' }, null, null),
    'staff', 'business-a', 'branch-a',
  )
  assert.equal(result, null)
})

test('cross-business cash assignment is stored per tenant, not on the shared user row', async () => {
  const calls = []
  const tx = {
    user: {
      updateMany: async (...args) => calls.push(['clear-direct', ...args]),
      update: async (...args) => calls.push(['set-direct', ...args]),
    },
    userCashAccountAssignment: {
      deleteMany: async (...args) => calls.push(['clear-tenant', ...args]),
      upsert: async (...args) => calls.push(['upsert', ...args]),
    },
  }
  await assignCashAccount(tx, 'business-b', 'cash-b', { user: { id: 'owner' }, crossTenantOwner: true })
  assert.equal(calls.some(([name]) => name === 'set-direct'), false)
  assert.deepEqual(calls[2][1].where.tenantId_userId, { tenantId: 'business-b', userId: 'owner' })
})
