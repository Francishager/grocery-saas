import { Router } from 'express';
import { authenticateToken, requireTenant, requirePermission, loadUserPermissions } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import sms from '../src/services/sms/smsService.js';
import { listSmsAdapters } from '../src/services/sms/registry.js';

const router = Router();

const smsFeature = requireFeature('communication.sms');
const viewMessages = requirePermission('canViewSMSMessages');
const viewTemplates = requirePermission('canViewSMSTemplates');
const viewCampaigns = requirePermission('canViewSMSCampaigns');
const viewReports = requirePermission('canViewSMSReports');
const send = requirePermission('canSendSMS');
const retry = requirePermission('canRetrySMS');
const launch = requirePermission('canLaunchSMSCampaign');
const createTemplate = requirePermission('canCreateSMSTemplate');
const createCampaign = requirePermission('canCreateSMSCampaign');
const editTemplate = requirePermission('canEditSMSTemplate');
const cancelMessage = requirePermission('canCancelSMSMessage');
const cancelCampaign = requirePermission('canCancelSMSCampaign');
const removeTemplate = requirePermission('canDeleteSMSTemplate');
const auth = [authenticateToken, requireTenant, loadUserPermissions, smsFeature];

const tenantIdOf = (req) => req.user.tenantId || req.user.tenant_id || req.user.business_id;
const branchOf = (req, body) => body?.branchId || req.query.branchId || req.user.branchId || null;
const fail = (res, e, fallback = 'SMS request failed') => {
  const status = e.statusCode || (e.code === 'INSUFFICIENT_SMS_CREDITS' ? 402 : 400);
  res.status(status).json({ error: e.message || fallback, code: e.code });
};

// ---------- Provider delivery receipts (public — providers POST here) ----------
router.post('/webhooks/:providerKey', async (req, res) => {
  try {
    const result = await sms.handleSmsDeliveryReceipt(String(req.params.providerKey || '').toLowerCase(), {
      body: req.body || {},
      query: req.query || {},
      headers: req.headers || {},
      url: `${req.protocol}://${req.get('host')}${req.originalUrl}`,
      rawBody: req.rawBody || '',
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

router.use(auth);

// ---------- Messages ----------

router.get('/messages', viewMessages, async (req, res) => {
  try {
    res.json(await sms.listSmsMessages(tenantIdOf(req), {
      status: req.query.status || null,
      source: req.query.source || null,
      from: req.query.from || null,
      to: req.query.to || null,
      page: req.query.page,
      pageSize: req.query.pageSize,
    }));
  } catch (e) { fail(res, e); }
});

router.post('/messages', send, async (req, res) => {
  try {
    const { to, body, templateId, variables, scheduledAt, source, customerId } = req.body || {};
    const result = await sms.sendSms({
      tenantId: tenantIdOf(req), branchId: branchOf(req, req.body), to, body,
      templateId, variables, scheduledAt, source, customerId, createdBy: req.user.id,
    });
    res.status(201).json(result);
  } catch (e) { fail(res, e); }
});

router.post('/messages/bulk', send, async (req, res) => {
  try {
    const { recipients, body, templateId, variables, scheduledAt, source } = req.body || {};
    res.status(201).json(await sms.sendBulkSms({
      tenantId: tenantIdOf(req), branchId: branchOf(req, req.body), recipients,
      body, templateId, variables, scheduledAt, source, createdBy: req.user.id,
    }));
  } catch (e) { fail(res, e); }
});

router.get('/messages/:id', viewMessages, async (req, res) => {
  try {
    const message = await sms.getSmsMessage(tenantIdOf(req), req.params.id);
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    res.json(message);
  } catch (e) { fail(res, e); }
});

router.post('/messages/:id/cancel', cancelMessage, async (req, res) => {
  try { res.json(await sms.cancelSmsMessage(tenantIdOf(req), req.params.id)); }
  catch (e) { fail(res, e); }
});

router.post('/messages/:id/retry', retry, async (req, res) => {
  try { res.json(await sms.retrySmsMessage(tenantIdOf(req), req.params.id)); }
  catch (e) { fail(res, e); }
});

// ---------- Templates ----------

router.get('/templates', viewTemplates, async (req, res) => {
  try { res.json(await sms.listSmsTemplates(tenantIdOf(req), { category: req.query.category || null })); }
  catch (e) { fail(res, e); }
});

router.post('/templates', createTemplate, async (req, res) => {
  try {
    const { name, body, category } = req.body || {};
    res.status(201).json(await sms.createSmsTemplate({ tenantId: tenantIdOf(req), name, body, category, createdBy: req.user.id }));
  } catch (e) { fail(res, e); }
});

router.post('/templates/:id/preview', viewTemplates, async (req, res) => {
  try { res.json(await sms.previewSmsTemplate(tenantIdOf(req), req.params.id, req.body?.variables || {})); }
  catch (e) { fail(res, e); }
});

router.patch('/templates/:id', editTemplate, async (req, res) => {
  try { res.json(await sms.updateSmsTemplate(tenantIdOf(req), req.params.id, req.body || {})); }
  catch (e) { fail(res, e); }
});

router.delete('/templates/:id', removeTemplate, async (req, res) => {
  try { res.json(await sms.deleteSmsTemplate(tenantIdOf(req), req.params.id)); }
  catch (e) { fail(res, e); }
});

// ---------- Campaigns ----------

router.get('/campaigns', viewCampaigns, async (req, res) => {
  try { res.json(await sms.listSmsCampaigns(tenantIdOf(req))); }
  catch (e) { fail(res, e); }
});

router.post('/campaigns', createCampaign, async (req, res) => {
  try {
    const { name, templateId, body, audience, scheduledAt } = req.body || {};
    res.status(201).json(await sms.createSmsCampaign({
      tenantId: tenantIdOf(req), branchId: branchOf(req, req.body), name, templateId, body, audience, scheduledAt, createdBy: req.user.id,
    }));
  } catch (e) { fail(res, e); }
});

router.get('/campaigns/:id', viewCampaigns, async (req, res) => {
  try {
    const campaign = await sms.getSmsCampaign(tenantIdOf(req), req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
    res.json(campaign);
  } catch (e) { fail(res, e); }
});

router.post('/campaigns/:id/launch', launch, async (req, res) => {
  try { res.json(await sms.launchSmsCampaign(tenantIdOf(req), req.params.id, { scheduledAt: req.body?.scheduledAt || null })); }
  catch (e) { fail(res, e); }
});

router.post('/campaigns/:id/cancel', cancelCampaign, async (req, res) => {
  try { res.json(await sms.cancelSmsCampaign(tenantIdOf(req), req.params.id)); }
  catch (e) { fail(res, e); }
});

// ---------- Credits & usage ----------

router.get('/credits', viewReports, async (req, res) => {
  try {
    const tenantId = tenantIdOf(req);
    const [balance, ledger] = await Promise.all([
      sms.getSmsCreditBalance(tenantId),
      sms.listSmsCreditLedger(tenantId, { page: req.query.page, pageSize: req.query.pageSize }),
    ]);
    res.json({ balance, ledger });
  } catch (e) { fail(res, e); }
});

router.get('/usage', viewReports, async (req, res) => {
  try {
    res.json(await sms.getSmsUsage(tenantIdOf(req), { from: req.query.from || null, to: req.query.to || null }));
  } catch (e) { fail(res, e); }
});

// Adapter catalogue — lets the UI show which gateways exist without exposing config.
router.get('/adapters', viewReports, async (req, res) => {
  res.json({ adapters: listSmsAdapters() });
});

export default router;
