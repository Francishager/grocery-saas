import { Router } from 'express';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import prisma from '../db.js';
import { authenticateToken, requirePermission, requireTenant } from '../../middleware/auth.js';
import { requireAnyFeature } from '../../middleware/featureCheck.js';
import { sendMail } from '../../mailer.js';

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
  return /<\/body\s*>/i.test(trackedLinks) ? trackedLinks.replace(/<\/body\s*>/i, `${pixel}</body>`) : `${trackedLinks}${pixel}`;
}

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
    if (name !== undefined) updateData.name = name.trim();
    if (subject !== undefined) updateData.subject = subject.trim();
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

    let customers = [];
    let selectionMethod = 'segment';

    // Handle specific recipient IDs
    if (campaign.recipientIds && Array.isArray(campaign.recipientIds) && campaign.recipientIds.length > 0) {
      selectionMethod = 'specific';
      customers = await prisma.customer.findMany({
        where: {
          tenantId,
          id: { in: campaign.recipientIds },
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
        },
      });
    } else {
      // Build customer query based on segment
      const segment = campaign.segmentCriteria?.segment || 'all';
      const customerWhere = { tenantId };
      
      if (segment === 'active') {
        // Customers with recent activity (last 30 days)
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        customerWhere.updatedAt = { gte: thirtyDaysAgo };
      } else if (segment === 'overdue') {
        // Customers with outstanding balance
        customerWhere.outstandingBalance = { gt: 0 };
      } else if (segment === 'loyal') {
        // Customers with high lifetime value (top 20%)
        customerWhere.lifetimeValue = { gt: 0 };
      } else if (segment === 'inactive') {
        // Customers with no recent activity (last 90 days)
        const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
        customerWhere.updatedAt = { lt: ninetyDaysAgo };
      }

      customers = await prisma.customer.findMany({
        where: customerWhere,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
        },
        take: 100,
      });
    }

    // Filter to only customers with email
    const customersWithEmail = customers.filter(c => c.email && c.email.trim());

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

    if (campaign.status === 'sent' || campaign.status === 'sending') {
      return res.status(400).json({ error: 'Campaign has already been sent.' });
    }

    // Check quota
    let quota = await prisma.emailQuota.findUnique({
      where: { tenantId },
    });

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

    // Get tenant's custom sender email if verified
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        emailSender: true,
        emailSenderVerified: true,
      },
    });

    const customSender = (tenant?.emailSenderVerified && tenant?.emailSender) ? tenant.emailSender : null;

    // Get recipients - handle specific IDs or segment-based
    let customers = [];
    if (campaign.recipientIds && Array.isArray(campaign.recipientIds) && campaign.recipientIds.length > 0) {
      // Specific recipients
      customers = await prisma.customer.findMany({
        where: {
          tenantId,
          id: { in: campaign.recipientIds },
        },
        select: { id: true, name: true, email: true },
      });
    } else {
      // Segment-based recipients
      const segment = campaign.segmentCriteria?.segment || 'all';
      const customerWhere = { tenantId };
      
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
    const recipientCount = customersWithEmail.length;

    if (recipientCount === 0) {
      return res.status(400).json({ error: 'No recipients found with email addresses.' });
    }

    // Check if user has enough quota or can pay
    const remaining = Math.max(0, quota.emailsIncluded - quota.emailsSent);
    const willCharge = recipientCount > remaining && !quota.isFree;
    const costPerEmail = DEFAULT_EMAIL_PRICING.ratePerEmail;
    const totalCost = willCharge ? (recipientCount - remaining) * costPerEmail : 0;

    if (willCharge && totalCost > 0) {
      // For now, we'll require payment before sending
      // In a full implementation, this would integrate with the payment gateway
      return res.status(402).json({
        error: 'Insufficient email quota.',
        quota: {
          remaining,
          needed: recipientCount,
          costPerEmail,
          totalCost,
          currency: DEFAULT_EMAIL_PRICING.currency,
        },
      });
    }

    // Update campaign status
    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        status: 'sending',
        stats: { ...campaign.stats, totalRecipients: recipientCount },
      },
    });

    // Build branded email HTML if branding is enabled
    const branding = campaign.branding || {};
    const buildBrandedEmail = (content, customerName) => {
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
    };

    // Create recipient records
    const recipientData = customersWithEmail.map(customer => ({
      id: randomUUID(),
      campaignId: campaign.id,
      customerId: customer.id,
      email: customer.email,
      status: 'pending',
    }));
    const recipientIdByCustomerId = new Map(recipientData.map(recipient => [recipient.customerId, recipient.id]));

    await prisma.emailCampaignRecipient.createMany({
      data: recipientData,
    });

    // Send emails (in production, this should be a background job)
    let sentCount = 0;
    let bouncedCount = 0;

    for (const customer of customersWithEmail) {
      try {
        const recipientId = recipientIdByCustomerId.get(customer.id);
        const brandedBody = addEmailTracking(buildBrandedEmail(campaign.body, customer.name || 'Customer'), recipientId);

        await sendMail(
          customer.email,
          campaign.subject,
          brandedBody,
          null,
          { replyTo: customSender },
        );

        await prisma.emailCampaignRecipient.updateMany({
          where: { campaignId: campaign.id, customerId: customer.id },
          data: {
            status: 'sent',
            sentAt: new Date(),
          },
        });

        sentCount++;
      } catch (emailError) {
        console.error(`Failed to send email to ${customer.email}:`, emailError);
        await prisma.emailCampaignRecipient.updateMany({
          where: { campaignId: campaign.id, customerId: customer.id },
          data: {
            status: 'bounced',
            bouncedAt: new Date(),
            bounceReason: 'Delivery failed',
          },
        });
        bouncedCount++;
      }
    }

    if (sentCount === 0) {
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: {
          status: 'failed',
          stats: { totalRecipients: recipientCount, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: bouncedCount },
          updatedAt: new Date(),
        },
      });
      return res.status(502).json({ error: 'The email provider rejected every recipient. Check the backend email-provider logs and verified sender configuration before retrying.' });
    }

    // Update quota
    const newEmailsSent = quota.emailsSent + sentCount;
    const newEmailsBilled = quota.emailsBilled + (willCharge ? (sentCount - remaining) : 0);

    await prisma.emailQuota.update({
      where: { tenantId },
      data: {
        emailsSent: newEmailsSent,
        emailsBilled: newEmailsBilled,
        updatedAt: new Date(),
      },
    });

    // Create billing record if charged
    if (willCharge && totalCost > 0) {
      await prisma.emailBillingRecord.create({
        data: {
          id: randomUUID(),
          tenantId,
          campaignId: campaign.id,
          emailsSent: sentCount - remaining,
          ratePerEmail: costPerEmail,
          totalAmount: totalCost,
          currency: DEFAULT_EMAIL_PRICING.currency,
          billingDate: new Date(),
        },
      });
    }

    // Update campaign
    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        status: 'sent',
        sentAt: new Date(),
        stats: {
          totalRecipients: recipientCount,
          sent: sentCount,
          delivered: 0,
          opened: 0,
          clicked: 0,
          bounced: bouncedCount,
        },
        updatedAt: new Date(),
      },
    });

    res.json({
      message: 'Campaign sent successfully.',
      stats: {
        totalRecipients: recipientCount,
        sent: sentCount,
        bounced: bouncedCount,
      },
    });
  } catch (error) {
    console.error('Campaign send error:', error);
    res.status(500).json({ error: 'Could not send email campaign.' });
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
    if (name !== undefined) updateData.name = name.trim();
    if (subject !== undefined) updateData.subject = subject.trim();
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
