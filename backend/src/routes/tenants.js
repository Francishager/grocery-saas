import { Router } from "express";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../db.js";
import { authenticateToken, requirePermission, requirePlatformAdmin, tenantAccountAccessPayload } from "../../middleware/auth.js";
import { tenantIdFromUser } from "../utils/branchAccess.js";
import { resolveInstallmentOptions, resolveSubscriptionCharge, calculateBillingReminder, calculateAnnualPartialPaymentReminderWindow, getSubscriptionReadOnlyWindow } from "../utils/subscriptionPricing.js";
import { buildBillingPaymentRequest, getBillingGatewaySummary, processTenantBillingPayment, getRelworxRequestStatus, normalizeRelworxStatus, verifyRelworxWebhookSignature } from "../services/paymentGateway.js";
import { invalidateFeatureCache } from "../../middleware/featureCheck.js";
import { getTenantUsageStats } from "../utils/usageLimits.js";
import { getTransactionQuota } from "../utils/transactionQuota.js";
import { getPesapalCallbackUrl, getPesapalTransactionStatus, normalizePesapalStatus, submitPesapalOrder } from "../services/pesapal.js";
import { extendSettledSubscriptionTerm, getSubscriptionPaymentProgress, normalizeSubscriptionPaymentAmount, PAYMENT_REQUEST_NOTE_PREFIX, refreshSubscriptionPaymentStatus, settleSubscriptionPaymentRequest, syncBillingWithdrawalStatus, syncPendingGatewayPayments, syncPesapalSubscriptionPayment, syncRelworxSubscriptionPayment } from "../utils/subscriptionPayments.js";

const router = Router();
const VALID_TENANT_STATUSES = new Set(["active", "suspended", "cancelled", "trial"]);

async function startPesapalSubscriptionPayment({ tenant, amount, currency, paymentMethod, phone, email, payerName, firstName, lastName, returnPath, recordedBy, invoice, customNotes }) {
  const merchantReference = `JS-${tenant.id.slice(0, 18)}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const normalizedAmount = normalizeSubscriptionPaymentAmount(amount);
  const attempt = await prisma.subscriptionPayment.create({
    data: {
      tenantId: tenant.id,
      amount: new Prisma.Decimal(normalizedAmount),
      currency,
      paymentMethod,
      provider: "pesapal",
      merchantReference,
      checkoutReturnPath: returnPath,
      payerName: payerName || null,
      payerPhone: phone || null,
      payerEmail: email || null,
      recordedById: recordedBy?.id || null,
      recordedByEmail: recordedBy?.email || null,
      status: "pending",
      notes: customNotes || (invoice ? `JIBUSALES_INVOICE:${JSON.stringify(invoice)}` : "Pesapal checkout initiated"),
    },
  });

  try {
    const order = await submitPesapalOrder({
      merchantReference,
      amount: normalizedAmount,
      currency,
      description: `JibuSales subscription for ${tenant.name}`,
      callbackUrl: getPesapalCallbackUrl(),
      phone,
      email,
      firstName,
      lastName,
    });
    const payment = await prisma.subscriptionPayment.update({
      where: { id: attempt.id },
      data: { gatewayTrackingId: order.trackingId, checkoutUrl: order.checkoutUrl },
    });
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: {
        billingPaymentMethod: paymentMethod,
        billingPaymentReference: merchantReference,
        paymentReminderStatus: tenant.status === 'suspended' && tenant.paymentReminderStatus === 'admin_suspended' ? 'admin_suspended' : 'due_soon',
        paymentReminderSentAt: new Date(),
      },
    });
    return payment;
  } catch (error) {
    await prisma.subscriptionPayment.update({ where: { id: attempt.id }, data: { status: "failed", failureReason: String(error?.message || "Pesapal order setup failed").slice(0, 500), notes: String(error?.message || "Pesapal order setup failed").slice(0, 2000) } });
    throw error;
  }
}

function withOwnerSummary(tenant) {
  const owner = tenant.users?.find((user) => user.role === "owner") || tenant.owner || null;
  const { owner: _owner, ...rest } = tenant;
  return {
    ...rest,
    planName: tenant.plan?.name || null,
    ownerName: owner ? `${owner.fname || ""} ${owner.lname || ""}`.trim() || owner.email : null,
    ownerEmail: owner?.email || null,
    subscriptionStart: tenant.subscriptionStart || null,
    subscriptionEnd: tenant.subscriptionEnd || null,
    trialEndsAt: tenant.trialEndsAt || null,
  };
}

function userSearch(search) {
  return [
    { fname: { contains: search, mode: "insensitive" } },
    { lname: { contains: search, mode: "insensitive" } },
    { email: { contains: search, mode: "insensitive" } },
  ];
}

// List tenants
router.get("/", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { status, search, page = 1, limit = 50 } = req.query;
    const where = {};
    if (status) {
      const normalizedStatus = String(status).trim().toLowerCase();
      if (!VALID_TENANT_STATUSES.has(normalizedStatus)) {
        return res.status(400).json({ error: "Invalid tenant status" });
      }
      where.status = normalizedStatus;
    }
    if (search) {
      const term = String(search);
      where.OR = [
        { name: { contains: term, mode: "insensitive" } },
        { slug: { contains: term, mode: "insensitive" } },
        { email: { contains: term, mode: "insensitive" } },
        { owner: { is: { OR: userSearch(term) } } },
        { users: { some: { role: "owner", OR: userSearch(term) } } },
      ];
    }

    const tenants = await prisma.tenant.findMany({
      where,
      include: {
        plan: true,
        owner: { select: { id: true, email: true, fname: true, lname: true, role: true } },
        users: { where: { role: "owner" }, select: { id: true, email: true, fname: true, lname: true, role: true }, take: 1 },
        _count: { select: { users: true, customers: true, suppliers: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit),
    });
    const total = await prisma.tenant.count({ where });
    res.json({ tenants: tenants.map(withOwnerSummary), total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    console.error("List tenants error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get single tenant
router.get("/me/billing-reminder", authenticateToken, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const businessTenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { plan: true },
    });

    if (!businessTenant) return res.status(404).json({ error: "Tenant not found" });
    const tenant = businessTenant.subscriptionBillingTenantId
      ? await prisma.tenant.findUnique({ where: { id: businessTenant.subscriptionBillingTenantId }, include: { plan: true } })
      : businessTenant;
    if (!tenant) return res.status(404).json({ error: "Shared subscription billing business not found" });

    await syncPendingGatewayPayments(prisma, { tenantId: tenant.id });

    const reminder = calculateBillingReminder({
      status: tenant.status,
      subscriptionEnd: tenant.subscriptionEnd,
      subscriptionStart: tenant.subscriptionStart,
      createdAt: tenant.createdAt,
      trialEndsAt: tenant.trialEndsAt,
      gracePeriodDays: tenant.gracePeriodDays,
      reminderDaysBeforeDue: tenant.reminderDaysBeforeDue,
    });

    const paymentProgress = await getSubscriptionPaymentProgress(prisma, tenant.id);
    const charge = resolveSubscriptionCharge(tenant.plan || {}, tenant);
    const partialReminderWindow = calculateAnnualPartialPaymentReminderWindow();
    const isAnnualPartialPayment = charge.billingCycle === 'yearly' && Boolean(paymentProgress?.progress.isPartiallyPaid);
    const amountDue = paymentProgress?.progress.remainingAmount ?? charge.total;
    const payments = await prisma.subscriptionPayment.findMany({
      where: { tenantId: tenant.id },
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      select: { id: true, amount: true, currency: true, paymentMethod: true, reference: true, merchantReference: true, status: true, provider: true, paidAt: true, createdAt: true, notes: true, refunds: { select: { id: true, amount: true, reason: true, refundedAt: true } } },
    });
    const paymentRequests = await prisma.subscriptionPaymentRequest.findMany({
      where: { tenantId: tenant.id },
      orderBy: [{ createdAt: 'desc' }],
      take: 25,
      select: { id: true, amount: true, currency: true, description: true, status: true, paidAt: true, createdAt: true },
    });
    const installmentOptions = resolveInstallmentOptions(tenant.plan || {});
    const readOnlyWindow = getSubscriptionReadOnlyWindow(tenant);
    const accessMode = tenant.status === 'suspended' ? 'suspended' : (Number(paymentProgress?.progress.remainingAmount || 0) > 0.01 && readOnlyWindow?.active ? 'read_only' : 'full');

    res.json({
      tenantId: businessTenant.id,
      name: businessTenant.name,
      billingShared: tenant.id !== businessTenant.id,
      billingBusinessName: tenant.id !== businessTenant.id ? tenant.name : null,
      currency: resolveSubscriptionCharge(tenant.plan || {}, tenant).currency,
      planName: businessTenant.plan?.name || tenant.plan?.name || 'Subscription',
      billingCycle: charge.billingCycle,
      isAnnualPartialPayment,
      isAnnualPartialReminderWindow: isAnnualPartialPayment && partialReminderWindow.isInWindow,
      partialPaymentReminderCycleKey: isAnnualPartialPayment ? partialReminderWindow.cycleKey : null,
      chargeMode: charge.chargeMode,
      planPrice: charge.planCharge,
      serviceFee: charge.serviceFee,
      staticIpFee: charge.includedStaticIpFee,
      periodTotal: paymentProgress?.hasOutstandingBalance ? paymentProgress.periodTotal : charge.total,
      currentPeriodRemainder: paymentProgress?.hasOutstandingBalance
        ? paymentProgress.progress.remainingAmount
        : charge.total,
      amountDue,
      subscriptionAmount: paymentProgress?.progress.amountDue ?? amountDue,
      paidToDate: paymentProgress?.progress.paidAmount ?? 0,
      isPartiallyPaid: paymentProgress?.progress.isPartiallyPaid ?? false,
      subscriptionEnd: tenant.subscriptionEnd,
      trialEndsAt: tenant.trialEndsAt,
      gracePeriodDays: tenant.gracePeriodDays ?? 0,
      readOnlyPeriodDays: tenant.readOnlyPeriodDays ?? 7,
      reminderDaysBeforeDue: tenant.reminderDaysBeforeDue ?? 10,
      billingReference: tenant.billingPaymentReference,
      payments: payments.map((payment) => {
        let invoice = null;
        if (payment.notes?.startsWith('JIBUSALES_INVOICE:')) {
          try { invoice = JSON.parse(payment.notes.slice('JIBUSALES_INVOICE:'.length)); } catch { /* keep legacy payment visible */ }
        }
        return { ...payment, amount: Number(payment.amount), invoice };
      }),
      paymentStatus: paymentProgress?.progress.isPaid ? 'paid' : paymentProgress?.progress.isPartiallyPaid ? 'partial' : tenant.paymentReminderStatus === 'grace_period' ? 'grace_period' : 'due_soon',
      accessMode,
      readOnlyUntil: readOnlyWindow?.endsAt || null,
      installmentOptions,
      paymentRequests: paymentRequests.map(request => ({ ...request, amount: Number(request.amount) })),
      ...reminder,
    });
  } catch (err) {
    console.error("Billing reminder check error:", err);
    res.status(500).json({ error: "Failed to load billing reminder" });
  }
});

router.get("/me/billing-reminder/status", authenticateToken, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const businessTenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        subscriptionBillingTenantId: true,
        billingPaymentReference: true,
        paymentReminderStatus: true,
      },
    });

    if (!businessTenant) return res.status(404).json({ error: "Tenant not found" });
    const billingTenantId = businessTenant.subscriptionBillingTenantId || businessTenant.id;
    const tenant = businessTenant.subscriptionBillingTenantId
      ? await prisma.tenant.findUnique({ where: { id: billingTenantId }, select: { id: true, billingPaymentReference: true, paymentReminderStatus: true } })
      : businessTenant;
    if (!tenant) return res.status(404).json({ error: "Shared subscription billing business not found" });

    const reference = String(req.query.reference || tenant.billingPaymentReference || "");
    let payment = reference ? await prisma.subscriptionPayment.findFirst({ where: { tenantId: billingTenantId, merchantReference: reference } }) : null;
    if (req.query.reference && !payment) return res.status(404).json({ error: "Subscription payment attempt not found" });
    if (payment?.provider === "pesapal" && payment.gatewayTrackingId && !["completed", "failed", "reversed"].includes(payment.status)) {
      try {
        const gatewayStatus = await getPesapalTransactionStatus(payment.gatewayTrackingId);
        payment = await syncPesapalSubscriptionPayment(prisma, payment, gatewayStatus);
      } catch (error) {
        console.warn("Pesapal billing status refresh failed:", error.message);
      }
    }
    if (payment?.provider === "relworx" && payment.gatewayTrackingId && !["completed", "failed", "reversed", "cancelled"].includes(payment.status)) {
      try {
        const providerStatus = await getRelworxRequestStatus(payment.gatewayTrackingId);
        payment = await syncRelworxSubscriptionPayment(prisma, payment, providerStatus);
      } catch (error) {
        console.warn("Relworx billing status refresh failed:", error.message);
      }
    }
    const status = payment?.status?.toUpperCase() || (tenant.paymentReminderStatus === "paid" ? "COMPLETED" : tenant.billingPaymentReference ? "PENDING" : "NOT_STARTED");

    res.json({
      status,
      payment: {
        status,
        reference: payment?.merchantReference || tenant.billingPaymentReference,
      },
    });
  } catch (err) {
    console.error("Billing reminder status check error:", err);
    res.status(500).json({ error: "Failed to check billing payment status" });
  }
});

router.post("/me/billing-reminder", authenticateToken, requirePermission("canPaySubscriptionInvoice"), async (req, res) => {
  try {
    let tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });
    const { networkProvider, phoneNumber, paymentMethod = "mobile_money", email } = req.body || {};
    const gateway = String(req.body?.gateway || process.env.BILLING_DEFAULT_PROVIDER || 'relworx').toLowerCase();
    const periodCount = Number(req.body?.periodCount ?? 1);

    let tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { plan: true },
    });

    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found" });
    }
    if (tenant.subscriptionBillingTenantId) {
      tenantId = tenant.subscriptionBillingTenantId;
      tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, include: { plan: true } });
      if (!tenant) return res.status(404).json({ error: "Shared subscription billing business not found" });
    }

    const charge = resolveSubscriptionCharge(tenant.plan || {}, tenant);
    const paymentProgress = await getSubscriptionPaymentProgress(prisma, tenant.id);
    const installmentOptions = resolveInstallmentOptions(tenant.plan || {});

    const paymentRequestId = String(req.body?.paymentRequestId || "").trim();
    let paymentRequest = null;
    if (paymentRequestId) {
      paymentRequest = await prisma.subscriptionPaymentRequest.findFirst({
        where: { id: paymentRequestId, tenantId: tenant.id },
      });
      if (!paymentRequest) return res.status(404).json({ error: "Payment request not found" });
      if (paymentRequest.status !== "pending") return res.status(409).json({ error: "This payment request is no longer pending" });
    } else if (String(tenant.status).toLowerCase() === 'trial') {
      return res.status(409).json({ error: "Subscription checkout is unavailable during a trial. Contact JibuSales to upgrade your plan.", code: "TRIAL_UPGRADE_REQUIRED" });
    }

    let amountDue;
    let chargeAmount;
    let periodTotal = 0;
    let currentPeriodRemainder = 0;
    const paymentCurrency = paymentRequest ? (paymentRequest.currency || charge.currency) : charge.currency;
    let isPartialPayment = false;
    const paymentRequestPayload = paymentRequest ? {
      requestId: paymentRequest.id,
      description: paymentRequest.description || null,
      amount: Number(paymentRequest.amount),
      currency: paymentRequest.currency,
    } : null;

    if (paymentRequest) {
      amountDue = Number(paymentRequest.amount);
      chargeAmount = amountDue;
    } else {
      const maxPeriods = charge.billingCycle === 'yearly' ? 5 : 12;
      if (!Number.isInteger(periodCount) || periodCount < 1 || periodCount > maxPeriods) {
        return res.status(400).json({ error: `Choose between 1 and ${maxPeriods} ${charge.billingCycle === 'yearly' ? 'years' : 'months'}` });
      }
      if (paymentProgress?.hasOutstandingBalance && periodCount > 1) {
        return res.status(409).json({ error: "Pay the outstanding subscription balance before selecting additional periods", code: "SUBSCRIPTION_BALANCE_DUE" });
      }
      periodTotal = charge.total;
      currentPeriodRemainder = paymentProgress?.hasOutstandingBalance
        ? paymentProgress.progress.remainingAmount
        : periodTotal;
      if (currentPeriodRemainder <= 0) currentPeriodRemainder = periodTotal;
      amountDue = Math.max(0, currentPeriodRemainder) + (periodTotal * (periodCount - 1));
      if (amountDue <= 0) return res.status(409).json({ error: "The selected subscription period is already fully paid" });
      chargeAmount = amountDue;

      const customAmount = req.body?.amount;
      if (customAmount !== undefined && customAmount !== null && String(customAmount).trim() !== '') {
        let requestedAmount;
        try {
          requestedAmount = Number(normalizeSubscriptionPaymentAmount(customAmount));
        } catch (error) {
          return res.status(400).json({ error: error.message });
        }
        if (requestedAmount > amountDue + 0.001) {
          return res.status(400).json({ error: `Amount cannot exceed the ${amountDue.toFixed(2)} ${charge.currency} due` });
        }
        if (requestedAmount < amountDue - 0.001) {
          if (!installmentOptions.enabled) {
            return res.status(400).json({ error: "This plan does not allow installment payments. Pay the full amount due." });
          }
          if (installmentOptions.minInstallmentAmount > 0 && requestedAmount < installmentOptions.minInstallmentAmount - 0.001) {
            return res.status(400).json({ error: `Each installment must be at least ${installmentOptions.minInstallmentAmount} ${charge.currency}` });
          }
          isPartialPayment = true;
        }
        chargeAmount = requestedAmount;
      }
    }
    const provider = String(networkProvider).toUpperCase();

    if (String(gateway).toLowerCase() === "pesapal") {
      if (String(process.env.PESAPAL_CHECKOUT_ENABLED || "").toLowerCase() !== "true") {
        return res.status(400).json({ error: "Pesapal checkout is currently disabled. Please pay via mobile money." });
      }
      const method = String(paymentMethod).toLowerCase();
      if (!["mobile_money", "card"].includes(method)) return res.status(400).json({ error: "Pesapal supports mobile money and card checkout here" });
      const payerPhone = String(phoneNumber || req.user?.phone || "").trim();
      const payerEmail = String(email || req.user?.email || "").trim();
      if (!payerPhone || !payerEmail) return res.status(400).json({ error: "A phone number and email are both required for Pesapal checkout" });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) return res.status(400).json({ error: "Enter a valid payer email address" });
      if (payerPhone.replace(/\D/g, "").length < 7 || payerPhone.replace(/\D/g, "").length > 15) return res.status(400).json({ error: "Enter a valid payer phone number with country code" });
      const names = String(tenant.name || "Business").trim().split(/\s+/);
      const isBalanceOnlyPayment = Boolean(paymentProgress?.hasOutstandingBalance);
      const billedTotal = isBalanceOnlyPayment ? paymentProgress.periodTotal : amountDue;
      const invoice = paymentRequestPayload ? null : {
        planName: tenant.plan?.name || 'Subscription',
        periodCount: paymentProgress?.hasOutstandingBalance ? paymentProgress.periodCount : periodCount,
        periodUnit: charge.billingCycle,
        currency: charge.currency,
        invoiceKey: isBalanceOnlyPayment
          ? paymentProgress.invoiceKey || `subscription-${tenant.id}-${paymentProgress.periodStart.toISOString()}`
          : `subscription-${tenant.id}-${paymentProgress?.periodStart?.toISOString() || new Date().toISOString()}`,
        billedTotal,
        priorPaidAmount: isBalanceOnlyPayment && !paymentProgress.invoiceSnapshot ? paymentProgress.progress.paidAmount : Number(paymentProgress?.invoiceSnapshot?.priorPaidAmount || 0),
        lineItems: isBalanceOnlyPayment
          ? [{ description: 'Outstanding balance carried forward', quantity: 1, unitAmount: amountDue, amount: amountDue }]
          : [
          ...(charge.planCharge > 0 ? [{ description: `${tenant.plan?.name || 'Subscription'} plan (${periodCount} ${charge.billingCycle === 'yearly' ? 'year' : 'month'}${periodCount === 1 ? '' : charge.billingCycle === 'yearly' ? 's' : 's'})`, quantity: periodCount, unitAmount: charge.planCharge, amount: charge.planCharge * periodCount }] : []),
          ...(charge.serviceFee > 0 ? [{ description: 'Service fee', quantity: periodCount, unitAmount: charge.serviceFee, amount: charge.serviceFee * periodCount }] : []),
          ...(charge.includedStaticIpFee > 0 ? [{ description: 'Static IP service', quantity: periodCount, unitAmount: charge.includedStaticIpFee, amount: charge.includedStaticIpFee * periodCount }] : []),
          ...(currentPeriodRemainder < periodTotal ? [{ description: 'Previous payments applied', quantity: 1, unitAmount: -Math.min(periodTotal - currentPeriodRemainder, periodTotal), amount: -Math.min(periodTotal - currentPeriodRemainder, periodTotal) }] : []),
          ],
        total: amountDue,
        issuedAt: new Date().toISOString(),
      };
      const payment = await startPesapalSubscriptionPayment({
        tenant,
        amount: chargeAmount,
        currency: paymentCurrency,
        paymentMethod: method,
        phone: payerPhone,
        email: payerEmail,
        payerName: [req.user?.fname, req.user?.lname].filter(Boolean).join(" ") || tenant.name,
        firstName: names[0],
        lastName: names.slice(1).join(" ") || "Business",
        returnPath: "/tenant/settings",
        recordedBy: req.user,
        invoice,
        customNotes: paymentRequestPayload ? `${PAYMENT_REQUEST_NOTE_PREFIX}${JSON.stringify(paymentRequestPayload)}` : null,
      });
      return res.status(201).json({
        message: "Pesapal checkout is ready",
        status: "PENDING",
        amountDue,
        chargeAmount,
        isPartialPayment,
        paymentRequest: paymentRequestPayload ? { id: paymentRequest.id, amount: amountDue, currency: paymentCurrency } : null,
        checkoutUrl: payment.checkoutUrl,
        payment: { id: payment.id, reference: payment.merchantReference, status: payment.status, checkoutUrl: payment.checkoutUrl },
        gateway: { provider: "pesapal", mode: String(process.env.PESAPAL_ENV || "sandbox").toLowerCase() },
      });
    }

    if (String(gateway).toLowerCase() !== "relworx") return res.status(400).json({ error: "Mobile money is the available payment method" });
    if (!networkProvider || !phoneNumber) return res.status(400).json({ error: "Network provider and phone number are required for mobile money payment" });
    const gatewaySummary = getBillingGatewaySummary();
    if (!gatewaySummary.configured) {
      console.error("Mobile money gateway missing configuration:", gatewaySummary.missing.join(', '));
      return res.status(503).json({ error: "Mobile money payments are temporarily unavailable. Please contact JibuSales support." });
    }

    const invoice = paymentRequestPayload ? null : {
      planName: tenant.plan?.name || 'Subscription',
      periodCount: paymentProgress?.hasOutstandingBalance ? paymentProgress.periodCount : periodCount,
      periodUnit: charge.billingCycle,
      currency: charge.currency,
      invoiceKey: paymentProgress?.hasOutstandingBalance
        ? paymentProgress.invoiceKey || `subscription-${tenant.id}-${paymentProgress.periodStart.toISOString()}`
        : `subscription-${tenant.id}-${paymentProgress?.periodStart?.toISOString() || new Date().toISOString()}`,
      billedTotal: paymentProgress?.hasOutstandingBalance ? paymentProgress.periodTotal : amountDue,
      priorPaidAmount: paymentProgress?.hasOutstandingBalance && !paymentProgress.invoiceSnapshot ? paymentProgress.progress.paidAmount : Number(paymentProgress?.invoiceSnapshot?.priorPaidAmount || 0),
      total: amountDue,
      issuedAt: new Date().toISOString(),
    };

    const billingRequest = buildBillingPaymentRequest({
      amount: chargeAmount,
      msisdn: phoneNumber,
      networkProvider: provider,
      tenantId: tenant.id,
    });

    let paymentResult;
    try {
      paymentResult = await processTenantBillingPayment({
        amount: billingRequest.amount,
        msisdn: billingRequest.msisdn,
        networkProvider: billingRequest.networkProvider,
        tenantId: tenant.id,
        tenantName: tenant.name,
      });
    } catch (gatewayError) {
      await prisma.subscriptionPayment.create({
        data: {
          tenantId: tenant.id,
          amount: normalizeSubscriptionPaymentAmount(String(chargeAmount)),
          currency: String(paymentCurrency).toUpperCase(),
          paymentMethod: String(paymentMethod || 'mobile_money').toLowerCase(),
          provider: 'relworx',
          merchantReference: billingRequest.reference,
          payerPhone: phoneNumber,
          recordedById: req.user?.id || null,
          recordedByEmail: req.user?.email || null,
          status: 'failed',
          failureReason: String(gatewayError?.message || 'Mobile money payment request failed').slice(0, 500),
          notes: paymentRequestPayload
            ? `${PAYMENT_REQUEST_NOTE_PREFIX}${JSON.stringify(paymentRequestPayload)}`
            : `JIBUSALES_INVOICE:${JSON.stringify(invoice)}`,
        },
      }).catch(recordError => console.error('Failed payment record save error:', recordError));
      throw gatewayError;
    }
    const paymentStatus = normalizeRelworxStatus(paymentResult.status).toLowerCase();
    const merchantReference = String(paymentResult.reference || billingRequest.reference);
    const payment = await prisma.$transaction(async tx => {
      const receipt = await tx.subscriptionPayment.create({
        data: {
          tenantId: tenant.id,
          amount: normalizeSubscriptionPaymentAmount(String(paymentResult.amount ?? chargeAmount)),
          currency: String(paymentResult.currency || paymentCurrency).toUpperCase(),
          paymentMethod: String(paymentMethod || 'mobile_money').toLowerCase(),
          provider: paymentResult.provider || 'relworx',
          merchantReference,
          gatewayTrackingId: paymentResult.paymentId || null,
          payerPhone: paymentResult.msisdn || phoneNumber,
          recordedById: req.user?.id || null,
          recordedByEmail: req.user?.email || null,
          status: paymentStatus,
          ...(paymentStatus === 'completed' ? { paidAt: new Date() } : {}),
          notes: paymentRequestPayload
            ? `${PAYMENT_REQUEST_NOTE_PREFIX}${JSON.stringify(paymentRequestPayload)}`
            : `JIBUSALES_INVOICE:${JSON.stringify(invoice)}`,
        },
      });
      if (paymentStatus === 'completed') await settleSubscriptionPaymentRequest(tx, receipt);
      await tx.tenant.update({
        where: { id: tenantId },
        data: {
          billingPaymentMethod: paymentMethod || 'mobile_money',
          billingPaymentReference: merchantReference,
          paymentReminderStatus: paymentStatus === 'completed' ? 'paid' : 'due_soon',
          paymentReminderSentAt: new Date(),
        },
      });
      if (paymentStatus === 'completed') {
        await extendSettledSubscriptionTerm(tx, tenantId, new Date());
      }
      const progress = await refreshSubscriptionPaymentStatus(tx, tenantId, new Date());
      return { receipt, progress };
    });

    res.status(201).json({
      message: paymentResult.message || "Mobile money payment prompt confirmed",
      provider: paymentResult.networkProvider || provider,
      phoneNumber: paymentResult.msisdn || phoneNumber,
      status: paymentResult.status,
      amountDue,
      chargeAmount,
      isPartialPayment,
      paymentRequest: paymentRequestPayload ? { id: paymentRequest.id, amount: amountDue, currency: paymentCurrency } : null,
      paymentRecord: { id: payment.receipt.id, reference: merchantReference, status: payment.receipt.status },
      progress: payment.progress,
      payment: paymentResult,
      gateway: {
        configured: paymentResult.configured,
        mode: paymentResult.mode,
        provider: paymentResult.provider,
      },
    });
  } catch (err) {
    console.error("Billing reminder save error:", err);
    const message = err instanceof Error ? err.message : "Failed to save payment prompt";
    res.status(500).json({ error: message });
  }
});

async function processPesapalNotification(req, res, isIpn) {
  const payload = { ...(req.body || {}), ...(req.query || {}) };
  const trackingId = String(payload.OrderTrackingId || payload.orderTrackingId || "");
  const merchantReference = String(payload.OrderMerchantReference || payload.merchantReference || "");
  const payment = trackingId && merchantReference
    ? await prisma.subscriptionPayment.findFirst({ where: { provider: "pesapal", gatewayTrackingId: trackingId, merchantReference } })
    : null;
  if (!trackingId || !merchantReference) return res.status(400).json({ error: "Pesapal tracking ID and merchant reference are required" });
  if (!payment) {
    if (isIpn) return res.status(200).json({ orderNotificationType: payload.OrderNotificationType || "IPNCHANGE", orderTrackingId: trackingId, orderMerchantReference: merchantReference, status: 200 });
    const origin = process.env.FRONTEND_ORIGIN || process.env.FRONTEND_URL || "https://core.jibusales.app";
    return res.redirect(302, `${origin.replace(/\/$/, "")}/tenant/dashboard?billingError=payment_not_found`);
  }
  if (payment) {
    const gatewayStatus = await getPesapalTransactionStatus(trackingId);
    await syncPesapalSubscriptionPayment(prisma, payment, gatewayStatus);
  }
  if (isIpn) {
    return res.status(200).json({ orderNotificationType: payload.OrderNotificationType || "IPNCHANGE", orderTrackingId: trackingId, orderMerchantReference: merchantReference, status: 200 });
  }
  const origin = process.env.FRONTEND_ORIGIN || process.env.FRONTEND_URL || "https://core.jibusales.app";
  const returnPath = payment?.checkoutReturnPath === "/saas/subscriptions" ? "/saas/subscriptions" : payment?.checkoutReturnPath === "/tenant/settings" ? "/tenant/settings" : "/tenant/dashboard";
  return res.redirect(302, `${origin.replace(/\/$/, "")}${returnPath}?billingRef=${encodeURIComponent(merchantReference)}`);
}

router.get("/billing-reminder/pesapal/callback", async (req, res) => {
  try {
    return await processPesapalNotification(req, res, false);
  } catch (err) {
    console.error("Pesapal callback verification failed:", err);
    const origin = process.env.FRONTEND_ORIGIN || process.env.FRONTEND_URL || "https://core.jibusales.app";
    const paymentReference = String(req.query.OrderMerchantReference || req.query.merchantReference || "");
    const payment = paymentReference ? await prisma.subscriptionPayment.findUnique({ where: { merchantReference: paymentReference }, select: { checkoutReturnPath: true } }).catch(() => null) : null;
    const path = payment?.checkoutReturnPath === "/saas/subscriptions" ? "/saas/subscriptions" : payment?.checkoutReturnPath === "/tenant/settings" ? "/tenant/settings" : "/tenant/dashboard";
    return res.redirect(302, `${origin.replace(/\/$/, "")}${path}?billingError=verification&billingRef=${encodeURIComponent(paymentReference)}`);
  }
});

router.get("/billing-reminder/pesapal/ipn", async (req, res) => {
  try {
    return await processPesapalNotification(req, res, true);
  } catch (err) {
    console.error("Pesapal IPN verification failed:", err);
    return res.status(500).json({ status: 500, message: "IPN verification failed" });
  }
});

router.post("/billing-reminder/relworx/webhook", async (req, res) => {
  try {
    const payload = req.body || {};
    const signatureHeader = req.headers["x-relworx-signature"] || req.headers["relworx-signature"];
    const webhookUrl = process.env.RELWORX_WEBHOOK_URL || `${process.env.BASE_URL || 'http://localhost:3000'}/api/tenants/billing-reminder/relworx/webhook`;

    if (!verifyRelworxWebhookSignature(signatureHeader, payload, webhookUrl)) {
      return res.status(401).json({ error: "Invalid webhook signature" });
    }

    const reference = String(payload.customer_reference || '');

    if (!reference) {
      return res.status(400).json({ error: "Missing payment reference in webhook payload" });
    }

    const payment = await prisma.subscriptionPayment.findFirst({ where: { provider: 'relworx', merchantReference: reference } });
    if (!payment?.gatewayTrackingId) {
      const withdrawal = await prisma.billingWithdrawal.findUnique({ where: { reference } });
      if (withdrawal) {
        const customerReference = String(payload.customer_reference || '');
        if (customerReference && customerReference !== withdrawal.reference) {
          return res.status(200).json({ received: true, matched: false, reference });
        }
        const updatedWithdrawal = await syncBillingWithdrawalStatus(prisma, withdrawal);
        return res.status(200).json({ received: true, matched: true, kind: 'withdrawal', status: updatedWithdrawal?.status, reference });
      }
      return res.status(200).json({ received: true, matched: false, reference });
    }
    const verifiedStatus = await getRelworxRequestStatus(payment.gatewayTrackingId);
    const updated = await syncRelworxSubscriptionPayment(prisma, payment, verifiedStatus);
    return res.status(200).json({ received: true, matched: true, tenantId: updated?.tenantId, status: updated?.status, reference });
  } catch (err) {
    console.error("Relworx billing webhook error:", err);
    return res.status(500).json({ error: "Webhook processing failed" });
  }
});

router.get("/:id", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
      include: {
        plan: true,
        owner: { select: { id: true, email: true, fname: true, lname: true, role: true, isActive: true } },
        users: { select: { id: true, email: true, fname: true, lname: true, role: true, isActive: true } },
        _count: { select: { customers: true, suppliers: true, users: true } },
      },
    });
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    res.json(withOwnerSummary(tenant));
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Activate tenant
router.post("/:id/activate", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const existing = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!existing) return res.status(404).json({ error: "Tenant not found" });
    const tenant = await prisma.tenant.update({ where: { id: req.params.id }, data: { status: "active", paymentReminderStatus: null } });
    res.json({ message: "Tenant activated", tenant });
  } catch (err) {
    console.error("Activate tenant error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Suspend tenant
router.post("/:id/suspend", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const existing = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!existing) return res.status(404).json({ error: "Tenant not found" });
    const tenant = await prisma.tenant.update({ where: { id: req.params.id }, data: { status: "suspended", paymentReminderStatus: "admin_suspended" } });
    const blockPayload = tenantAccountAccessPayload(tenant, { role: "owner" });
    res.json({ message: blockPayload?.message || "Tenant suspended", code: blockPayload?.code, tenant });
  } catch (err) {
    console.error("Suspend tenant error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Update tenant plan (with subscription period)
router.put("/:id/plan", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { planId, subscriptionStart, subscriptionEnd, trialEndsAt } = req.body;
    if (!planId) return res.status(400).json({ error: "planId required" });

    const currentTenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true, subscriptionBillingSnapshot: true } });
    if (!currentTenant) return res.status(404).json({ error: "Tenant not found" });
    const plan = await prisma.plan.findUnique({ where: { id: planId } });
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (currentTenant.subscriptionBillingTenantId) {
      if (subscriptionStart !== undefined || subscriptionEnd !== undefined || trialEndsAt !== undefined) {
        return res.status(409).json({ error: "This business shares payment billing. Its plan can change independently, but subscription dates are controlled by the billing business." });
      }
      const snapshot = currentTenant.subscriptionBillingSnapshot && typeof currentTenant.subscriptionBillingSnapshot === 'object' && !Array.isArray(currentTenant.subscriptionBillingSnapshot)
        ? { ...currentTenant.subscriptionBillingSnapshot, planId }
        : undefined;
      const tenant = await prisma.tenant.update({
        where: { id: currentTenant.id },
        data: { planId, ...(snapshot ? { subscriptionBillingSnapshot: snapshot } : {}) },
        include: { plan: true },
      });
      invalidateFeatureCache(currentTenant.id);
      return res.json({ message: "Business plan updated independently. Shared payment billing is unchanged.", tenant });
    }

    // Build subscription data
    const data = { planId };

    // Set subscription start date — default to now if not provided
    const startDate = subscriptionStart ? new Date(subscriptionStart) : new Date();
    data.subscriptionStart = startDate;

    // Set subscription end date — explicit date wins, otherwise auto-calculate from billing cycle
    if (subscriptionEnd !== undefined && subscriptionEnd !== null && subscriptionEnd !== '') {
      data.subscriptionEnd = new Date(subscriptionEnd);
    } else {
      const endDate = new Date(startDate);
      if (plan.billingCycle === 'yearly') {
        endDate.setFullYear(endDate.getFullYear() + 1);
      } else {
        endDate.setMonth(endDate.getMonth() + 1);
      }
      data.subscriptionEnd = endDate;
    }

    // Set trial end date if provided
    if (trialEndsAt) {
      data.trialEndsAt = new Date(trialEndsAt);
    }

    const tenant = await prisma.tenant.update({
      where: { id: req.params.id },
      data,
      include: { plan: true },
    });
    invalidateFeatureCache(req.params.id);
    res.json({ message: "Plan updated", tenant });
  } catch (err) {
    if (err?.code === "P2025") return res.status(404).json({ error: "Tenant not found" });
    console.error("Update tenant plan error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Update tenant
router.put("/:id", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const data = { ...req.body };
    delete data.subscriptionBillingTenantId;
    delete data.subscriptionBillingSnapshot;
    if (data.status !== undefined) {
      const status = String(data.status).trim().toLowerCase();
      if (!VALID_TENANT_STATUSES.has(status)) {
        return res.status(400).json({ error: "Invalid tenant status" });
      }
      data.status = status;
      data.paymentReminderStatus = status === "suspended" ? "admin_suspended" : null;
      if (status === 'trial') {
        const existing = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { trialEndsAt: true } });
        if (!existing) return res.status(404).json({ error: "Tenant not found" });
        if (!existing.trialEndsAt || existing.trialEndsAt <= new Date()) return res.status(400).json({ error: "Set a future trial end date in subscription settings before enabling trial status" });
      }
    }
    const tenant = await prisma.tenant.update({ where: { id: req.params.id }, data });
    const blockPayload = tenantAccountAccessPayload(tenant, { role: "owner" });
    res.json({ message: blockPayload?.message || "Tenant updated", code: blockPayload?.code, tenant });
  } catch (err) {
    console.error("Update tenant error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get tenant usage limits
router.get("/:id/limits", authenticateToken, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const stats = await getTenantUsageStats(tenantId);
    if (!stats) return res.status(404).json({ error: "Tenant not found" });

    res.json(stats);
  } catch (err) {
    console.error("Get tenant limits error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Current transaction quota snapshot (rolling 30-day window + top-ups).
router.get("/usage/transactions", authenticateToken, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });
    const quota = await getTransactionQuota(tenantId);
    if (!quota) return res.status(404).json({ error: "Tenant not found" });
    res.json(quota);
  } catch (err) {
    console.error("Get transaction quota error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Purchase a transaction top-up. Creates a pending record; the SaaS admin
// activates it after confirming payment.
router.post("/usage/topups", authenticateToken, requirePermission("canEditSettings"), async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const units = Math.trunc(Number(req.body?.units));
    if (!Number.isFinite(units) || units < 1 || units > 1000) {
      return res.status(400).json({ error: "Units must be a whole number between 1 and 1000" });
    }

    const quota = await getTransactionQuota(tenantId);
    if (!quota) return res.status(404).json({ error: "Tenant not found" });
    if (quota.unlimited) {
      return res.status(400).json({ error: "Your plan has an unlimited transaction quota — no top-up needed." });
    }
    if (!quota.topUpUnitPrice || quota.topUpUnitPrice <= 0) {
      return res.status(400).json({ error: "Transaction top-ups are not available on your plan. Contact JibuSales Admin." });
    }

    const blocks = Math.ceil(units / quota.topUpUnitSize);
    const grantedUnits = blocks * quota.topUpUnitSize;
    const amount = Math.round(blocks * quota.topUpUnitPrice * 100) / 100;

    const topUp = await prisma.usageTopUp.create({
      data: {
        tenantId,
        units: grantedUnits,
        amount,
        currency: quota.currency || 'UGX',
        status: 'pending',
        purchasedById: req.user?.id || null,
        note: req.body?.note ? String(req.body.note).slice(0, 500) : null,
      },
    });
    res.status(201).json({
      topUp,
      amountDue: amount,
      currency: quota.currency || 'UGX',
      message: 'Top-up request created. It activates once JibuSales confirms your payment.',
    });
  } catch (err) {
    console.error("Create usage top-up error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// List the tenant's own top-up requests.
router.get("/usage/topups", authenticateToken, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });
    const topUps = await prisma.usageTopUp.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ topUps });
  } catch (err) {
    console.error("List usage top-ups error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
