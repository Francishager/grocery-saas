import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url));

function loadTypeScriptModule(path, replacements = []) {
  let source = readFileSync(path, 'utf8');
  for (const [pattern, replacement] of replacements) source = source.replaceAll(pattern, replacement);
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  new Function('exports', 'require', 'module', 'env', compiled)(module.exports, require, module, { PROD: true, VITE_API_URL: '' });
  return module.exports;
}

test('production Railway API configuration routes through same-origin; development keeps its configured origin', () => {
  const source = readFileSync(sourceRoot + '/lib/apiConfig.ts', 'utf8').replaceAll('import.meta.env', 'env');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  const loadWithEnv = env => new Function('exports', 'require', 'module', 'env', compiled)(module.exports, require, module, env);
  globalThis.window = { location: { origin: 'https://jibusales.jibusales00.workers.dev' } };

  loadWithEnv({ PROD: true, VITE_API_URL: 'https://grocery-saas-production-e339.up.railway.app' });
  assert.equal(module.exports.getApiBaseUrl(), '');
  assert.equal(module.exports.getApiBaseUrl('https://api.example.com'), 'https://api.example.com');
  assert.equal(module.exports.getApiBaseUrl('http://localhost:3000'), '');
  assert.equal(module.exports.resolveApiUrl('/api/dashboard/kpis').href,
    'https://jibusales.jibusales00.workers.dev/api/dashboard/kpis');

  loadWithEnv({ PROD: false, VITE_API_URL: 'https://grocery-saas-production-e339.up.railway.app' });
  assert.equal(module.exports.getApiBaseUrl(), 'https://grocery-saas-production-e339.up.railway.app');
});

test('Cloudflare Worker proxies API paths and leaves static assets on the asset binding', async () => {
  const workerModule = loadTypeScriptModule(sourceRoot + '/worker.ts');
  const worker = workerModule.default;
  const originalFetch = globalThis.fetch;
  let proxiedRequest;
  let assetRequest;

  try {
    globalThis.fetch = async request => {
      proxiedRequest = request;
      return new Response('api response', { status: 200 });
    };
    const apiResponse = await worker.fetch(new Request('https://jibusales.jibusales00.workers.dev/api/auth/login?next=1', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', Cookie: 'unneeded=browser-session' },
      body: JSON.stringify({ email: 'owner@example.test' }),
    }), {
      API_ORIGIN: 'https://grocery-saas-production-e339.up.railway.app',
      ASSETS: { fetch: async request => { assetRequest = request; return new Response('asset'); } },
    });
    assert.equal(apiResponse.status, 200);
    assert.equal(proxiedRequest.url, 'https://grocery-saas-production-e339.up.railway.app/api/auth/login?next=1');
    assert.equal(proxiedRequest.method, 'POST');
    assert.equal(proxiedRequest.headers.get('authorization'), 'Bearer test-token');
    assert.equal(proxiedRequest.headers.get('cookie'), null);
    assert.equal(await proxiedRequest.text(), JSON.stringify({ email: 'owner@example.test' }));

    await worker.fetch(new Request('https://jibusales.jibusales00.workers.dev/assets/app.js'), {
      API_ORIGIN: 'https://grocery-saas-production-e339.up.railway.app',
      ASSETS: { fetch: async request => { assetRequest = request; return new Response('asset'); } },
    });
    assert.equal(assetRequest.url, 'https://jibusales.jibusales00.workers.dev/assets/app.js');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Worker keeps the public homepage public and sends root-domain login to the app subdomain', async () => {
  const worker = loadTypeScriptModule(sourceRoot + '/worker.ts').default;
  const requestedAssets = [];
  const env = {
    API_ORIGIN: 'https://grocery-saas-production-e339.up.railway.app',
    ASSETS: { fetch: async request => { requestedAssets.push(request.url); return new Response('app shell'); } },
  };

  const homepage = await worker.fetch(new Request('https://jibusales.app/'), env);
  assert.equal(homepage.status, 200);
  assert.equal(requestedAssets.at(-1), 'https://jibusales.app/');

  const legacyAppPath = await worker.fetch(new Request('https://jibusales.app/dashboard?tab=sales'), env);
  assert.equal(legacyAppPath.status, 302);
  assert.equal(legacyAppPath.headers.get('location'), 'https://core.jibusales.app/dashboard?tab=sales');

  for (const path of ['/login?next=1', '/tenant/login']) {
    const response = await worker.fetch(new Request(`https://jibusales.app${path}`), env);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `https://core.jibusales.app${path.startsWith('/login') ? path : '/login'}`);
  }

  for (const path of ['/ghana', '/zambia', '/south-africa', '/malawi', '/morocco', '/morocco/fr', '/morocco/ar']) {
    const response = await worker.fetch(new Request(`https://jibusales.app${path}`), env);
    assert.equal(response.status, 200, `${path} should load on the public domain`);
    assert.equal(requestedAssets.at(-1), `https://jibusales.app${path}`);
  }
});

test('Cloudflare Worker serves app navigations from the app shell and leaves assets intact', async () => {
  const worker = loadTypeScriptModule(sourceRoot + '/worker.ts').default;
  const requestedAssets = [];
  const env = {
    API_ORIGIN: 'https://grocery-saas-production-e339.up.railway.app',
    ASSETS: { fetch: async request => { requestedAssets.push(request.url); return new Response('app shell'); } },
  };

  const root = await worker.fetch(new Request('https://core.jibusales.app/'), env);
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), 'https://core.jibusales.app/login');

  for (const path of ['/login', '/tenant/', '/dashboard', '/saas/login']) {
    const response = await worker.fetch(new Request(`https://core.jibusales.app${path}`), env);
    assert.equal(response.status, 200);
    assert.equal(requestedAssets.at(-1), 'https://core.jibusales.app/');
  }

  const marketing = await worker.fetch(new Request('https://core.jibusales.app/features?from=app'), env);
  assert.equal(marketing.status, 302);
  assert.equal(marketing.headers.get('location'), 'https://jibusales.app/features?from=app');

  for (const path of ['/ghana', '/south-africa', '/malawi', '/morocco/fr']) {
    const response = await worker.fetch(new Request(`https://core.jibusales.app${path}`), env);
    assert.equal(response.status, 302, `${path} on the app host should redirect to the public site`);
    assert.equal(response.headers.get('location'), `https://jibusales.app${path}`);
  }

  await worker.fetch(new Request('https://core.jibusales.app/assets/app.js'), env);
  assert.equal(requestedAssets.at(-1), 'https://core.jibusales.app/assets/app.js');

  const missingChunkWorker = loadTypeScriptModule(sourceRoot + '/worker.ts').default;
  const missingChunk = await missingChunkWorker.fetch(new Request('https://core.jibusales.app/assets/missing-chunk.js'), {
    ...env,
    ASSETS: { fetch: async () => new Response('<!doctype html><title>App</title>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) },
  });
  assert.equal(missingChunk.status, 404);
  assert.match(missingChunk.headers.get('content-type'), /text\/plain/);
  assert.match(missingChunk.headers.get('cache-control'), /no-store/);

  const shell = await missingChunkWorker.fetch(new Request('https://core.jibusales.app/tenant/bar/orders'), {
    ...env,
    ASSETS: { fetch: async () => new Response('<!doctype html><div id="root"></div>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) },
  });
  assert.match(shell.headers.get('cache-control'), /no-store/);
  const csp = shell.headers.get('content-security-policy');
  assert.match(csp, /sha256-IoC6asgA3cvBcu1gY3S2sVeFxNs2JyE241AMcZawjaY=/);
  assert.match(csp, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(csp, /media-src 'self' data: blob: https:/);

  const legacyLogin = await worker.fetch(new Request('https://app.jibusales.app/login?from=legacy'), env);
  assert.equal(legacyLogin.status, 302);
  assert.equal(legacyLogin.headers.get('location'), 'https://core.jibusales.app/login?from=legacy');
});

test('proxy marks upstream transport failure so login can use its offline fallback', async () => {
  const worker = loadTypeScriptModule(sourceRoot + '/worker.ts').default;
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  try {
    globalThis.fetch = async () => { throw new TypeError('upstream DNS unavailable'); };
    console.error = () => {};
    const response = await worker.fetch(new Request('https://jibusales.jibusales00.workers.dev/api/auth/login', { method: 'POST', body: '{}' }), {
      API_ORIGIN: 'https://grocery-saas-production-e339.up.railway.app',
      ASSETS: { fetch: async () => new Response('unused') },
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('x-jibusales-proxy-error'), 'upstream-unreachable');
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test('dashboard only fetches Sales and Inventory details when the active business has those features', () => {
  const dashboard = readFileSync(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
  assert.match(dashboard, /hasAnyFeature\(\['sales', 'sales\.pos', 'sales\.orders'\]\)[\s\S]{0,180}canViewSale/);
  assert.match(dashboard, /inventory: hasAnyFeature\(\['inventory', 'inventory\.products'\]\) && hasPermission\('canViewProduct'\)/);
});
