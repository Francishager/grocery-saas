import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../db.js';
import { getSmsAdapter } from './registry.js';
import { decryptCredentials, encryptCredentials } from '../payments/credentialCrypto.js';
import { planSmsText } from './messagePlanning.js';

// JibuSales SMS Orchestrator — the single gateway every module calls for
// outbound SMS. Provider adapters, routing, queuing, credits and delivery
// tracking live here; callers only see send/schedule/status APIs.
//
//   const msg = await sms.send({ tenantId, to: '+2567…', body: '…', source: 'crm' })
//
// Add real providers by registering an adapter in ./registry.js and a row in
// sms_providers — nothing above this file changes.

const TERMINAL_STATUSES = new Set(['delivered', 'undelivered', 'failed', 'cancelled', 'expired']);
const MAX_ATTEMPTS = 3;

// Minimal dial-prefix → ISO country map covering the launch region.
// Extend as new corridors go live; unmatched numbers simply skip
// matchCountry rules and fall through to prefix/source/default routing.
const DIAL_PREFIX_COUNTRIES = [
  ['256', 'UG'], ['250', 'RW'], ['254', 'KE'], ['255', 'TZ'],
  ['243', 'CD'], ['242', 'CG'], ['241', 'GA'], ['240', 'GQ'],
  ['260', 'ZM'], ['265', 'MW'], ['267', 'BW'], ['27', 'ZA'],
  ['263', 'ZW'], ['258', 'MZ'], ['264', 'NA'], ['27', 'ZA'],
  ['233', 'GH'], ['234', 'NG'], ['221', 'SN'], ['225', 'CI'],
  ['229', 'BJ'], ['228', 'TG'], ['237', 'CM'], ['235', 'TD'],
  ['236', 'CF'], ['257', 'BI'], ['211', 'SS'], ['251', 'ET'],
  ['252', 'SO'], ['253', 'DJ'], ['291', 'ER'], ['20', 'EG'],
];

export function normalizePhone(to) {
  const raw = String(to || '').trim();
  if (!raw) throw new Error('Recipient phone number is required.');
  const hasPlus = raw.startsWith('+');
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) throw new Error('Recipient phone number is not valid.');
  return (hasPlus ? '+' : '') + digits;
}

export function phoneCountry(to) {
  const digits = String(to || '').replace(/[^\d]/g, '');
  for (const [prefix, country] of DIAL_PREFIX_COUNTRIES) {
    if (digits.startsWith(prefix)) return country;
  }
  return null;
}

export function estimateSms(body) {
  return planSmsText(String(body || ''));
}

export function renderTemplate(body, variables = {}) {
  return String(body || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), variables);
    return value === undefined || value === null ? '' : String(value);
  });
}

function decryptProvider(provider) {
  return { ...provider, credentials: decryptCredentials(provider.credentials) };
}

// ---------- Routing ----------

// First matching active route wins. Tenant-scoped rules beat platform rules
// at equal priority; routes order by priority ascending.
export async function resolveSmsRoute({ tenantId = null, to, source = null, tx = null } = {}) {
  const client = tx || prisma;
  const country = phoneCountry(to);
  const digits = String(to || '').replace(/[^\d]/g, '');
  const routes = await client.$queryRaw`
    SELECT r.id AS "routeId", r.name AS "routeName", r."senderId" AS "routeSenderId",
      p.id AS "providerId", p.adapter, p.credentials, p.config AS "providerConfig"
    FROM sms_routes r JOIN sms_providers p ON p.id = r."providerId"
    WHERE r.active = TRUE AND p.status = 'active'
      AND (r."tenantId" IS NULL OR r."tenantId" = ${tenantId})
    ORDER BY (r."tenantId" IS NULL) ASC, r.priority ASC, r."createdAt" ASC`;
  for (const route of routes) {
    if (route.matchSource && route.matchSource !== source) continue;
    if (route.matchCountry && route.matchCountry !== country) continue;
    if (route.matchPrefix && !digits.startsWith(String(route.matchPrefix).replace(/[^\d]/g, ''))) continue;
    return decryptProvider({
      id: route.providerId,
      adapter: route.adapter,
      senderId: route.routeSenderId || null,
      credentials: route.credentials,
      config: route.providerConfig || {},
      routeId: route.routeId,
      routeName: route.routeName,
    });
  }
  // Fallback: the provider flagged as default, else the lowest-priority active one.
  const providers = await client.$queryRaw`
    SELECT * FROM sms_providers WHERE status = 'active' ORDER BY "isDefault" DESC, priority ASC, "createdAt" ASC LIMIT 1`;
  if (!providers.length) return null;
  const p = providers[0];
  return decryptProvider({ id: p.id, adapter: p.adapter, senderId: p.senderId, credentials: p.credentials, config: p.config || {}, routeId: null, routeName: 'default' });
}

// ---------- Credits ----------

function pricePerSegment(provider) {
  const price = Number(provider?.config?.pricePerSegment);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

async function ensureCreditAccount(tx, tenantId, currency = 'USD') {
  await tx.$executeRaw`
    INSERT INTO sms_credit_accounts ("tenantId", balance, currency, "updatedAt")
    VALUES (${tenantId}, 0, ${currency}, CURRENT_TIMESTAMP)
    ON CONFLICT ("tenantId") DO NOTHING`;
  const rows = await tx.$queryRaw`SELECT * FROM sms_credit_accounts WHERE "tenantId" = ${tenantId} FOR UPDATE`;
  return rows[0];
}

async function debitCredits(tx, { tenantId, amount, messageId = null, campaignId = null, note = null, createdBy = null }) {
  const cost = Number(amount) || 0;
  if (cost <= 0) return { charged: 0, balance: null };
  const account = await ensureCreditAccount(tx, tenantId);
  const balance = Number(account.balance) || 0;
  if (balance + 0.000001 < cost) {
    const err = new Error(`Insufficient SMS credits — ${balance} ${account.currency} available, ${cost} required.`);
    err.code = 'INSUFFICIENT_SMS_CREDITS';
    throw err;
  }
  const after = Math.round((balance - cost) * 1000000) / 1000000;
  await tx.$executeRaw`UPDATE sms_credit_accounts SET balance = ${after}::numeric, "updatedAt" = CURRENT_TIMESTAMP WHERE "tenantId" = ${tenantId}`;
  await tx.$executeRaw`
    INSERT INTO sms_credit_ledger (id, "tenantId", type, amount, "balanceAfter", "messageId", "campaignId", note, "createdBy")
    VALUES (${randomUUID()}, ${tenantId}, 'usage', ${(-cost).toFixed(6)}::numeric, ${after}::numeric, ${messageId}, ${campaignId}, ${note}, ${createdBy})`;
  return { charged: cost, balance: after, currency: account.currency };
}

export async function grantSmsCredits({ tenantId, amount, type = 'purchase', note = null, createdBy = null, currency = null }) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value === 0) throw new Error('Credit amount must be a non-zero number.');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO sms_credit_accounts ("tenantId", balance, currency, "updatedAt")
      VALUES (${tenantId}, 0, ${currency || 'USD'}, CURRENT_TIMESTAMP)
      ON CONFLICT ("tenantId") DO NOTHING`;
    if (currency) await tx.$executeRaw`UPDATE sms_credit_accounts SET currency = ${currency} WHERE "tenantId" = ${tenantId}`;
    const account = await ensureCreditAccount(tx, tenantId);
    const after = Math.round(((Number(account.balance) || 0) + value) * 1000000) / 1000000;
    if (after < -0.000001) throw new Error('Adjustment would make the SMS credit balance negative.');
    await tx.$executeRaw`UPDATE sms_credit_accounts SET balance = ${after}::numeric, "updatedAt" = CURRENT_TIMESTAMP WHERE "tenantId" = ${tenantId}`;
    await tx.$executeRaw`
      INSERT INTO sms_credit_ledger (id, "tenantId", type, amount, "balanceAfter", note, "createdBy")
      VALUES (${randomUUID()}, ${tenantId}, ${type}, ${value.toFixed(6)}::numeric, ${after}::numeric, ${note}, ${createdBy})`;
    return { balance: after, currency: account.currency || currency || 'USD' };
  });
}

export async function getSmsCreditBalance(tenantId) {
  await prisma.$executeRaw`
    INSERT INTO sms_credit_accounts ("tenantId", balance, currency, "updatedAt")
    VALUES (${tenantId}, 0, 'USD', CURRENT_TIMESTAMP) ON CONFLICT ("tenantId") DO NOTHING`;
  const rows = await prisma.$queryRaw`SELECT balance, currency FROM sms_credit_accounts WHERE "tenantId" = ${tenantId}`;
  return rows[0] || { balance: 0, currency: 'USD' };
}

export async function listSmsCreditLedger(tenantId, { page = 1, pageSize = 50 } = {}) {
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 200);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
  const [rows, totals] = await Promise.all([
    prisma.$queryRaw`SELECT * FROM sms_credit_ledger WHERE "tenantId" = ${tenantId} ORDER BY "createdAt" DESC LIMIT ${size} OFFSET ${offset}`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM sms_credit_ledger WHERE "tenantId" = ${tenantId}`,
  ]);
  return { entries: rows, total: totals[0]?.count || 0, page: Number(page) || 1, pageSize: size };
}

// ---------- Sending ----------

async function loadTemplate(tx, tenantId, templateId) {
  const rows = await tx.$queryRaw`SELECT * FROM sms_templates WHERE id = ${templateId} AND "tenantId" = ${tenantId} AND "isActive" = TRUE`;
  if (!rows.length) throw new Error('SMS template not found or inactive.');
  return rows[0];
}

// Core enqueue. scheduledAt in the future → 'scheduled', otherwise 'queued'
// for the worker to pick up on its next tick.
export async function sendSms({
  tenantId, branchId = null, to, body, templateId = null, variables = {},
  scheduledAt = null, source = 'api', customerId = null, campaignId = null,
  createdBy = null, tx = null,
}) {
  const phone = normalizePhone(to);
  let text = String(body || '');
  let tpl = null;
  const run = async (client) => {
    if (templateId) {
      tpl = await loadTemplate(client, tenantId, templateId);
      text = tpl.body;
    }
    text = renderTemplate(text, variables).trim();
    if (!text) throw new Error('Message text is empty after rendering.');
    const plan = estimateSms(text);
    const when = scheduledAt ? new Date(scheduledAt) : null;
    if (when && Number.isNaN(when.getTime())) throw new Error('scheduledAt is not a valid date.');
    const status = when && when.getTime() > Date.now() ? 'scheduled' : 'queued';
    const id = randomUUID();
    await client.$executeRaw`
      INSERT INTO sms_messages (id, "tenantId", "branchId", "customerId", "toPhone", body, status, "scheduledAt",
        segments, encoding, source, "templateId", "campaignId", "createdBy")
      VALUES (${id}, ${tenantId}, ${branchId}, ${customerId}, ${phone}, ${text}, ${status},
        ${when ? when.toISOString() : null}::timestamp, ${plan.segments}, ${plan.encoding},
        ${String(source || 'api').slice(0, 60)}, ${templateId}, ${campaignId}, ${createdBy})`;
    return { id, status, segments: plan.segments, encoding: plan.encoding, to: phone };
  };
  return tx ? run(tx) : prisma.$transaction(run);
}

export async function sendBulkSms({ tenantId, recipients = [], ...rest }) {
  if (!Array.isArray(recipients) || !recipients.length) throw new Error('At least one recipient is required.');
  if (recipients.length > 500) throw new Error('Bulk send is limited to 500 recipients per call — split larger audiences into campaigns.');
  const results = [];
  for (const recipient of recipients) {
    const to = typeof recipient === 'string' ? recipient : recipient.to || recipient.phone;
    const variables = typeof recipient === 'object' && recipient ? recipient.variables || {} : {};
    try {
      results.push(await sendSms({ ...rest, tenantId, to, variables, customerId: recipient.customerId || rest.customerId || null }));
    } catch (error) {
      results.push({ to, error: error.message });
    }
  }
  return { count: results.length, results };
}

export async function listSmsMessages(tenantId, { status = null, source = null, from = null, to = null, page = 1, pageSize = 50 } = {}) {
  const conditions = [Prisma.sql`"tenantId" = ${tenantId}`];
  if (status) conditions.push(Prisma.sql`status = ${status}`);
  if (source) conditions.push(Prisma.sql`source = ${source}`);
  if (from) conditions.push(Prisma.sql`"createdAt" >= ${new Date(from)}`);
  if (to) conditions.push(Prisma.sql`"createdAt" <= ${new Date(to)}`);
  const where = Prisma.join(conditions, ' AND ');
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 200);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
  const [rows, totals, stats] = await Promise.all([
    prisma.$queryRaw`SELECT id, "toPhone", "senderId", body, status, "scheduledAt", "sentAt", "deliveredAt", segments, encoding, "providerId", "providerMessageId", "adapterKey", source, "templateId", "campaignId", "customerId", amount, currency, "creditsCharged", attempts, "lastError", "createdBy", "createdAt", "updatedAt" FROM sms_messages WHERE ${where} ORDER BY "createdAt" DESC LIMIT ${size} OFFSET ${offset}`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM sms_messages WHERE ${where}`,
    prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM sms_messages WHERE "tenantId" = ${tenantId} GROUP BY status`,
  ]);
  return { messages: rows, total: totals[0]?.count || 0, page: Number(page) || 1, pageSize: size, stats };
}

export async function getSmsMessage(tenantId, id) {
  const rows = await prisma.$queryRaw`SELECT * FROM sms_messages WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  return rows[0] || null;
}

export async function cancelSmsMessage(tenantId, id) {
  const result = await prisma.$executeRaw`
    UPDATE sms_messages SET status = 'cancelled', "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${id} AND "tenantId" = ${tenantId} AND status IN ('queued', 'scheduled')`;
  if (!result) throw new Error('Message cannot be cancelled — it is already dispatched or does not exist.');
  return { id, status: 'cancelled' };
}

export async function retrySmsMessage(tenantId, id) {
  const result = await prisma.$executeRaw`
    UPDATE sms_messages SET status = 'queued', "scheduledAt" = NULL, "lastError" = NULL, "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${id} AND "tenantId" = ${tenantId} AND status IN ('failed', 'undelivered')`;
  if (!result) throw new Error('Only failed or undelivered messages can be retried.');
  return { id, status: 'queued' };
}

// ---------- Worker: dispatch + status polling ----------

async function markFailed(messageId, error) {
  await prisma.$executeRaw`
    UPDATE sms_messages SET status = 'failed', "lastError" = ${String(error || 'Unknown error').slice(0, 500)}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${messageId}`;
}

// Dispatch one claimed message: debit credits, call the adapter, record outcome.
async function dispatchMessage(message) {
  const route = await resolveSmsRoute({ tenantId: message.tenantId, to: message.toPhone, source: message.source });
  if (!route) {
    await markFailed(message.id, 'No active SMS provider is configured. Ask your platform administrator to connect one.');
    return;
  }
  const adapter = getSmsAdapter(route.adapter);
  if (!adapter.isConfigured(route.credentials, route.config)) {
    await markFailed(message.id, `Provider "${route.routeName}" credentials are incomplete.`);
    return;
  }
  const segments = message.segments || estimateSms(message.body).segments;
  const cost = Math.round(segments * pricePerSegment(route) * 1000000) / 1000000;
  const currency = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE sms_messages SET attempts = attempts + 1 WHERE id = ${message.id}`;
    const debited = await debitCredits(tx, {
      tenantId: message.tenantId, amount: cost, messageId: message.id,
      campaignId: message.campaignId, note: `SMS to ${message.toPhone} (${segments} segment${segments === 1 ? '' : 's'})`,
      createdBy: message.createdBy,
    });
    await tx.$executeRaw`
      UPDATE sms_messages SET status = 'sending', "providerId" = ${route.id}, "adapterKey" = ${route.adapter},
        "senderId" = ${route.senderId || message.senderId || null}, amount = ${cost}::numeric,
        currency = ${debited.currency || 'USD'}, "creditsCharged" = ${cost}::numeric, "lastError" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${message.id}`;
    return debited.currency || 'USD';
  });

  let result;
  try {
    result = await adapter.send({
      to: message.toPhone, body: message.body, senderId: route.senderId || message.senderId || null,
      credentials: route.credentials, config: route.config,
      statusCallbackUrl: process.env.SMS_WEBHOOK_BASE_URL
        ? `${process.env.SMS_WEBHOOK_BASE_URL}/api/sms/webhooks/${route.adapter}` : undefined,
    });
  } catch (error) {
    result = { status: 'failed', error: error.message };
  }

  const nextStatus = result.status === 'sent' ? 'sent' : 'failed';
  const attempts = (message.attempts || 0) + 1;
  const retryable = nextStatus === 'failed' && attempts < MAX_ATTEMPTS && !/invalid|reject|credit/i.test(String(result.error || ''));
  await prisma.$executeRaw`
    UPDATE sms_messages SET status = ${retryable ? 'queued' : nextStatus},
      "providerMessageId" = ${result.providerMessageId || null}, "sentAt" = ${nextStatus === 'sent' ? new Date().toISOString() : null}::timestamp,
      "scheduledAt" = ${retryable ? new Date(Date.now() + attempts * 60_000).toISOString() : null}::timestamp,
      "lastError" = ${result.error ? String(result.error).slice(0, 500) : null}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${message.id}`;
}

// Worker entry — picks due queued/scheduled messages with row locks.
export async function dispatchDueSms({ limit = 50 } = {}) {
  const claimed = await prisma.$transaction(async (tx) => {
    return tx.$queryRaw`
      SELECT id, "tenantId", "branchId", "toPhone", body, status, "scheduledAt", segments, encoding,
        source, "templateId", "campaignId", "customerId", "createdBy", attempts
      FROM sms_messages
      WHERE (status = 'queued' OR (status = 'scheduled' AND "scheduledAt" <= CURRENT_TIMESTAMP))
        AND ("scheduledAt" IS NULL OR "scheduledAt" <= CURRENT_TIMESTAMP)
      ORDER BY "createdAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED`;
  });
  for (const message of claimed) {
    try {
      await dispatchMessage(message);
    } catch (error) {
      console.error(`SMS dispatch failed for ${message.id}:`, error.message);
      await markFailed(message.id, error.message).catch(() => {});
    }
  }
  return { dispatched: claimed.length };
}

// Poll providers that support status queries for messages stuck in 'sent'.
export async function pollSmsDeliveryStatuses({ limit = 50, olderThanSeconds = 30 } = {}) {
  const pending = await prisma.$queryRaw`
    SELECT m.id, m."providerMessageId", m."tenantId", p.adapter AS "adapterKey", p.credentials, p.config
    FROM sms_messages m JOIN sms_providers p ON p.id = m."providerId"
    WHERE m.status = 'sent' AND m."providerMessageId" IS NOT NULL
      AND m."updatedAt" < CURRENT_TIMESTAMP - (${olderThanSeconds} * INTERVAL '1 second')
    ORDER BY m."updatedAt" ASC LIMIT ${limit}`;
  let updated = 0;
  for (const message of pending) {
    try {
      const adapter = getSmsAdapter(message.adapterKey);
      const creds = decryptCredentials(message.credentials);
      const result = await adapter.fetchStatus({ providerMessageId: message.providerMessageId, credentials: creds, config: message.config || {} });
      if (!result || !result.status) continue;
      const status = result.status === 'delivered' ? 'delivered' : result.status === 'failed' ? 'failed' : result.status === 'undelivered' ? 'undelivered' : null;
      if (!status) continue;
      await prisma.$executeRaw`
        UPDATE sms_messages SET status = ${status},
          "deliveredAt" = ${status === 'delivered' ? new Date().toISOString() : null}::timestamp,
          "lastError" = ${result.error ? String(result.error).slice(0, 500) : null}, "updatedAt" = CURRENT_TIMESTAMP
        WHERE id = ${message.id} AND status = 'sent'`;
      updated += 1;
    } catch (error) {
      console.error(`SMS status poll failed for ${message.id}:`, error.message);
    }
  }
  return { checked: pending.length, updated };
}

// ---------- Delivery receipts (provider webhooks) ----------

export async function handleSmsDeliveryReceipt(providerKey, { body = {}, query = {}, headers = {}, url = '', rawBody = '' } = {}) {
  const providers = await prisma.$queryRaw`SELECT * FROM sms_providers WHERE adapter = ${providerKey} AND status = 'active'`;
  for (const provider of providers) {
    const adapter = getSmsAdapter(provider.adapter);
    const credentials = decryptCredentials(provider.credentials);
    // Optional shared-secret check: providers may append ?key=webhookSecret.
    if (provider.webhookSecret && query.key !== provider.webhookSecret) continue;
    const receipt = adapter.verifyWebhook({ body, query, headers, url, rawBody, credentials, config: provider.config || {} });
    if (!receipt || receipt.invalid) continue;
    const status = ['delivered', 'failed', 'undelivered', 'sent'].includes(receipt.status) ? receipt.status : null;
    if (!status) continue;
    const updated = await prisma.$executeRaw`
      UPDATE sms_messages SET status = ${status},
        "deliveredAt" = ${status === 'delivered' ? new Date().toISOString() : null}::timestamp,
        "lastError" = ${receipt.error ? String(receipt.error).slice(0, 500) : null}, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "providerId" = ${provider.id} AND "providerMessageId" = ${receipt.providerMessageId}
        AND status IN ('sent', 'queued', 'scheduled', 'sending')`;
    if (updated) return { matched: true, status };
  }
  return { matched: false };
}

// ---------- Templates ----------

export async function listSmsTemplates(tenantId, { category = null } = {}) {
  const rows = category
    ? await prisma.$queryRaw`SELECT * FROM sms_templates WHERE "tenantId" = ${tenantId} AND category = ${category} ORDER BY name`
    : await prisma.$queryRaw`SELECT * FROM sms_templates WHERE "tenantId" = ${tenantId} ORDER BY name`;
  return rows;
}

export async function createSmsTemplate({ tenantId, name, body, category = null, createdBy = null }) {
  const clean = String(name || '').trim();
  const text = String(body || '').trim();
  if (!clean) throw new Error('Template name is required.');
  if (!text) throw new Error('Template body is required.');
  const id = randomUUID();
  try {
    await prisma.$executeRaw`
      INSERT INTO sms_templates (id, "tenantId", name, body, category, "createdBy")
      VALUES (${id}, ${tenantId}, ${clean}, ${text}, ${category}, ${createdBy})`;
  } catch (error) {
    if (String(error?.code) === '23505') throw new Error('A template with this name already exists.');
    throw error;
  }
  return { id };
}

export async function updateSmsTemplate(tenantId, id, { name, body, category, isActive } = {}) {
  const existing = await prisma.$queryRaw`SELECT * FROM sms_templates WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  if (!existing.length) throw new Error('Template not found.');
  await prisma.$executeRaw`
    UPDATE sms_templates SET name = ${name !== undefined ? String(name).trim() : existing[0].name},
      body = ${body !== undefined ? String(body).trim() : existing[0].body},
      category = ${category !== undefined ? category : existing[0].category},
      "isActive" = ${isActive !== undefined ? Boolean(isActive) : existing[0].isActive},
      "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${id}`;
  return { id };
}

export async function deleteSmsTemplate(tenantId, id) {
  const result = await prisma.$executeRaw`DELETE FROM sms_templates WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  if (!result) throw new Error('Template not found.');
  return { id, deleted: true };
}

export async function previewSmsTemplate(tenantId, id, variables = {}) {
  const rows = await prisma.$queryRaw`SELECT * FROM sms_templates WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  if (!rows.length) throw new Error('Template not found.');
  const rendered = renderTemplate(rows[0].body, variables);
  return { body: rendered, ...estimateSms(rendered), template: rows[0] };
}

// ---------- Campaigns ----------

async function expandAudience(tx, tenantId, audience = {}) {
  const type = audience.type || 'phones';
  if (type === 'phones') {
    return (audience.phones || []).map((p) => ({ to: p, variables: audience.variables || {} }));
  }
  if (type === 'customer_ids' || type === 'all_customers') {
    const conditions = [Prisma.sql`"tenantId" = ${tenantId}`, Prisma.sql`status = 'active'`];
    if (type === 'customer_ids' && Array.isArray(audience.customerIds) && audience.customerIds.length) {
      conditions.push(Prisma.sql`id IN (${Prisma.join(audience.customerIds.map((id) => Prisma.sql`${String(id)}`))})`);
    }
    const customers = await tx.$queryRaw`
      SELECT id, name, phone FROM customers WHERE ${Prisma.join(conditions, ' AND ')}`;
    return customers.filter((c) => c.phone).map((c) => ({
      to: c.phone,
      variables: { name: c.name, customerName: c.name, phone: c.phone, ...(audience.variables || {}) },
      customerId: c.id,
    }));
  }
  throw new Error(`Unsupported campaign audience type: ${type}`);
}

export async function listSmsCampaigns(tenantId) {
  return prisma.$queryRaw`SELECT * FROM sms_campaigns WHERE "tenantId" = ${tenantId} ORDER BY "createdAt" DESC LIMIT 200`;
}

export async function getSmsCampaign(tenantId, id) {
  const campaigns = await prisma.$queryRaw`SELECT * FROM sms_campaigns WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  if (!campaigns.length) return null;
  const stats = await prisma.$queryRaw`
    SELECT status, COUNT(*)::int AS count, COALESCE(SUM("creditsCharged"),0)::float AS credits
    FROM sms_messages WHERE "campaignId" = ${id} GROUP BY status`;
  return { ...campaigns[0], stats };
}

export async function createSmsCampaign({ tenantId, branchId = null, name, templateId = null, body = null, audience = {}, scheduledAt = null, createdBy = null }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Campaign name is required.');
  if (!templateId && !String(body || '').trim()) throw new Error('A campaign needs a template or a message body.');
  const when = scheduledAt ? new Date(scheduledAt) : null;
  if (when && Number.isNaN(when.getTime())) throw new Error('scheduledAt is not a valid date.');
  const id = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO sms_campaigns (id, "tenantId", "branchId", name, "templateId", body, status, "scheduledAt", audience, "createdBy")
    VALUES (${id}, ${tenantId}, ${branchId}, ${clean}, ${templateId}, ${body ? String(body).trim() : null},
      ${when && when.getTime() > Date.now() ? 'scheduled' : 'draft'}, ${when ? when.toISOString() : null}::timestamp,
      ${JSON.stringify(audience || {})}::jsonb, ${createdBy})`;
  return { id };
}

// Launch (or schedule) a campaign: expand the audience into queued messages.
export async function launchSmsCampaign(tenantId, id, { scheduledAt = null } = {}) {
  const campaign = await prisma.$queryRaw`SELECT * FROM sms_campaigns WHERE id = ${id} AND "tenantId" = ${tenantId}`;
  if (!campaign.length) throw new Error('Campaign not found.');
  const c = campaign[0];
  if (!['draft', 'scheduled'].includes(c.status)) throw new Error(`Campaign cannot be launched from status "${c.status}".`);
  const recipients = await prisma.$transaction((tx) => expandAudience(tx, tenantId, c.audience || {}));
  if (!recipients.length) throw new Error('The campaign audience resolved to zero recipients.');
  const when = scheduledAt ? new Date(scheduledAt) : c.scheduledAt ? new Date(c.scheduledAt) : null;
  const status = when && when.getTime() > Date.now() ? 'scheduled' : 'queued';
  let queued = 0;
  for (const recipient of recipients) {
    try {
      await sendSms({
        tenantId, branchId: c.branchId, to: recipient.to, body: c.body || undefined,
        templateId: c.templateId, variables: recipient.variables || {},
        scheduledAt: when, source: 'campaign', customerId: recipient.customerId || null,
        campaignId: id, createdBy: c.createdBy,
      });
      queued += 1;
    } catch { /* invalid numbers are skipped, counted below */ }
  }
  if (!queued) throw new Error('No valid recipients could be queued.');
  await prisma.$executeRaw`
    UPDATE sms_campaigns SET status = ${status}, "scheduledAt" = ${when ? when.toISOString() : null}::timestamp,
      "sentCount" = ${queued}, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${id}`;
  return { id, queued, status };
}

export async function cancelSmsCampaign(tenantId, id) {
  const result = await prisma.$executeRaw`
    UPDATE sms_campaigns SET status = 'cancelled', "updatedAt" = CURRENT_TIMESTAMP
    WHERE id = ${id} AND "tenantId" = ${tenantId} AND status IN ('draft', 'scheduled')`;
  if (!result) throw new Error('Only draft or scheduled campaigns can be cancelled.');
  await prisma.$executeRaw`
    UPDATE sms_messages SET status = 'cancelled', "updatedAt" = CURRENT_TIMESTAMP
    WHERE "campaignId" = ${id} AND "tenantId" = ${tenantId} AND status IN ('queued', 'scheduled')`;
  return { id, status: 'cancelled' };
}

// ---------- Usage reporting ----------

export async function getSmsUsage(tenantId, { from = null, to = null } = {}) {
  const conditions = [Prisma.sql`"tenantId" = ${tenantId}`];
  if (from) conditions.push(Prisma.sql`"createdAt" >= ${new Date(from)}`);
  if (to) conditions.push(Prisma.sql`"createdAt" <= ${new Date(to)}`);
  const where = Prisma.join(conditions, ' AND ');
  const [totals, byDay, bySource, byStatus] = await Promise.all([
    prisma.$queryRaw`SELECT COUNT(*)::int AS messages, COALESCE(SUM(segments),0)::int AS segments, COALESCE(SUM("creditsCharged"),0)::float AS credits, COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered, COUNT(*) FILTER (WHERE status IN ('failed','undelivered'))::int AS failed FROM sms_messages WHERE ${where}`,
    prisma.$queryRaw`SELECT "createdAt"::date::text AS day, COUNT(*)::int AS messages, COALESCE(SUM(segments),0)::int AS segments, COALESCE(SUM("creditsCharged"),0)::float AS credits FROM sms_messages WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT 90`,
    prisma.$queryRaw`SELECT COALESCE(source,'api') AS source, COUNT(*)::int AS messages, COALESCE(SUM("creditsCharged"),0)::float AS credits FROM sms_messages WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM sms_messages WHERE ${where} GROUP BY status`,
  ]);
  return { totals: totals[0] || {}, byDay, bySource, byStatus };
}

// Provider admin helpers (used by platform routes).
export async function listSmsProviders({ includeSecrets = false } = {}) {
  const rows = await prisma.$queryRaw`SELECT * FROM sms_providers ORDER BY priority ASC, "createdAt" ASC`;
  return rows.map((p) => {
    const out = { ...p, hasCredentials: Boolean(p.credentials && Object.keys(p.credentials).length) };
    delete out.credentials;
    delete out.webhookSecret;
    if (includeSecrets) out.credentials = decryptCredentials(p.credentials);
    return out;
  });
}

export async function saveSmsProvider({ id = null, name, adapter, senderId = null, credentials = {}, config = {}, priority = 100, status = 'active', isDefault = false, webhookSecret = null, createdBy = null }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Provider name is required.');
  if (!getSmsAdapter(adapter)) throw new Error(`Unknown adapter: ${adapter}`);
  const enc = credentials && Object.keys(credentials).length ? encryptCredentials(credentials) : null;
  if (id) {
    await prisma.$executeRaw`
      UPDATE sms_providers SET name = ${cleanName}, adapter = ${adapter}, "senderId" = ${senderId},
        credentials = COALESCE(${enc ? JSON.stringify(enc) : null}::jsonb, credentials),
        config = ${JSON.stringify(config || {})}::jsonb, priority = ${Number(priority) || 100},
        status = ${status}, "isDefault" = ${Boolean(isDefault)},
        "webhookSecret" = COALESCE(${webhookSecret}, "webhookSecret"), "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${id}`;
    return { id };
  }
  const newId = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO sms_providers (id, name, adapter, "senderId", credentials, config, priority, status, "isDefault", "webhookSecret", "createdBy")
    VALUES (${newId}, ${cleanName}, ${adapter}, ${senderId}, ${enc ? JSON.stringify(enc) : null}::jsonb,
      ${JSON.stringify(config || {})}::jsonb, ${Number(priority) || 100}, ${status}, ${Boolean(isDefault)}, ${webhookSecret}, ${createdBy})`;
  return { id: newId };
}

export async function listSmsRoutes() {
  return prisma.$queryRaw`
    SELECT r.*, p.name AS "providerName", p.adapter AS "adapterKey"
    FROM sms_routes r JOIN sms_providers p ON p.id = r."providerId" ORDER BY r.priority ASC`;
}

export async function saveSmsRoute({ id = null, tenantId = null, name, priority = 100, matchSource = null, matchCountry = null, matchPrefix = null, providerId, senderId = null, active = true }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Route name is required.');
  const providers = await prisma.$queryRaw`SELECT id FROM sms_providers WHERE id = ${providerId}`;
  if (!providers.length) throw new Error('Select a valid SMS provider.');
  if (id) {
    await prisma.$executeRaw`
      UPDATE sms_routes SET name = ${clean}, priority = ${Number(priority) || 100},
        "matchSource" = ${matchSource || null}, "matchCountry" = ${String(matchCountry || '').toUpperCase() || null},
        "matchPrefix" = ${matchPrefix || null}, "providerId" = ${providerId}, "senderId" = ${senderId},
        active = ${Boolean(active)}, "tenantId" = ${tenantId || null}, "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${id}`;
    return { id };
  }
  const newId = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO sms_routes (id, "tenantId", name, priority, "matchSource", "matchCountry", "matchPrefix", "providerId", "senderId", active)
    VALUES (${newId}, ${tenantId || null}, ${clean}, ${Number(priority) || 100}, ${matchSource || null},
      ${String(matchCountry || '').toUpperCase() || null}, ${matchPrefix || null}, ${providerId}, ${senderId}, ${Boolean(active)})`;
  return { id: newId };
}

export async function deleteSmsRoute(id) {
  const result = await prisma.$executeRaw`DELETE FROM sms_routes WHERE id = ${id}`;
  if (!result) throw new Error('Route not found.');
  return { id, deleted: true };
}

export async function searchSmsMessages({ tenantId = null, status = null, q = null, page = 1, pageSize = 50 } = {}) {
  const conditions = [];
  if (tenantId) conditions.push(Prisma.sql`m."tenantId" = ${tenantId}`);
  if (status) conditions.push(Prisma.sql`m.status = ${status}`);
  if (q) conditions.push(Prisma.sql`(m."toPhone" ILIKE ${'%' + q + '%'} OR m.body ILIKE ${'%' + q + '%'} OR m."providerMessageId" ILIKE ${'%' + q + '%'})`);
  const where = conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.sql``;
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 200);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
  const [rows, totals] = await Promise.all([
    prisma.$queryRaw`SELECT m.*, t.name AS "tenantName" FROM sms_messages m LEFT JOIN tenants t ON t.id = m."tenantId" ${where} ORDER BY m."createdAt" DESC LIMIT ${size} OFFSET ${offset}`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM sms_messages m ${where}`,
  ]);
  return { messages: rows, total: totals[0]?.count || 0, page: Number(page) || 1, pageSize: size };
}

export async function platformSmsStats() {
  const [messages, credits, providers] = await Promise.all([
    prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM sms_messages GROUP BY status`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS tenants, COALESCE(SUM(balance),0)::float AS balance FROM sms_credit_accounts`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM sms_providers WHERE status = 'active'`,
  ]);
  return { messages: messages, credits: credits[0] || {}, activeProviders: providers[0]?.count || 0 };
}

export async function platformTenantSmsUsage(tenantId) {
  const [balance, usage] = await Promise.all([
    getSmsCreditBalance(tenantId),
    getSmsUsage(tenantId),
  ]);
  return { balance, usage };
}

export { TERMINAL_STATUSES };
export default {
  sendSms, sendBulkSms, listSmsMessages, getSmsMessage, cancelSmsMessage, retrySmsMessage,
  dispatchDueSms, pollSmsDeliveryStatuses, handleSmsDeliveryReceipt,
  listSmsTemplates, createSmsTemplate, updateSmsTemplate, deleteSmsTemplate, previewSmsTemplate,
  listSmsCampaigns, getSmsCampaign, createSmsCampaign, launchSmsCampaign, cancelSmsCampaign,
  getSmsCreditBalance, listSmsCreditLedger, grantSmsCredits, getSmsUsage,
  listSmsProviders, saveSmsProvider, listSmsRoutes, saveSmsRoute, deleteSmsRoute,
  platformSmsStats, platformTenantSmsUsage, searchSmsMessages, resolveSmsRoute, normalizePhone, estimateSms, renderTemplate,
};
