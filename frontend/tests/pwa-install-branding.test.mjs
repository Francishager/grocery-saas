import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('installed JibuSales app has its own name, description, and branded launcher icons', async () => {
  const config = await read('../vite.config.ts')
  assert.match(config, /name: 'JibuSales Business'/)
  assert.match(config, /short_name: 'JibuSales'/)
  assert.match(config, /description: 'Manage sales, inventory, customers, payments and business records with JibuSales\.'/)
  assert.match(config, /jibusales-app-icon-192\.png/)
  assert.match(config, /jibusales-app-icon-512\.png/)
  assert.match(config, /purpose: 'maskable'/)
})

test('PWA manifest is linked only on app hosts and runtime metadata is not public SEO copy', async () => {
  const html = await read('../index.html')
  const main = await read('../src/main.tsx')
  assert.match(html, /\["core\.jibusales\.app", "app\.jibusales\.app"\]/)
  assert.match(html, /appManifest\.rel = "manifest"/)
  assert.doesNotMatch(html, /rel="manifest"/)
  assert.match(main, /document\.title = 'JibuSales Business'/)
  assert.match(main, /meta\[name="keywords"\].*remove\(\)/)
  assert.match(main, /robots\.content = 'noindex, nofollow'/)
})
