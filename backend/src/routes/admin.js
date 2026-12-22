import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomBytes, randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../db.js";
import { authenticateToken, requirePlatformAdmin, tenantAccountAccessPayload } from "../../middleware/auth.js";
import { getTenantFeatures, invalidateFeatureCache } from "../../middleware/featureCheck.js";
import { sendMail } from "../../mailer.js";
import { auditLog } from "../utils/audit.js";
import { resolveSubscriptionCharge, calculateBillingReminder, calculateDefaultSubscriptionEndDate } from "../utils/subscriptionPricing.js";
import { getPesapalCallbackUrl, getPesapalIpnUrl, registerPesapalIpn, submitPesapalOrder } from "../services/pesapal.js";
import { cancelManualSubscriptionPayment, extendSettledSubscriptionTerm, getRefundableSubscriptionPaymentAmount, getSubscriptionPaymentProgress, normalizeSubscriptionPaymentAmount, recordSubscriptionPaymentRefund, refreshSubscriptionPaymentStatus, syncBillingWithdrawalStatus, syncPendingGatewayPayments } from "../utils/subscriptionPayments.js";
import { findRelworxPayoutByReference, getBillingGatewaySummary, getBillingPayoutGatewaySummary, getMobileMoneyWalletBalance, normalizeMsisdn, normalizeRelworxStatus, sendMobileMoneyPayment } from "../services/paymentGateway.js";
import { ensureTenantAccountingSetup } from "../services/tenantAccountingSetupService.js";
import { buildOwnerWelcomeEmail } from "../services/ownerWelcomeEmail.js";
import { PLATFORM_JOB_PRESETS, PLATFORM_PERMISSION_DEFINITIONS, canDelegatePlatformPermissions, sanitizePlatformPermissions } from "../utils/platformPermissions.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { getCountryPreset, listCountryPresets, resolveTenantLocale } from "../utils/countryPresets.js";

const router = Router();
const VALID_TENANT_STATUSES = new Set(["active", "suspended", "cancelled", "trial"]);
const ownerResetCodeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: req => `${req.user?.id || 'unknown'}:${req.params?.id || 'unknown'}`,
  policyName: 'owner-reset-code',
});
const billingWithdrawalLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: req => req.user?.id || 'unknown',
  policyName: 'platform-billing-withdrawal',
});

router.get("/country-presets", authenticateToken, requirePlatformAdmin, (req, res) => {
  res.json({ countries: listCountryPresets() });
});

router.get("/country-presets/:code", authenticateToken, requirePlatformAdmin, (req, res) => {
  const preset = getCountryPreset(req.params.code);
  if (!preset) return res.status(404).json({ error: "Unknown country code" });
  res.json({ country: req.params.code.toUpperCase(), ...preset });
});

router.post("/email/test", authenticateToken, requirePlatformAdmin, async (req, res) => {
  const recipient = String(req.user?.email || "").trim();
  if (!recipient) return res.status(400).json({ error: "The signed-in SaaS admin account has no email address." });
  try {
    await sendMail(
      recipient,
      "JibuSales email delivery test",
      "<p>Your configured JibuSales email transport successfully delivered this test message.</p>"
    );
    return res.json({ message: `Test email accepted for delivery to ${recipient}.` });
  } catch (error) {
    const detail = [error?.code, error?.responseCode, error?.message].filter(Boolean).join(" | ");
    console.error("SaaS admin email test failed:", detail || "Unknown email transport error");
    return res.status(502).json({ error: "Email test failed.", detail: detail || "Check backend mail transport logs." });
  }
});

router.post("/email/password-reset", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const admin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { id: true, email: true, fname: true } });
    if (!admin?.email) return res.status(400).json({ error: "Your SaaS admin account has no email address." });

    const otp = String(randomInt(100000, 1000000));
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.user.update({ where: { id: admin.id }, data: { otpCode: otp, otpExpires } });
    try {
      await sendMail(
        admin.email,
        "JibuSales admin password reset code",
        `<p>Hello ${admin.fname || "Admin"},</p><p>Your password reset code is <b>${otp}</b>.</p><p>This code expires in 15 minutes.</p>`
      );
    } catch (error) {
      await prisma.user.update({ where: { id: admin.id }, data: { otpCode: null, otpExpires: null } }).catch(() => {});
      throw error;
    }

    return res.json({ message: `Reset code sent to ${admin.email}.` });
  } catch (error) {
    const detail = [error?.code, error?.responseCode, error?.message].filter(Boolean).join(" | ");
    console.error("SaaS admin password reset email failed:", detail || "Unknown email transport error");
    return res.status(502).json({ error: "Password reset email could not be sent.", detail: detail || "Check the backend mail transport logs." });
  }
});


// Helper: generate 6-digit OTP
function generateOTP() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// Helper: generate temp password
function generateTempPassword(len = 12) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  let out = "";
  for (let i = 0; i < len; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

function splitName(name = "") {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return {
    fname: parts[0] || "",
    lname: parts.slice(1).join(" "),
  };
}

async function findProvisionedTenantForOwner({ slug, businessName, ownerEmail }) {
  if (!slug || !businessName || !ownerEmail) return null;
  const tenant = await prisma.tenant.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      trialEndsAt: true,
      owner: { select: { email: true, role: true, isActive: true } },
    },
  });
  const nameMatches = tenant?.name?.trim().toLowerCase() === String(businessName).trim().toLowerCase();
  const ownerMatches = tenant?.owner?.email?.trim().toLowerCase() === String(ownerEmail).trim().toLowerCase()
    && tenant.owner.role === 'owner'
    && tenant.owner.isActive;
  return nameMatches && ownerMatches ? tenant : null;
}

function alreadyProvisionedPayload(tenant, ownerEmail) {
  return {
    message: 'This business was already provisioned and linked to this owner. No duplicate was created.',
    tenantId: tenant.id,
    slug: tenant.slug,
    status: tenant.status,
    trialDays: null,
    trialEndsAt: tenant.trialEndsAt,
    ownerEmail,
    reusedOwnerAccount: true,
    alreadyProvisioned: true,
    emailSent: null,
    emailError: null,
  };
}

function frontendOrigin() {
  return process.env.FRONTEND_ORIGIN || "https://core.jibusales.app";
}

function subscriptionPayload(tenant) {
  const effectiveCharge = resolveSubscriptionCharge(tenant.plan || {}, tenant);

  return {
    id: tenant.id,
    status: tenant.status || "active",
    startDate: tenant.subscriptionStart || tenant.createdAt,
    endDate: tenant.subscriptionEnd || null,
    trialEndsAt: tenant.trialEndsAt || null,
    tenant: { id: tenant.id, name: tenant.name, status: tenant.status, subscriptionBillingTenantId: tenant.subscriptionBillingTenantId || null },
    customPrice: tenant.customPrice ?? null,
    customCurrency: tenant.customCurrency || null,
    customBillingCycle: tenant.customBillingCycle || null,
    monthlyServiceFee: tenant.monthlyServiceFee ?? 0,
    annualServiceFee: tenant.annualServiceFee ?? 0,
    staticIpFee: tenant.staticIpFee ?? 0,
    billingChargeMode: effectiveCharge.chargeMode,
    billingPaymentMethod: tenant.billingPaymentMethod || null,
    billingPaymentReference: tenant.billingPaymentReference || null,
    billingNotes: tenant.billingNotes || null,
    gracePeriodDays: tenant.gracePeriodDays ?? 0,
    readOnlyPeriodDays: tenant.readOnlyPeriodDays ?? 7,
    reminderDaysBeforeDue: tenant.reminderDaysBeforeDue ?? 10,
    price: effectiveCharge.price,
    currency: effectiveCharge.currency,
    billingCycle: effectiveCharge.billingCycle,
    plan: tenant.plan ? {
      id: tenant.plan.id,
      name: tenant.plan.name,
      price: tenant.plan.price,
      currency: tenant.plan.currency || "UGX",
      billingCycle: tenant.plan.billingCycle || "monthly",
      maxUsers: tenant.plan.maxUsers || 0,
      maxProducts: tenant.plan.maxProducts || 0,
    } : null,
  };
}

function normalizeTenantStatus(status) {
  if (status === undefined || status === null || status === "") return null;
  return String(status).trim().toLowerCase();
}

async function changeTenantStatus(req, res, forcedStatus = null) {
  try {
    const status = forcedStatus || normalizeTenantStatus(req.body?.status);
    if (!VALID_TENANT_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid tenant status" });
    }

    if (status === 'trial') {
      const existing = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { trialEndsAt: true } });
      if (!existing) return res.status(404).json({ error: "Tenant not found" });
      if (!existing.trialEndsAt || existing.trialEndsAt <= new Date()) {
        return res.status(400).json({ error: "Set a future trial end date in subscription settings before enabling trial status" });
      }
    }

    const tenant = await prisma.tenant.update({
      where: { id: req.params.id },
      data: { status, paymentReminderStatus: status === 'suspended' ? 'admin_suspended' : null },
      include: { plan: true },
    });
    invalidateFeatureCache(tenant.id);
    const linkedBilling = await prisma.tenant.findMany({ where: { subscriptionBillingTenantId: tenant.id }, select: { id: true } });
    linkedBilling.forEach(({ id }) => invalidateFeatureCache(id));
    const blockPayload = tenantAccountAccessPayload(tenant, { role: "owner" });

    res.json({
      message: blockPayload?.message || `Tenant status changed to ${status}`,
      code: blockPayload?.code,
      tenant,
      subscription: subscriptionPayload(tenant),
    });
  } catch (err) {
    if (err?.code === "P2025") return res.status(404).json({ error: "Tenant not found" });
    console.error("Change tenant status error:", err);
    res.status(500).json({ error: "Failed to update tenant status" });
  }
}

async function updateSubscription(req, res) {
  try {
    const {
      planId,
      status,
      subscriptionStart,
      subscriptionEnd,
      trialEndsAt,
      trialDays,
      price,
      billingCycle,
      customPrice,
      customBillingCycle,
      customCurrency,
      monthlyServiceFee,
      annualServiceFee,
      staticIpFee,
      billingChargeMode,
      billingPaymentMethod,
      billingPaymentReference,
      billingNotes,
      gracePeriodDays,
      readOnlyPeriodDays,
      reminderDaysBeforeDue,
      maxUsers,
      maxProducts,
      autoEnd,
    } = req.body;

    if (!planId && !status && subscriptionStart === undefined && subscriptionEnd === undefined && trialEndsAt === undefined && trialDays === undefined && price === undefined && billingCycle === undefined && customPrice === undefined && customBillingCycle === undefined && customCurrency === undefined && monthlyServiceFee === undefined && annualServiceFee === undefined && staticIpFee === undefined && billingChargeMode === undefined && billingPaymentMethod === undefined && billingPaymentReference === undefined && billingNotes === undefined && gracePeriodDays === undefined && readOnlyPeriodDays === undefined && reminderDaysBeforeDue === undefined && maxUsers === undefined && maxProducts === undefined && autoEnd === undefined) {
      return res.status(400).json({ error: "At least one subscription field is required" });
    }

    const tenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, include: { plan: true } });
    if (!tenant) return res.status(404).json({ error: "Subscription not found" });
    const targetPlanId = planId || tenant.planId;
    let plan;
    if (targetPlanId) {
      plan = await prisma.plan.findUnique({ where: { id: targetPlanId } });
      if (!plan) return res.status(404).json({ error: "Plan not found" });
    }

    if (tenant.subscriptionBillingTenantId) {
      const independentPlanOnly = Object.keys(req.body || {}).every(key => key === 'planId') && Boolean(planId);
      if (!independentPlanOnly) {
        return res.status(409).json({ error: "This business shares payment billing. Its plan can be changed independently; payment terms are managed by the billing business." });
      }
      const snapshot = tenant.subscriptionBillingSnapshot && typeof tenant.subscriptionBillingSnapshot === 'object' && !Array.isArray(tenant.subscriptionBillingSnapshot)
        ? { ...tenant.subscriptionBillingSnapshot, planId: targetPlanId }
        : undefined;
      const updatedTenant = await prisma.tenant.update({
        where: { id: tenant.id },
        data: { planId: targetPlanId, ...(snapshot ? { subscriptionBillingSnapshot: snapshot } : {}) },
        include: { plan: true },
      });
      invalidateFeatureCache(tenant.id);
      return res.json({ message: "Business plan updated independently. Shared payment billing is unchanged.", subscription: subscriptionPayload(updatedTenant) });
    }

    const normalizedStatus = normalizeTenantStatus(status);
    if (normalizedStatus && !VALID_TENANT_STATUSES.has(normalizedStatus)) {
      return res.status(400).json({ error: "Invalid subscription status" });
    }

    const data = {};
    const planUpdateData = {};

    if (targetPlanId) data.planId = targetPlanId;
    if (normalizedStatus) {
      data.status = normalizedStatus;
      data.paymentReminderStatus = normalizedStatus === 'suspended' ? 'admin_suspended' : null;
    }
    if (subscriptionStart !== undefined) data.subscriptionStart = subscriptionStart ? new Date(subscriptionStart) : null;
    if (subscriptionEnd !== undefined) data.subscriptionEnd = subscriptionEnd ? new Date(subscriptionEnd) : null;
    if (trialEndsAt !== undefined) data.trialEndsAt = trialEndsAt ? new Date(trialEndsAt) : null;

    if (trialDays !== undefined) {
      const days = Number(trialDays);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        return res.status(400).json({ error: "Trial duration must be between 1 and 3650 days" });
      }
      const trialStart = new Date();
      data.status = "trial";
      data.trialEndsAt = new Date(trialStart.getTime() + days * 24 * 60 * 60 * 1000);
    }
    if (data.status === 'trial') {
      const configuredTrialEnd = data.trialEndsAt ?? tenant.trialEndsAt;
      const parsedTrialEnd = configuredTrialEnd ? new Date(configuredTrialEnd) : null;
      if (!parsedTrialEnd || Number.isNaN(parsedTrialEnd.getTime()) || parsedTrialEnd <= new Date()) {
        return res.status(400).json({ error: "Set a future trial duration or trial end date before enabling trial status" });
      }
      if (data.trialEndsAt !== undefined) data.trialEndsAt = parsedTrialEnd;
    }

    if (price !== undefined) {
      const parsedPrice = price === '' || price === null ? null : Number(price);
      if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
        return res.status(400).json({ error: "Price must be a non-negative number" });
      }
      data.customPrice = parsedPrice;
    }

    if (billingCycle !== undefined) {
      if (billingCycle && !['monthly', 'yearly'].includes(String(billingCycle).toLowerCase())) {
        return res.status(400).json({ error: "Billing cycle must be monthly or yearly" });
      }
      planUpdateData.billingCycle = billingCycle ? String(billingCycle).toLowerCase() : undefined;
    }

    if (customPrice !== undefined) {
      const parsedCustomPrice = customPrice === '' || customPrice === null ? null : Number(customPrice);
      if (parsedCustomPrice !== null && (!Number.isFinite(parsedCustomPrice) || parsedCustomPrice < 0)) {
        return res.status(400).json({ error: "Custom price must be a non-negative number" });
      }
      data.customPrice = parsedCustomPrice;
    }

    if (customBillingCycle !== undefined) {
      if (customBillingCycle === '' || customBillingCycle === null) {
        data.customBillingCycle = null;
      } else if (!['monthly', 'yearly'].includes(String(customBillingCycle).toLowerCase())) {
        return res.status(400).json({ error: "Custom billing cycle must be monthly or yearly" });
      } else {
        data.customBillingCycle = String(customBillingCycle).toLowerCase();
      }
    }

    if (customCurrency !== undefined) {
      data.customCurrency = customCurrency ? String(customCurrency).toUpperCase() : null;
    }

    if (monthlyServiceFee !== undefined) {
      const parsedMonthlyServiceFee = monthlyServiceFee === '' || monthlyServiceFee === null ? 0 : Number(monthlyServiceFee);
      if (!Number.isFinite(parsedMonthlyServiceFee) || parsedMonthlyServiceFee < 0) {
        return res.status(400).json({ error: "Monthly service fee must be a non-negative number" });
      }
      data.monthlyServiceFee = parsedMonthlyServiceFee;
    }

    if (annualServiceFee !== undefined) {
      const parsedAnnualServiceFee = annualServiceFee === '' || annualServiceFee === null ? 0 : Number(annualServiceFee);
      if (!Number.isFinite(parsedAnnualServiceFee) || parsedAnnualServiceFee < 0) {
        return res.status(400).json({ error: "Annual service fee must be a non-negative number" });
      }
      data.annualServiceFee = parsedAnnualServiceFee;
    }

    if (staticIpFee !== undefined) {
      const parsedStaticIpFee = staticIpFee === '' || staticIpFee === null ? 0 : Number(staticIpFee);
      if (!Number.isFinite(parsedStaticIpFee) || parsedStaticIpFee < 0) {
        return res.status(400).json({ error: "Static IP fee must be a non-negative number" });
      }
      data.staticIpFee = parsedStaticIpFee;
    }

    if (billingChargeMode !== undefined) {
      const mode = String(billingChargeMode).trim().toLowerCase();
      if (!['plan', 'service', 'both'].includes(mode)) {
        return res.status(400).json({ error: 'Choose plan, services, or both for subscription billing' });
      }
      data.billingChargeMode = mode;
    }

    if (billingPaymentMethod !== undefined) {
      data.billingPaymentMethod = billingPaymentMethod ? String(billingPaymentMethod) : null;
    }

    if (billingPaymentReference !== undefined) {
      data.billingPaymentReference = billingPaymentReference ? String(billingPaymentReference) : null;
    }

    if (billingNotes !== undefined) {
      data.billingNotes = billingNotes ? String(billingNotes) : null;
    }

    if (gracePeriodDays !== undefined) {
      const parsedGracePeriodDays = gracePeriodDays === '' || gracePeriodDays === null ? 0 : Number(gracePeriodDays);
      if (!Number.isFinite(parsedGracePeriodDays) || parsedGracePeriodDays < 0) {
        return res.status(400).json({ error: "Grace period must be a non-negative number" });
      }
      data.gracePeriodDays = Math.floor(parsedGracePeriodDays);
    }

    if (readOnlyPeriodDays !== undefined) {
      const parsedReadOnlyDays = readOnlyPeriodDays === '' || readOnlyPeriodDays === null ? 7 : Number(readOnlyPeriodDays);
      if (!Number.isFinite(parsedReadOnlyDays) || parsedReadOnlyDays < 0) {
        return res.status(400).json({ error: "Read-only period must be a non-negative number" });
      }
      data.readOnlyPeriodDays = Math.floor(parsedReadOnlyDays);
    }

    if (reminderDaysBeforeDue !== undefined) {
      const parsedReminderDays = reminderDaysBeforeDue === '' || reminderDaysBeforeDue === null ? 10 : Number(reminderDaysBeforeDue);
      if (!Number.isFinite(parsedReminderDays) || parsedReminderDays < 0) {
        return res.status(400).json({ error: "Reminder days must be a non-negative number" });
      }
      data.reminderDaysBeforeDue = Math.floor(parsedReminderDays);
    }

    if (maxUsers !== undefined) {
      const parsedMaxUsers = Number(maxUsers);
      if (maxUsers === '' || maxUsers === null || Number.isNaN(parsedMaxUsers)) {
        return res.status(400).json({ error: "Max users must be a positive integer" });
      }
      if (!Number.isInteger(parsedMaxUsers) || parsedMaxUsers < 1) {
        return res.status(400).json({ error: "Max users must be a positive integer" });
      }
      planUpdateData.maxUsers = parsedMaxUsers;
    }

    if (maxProducts !== undefined) {
      const parsedMaxProducts = Number(maxProducts);
      if (maxProducts === '' || maxProducts === null || Number.isNaN(parsedMaxProducts)) {
        return res.status(400).json({ error: "Max products must be a positive integer" });
      }
      if (!Number.isInteger(parsedMaxProducts) || parsedMaxProducts < 1) {
        return res.status(400).json({ error: "Max products must be a positive integer" });
      }
      planUpdateData.maxProducts = parsedMaxProducts;
    }

    if (Object.keys(planUpdateData).length > 0 && targetPlanId) {
      await prisma.plan.update({ where: { id: targetPlanId }, data: planUpdateData });
    }

    const shouldAutoCalculateEndDate = (autoEnd === true || autoEnd === 'true') && subscriptionEnd === undefined;
    const subscriptionBillingCycle = data.customBillingCycle !== undefined ? data.customBillingCycle : tenant.customBillingCycle;
    if (targetPlanId && plan && shouldAutoCalculateEndDate) {
      const startDate = data.subscriptionStart || tenant.subscriptionStart || new Date();
      const autoEndDate = calculateDefaultSubscriptionEndDate({
        subscriptionStart: startDate,
        billingCycle: subscriptionBillingCycle || plan.billingCycle || tenant.plan?.billingCycle || 'monthly',
      });
      if (autoEndDate) data.subscriptionEnd = autoEndDate;
    } else if (targetPlanId && subscriptionStart !== undefined && subscriptionEnd === undefined && tenant.subscriptionEnd === null && plan) {
      const startDate = data.subscriptionStart || tenant.subscriptionStart || new Date();
      const autoEndDate = calculateDefaultSubscriptionEndDate({
        subscriptionStart: startDate,
        billingCycle: subscriptionBillingCycle || plan.billingCycle || tenant.plan?.billingCycle || 'monthly',
      });
      if (autoEndDate) data.subscriptionEnd = autoEndDate;
    }

    const updatedTenant = await prisma.tenant.update({
      where: { id: req.params.id },
      data,
      include: { plan: true },
    });
    await prisma.tenant.updateMany({
      where: {
        subscriptionBillingTenantId: updatedTenant.id,
        OR: [{ paymentReminderStatus: null }, { paymentReminderStatus: { not: 'admin_suspended' } }],
      },
      data: {
        status: updatedTenant.status,
        subscriptionStart: updatedTenant.subscriptionStart,
        subscriptionEnd: updatedTenant.subscriptionEnd,
        trialEndsAt: updatedTenant.trialEndsAt,
        customPrice: updatedTenant.customPrice,
        customCurrency: updatedTenant.customCurrency,
        customBillingCycle: updatedTenant.customBillingCycle,
        monthlyServiceFee: updatedTenant.monthlyServiceFee,
        annualServiceFee: updatedTenant.annualServiceFee,
        staticIpFee: updatedTenant.staticIpFee,
        billingChargeMode: updatedTenant.billingChargeMode,
        gracePeriodDays: updatedTenant.gracePeriodDays,
        readOnlyPeriodDays: updatedTenant.readOnlyPeriodDays,
        reminderDaysBeforeDue: updatedTenant.reminderDaysBeforeDue,
        paymentReminderStatus: updatedTenant.paymentReminderStatus,
      },
    });
    const linkedBusinesses = await prisma.tenant.findMany({ where: { subscriptionBillingTenantId: updatedTenant.id }, select: { id: true } });
    invalidateFeatureCache(updatedTenant.id);
    linkedBusinesses.forEach(({ id }) => invalidateFeatureCache(id));

    const blockPayload = tenantAccountAccessPayload(updatedTenant, { role: "owner" });

    res.json({
      message: blockPayload?.message || "Subscription updated",
      code: blockPayload?.code,
      subscription: subscriptionPayload(updatedTenant),
    });
  } catch (err) {
    if (err?.code === "P2025") return res.status(404).json({ error: "Subscription not found" });
    console.error("Update subscription error:", err);
    res.status(500).json({ error: "Failed to update subscription" });
  }
}

router.get("/subscriptions/:id/reminder", authenticateToken, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.id },
      include: { plan: true },
    });

    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const reminder = calculateBillingReminder({
      status: tenant.status,
      subscriptionEnd: tenant.subscriptionEnd,
      trialEndsAt: tenant.trialEndsAt,
      gracePeriodDays: tenant.gracePeriodDays,
      reminderDaysBeforeDue: tenant.reminderDaysBeforeDue,
    });

    res.json({
      tenantId: tenant.id,
      status: tenant.status,
      subscriptionEnd: tenant.subscriptionEnd,
      trialEndsAt: tenant.trialEndsAt,
      gracePeriodDays: tenant.gracePeriodDays ?? 0,
      readOnlyPeriodDays: tenant.readOnlyPeriodDays ?? 7,
      reminderDaysBeforeDue: tenant.reminderDaysBeforeDue ?? 10,
      ...reminder,
    });
  } catch (err) {
    console.error("Subscription reminder check error:", err);
    res.status(500).json({ error: "Failed to load subscription reminder" });
  }
});

// List businesses
router.get("/businesses", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenants = await prisma.tenant.findMany({ orderBy: { createdAt: "desc" } });
    res.json(tenants);
  } catch (err) {
    console.error("List businesses error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Create business
router.post("/businesses", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { name, slug: requestedSlug, email, phone, address, planId, country, currency, timezone } = req.body;
    if (!name) return res.status(400).json({ error: "Business name required" });

    let locale;
    try {
      locale = resolveTenantLocale({ country, currency, timezone });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const slug = (requestedSlug || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const tenant = await prisma.$transaction(async (tx) => {
      const createdTenant = await tx.tenant.create({ data: { name, slug, email: email || `${slug}@placeholder.com`, phone, address, planId, status: "active", dateFormat: "DD/MM/YY", ...locale } });
      await ensureTenantAccountingSetup(tx, { tenantId: createdTenant.id, userId: req.user?.id, enableNewSetups: true });
      return createdTenant;
    });
    res.status(201).json({ message: "Business created", tenant, id: tenant.id, tenantId: tenant.id });
  } catch (err) {
    console.error("Create business error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// List owners
router.get("/owners", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { search } = req.query;
    const where = { role: "owner" };
    if (search) {
      where.OR = [
        { fname: { contains: search, mode: "insensitive" } },
        { lname: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }
    const users = await prisma.user.findMany({
      where,
      include: { tenant: { select: { id: true, name: true, status: true } } },
      orderBy: { createdAt: "desc" },
    });
    const owners = users.map(u => ({
      id: u.id,
      name: `${u.fname || ""} ${u.lname || ""}`.trim() || u.email,
      email: u.email,
      role: u.role,
      isActive: true,
      lastLogin: null,
      createdAt: u.createdAt,
      tenant: u.tenant,
    }));
    res.json({ owners });
  } catch (err) {
    console.error("List owners error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Reset owner password
router.post("/owners/:id/reset-password", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true, fname: true, tenantId: true } });
    if (!user) return res.status(404).json({ error: "Business owner not found." });
    if (!user.email) return res.status(400).json({ error: "This business owner has no email address." });

    const otp = String(randomInt(100000, 1000000));
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.user.update({ where: { id }, data: { otpCode: otp, otpExpires } });
    try {
      const resetUrl = `${frontendOrigin()}/forgot-password?email=${encodeURIComponent(user.email)}`;
      await sendMail(
        user.email,
        "Password reset code",
        `<p>Hello ${user.fname || ""},</p><p>A JibuSales administrator requested a password reset for your account.</p><p>Your one-time reset code is <b>${otp}</b>. It expires in 15 minutes.</p><p>Open <a href="${resetUrl}">the password reset page</a> and enter this code. If you did not expect this, contact your business administrator.</p>`
      );
    } catch (mailError) {
      await prisma.user.update({ where: { id }, data: { otpCode: null, otpExpires: null } }).catch(() => {});
      throw mailError;
    }

    // Audit log: password reset - track which tenant's owner was reset
    auditLog({
      tenantId: "platform",
      targetTenantId: user?.tenantId || null,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "reset_sensitive",
      model: "User",
      recordId: id,
      changes: { data: { action: "password_reset_code_sent", targetTenant: user.tenantId } },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "critical",
    }).catch(() => {});

    res.json({ message: `Password reset code sent to ${user.email}.` });
  } catch (err) {
    const detail = [err?.code, err?.responseCode, err?.message].filter(Boolean).join(" | ");
    console.error("Business owner password reset email failed:", detail || "Unknown email transport error");
    res.status(502).json({ error: "Password reset email could not be sent.", detail: detail || "Check the backend mail transport logs." });
  }
});

router.post("/owners/:id/reset-password-code", authenticateToken, requirePlatformAdmin, ownerResetCodeLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, email: true, fname: true, tenantId: true, role: true } });
    if (!user || user.role !== 'owner') return res.status(404).json({ error: 'Business owner not found.' });
    if (!user.email) return res.status(400).json({ error: 'This business owner has no email address.' });

    const otp = String(randomInt(100000, 1000000));
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.user.update({ where: { id: user.id }, data: { otpCode: otp, otpExpires } });
    await auditLog({
      tenantId: 'platform',
      targetTenantId: user.tenantId || null,
      userId: req.user?.id || 'unknown',
      userEmail: req.user?.email || '',
      action: 'reset_sensitive',
      model: 'User',
      recordId: user.id,
      changes: { data: { action: 'password_reset_code_generated_for_admin_delivery', targetTenant: user.tenantId, expiresAt: otpExpires.toISOString() } },
      ip: req.ip || req.connection?.remoteAddress,
      severity: 'critical',
    }).catch(() => {});

    return res.json({ email: user.email, otp, expiresAt: otpExpires.toISOString(), message: 'A new reset code was generated. The previous code is no longer valid.' });
  } catch (error) {
    console.error('Generate business owner password reset code failed:', error?.code || error?.name || 'UNKNOWN_ERROR');
    return res.status(500).json({ error: 'Could not generate a password reset code.' });
  }
});

router.get("/platform-staff/permission-schema", authenticateToken, requirePlatformAdmin, async (_req, res) => {
  res.json({ permissions: PLATFORM_PERMISSION_DEFINITIONS, jobPresets: PLATFORM_JOB_PRESETS });
});

router.get("/platform-staff", authenticateToken, requirePlatformAdmin, async (req, res) => {
  const rows = await prisma.user.findMany({ where: { role: "platform_staff" }, orderBy: { createdAt: "desc" }, select: { id: true, email: true, fname: true, lname: true, phone: true, role: true, isActive: true, createdAt: true, permissions: { select: { platformPermissions: true } } } });
  const staff = rows.map(({ permissions, ...member }) => ({ ...member, platformPermissions: permissions[0]?.platformPermissions || [] }));
  res.json({ staff });
});

router.put("/platform-staff/:id/permissions", authenticateToken, requirePlatformAdmin, async (req, res) => {
  const platformPermissions = sanitizePlatformPermissions(req.body?.platformPermissions);
  if (!platformPermissions.length) return res.status(400).json({ error: "Assign at least one SaaS platform task" });
  if (req.user.role === "platform_staff" && (req.params.id === req.user.id || !canDelegatePlatformPermissions(req.user.permissions, platformPermissions))) {
    return res.status(403).json({ error: "You can only assign your own SaaS permissions to another staff member, and cannot edit your own access." });
  }
  const user = await prisma.user.findFirst({ where: { id: req.params.id, role: "platform_staff" }, select: { id: true } });
  if (!user) return res.status(404).json({ error: "Platform staff member not found" });
  await prisma.userPermission.upsert({ where: { userId: user.id }, create: { userId: user.id, platformPermissions }, update: { platformPermissions } });
  res.json({ message: "Platform staff assignment updated", platformPermissions });
});

router.post("/platform-staff", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { name, email, password, phone } = req.body;
    const platformPermissions = sanitizePlatformPermissions(req.body?.platformPermissions);
    if (req.user.role === "platform_staff" && !canDelegatePlatformPermissions(req.user.permissions, platformPermissions)) {
      return res.status(403).json({ error: "You can only assign SaaS tasks already granted to your own role." });
    }
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!name?.trim() || !normalizedEmail || !password) return res.status(400).json({ error: "Name, email, and password are required" });
    if (String(password).length < 12) return res.status(400).json({ error: "Password must be at least 12 characters" });
    if (!platformPermissions.length) return res.status(400).json({ error: "Assign at least one SaaS platform task" });
    if (await prisma.user.findUnique({ where: { email: normalizedEmail } })) return res.status(409).json({ error: "User already exists" });
    const parsed = splitName(name);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { email: normalizedEmail, password: await bcrypt.hash(String(password), 12), fname: parsed.fname || normalizedEmail.split("@")[0], lname: parsed.lname, phone, role: "platform_staff", tenantId: null, isActive: true } });
      await tx.userPermission.create({ data: { userId: created.id, platformPermissions } });
      return created;
    });
    res.status(201).json({ message: "Platform staff created", staff: { id: user.id, email: user.email, name: `${user.fname} ${user.lname}`.trim(), role: user.role } });
  } catch (err) {
    if (err?.code === "P2002") return res.status(409).json({ error: "User already exists" });
    console.error("Create platform staff error:", err);
    res.status(500).json({ error: "Failed to create platform staff" });
  }
});

// Create owner
router.post("/owners", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { email, password, name, fname, lname, phone, tenantId, locale } = req.body;
    if (!email || !tenantId) {
      return res.status(400).json({ error: "email and tenantId required" });
    }

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return res.status(404).json({ error: "Business not found" });

    const existingOwner = await prisma.user.findFirst({ where: { tenantId, role: "owner" } });
    if (existingOwner) return res.status(409).json({ error: "Business already has an owner" });

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: "User already exists" });

    const parsedName = splitName(name);
    const ownerFname = fname || parsedName.fname || email.split("@")[0];
    const ownerLname = lname || parsedName.lname || "";
    const tempPassword = password || generateTempPassword(12);
    const otp = generateOTP();
    const otpExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const hashed = await bcrypt.hash(tempPassword, 12);
    const user = await prisma.user.create({
      data: { email, password: hashed, fname: ownerFname, lname: ownerLname, phone, tenantId, role: "owner", otpCode: otp, otpExpires },
    });
    await prisma.tenant.update({ where: { id: tenantId }, data: { ownerId: user.id } });

    let emailSent = false;
    let emailError = null;
    try {
      const { subject, html } = buildOwnerWelcomeEmail({
        ownerFname,
        businessName: tenant.name,
        businessId: tenantId,
        tempPassword,
        otp,
        loginUrl: `${frontendOrigin()}/login`,
      });
      await sendMail(email, subject, html);
      emailSent = true;
    } catch (e) {
      emailError = e?.message || "Email failed";
      console.warn("Create owner: email send failed:", emailError);
    }

    res.status(201).json({
      message: emailSent ? "Owner created and email sent" : "Owner created, but email failed",
      userId: user.id,
      email,
      tenantId,
      emailSent,
      emailError,
      tempPassword,
      otp,
    });
  } catch (err) {
    console.error("Create owner error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Admin metrics
router.get("/metrics", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [totalBusinesses, recentBusinesses, activeTenants] = await Promise.all([
      prisma.tenant.count(),
      prisma.tenant.count({ where: { createdAt: { gte: new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()) } } }),
      prisma.tenant.count({ where: { status: "active" } }),
    ]);

    const plans = await prisma.plan.findMany({ include: { tenants: true } });
    const planCounts = {};
    plans.forEach((p) => { planCounts[p.name] = p.tenants.length; });

    const months = [];
    const revenueByMonth = [];
    for (let i = 11; i >= 0; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`);
      revenueByMonth.push(0); // TODO: calculate from subscription payments
    }

    const recent = await prisma.tenant.findMany({ orderBy: { createdAt: "desc" }, take: 5, select: { name: true, slug: true, status: true, createdAt: true } });
    const uptimeHours = +(process.uptime() / 3600).toFixed(2);

    res.json({
      cards: { totalBusinesses, totalRegistered: recentBusinesses, activeSubscriptions: activeTenants, monthlyRevenue: 0 },
      charts: { revenue: { labels: months, data: revenueByMonth }, plans: { labels: Object.keys(planCounts), data: Object.values(planCounts) } },
      recent,
      uptimeHours,
    });
  } catch (err) {
    console.error("Admin metrics error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Subscription upgrade
router.post("/subscription/upgrade", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, planId } = req.body;
    if (!tenantId || !planId) return res.status(400).json({ error: "tenantId and planId required" });
    
    const oldTenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!oldTenant) return res.status(404).json({ error: "Tenant not found" });
    if (oldTenant.subscriptionBillingTenantId) return res.status(409).json({ error: "This business shares payment billing. Change its local plan from the business subscription editor." });
    await prisma.tenant.update({ where: { id: tenantId }, data: { planId, status: "active" } });
    invalidateFeatureCache(tenantId);

    // Audit log: subscription upgrade - track which tenant was upgraded
    auditLog({
      tenantId: "platform",
      targetTenantId: tenantId,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "upgrade_sensitive",
      model: "Subscription",
      recordId: tenantId,
      changes: { data: { planId, status: "active" }, oldPlanId: oldTenant?.planId },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "critical",
    }).catch(() => {});

    res.json({ message: "Subscription upgraded" });
  } catch (err) {
    console.error("Upgrade error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Subscription downgrade
router.post("/subscription/downgrade", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, planId } = req.body;
    if (!tenantId || !planId) return res.status(400).json({ error: "tenantId and planId required" });
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { subscriptionBillingTenantId: true } });
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    if (tenant.subscriptionBillingTenantId) return res.status(409).json({ error: "This business shares payment billing. Change its local plan from the business subscription editor." });
    await prisma.tenant.update({ where: { id: tenantId }, data: { planId } });
    invalidateFeatureCache(tenantId);
    res.json({ message: "Subscription downgraded" });
  } catch (err) {
    console.error("Downgrade error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Subscription edit
router.post("/subscription/edit", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, planId, status } = req.body;
    if (!tenantId) return res.status(400).json({ error: "tenantId required" });
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { subscriptionBillingTenantId: true } });
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    if (tenant.subscriptionBillingTenantId) return res.status(409).json({ error: "This business shares payment billing. Change its local plan from the business subscription editor." });
    const data = {};
    if (planId) data.planId = planId;
    const normalizedStatus = normalizeTenantStatus(status);
    if (normalizedStatus) {
      if (!VALID_TENANT_STATUSES.has(normalizedStatus)) {
        return res.status(400).json({ error: "Invalid subscription status" });
      }
      data.status = normalizedStatus;
    }
    await prisma.tenant.update({ where: { id: tenantId }, data });
    invalidateFeatureCache(tenantId);
    res.json({ message: "Subscription updated" });
  } catch (err) {
    console.error("Edit subscription error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// List subscriptions
router.get("/subscriptions", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenants = await prisma.tenant.findMany({
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    });

    const subscriptions = tenants.map(subscriptionPayload);

    res.json({ subscriptions });
  } catch (err) {
    console.error("List subscriptions error:", err);
    res.status(500).json({ error: "Failed to load subscriptions" });
  }
});

const SUBSCRIPTION_PAYMENT_METHODS = new Set(["cash", "mobile_money", "bank_transfer", "card", "other"]);

router.get("/subscription-payments", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || "20"), 10) || 20));
    const status = String(req.query.status || "all").trim().toLowerCase();
    const method = String(req.query.method || "all").trim().toLowerCase();
    const search = String(req.query.search || "").trim().slice(0, 100);
    const where = {};
    if (status !== "all") {
      if (!["pending", "completed", "failed", "reversed", "cancelled"].includes(status)) return res.status(400).json({ error: "Invalid payment status filter" });
      where.status = status;
    }
    if (method !== "all") {
      if (!SUBSCRIPTION_PAYMENT_METHODS.has(method)) return res.status(400).json({ error: "Invalid payment method filter" });
      where.paymentMethod = method;
    }
    if (search) {
      where.OR = [
        { merchantReference: { contains: search, mode: "insensitive" } },
        { reference: { contains: search, mode: "insensitive" } },
        { payerName: { contains: search, mode: "insensitive" } },
        { payerEmail: { contains: search, mode: "insensitive" } },
        { payerPhone: { contains: search } },
        { recordedByEmail: { contains: search, mode: "insensitive" } },
        { tenant: { is: { OR: [
          { name: { contains: search, mode: "insensitive" } },
          { slug: { contains: search, mode: "insensitive" } },
        ] } } },
      ];
    }
    const pageRows = await prisma.subscriptionPayment.findMany({
      where,
      select: { id: true, provider: true, gatewayTrackingId: true, status: true },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    });
    await syncPendingGatewayPayments(prisma, { paymentIds: pageRows.map(payment => payment.id) });
    const [payments, total] = await Promise.all([
      prisma.subscriptionPayment.findMany({
        where,
        include: { tenant: { select: { id: true, name: true, slug: true, status: true } }, refunds: true },
        orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.subscriptionPayment.count({ where }),
    ]);
    res.json({
      payments: payments.map(payment => ({ ...payment, amount: payment.amount.toString() })),
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    console.error("All subscription payments list error:", err);
    res.status(500).json({ error: "Failed to load subscription payments" });
  }
});

router.get("/subscription-payments/:paymentId/refundable", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const result = await getRefundableSubscriptionPaymentAmount(prisma, req.params.paymentId);
    if (result.error === "not_refundable") return res.status(409).json({ error: "Only completed payments can be refunded" });
    if (result.error === "invoice_unavailable") return res.status(409).json({ error: "This legacy payment has no invoice allocation, so an excess refund cannot be safely calculated" });
    res.json({ refundableAmount: result.refundableAmount, currency: result.payment.currency, invoiceTotal: result.billedTotal });
  } catch (err) {
    console.error("Subscription payment refund availability error:", err);
    res.status(500).json({ error: "Failed to calculate refundable overpayment" });
  }
});

router.post("/subscription-payments/:paymentId/refund", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    let amount;
    try { amount = normalizeSubscriptionPaymentAmount(req.body?.amount); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: "Enter a reason for the refund" });
    const result = await recordSubscriptionPaymentRefund(prisma, {
      paymentId: req.params.paymentId,
      amount,
      reason,
      adminId: req.user?.id,
      adminEmail: req.user?.email,
    });
    if (result.error === "not_refundable") return res.status(409).json({ error: "Only completed payments can be refunded" });
    if (result.error === "invoice_unavailable") return res.status(409).json({ error: "This legacy payment has no invoice allocation, so an excess refund cannot be safely calculated" });
    if (result.error === "invalid_amount") return res.status(400).json({ error: "Refund amount must be greater than zero" });
    if (result.error === "exceeds_overpayment") return res.status(409).json({ error: `Refund exceeds the available invoice overpayment of ${result.refundableAmount.toFixed(2)} ${result.payment.currency}` });

    auditLog({
      tenantId: "platform",
      targetTenantId: result.payment.tenantId,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "subscription_payment_refunded",
      model: "SubscriptionPaymentRefund",
      recordId: result.refund.id,
      changes: { paymentId: result.payment.id, amount: result.refund.amount.toString(), currency: result.refund.currency, reason },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "warning",
    }).catch(() => {});
    res.status(201).json({ message: "Refund recorded", refund: { ...result.refund, amount: result.refund.amount.toString() }, refundableAmount: result.refundableAmount });
  } catch (err) {
    console.error("Subscription payment refund error:", err);
    res.status(500).json({ error: "Failed to record subscription payment refund" });
  }
});

router.post("/subscription-payments/:paymentId/cancel", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: "Enter a reason for cancelling this receipt" });
    const result = await cancelManualSubscriptionPayment(prisma, {
      paymentId: req.params.paymentId,
      adminId: req.user?.id,
      adminEmail: req.user?.email,
      reason,
    });
    if (result.error === "not_found") return res.status(404).json({ error: "Payment record not found" });
    if (result.error === "not_manual") return res.status(409).json({ error: "Gateway payments cannot be cancelled here. Confirm the provider transaction and use the provider refund process if money was charged." });
    if (result.error === "has_refunds") return res.status(409).json({ error: "A receipt with recorded refunds cannot be cancelled. Use a separately audited correction." });
    if (result.error === "not_completed" || result.error === "already_changed") return res.status(409).json({ error: "This payment is no longer an active received receipt" });

    auditLog({
      tenantId: "platform",
      targetTenantId: result.payment.tenantId,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "subscription_payment_cancelled",
      model: "SubscriptionPayment",
      recordId: result.payment.id,
      changes: { amount: result.payment.amount.toString(), reference: result.payment.reference, reason },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "warning",
    }).catch(() => {});
    res.json({ message: "Payment receipt cancelled", payment: { ...result.payment, amount: result.payment.amount.toString() } });
  } catch (err) {
    console.error("Subscription payment cancellation error:", err);
    res.status(500).json({ error: "Failed to cancel subscription payment" });
  }
});

router.get("/subscription-payments/:reference", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const payment = await prisma.subscriptionPayment.findUnique({ where: { merchantReference: req.params.reference }, include: { tenant: { include: { plan: true } } } });
    if (!payment) return res.status(404).json({ error: "Subscription payment not found" });
    if (payment.status === "pending" && ["pesapal", "relworx"].includes(payment.provider) && payment.gatewayTrackingId) {
      await syncPendingGatewayPayments(prisma, { paymentIds: [payment.id] });
    }
    const refreshedPayment = await prisma.subscriptionPayment.findUnique({ where: { id: payment.id } });
    const tenant = await prisma.tenant.findUnique({ where: { id: payment.tenantId }, include: { plan: true } });
    if (!tenant) return res.status(404).json({ error: "Business not found" });
    res.json({ subscription: subscriptionPayload({ ...tenant, createdAt: tenant.createdAt }) });
  } catch (err) {
    console.error("Subscription payment lookup error:", err);
    res.status(500).json({ error: "Failed to load subscription payment" });
  }
});

router.get("/subscriptions/:id/payments", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true } });
    if (!tenant) return res.status(404).json({ error: "Business not found" });
    const billingTenantId = tenant.subscriptionBillingTenantId || tenant.id;
    await syncPendingGatewayPayments(prisma, { tenantId: billingTenantId });
    const refreshedPayments = await prisma.subscriptionPayment.findMany({
      where: { tenantId: billingTenantId },
      include: { refunds: true },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    });
    const progress = await getSubscriptionPaymentProgress(prisma, billingTenantId);
    res.json({ billingTenantId, shared: billingTenantId !== tenant.id, payments: refreshedPayments.map(payment => ({ ...payment, amount: payment.amount.toString() })), progress: progress?.progress || null });
  } catch (err) {
    console.error("Subscription payments list error:", err);
    res.status(500).json({ error: "Failed to load subscription payments" });
  }
});

router.post("/subscriptions/:id/payments", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { amount, paymentMethod, reference, notes, paidAt, phone, email, payerName } = req.body || {};
    let normalizedAmount;
    try {
      normalizedAmount = normalizeSubscriptionPaymentAmount(amount);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const paymentAmount = new Prisma.Decimal(normalizedAmount);
    const method = String(paymentMethod || "cash").trim().toLowerCase();
    if (!SUBSCRIPTION_PAYMENT_METHODS.has(method)) {
      return res.status(400).json({ error: "Choose a supported payment method" });
    }
    const paymentMode = String(req.body?.paymentMode || (["mobile_money", "card"].includes(method) ? "checkout" : "record")).trim().toLowerCase();
    if (!["record", "checkout"].includes(paymentMode)) return res.status(400).json({ error: "Choose whether to record a received payment or start checkout" });
    if (paymentMode === "checkout" && String(process.env.PESAPAL_CHECKOUT_ENABLED || "").toLowerCase() !== "true") {
      return res.status(400).json({ error: "Pesapal checkout is disabled. Record the payment received or create a payment request invoice for the business to pay by mobile money." });
    }
    if (paymentMode === "checkout" && !["mobile_money", "card"].includes(method)) return res.status(400).json({ error: "Pesapal checkout supports mobile money or card" });
    const requestedTenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true } });
    if (!requestedTenant) return res.status(404).json({ error: "Business not found" });
    const tenant = await prisma.tenant.findUnique({ where: { id: requestedTenant.subscriptionBillingTenantId || requestedTenant.id }, include: { plan: true, owner: { select: { fname: true, lname: true, email: true, phone: true } } } });
    if (!tenant) return res.status(404).json({ error: "Billing business not found" });
    const charge = resolveSubscriptionCharge(tenant.plan || {}, tenant);
    const currency = charge.currency;
    const cleanReference = typeof reference === "string" ? reference.trim().slice(0, 200) || null : null;
    const cleanNotes = typeof notes === "string" ? notes.trim().slice(0, 2000) || null : null;
    const cleanPayerName = typeof payerName === "string" ? payerName.trim().slice(0, 160) || null : null;

    if (paymentMode === "checkout") {
      const payerPhone = String(phone || tenant.owner?.phone || "").trim();
      const payerEmail = String(email || tenant.owner?.email || tenant.email || "").trim();
      if (!payerPhone && !payerEmail) return res.status(400).json({ error: "Enter the payer phone number or email for Pesapal checkout" });
      const progressBeforePayment = await getSubscriptionPaymentProgress(prisma, tenant.id);
      const continueOutstandingInvoice = Boolean(progressBeforePayment?.hasOutstandingBalance);
      const invoiceSnapshot = continueOutstandingInvoice ? progressBeforePayment.invoiceSnapshot : null;
      const invoice = {
        ...(invoiceSnapshot || {}),
        planName: invoiceSnapshot?.planName || tenant.plan?.name || "Subscription",
        periodCount: continueOutstandingInvoice ? progressBeforePayment.periodCount : Number(invoiceSnapshot?.periodCount) || 1,
        currency,
        invoiceKey: continueOutstandingInvoice
          ? progressBeforePayment.invoiceKey || `subscription-${tenant.id}-${progressBeforePayment.periodStart.toISOString()}`
          : `subscription-${tenant.id}-${progressBeforePayment?.periodStart?.toISOString() || new Date().toISOString()}`,
        billedTotal: continueOutstandingInvoice ? progressBeforePayment.periodTotal : charge.total,
        priorPaidAmount: continueOutstandingInvoice && !invoiceSnapshot ? progressBeforePayment.progress.paidAmount : Number(invoiceSnapshot?.priorPaidAmount || 0),
        total: Number(paymentAmount),
        lineItems: invoiceSnapshot?.lineItems || (continueOutstandingInvoice
          ? [{ description: "Outstanding subscription balance", quantity: 1, unitAmount: progressBeforePayment.periodTotal, amount: progressBeforePayment.periodTotal }]
          : [
          ...(charge.planCharge > 0 ? [{ description: `${tenant.plan?.name || "Subscription"} plan`, quantity: 1, unitAmount: charge.planCharge, amount: charge.planCharge }] : []),
          ...(charge.serviceFee > 0 ? [{ description: "Service fee", quantity: 1, unitAmount: charge.serviceFee, amount: charge.serviceFee }] : []),
          ...(charge.includedStaticIpFee > 0 ? [{ description: "Static IP service", quantity: 1, unitAmount: charge.includedStaticIpFee, amount: charge.includedStaticIpFee }] : []),
        ]),
        issuedAt: invoiceSnapshot?.issuedAt || new Date().toISOString(),
        ...(cleanNotes ? { adminNote: cleanNotes } : {}),
      };
      const merchantReference = `JS-${tenant.id.slice(0, 18)}-${Date.now()}-${randomBytes(3).toString("hex")}`;
      const attempt = await prisma.subscriptionPayment.create({
        data: {
          tenantId: tenant.id,
          amount: paymentAmount,
          currency,
          paymentMethod: method,
          provider: "pesapal",
          merchantReference,
          checkoutReturnPath: "/saas/subscriptions",
          payerPhone: payerPhone || null,
          payerEmail: payerEmail || null,
          payerName: cleanPayerName || [tenant.owner?.fname, tenant.owner?.lname].filter(Boolean).join(" ") || tenant.name,
          reference: cleanReference,
          notes: `JIBUSALES_INVOICE:${JSON.stringify(invoice)}`,
          recordedById: req.user?.id || null,
          recordedByEmail: req.user?.email || null,
          status: "pending",
        },
      });
      try {
        const order = await submitPesapalOrder({
          merchantReference,
          amount: normalizedAmount,
          currency,
          description: `JibuSales subscription for ${tenant.name}`,
          callbackUrl: getPesapalCallbackUrl(),
          phone: payerPhone,
          email: payerEmail,
          firstName: tenant.owner?.fname || tenant.name,
          lastName: tenant.owner?.lname || "Business",
        });
        const payment = await prisma.subscriptionPayment.update({ where: { id: attempt.id }, data: { gatewayTrackingId: order.trackingId, checkoutUrl: order.checkoutUrl } });
        await prisma.tenant.update({ where: { id: tenant.id }, data: { billingPaymentMethod: method, billingPaymentReference: merchantReference, billingNotes: cleanNotes ?? tenant.billingNotes, paymentReminderStatus: tenant.status === 'suspended' && tenant.paymentReminderStatus === 'admin_suspended' ? 'admin_suspended' : 'due_soon', paymentReminderSentAt: new Date() } });
        return res.status(201).json({ message: "Pesapal checkout is ready", payment: { ...payment, amount: payment.amount.toString() }, checkoutUrl: payment.checkoutUrl, status: "pending" });
      } catch (error) {
        await prisma.subscriptionPayment.update({ where: { id: attempt.id }, data: { status: "failed", failureReason: String(error?.message || "Pesapal order setup failed").slice(0, 500), notes: String(error?.message || "Pesapal order setup failed").slice(0, 2000) } });
        throw error;
      }
    }

    const paymentDate = paidAt ? new Date(paidAt) : new Date();
    if (Number.isNaN(paymentDate.getTime())) return res.status(400).json({ error: "Enter a valid payment date" });

    const payment = await prisma.$transaction(async tx => {
      const progressBeforePayment = await getSubscriptionPaymentProgress(tx, tenant.id, paymentDate);
      const continueOutstandingInvoice = Boolean(progressBeforePayment?.hasOutstandingBalance);
      const invoiceSnapshot = continueOutstandingInvoice ? progressBeforePayment.invoiceSnapshot : null;
      const invoice = {
        ...(invoiceSnapshot || {}),
        planName: invoiceSnapshot?.planName || tenant.plan?.name || "Subscription",
        periodCount: continueOutstandingInvoice ? progressBeforePayment.periodCount : invoiceSnapshot?.periodCount || 1,
        periodUnit: invoiceSnapshot?.periodUnit || charge.billingCycle,
        currency,
        invoiceKey: continueOutstandingInvoice
          ? progressBeforePayment.invoiceKey || `subscription-${tenant.id}-${progressBeforePayment.periodStart.toISOString()}`
          : `subscription-${tenant.id}-${progressBeforePayment?.periodStart?.toISOString() || paymentDate.toISOString()}`,
        billedTotal: continueOutstandingInvoice ? progressBeforePayment.periodTotal : charge.total,
        priorPaidAmount: continueOutstandingInvoice && !invoiceSnapshot ? progressBeforePayment.progress.paidAmount : Number(invoiceSnapshot?.priorPaidAmount || 0),
        total: Number(paymentAmount),
        lineItems: invoiceSnapshot?.lineItems || (continueOutstandingInvoice
          ? [{ description: "Outstanding subscription balance", quantity: 1, unitAmount: progressBeforePayment.periodTotal, amount: progressBeforePayment.periodTotal }]
          : [
          ...(charge.planCharge > 0 ? [{ description: `${tenant.plan?.name || "Subscription"} plan`, quantity: 1, unitAmount: charge.planCharge, amount: charge.planCharge }] : []),
          ...(charge.serviceFee > 0 ? [{ description: "Service fee", quantity: 1, unitAmount: charge.serviceFee, amount: charge.serviceFee }] : []),
          ...(charge.includedStaticIpFee > 0 ? [{ description: "Static IP service", quantity: 1, unitAmount: charge.includedStaticIpFee, amount: charge.includedStaticIpFee }] : []),
        ]),
        issuedAt: invoiceSnapshot?.issuedAt || paymentDate.toISOString(),
        ...(cleanNotes ? { adminNote: cleanNotes } : {}),
      };
      const receipt = await tx.subscriptionPayment.create({
        data: {
          tenantId: tenant.id,
          amount: paymentAmount,
          currency,
          paymentMethod: method,
          payerName: cleanPayerName,
          reference: cleanReference,
          notes: `JIBUSALES_INVOICE:${JSON.stringify(invoice)}`,
          paidAt: paymentDate,
          status: "completed",
          provider: "manual",
          recordedById: req.user?.id || null,
          recordedByEmail: req.user?.email || null,
        },
      });
      await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          billingPaymentMethod: method,
          billingPaymentReference: cleanReference,
          billingNotes: cleanNotes ?? tenant.billingNotes,
        },
      });
      const settledTerm = await extendSettledSubscriptionTerm(tx, tenant.id, new Date());
      const progress = await refreshSubscriptionPaymentStatus(tx, tenant.id, new Date());
      return { receipt, progress, subscriptionEnd: settledTerm?.subscriptionEnd || null };
    });

    auditLog({
      tenantId: "platform",
      targetTenantId: tenant.id,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "subscription_payment_recorded",
      model: "SubscriptionPayment",
      recordId: payment.receipt.id,
      changes: { amount: payment.receipt.amount.toString(), currency, paymentMethod: method, reference: cleanReference, paidAt: paymentDate.toISOString(), remainingAmount: payment.progress?.remainingAmount },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "info",
    }).catch(() => {});

    res.status(201).json({ message: "Subscription payment recorded", payment: { ...payment.receipt, amount: payment.receipt.amount.toString() }, progress: payment.progress, subscriptionEnd: payment.subscriptionEnd });
  } catch (err) {
    console.error("Subscription payment record error:", err);
    res.status(500).json({ error: "Failed to record subscription payment" });
  }
});

router.get("/subscriptions/:id/payment-requests", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true } });
    if (!tenant) return res.status(404).json({ error: "Business not found" });
    const billingTenantId = tenant.subscriptionBillingTenantId || tenant.id;
    await syncPendingGatewayPayments(prisma, { tenantId: billingTenantId });
    const requests = await prisma.subscriptionPaymentRequest.findMany({
      where: { tenantId: billingTenantId },
      orderBy: [{ createdAt: "desc" }],
      take: 50,
    });
    res.json({ billingTenantId, shared: billingTenantId !== tenant.id, paymentRequests: requests.map(request => ({ ...request, amount: request.amount.toString() })) });
  } catch (err) {
    console.error("Subscription payment requests list error:", err);
    res.status(500).json({ error: "Failed to load payment requests" });
  }
});

router.post("/subscriptions/:id/payment-requests", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const requestedTenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true } });
    if (!requestedTenant) return res.status(404).json({ error: "Business not found" });
    const tenant = await prisma.tenant.findUnique({ where: { id: requestedTenant.subscriptionBillingTenantId || requestedTenant.id }, include: { plan: true } });
    if (!tenant) return res.status(404).json({ error: "Billing business not found" });
    let normalizedAmount;
    try {
      normalizedAmount = normalizeSubscriptionPaymentAmount(req.body?.amount);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const charge = resolveSubscriptionCharge(tenant.plan || {}, tenant);
    const currency = String(req.body?.currency || charge.currency || "UGX").trim().toUpperCase().slice(0, 10);
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: "Enter a valid 3-letter currency code" });
    const description = String(req.body?.description || "").trim().slice(0, 500) || null;

    const request = await prisma.subscriptionPaymentRequest.create({
      data: {
        tenantId: tenant.id,
        amount: new Prisma.Decimal(normalizedAmount),
        currency,
        description,
        status: "pending",
        requestedById: req.user?.id || null,
        requestedByEmail: req.user?.email || null,
      },
    });

    auditLog({
      tenantId: "platform",
      targetTenantId: tenant.id,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "subscription_payment_requested",
      model: "SubscriptionPaymentRequest",
      recordId: request.id,
      changes: { amount: normalizedAmount, currency, description },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "info",
    }).catch(() => {});

    res.status(201).json({ message: "Payment request created for the business", paymentRequest: { ...request, amount: request.amount.toString() } });
  } catch (err) {
    console.error("Subscription payment request create error:", err);
    res.status(500).json({ error: "Failed to create payment request" });
  }
});

router.post("/subscriptions/:id/payment-requests/:requestId/cancel", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: "Enter a reason for cancelling this payment request" });
    const requestedTenant = await prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, subscriptionBillingTenantId: true } });
    if (!requestedTenant) return res.status(404).json({ error: "Business not found" });
    const billingTenantId = requestedTenant.subscriptionBillingTenantId || requestedTenant.id;
    const request = await prisma.subscriptionPaymentRequest.findFirst({ where: { id: req.params.requestId, tenantId: billingTenantId } });
    if (!request) return res.status(404).json({ error: "Payment request not found" });
    if (request.status !== "pending") return res.status(409).json({ error: "Only pending payment requests can be cancelled" });
    const updated = await prisma.subscriptionPaymentRequest.update({
      where: { id: request.id },
      data: { status: "cancelled" },
    });
    auditLog({
      tenantId: "platform",
      targetTenantId: request.tenantId,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "subscription_payment_request_cancelled",
      model: "SubscriptionPaymentRequest",
      recordId: request.id,
      changes: { amount: request.amount.toString(), reason },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "warning",
    }).catch(() => {});
    res.json({ message: "Payment request cancelled", paymentRequest: { ...updated, amount: updated.amount.toString() } });
  } catch (err) {
    console.error("Subscription payment request cancel error:", err);
    res.status(500).json({ error: "Failed to cancel payment request" });
  }
});

router.get("/billing/wallet-balance", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const summary = getBillingPayoutGatewaySummary();
    if (!summary.configured) return res.status(503).json({ error: "Mobile money payouts are not configured", missing: summary.missing });
    const currency = String(req.query.currency || "UGX").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: "Enter a valid 3-letter currency code" });
    const balance = await getMobileMoneyWalletBalance(currency);
    res.json({ configured: true, ...balance });
  } catch (err) {
    console.error("Wallet balance check error:", err);
    res.status(502).json({ error: err.message || "Could not retrieve wallet balance" });
  }
});

router.get("/billing/withdrawals", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const withdrawals = await prisma.billingWithdrawal.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json({ withdrawals: withdrawals.map(w => ({ ...w, amount: w.amount.toString() })) });
  } catch (err) {
    console.error("Withdrawals list error:", err);
    res.status(500).json({ error: "Failed to load withdrawals" });
  }
});

router.post("/billing/withdrawals", authenticateToken, requirePlatformAdmin, billingWithdrawalLimiter, async (req, res) => {
  try {
    const summary = getBillingPayoutGatewaySummary();
    if (!summary.configured) return res.status(503).json({ error: "Mobile money payouts are not configured", missing: summary.missing });

    let normalizedAmount;
    try {
      normalizedAmount = normalizeSubscriptionPaymentAmount(req.body?.amount);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const currency = String(req.body?.currency || "UGX").trim().toUpperCase();
    const currencyPrefixes = { UGX: '+256', KES: '+254', TZS: '+255' };
    const payoutLimits = { UGX: [500, 5000000], KES: [10, 70000], TZS: [500, 5000000] };
    if (!currencyPrefixes[currency]) return res.status(400).json({ error: "Payouts currently support UGX, KES, and TZS" });
    const [minimumAmount, maximumAmount] = payoutLimits[currency];
    if (Number(normalizedAmount) < minimumAmount || Number(normalizedAmount) > maximumAmount) {
      return res.status(400).json({ error: `${currency} payout amount must be between ${minimumAmount} and ${maximumAmount}` });
    }
    const msisdn = normalizeMsisdn(req.body?.msisdn);
    if (!msisdn.startsWith(currencyPrefixes[currency])) return res.status(400).json({ error: `Enter a recipient number with the ${currencyPrefixes[currency]} country code for ${currency}` });
    const notes = String(req.body?.notes || "").trim().slice(0, 500) || null;
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ error: 'A valid payout request key is required. Refresh the page and try again.' });

    const sameRequest = (withdrawal) => Number(withdrawal.amount) === Number(normalizedAmount)
      && String(withdrawal.currency).toUpperCase() === currency
      && withdrawal.msisdn === msisdn;
    const existingByKey = await prisma.billingWithdrawal.findUnique({ where: { idempotencyKey } });
    if (existingByKey) {
      if (!sameRequest(existingByKey)) return res.status(409).json({ error: 'This payout request key was already used for different payout details.' });
      return res.status(existingByKey.status === 'processing' ? 202 : 200).json({
        message: existingByKey.status === 'processing'
          ? 'This payout is already recorded and its provider outcome is being verified. Do not submit it again.'
          : existingByKey.status === 'failed'
            ? 'This payout request was already recorded as failed. Review payout history before making a new request.'
          : 'This payout request was already recorded.',
        withdrawal: { ...existingByKey, amount: existingByKey.amount.toString() },
        idempotentReplay: true,
      });
    }

    const existingUnsettled = await prisma.billingWithdrawal.findFirst({
      where: {
        msisdn,
        amount: new Prisma.Decimal(normalizedAmount),
        currency,
        status: { in: ['pending', 'processing'] },
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingUnsettled) {
      return res.status(409).json({
        error: "A matching payout is still unsettled. Check its status before requesting another payout.",
        existingWithdrawalId: existingUnsettled.id,
        existingReference: existingUnsettled.reference,
        createdAt: existingUnsettled.createdAt,
      });
    }

    const reference = `WDR_${randomBytes(12).toString("hex").toUpperCase()}`;
    let withdrawal;
    try {
      withdrawal = await prisma.billingWithdrawal.create({
        data: {
          amount: new Prisma.Decimal(normalizedAmount),
          currency,
          msisdn,
          reference,
          idempotencyKey,
          notes,
          status: "processing",
          requestedById: req.user?.id || null,
          requestedByEmail: req.user?.email || null,
        },
      });
    } catch (createError) {
      if (createError?.code === 'P2002') {
        const racedRequest = await prisma.billingWithdrawal.findUnique({ where: { idempotencyKey } });
        if (racedRequest && sameRequest(racedRequest)) {
          return res.status(racedRequest.status === 'processing' ? 202 : 200).json({
            message: 'This payout request was already recorded.', withdrawal: { ...racedRequest, amount: racedRequest.amount.toString() }, idempotentReplay: true,
          });
        }
      }
      throw createError;
    }

    const writeAudit = (entry) => auditLog({
      tenantId: "platform", userId: req.user?.id || "unknown", userEmail: req.user?.email || "",
      model: "BillingWithdrawal", recordId: withdrawal.id, ip: req.ip || req.connection?.remoteAddress, ...entry,
    }).catch(error => console.error('Billing withdrawal audit failed:', error?.message || error));

    let payout;
    try {
      payout = await sendMobileMoneyPayment({
        amount: normalizedAmount, msisdn, currency, reference,
        description: `JibuSales payout${notes ? `: ${notes}` : ""}`,
      });
    } catch (sendError) {
      const definitiveFailure = Boolean(sendError?.definitivePayoutFailure);
      const failureReason = definitiveFailure
        ? String(sendError?.message || "Relworx rejected the payout request").slice(0, 500)
        : 'Provider response was inconclusive. Check Relworx transaction history before retrying.';
      const updated = await prisma.billingWithdrawal.update({
        where: { id: withdrawal.id },
        data: { status: definitiveFailure ? 'failed' : 'processing', failureReason },
      });
      await writeAudit({
        action: definitiveFailure ? 'billing_withdrawal_failed' : 'billing_withdrawal_outcome_uncertain',
        changes: { amount: normalizedAmount, currency, msisdn, reference, failureReason },
        severity: definitiveFailure ? 'critical' : 'warning',
      });
      if (definitiveFailure) return res.status(502).json({ error: failureReason, withdrawal: { ...updated, amount: updated.amount.toString() } });
      return res.status(202).json({
        message: 'The payout request is saved, but Relworx did not confirm the result. Check payout status; do not submit it again.',
        withdrawal: { ...updated, amount: updated.amount.toString() },
      });
    }

    let updated;
    try {
      updated = await prisma.billingWithdrawal.update({
        where: { id: withdrawal.id },
        data: { internalReference: payout.internalReference, status: 'pending', failureReason: null },
      });
    } catch (saveError) {
      console.error('Relworx accepted payout but local status could not be updated:', { withdrawalId: withdrawal.id, reference });
      await writeAudit({
        action: 'billing_withdrawal_outcome_uncertain',
        changes: { amount: normalizedAmount, currency, msisdn, reference, internalReference: payout.internalReference },
        severity: 'critical',
      });
      return res.status(202).json({
        message: 'Relworx accepted the payout request; local status is still processing. Reconcile this reference before retrying.',
        withdrawal: { ...withdrawal, amount: withdrawal.amount.toString() },
      });
    }
    await writeAudit({
      action: 'billing_withdrawal_initiated',
      changes: { amount: normalizedAmount, currency, msisdn, reference, internalReference: payout.internalReference },
      severity: 'warning',
    });
    res.status(201).json({ message: "Payout request sent to the mobile money provider", withdrawal: { ...updated, amount: updated.amount.toString() } });
  } catch (err) {
    console.error("Billing withdrawal error:", err);
    res.status(502).json({ error: err.message || "Failed to send payout" });
  }
});

router.post("/billing/withdrawals/:id/check-status", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    let withdrawal = await prisma.billingWithdrawal.findUnique({ where: { id: req.params.id } });
    if (!withdrawal) return res.status(404).json({ error: "Withdrawal not found" });
    if (!withdrawal.internalReference) {
      if (withdrawal.status !== 'processing') return res.status(409).json({ error: "This payout has not been submitted to the provider" });
      const transaction = await findRelworxPayoutByReference(withdrawal.reference);
      if (!transaction) return res.status(202).json({ message: 'Relworx has not returned this payout in transaction history yet. Keep it under review and do not submit it again.', withdrawal: { ...withdrawal, amount: withdrawal.amount.toString() } });
      const amountMatches = transaction.amount == null || Number(transaction.amount) === Number(withdrawal.amount);
      const currencyMatches = !transaction.currency || String(transaction.currency).toUpperCase() === withdrawal.currency;
      if (!amountMatches || !currencyMatches) return res.status(409).json({ error: 'Relworx transaction details do not match the saved payout. Status was not changed.' });
      const normalizedStatus = normalizeRelworxStatus(transaction.status);
      const status = normalizedStatus === 'COMPLETED' ? 'completed' : normalizedStatus === 'FAILED' ? 'failed' : 'pending';
      const updated = await prisma.billingWithdrawal.update({
        where: { id: withdrawal.id },
        data: {
          status,
          failureReason: status === 'failed' ? 'Relworx transaction history reports a failed payout.' : null,
          completedAt: status === 'completed' ? new Date() : null,
        },
      });
      return res.json({ message: 'Payout reconciled from Relworx transaction history.', withdrawal: { ...updated, amount: updated.amount.toString() } });
    }
    const updated = await syncBillingWithdrawalStatus(prisma, withdrawal);
    res.json({ withdrawal: { ...updated, amount: updated.amount.toString() } });
  } catch (err) {
    console.error("Withdrawal status check error:", err);
    res.status(502).json({ error: err.message || "Could not verify payout status" });
  }
});

router.post("/billing/pesapal/register-ipn", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const result = await registerPesapalIpn(getPesapalIpnUrl());
    if (!result?.ipn_id) return res.status(502).json({ error: result?.message || "Pesapal did not return an IPN ID" });
    res.json({ message: "Pesapal IPN registered. Add the returned ID to PESAPAL_IPN_ID in the backend environment.", ipnId: result.ipn_id, url: getPesapalIpnUrl(), environment: String(process.env.PESAPAL_ENV || "sandbox") });
  } catch (err) {
    console.error("Pesapal IPN registration error:", err);
    res.status(502).json({ error: err.message || "Failed to register Pesapal IPN" });
  }
});

router.get('/tenants/:id/shared-logins', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [rows, tenant] = await Promise.all([prisma.tenantMembership.findMany({
      where: { tenantId: req.params.id, role: 'owner' },
      include: { user: { select: { id: true, email: true, fname: true, lname: true } } },
      orderBy: { createdAt: 'asc' },
    }), prisma.tenant.findUnique({ where: { id: req.params.id }, select: { ownerId: true } })]);
    res.json({ sharedLogins: rows.map(({ id, isActive, createdAt, user }) => ({ id, isActive, createdAt, user, isPrimaryOwner: tenant?.ownerId === user.id })) });
  } catch (error) {
    console.error('Tenant shared login list failed:', error.message);
    res.status(500).json({ error: 'Could not load shared business logins.' });
  }
});

router.post('/tenants/:id/shared-logins', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Enter the existing account email.' });
    const [tenant, user] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: req.params.id }, select: { id: true, name: true } }),
      prisma.user.findUnique({ where: { email }, select: { id: true, email: true, fname: true, lname: true, role: true, tenantId: true } }),
    ]);
    if (!tenant) return res.status(404).json({ error: 'Business not found.' });
    if (!user) return res.status(404).json({ error: 'No JibuSales account exists for that email. Create the account first, then grant access.' });
    if (['saas_admin', 'platform_staff'].includes(user.role)) return res.status(400).json({ error: 'Platform accounts cannot be linked as business owners.' });
    if (user.role !== 'owner') return res.status(400).json({ error: 'Shared business switching is for owner accounts. Staff access remains assigned within each business.' });
    const existingOwner = await prisma.tenant.findFirst({ where: { ownerId: user.id }, select: { id: true } });
    if (!existingOwner && !user.tenantId) return res.status(400).json({ error: 'This login is not yet an active business owner account.' });
    const membership = await prisma.tenantMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
      create: { userId: user.id, tenantId: tenant.id, role: 'owner', isActive: true, grantedById: req.user.id },
      update: { role: 'owner', isActive: true, grantedById: req.user.id },
    });
    await auditLog({ tenantId: 'platform', targetTenantId: tenant.id, userId: req.user.id, userEmail: req.user.email || '', action: 'shared_business_login_granted', model: 'TenantMembership', recordId: membership.id, changes: { linkedUserEmail: user.email }, ip: req.ip, severity: 'warning' }).catch(() => {});
    res.status(201).json({ message: `Shared login granted to ${user.email}.`, sharedLogin: { id: membership.id, user: { id: user.id, email: user.email, fname: user.fname, lname: user.lname }, isActive: true } });
  } catch (error) {
    console.error('Tenant shared login grant failed:', error.message);
    res.status(500).json({ error: 'Could not grant shared business access.' });
  }
});

router.delete('/tenants/:id/shared-logins/:membershipId', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [membership, tenant] = await Promise.all([
      prisma.tenantMembership.findFirst({ where: { id: req.params.membershipId, tenantId: req.params.id } }),
      prisma.tenant.findUnique({ where: { id: req.params.id }, select: { ownerId: true } }),
    ]);
    if (!membership) return res.status(404).json({ error: 'Shared login not found.' });
    if (tenant?.ownerId === membership.userId) return res.status(409).json({ error: 'This login is the business primary owner. Transfer primary ownership before revoking it.' });
    await prisma.tenantMembership.update({ where: { id: membership.id }, data: { isActive: false } });
    await auditLog({ tenantId: 'platform', targetTenantId: membership.tenantId, userId: req.user.id, userEmail: req.user.email || '', action: 'shared_business_login_revoked', model: 'TenantMembership', recordId: membership.id, changes: { linkedUserId: membership.userId }, ip: req.ip, severity: 'warning' }).catch(() => {});
    res.json({ message: 'Shared business access revoked.' });
  } catch (error) {
    console.error('Tenant shared login revoke failed:', error.message);
    res.status(500).json({ error: 'Could not revoke shared business access.' });
  }
});

const sharedBillingFields = [
  'planId', 'status', 'subscriptionStart', 'subscriptionEnd', 'trialEndsAt',
  'customPrice', 'customCurrency', 'customBillingCycle', 'monthlyServiceFee',
  'annualServiceFee', 'staticIpFee', 'billingChargeMode', 'billingPaymentMethod',
  'billingPaymentReference', 'billingNotes', 'gracePeriodDays', 'readOnlyPeriodDays',
  'reminderDaysBeforeDue', 'paymentReminderStatus', 'paymentReminderSentAt',
];

function billingSnapshot(tenant) {
  return Object.fromEntries(sharedBillingFields.map((field) => [
    field,
    tenant[field] instanceof Date ? tenant[field].toISOString() : tenant[field],
  ]));
}

function restoreBillingSnapshot(snapshot) {
  const data = { ...snapshot };
  for (const field of ['subscriptionStart', 'subscriptionEnd', 'trialEndsAt', 'paymentReminderSentAt']) {
    if (data[field]) data[field] = new Date(data[field]);
  }
  return data;
}

router.patch('/tenants/:id/subscription-sharing', authenticateToken, requirePlatformAdmin, async (req, res) => {
  const targetId = req.params.id;
  const requestedBillingTenantId = req.body?.subscriptionBillingTenantId == null
    ? null
    : String(req.body.subscriptionBillingTenantId).trim();
  if (requestedBillingTenantId === targetId) return res.status(400).json({ error: 'A business cannot share its subscription with itself.' });

  try {
    const result = await prisma.$transaction(async (tx) => {
      const target = await tx.tenant.findUnique({
        where: { id: targetId },
        include: { memberships: { where: { role: 'owner', isActive: true }, select: { userId: true } } },
      });
      if (!target) return { status: 404, error: 'Business not found.' };

      const ownerIds = new Set([target.ownerId, ...target.memberships.map((membership) => membership.userId)].filter(Boolean));
      if (ownerIds.size === 0) return { status: 409, error: 'This business has no verified owner login to validate subscription sharing.' };

      if (requestedBillingTenantId == null) {
        if (!target.subscriptionBillingTenantId) return { status: 200, unchanged: true, tenant: target };
        const data = target.subscriptionBillingSnapshot
          ? restoreBillingSnapshot(target.subscriptionBillingSnapshot)
          : {};
        const restoredStandaloneSnapshot = Boolean(target.subscriptionBillingSnapshot);
        if (target.paymentReminderStatus === 'admin_suspended' && target.status === 'suspended') {
          data.status = 'suspended';
          data.paymentReminderStatus = 'admin_suspended';
        }
        data.subscriptionBillingTenantId = null;
        data.subscriptionBillingSnapshot = Prisma.DbNull;
        const tenant = await tx.tenant.update({ where: { id: target.id }, data });
        return { status: 200, tenant, detached: true, restoredStandaloneSnapshot, previousBillingTenantId: target.subscriptionBillingTenantId };
      }

      const source = await tx.tenant.findUnique({
        where: { id: requestedBillingTenantId },
        include: { memberships: { where: { role: 'owner', isActive: true }, select: { userId: true } } },
      });
      if (!source) return { status: 404, error: 'Billing business not found.' };
      if (source.subscriptionBillingTenantId) return { status: 409, error: 'Choose a billing business that does not itself share another subscription.' };
      if (!['active', 'trial'].includes(source.status)) return { status: 409, error: 'The billing business must have an active or trial subscription.' };
      if (!source.planId) return { status: 409, error: 'The billing business has no subscription plan.' };
      const sourceOwnerIds = new Set([source.ownerId, ...source.memberships.map((membership) => membership.userId)].filter(Boolean));
      if (![...ownerIds].some((ownerId) => sourceOwnerIds.has(ownerId))) {
        return { status: 403, error: 'Only businesses belonging to the same owner login can share a subscription.' };
      }
      if (target.subscriptionBillingTenantId === source.id) return { status: 200, unchanged: true, tenant: target, source };

      const snapshot = target.subscriptionBillingTenantId
        ? target.subscriptionBillingSnapshot || billingSnapshot(target)
        : billingSnapshot(target);
      const billingData = billingSnapshot(source);
      delete billingData.planId;
      if (target.subscriptionBillingTenantId && Object.hasOwn(snapshot, 'planId')) billingData.planId = snapshot.planId == null ? null : String(snapshot.planId);
      if (target.paymentReminderStatus === 'admin_suspended' && target.status === 'suspended') {
        billingData.status = 'suspended';
        billingData.paymentReminderStatus = 'admin_suspended';
      }
      const tenant = await tx.tenant.update({
        where: { id: target.id },
        data: {
          ...billingData,
          subscriptionBillingTenantId: source.id,
          subscriptionBillingSnapshot: snapshot,
        },
      });
      return { status: 200, tenant, source, attached: true, previousBillingTenantId: target.subscriptionBillingTenantId || null };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    if (!result.unchanged) {
      invalidateFeatureCache(targetId);
      if (result.source?.id) invalidateFeatureCache(result.source.id);
      await auditLog({
        tenantId: 'platform', targetTenantId: targetId, userId: req.user.id,
        userEmail: req.user.email || '', action: 'subscription_sharing_updated',
        model: 'Tenant', recordId: targetId,
        changes: {
          previousBillingTenantId: result.previousBillingTenantId || null,
          billingTenantId: result.tenant.subscriptionBillingTenantId,
          detached: Boolean(result.detached),
        },
        ip: req.ip, severity: 'warning',
      }).catch(() => {});
    }
    return res.json({
      message: result.detached
        ? result.restoredStandaloneSnapshot
          ? 'Business returned to its saved standalone subscription.'
          : 'Business detached. No standalone billing snapshot was available, so its current plan and term were retained.'
        : result.attached ? `Subscription billing linked to ${result.source.name}.` : 'Subscription sharing is already set as requested.',
      subscriptionBillingTenantId: result.tenant.subscriptionBillingTenantId || null,
      billingBusinessName: result.source?.name || null,
      tenant: result.tenant,
    });
  } catch (error) {
    console.error('Subscription sharing update failed:', error);
    return res.status(500).json({ error: 'Could not update subscription sharing.' });
  }
});

router.put("/tenants/:id/status", authenticateToken, requirePlatformAdmin, changeTenantStatus);
router.patch("/tenants/:id/status", authenticateToken, requirePlatformAdmin, changeTenantStatus);
router.post("/tenants/:id/suspend", authenticateToken, requirePlatformAdmin, (req, res) => changeTenantStatus(req, res, "suspended"));
router.post("/tenants/:id/activate", authenticateToken, requirePlatformAdmin, (req, res) => changeTenantStatus(req, res, "active"));
router.put("/subscriptions/:id", authenticateToken, requirePlatformAdmin, updateSubscription);
router.patch("/subscriptions/:id", authenticateToken, requirePlatformAdmin, updateSubscription);

// My subscription
router.get("/subscription", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenantId = req.user?.tenantId;
    if (!tenantId) return res.json({ plan: "free", cycle: "monthly", renews_on: null });
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, include: { plan: true } });
    res.json({ plan: tenant?.plan?.name || "free", cycle: tenant?.plan?.billingCycle || "monthly", renews_on: null });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Renewal status
router.get("/renewal-status", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    res.json({ state: "active", days_left: 30 });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Payment methods (static)
router.get("/payment-methods", authenticateToken, requirePlatformAdmin, (req, res) => {
  res.json([
    { id: "cash", name: "Cash" },
    { id: "mobile_money", name: "Mobile Money" },
    { id: "card", name: "Visa / MasterCard" },
  ]);
});

// Invite owner
router.post("/invite-owner", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, email, fname, lname, phone, locale } = req.body;
    if (!tenantId || !email || !fname || !lname) return res.status(400).json({ error: "tenantId, email, fname, lname required" });

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return res.status(404).json({ error: "Business not found" });

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: "User already exists" });

    const tempPassword = generateTempPassword(12);
    const hashed = await bcrypt.hash(tempPassword, 12);
    const otp = generateOTP();
    const otpExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const user = await prisma.user.create({
      data: { email, password: hashed, fname, lname, phone, tenantId, role: "owner", otpCode: otp, otpExpires },
    });

    let emailError = null;
    try {
      const { subject, html } = buildOwnerWelcomeEmail({ ownerFname: fname, businessName: tenant.name, businessId: tenantId, tempPassword, otp, loginUrl: `${frontendOrigin()}/login` });
      await sendMail(email, subject, html);
      await prisma.tenant.update({ where: { id: tenantId }, data: { ownerId: user.id } });
      return res.status(201).json({ message: "Owner invited and email sent", email, tenantId, emailSent: true });
    } catch (e) {
      emailError = e?.message || "Email failed";
      console.warn("invite-owner: email send failed:", emailError);
    }

    await prisma.tenant.update({ where: { id: tenantId }, data: { ownerId: user.id } });
    res.status(201).json({ message: "Owner invited, but email failed", email, tenantId, emailSent: false, emailError, tempPassword, otp });
  } catch (err) {
    console.error("Invite owner error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Re-invite owner
router.post("/reinvite-owner/:tenantId", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params;
    const owner = await prisma.user.findFirst({ where: { tenantId, role: "owner" } });
    if (!owner) return res.status(404).json({ error: "Owner not found for business" });

    const otp = generateOTP();
    const otpExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await prisma.user.update({ where: { id: owner.id }, data: { otpCode: otp, otpExpires } });

    let emailSent = false;
    let emailError = null;
    try {
      await sendMail(owner.email, "Password reset code (OTP)", `<p>Hello ${owner.fname || ""},</p><p>Your reset code: <b>${otp}</b></p><p>Expires in 24 hours.</p>`);
      emailSent = true;
    } catch (e) {
      emailError = e?.message || "Email failed";
      console.warn("reinvite-owner: email send failed:", emailError);
    }

    res.json({
      message: emailSent ? "Owner re-invited and email sent" : "Owner re-invited, but email failed",
      email: owner.email,
      emailSent,
      emailError,
      otp: emailSent ? undefined : otp,
    });
  } catch (err) {
    console.error("Reinvite owner error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Provision tenant (business + owner)
router.get("/provision-owner-businesses", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json({ businesses: [] });
    const owner = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, role: 'owner', isActive: true },
      select: { id: true },
    });
    if (!owner) return res.json({ businesses: [] });
    const businesses = await prisma.tenant.findMany({
      where: {
        subscriptionBillingTenantId: null,
        status: { in: ['active', 'trial'] },
        OR: [
          { ownerId: owner.id },
          { memberships: { some: { userId: owner.id, role: 'owner', isActive: true } } },
        ],
      },
      select: { id: true, name: true, status: true, plan: { select: { id: true, name: true, currency: true, billingCycle: true } }, subscriptionEnd: true },
      orderBy: { name: 'asc' },
    });
    res.json({ businesses: businesses.map(item => ({ ...item, subscriptionEnd: item.subscriptionEnd || null })) });
  } catch (error) {
    console.error('Provision owner businesses lookup error:', error);
    res.status(500).json({ error: 'Could not load this owner’s businesses' });
  }
});

router.post(["/create-tenant", "/provision-tenant"], authenticateToken, requirePlatformAdmin, async (req, res) => {
  let requestedOwnerReuse = false;
  let provisionIdentity = null;
  try {
    const { business, owner } = req.body;
    if (!business?.name?.trim()) return res.status(400).json({ error: "Business name is required" });
    if (!business?.businessType) return res.status(400).json({ error: "Business type is required" });
    if (business?.subscriptionMode !== undefined && !['separate', 'shared'].includes(business.subscriptionMode)) {
      return res.status(400).json({ error: 'Choose a separate or shared subscription.' });
    }
    const subscriptionMode = business?.subscriptionMode === 'shared' ? 'shared' : 'separate';
    if (!business?.planId) return res.status(400).json({ error: "A plan is required for each business, including businesses that share payment billing" });
    const businessPlan = await prisma.plan.findUnique({ where: { id: String(business.planId) } });
    if (!businessPlan) return res.status(404).json({ error: "The selected business plan was not found" });
    const ownerEmail = String(owner?.email || '').trim().toLowerCase();
    requestedOwnerReuse = owner?.reuseExistingAccount === true;
    if (!ownerEmail) return res.status(400).json({ error: "Owner email is required" });
    if (owner?.password && owner.password.length < 12) return res.status(400).json({ error: "Password must be at least 12 characters" });

    const startTrial = business.startTrial === true;
    const trialDays = startTrial ? Number(business.trialDays) : null;
    if (startTrial && (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 3650)) {
      return res.status(400).json({ error: "Trial duration must be a whole number between 1 and 3650 days" });
    }
    const provisionedAt = new Date();
    const trialEndsAt = startTrial ? new Date(provisionedAt.getTime() + trialDays * 24 * 60 * 60 * 1000) : null;

    const marketplace = business.marketplaceProfile;
    const sellerType = String(marketplace?.sellerType || "").trim().toLowerCase();
    const marketplaceCategory = String(marketplace?.category || "").trim().slice(0, 100);
    if (marketplace && (!['supplier', 'manufacturer', 'both'].includes(sellerType) || !marketplaceCategory)) {
      return res.status(400).json({ error: "Choose supplier, manufacturer, or both, and provide a marketplace category." });
    }

    // Country preset: derive currency, timezone, tax and phone defaults for the
    // tenant's country. Explicit per-field values sent by the admin override the
    // preset so a tenant can still be customized at provisioning time.
    const countryCode = String(business.country || "").trim().toUpperCase().slice(0, 2) || null;
    const preset = getCountryPreset(countryCode);
    if (business.country && !preset) {
      return res.status(400).json({ error: "Unknown country. Pick a supported African country." });
    }
    const currency = String(business.currency || preset?.currency || "UGX").trim().toUpperCase().slice(0, 8);
    const timezone = String(business.timezone || preset?.timezone || "Africa/Kampala").trim().slice(0, 64);
    if (!currency || currency.length < 3) return res.status(400).json({ error: "Currency is required" });
    // Tax is intentionally NOT set here — the business owner configures their own
    // tax components/rates in Settings (multi-layer taxes per local law).

    const existingUser = await prisma.user.findFirst({ where: { email: { equals: ownerEmail, mode: 'insensitive' } } });
    const reuseOwnerAccount = requestedOwnerReuse || Boolean(existingUser && existingUser.role === 'owner' && existingUser.isActive);
    if (existingUser && !reuseOwnerAccount) return res.status(409).json({ error: "This email belongs to an existing non-owner or inactive account. Use an active business-owner login to attach this business." });
    if (reuseOwnerAccount && !existingUser) return res.status(404).json({ error: "No existing JibuSales login was found for that email." });
    if (requestedOwnerReuse && existingUser && (existingUser.role !== 'owner' || !existingUser.isActive)) return res.status(400).json({ error: "Only an active business-owner login can be reused." });

    let billingSource = null;
    if (subscriptionMode === 'shared') {
      if (!reuseOwnerAccount || !existingUser || existingUser.role !== 'owner' || !existingUser.isActive) {
        return res.status(400).json({ error: 'Shared subscription billing requires an active existing owner login.' });
      }
      const sourceId = String(business.subscriptionBillingTenantId || '').trim();
      if (!sourceId) return res.status(400).json({ error: 'Choose the existing business whose subscription will cover this business.' });
      billingSource = await prisma.tenant.findFirst({
        where: {
          id: sourceId,
          subscriptionBillingTenantId: null,
          OR: [
            { ownerId: existingUser.id },
            { memberships: { some: { userId: existingUser.id, role: 'owner', isActive: true } } },
          ],
        },
        include: { plan: true },
      });
      if (!billingSource) return res.status(400).json({ error: 'The selected billing business is not linked to this owner or already shares another subscription.' });
      if (!billingSource.planId || !billingSource.plan) return res.status(400).json({ error: 'The selected billing business has no subscription plan to share.' });
      if (business.startTrial === true) return res.status(400).json({ error: 'A shared subscription cannot start a separate trial. Its billing business controls the active term.' });
    }

    const slug = (business.slug || business.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    provisionIdentity = { slug, businessName: business.name, ownerEmail };
    const alreadyProvisioned = await findProvisionedTenantForOwner(provisionIdentity);
    if (alreadyProvisioned) return res.status(200).json(alreadyProvisionedPayload(alreadyProvisioned, ownerEmail));

    const parsedName = splitName(owner.name || `${existingUser?.fname || ''} ${existingUser?.lname || ''}`);
    const ownerFname = existingUser?.fname || owner.fname || parsedName.fname || ownerEmail.split("@")[0];
    const ownerLname = existingUser?.lname || owner.lname || parsedName.lname || "";

    const tempPassword = reuseOwnerAccount ? null : (owner.password || generateTempPassword(12));
    const hashed = reuseOwnerAccount ? null : await bcrypt.hash(tempPassword, 12);
    const otp = reuseOwnerAccount ? null : generateOTP();
    const otpExpires = reuseOwnerAccount ? null : new Date(Date.now() + 24 * 60 * 60 * 1000);

    const { tenant, reusedOwnerAccount } = await prisma.$transaction(async (tx) => {
      const createdTenant = await tx.tenant.create({
        data: {
          name: business.name,
          slug,
          email: business.email || ownerEmail,
          phone: business.phone || null,
          address: business.address,
          businessType: business.businessType || null,
          status: billingSource ? billingSource.status : startTrial ? "trial" : "active",
          planId: business.planId,
          subscriptionStart: billingSource ? billingSource.subscriptionStart : startTrial ? provisionedAt : null,
          subscriptionEnd: billingSource?.subscriptionEnd || null,
          trialEndsAt: billingSource ? billingSource.trialEndsAt : trialEndsAt,
          ...(billingSource ? {
            subscriptionBillingTenantId: billingSource.id,
            customPrice: billingSource.customPrice,
            customCurrency: billingSource.customCurrency,
            customBillingCycle: billingSource.customBillingCycle,
            monthlyServiceFee: billingSource.monthlyServiceFee,
            annualServiceFee: billingSource.annualServiceFee,
            staticIpFee: billingSource.staticIpFee,
            billingChargeMode: billingSource.billingChargeMode,
            gracePeriodDays: billingSource.gracePeriodDays,
            readOnlyPeriodDays: billingSource.readOnlyPeriodDays,
            reminderDaysBeforeDue: billingSource.reminderDaysBeforeDue,
            paymentReminderStatus: billingSource.paymentReminderStatus,
          } : {}),
          country: countryCode,
          currency,
          timezone,
          dateFormat: "DD/MM/YY",
        },
      });

      const user = reuseOwnerAccount ? existingUser : await tx.user.create({
        data: { email: ownerEmail, password: hashed, fname: ownerFname, lname: ownerLname, phone: owner.phone, tenantId: createdTenant.id, role: "owner", otpCode: otp, otpExpires },
      });

      await tx.tenant.update({ where: { id: createdTenant.id }, data: { ownerId: user.id } });
      await tx.tenantMembership.upsert({
        where: { userId_tenantId: { userId: user.id, tenantId: createdTenant.id } },
        create: { userId: user.id, tenantId: createdTenant.id, role: 'owner', isActive: true, grantedById: req.user.id },
        update: { role: 'owner', isActive: true, grantedById: req.user.id },
      });
      await ensureTenantAccountingSetup(tx, { tenantId: createdTenant.id, userId: user.id, enableNewSetups: true });
      if (marketplace) {
        await tx.procurementProfile.create({ data: {
          tenantId: createdTenant.id,
          sellerType,
          category: marketplaceCategory,
          description: String(marketplace.description || "").trim().slice(0, 2000),
          discoverable: true,
        } });
        const marketplaceFeature = await tx.feature.findUnique({ where: { name: 'procurement.seller' }, select: { id: true } });
        if (!marketplaceFeature) throw new Error('Supplier Marketplace · Seller is not installed. Apply the procurement access migration before provisioning a seller.');
        await tx.tenantFeature.upsert({
          where: { tenantId_featureId: { tenantId: createdTenant.id, featureId: marketplaceFeature.id } },
          create: { tenantId: createdTenant.id, featureId: marketplaceFeature.id, enabled: true },
          update: { enabled: true },
        });
      }

      return { tenant: createdTenant, user, reusedOwnerAccount: reuseOwnerAccount };
    });

    // Audit log: tenant provisioning (critical SaaS admin operation)
    auditLog({
      tenantId: "platform",
      targetTenantId: tenant.id,
      userId: req.user?.id || "unknown",
      userEmail: req.user?.email || "",
      action: "create_sensitive",
      model: "Tenant",
      recordId: tenant.id,
      changes: {
        data: {
          businessName: business.name,
          businessType: business.businessType,
          country: countryCode,
          currency,
          timezone,
          marketplaceSellerType: marketplace ? sellerType : null,
          marketplaceCategory: marketplace ? marketplaceCategory : null,
          ownerEmail,
          reusedOwnerAccount: reuseOwnerAccount,
          subscriptionMode,
          subscriptionBillingTenantId: billingSource?.id || null,
          planId: tenant.planId,
          status: tenant.status,
          trialDays: startTrial ? trialDays : null,
          trialEndsAt: tenant.trialEndsAt,
          slug: tenant.slug,
        }
      },
      ip: req.ip || req.connection?.remoteAddress,
      severity: "critical",
    }).catch(() => {});

    let emailSent = false;
    let emailMessageId = null;
    let emailError = null;
    try {
      const emailContent = buildOwnerWelcomeEmail({
        ownerFname,
        businessName: business.name,
        businessId: tenant.id,
        tempPassword,
        otp,
        loginUrl: `${frontendOrigin()}/login`,
        existingAccount: reuseOwnerAccount,
      });
      const delivery = await sendMail(ownerEmail, emailContent.subject, emailContent.html);
      emailSent = true;
      emailMessageId = delivery?.messageId || null;
    } catch (error) {
      emailError = error?.message || "Email delivery failed";
      console.warn("Provision tenant: owner email send failed:", emailError);
    }

    res.status(201).json({
      message: emailSent ? "Tenant provisioned and owner setup email accepted by the email provider." : "Tenant provisioned, but the owner setup email could not be sent.",
      tenantId: tenant.id,
      slug: tenant.slug,
      status: tenant.status,
      subscriptionMode,
      subscriptionBillingTenantId: billingSource?.id || null,
      subscriptionBillingBusinessName: billingSource?.name || null,
      planName: billingSource?.plan?.name || null,
      trialDays: startTrial ? trialDays : null,
      trialEndsAt: tenant.trialEndsAt,
      ownerEmail,
      reusedOwnerAccount,
      emailSent,
      emailMessageId,
      emailError,
      marketplaceProfileCreated: Boolean(marketplace),
      tempPassword,
      otp,
    });
  } catch (err) {
    if (err?.code === "P2002") {
      const target = Array.isArray(err.meta?.target) ? err.meta.target.join(", ") : err.meta?.target;
      const conflictModel = String(err.meta?.modelName || "record");
      console.warn("Provision tenant unique constraint conflict:", {
        model: conflictModel,
        fields: target || "unknown",
        reusingOwnerLogin: requestedOwnerReuse,
      });
      if (String(target || '').toLowerCase().includes('slug')) {
        if (provisionIdentity) {
          try {
            const alreadyProvisioned = await findProvisionedTenantForOwner(provisionIdentity);
            if (alreadyProvisioned) return res.status(200).json(alreadyProvisionedPayload(alreadyProvisioned, provisionIdentity.ownerEmail));
          } catch (lookupError) {
            console.error("Could not verify idempotent tenant provisioning retry:", lookupError?.code || lookupError?.message || "Unknown lookup error");
          }
        }
        return res.status(409).json({ error: "That business URL is already in use. Choose a different business URL." });
      }
      if (err.meta?.modelName === 'User') {
        return res.status(409).json({ error: requestedOwnerReuse
          ? "The existing owner login could not be attached because it changed during provisioning. Refresh the owner details and try again."
          : "An owner login with this email already exists. Choose the existing owner login option to attach the business." });
      }
      if (String(target || '').toLowerCase().includes('email')) {
        if (conflictModel === 'Tenant') {
          return res.status(409).json({ error: "The database still has a unique constraint on business contact email (Tenant.email). Restart the backend so its schema repair can remove it, then retry." });
        }
        return res.status(409).json({ error: `A unique email constraint on ${conflictModel}.${target} blocked provisioning. The owner login was not changed; check the backend conflict log for the exact field.` });
      }
      return res.status(409).json({ error: `This business conflicts with an existing ${target || "unique value"}. Check the business details and try again.` });
    }
    console.error("Provision tenant error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Me/features — plan features + tenant overrides
router.get("/me/features", authenticateToken, async (req, res) => {
  try {
    const role = req.user?.role;
    if (role === "saas_admin") {
      res.set("Cache-Control", "private, no-store");
      return res.json({ features: [] });
    }

    const tenantId = req.user?.tenantId;
    const featureMap = {};

    if (tenantId) {
      const [effective, catalog, overrides] = await Promise.all([
        getTenantFeatures(tenantId),
        prisma.feature.findMany({ where: { isActive: true }, select: { name: true } }),
        prisma.tenantFeature.findMany({ where: { tenantId }, include: { feature: { select: { name: true } } } }),
      ]);
      const overrideNames = new Set(overrides.map((row) => row.feature?.name).filter(Boolean));
      catalog.forEach(({ name }) => {
        featureMap[name] = {
          enabled: effective.has(name),
          source: overrideNames.has(name) ? "override" : "plan",
        };
      });
    }

    res.set("Cache-Control", "private, no-store");
    res.json({ features: featureMap });
  } catch (err) {
    console.error("Me/features error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Me/profile
router.get("/me/profile", authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { tenant: true } });
    if (!user) return res.status(404).json({ error: "User not found" });
    const { password: _, ...safe } = user;
    res.json(safe);
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Re-seed default categories for all existing tenants
router.post("/reseed-categories", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { getDefaultCategoryDefinitionsForBusinessType } = await import("../utils/categoryDefaults.js");

    const tenants = await prisma.tenant.findMany({
      select: { id: true, name: true, businessType: true },
    });

    const results = [];
    let totalCreated = 0;

    for (const tenant of tenants) {
      const definitions = getDefaultCategoryDefinitionsForBusinessType(tenant.businessType || "other");
      let created = 0;

      for (const cat of definitions) {
        const existing = await prisma.category.findUnique({
          where: {
            tenantId_slug: {
              tenantId: tenant.id,
              slug: cat.slug,
            },
          },
        });
        if (!existing) {
          await prisma.category.create({
            data: {
              name: cat.name,
              slug: cat.slug,
              categoryType: cat.categoryType || "product",
              tenantId: tenant.id,
            },
          });
          created++;
        }
      }

      results.push({ tenant: tenant.name, businessType: tenant.businessType || "other", added: created });
      totalCreated += created;
    }

    res.json({
      message: `Re-seeded categories for ${tenants.length} tenants. ${totalCreated} new categories added.`,
      results,
      totalCreated,
    });
  } catch (err) {
    console.error("Re-seed categories error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Email Marketing Admin Routes

// Get all email quotas (admin view)
router.get("/email-quotas", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 50, search } = req.query;

    const where = {};
    if (search) {
      where.tenant = {
        name: {
          contains: search,
          mode: 'insensitive',
        },
      };
    }

    const [quotas, total] = await Promise.all([
      prisma.emailQuota.findMany({
        where,
        include: {
          tenant: {
            select: { id: true, name: true, email: true, status: true },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.emailQuota.count({ where }),
    ]);

    res.json({
      quotas: quotas.map(q => ({
        id: q.id,
        tenantId: q.tenantId,
        tenantName: q.tenant.name,
        tenantEmail: q.tenant.email,
        tenantStatus: q.tenant.status,
        emailsIncluded: q.emailsIncluded,
        emailsSent: q.emailsSent,
        emailsBilled: q.emailsBilled,
        isFree: q.isFree,
        quotaRenewalDate: q.quotaRenewalDate,
        notes: q.notes,
        createdAt: q.createdAt,
        updatedAt: q.updatedAt,
      })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (err) {
    console.error("Email quotas list error:", err);
    res.status(500).json({ error: "Could not load email quotas." });
  }
});

// Update tenant email quota
router.put("/email-quotas/:tenantId", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { emailsIncluded, isFree, quotaRenewalDate, notes } = req.body;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found." });
    }

    const updateData = { updatedAt: new Date() };
    if (emailsIncluded !== undefined) {
      if (!Number.isInteger(emailsIncluded) || emailsIncluded < 0) {
        return res.status(400).json({ error: "Emails included must be a non-negative integer." });
      }
      updateData.emailsIncluded = emailsIncluded;
    }
    if (isFree !== undefined) updateData.isFree = Boolean(isFree);
    if (quotaRenewalDate !== undefined) {
      if (quotaRenewalDate === null) {
        updateData.quotaRenewalDate = null;
      } else {
        const date = new Date(quotaRenewalDate);
        if (isNaN(date.getTime())) {
          return res.status(400).json({ error: "Invalid quota renewal date." });
        }
        updateData.quotaRenewalDate = date;
      }
    }
    if (notes !== undefined) updateData.notes = notes ? String(notes).slice(0, 500) : null;

    const quota = await prisma.emailQuota.upsert({
      where: { tenantId },
      create: {
        id: randomUUID(),
        tenantId,
        emailsIncluded: updateData.emailsIncluded || 100,
        emailsSent: 0,
        emailsBilled: 0,
        isFree: updateData.isFree !== undefined ? updateData.isFree : true,
        quotaRenewalDate: updateData.quotaRenewalDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        notes: updateData.notes,
        updatedAt: new Date(),
      },
      update: updateData,
    });

    res.json({ quota });
  } catch (err) {
    console.error("Email quota update error:", err);
    res.status(500).json({ error: "Could not update email quota." });
  }
});

// Get email billing records
router.get("/email-billing", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 50, tenantId, startDate, endDate } = req.query;

    const where = {};
    if (tenantId) where.tenantId = tenantId;
    if (startDate || endDate) {
      where.billingDate = {};
      if (startDate) where.billingDate.gte = new Date(startDate);
      if (endDate) where.billingDate.lte = new Date(endDate);
    }

    const [records, total] = await Promise.all([
      prisma.emailBillingRecord.findMany({
        where,
        include: {
          tenant: {
            select: { id: true, name: true },
          },
        },
        orderBy: { billingDate: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.emailBillingRecord.count({ where }),
    ]);

    res.json({
      records: records.map(r => ({
        id: r.id,
        tenantId: r.tenantId,
        tenantName: r.tenant.name,
        campaignId: r.campaignId,
        emailsSent: r.emailsSent,
        ratePerEmail: r.ratePerEmail,
        totalAmount: r.totalAmount,
        currency: r.currency,
        billingDate: r.billingDate,
        invoiceReference: r.invoiceReference,
        createdAt: r.createdAt,
      })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (err) {
    console.error("Email billing records error:", err);
    res.status(500).json({ error: "Could not load email billing records." });
  }
});

// Update email pricing configuration
router.put("/email-pricing", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { ratePerEmail, currency } = req.body;

    if (ratePerEmail !== undefined) {
      if (!Number.isFinite(ratePerEmail) || ratePerEmail <= 0) {
        return res.status(400).json({ error: "Rate per email must be a positive number." });
      }
    }

    if (currency !== undefined) {
      if (!currency || typeof currency !== 'string' || currency.length !== 3) {
        return res.status(400).json({ error: "Currency must be a valid 3-letter code (e.g., UGX, KES, USD)." });
      }
    }

    // In a full implementation, this would be stored in a configuration table
    // For now, we'll return the updated configuration
    const pricing = {
      ratePerEmail: ratePerEmail || 50,
      currency: currency || 'UGX',
    };

    res.json({ pricing });
  } catch (err) {
    console.error("Email pricing update error:", err);
    res.status(500).json({ error: "Could not update email pricing." });
  }
});

// Get email marketing statistics
router.get("/email-marketing-stats", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [
      totalQuotas,
      totalCampaigns,
      totalEmailsSent,
      totalEmailsBilled,
      recentCampaigns,
      activeTenants,
    ] = await Promise.all([
      prisma.emailQuota.count(),
      prisma.emailCampaign.count(),
      prisma.emailQuota.aggregate({
        _sum: { emailsSent: true },
      }),
      prisma.emailQuota.aggregate({
        _sum: { emailsBilled: true },
      }),
      prisma.emailCampaign.count({
        where: { createdAt: { gte: thirtyDaysAgo } },
      }),
      prisma.emailQuota.count({
        where: {
          tenant: { status: 'active' },
        },
      }),
    ]);

    const totalRevenue = await prisma.emailBillingRecord.aggregate({
      _sum: { totalAmount: true },
    });

    res.json({
      overview: {
        totalQuotas,
        totalCampaigns,
        totalEmailsSent: totalEmailsSent._sum.emailsSent || 0,
        totalEmailsBilled: totalEmailsBilled._sum.emailsBilled || 0,
        totalRevenue: totalRevenue._sum.totalAmount || 0,
        recentCampaigns,
        activeTenants,
      },
    });
  } catch (err) {
    console.error("Email marketing stats error:", err);
    res.status(500).json({ error: "Could not load email marketing statistics." });
  }
});

export default router;
