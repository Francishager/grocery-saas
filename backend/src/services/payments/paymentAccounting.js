import prisma from '../../db.js';

const MONEY_EPSILON = 0.0001;

const toMoney = (value, fallback = 0) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : fallback;
};

const money = (value) => Math.round(toMoney(value) * 10000) / 10000;

const isPostableAccount = (account) => Boolean(
  account?.isActive &&
  !account.parentId &&
  Number(account._count?.children || 0) === 0 &&
  String(account.subType || '').toLowerCase() !== 'category' &&
  !String(account.description || '').includes('cashAccount:')
);

function debitCreditTotals(lines) {
  return lines.reduce((acc, line) => {
    acc.debit += Number(line.debit || 0);
    acc.credit += Number(line.credit || 0);
    return acc;
  }, { debit: 0, credit: 0 });
}

// Pure balanced journal construction for a successful payment intent.
// DR Gateway Clearing (net) + DR Processing Fees (fee) = CR Revenue/AR (gross)
export function buildPaymentLedgerLines({ clearingAccountId, feeExpenseAccountId, creditAccountId, grossAmount, feeAmount = 0 }) {
  const gross = money(grossAmount);
  const fee = money(feeAmount);
  const net = money(gross - fee);
  if (!Number.isFinite(gross) || gross <= 0) throw new Error('Ledger gross amount must be positive');
  if (!Number.isFinite(fee) || fee < 0) throw new Error('Ledger fee amount cannot be negative');
  if (net < -MONEY_EPSILON) throw new Error('Gateway fee cannot exceed the settled gross amount');

  const lines = [
    { accountId: clearingAccountId, debit: net, credit: 0, description: 'Gateway clearing receivable' },
    { accountId: creditAccountId, debit: 0, credit: gross, description: 'Payment collection credit' },
  ];
  if (fee > MONEY_EPSILON) {
    lines.splice(1, 0, { accountId: feeExpenseAccountId, debit: fee, credit: 0, description: 'Payment processing fee' });
  }
  const totals = debitCreditTotals(lines);
  if (Math.abs(totals.debit - totals.credit) > 0.01) {
    throw new Error('Payment ledger lines are not balanced');
  }
  return { lines, gross, fee, net };
}

function accountMarker(key, providerLabel = '') {
  return `JibuSales Pay ${key}${providerLabel ? ` (${providerLabel})` : ''}`;
}

async function findManagedAccount(client, tenantId, marker) {
  return client.account.findFirst({
    where: { tenantId, description: { contains: marker } },
    include: { _count: { select: { children: true } } },
  });
}

async function ensureManagedAccount(client, {
  tenantId,
  key,
  name,
  type,
  subType,
  providerLabel = '',
  preferredAccountId = null,
}) {
  if (preferredAccountId) {
    const preferred = await client.account.findFirst({
      where: { id: preferredAccountId, tenantId, isActive: true },
      include: { _count: { select: { children: true } } },
    });
    if (isPostableAccount(preferred) && String(preferred.type).toLowerCase() === type) return preferred;
  }

  const marker = accountMarker(key, providerLabel);
  const existing = await findManagedAccount(client, tenantId, marker);
  if (existing) {
    if (!isPostableAccount(existing) || String(existing.type).toLowerCase() !== type) {
      throw Object.assign(new Error(`Payment accounting account "${existing.name}" is inactive or no longer postable.`), { statusCode: 409 });
    }
    return existing;
  }

  const accounts = await client.account.findMany({ where: { tenantId }, select: { code: true } });
  const usedCodes = new Set(accounts.map((account) => account.code));
  const baseCode = `JBP-${key.replace(/[^A-Z0-9]/gi, '').slice(0, 8).toUpperCase() || 'ACC'}`;
  let code = baseCode;
  let suffix = 1;
  while (usedCodes.has(code)) code = `${baseCode}-${suffix++}`;

  return client.account.create({
    data: {
      tenantId,
      code,
      name,
      type,
      subType,
      isActive: true,
      isSystemManaged: true,
      description: marker,
    },
    include: { _count: { select: { children: true } } },
  });
}

async function resolveJournalUserId(client, tenantId, preferredUserId = null) {
  if (preferredUserId) {
    const preferred = await client.user.findFirst({ where: { id: preferredUserId, tenantId } });
    if (preferred) return preferred.id;
  }
  const owner = await client.user.findFirst({
    where: { tenantId, role: { in: ['owner', 'admin', 'manager', 'accountant'] } },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (owner) return owner.id;
  const fallback = await client.user.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  return fallback?.id || null;
}

function normalBalanceDelta(account, debit, credit) {
  const debitNormal = ['asset', 'expense', 'expenses'].includes(String(account.type || '').toLowerCase());
  return debitNormal ? debit - credit : credit - debit;
}

async function markLedger(client, paymentId, data) {
  await client.paymentTransaction.update({ where: { id: paymentId }, data });
}

async function recordAccountingEvent(client, payment, { type = 'accounting', payload = {} }) {
  await client.paymentEvent.create({
    data: {
      paymentId: payment.id,
      tenantId: payment.tenantId,
      type,
      source: 'system',
      payload,
    },
  });
}

export async function postPaymentIntentJournal(client = prisma, {
  tenantId,
  branchId = null,
  userId = null,
  payment,
  providerLabel = null,
}) {
  if (!payment?.id || !tenantId) return { posted: false, reason: 'missing_payment' };
  if (payment.ledgerStatus === 'posted' && payment.ledgerEntryId) return { posted: false, duplicate: true, ledgerEntryId: payment.ledgerEntryId };

  const gross = money(payment.settledGrossAmount ?? payment.amount);
  const fee = money(payment.gatewayFeeAmount ?? payment.feeAmount ?? 0);
  const net = money(gross - fee);
  if (gross <= 0) {
    await markLedger(client, payment.id, { ledgerStatus: 'skipped', accountingError: null });
    return { posted: false, reason: 'non_positive_amount' };
  }

  try {
    const journalUserId = await resolveJournalUserId(client, tenantId, userId || payment.createdByUserId);
    if (!journalUserId) {
      await markLedger(client, payment.id, { ledgerStatus: 'skipped', accountingError: 'No tenant user available for journal entry' });
      return { posted: false, reason: 'no_journal_user' };
    }

    const receivablesConfig = await client.receivablesAccountingConfig.findUnique({ where: { tenantId } }).catch(() => null);
    // AR clearing only applies when receivables accounting is enabled — otherwise
    // the collection is revenue (the sale itself posted no AR recognition).
    const linkedToReceivable = Boolean(receivablesConfig?.isEnabled) && Boolean(payment.paymentInvoiceId || payment.saleId || payment.customerId || payment.invoiceId);
    const preferredCreditId = linkedToReceivable
      ? receivablesConfig?.receivableAccountId
      : receivablesConfig?.salesRevenueAccountId;
    const providerName = String(providerLabel || payment.provider || payment.adapter || 'payment provider').slice(0, 80);

    const clearingAccount = await ensureManagedAccount(client, {
      tenantId,
      key: 'gatewayClearing',
      name: `Gateway Clearing — ${providerName}`,
      type: 'asset',
      subType: 'current_asset',
      providerLabel: providerName,
    });
    const feeAccount = await ensureManagedAccount(client, {
      tenantId,
      key: 'processingFees',
      name: 'Payment Processing Fees',
      type: 'expense',
      subType: 'operating_expense',
      preferredAccountId: null,
    });
    const creditAccount = await ensureManagedAccount(client, {
      tenantId,
      key: linkedToReceivable ? 'receivableCollections' : 'collectionRevenue',
      name: linkedToReceivable ? 'Accounts Receivable — Payment Collections' : 'Payment Collection Revenue',
      type: linkedToReceivable ? 'asset' : 'revenue',
      subType: linkedToReceivable ? 'current_asset' : 'operating_revenue',
      preferredAccountId: preferredCreditId,
    });

    const { lines, gross: ledgerGross, fee: ledgerFee, net: ledgerNet } = buildPaymentLedgerLines({
      clearingAccountId: clearingAccount.id,
      feeExpenseAccountId: feeAccount.id,
      creditAccountId: creditAccount.id,
      grossAmount: gross,
      feeAmount: fee,
    });

    const existing = await client.journalEntry.findFirst({
      where: { tenantId, sourceType: 'PAYMENT_INTENT', sourceId: payment.id },
      include: { lines: true },
    });
    if (existing) {
      await markLedger(client, payment.id, { ledgerStatus: 'posted', ledgerEntryId: existing.id, accountingError: null });
      return { posted: false, duplicate: true, ledgerEntryId: existing.id };
    }

    const entry = await client.journalEntry.create({
      data: {
        tenantId,
        branchId: branchId || payment.branchId || null,
        userId: journalUserId,
        entryNo: `PAY-${String(payment.reference || payment.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)}`,
        date: payment.completedAt || new Date(),
        reference: payment.reference || payment.id,
        description: `JibuSales Pay collection ${payment.reference || payment.id} via ${providerName}`,
        currency: payment.currency || null,
        status: 'posted',
        sourceType: 'PAYMENT_INTENT',
        sourceId: payment.id,
        lines: {
          create: lines.map((line) => ({
            accountId: line.accountId,
            debit: line.debit,
            credit: line.credit,
            description: line.description,
          })),
        },
      },
      include: { lines: true },
    });

    const accountById = new Map([clearingAccount, feeAccount, creditAccount].map((account) => [account.id, account]));
    const deltas = new Map();
    for (const line of entry.lines) {
      const account = accountById.get(line.accountId);
      if (!account) continue;
      deltas.set(account.id, (deltas.get(account.id) || 0) + normalBalanceDelta(account, Number(line.debit || 0), Number(line.credit || 0)));
    }
    for (const [accountId, delta] of deltas) {
      if (Math.abs(delta) > MONEY_EPSILON) {
        await client.account.update({ where: { id: accountId }, data: { balance: { increment: delta } } });
      }
    }

    await markLedger(client, payment.id, {
      ledgerStatus: 'posted',
      ledgerEntryId: entry.id,
      accountingError: null,
      gatewayFeeAmount: ledgerFee,
      netPayoutAmount: ledgerNet,
      settledGrossAmount: ledgerGross,
    });
    await recordAccountingEvent(client, payment, {
      type: 'ledger_posted',
      payload: {
        ledgerEntryId: entry.id,
        grossAmount: ledgerGross,
        gatewayFeeAmount: ledgerFee,
        netPayoutAmount: ledgerNet,
        clearingAccountId: clearingAccount.id,
        feeExpenseAccountId: feeAccount.id,
        creditAccountId: creditAccount.id,
      },
    });
    return { posted: true, ledgerEntryId: entry.id, gross: ledgerGross, fee: ledgerFee, net: ledgerNet };
  } catch (error) {
    const message = String(error?.message || 'Payment ledger posting failed').slice(0, 500);
    await markLedger(client, payment.id, { ledgerStatus: 'failed', accountingError: message }).catch(() => {});
    await recordAccountingEvent(client, payment, { type: 'ledger_failed', payload: { error: message } }).catch(() => {});
    return { posted: false, error: message };
  }
}

export async function retryPaymentLedger({ tenantId = null, paymentId = null, limit = 50 } = {}) {
  const where = {
    ledgerStatus: { in: ['failed', 'pending'] },
    status: { in: ['SUCCESSFUL', 'SETTLED', 'PARTIALLY_REFUNDED'] },
    ...(tenantId ? { tenantId } : {}),
    ...(paymentId ? { id: paymentId } : {}),
  };
  const payments = await prisma.paymentTransaction.findMany({ where, orderBy: { updatedAt: 'asc' }, take: Math.min(200, Math.max(1, limit)) });
  const results = [];
  for (const payment of payments) {
    results.push(await postPaymentIntentJournal(prisma, { tenantId: payment.tenantId, payment }));
  }
  return { scanned: payments.length, results };
}
