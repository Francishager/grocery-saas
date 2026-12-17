import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('waiter sign-in requests only the waiter code and PIN', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.ok(!page.includes('businessSlug'))
  assert.ok(page.includes('JSON.stringify({ code: code.trim(), pin })'))
  assert.ok(!page.includes('Business URL / slug'))
})

test('waiter menu and order item names wrap instead of being truncated', async () => {
  const page = await read('../src/pages/auth/WaiterPortalPage.tsx')
  assert.match(page, /<p className="col-span-2 min-w-0 break-words whitespace-normal text-base font-semibold leading-snug">\{entry\.product\.name\}/)
  assert.match(page, /className="min-w-0 break-words">\{item\.quantity\} × \{item\.product\.name\}/)
  assert.doesNotMatch(page, /className="truncate font-medium">\{entry\.product\.name\}/)
})
