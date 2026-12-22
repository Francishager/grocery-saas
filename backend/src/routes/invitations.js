import { Router } from "express";
import crypto from "crypto";
import prisma from "../db.js";
import { authenticateToken, requirePlatformAdmin } from "../../middleware/auth.js";
import { sendMail } from "../../mailer.js";
import { auditLog } from "../utils/audit.js";
import { ensureTenantAccountingSetup } from "../services/tenantAccountingSetupService.js";
import { getJwtSecret } from "../utils/jwtSecret.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { createSessionTokens } from "../utils/sessionTokens.js";
import { listCountryPresets, resolveTenantLocale } from "../utils/countryPresets.js";

const router = Router();
const invitationAttemptLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12, keyGenerator: (req) => req.headers?.['cf-connecting-ip'] || req.ip || req.socket?.remoteAddress || 'unknown' });

function generateOTP() {
  return String(crypto.randomInt(100000, 1000000));
}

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

function businessDetail(message, label) {
  const match = String(message || "").match(new RegExp(`^${label}:\\s*(.+)$`, "im"));
  return match?.[1]?.trim() || "";
}

function invitationPublicFields(inv, plan = null) {
  return {
    valid: true,
    email: inv.email,
    name: inv.name,
    phone: inv.phone,
    tenantId: inv.tenantId,
    planId: inv.planId,
    planName: plan?.name || null,
    businessName: businessDetail(inv.message, "Business name"),
    businessLocation: businessDetail(inv.message, "Business location"),
    businessPhone: businessDetail(inv.message, "Business phone"),
    message: inv.message,
  };
}

function createTokens(user) {
  return createSessionTokens(
    { id: user.id, email: user.email, role: user.role, tenantId: user.tenantId, isPlatformUser: user.role === "saas_admin", authTokenVersion: user.authTokenVersion || 0 },
    getJwtSecret()
  );
}

// List invitations
router.get("/", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { status, page = 1, limit = 50 } = req.query;
    const where = {};
    if (status) where.status = status;

    const invitations = await prisma.invitation.findMany({
      where,
      include: { tenant: { select: { name: true, slug: true } }, createdBy: { select: { fname: true, lname: true, email: true } } },
      orderBy: { createdAt: "desc" },
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit),
    });
    const total = await prisma.invitation.count({ where });
    const planIds = [...new Set(invitations.map((inv) => inv.planId).filter(Boolean))];
    const plans = planIds.length
      ? await prisma.plan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true } })
      : [];
    const planNames = new Map(plans.map((plan) => [plan.id, plan.name]));

    const [pending, accepted, expired, cancelled] = await Promise.all([
      prisma.invitation.count({ where: { status: "pending" } }),
      prisma.invitation.count({ where: { status: "accepted" } }),
      prisma.invitation.count({ where: { status: "expired" } }),
      prisma.invitation.count({ where: { status: "cancelled" } }),
    ]);

    res.json({
      invitations: invitations.map((inv) => ({ ...inv, planName: inv.planId ? planNames.get(inv.planId) || null : null })),
      total,
      stats: { pending, accepted, expired, cancelled, total: pending + accepted + expired + cancelled },
    });
  } catch (err) {
    console.error("List invitations error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Create invitation
router.post("/", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { email, name, phone, tenantId, planId, message, businessName, businessLocation, businessPhone } = req.body;
    if (!email) return res.status(400).json({ error: "Email required" });

    const token = crypto.randomBytes(32).toString("hex");
    const otpCode = generateOTP();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    const businessDetails = [
      businessName && `Business name: ${businessName}`,
      businessLocation && `Business location: ${businessLocation}`,
      businessPhone && `Business phone: ${businessPhone}`,
    ].filter(Boolean);
    const invitationMessage = [message, ...businessDetails].filter(Boolean).join("\n\n");

    const invitation = await prisma.invitation.create({
      data: { email, name, phone, token, otpCode, expiresAt, tenantId, planId, message: invitationMessage || null, createdById: req.user.id, status: "pending" },
    });

    let emailSent = false;
    let emailError = null;
    const plan = planId ? await prisma.plan.findUnique({ where: { id: planId } }) : null;
    const displayBusinessName = businessName || businessDetail(invitationMessage, "Business name");
    try {
      const frontUrl = process.env.FRONTEND_ORIGIN || "https://core.jibusales.app";
      const acceptUrl = `${frontUrl}/accept-invitation/${token}`;
      await sendMail(email, "You're invited to join",
        `<p>Hello ${name || ""},</p>
         <p>You've been invited to join jibuSales${displayBusinessName ? ` for <b>${displayBusinessName}</b>` : ""}.</p>
         ${plan ? `<p><b>Plan:</b> ${plan.name}</p>` : ""}
         <p><b>Your verification code (OTP):</b> ${otpCode}</p>
         <p><a href="${acceptUrl}">Accept Invitation</a></p>
         <p>This invitation expires in 7 days.</p>`);
      emailSent = true;
    } catch (e) {
      emailError = e?.message || "Email failed";
      console.error("Invitation email send failed:", emailError);
    }

    res.status(201).json({
      message: emailSent ? "Invitation created and email sent" : "Invitation created, but email failed",
      invitation,
      otpCode: emailSent ? undefined : otpCode,
      emailSent,
      emailError,
    });
  } catch (err) {
    console.error("Create invitation error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Country presets (public) - lets the invitation acceptance page offer every
// supported country and preview the currency/timezone it will auto-fill.
router.get("/country-presets", async (req, res) => {
  res.json({ countries: listCountryPresets() });
});

// Cancel invitation
router.post("/:id/cancel", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const invitation = await prisma.invitation.update({ where: { id: req.params.id }, data: { status: "cancelled" } });
    res.json({ message: "Invitation cancelled", invitation });
  } catch (err) {
    console.error("Cancel invitation error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Resend invitation
router.post("/:id/resend", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const inv = await prisma.invitation.findUnique({ where: { id: req.params.id } });
    if (!inv) return res.status(404).json({ error: "Invitation not found" });

    const newToken = crypto.randomBytes(32).toString("hex");
    const newOtp = generateOTP();
    const newExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await prisma.invitation.update({ where: { id: inv.id }, data: { token: newToken, otpCode: newOtp, expiresAt: newExpiry, status: "pending" } });

    let emailSent = false;
    let emailError = null;
    try {
      const frontUrl = process.env.FRONTEND_ORIGIN || "https://core.jibusales.app";
      const businessName = businessDetail(inv.message, "Business name");
      await sendMail(inv.email, "Invitation resent",
        `<p>Hello ${inv.name || ""},</p>
         <p>Your invitation${businessName ? ` for <b>${businessName}</b>` : ""} has been resent.</p>
         <p><b>Your new verification code (OTP):</b> ${newOtp}</p>
         <p><a href="${frontUrl}/accept-invitation/${newToken}">Accept Invitation</a></p>`);
      emailSent = true;
    } catch (e) {
      emailError = e?.message || "Email failed";
      console.warn("Resend email failed:", emailError);
    }

    res.json({
      message: emailSent ? "Invitation resent and email sent" : "Invitation resent, but email failed",
      emailSent,
      emailError,
      otpCode: emailSent ? undefined : newOtp,
    });
  } catch (err) {
    console.error("Resend invitation error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Accept invitation (public - token based)
router.post("/accept", invitationAttemptLimiter, async (req, res) => {
  try {
    const { token, otp, password, name, fname, lname, phone, businessName, country, currency, timezone } = req.body;
    if (!token || !otp || !password) return res.status(400).json({ error: "token, otp and password required" });
    if (String(password).length < 12) return res.status(400).json({ error: "Password must be at least 12 characters" });

    const inv = await prisma.invitation.findUnique({ where: { token } });
    if (!inv) return res.status(404).json({ error: "Invalid invitation token" });
    if (inv.status !== "pending") return res.status(400).json({ error: "Invitation already used" });
    if (new Date(inv.expiresAt) < new Date()) return res.status(400).json({ error: "Invitation expired" });
    if (inv.otpCode !== otp) return res.status(400).json({ error: "Invalid OTP" });

    const existingUser = await prisma.user.findUnique({ where: { email: inv.email } });
    if (existingUser) return res.status(409).json({ error: "User already exists" });

    const finalBusinessName = businessName || businessDetail(inv.message, "Business name");
    let tenantId = inv.tenantId;
    if (!tenantId && finalBusinessName) {
      const slug = finalBusinessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
      let locale;
      try {
        locale = resolveTenantLocale({ country, currency, timezone });
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      const tenant = await prisma.$transaction(async (tx) => {
        const created = await tx.tenant.create({
          data: { name: finalBusinessName, slug, email: inv.email, phone: phone || inv.phone || businessDetail(inv.message, "Business phone"), address: businessDetail(inv.message, "Business location") || undefined, status: "active", planId: inv.planId, dateFormat: "DD/MM/YY", ...locale },
        });
        await ensureTenantAccountingSetup(tx, { tenantId: created.id, userId: null, enableNewSetups: true });
        return created;
      });
      tenantId = tenant.id;
    }

    const hashed = await (await import("bcryptjs")).default.hash(password, 12);
    const parsedName = splitName(name);
    const user = await prisma.user.create({
      data: {
        email: inv.email,
        password: hashed,
        fname: fname || parsedName.fname || inv.name || inv.email.split("@")[0],
        lname: lname || parsedName.lname || "",
        phone: phone || inv.phone,
        tenantId,
        role: "owner",
      },
    });
    await auditLog({
      tenantId: tenantId || "platform",
      targetTenantId: tenantId || null,
      userId: "system:invitation-acceptance",
      userEmail: "JibuSales invitation service",
      subjectUserId: user.id,
      subjectEmail: user.email,
      action: "user_account_created",
      model: "User",
      recordId: user.id,
      changes: { role: user.role, source: "invitation" },
      ip: req.headers?.["cf-connecting-ip"] || req.ip || req.socket?.remoteAddress,
    });
    if (tenantId) await prisma.tenant.update({ where: { id: tenantId }, data: { ownerId: user.id } });

    await prisma.invitation.update({ where: { id: inv.id }, data: { status: "accepted", acceptedAt: new Date(), tenantId } });

    const tokens = createTokens(user);
    const tenant = tenantId ? await prisma.tenant.findUnique({ where: { id: tenantId } }) : null;

    res.status(201).json({
      message: "Invitation accepted",
      user: { id: user.id, email: user.email, name: `${user.fname || ""} ${user.lname || ""}`.trim(), role: user.role, tenantId: user.tenantId },
      tokens,
      tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug } : null,
    });
  } catch (err) {
    console.error("Accept invitation error:", err);
    res.status(500).json({ error: "Internal server error", detail: err.message });
  }
});

// Validate token (public) - frontend compatible alias
router.get("/token/:token", invitationAttemptLimiter, async (req, res) => {
  try {
    const inv = await prisma.invitation.findUnique({ where: { token: req.params.token } });
    if (!inv) return res.status(404).json({ error: "Invalid token" });
    if (inv.status !== "pending") return res.status(400).json({ error: "Invitation already used", status: inv.status });
    if (new Date(inv.expiresAt) < new Date()) return res.status(400).json({ error: "Invitation expired" });
    const plan = inv.planId ? await prisma.plan.findUnique({ where: { id: inv.planId } }) : null;
    res.json(invitationPublicFields(inv, plan));
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Validate token (public) - original endpoint
router.get("/validate/:token", invitationAttemptLimiter, async (req, res) => {
  try {
    const inv = await prisma.invitation.findUnique({ where: { token: req.params.token } });
    if (!inv) return res.status(404).json({ error: "Invalid token" });
    if (inv.status !== "pending") return res.status(400).json({ error: "Invitation already used", status: inv.status });
    if (new Date(inv.expiresAt) < new Date()) return res.status(400).json({ error: "Invitation expired" });
    const plan = inv.planId ? await prisma.plan.findUnique({ where: { id: inv.planId } }) : null;
    res.json(invitationPublicFields(inv, plan));
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Invitation stats
router.get("/stats", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [pending, accepted, expired, cancelled] = await Promise.all([
      prisma.invitation.count({ where: { status: "pending" } }),
      prisma.invitation.count({ where: { status: "accepted" } }),
      prisma.invitation.count({ where: { status: "expired" } }),
      prisma.invitation.count({ where: { status: "cancelled" } }),
    ]);
    res.json({ pending, accepted, expired, cancelled, total: pending + accepted + expired + cancelled });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
