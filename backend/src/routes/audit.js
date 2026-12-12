import { Router } from "express";
import prisma from "../db.js";
import { authenticateToken, requirePermission } from "../../middleware/auth.js";
import { requireFeature } from "../../middleware/featureCheck.js";
import { resolveAuditBranch } from "../utils/audit.js";

const router = Router();

const ALLOWED_FEATURE_VIEWS = new Set([
  'Dashboard', 'Sales', 'AI Advisor', 'Inventory', 'Receivables', 'Payables', 'Rentals',
  'Restaurant', 'Fuel Station', 'Manufacturing', 'Agriculture', 'Service Business', 'Returns',
  'Accounting', 'HR Management', 'Communication', 'Integrations', 'Reports', 'Audit Log',
  'Business Settings', 'Branches', 'Tax Management', 'Receipt Settings', 'Roles & Permissions',
  'Data Importer', 'Refer & Earn', 'Other',
]);

function authenticateTelemetry(req, res, next) {
  const silentResponse = {
    status() { return this; },
    json() {
      if (!res.headersSent) res.status(204).end();
      return this;
    },
  };
  return authenticateToken(req, silentResponse, next);
}

// Usage events store aggregate engagement metrics only, never page content or typed input.
router.post("/feature-view", authenticateTelemetry, async (req, res) => {
  try {
    const tenantId = req.user?.tenantId;
    const feature = String(req.body?.feature || '').trim().slice(0, 80);
    const kind = String(req.body?.kind || 'view');
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });
    if (!ALLOWED_FEATURE_VIEWS.has(feature) && !/^Report:[a-zA-Z0-9_-]{1,64}$/.test(feature)) {
      return res.status(400).json({ error: "Invalid feature view" });
    }
    if (!['view', 'engagement'].includes(kind)) return res.status(400).json({ error: "Invalid usage event" });

    const activeMs = Number(req.body?.activeMs || 0);
    const interactionCount = Number(req.body?.interactionCount || 0);
    const maxScrollDepth = Number(req.body?.maxScrollDepth || 0);
    if (!Number.isInteger(activeMs) || activeMs < 0 || activeMs > 60_000
      || !Number.isInteger(interactionCount) || interactionCount < 0 || interactionCount > 10_000
      || !Number.isFinite(maxScrollDepth) || maxScrollDepth < 0 || maxScrollDepth > 100) {
      return res.status(400).json({ error: "Invalid engagement metrics" });
    }

    const actor = req.user.email ? null : await prisma.user.findFirst({
      where: { id: req.user.id, tenantId },
      select: { email: true },
    });
    const branch = await resolveAuditBranch(req);

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: req.user.id,
        userEmail: req.user.email || actor?.email || "",
        branchId: branch?.branchId || null,
        branchName: branch?.branchName || null,
        ip: req.ip || req.connection?.remoteAddress || null,
        action: kind,
        model: feature,
        changes: { kind, activeMs, interactionCount, maxScrollDepth: Math.round(maxScrollDepth) },
        statusCode: 200,
        severity: "info",
      },
    });
    res.status(204).end();
  } catch (error) {
    console.error("Feature usage event failed:", error.message);
    res.status(500).json({ error: "Failed to record feature usage" });
  }
});

// List audit logs for the current tenant
router.get("/", authenticateToken, requireFeature("audit"), requirePermission("canViewAuditReport"), async (req, res) => {
  try {
    const tenantId = req.user?.tenantId;
    const { model, action, userId, from, to, page = 1, limit = 50 } = req.query;

    const where = { tenantId };
    if (model) where.model = model;
    if (action) where.action = action;
    if (userId) where.userId = userId;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.auditLog.count({ where }),
    ]);

    res.json({ logs, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    console.error("Audit log list error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get audit log summary (counts by model and action)
router.get("/summary", authenticateToken, requireFeature("audit"), requirePermission("canViewAuditReport"), async (req, res) => {
  try {
    const tenantId = req.user?.tenantId;
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // last 30 days

    const logs = await prisma.auditLog.findMany({
      where: { tenantId, createdAt: { gte: since } },
      select: { model: true, action: true, createdAt: true },
    });

    const byModel = {};
    const byAction = {};
    const byDay = {};

    for (const log of logs) {
      byModel[log.model] = (byModel[log.model] || 0) + 1;
      byAction[log.action] = (byAction[log.action] || 0) + 1;
      const day = log.createdAt.toISOString().slice(0, 10);
      byDay[day] = (byDay[day] || 0) + 1;
    }

    res.json({ byModel, byAction, byDay, total: logs.length });
  } catch (err) {
    console.error("Audit summary error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
