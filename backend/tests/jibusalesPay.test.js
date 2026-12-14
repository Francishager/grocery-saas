import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// ---------------------------------------------------------------------------
// In-memory Prisma mock — installed on globalThis BEFORE importing modules that
// pull in src/db.js, so the whole payment stack runs against this store and no
// real database is required.
// ---------------------------------------------------------------------------

process.env.PAYMENTS_CREDENTIALS_KEY = 'test-payments-credentials-key-0123456789abcdef';
process.env.BASE_URL = 'https://api.test';
process.env.NODE_ENV = 'test';

const tables = {
  accounts: [],
  journalEntries: [],
  journalLines: [],
  users: [],
  customers: [],
  tenants: [],
  merchantPaymentAccounts: [],
  paymentDevices: [],
  paymentInvoices: [],
  paymentTransactions: [],
  paymentEvents: [],
  paymentWebhookLogs: [],
  paymentWebhookEvents: [],
  paymentRefunds: [],
  paymentSettlements: [],
  receivablesAccountingConfig: [],
};

let idSeq = 0;
const nextId = (prefix) => `${prefix}_${(++idSeq).toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

function eq(a, b) {
  if (a == null || b == null) return a == b;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() === new Date(b).getTime();
  return a === b;
}

function matchValue(value, cond) {
  if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
    const ops = ['in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'equals', 'not', 'mode'];
    const isOperator = ops.some((op) => op in cond);
    if (!isOperator) return true; // relation filter — out of scope for the mock
    if ('equals' in cond && !eq(value, cond.equals)) return false;
    if ('in' in cond && !cond.in.some((v) => eq(value, v))) return false;
    if ('notIn' in cond && cond.notIn.some((v) => eq(value, v))) return false;
    if ('lt' in cond && !(value != null && value < cond.lt)) return false;
    if ('lte' in cond && !(value != null && value <= cond.lte)) return false;
    if ('gt' in cond && !(value != null && value > cond.gt)) return false;
    if ('gte' in cond && !(value != null && value >= cond.gte)) return false;
    if ('contains' in cond && !String(value ?? '').toLowerCase().includes(String(cond.contains).toLowerCase())) return false;
    if ('not' in cond && eq(value, cond.not)) return false;
    return true;
  }
  return eq(value, cond);
}

function matchWhere(row, where = {}) {
  for (const [key, cond] of Object.entries(where || {})) {
    if (key === 'OR') { if (!cond.some((c) => matchWhere(row, c))) return false; continue; }
    if (key === 'AND') { if (!cond.every((c) => matchWhere(row, c))) return false; continue; }
    if (key === 'NOT') { if (cond.some((c) => matchWhere(row, c))) return false; continue; }
    // Compound unique selectors like provider_providerEventId: { provider, providerEventId }
    if (key.includes('_') && cond && typeof cond === 'object' && !cond.equals && !('in' in cond) && !('contains' in cond)) {
      const parts = key.split('_');
      if (parts.every((p) => eq(row[p], cond[p]))) continue;
      return false;
    }
    if (!matchValue(row[key], cond)) return false;
  }
  return true;
}

function applyOrder(rows, orderBy) {
  const clauses = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
  if (!clauses.length) return rows;
  return [...rows].sort((a, b) => {
    for (const clause of clauses) {
      const [field, dir] = Object.entries(clause)[0];
      const av = a[field] instanceof Date ? a[field].getTime() : a[field];
      const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
      if (av == null && bv == null) continue;
      if (av == null) return dir === 'desc' ? 1 : -1;
      if (bv == null) return dir === 'desc' ? -1 : 1;
      if (av < bv) return dir === 'desc' ? 1 : -1;
      if (av > bv) return dir === 'desc' ? -1 : 1;
    }
    return 0;
  });
}

function paginate(rows, { skip = 0, take } = {}) {
  const sliced = rows.slice(skip);
  return take == null ? sliced : sliced.slice(0, take);
}

function sumField(rows, field) {
  return rows.reduce((acc, row) => acc + Number(row[field] || 0), 0);
}

function applyInclude(model, row, include) {
  if (!row || !include) return row;
  const out = { ...row };
  const m = model.replace(/ies$/, 'y').replace(/s$/, '');
  if (m === 'paymentInvoice') {
    if (include.customer) {
      out.customer = tables.customers.find((c) => c.id === row.customerId) || null;
    }
    if (include.intents) {
      const intents = applyOrder(
        tables.paymentTransactions.filter((t) => t.paymentInvoiceId === row.id),
        include.intents?.orderBy,
      );
      out.intents = include.intents?.take != null ? intents.slice(0, include.intents.take) : intents;
    }
    if (include._count) out._count = { intents: tables.paymentTransactions.filter((t) => t.paymentInvoiceId === row.id).length };
  }
  if (m === 'paymentTransaction') {
    if (include.account) out.account = tables.merchantPaymentAccounts.find((a) => a.id === row.accountId) || null;
    if (include.paymentInvoice) out.paymentInvoice = tables.paymentInvoices.find((i) => i.id === row.paymentInvoiceId) || null;
    if (include.refunds) out.refunds = tables.paymentRefunds.filter((r) => r.paymentId === row.id);
  }
  if (m === 'journalEntry' && include.lines) {
    out.lines = tables.journalLines.filter((l) => l.entryId === row.id);
  }
  if (m === 'account' && include._count) {
    out._count = { children: tables.accounts.filter((a) => a.parentId === row.id).length };
  }
  return out;
}

function findRows(model, { where, include, orderBy, skip, take } = {}) {
  let rows = tables[model].filter((row) => matchWhere(row, where));
  rows = applyOrder(rows, orderBy);
  rows = paginate(rows, { skip, take });
  return rows.map((row) => applyInclude(model, row, include));
}

const MODEL_DEFAULTS = {
  merchantPaymentAccounts: { methods: [], capabilities: {}, config: {}, isActive: true, status: 'pending', country: 'UG', currency: 'UGX' },
  paymentInvoices: { status: 'unpaid', metadata: {} },
  paymentTransactions: { status: 'CREATED', metadata: {}, pollAttempts: 0, railType: 'standard', country: 'UG', currency: 'UGX' },
  paymentEvents: {},
  paymentWebhookLogs: { signatureValid: false, processed: false },
  paymentWebhookEvents: { signatureValid: true, status: 'received' },
  paymentRefunds: { status: 'PENDING' },
  accounts: { isActive: true, balance: 0 },
  journalEntries: { status: 'posted' },
  journalLines: { debit: 0, credit: 0 },
  paymentDevices: { status: 'active', meta: {} },
  paymentSettlements: { status: 'reported' },
};

function createRow(model, data, { prefix = model } = {}) {
  const now = new Date();
  const row = {
    ...(MODEL_DEFAULTS[model] || {}),
    id: data.id || nextId(prefix),
    createdAt: now,
    updatedAt: now,
    ...data,
  };
  tables[model].push(row);
  return row;
}

function updateRow(model, row, data) {
  for (const [key, value] of Object.entries(data || {})) {
    if (value && typeof value === 'object' && !(value instanceof Date) && 'increment' in value) {
      row[key] = Number(row[key] || 0) + Number(value.increment);
    } else {
      row[key] = value;
    }
  }
  row.updatedAt = new Date();
  return row;
}

function uniqueViolation() {
  const err = new Error('Unique constraint failed');
  err.code = 'P2002';
  return err;
}

function buildModel(model, { compoundUnique = null } = {}) {
  return {
    create: async ({ data }) => {
      if (model === 'journalEntries') {
        const { lines, ...entryData } = data;
        const entry = createRow('journalEntries', entryData, { prefix: 'je' });
        for (const line of lines?.create || []) {
          tables.journalLines.push({ id: nextId('jl'), createdAt: new Date(), ...line, entryId: entry.id });
        }
        return applyInclude('journalEntry', entry, { lines: true });
      }
      if (model === 'paymentWebhookEvent' && compoundUnique) {
        const dup = tables.paymentWebhookEvents.find((r) => matchWhere(r, data[compoundUnique] ? { [compoundUnique]: data[compoundUnique] } : {}));
        if (dup) throw uniqueViolation();
      }
      return createRow(model, data);
    },
    findFirst: async ({ where, include, orderBy } = {}) => findRows(model, { where, include, orderBy })[0] || null,
    findUnique: async ({ where, include } = {}) => {
      let rows;
      if (compoundUnique && where?.[compoundUnique]) {
        rows = findRows(model, { where: where[compoundUnique], include });
      } else {
        rows = findRows(model, { where, include });
      }
      return rows[0] || null;
    },
    findMany: async ({ where, include, orderBy, skip, take } = {}) => findRows(model, { where, include, orderBy, skip, take }),
    update: async ({ where, data, include } = {}) => {
      let row;
      if (compoundUnique && where?.[compoundUnique]) {
        row = tables[model].find((r) => matchWhere(r, where[compoundUnique]));
      } else {
        row = tables[model].find((r) => matchWhere(r, where));
      }
      if (!row) throw new Error(`Record to update not found in ${model}`);
      updateRow(model, row, data);
      return applyInclude(model, row, include);
    },
    count: async ({ where } = {}) => tables[model].filter((r) => matchWhere(r, where)).length,
    aggregate: async ({ where, _count, _sum } = {}) => {
      const rows = tables[model].filter((r) => matchWhere(r, where));
      const out = {};
      if (_count) out._count = rows.length;
      if (_sum) {
        out._sum = {};
        for (const field of Object.keys(_sum)) out._sum[field] = sumField(rows, field);
      }
      return out;
    },
    groupBy: async ({ by = [], where, _count, _sum } = {}) => {
      const rows = tables[model].filter((r) => matchWhere(r, where));
      const groups = new Map();
      for (const row of rows) {
        const key = JSON.stringify(by.map((f) => row[f]));
        if (!groups.has(key)) {
          const entry = {};
          by.forEach((f) => { entry[f] = row[f]; });
          groups.set(key, entry);
        }
        const entry = groups.get(key);
        entry._count = (entry._count || 0) + 1;
        if (_sum) {
          entry._sum = entry._sum || {};
          for (const field of Object.keys(_sum)) entry._sum[field] = (entry._sum[field] || 0) + Number(row[field] || 0);
        }
      }
      return [...groups.values()];
    },
  };
}

const prismaMock = {
  account: buildModel('accounts'),
  journalEntry: buildModel('journalEntries'),
  journalLine: buildModel('journalLines'),
  user: buildModel('users'),
  customer: buildModel('customers'),
  tenant: buildModel('tenants'),
  merchantPaymentAccount: buildModel('merchantPaymentAccounts'),
  paymentDevice: buildModel('paymentDevices'),
  paymentInvoice: buildModel('paymentInvoices'),
  paymentTransaction: buildModel('paymentTransactions'),
  paymentEvent: buildModel('paymentEvents'),
  paymentWebhookLog: buildModel('paymentWebhookLogs'),
  paymentWebhookEvent: buildModel('paymentWebhookEvents', { compoundUnique: 'provider_providerEventId' }),
  paymentRefund: buildModel('paymentRefunds'),
  paymentSettlement: buildModel('paymentSettlements'),
  receivablesAccountingConfig: buildModel('receivablesAccountingConfig'),
  $queryRaw: async () => [{ id: 'locked' }],
  $executeRaw: async () => 0,
  $executeRawUnsafe: async () => 0,
  $transaction: async (fn) => fn(prismaMock),
};

globalThis.prisma = prismaMock;

const orchestrator = await import('../src/services/payments/orchestrator.js');
const { createPaymentInvoice, paymentInvoiceStatus, paymentInvoiceBalance } = await import('../src/services/payments/paymentInvoices.js');
const { buildPaymentLedgerLines } = await import('../src/services/payments/paymentAccounting.js');
const { encryptCredentials, decryptCredentials } = await import('../src/services/payments/credentialCrypto.js');
const { setMockPaymentStatus, resetMockAdapterState } = await import('../src/services/payments/adapters/mock.js');

const TENANT = 'tenant_pay_test';

function resetDb() {
  for (const key of Object.keys(tables)) tables[key].length = 0;
  resetMockAdapterState();
  tables.users.push({ id: 'user_owner', tenantId: TENANT, role: 'owner', email: 'owner@test.dev', createdAt: new Date(), updatedAt: new Date() });
}

async function seedMockAccount({ label = 'MoMo', methods = ['mobile_money', 'qr', 'card'] } = {}) {
  return orchestrator.createMerchantAccount({
    tenantId: TENANT,
    userId: 'user_owner',
    provider: 'mock',
    adapter: 'mock',
    label,
    country: 'UG',
    currency: 'UGX',
    credentials: {},
    methods,
    status: 'active',
    config: { sandbox: true },
  });
}

// ---------------------------------------------------------------------------
// Pure unit coverage
// ---------------------------------------------------------------------------

test('payment invoice status follows unpaid → partially_paid → paid → overpaid', () => {
  assert.equal(paymentInvoiceStatus({ totalAmount: 1000, amountPaid: 0 }), 'unpaid');
  assert.equal(paymentInvoiceStatus({ totalAmount: 1000, amountPaid: 400 }), 'partially_paid');
  assert.equal(paymentInvoiceStatus({ totalAmount: 1000, amountPaid: 1000 }), 'paid');
  assert.equal(paymentInvoiceStatus({ totalAmount: 1000, amountPaid: 1200 }), 'overpaid');
  assert.equal(paymentInvoiceBalance(1000, 400), 600);
});

test('payment ledger lines are always balanced double-entry', () => {
  const withFee = buildPaymentLedgerLines({
    clearingAccountId: 'a_clear', feeExpenseAccountId: 'a_fee', creditAccountId: 'a_rev',
    grossAmount: 1000, feeAmount: 30,
  });
  const debit = withFee.lines.reduce((s, l) => s + l.debit, 0);
  const credit = withFee.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(debit, credit);
  assert.equal(debit, 1000);
  assert.equal(withFee.net, 970);

  const noFee = buildPaymentLedgerLines({
    clearingAccountId: 'a_clear', feeExpenseAccountId: 'a_fee', creditAccountId: 'a_rev',
    grossAmount: 500, feeAmount: 0,
  });
  assert.equal(noFee.lines.length, 2);
  assert.equal(noFee.lines.reduce((s, l) => s + l.debit, 0), noFee.lines.reduce((s, l) => s + l.credit, 0));

  assert.throws(() => buildPaymentLedgerLines({
    clearingAccountId: 'a', feeExpenseAccountId: 'b', creditAccountId: 'c',
    grossAmount: 100, feeAmount: 150,
  }), /cannot exceed/);
});

test('merchant credentials are encrypted at rest and never stored in plaintext', () => {
  const stored = encryptCredentials({ apiKey: 'super-secret-key', webhookKey: 'whsec' });
  assert.equal(stored.enc, 'aes-256-gcm');
  assert.ok(!JSON.stringify(stored).includes('super-secret-key'));
  assert.deepEqual(decryptCredentials(stored), { apiKey: 'super-secret-key', webhookKey: 'whsec' });
});

// ---------------------------------------------------------------------------
// Webhook idempotency, multi-rail settlement, dropped callbacks
// ---------------------------------------------------------------------------

test('duplicate provider webhook is idempotent: one transition, one ledger entry', async () => {
  resetDb();
  const account = await seedMockAccount();
  const invoice = await createPaymentInvoice({ tenantId: TENANT, totalAmount: 1000, currency: 'UGX', country: 'UG' });
  const { payment } = await orchestrator.initiatePayment({
    tenantId: TENANT, accountId: account.id, paymentInvoiceId: invoice.id,
    method: 'mobile_money', amount: 1000, msisdn: '0772000001',
  });

  const payload = { reference: payment.reference, providerPaymentId: payment.providerPaymentId, status: 'SUCCESSFUL' };
  const first = await orchestrator.applyProviderWebhook({ provider: 'mock', payload, headers: {} });
  const second = await orchestrator.applyProviderWebhook({ provider: 'mock', payload, headers: {} });
  const third = await orchestrator.applyProviderWebhook({ provider: 'mock', payload, headers: {} });

  assert.equal(first.accepted, true);
  assert.equal(first.applied, 1);
  assert.equal(second.accepted, true);
  assert.equal(second.applied, 0);
  assert.ok(second.duplicates >= 1);
  assert.equal(third.applied, 0);

  const settled = await prismaMock.paymentTransaction.findUnique({ where: { id: payment.id } });
  assert.equal(settled.status, 'SUCCESSFUL');
  const settledInvoice = await prismaMock.paymentInvoice.findUnique({ where: { id: invoice.id } });
  assert.equal(Number(settledInvoice.amountPaid), 1000);
  assert.equal(settledInvoice.status, 'paid');

  const journals = tables.journalEntries.filter((j) => j.sourceType === 'PAYMENT_INTENT' && j.sourceId === payment.id);
  assert.equal(journals.length, 1);
  const lines = tables.journalLines.filter((l) => l.entryId === journals[0].id);
  assert.equal(lines.reduce((s, l) => s + l.debit, 0), lines.reduce((s, l) => s + l.credit, 0));
});

test('one invoice settles across two payment rails (partial → paid)', async () => {
  resetDb();
  const momo = await seedMockAccount({ label: 'MoMo rail' });
  const qr = await seedMockAccount({ label: 'QR rail' });
  const invoice = await createPaymentInvoice({ tenantId: TENANT, totalAmount: 1000, currency: 'UGX', country: 'UG' });

  const first = await orchestrator.initiatePayment({
    tenantId: TENANT, accountId: momo.id, paymentInvoiceId: invoice.id,
    method: 'mobile_money', channel: 'ussd_push', amount: 400, msisdn: '0772000002',
  });
  await orchestrator.applyProviderWebhook({
    provider: 'mock',
    payload: { reference: first.payment.reference, providerPaymentId: first.payment.providerPaymentId, status: 'SUCCESSFUL' },
    headers: {},
  });

  let mid = await prismaMock.paymentInvoice.findUnique({ where: { id: invoice.id } });
  assert.equal(mid.status, 'partially_paid');
  assert.equal(Number(mid.amountPaid), 400);
  assert.equal(Number(mid.balanceDue), 600);

  const second = await orchestrator.initiatePayment({
    tenantId: TENANT, accountId: qr.id, paymentInvoiceId: invoice.id,
    method: 'qr', channel: 'qr', amount: 600, msisdn: '0772000002',
  });
  assert.ok(second.payment.qrPayload);
  await orchestrator.applyProviderWebhook({
    provider: 'mock',
    payload: { reference: second.payment.reference, providerPaymentId: second.payment.providerPaymentId, status: 'SUCCESSFUL' },
    headers: {},
  });

  const final = await prismaMock.paymentInvoice.findUnique({ where: { id: invoice.id } });
  assert.equal(final.status, 'paid');
  assert.equal(Number(final.amountPaid), 1000);
  assert.equal(Number(final.balanceDue), 0);
  assert.equal(tables.journalEntries.filter((j) => j.sourceType === 'PAYMENT_INTENT').length, 2);
});

test('dropped mobile callback still settles via provider status poll', async () => {
  resetDb();
  const account = await seedMockAccount();
  const invoice = await createPaymentInvoice({ tenantId: TENANT, totalAmount: 750, currency: 'UGX', country: 'UG' });
  const { payment } = await orchestrator.initiatePayment({
    tenantId: TENANT, accountId: account.id, paymentInvoiceId: invoice.id,
    method: 'mobile_money', amount: 750, msisdn: '0772000003',
    metadata: { mockOutcome: 'pending' },
  });
  assert.equal(payment.status, 'PENDING');

  // Simulate the gateway confirming later while the app/webhook was dropped.
  setMockPaymentStatus(payment.providerPaymentId, 'SUCCESSFUL');
  await prismaMock.paymentTransaction.update({ where: { id: payment.id }, data: { nextPollAt: null } });

  const poll = await orchestrator.pollDuePayments({ limit: 10 });
  assert.ok(poll.scanned >= 1);

  const settled = await prismaMock.paymentTransaction.findUnique({ where: { id: payment.id } });
  assert.equal(settled.status, 'SUCCESSFUL');
  const settledInvoice = await prismaMock.paymentInvoice.findUnique({ where: { id: invoice.id } });
  assert.equal(settledInvoice.status, 'paid');
});

test('SoftPOS callback is only a UI hint and never marks payment successful', async () => {
  resetDb();
  const account = await orchestrator.createMerchantAccount({
    tenantId: TENANT, userId: 'user_owner', provider: 'softpos', adapter: 'softpos',
    label: 'Bank tap', country: 'UG', currency: 'UGX',
    credentials: { merchantId: 'till-1' }, methods: ['card'], status: 'active',
    config: { appPackage: 'com.bank.softpos', appAction: 'com.jibusales.pay.COLLECT' },
  });
  const invoice = await createPaymentInvoice({ tenantId: TENANT, totalAmount: 500, currency: 'UGX', country: 'UG' });
  const { payment, softPosIntent, callbackToken } = await (async () => {
    const res = await orchestrator.initiatePayment({
      tenantId: TENANT, accountId: account.id, paymentInvoiceId: invoice.id,
      method: 'card', channel: 'softpos_intent', amount: 500,
    });
    return { payment: res.payment, softPosIntent: res.payment._softPosIntent, callbackToken: res.payment._callbackToken };
  })();

  assert.equal(payment.status, 'CUSTOMER_ACTION_REQUIRED', JSON.stringify({ status: payment.status, reason: payment.failureReason, err: payment._initiationError }));
  assert.equal(payment.railType, 'nfc_softpos_intent');
  assert.equal(softPosIntent.package_name, 'com.bank.softpos');
  assert.equal(softPosIntent.extras.client_reference, payment.reference);
  // The callback token is handed to the app once, but stripped from the
  // persisted intent metadata so it is not stored in the clear.
  assert.equal(softPosIntent.extras.callback_token, callbackToken);
  assert.equal(payment.metadata?.appIntent?.extras?.callback_token, undefined);

  const hint = await orchestrator.applyMobilePaymentCallback(payment.reference, {
    status: 'approved', callbackToken, raw: { on_device: 'approved' },
  });
  assert.equal(hint.accepted, true);
  assert.equal(hint.payment.status, 'PROCESSING');

  const stillOpen = await prismaMock.paymentInvoice.findUnique({ where: { id: invoice.id } });
  assert.equal(stillOpen.status, 'unpaid');
});

// ---------------------------------------------------------------------------
// Relworx webhook signature verification (HMAC over raw signed fields)
// ---------------------------------------------------------------------------

function signRelworx({ webhookUrl, timestamp, payload, key }) {
  const params = {
    customer_reference: payload.customer_reference,
    internal_reference: payload.internal_reference,
    status: payload.status,
  };
  const signedData = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .reduce((acc, [k, v]) => `${acc}${k}${v}`, `${webhookUrl}${timestamp}`);
  return crypto.createHmac('sha256', key).update(signedData).digest('hex');
}

test('relworx webhook: invalid HMAC rejected, valid HMAC settles exactly once', async () => {
  resetDb();
  const account = await orchestrator.createMerchantAccount({
    tenantId: TENANT, userId: 'user_owner', provider: 'relworx', adapter: 'relworx',
    label: 'MTN MoMo', country: 'UG', currency: 'UGX',
    credentials: { apiKey: 'rk_live', accountNo: 'ACC-1', webhookKey: 'whsec-relworx' },
    methods: ['mobile_money'], status: 'active',
  });
  const reference = 'JBP-RELWORX-TEST-1';
  const payment = await prismaMock.paymentTransaction.create({
    data: {
      tenantId: TENANT, accountId: account.id, reference,
      provider: 'relworx', adapter: 'relworx', method: 'mobile_money', channel: 'ussd_push',
      country: 'UG', currency: 'UGX', amount: 250000, status: 'PENDING', msisdn: '0772000004',
    },
  });

  const webhookUrl = 'https://api.test/api/payments/webhooks/relworx/tenants/tenant_pay_test';
  const payload = { customer_reference: reference, internal_reference: 'INT-9', status: 'completed' };
  const timestamp = String(Math.floor(Date.now() / 1000));

  const bad = await orchestrator.applyProviderWebhook({
    provider: 'relworx', payload, tenantIdHint: TENANT, webhookUrl,
    headers: { 'x-relworx-signature': `t=${timestamp},v=${'0'.repeat(64)}` },
  });
  assert.equal(bad.accepted, false);
  assert.equal(bad.reason, 'bad_signature');
  assert.equal((await prismaMock.paymentTransaction.findUnique({ where: { id: payment.id } })).status, 'PENDING');

  const goodSig = signRelworx({ webhookUrl, timestamp, payload, key: 'whsec-relworx' });
  const headers = { 'x-relworx-signature': `t=${timestamp},v=${goodSig}` };
  const good = await orchestrator.applyProviderWebhook({
    provider: 'relworx', payload, tenantIdHint: TENANT, webhookUrl, headers,
  });
  assert.equal(good.accepted, true, JSON.stringify(good));
  assert.equal(good.applied, 1);
  const settled = await prismaMock.paymentTransaction.findUnique({ where: { id: payment.id } });
  assert.equal(settled.status, 'SUCCESSFUL');
  assert.equal(settled.ledgerStatus, 'posted');
});
