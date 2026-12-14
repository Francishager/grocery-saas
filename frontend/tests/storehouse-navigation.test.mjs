import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

test('storehouse has an independent SaaS feature, permission-guarded app route, and Inventory navigation item', () => {
  const features = read('../src/pages/SaaSAdmin/FeaturesPage.tsx')
  const plans = read('../src/pages/SaaSAdmin/PlansPage.tsx')
  const app = read('../src/App.tsx')
  const layout = read('../src/components/layout/TenantLayout.tsx')
  assert.match(features, /name: 'inventory\.storehouse'/)
  assert.match(plans, /name: 'inventory\.storehouse'/)
  assert.match(app, /path="inventory\/storehouse" element={<FeatureGuard feature="inventory\.storehouse" permission="canViewStorehouse">/)
  assert.match(layout, /label: 'Storehouse', icon: Warehouse, permission: 'canViewStorehouse', feature: 'inventory\.storehouse'/)
})

test('storehouse transfers are separate from cross-branch transfer navigation and have independent staff permissions', () => {
  const permissions = read('../../backend/src/utils/permissions.js')
  const route = read('../../backend/src/routes/storehouses.js')
  assert.match(permissions, /canViewStorehouse: \['inventory\.storehouse'\]/)
  assert.match(permissions, /canManageStorehouses: \['inventory\.storehouse'\]/)
  assert.match(permissions, /canTransferStorehouseStock: \['inventory\.storehouse'\]/)
  assert.match(route, /requirePermission\('canTransferStorehouseStock'\)/)
  assert.match(route, /isolationLevel: 'Serializable'/)
  assert.match(route, /branchId: scope\.branchId/)
})
