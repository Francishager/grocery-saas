import { Router } from 'express';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import prisma from '../db.js';
import { authenticateToken, requirePermission, requireTenant } from '../../middleware/auth.js';
import { requireAnyFeature } from '../../middleware/featureCheck.js';
import { sendMail, verifyMailTransport } from '../../mailer.js';

const router = Router();
const access = [authenticateToken, requireTenant, requireAnyFeature(['crm', 'customers.email_marketing'])];

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Configure multer for memory storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPEG, PNG, GIF, and WebP images are allowed.'));
    }
  },
});

// Pricing configuration (can be overridden by admin)
const DEFAULT_EMAIL_PRICING = {
  ratePerEmail: 50, // UGX per email (approximately $0.013 USD)
  currency: 'UGX',
  freeQuotaDefault: 100, // Free emails per month for new tenants
};

const trackingBaseUrl = () => (process.env.EMAIL_TRACKING_BASE_URL || process.env.PUBLIC_API_URL || process.env.APP_URL || 'https://core.jibusales.app').replace(/\/$/, '');
const trackingSignature = (value) => createHmac('sha256', process.env.JWT_SECRET || 'email-tracking-disabled').update(value).digest('hex');
const validTrackingSignature = (value, signature) => {
  if (!/^[a-f0-9]{64}$/i.test(String(signature || ''))) return false;
  const expected = Buffer.from(trackingSignature(value), 'hex');
  const supplied = Buffer.from(String(signature), 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const isPublicHttpsUrl = (value) => {
  try { return new URL(String(value)).protocol === 'https:'; } catch { return false; }
};

async function refreshCampaignStats(campaignId) {
  const [totalRecipients, sent, opened, clicked, bounced] = await Promise.all([
    prisma.emailCampaignRecipient.count({ where: { campaignId } }),
    prisma.emailCampaignRecipient.count({ where: { campaignId, sentAt: { not: null } } }),
    prisma.emailCampaignRecipient.count({ where: { campaignId, openedAt: { not: null } } }),
    prisma.emailCampaignRecipient.count({ where: { campaignId, clickedAt: { not: null } } }),
    prisma.emailCampaignRecipient.count({ where: { campaignId, bouncedAt: { not: null } } }),
  ]);
  const stats = {
    totalRecipients,
    sent,
    opened,
    clicked,
    bounced,
    openRate: sent ? Number((opened / sent * 100).toFixed(1)) : 0,
    clickRate: sent ? Number((clicked / sent * 100).toFixed(1)) : 0,
  };
  await prisma.emailCampaign.update({ where: { id: campaignId }, data: { stats } });
  return stats;
}

function addEmailTracking(content, recipientId) {
  const baseUrl = trackingBaseUrl();
  const trackedLinks = String(content || '').replace(/href=(['"])(https?:\/\/[^'"]+)\1/gi, (_match, quote, destination) => {
    try {
      const target = new URL(destination);
      if (!['http:', 'https:'].includes(target.protocol)) return `href=${quote}${destination}${quote}`;
      const signature = trackingSignature(`${recipientId}\n${target.href}`);
      const trackingUrl = `${baseUrl}/api/email-marketing/track/click/${encodeURIComponent(recipientId)}?sig=${signature}&url=${encodeURIComponent(target.href)}`;
      return `href=${quote}${trackingUrl}${quote}`;
    } catch {
      return `href=${quote}${destination}${quote}`;
    }
  });
  const signature = trackingSignature(recipientId);
  const pixel = `<img src="${baseUrl}/api/email-marketing/track/open/${encodeURIComponent(recipientId)}?sig=${signature}" width="1" height="1" alt="" style="display:none!important;width:1px;height:1px;border:0" />`;
  const unsubscribeLink = `<p style="font-size:12px;color:#888;margin-top:24px">You are receiving this email because you opted in to marketing emails from this business. <a href="${unsubscribeUrlFor(recipientId)}" style="color:#888">Unsubscribe</a></p>`;
  const withFooter = /<\/body\s*>/i.test(trackedLinks)
    ? trackedLinks.replace(/<\/body\s*>/i, `${unsubscribeLink}</body>`)
    : `${trackedLinks}${unsubscribeLink}`;
  return /<\/body\s*>/i.test(withFooter) ? withFooter.replace(/<\/body\s*>/i, `${pixel}</body>`) : `${withFooter}${pixel}`;
}

const unsubscribeSignature = (recipientId) => trackingSignature(`unsubscribe\n${recipientId}`);
const unsubscribeUrlFor = (recipientId) => `${trackingBaseUrl()}/api/email-marketing/unsubscribe/${encodeURIComponent(recipientId)}?sig=${unsubscribeSignature(recipientId)}`;
const unsubscribePage = (message) => `<!doctype html><html><body style="font-family:sans-serif;padding:2rem"><p>${escapeHtml(message)}</p></body></html>`;

async function applyUnsubscribe(recipientId) {
  const recipient = await prisma.emailCampaignRecipient.findUnique({
    where: { id: recipientId },
    select: { customerId: true, customer: { select: { tenantId: true } } },
  });
  if (!recipient?.customer?.tenantId) return false;
  await prisma.customer.updateMany({
    where: { id: recipient.customerId, tenantId: recipient.customer.tenantId },
    data: { emailConsent: false, emailConsentAt: null },
  });
  await prisma.emailCampaignRecipient.updateMany({
    where: { id: recipientId, status: { not: 'unsubscribed' } },
    data: { status: 'unsubscribed' },
  });
  return true;
}

router.get('/unsubscribe/:recipientId', async (req, res) => {
  const recipientId = String(req.params.recipientId || '');
  const ok = validTrackingSignature(`unsubscribe\n${recipientId}`, req.query.sig) && await applyUnsubscribe(recipientId).catch(() => false);
  res.set('Content-Type', 'text/html; charset=utf-8').status(ok ? 200 : 400)
    .send(unsubscribePage(ok ? 'You have been unsubscribed and will no longer receive marketing emails from this business.' : 'This unsubscribe link is invalid or has expired.'));
});

// Gmail/Yahoo one-click unsubscribe (RFC 8058): mail clients POST List-Unsubscribe=One-Click
router.post('/unsubscribe/:recipientId', async (req, res) => {
  const recipientId = String(req.params.recipientId || '');
  const ok = validTrackingSignature(`unsubscribe\n${recipientId}`, req.query.sig) && await applyUnsubscribe(recipientId).catch(() => false);
  res.status(ok ? 200 : 400).send(ok ? 'Unsubscribed' : 'Invalid unsubscribe link');
});

const trackingPixel = Buffer.from('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'base64');

router.get('/track/open/:recipientId', async (req, res) => {
  const recipientId = String(req.params.recipientId || '');
  if (validTrackingSignature(recipientId, req.query.sig)) {
    try {
      const recipient = await prisma.emailCampaignRecipient.findUnique({ where: { id: recipientId }, select: { campaignId: true, openedAt: true, clickedAt: true } });
      if (recipient && !recipient.openedAt) {
        await prisma.emailCampaignRecipient.updateMany({
          where: { id: recipientId, openedAt: null },
          data: { openedAt: new Date(), ...(recipient.clickedAt ? {} : { status: 'opened' }) },
        });
        await refreshCampaignStats(recipient.campaignId);
      }
    } catch (error) {
      console.error('Campaign open tracking failed:', error.code || error.message);
    }
  }
  res.set({ 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, no-cache, must-revalidate', Pragma: 'no-cache' }).send(trackingPixel);
});

router.get('/track/click/:recipientId', async (req, res) => {
  const recipientId = String(req.params.recipientId || '');
  let destination = 'https://core.jibusales.app';
  try {
    const target = new URL(String(req.query.url || ''));
    if (['http:', 'https:'].includes(target.protocol) && validTrackingSignature(`${recipientId}\n${target.href}`, req.query.sig)) {
      destination = target.href;
      const recipient = await prisma.emailCampaignRecipient.findUnique({ where: { id: recipientId }, select: { campaignId: true, clickedAt: true } });
      if (recipient && !recipient.clickedAt) {
        await prisma.emailCampaignRecipient.updateMany({ where: { id: recipientId, clickedAt: null }, data: { clickedAt: new Date(), status: 'clicked' } });
        await refreshCampaignStats(recipient.campaignId);
      }
    }
  } catch (error) {
    if (error.code) console.error('Campaign click tracking failed:', error.code || error.message);
  }
  res.set('Cache-Control', 'no-store').redirect(302, destination);
});

// Get tenant's email quota
router.get('/quota', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    
    let quota = await prisma.emailQuota.findUnique({
      where: { tenantId },
    });

    // Create quota if it doesn't exist
    if (!quota) {
      quota = await prisma.emailQuota.create({
        data: {
          id: randomUUID(),
          tenantId,
          emailsIncluded: DEFAULT_EMAIL_PRICING.freeQuotaDefault,
          emailsSent: 0,
          emailsBilled: 0,
          isFree: true,
          quotaRenewalDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
          updatedAt: new Date(),
        },
      });
    }

    const remaining = Math.max(0, quota.emailsIncluded - quota.emailsSent);
    const canSend = remaining > 0 || !quota.isFree;

    res.json({
      quota: {
        emailsIncluded: quota.emailsIncluded,
        emailsSent: quota.emailsSent,
        emailsBilled: quota.emailsBilled,
        remaining,
        isFree: quota.isFree,
        quotaRenewalDate: quota.quotaRenewalDate,
        canSend,
        ratePerEmail: DEFAULT_EMAIL_PRICING.ratePerEmail,
        currency: DEFAULT_EMAIL_PRICING.currency,
      },
    });
  } catch (error) {
    console.error('Email quota fetch error:', error);
    res.status(500).json({ error: 'Could not load email quota.' });
  }
});

// List email campaigns
router.get('/campaigns', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { status, page = 1, limit = 25 } = req.query;
    
    const where = { tenantId };
    if (status) where.status = status;

    const [campaigns, total] = await Promise.all([
      prisma.emailCampaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        include: {
          _count: {
            select: { recipients: true },
          },
        },
      }),
      prisma.emailCampaign.count({ where }),
    ]);

    res.json({
      campaigns: campaigns.map(c => ({
        id: c.id,
        name: c.name,
        subject: c.subject,
        status: c.status,
        scheduledFor: c.scheduledFor,
        sentAt: c.sentAt,
        stats: c.stats,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        recipientCount: c._count.recipients,
      })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error('Email campaigns list error:', error);
    res.status(500).json({ error: 'Could not load email campaigns.' });
  }
});

router.get('/recipients', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const search = String(req.query.search || '').trim().slice(0, 120);
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '100'), 10) || 100, 1), 100);
    const where = { tenantId, email: { not: '' } };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }
    const customers = await prisma.customer.findMany({
      where,
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
      take: limit,
    });
    res.json({ customers });
  } catch (error) {
    console.error('Email campaign recipient lookup failed:', error);
    res.status(500).json({ error: 'Could not load campaign recipients.' });
  }
});

// Get single campaign
router.get('/campaigns/:id', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const campaign = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
      include: {
        recipients: {
          take: 50,
          orderBy: { createdAt: 'desc' },
          include: { customer: { select: { name: true } } },
        },
      },
    });

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }

    res.json({
      campaign: {
        id: campaign.id,
        name: campaign.name,
        subject: campaign.subject,
        body: campaign.body,
        status: campaign.status,
        scheduledFor: campaign.scheduledFor,
        sentAt: campaign.sentAt,
        segmentCriteria: campaign.segmentCriteria,
        stats: campaign.stats,
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
        recipients: campaign.recipients.map(recipient => ({
          id: recipient.id,
          name: recipient.customer?.name || recipient.email,
          email: recipient.email,
          status: recipient.status,
          sentAt: recipient.sentAt,
          openedAt: recipient.openedAt,
          clickedAt: recipient.clickedAt,
          bouncedAt: recipient.bouncedAt,
          bounceReason: recipient.bounceReason,
        })),
      },
    });
  } catch (error) {
    console.error('Email campaign fetch error:', error);
    res.status(500).json({ error: 'Could not load email campaign.' });
  }
});

router.get('/campaigns/:id/analytics', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const campaign = await prisma.emailCampaign.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
    const stats = await refreshCampaignStats(campaign.id);
    res.json({ stats, openTrackingNote: 'Opens are estimates; some email clients block or proxy tracking images.' });
  } catch (error) {
    console.error('Campaign analytics fetch error:', error.code || error.message);
    res.status(500).json({ error: 'Could not load campaign analytics.' });
  }
});

// Create email campaign
router.post('/campaigns', ...access, requirePermission('canCreateEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const {
      name,
      subject,
      body,
      headerHtml,
      footerHtml,
      layoutConfig,
      styles,
      embeddedImages,
      templateId,
      segmentCriteria,
      recipientIds,
      scheduledFor,
      branding
    } = req.body;

    if (!name || !subject) {
      return res.status(400).json({ error: 'Name and subject are required.' });
    }

    if (name.length > 180 || subject.length > 180) {
      return res.status(400).json({ error: 'Name and subject must be 180 characters or less.' });
    }

    if (body && body.length > 10000) {
      return res.status(400).json({ error: 'Body must be 10,000 characters or less.' });
    }

    // Validate recipient selection method
    const hasSpecificRecipients = Array.isArray(recipientIds) && recipientIds.length > 0;
    const hasSegmentCriteria = segmentCriteria && segmentCriteria.segment;

    if (!hasSpecificRecipients && !hasSegmentCriteria) {
      return res.status(400).json({ error: 'Either select specific recipients or choose a segment.' });
    }

    if (hasSpecificRecipients && hasSegmentCriteria) {
      return res.status(400).json({ error: 'Cannot use both specific recipients and segment criteria. Choose one method.' });
    }

    if (hasSpecificRecipients && recipientIds.length > 5000) {
      return res.status(400).json({ error: 'Cannot select more than 5,000 specific recipients at once.' });
    }

    let finalSegmentCriteria = {};
    if (hasSegmentCriteria) {
      const validSegments = ['all', 'active', 'overdue', 'loyal', 'inactive'];
      const segment = segmentCriteria.segment;
      if (!validSegments.includes(segment)) {
        return res.status(400).json({ error: 'Invalid segment criteria.' });
      }
      finalSegmentCriteria = { segment };
    }

    let scheduledDate = null;
    if (scheduledFor) {
      scheduledDate = new Date(scheduledFor);
      if (isNaN(scheduledDate.getTime())) {
        return res.status(400).json({ error: 'Invalid scheduled date.' });
      }
      if (scheduledDate < new Date()) {
        return res.status(400).json({ error: 'Scheduled date must be in the future.' });
      }
    }

    // Validate branding fields
    let brandingData = {};
    if (branding) {
      if (branding.logoUrl && branding.logoUrl.length > 500) {
        return res.status(400).json({ error: 'Logo URL must be 500 characters or less.' });
      }
      if (branding.logoUrl && !isPublicHttpsUrl(branding.logoUrl)) {
        return res.status(400).json({ error: 'Logo URL must be a public HTTPS image link.' });
      }
      if (branding.businessName && branding.businessName.length > 180) {
        return res.status(400).json({ error: 'Business name must be 180 characters or less.' });
      }
      if (branding.contactEmail && branding.contactEmail.length > 180) {
        return res.status(400).json({ error: 'Contact email must be 180 characters or less.' });
      }
      if (branding.contactPhone && branding.contactPhone.length > 80) {
        return res.status(400).json({ error: 'Contact phone must be 80 characters or less.' });
      }
      if (branding.website && branding.website.length > 500) {
        return res.status(400).json({ error: 'Website URL must be 500 characters or less.' });
      }
      if (branding.address && branding.address.length > 500) {
        return res.status(400).json({ error: 'Address must be 500 characters or less.' });
      }
      brandingData = {
        logoUrl: branding.logoUrl || null,
        businessName: branding.businessName || null,
        contactEmail: branding.contactEmail || null,
        contactPhone: branding.contactPhone || null,
        website: branding.website || null,
        address: branding.address || null,
        useCustomBranding: branding.useCustomBranding || false,
      };
    }

    const campaign = await prisma.emailCampaign.create({
      data: {
        id: randomUUID(),
        tenantId,
        name: name.trim(),
        subject: subject.trim(),
        body: body?.trim() || '',
        headerHtml: headerHtml || null,
        footerHtml: footerHtml || null,
        layoutConfig: layoutConfig || {},
        styles: styles || {},
        embeddedImages: embeddedImages || [],
        templateId: templateId || null,
        status: scheduledDate ? 'scheduled' : 'draft',
        scheduledFor: scheduledDate,
        segmentCriteria: hasSegmentCriteria ? finalSegmentCriteria : null,
        recipientIds: hasSpecificRecipients ? recipientIds : null,
        branding: brandingData,
        stats: { totalRecipients: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0 },
        createdById: req.user.id,
        updatedAt: new Date(),
      },
    });

    res.status(201).json({ campaign });
  } catch (error) {
    console.error('Email campaign create error:', error);
    res.status(500).json({ error: 'Could not create email campaign.' });
  }
});

// Update email campaign
router.put('/campaigns/:id', ...access, requirePermission('canEditEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const {
      name,
      subject,
      body,
      headerHtml,
      footerHtml,
      layoutConfig,
      styles,
      embeddedImages,
      templateId,
      segmentCriteria,
      recipientIds,
      scheduledFor,
      branding
    } = req.body;

    const existing = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }

    if (existing.status === 'sent' || existing.status === 'sending') {
      return res.status(400).json({ error: 'Cannot modify a sent or sending campaign.' });
    }

    const updateData = { updatedAt: new Date() };
    if (name !== undefined) {
      const trimmedName = String(name ?? '').trim();
      if (!trimmedName) return res.status(400).json({ error: 'Campaign name is required.' });
      updateData.name = trimmedName.slice(0, 180);
    }
    if (subject !== undefined) {
      const trimmedSubject = String(subject ?? '').trim();
      if (!trimmedSubject) return res.status(400).json({ error: 'Campaign subject is required.' });
      updateData.subject = trimmedSubject.slice(0, 180);
    }
    if (body !== undefined) updateData.body = body?.trim() || '';
    if (headerHtml !== undefined) updateData.headerHtml = headerHtml || null;
    if (footerHtml !== undefined) updateData.footerHtml = footerHtml || null;
    if (layoutConfig !== undefined) updateData.layoutConfig = layoutConfig || {};
    if (styles !== undefined) updateData.styles = styles || {};
    if (embeddedImages !== undefined) updateData.embeddedImages = embeddedImages || [];
    if (templateId !== undefined) updateData.templateId = templateId || null;

    // Handle recipient selection
    if (recipientIds !== undefined || segmentCriteria !== undefined) {
      const hasSpecificRecipients = Array.isArray(recipientIds) && recipientIds.length > 0;
      const hasSegmentCriteria = segmentCriteria && segmentCriteria.segment;

      if (hasSpecificRecipients && hasSegmentCriteria) {
        return res.status(400).json({ error: 'Cannot use both specific recipients and segment criteria. Choose one method.' });
      }

      if (hasSpecificRecipients) {
        if (recipientIds.length > 5000) {
          return res.status(400).json({ error: 'Cannot select more than 5,000 specific recipients at once.' });
        }
        updateData.recipientIds = recipientIds;
        updateData.segmentCriteria = null;
      } else if (hasSegmentCriteria) {
        const validSegments = ['all', 'active', 'overdue', 'loyal', 'inactive'];
        if (!validSegments.includes(segmentCriteria.segment)) {
          return res.status(400).json({ error: 'Invalid segment criteria.' });
        }
        updateData.segmentCriteria = segmentCriteria;
        updateData.recipientIds = null;
      }
    }

    if (scheduledFor !== undefined) {
      if (scheduledFor === null) {
        updateData.scheduledFor = null;
        updateData.status = 'draft';
      } else {
        const scheduledDate = new Date(scheduledFor);
        if (isNaN(scheduledDate.getTime())) {
          return res.status(400).json({ error: 'Invalid scheduled date.' });
        }
        if (scheduledDate < new Date()) {
          return res.status(400).json({ error: 'Scheduled date must be in the future.' });
        }
        updateData.scheduledFor = scheduledDate;
        updateData.status = 'scheduled';
      }
    }

    // Handle branding
    if (branding !== undefined) {
      let brandingData = {};
      if (branding.logoUrl && branding.logoUrl.length > 500) {
        return res.status(400).json({ error: 'Logo URL must be 500 characters or less.' });
      }
      if (branding.logoUrl && !isPublicHttpsUrl(branding.logoUrl)) {
        return res.status(400).json({ error: 'Logo URL must be a public HTTPS image link.' });
      }
      if (branding.businessName && branding.businessName.length > 180) {
        return res.status(400).json({ error: 'Business name must be 180 characters or less.' });
      }
      if (branding.contactEmail && branding.contactEmail.length > 180) {
        return res.status(400).json({ error: 'Contact email must be 180 characters or less.' });
      }
      if (branding.contactPhone && branding.contactPhone.length > 80) {
        return res.status(400).json({ error: 'Contact phone must be 80 characters or less.' });
      }
      if (branding.website && branding.website.length > 500) {
        return res.status(400).json({ error: 'Website URL must be 500 characters or less.' });
      }
      if (branding.address && branding.address.length > 500) {
        return res.status(400).json({ error: 'Address must be 500 characters or less.' });
      }
      brandingData = {
        logoUrl: branding.logoUrl || null,
        businessName: branding.businessName || null,
        contactEmail: branding.contactEmail || null,
        contactPhone: branding.contactPhone || null,
        website: branding.website || null,
        address: branding.address || null,
        useCustomBranding: branding.useCustomBranding || false,
      };
      updateData.branding = brandingData;
    }

    const campaign = await prisma.emailCampaign.update({
      where: { id: req.params.id },
      data: updateData,
    });

    res.json({ campaign });
  } catch (error) {
    console.error('Email campaign update error:', error);
    if (error?.code === 'P2003' || error?.code === 'P2025') {
      return res.status(400).json({ error: 'The selected email template was not found.' });
    }
    res.status(500).json({ error: 'Could not update email campaign.' });
  }
});

// Delete email campaign
router.delete('/campaigns/:id', ...access, requirePermission('canDeleteEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const existing = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }

    if (existing.status === 'sent' || existing.status === 'sending') {
      return res.status(400).json({ error: 'Cannot delete a sent or sending campaign.' });
    }

    await prisma.emailCampaign.delete({
      where: { id: req.params.id },
    });

    res.json({ message: 'Campaign deleted successfully.' });
  } catch (error) {
    console.error('Email campaign delete error:', error);
    res.status(500).json({ error: 'Could not delete email campaign.' });
  }
});

// Preview campaign recipients
router.get('/campaigns/:id/preview-recipients', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const campaign = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
    });

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }

    const selectionMethod = (campaign.recipientIds && Array.isArray(campaign.recipientIds) && campaign.recipientIds.length > 0) ? 'specific' : 'segment';
    const { customersWithEmail } = await resolveCampaignRecipients(tenantId, campaign);

    res.json({
      selectionMethod,
      segment: campaign.segmentCriteria?.segment || null,
      totalRecipients: customersWithEmail.length,
      previewRecipients: customersWithEmail.slice(0, 20),
    });
  } catch (error) {
    console.error('Campaign recipients preview error:', error);
    res.status(500).json({ error: 'Could not preview campaign recipients.' });
  }
});

// Resolve the customers a campaign would email (specific IDs or segment).
async function resolveCampaignRecipients(tenantId, campaign) {
  let customers = [];
  if (campaign.recipientIds && Array.isArray(campaign.recipientIds) && campaign.recipientIds.length > 0) {
    customers = await prisma.customer.findMany({
      where: { tenantId, id: { in: campaign.recipientIds }, emailConsent: true },
      select: { id: true, name: true, email: true },
    });
  } else {
    const segment = campaign.segmentCriteria?.segment || 'all';
    const customerWhere = { tenantId, emailConsent: true };

    if (segment === 'active') {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      customerWhere.updatedAt = { gte: thirtyDaysAgo };
    } else if (segment === 'overdue') {
      customerWhere.outstandingBalance = { gt: 0 };
    } else if (segment === 'loyal') {
      customerWhere.lifetimeValue = { gt: 0 };
    } else if (segment === 'inactive') {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      customerWhere.updatedAt = { lt: ninetyDaysAgo };
    }

    customers = await prisma.customer.findMany({
      where: customerWhere,
      select: { id: true, name: true, email: true },
    });
  }

  const customersWithEmail = customers.filter(c => c.email && c.email.trim());
  return { customers, customersWithEmail, recipientCount: customersWithEmail.length };
}

async function getOrCreateEmailQuota(tenantId) {
  let quota = await prisma.emailQuota.findUnique({ where: { tenantId } });
  if (!quota) {
    quota = await prisma.emailQuota.create({
      data: {
        id: randomUUID(),
        tenantId,
        emailsIncluded: DEFAULT_EMAIL_PRICING.freeQuotaDefault,
        emailsSent: 0,
        emailsBilled: 0,
        isFree: true,
        quotaRenewalDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        updatedAt: new Date(),
      },
    });
  }
  return quota;
}

function quotaChargeInfo(quota, recipientCount) {
  const remaining = Math.max(0, quota.emailsIncluded - quota.emailsSent);
  const willCharge = recipientCount > remaining && !quota.isFree;
  const costPerEmail = DEFAULT_EMAIL_PRICING.ratePerEmail;
  const totalCost = willCharge ? (recipientCount - remaining) * costPerEmail : 0;
  return { remaining, willCharge, costPerEmail, totalCost };
}

// Synchronous checks that can reject a send before it is queued (402/400/503).
async function preflightEmailCampaign(campaign) {
  const tenantId = campaign.tenantId;
  try {
    await verifyMailTransport();
  } catch (error) {
    return { ok: false, status: 503, body: { error: `Email delivery is not configured: ${error?.message || 'provider unavailable'}` } };
  }
  const { recipientCount } = await resolveCampaignRecipients(tenantId, campaign);
  if (recipientCount === 0) {
    return { ok: false, status: 400, body: { error: 'No recipients found with email addresses.' } };
  }
  const quota = await getOrCreateEmailQuota(tenantId);
  const charge = quotaChargeInfo(quota, recipientCount);
  if (charge.willCharge && charge.totalCost > 0) {
    return {
      ok: false,
      status: 402,
      body: {
        error: 'Insufficient email quota.',
        quota: {
          remaining: charge.remaining,
          needed: recipientCount,
          costPerEmail: charge.costPerEmail,
          totalCost: charge.totalCost,
          currency: DEFAULT_EMAIL_PRICING.currency,
        },
      },
    };
  }
  return { ok: true, recipientCount, ...charge };
}

// Build branded email HTML if branding is enabled
function buildCampaignEmailHtml(campaign, customerName) {
  const branding = campaign.branding || {};
  const content = campaign.body || '';
  if (!branding.useCustomBranding) {
    return content.replace(/\{\{name\}\}/g, customerName || 'Customer');
  }

  const businessName = escapeHtml(branding.businessName || 'Our Business');
  const logoHtml = branding.logoUrl
    ? `<img src="${escapeHtml(branding.logoUrl)}" alt="${businessName}" style="max-width: 200px; max-height: 80px; margin-bottom: 16px;">`
    : '';

  const contactInfo = [];
  if (branding.contactEmail) contactInfo.push(`<a href="mailto:${escapeHtml(branding.contactEmail)}" style="color: #666; text-decoration: none;">${escapeHtml(branding.contactEmail)}</a>`);
  if (branding.contactPhone) contactInfo.push(escapeHtml(branding.contactPhone));
  if (branding.website && isPublicHttpsUrl(branding.website)) contactInfo.push(`<a href="${escapeHtml(branding.website)}" style="color: #666; text-decoration: none;">${escapeHtml(branding.website)}</a>`);
  if (branding.address) contactInfo.push(escapeHtml(branding.address));

  const footerHtml = contactInfo.length > 0
    ? `<div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; color: #666; font-size: 12px; line-height: 1.5;">
        ${contactInfo.join(' · ')}
       </div>`
    : '';

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff;">
      ${logoHtml}
      <div style="padding: 24px 0;">
      ${content.replace(/\{\{name\}\}/g, escapeHtml(customerName || 'Customer'))}
      </div>
      ${footerHtml}
    </div>
  `;
}

async function markCampaignFailed(campaignId, errorMessage, extraStats = {}) {
  const campaign = await prisma.emailCampaign.findUnique({ where: { id: campaignId }, select: { stats: true } });
  await prisma.emailCampaign.update({
    where: { id: campaignId },
    data: {
      status: 'failed',
      stats: { ...(campaign?.stats || {}), ...extraStats, lastError: String(errorMessage || 'Send failed').slice(0, 500) },
      updatedAt: new Date(),
    },
  });
}

// A 'sending' campaign older than this is treated as abandoned (the process
// died mid-send) and may be retried.
const SENDING_STALE_MS = 15 * 60 * 1000;

function isCampaignSendingStale(campaign) {
  if (campaign.status !== 'sending') return false;
  const updatedAt = campaign.updatedAt ? new Date(campaign.updatedAt).getTime() : 0;
  return Date.now() - updatedAt > SENDING_STALE_MS;
}

// Deliver a campaign end-to-end. Safe to call from the HTTP route (background),
// the scheduled-campaign processor, or retries — the status claim makes it
// idempotent (only draft/scheduled/failed campaigns, or stale 'sending' ones,
// are picked up).
export async function sendEmailCampaign(campaignId) {
  const staleBefore = new Date(Date.now() - SENDING_STALE_MS);
  const claimed = await prisma.emailCampaign.updateMany({
    where: {
      id: campaignId,
      OR: [
        { status: { in: ['draft', 'scheduled', 'failed'] } },
        { status: 'sending', updatedAt: { lt: staleBefore } },
      ],
    },
    data: { status: 'sending' },
  });
  if (!claimed.count) return { ok: false, reason: 'already_processed' };

  const campaign = await prisma.emailCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { ok: false, reason: 'missing' };
  const tenantId = campaign.tenantId;

  try {
    const { customersWithEmail, recipientCount } = await resolveCampaignRecipients(tenantId, campaign);
    if (recipientCount === 0) {
      await markCampaignFailed(campaign.id, 'No recipients found with email addresses.', { totalRecipients: 0, sent: 0, bounced: 0 });
      return { ok: false, reason: 'no_recipients' };
    }

    // Resume-safe recipients: a retried campaign keeps its existing rows.
    // Only missing/'pending' recipients are (re)sent — 'sent' and 'bounced'
    // rows are left alone so nobody is emailed twice.
    const existingRecipients = await prisma.emailCampaignRecipient.findMany({
      where: { campaignId: campaign.id },
      select: { id: true, customerId: true, status: true },
    });
    const recipientStateByCustomerId = new Map(existingRecipients.map(r => [r.customerId, { id: r.id, status: r.status }]));
    const pendingCustomers = customersWithEmail.filter(c => {
      const state = recipientStateByCustomerId.get(c.id);
      return !state || state.status === 'pending';
    });
    const recipientIdByCustomerId = new Map(existingRecipients.map(r => [r.customerId, r.id]));

    if (pendingCustomers.length === 0) {
      const stats = await refreshCampaignStats(campaign.id);
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: 'sent', sentAt: campaign.sentAt || new Date(), stats, updatedAt: new Date() },
      });
      return { ok: true, sent: stats.sent, bounced: stats.bounced, totalRecipients: recipientCount, resumed: true };
    }

    const quota = await getOrCreateEmailQuota(tenantId);
    const charge = quotaChargeInfo(quota, pendingCustomers.length);
    if (charge.willCharge && charge.totalCost > 0) {
      await markCampaignFailed(campaign.id, 'Insufficient email quota for this campaign.', { totalRecipients: recipientCount, sent: 0, bounced: 0 });
      return { ok: false, reason: 'quota', quota: { remaining: charge.remaining, needed: pendingCustomers.length, costPerEmail: charge.costPerEmail, totalCost: charge.totalCost, currency: DEFAULT_EMAIL_PRICING.currency } };
    }

    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: { stats: { ...campaign.stats, totalRecipients: recipientCount } },
    });

    // Resolve the tenant's verified sender once — used as Reply-To. The FROM
    // address stays on the platform's verified sender domain (SMTP2GO only
    // delivers from verified senders), but the display name shows the
    // business name so recipients see "Business Name" instead of a bare
    // platform address.
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, emailSender: true, emailSenderVerified: true },
    });
    const replyTo = (tenant?.emailSenderVerified && tenant?.emailSender) ? tenant.emailSender : undefined;
    const platformSender = process.env.SMTP2GO_FROM || process.env.EMAIL_FROM || null;
    const tenantName = String(tenant?.name || '').replace(/["<>\r\n]/g, '').trim().slice(0, 80);
    // Optional: send From the tenant's own verified sender address. Only enable
    // (EMAIL_TENANT_SENDER_FROM=true) once those addresses/domains are verified
    // inside the SMTP2GO account — otherwise the provider rejects the send.
    const tenantSenderFrom = String(process.env.EMAIL_TENANT_SENDER_FROM || '').toLowerCase() === 'true'
      && tenant?.emailSenderVerified && tenant?.emailSender ? tenant.emailSender : null;
    const from = tenantSenderFrom
      || (platformSender && tenantName ? `"${tenantName}" <${platformSender}>` : null);

    // Create recipient rows only for customers who don't have one yet.
    const missingRecipientData = pendingCustomers
      .filter(customer => !recipientIdByCustomerId.has(customer.id))
      .map(customer => ({
        id: randomUUID(),
        campaignId: campaign.id,
        customerId: customer.id,
        email: customer.email,
        status: 'pending',
      }));
    for (const row of missingRecipientData) recipientIdByCustomerId.set(row.customerId, row.id);
    if (missingRecipientData.length) {
      await prisma.emailCampaignRecipient.createMany({ data: missingRecipientData });
    }

    // Send emails sequentially — SMTP2GO fastaccept keeps each call fast, but
    // large lists still take a while, so this runs off the request path.
    let sentCount = 0;
    let bouncedCount = 0;

    for (const customer of pendingCustomers) {
      try {
        const recipientId = recipientIdByCustomerId.get(customer.id);
        const brandedBody = addEmailTracking(buildCampaignEmailHtml(campaign, customer.name || 'Customer'), recipientId);

        await sendMail(
          customer.email,
          campaign.subject,
          brandedBody,
          from,
          { replyTo, unsubUrl: unsubscribeUrlFor(recipientId) },
        );

        await prisma.emailCampaignRecipient.updateMany({
          where: { campaignId: campaign.id, customerId: customer.id },
          data: { status: 'sent', sentAt: new Date() },
        });

        sentCount++;
      } catch (emailError) {
        console.error(`Failed to send email to ${customer.email}:`, emailError?.message || emailError);
        await prisma.emailCampaignRecipient.updateMany({
          where: { campaignId: campaign.id, customerId: customer.id },
          data: {
            status: 'bounced',
            bouncedAt: new Date(),
            bounceReason: String(emailError?.message || 'Delivery failed').slice(0, 500),
          },
        });
        bouncedCount++;
      }
    }

    if (sentCount === 0) {
      const partialStats = await refreshCampaignStats(campaign.id).catch(() => null);
      await markCampaignFailed(campaign.id, 'The email provider rejected every recipient. Check the backend email-provider logs and verified sender configuration before retrying.', partialStats
        ? { totalRecipients: partialStats.totalRecipients, sent: partialStats.sent, bounced: partialStats.bounced }
        : { totalRecipients: recipientCount, sent: 0, bounced: bouncedCount });
      return { ok: false, reason: 'provider_rejected', bounced: bouncedCount };
    }

    // Update quota
    const newEmailsSent = quota.emailsSent + sentCount;
    const newEmailsBilled = quota.emailsBilled + (charge.willCharge ? (sentCount - charge.remaining) : 0);

    await prisma.emailQuota.update({
      where: { tenantId },
      data: { emailsSent: newEmailsSent, emailsBilled: newEmailsBilled, updatedAt: new Date() },
    });

    // Create billing record if charged
    if (charge.willCharge && charge.totalCost > 0) {
      await prisma.emailBillingRecord.create({
        data: {
          id: randomUUID(),
          tenantId,
          campaignId: campaign.id,
          emailsSent: sentCount - charge.remaining,
          ratePerEmail: charge.costPerEmail,
          totalAmount: charge.totalCost,
          currency: DEFAULT_EMAIL_PRICING.currency,
          billingDate: new Date(),
        },
      });
    }

    // Recompute stats from recipient rows so retries report accurate totals.
    const stats = await refreshCampaignStats(campaign.id);
    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: { status: 'sent', sentAt: new Date(), stats, updatedAt: new Date() },
    });

    return { ok: true, sent: sentCount, bounced: bouncedCount, totalRecipients: recipientCount };
  } catch (error) {
    console.error('Campaign send error:', error);
    await markCampaignFailed(campaign.id, error?.message || 'Could not send email campaign.').catch(() => {});
    throw error;
  }
}

// Pick up campaigns whose scheduledFor has passed. Called by the app.js timer.
export async function processDueEmailCampaigns() {
  const due = await prisma.emailCampaign.findMany({
    where: { status: 'scheduled', scheduledFor: { lte: new Date() } },
    select: { id: true },
    orderBy: { scheduledFor: 'asc' },
    take: 20,
  });
  const results = [];
  for (const campaign of due) {
    try {
      results.push({ id: campaign.id, ...(await sendEmailCampaign(campaign.id)) });
    } catch (error) {
      console.error('Scheduled email campaign failed:', campaign.id, error?.message || error);
      results.push({ id: campaign.id, ok: false });
    }
  }
  return results;
}

// Send campaign immediately
router.post('/campaigns/:id/send', ...access, requirePermission('canEditEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const campaign = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
    });

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }

    if (campaign.status === 'sent' || (campaign.status === 'sending' && !isCampaignSendingStale(campaign))) {
      return res.status(400).json({ error: campaign.status === 'sent' ? 'Campaign has already been sent.' : 'Campaign is currently being sent.' });
    }

    const preflight = await preflightEmailCampaign(campaign);
    if (!preflight.ok) {
      return res.status(preflight.status).json(preflight.body);
    }

    // Delivery runs in the background — large recipient lists can take longer
    // than the HTTP timeout. The campaign flips to 'sending' then 'sent'/'failed'.
    res.status(202).json({
      message: 'Campaign is being sent.',
      stats: { totalRecipients: preflight.recipientCount, sent: 0, bounced: 0 },
    });
    sendEmailCampaign(campaign.id).catch((error) => {
      console.error('Background campaign send failed:', campaign.id, error?.message || error);
    });
  } catch (error) {
    console.error('Campaign send error:', error);
    res.status(500).json({ error: 'Could not send email campaign.' });
  }
});

// Send a test copy of the campaign to the requesting user (or a given address).
router.post('/campaigns/:id/test-send', ...access, requirePermission('canEditEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const campaign = await prisma.emailCampaign.findFirst({
      where: { id: req.params.id, tenantId },
      select: { id: true, subject: true, body: true, branding: true },
    });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });

    const to = String(req.body?.email || req.user.email || '').trim();
    if (!to) return res.status(400).json({ error: 'No test recipient email available.' });

    const html = addEmailTracking(buildCampaignEmailHtml(campaign, req.user.fname || req.user.name || 'there'), randomUUID());
    await sendMail(to, `[TEST] ${campaign.subject}`, html, null, {});
    res.json({ message: `Test email sent to ${to}.` });
  } catch (error) {
    console.error('Campaign test send error:', error);
    res.status(502).json({ error: error?.message || 'Test email could not be sent.' });
  }
});

// ===== Email Image Management =====

// Upload image for email campaign
router.post('/images', ...access, requirePermission('canCreateEmailCampaign'), upload.single('image'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { campaignId, templateId, altText } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }

    // Cloudinary's upload stream must be ended exactly once with the uploaded buffer.
    const uploadResult = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        {
          resource_type: 'image',
          folder: `email-marketing/${tenantId}`,
          public_id: `${randomUUID()}`,
          transformation: [
            { quality: 'auto', fetch_format: 'auto' },
            { width: 1200, crop: 'limit' },
          ],
        },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }
      ).end(req.file.buffer);
    });

    // Save image record to database
    const image = await prisma.emailCampaignImage.create({
      data: {
        id: randomUUID(),
        tenantId,
        campaignId: campaignId || null,
        templateId: templateId || null,
        filename: uploadResult.public_id,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        url: uploadResult.secure_url,
        altText: altText || req.file.originalname,
        position: {},
      },
    });

    res.status(201).json({ image });
  } catch (error) {
    console.error('Image upload error:', error);
    res.status(500).json({ error: 'Could not upload image.' });
  }
});

// List images for tenant
router.get('/images', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { campaignId, templateId } = req.query;

    const where = { tenantId };
    if (campaignId) where.campaignId = campaignId;
    if (templateId) where.templateId = templateId;

    const images = await prisma.emailCampaignImage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    res.json({ images });
  } catch (error) {
    console.error('Image list error:', error);
    res.status(500).json({ error: 'Could not load images.' });
  }
});

// Delete image
router.delete('/images/:id', ...access, requirePermission('canDeleteEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const image = await prisma.emailCampaignImage.findFirst({
      where: { id: req.params.id, tenantId },
    });

    if (!image) {
      return res.status(404).json({ error: 'Image not found.' });
    }

    // Delete from Cloudinary
    try {
      await cloudinary.uploader.destroy(image.filename);
    } catch (cloudinaryError) {
      console.error('Cloudinary delete error:', cloudinaryError);
      // Continue with database deletion even if Cloudinary fails
    }

    // Delete from database
    await prisma.emailCampaignImage.delete({
      where: { id: req.params.id },
    });

    res.json({ message: 'Image deleted successfully.' });
  } catch (error) {
    console.error('Image delete error:', error);
    res.status(500).json({ error: 'Could not delete image.' });
  }
});

// Get email templates
router.get('/templates', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const templates = await prisma.emailTemplate.findMany({
      where: {
        OR: [
          { tenantId },
          { isSystem: true },
        ],
      },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });

    res.json({ templates });
  } catch (error) {
    console.error('Email templates fetch error:', error);
    res.status(500).json({ error: 'Could not load email templates.' });
  }
});

// Get single email template
router.get('/templates/:id', ...access, requirePermission('canViewEmailMarketing'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const template = await prisma.emailTemplate.findFirst({
      where: {
        id: req.params.id,
        OR: [
          { tenantId },
          { isSystem: true },
        ],
      },
    });

    if (!template) {
      return res.status(404).json({ error: 'Template not found.' });
    }

    res.json({ template });
  } catch (error) {
    console.error('Email template fetch error:', error);
    res.status(500).json({ error: 'Could not load email template.' });
  }
});

// Create email template
router.post('/templates', ...access, requirePermission('canCreateEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const {
      name,
      subject,
      body,
      headerHtml,
      bodyHtml,
      footerHtml,
      layoutConfig,
      styles,
      embeddedImages,
      previewUrl,
      category,
      tags,
    } = req.body;

    if (!name || !subject) {
      return res.status(400).json({ error: 'Name and subject are required.' });
    }

    const template = await prisma.emailTemplate.create({
      data: {
        id: randomUUID(),
        tenantId,
        name: name.trim(),
        subject: subject.trim(),
        body: body?.trim() || '',
        headerHtml: headerHtml || null,
        bodyHtml: bodyHtml || null,
        footerHtml: footerHtml || null,
        layoutConfig: layoutConfig || {},
        styles: styles || {},
        embeddedImages: embeddedImages || [],
        previewUrl: previewUrl || null,
        isCustom: true,
        isSystem: false,
        category: category || null,
        tags: tags || [],
        updatedAt: new Date(),
      },
    });

    res.status(201).json({ template });
  } catch (error) {
    console.error('Email template create error:', error);
    res.status(500).json({ error: 'Could not create email template.' });
  }
});

// Update email template
router.put('/templates/:id', ...access, requirePermission('canEditEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const existing = await prisma.emailTemplate.findFirst({
      where: {
        id: req.params.id,
        OR: [
          { tenantId },
          { isSystem: true },
        ],
      },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Template not found.' });
    }

    if (existing.isSystem) {
      return res.status(403).json({ error: 'Cannot modify system templates.' });
    }

    const {
      name,
      subject,
      body,
      headerHtml,
      bodyHtml,
      footerHtml,
      layoutConfig,
      styles,
      embeddedImages,
      previewUrl,
      category,
      tags,
    } = req.body;

    const updateData = { updatedAt: new Date() };
    if (name !== undefined) updateData.name = String(name ?? '').trim();
    if (subject !== undefined) updateData.subject = String(subject ?? '').trim();
    if (body !== undefined) updateData.body = body?.trim() || '';
    if (headerHtml !== undefined) updateData.headerHtml = headerHtml || null;
    if (bodyHtml !== undefined) updateData.bodyHtml = bodyHtml || null;
    if (footerHtml !== undefined) updateData.footerHtml = footerHtml || null;
    if (layoutConfig !== undefined) updateData.layoutConfig = layoutConfig || {};
    if (styles !== undefined) updateData.styles = styles || {};
    if (embeddedImages !== undefined) updateData.embeddedImages = embeddedImages || [];
    if (previewUrl !== undefined) updateData.previewUrl = previewUrl || null;
    if (category !== undefined) updateData.category = category || null;
    if (tags !== undefined) updateData.tags = tags || [];

    const template = await prisma.emailTemplate.update({
      where: { id: req.params.id },
      data: updateData,
    });

    res.json({ template });
  } catch (error) {
    console.error('Email template update error:', error);
    res.status(500).json({ error: 'Could not update email template.' });
  }
});

// Delete email template
router.delete('/templates/:id', ...access, requirePermission('canDeleteEmailCampaign'), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;

    const existing = await prisma.emailTemplate.findFirst({
      where: {
        id: req.params.id,
        OR: [
          { tenantId },
          { isSystem: true },
        ],
      },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Template not found.' });
    }

    if (existing.isSystem) {
      return res.status(403).json({ error: 'Cannot delete system templates.' });
    }

    await prisma.emailTemplate.delete({
      where: { id: req.params.id },
    });

    res.json({ message: 'Template deleted successfully.' });
  } catch (error) {
    console.error('Email template delete error:', error);
    res.status(500).json({ error: 'Could not delete email template.' });
  }
});

export default router;
