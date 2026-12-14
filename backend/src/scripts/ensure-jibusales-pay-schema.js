import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS merchant_payment_accounts (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      provider TEXT NOT NULL,
      adapter TEXT NOT NULL,
      label TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'UG',
      currency TEXT NOT NULL DEFAULT 'UGX',
      "accountNo" TEXT,
      credentials JSONB NOT NULL DEFAULT '{}',
      methods JSONB NOT NULL DEFAULT '[]',
      capabilities JSONB NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
      "settlementAccount" TEXT,
      config JSONB NOT NULL DEFAULT '{}',
      "createdByUserId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS merchant_payment_accounts_tenant_provider_status_idx ON merchant_payment_accounts("tenantId", provider, status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS merchant_payment_accounts_tenant_country_idx ON merchant_payment_accounts("tenantId", country, currency)');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_devices (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      "accountId" TEXT REFERENCES merchant_payment_accounts(id) ON DELETE SET NULL,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      "deviceRef" TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      meta JSONB NOT NULL DEFAULT '{}',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_devices_tenant_branch_status_idx ON payment_devices("tenantId", "branchId", status)');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_invoices (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      "customerId" TEXT REFERENCES customers(id) ON DELETE SET NULL,
      "invoiceNo" TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'UGX',
      country TEXT NOT NULL DEFAULT 'UG',
      "totalAmount" DECIMAL(18,4) NOT NULL,
      "amountPaid" DECIMAL(18,4) NOT NULL DEFAULT 0,
      "balanceDue" DECIMAL(18,4) NOT NULL,
      status TEXT NOT NULL DEFAULT 'unpaid',
      description TEXT,
      "saleId" TEXT,
      "sourceType" TEXT,
      "sourceId" TEXT,
      metadata JSONB NOT NULL DEFAULT '{}',
      "dueDate" TIMESTAMP(3),
      "issuedAt" TIMESTAMP(3),
      "paidAt" TIMESTAMP(3),
      "voidedAt" TIMESTAMP(3),
      "voidReason" TEXT,
      "createdByUserId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE ("tenantId", "invoiceNo")
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_invoices_tenant_status_created_idx ON payment_invoices("tenantId", status, "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_invoices_tenant_customer_idx ON payment_invoices("tenantId", "customerId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_invoices_branch_status_idx ON payment_invoices("branchId", status)');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      "accountId" TEXT REFERENCES merchant_payment_accounts(id) ON DELETE SET NULL,
      "deviceId" TEXT,
      "createdByUserId" TEXT,
      reference TEXT NOT NULL UNIQUE,
      "idempotencyKey" TEXT,
      provider TEXT NOT NULL,
      adapter TEXT NOT NULL,
      method TEXT NOT NULL,
      channel TEXT NOT NULL,
      "railType" TEXT NOT NULL DEFAULT 'standard',
      country TEXT NOT NULL DEFAULT 'UG',
      currency TEXT NOT NULL DEFAULT 'UGX',
      amount DECIMAL(18,4) NOT NULL,
      "feeAmount" DECIMAL(18,4),
      "settledGrossAmount" DECIMAL(18,4),
      "gatewayFeeAmount" DECIMAL(18,4),
      "netPayoutAmount" DECIMAL(18,4),
      status TEXT NOT NULL DEFAULT 'CREATED',
      msisdn TEXT,
      "customerName" TEXT,
      "customerPhone" TEXT,
      description TEXT,
      "saleId" TEXT,
      "invoiceId" TEXT,
      "paymentInvoiceId" TEXT REFERENCES payment_invoices(id) ON DELETE SET NULL,
      "customerId" TEXT,
      "providerPaymentId" TEXT,
      "providerRef" TEXT,
      "providerEventId" TEXT,
      "qrPayload" TEXT,
      "checkoutUrl" TEXT,
      "callbackTokenHash" TEXT,
      "nextPollAt" TIMESTAMP(3),
      "lastPolledAt" TIMESTAMP(3),
      "pollAttempts" INTEGER NOT NULL DEFAULT 0,
      "invoiceSettledAt" TIMESTAMP(3),
      "ledgerStatus" TEXT NOT NULL DEFAULT 'not_required',
      "ledgerEntryId" TEXT,
      "accountingError" TEXT,
      "expiresAt" TIMESTAMP(3),
      "failureReason" TEXT,
      metadata JSONB NOT NULL DEFAULT '{}',
      "completedAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS payment_transactions_tenant_idempotency_key ON payment_transactions("tenantId", "idempotencyKey")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_tenant_status_created_idx ON payment_transactions("tenantId", status, "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_tenant_provider_created_idx ON payment_transactions("tenantId", provider, "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_provider_payment_idx ON payment_transactions(provider, "providerPaymentId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_sale_idx ON payment_transactions("saleId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_payment_invoice_idx ON payment_transactions("tenantId", "paymentInvoiceId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_transactions_poll_idx ON payment_transactions(status, "nextPollAt")');

  const paymentTransactionColumns = [
    ['railType', 'TEXT NOT NULL DEFAULT \'standard\''],
    ['settledGrossAmount', 'DECIMAL(18,4)'],
    ['gatewayFeeAmount', 'DECIMAL(18,4)'],
    ['netPayoutAmount', 'DECIMAL(18,4)'],
    ['paymentInvoiceId', 'TEXT'],
    ['providerEventId', 'TEXT'],
    ['callbackTokenHash', 'TEXT'],
    ['nextPollAt', 'TIMESTAMP(3)'],
    ['lastPolledAt', 'TIMESTAMP(3)'],
    ['pollAttempts', 'INTEGER NOT NULL DEFAULT 0'],
    ['invoiceSettledAt', 'TIMESTAMP(3)'],
    ['ledgerStatus', 'TEXT NOT NULL DEFAULT \'not_required\''],
    ['ledgerEntryId', 'TEXT'],
    ['accountingError', 'TEXT'],
  ];
  for (const [column, definition] of paymentTransactionColumns) {
    await prisma.$executeRawUnsafe(`ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS "${column}" ${definition}`);
  }

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_events (
      id TEXT PRIMARY KEY,
      "paymentId" TEXT NOT NULL REFERENCES payment_transactions(id) ON DELETE CASCADE,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      "fromStatus" TEXT,
      "toStatus" TEXT,
      source TEXT NOT NULL,
      payload JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_events_payment_created_idx ON payment_events("paymentId", "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_events_tenant_created_idx ON payment_events("tenantId", "createdAt")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_webhook_logs (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      "tenantId" TEXT,
      "signatureValid" BOOLEAN NOT NULL DEFAULT FALSE,
      processed BOOLEAN NOT NULL DEFAULT FALSE,
      payload JSONB NOT NULL,
      error TEXT,
      "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_webhook_logs_provider_received_idx ON payment_webhook_logs(provider, "receivedAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_webhook_logs_tenant_received_idx ON payment_webhook_logs("tenantId", "receivedAt")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      "providerEventId" TEXT NOT NULL,
      "eventType" TEXT,
      "tenantId" TEXT,
      "paymentId" TEXT REFERENCES payment_transactions(id) ON DELETE SET NULL,
      "signatureValid" BOOLEAN NOT NULL DEFAULT TRUE,
      status TEXT NOT NULL DEFAULT 'received',
      "payloadHash" TEXT,
      payload JSONB,
      error TEXT,
      "processedAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (provider, "providerEventId")
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_webhook_events_tenant_created_idx ON payment_webhook_events("tenantId", "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_webhook_events_payment_created_idx ON payment_webhook_events("paymentId", "createdAt")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_refunds (
      id TEXT PRIMARY KEY,
      "paymentId" TEXT NOT NULL REFERENCES payment_transactions(id) ON DELETE CASCADE,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      amount DECIMAL(18,4) NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reason TEXT,
      "providerRefundId" TEXT,
      "createdByUserId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_refunds_tenant_status_created_idx ON payment_refunds("tenantId", status, "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_refunds_payment_idx ON payment_refunds("paymentId")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS payment_settlements (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      "settlementRef" TEXT NOT NULL UNIQUE,
      currency TEXT NOT NULL,
      "grossAmount" DECIMAL(18,4) NOT NULL,
      "feeAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
      "netAmount" DECIMAL(18,4) NOT NULL,
      "transactionCount" INTEGER NOT NULL DEFAULT 0,
      "periodStart" TIMESTAMP(3),
      "periodEnd" TIMESTAMP(3),
      status TEXT NOT NULL DEFAULT 'reported',
      raw JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS payment_settlements_tenant_provider_created_idx ON payment_settlements("tenantId", provider, "createdAt")');

  const permissionColumns = [
    'canViewPayments', 'canCreatePayments', 'canRefundPayments',
    'canManagePaymentAccounts', 'canViewPaymentDevices', 'canViewPaymentSettlements',
  ];
  for (const column of permissionColumns) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${column}" BOOLEAN NOT NULL DEFAULT FALSE`);
  }

  const features = [
    { name: 'jibusales_pay', displayName: 'JibuSales Pay', description: 'Accept customer payments via mobile money, cards, QR and terminals with a dedicated payment ledger and reconciliation.', module: 'payments', category: 'module' },
    { name: 'payments.mobile_money', displayName: 'Mobile Money Collections', description: 'Collect payments through MTN MoMo, Airtel Money and other mobile money providers.', module: 'payments', category: 'advanced' },
    { name: 'payments.cards', displayName: 'Card Acceptance', description: 'Accept Visa and Mastercard payments via terminals, SoftPOS or checkout links.', module: 'payments', category: 'advanced' },
    { name: 'payments.qr', displayName: 'QR Payments', description: 'Generate merchant-presented QR payment codes customers scan to pay.', module: 'payments', category: 'advanced' },
    { name: 'payments.terminals', displayName: 'Payment Terminals', description: 'Register and manage dedicated payment terminals and SoftPOS devices.', module: 'payments', category: 'advanced' },
    { name: 'payments.invoices', displayName: 'Payment Invoices & Split Rails', description: 'Create collectible payment invoices and settle them across multiple payment intents and rails.', module: 'payments', category: 'advanced' },
    { name: 'payments.softpos', displayName: 'SoftPOS App Bridge', description: 'Launch certified Android SoftPOS/bank apps for tap-on-phone card acceptance with secure callbacks.', module: 'payments', category: 'advanced' },
    { name: 'payments.settlements', displayName: 'Settlements & Reconciliation', description: 'Track provider settlements and reconcile them against payment records.', module: 'payments', category: 'advanced' },
  ];
  for (const feature of features) {
    await prisma.feature.upsert({
      where: { name: feature.name },
      create: { ...feature, isActive: true },
      update: { ...feature, module: feature.module, category: feature.category, isActive: true },
    });
  }

  console.log('JibuSales Pay schema, permissions and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare JibuSales Pay schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
