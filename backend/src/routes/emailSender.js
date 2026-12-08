import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import prisma from '../db.js';
import { authenticateToken, requireTenant } from '../../middleware/auth.js';
import { requireAnyFeature } from '../../middleware/featureCheck.js';
import { sendMail } from '../../mailer.js';

const router = Router();
const access = [authenticateToken, requireTenant, requireAnyFeature(['crm'])];

// Get tenant's current sender email configuration
router.get('/config', ...access, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        emailSender: true,
        emailSenderVerified: true,
        emailSenderVerifiedAt: true,
      },
    });

    res.json({
      senderEmail: tenant?.emailSender || null,
      verified: tenant?.emailSenderVerified || false,
      verifiedAt: tenant?.emailSenderVerifiedAt || null,
    });
  } catch (error) {
    console.error('Email sender config fetch error:', error);
    res.status(500).json({ error: 'Could not load sender configuration.' });
  }
});

// Request sender email verification
router.post('/verify', ...access, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }

    // Generate verification token
    const token = randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Create verification record
    const verification = await prisma.emailSenderVerification.create({
      data: {
        id: randomUUID(),
        tenantId,
        email: email.toLowerCase().trim(),
        status: 'pending',
        token,
        expiresAt,
        sentAt: new Date(),
      },
    });

    // Send verification email
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    });

    const verificationUrl = `${process.env.FRONTEND_ORIGIN || 'https://core.jibusales.app'}/settings/email-verify?token=${token}`;

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #1e40af;">Verify Your Sender Email</h2>
        <p>Hello,</p>
        <p>You requested to verify <strong>${email}</strong> as a sender email for <strong>${tenant?.name}</strong> on JibuSales.</p>
        <p>Please click the button below to verify this email address:</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${verificationUrl}" style="background-color: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block; font-weight: bold;">
            Verify Email Address
          </a>
        </div>
        <p>Or copy and paste this link into your browser:</p>
        <p style="word-break: break-all; color: #666;">${verificationUrl}</p>
        <p style="color: #666; font-size: 12px; margin-top: 20px;">
          This link will expire in 24 hours.<br>
          If you didn't request this verification, you can safely ignore this email.
        </p>
      </div>
    `;

    await sendMail(email, 'Verify Your Sender Email - JibuSales', html);

    res.json({
      message: 'Verification email sent.',
      email: email.toLowerCase().trim(),
      expiresAt,
    });
  } catch (error) {
    console.error('Email sender verification request error:', error);
    res.status(500).json({ error: 'Could not send verification email.' });
  }
});

// Complete verification
router.post('/verify/complete', ...access, async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({ error: 'Verification token is required.' });
    }

    // Find verification record
    const verification = await prisma.emailSenderVerification.findFirst({
      where: {
        token,
        status: 'pending',
        expiresAt: { gt: new Date() },
      },
    });

    if (!verification) {
      return res.status(400).json({ error: 'Invalid or expired verification token.' });
    }

    // Update verification status
    await prisma.emailSenderVerification.update({
      where: { id: verification.id },
      data: {
        status: 'verified',
        verifiedAt: new Date(),
      },
    });

    // Update tenant configuration
    await prisma.tenant.update({
      where: { id: verification.tenantId },
      data: {
        emailSender: verification.email,
        emailSenderVerified: true,
        emailSenderVerifiedAt: new Date(),
      },
    });

    res.json({
      message: 'Email verified successfully.',
      email: verification.email,
    });
  } catch (error) {
    console.error('Email sender verification complete error:', error);
    res.status(500).json({ error: 'Could not complete verification.' });
  }
});

// Update sender email (already verified)
router.put('/config', ...access, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    // Check if this email has been verified for this tenant
    const verification = await prisma.emailSenderVerification.findFirst({
      where: {
        tenantId,
        email: email.toLowerCase().trim(),
        status: 'verified',
      },
    });

    if (!verification) {
      return res.status(400).json({ error: 'Email address not verified. Please verify first.' });
    }

    // Update tenant configuration
    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        emailSender: email.toLowerCase().trim(),
        emailSenderVerified: true,
        emailSenderVerifiedAt: verification.verifiedAt,
      },
    });

    res.json({
      message: 'Sender email updated.',
      email: email.toLowerCase().trim(),
    });
  } catch (error) {
    console.error('Email sender config update error:', error);
    res.status(500).json({ error: 'Could not update sender configuration.' });
  }
});

// Clear sender email (revert to default)
router.delete('/config', ...access, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        emailSender: null,
        emailSenderVerified: false,
        emailSenderVerifiedAt: null,
      },
    });

    res.json({ message: 'Sender email cleared. Using default sender.' });
  } catch (error) {
    console.error('Email sender config clear error:', error);
    res.status(500).json({ error: 'Could not clear sender configuration.' });
  }
});

// Get verification history
router.get('/verifications', ...access, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const verifications = await prisma.emailSenderVerification.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    res.json({ verifications });
  } catch (error) {
    console.error('Email sender verifications fetch error:', error);
    res.status(500).json({ error: 'Could not load verification history.' });
  }
});

export default router;
