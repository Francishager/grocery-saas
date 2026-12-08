import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { hasPropertyPermission } from '../src/lib/propertyPermissions.js'

test('legacy property-management grants continue to expose matching edit and create actions', () => {
  const user = { role: 'attendant', permissions: ['canManageProperties', 'canManagePropertyUnits', 'canManagePropertyOwners'] }

  assert.equal(hasPropertyPermission(user, 'canEditProperties'), true)
  assert.equal(hasPropertyPermission(user, 'canCreateProperties'), true)
  assert.equal(hasPropertyPermission(user, 'canEditPropertyUnits'), true)
  assert.equal(hasPropertyPermission(user, 'canEditPropertyOwners'), true)
  assert.equal(hasPropertyPermission(user, 'canEditTenancies'), false)
})

test('granular property permissions remain independent', () => {
  const user = { role: 'attendant', permissions: ['canEditProperties'] }

  assert.equal(hasPropertyPermission(user, 'canEditProperties'), true)
  assert.equal(hasPropertyPermission(user, 'canCreateProperties'), false)
  assert.equal(hasPropertyPermission(user, 'canEditPropertyUnits'), false)
})

test('owners retain property actions and the legacy portfolio grant remains view-only', () => {
  assert.equal(hasPropertyPermission({ role: 'owner', permissions: [] }, 'canEditProperties'), true)
  assert.equal(hasPropertyPermission({ role: 'attendant', permissions: ['canViewPropertyManagement'] }, 'canViewPropertyPortfolio'), true)
  assert.equal(hasPropertyPermission({ role: 'attendant', permissions: ['canViewPropertyManagement'] }, 'canEditProperties'), false)
})

test('property maintenance cannot expose Property Management without a landlord or agent feature', async () => {
  const source = await readFile(new URL('../src/components/layout/TenantLayout.tsx', import.meta.url), 'utf8')
  assert.match(source, /canAccessFeature\('property_management\.landlord'\)\s*\|\|\s*canAccessFeature\('property_management\.agent'\)\s*\?\s*\[\s*\{\s*to:\s*'\/tenant\/property-management\/maintenance'/s)
})
