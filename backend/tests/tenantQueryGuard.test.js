import test from 'node:test'
import assert from 'node:assert/strict'
import { isApprovedCrossTenantLookup } from '../src/utils/tenantQueryGuard.js'

test('tenant guard allows only the signed-in owner’s own cross-business memberships', () => {
  const context = { userId: 'user-1' }
  assert.equal(isApprovedCrossTenantLookup('TenantMembership', 'findMany', { where: { userId: 'user-1', role: 'owner' } }, context), true)
  assert.equal(isApprovedCrossTenantLookup('TenantMembership', 'findMany', { where: { userId: 'user-2' } }, context), false)
  assert.equal(isApprovedCrossTenantLookup('TenantMembership', 'findMany', { where: { OR: [{ userId: 'user-1' }] } }, context), false)
})

test('tenant guard permits self lookup but only public fields for opted-in network profiles', () => {
  const context = { userId: 'user-1' }
  assert.equal(isApprovedCrossTenantLookup('User', 'findFirst', { where: { id: 'user-1' }, select: { email: true } }, context), true)
  assert.equal(isApprovedCrossTenantLookup('User', 'findFirst', {
    where: { jibuId: '+2561234567890', jibuNetworkEnabled: true, isActive: true },
    select: { id: true, fname: true, lname: true, avatar: true, jibuId: true },
  }, context), true)
  assert.equal(isApprovedCrossTenantLookup('User', 'findFirst', {
    where: { jibuId: '+2561234567890', isActive: true },
    select: { id: true },
  }, context), false)
  assert.equal(isApprovedCrossTenantLookup('User', 'findFirst', {
    where: { jibuId: '+2561234567890', jibuNetworkEnabled: true, isActive: true },
    select: { id: true, email: true },
  }, context), false)
})
