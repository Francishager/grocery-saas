import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('Sales Summary supports branch filtering and does not render a fabricated trend chart', async () => {
  const page = await read('../src/pages/ReportsPage.tsx')
  assert.match(page, /id: 'salesSummary',[^\n]*showBranchFilter: true/)
  assert.match(page, /Revenue excludes tax\. Total discount includes item discounts and cash discounts\./)
  assert.doesNotMatch(page, /<CardTitle className="text-base">Revenue Trend<\/CardTitle>/)
  assert.match(page, /currentReport\.showBranchFilter && selectedBranchId[^\n]*params\.branchId = selectedBranchId/)
  const hybrid = await read('../src/db/hybrid.ts')
  assert.match(hybrid, /filterByDate\(r\) && \(!params\?\.branchId \|\| r\.branchId === params\.branchId\)/)
  assert.match(hybrid, /Number\(x\.discount \|\| 0\) \+ Number\(x\.cashDiscount \|\| 0\)/)
})
