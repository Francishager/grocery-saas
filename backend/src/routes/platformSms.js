import { Router } from 'express';
import { randomBytes } from 'crypto';
import prisma from '../db.js';
import { authenticateToken, requirePlatformAdmin } from '../../middleware/auth.js';
import sms from '../../src/services/sms/smsService.js';
import { listSmsAdapters } from '../../src/services/sms/registry.js';
import { getSmsAdapter } from '../../src/services/sms/registry.js';

const router = Router();
router.use(authenticateToken, requirePlatformAdmin);

const fail = (res, e, fallback = 'SMS admin request failed') => {
  res.status(e.statusCode || 400).json({ error: e.message || fallback });
};

// ---------- Overview ----------

router.get('/stats', async (req, res) => {
  try { res.json(await sms.platformSmsStats()); } catch (e) { fail(res, e); }
});

router.get('/adapters', async (req, res) => {
  res.json({ adapters: listSmsAdapters() });
});

// ---------- Providers (SaaS admin connects real SMS gateways) ----------

router.get('/providers', async (req, res) => {
  try { res.json({ providers: await sms.listSmsProviders() }); } catch (e) { fail(res, e); }
});

router.post('/providers', async (req, res) => {
  try {
    const { name, adapter, senderId, credentials, config, priority, status, isDefault } = req.body || {};
    if (adapter === 'mock' && process.env.NODE_ENV === 'production' && process.env.SMS_ENABLE_MOCK !== 'true') {
      return res.status(403).json({ error: 'The mock SMS adapter is disabled in production.' });
    }
    const result = await sms.saveSmsProvider({
      name, adapter, senderId, credentials, config, priority, status, isDefault,
      createdBy: req.user.id,
    });
    res.status(201).json(result);
  } catch (e) { fail(res, e); }
});

router.patch('/providers/:id', async (req, res) => {
  try {
    const existing = await prisma.$queryRaw`SELECT * FROM sms_providers WHERE id = ${req.params.id}`;
    if (!existing.length) return res.status(404).json({ error: 'Provider not found.' });
    const p = existing[0];
    const body = req.body || {};
    res.json(await sms.saveSmsProvider({
      id: p.id,
      name: body.name !== undefined ? body.name : p.name,
      adapter: body.adapter !== undefined ? body.adapter : p.adapter,
      senderId: body.senderId !== undefined ? body.senderId : p.senderId,
      credentials: body.credentials !== undefined ? body.credentials : undefined,
      config: body.config !== undefined ? body.config : p.config || {},
      priority: body.priority !== undefined ? body.priority : p.priority,
      status: body.status !== undefined ? body.status : p.status,
      isDefault: body.isDefault !== undefined ? body.isDefault : p.isDefault,
      webhookSecret: body.webhookSecret !== undefined ? body.webhookSecret : undefined,
    }));
  } catch (e) { fail(res, e); }
});

// Connectivity check — sends a real test SMS through the provider when a
// test recipient is supplied; otherwise just validates credentials shape.
router.post('/providers/:id/test', async (req, res) => {
  try {
    const providers = await prisma.$queryRaw`SELECT * FROM sms_providers WHERE id = ${req.params.id}`;
    if (!providers.length) return res.status(404).json({ error: 'Provider not found.' });
    const provider = providers[0];
    const adapter = getSmsAdapter(provider.adapter);
    const credentials = decryptCredentials(provider.credentials);
    const to = String(req.body?.to || '').trim();
    if (to) {
      const result = await adapter.send({
        to, body: req.body?.body || 'JibuSales SMS test message.',
        senderId: provider.senderId, credentials, config: provider.config || {},
      });
      return res.json({ configured: adapter.isConfigured(credentials, provider.config || {}), ...result });
    }
    res.json({ configured: adapter.isConfigured(credentials, provider.config || {}) });
  } catch (e) { fail(res, e); }
});

// ---------- Routing rules ----------

router.get('/routes', async (req, res) => {
  try { res.json({ routes: await sms.listSmsRoutes() }); } catch (e) { fail(res, e); }
});

router.post('/routes', async (req, res) => {
  try {
    const { tenantId, name, priority, matchSource, matchCountry, matchPrefix, providerId, senderId, active } = req.body || {};
    if (tenantId) {
      const tenant = await prisma.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}`;
      if (!tenant.length) return res.status(404).json({ error: 'Tenant not found.' });
    }
    res.status(201).json(await sms.saveSmsRoute({ tenantId, name, priority, matchSource, matchCountry, matchPrefix, providerId, senderId, active }));
  } catch (e) { fail(res, e); }
});

router.patch('/routes/:id', async (req, res) => {
  try {
    const existing = await prisma.$queryRaw`SELECT * FROM sms_routes WHERE id = ${req.params.id}`;
    if (!existing.length) return res.status(404).json({ error: 'Route not found.' });
    const r = existing[0];
    const body = req.body || {};
    res.json(await sms.saveSmsRoute({
      id: r.id,
      tenantId: body.tenantId !== undefined ? body.tenantId : r.tenantId,
      name: body.name !== undefined ? body.name : r.name,
      priority: body.priority !== undefined ? body.priority : r.priority,
      matchSource: body.matchSource !== undefined ? body.matchSource : r.matchSource,
      matchCountry: body.matchCountry !== undefined ? body.matchCountry : r.matchCountry,
      matchPrefix: body.matchPrefix !== undefined ? body.matchPrefix : r.matchPrefix,
      providerId: body.providerId !== undefined ? body.providerId : r.providerId,
      senderId: body.senderId !== undefined ? body.senderId : r.senderId,
      active: body.active !== undefined ? body.active : r.active,
    }));
  } catch (e) { fail(res, e); }
});

router.delete('/routes/:id', async (req, res) => {
  try { res.json(await sms.deleteSmsRoute(req.params.id)); } catch (e) { fail(res, e); }
});

// ---------- Credits & tenant usage ----------

router.get('/tenants/:tenantId/usage', async (req, res) => {
  try { res.json(await sms.platformTenantSmsUsage(req.params.tenantId)); } catch (e) { fail(res, e); }
});

router.post('/tenants/:tenantId/credits', async (req, res) => {
  try {
    const { amount, type = 'purchase', note, currency } = req.body || {};
    if (!['purchase', 'adjustment', 'bonus', 'refund'].includes(type)) {
      return res.status(400).json({ error: 'Credit type must be purchase, adjustment, bonus or refund.' });
    }
    res.json(await sms.grantSmsCredits({ tenantId: req.params.tenantId, amount, type, note, currency, createdBy: req.user.id }));
  } catch (e) { fail(res, e); }
});

// ---------- Platform-wide message search ----------

router.get('/messages', async (req, res) => {
  try {
    res.json(await sms.searchSmsMessages({
      tenantId: req.query.tenantId || null,
      status: req.query.status || null,
      q: req.query.q || null,
      page: req.query.page,
      pageSize: req.query.pageSize,
    }));
  } catch (e) { fail(res, e); }
});

// Generate a webhook secret for a provider (used in the DLR callback URL ?key=).
router.post('/providers/:id/webhook-secret', async (req, res) => {
  try {
    const secret = randomBytes(24).toString('hex');
    await prisma.$executeRaw`UPDATE sms_providers SET "webhookSecret" = ${secret}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${req.params.id}`;
    res.json({ webhookSecret: secret });
  } catch (e) { fail(res, e); }
});

export default router;
