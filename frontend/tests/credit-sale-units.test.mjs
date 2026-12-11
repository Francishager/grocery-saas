import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('../src/pages/receivables/ReceivablesPage.tsx', import.meta.url)), 'utf8')
const salesPage = readFileSync(fileURLToPath(new URL('../src/pages/SalesPage.tsx', import.meta.url)), 'utf8')
const backendReceipts = readFileSync(fileURLToPath(new URL('../../backend/src/routes/receipts.js', import.meta.url)), 'utf8')
const inventoryPage = readFileSync(fileURLToPath(new URL('../src/pages/InventoryPage.tsx', import.meta.url)), 'utf8')
const unitDisplay = readFileSync(fileURLToPath(new URL('../src/lib/unitDisplay.ts', import.meta.url)), 'utf8')
const sync = readFileSync(fileURLToPath(new URL('../src/db/sync.ts', import.meta.url)), 'utf8')
const hybrid = readFileSync(fileURLToPath(new URL('../src/db/hybrid.ts', import.meta.url)), 'utf8')
const salesRoute = readFileSync(fileURLToPath(new URL('../../backend/src/routes/sales.js', import.meta.url)), 'utf8')

test('credit sale form offers saved product selling units and uses their configured prices', () => {
  assert.match(source, /hasFeature\('inventory\.multi_unit'\)/)
  assert.match(source, /const sellingUnits = multiUnitEnabled \? \(selectedItem\?\.units \|\| \[\]\) : \[\]/)
  assert.match(source, /sellingUnits\.map\(\(unit: any\)/)
  assert.match(source, /unitName: selectedUnit\.unitName, price: String\(selectedUnit\.sellingPrice\)/)
  assert.match(source, /unitName: item\.unitName \|\| null/)
  assert.match(source, /disabled=\{Boolean\(item\.unitName\)\}/)
})

test('credit sale cannot present saved selling units when the tenant lacks the SaaS feature', () => {
  assert.match(source, /multiUnitEnabled \? \(selectedItem\?\.units \|\| \[\]\) : \[\]/)
})

test('credit sale invoice print and download preserve the selected selling unit', () => {
  assert.match(source, /item\?\.unitName \? ` \(\$\{item\.unitName\}\)`/)
  assert.match(source, /item\.unitName \? ` \$\{item\.unitName\}`/)
})

test('POS and saved receipts show the product name together with the selected selling unit', () => {
  assert.match(salesPage, /name: `\$\{item\.product_name \|\| item\.name \|\| 'Item'\}\$\{item\.unitName \? ` \(\$\{item\.unitName\}\)` : ''\}`/)
  assert.match(backendReceipts, /function receiptItemName\(item\)/)
  assert.match(backendReceipts, /name: receiptItemName\(item\)/)
  assert.match(backendReceipts, /doc\.fontSize\(8\.5\)\.text\(receiptItemName\(item\), \{ width: 206 \}\)/)
  assert.match(backendReceipts, /cmds\.push\(escText\(receiptItemName\(item\)\)\)/)
})

test('offline POS receipts retain the selected unit alongside the product reference', () => {
  assert.match(salesPage, /productId: c\.productId,\s+qty: c\.qty,[\s\S]*?unitName: c\.unitName \|\| null,/)
})

test('offline POS replay uses the checkout API, preserves its receipt reference, and replaces its local draft with the server record', () => {
  assert.match(salesPage, /receiptNo,\s+mobileProvider: paymentMode === 'mobile_money'/)
  assert.match(sync, /table === 'sales' && op === 'create'\) return '\/api\/sales\/checkout'/)
  assert.match(sync, /db\.sales\.delete\(item\.recordId\)/)
  assert.match(sync, /await db\.sales\.put\(\{[\s\S]*?id: sale\.id,[\s\S]*?receiptNo: sale\.receiptNo/)
  assert.match(salesRoute, /OFF-\[A-Z0-9-\]\{5,32\}/)
  assert.match(salesRoute, /where: \{ tenantId: scope\.tenantId, receiptNo: offlineReceiptNo \}/)
  assert.match(salesRoute, /receiptNo: offlineReceiptNo \|\| `RCP-/)
})

test('offline inventory creates replace temporary local ids with the API record and remap queued follow-up edits', () => {
  assert.match(sync, /item\.table === 'products' && item\.operation === 'create'/)
  assert.match(sync, /const product = payload\?\.product \|\| payload/)
  assert.match(sync, /await db\.products\.delete\(item\.recordId\)/)
  assert.match(sync, /await db\.products\.put\(localProduct\)/)
  assert.match(sync, /queued\.recordId = product\.id/)
  assert.match(sync, /db\.syncQueue\.update\(queued\.id!, \{ recordId: product\.id \}\)/)
})

test('online API validation errors are not queued as later business-data writes', () => {
  assert.match(hybrid, /typeof e\?\.status === 'number' \|\| !\(e instanceof TypeError \|\| e\?\.name === 'NetworkError'\)\) throw e/)
  assert.match(hybrid, /await queueMutation\(table, operation, recordId, data\)/)
})

test('package contents use clear containment wording and unit labels include the product name', () => {
  assert.match(unitDisplay, /Each \$\{base\} contains \$\{formatQuantity\(contents\)\} \$\{inner\}/)
  assert.match(unitDisplay, /return `\$\{product\} \(\$\{unit\}\)`/)
  assert.match(salesPage, /sellingUnitDisplayName\(item\.product_name, u\.unitName\)/)
  assert.match(inventoryPage, /sellingUnitDisplayName\(formData\.product_name, u\.unitName\)/)
})

test('reaching the tenant product limit hides creation actions but preserves edits', () => {
  assert.match(inventoryPage, /apiFetch\('\/api\/tenants\/me\/limits'\)/)
  assert.match(inventoryPage, /tenantProductCount >= effectiveProductLimit/)
  assert.match(inventoryPage, /canCreateCurrent && !productLimitReached/)
  assert.match(inventoryPage, /if \(productLimitReached && showForm && !editingItem\) setShowForm\(false\)/)
})

test('credit sale add-item action follows the item rows instead of the section heading', () => {
  const sectionStart = source.indexOf('<Label>{nouns.items}</Label>')
  const firstItemRow = source.indexOf('{saleItems.map((item, index) => {', sectionStart)
  const addAnotherItem = source.indexOf('Add another {nouns.itemLower}', sectionStart)
  assert.ok(sectionStart >= 0)
  assert.ok(firstItemRow > sectionStart)
  assert.ok(addAnotherItem > firstItemRow)
  assert.doesNotMatch(source.slice(sectionStart, firstItemRow), /Add another item/)
})

test('sales inventory pagination stays compact on mobile and bounds numbered links', () => {
  assert.match(salesPage, /const paginationPages = Array\.from\(new Set\(\[1, currentPage - 1, currentPage, currentPage \+ 1, totalPages\]/)
  assert.match(salesPage, /Page \{currentPage\} of \{totalPages\}/)
  assert.match(salesPage, /hidden flex-wrap items-center justify-center gap-1 sm:flex/)
  assert.doesNotMatch(salesPage, /Array\.from\(\{ length: totalPages \}/)
})
