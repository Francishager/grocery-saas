import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const viteConfig = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
const updateControl = readFileSync(new URL('../src/components/PwaRefreshControl.tsx', import.meta.url), 'utf8')
const seoGenerator = readFileSync(new URL('../scripts/generate-public-seo-pages.mjs', import.meta.url), 'utf8')
const worker = readFileSync(new URL('../src/worker.ts', import.meta.url), 'utf8')
const wrangler = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')
const appRoutes = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

test('PWA updates are offered to the refresh control instead of silently auto-activating', () => {
  assert.match(viteConfig, /registerType:\s*'prompt'/)
  assert.doesNotMatch(viteConfig, /registerType:\s*'autoUpdate'/)
  assert.match(main, /onNeedRefresh:\s*notifyPwaUpdateAvailable/)
  assert.match(main, /registration\.waiting\s*&&\s*navigator\.serviceWorker\.controller/)
})

test('PWA update checks run at startup, periodically, and when the app returns online or foreground', () => {
  assert.match(main, /checkForUpdates\(\)\s*\n\s*window\.setInterval\(checkForUpdates,\s*5\s*\*\s*60\s*\*\s*1000\)/)
  assert.match(main, /addEventListener\('focus',\s*checkForUpdates\)/)
  assert.match(main, /addEventListener\('visibilitychange',\s*checkForUpdates\)/)
  assert.match(main, /addEventListener\('online',\s*checkForUpdates\)/)
  assert.match(updateControl, /updateAvailable\s*\?\s*'Update JibuSales'\s*:\s*'Refresh page'/)
})

test('public marketing pages stay outside the installable app PWA scope', () => {
  assert.match(viteConfig, /scope:\s*'\/tenant\/'/)
  assert.match(viteConfig, /start_url:\s*'\/tenant\/login'/)
  assert.match(main, /window\.location\.pathname\.startsWith\('\/tenant\/'\)/)
  assert.match(seoGenerator, /const publicTemplate = template\.replace\(\/\\s\*<link rel="manifest"/)
  assert.match(seoGenerator, /path\.join\(output, 'tenant', 'index\.html'\)/)
  assert.match(worker, /requestUrl\.pathname\.startsWith\('\/tenant\/'\)/)
  assert.match(worker, /new URL\('\/tenant\/index\.html'/)
  assert.match(wrangler, /run_worker_first\s*=\s*\["\/api\/\*", "\/login", "\/tenant\/\*"\]/)
  assert.match(appRoutes, /path="\/tenant\/login"/)
  assert.match(appRoutes, /path="\/login" element=\{<Navigate to="\/tenant\/login" replace \/>\}/)
})
