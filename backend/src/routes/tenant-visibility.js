import express from "express";
import prisma from "../db.js";
import { authenticateToken, requirePlatformAdmin } from "../../middleware/auth.js";
import hrFeatureService from "../services/hrFeatureService.js";
import { attributeAuditBranches, normalizeHRAuditEvent, summarizePlatformAudit } from "../utils/platformAuditInsights.js";
import { platformRuntimeMetrics } from "../utils/platformRuntimeMetrics.js";
import { getRailwayStatus } from "../services/railwayStatusService.js";
import { getCloudflareStatus } from "../services/cloudflareStatusService.js";
import { performance } from "node:perf_hooks";
import v8 from "node:v8";

const router = express.Router();

const HR_FEATURE_CATALOG = [
  { name: "attendance_tracking", label: "Attendance Tracking", description: "Attendance records, check-in/out and approvals" },
  { name: "shift_management", label: "Shift Management", description: "Shift setup, assignments and swaps" },
  { name: "leave_management", label: "Leave Management", description: "Leave types, requests, balances and approvals" },
  { name: "payroll_processing", label: "Payroll Processing", description: "Payroll visibility and processing controls" },
  { name: "performance_management", label: "Performance Management", description: "Performance reviews and appraisals" },
  { name: "training_management", label: "Training Management", description: "Training plans and employee development" },
];

const MAX_AUDIT_PAGE_SIZE = 100;

router.get('/runtime-health', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  const requestWindow = platformRuntimeMetrics.snapshot(Date.now(), 5);
  let database = { status: 'unavailable', latencyMs: null };
  const databaseStartedAt = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { status: 'connected', latencyMs: Math.round(performance.now() - databaseStartedAt) };
  } catch {
    database = { status: 'unavailable', latencyMs: null };
  }

  const memory = process.memoryUsage();
  const heapLimit = v8.getHeapStatistics().heap_size_limit;
  const heapUsedPercent = heapLimit ? Number((memory.heapUsed / heapLimit * 100).toFixed(1)) : 0;
  const eventLoop = performance.eventLoopUtilization();
  const instanceId = process.env.RAILWAY_REPLICA_ID || process.env.HOSTNAME || `process-${process.pid}`;
  const alerts = [];

  if (database.status !== 'connected') alerts.push({ level: 'critical', key: 'database', message: 'Database health check failed.' });
  if (requestWindow.requests >= 20 && requestWindow.serverErrorRatePercent >= 2) alerts.push({ level: 'critical', key: 'server-errors', message: 'API 5xx rate is at least 2% over the last five minutes.' });
  if (requestWindow.requests >= 20 && requestWindow.p95Ms >= 2000) alerts.push({ level: 'warning', key: 'latency', message: 'API p95 response time is at least two seconds over the last five minutes.' });
  if (heapUsedPercent >= 85) alerts.push({ level: 'warning', key: 'memory', message: 'Node.js heap usage is at least 85% of its configured limit.' });

  return res.json({
    sampledAt: new Date().toISOString(),
    scope: 'single-api-instance',
    instanceId,
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(process.uptime()),
    status: alerts.length ? 'degraded' : requestWindow.requests < 20 ? 'awaiting-traffic' : 'healthy',
    database,
    traffic: requestWindow,
    process: {
      rssMb: Number((memory.rss / 1024 / 1024).toFixed(1)),
      heapUsedMb: Number((memory.heapUsed / 1024 / 1024).toFixed(1)),
      heapLimitMb: Number((heapLimit / 1024 / 1024).toFixed(1)),
      heapUsedPercent,
      eventLoopUtilizationPercent: Number((eventLoop.utilization * 100).toFixed(1)),
    },
    alerts,
    limitations: [
      'Counters are in memory on this API instance and reset after restart.',
      'With multiple API replicas, this endpoint reports only the instance that received this request.',
      'Railway and Cloudflare infrastructure metrics are not included here.',
    ],
  });
});

router.get('/railway-status', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  return res.json(await getRailwayStatus());
});

router.get('/cloudflare-status', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  return res.json(await getCloudflareStatus());
});

function parsePositiveInt(value, fallback, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

function toPlatformAuditEntry(log, tenantNames, userEmails, branchNames) {
  const tenantId = log.tenantId === 'platform' ? log.targetTenantId : log.tenantId;
  const isPlatformAction = log.tenantId === 'platform';
  const metrics = log.changes && typeof log.changes === 'object' ? log.changes : {};
  return {
    id: log.id,
    tenantId,
    tenantName: tenantNames.get(tenantId) || (isPlatformAction ? 'Platform' : 'Business unavailable'),
    actor: log.userEmail || userEmails.get(log.userId) || (isPlatformAction ? 'Platform administrator' : 'Email unavailable'),
    subjectEmail: log.subjectEmail || null,
    branchId: log.branchId || null,
    branchName: log.branchName || branchNames.get(log.branchId) || null,
    ip: log.ip || null,
    engagement: ['view', 'engagement'].includes(log.action) ? {
      activeMs: Number(metrics.activeMs) || 0,
      interactionCount: Number(metrics.interactionCount) || 0,
      maxScrollDepth: Number(metrics.maxScrollDepth) || 0,
      kind: metrics.kind || log.action,
    } : null,
    action: log.action,
    model: log.model,
    statusCode: log.statusCode,
    severity: log.severity,
    createdAt: log.createdAt,
  };
}

router.get('/audit', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const page = parsePositiveInt(req.query.page, 1, 1000000);
    const limit = parsePositiveInt(req.query.limit, 25, MAX_AUDIT_PAGE_SIZE);
    const where = {};
    const tenantId = String(req.query.tenantId || '').trim();
    const branchId = String(req.query.branchId || '').trim();
    const action = String(req.query.action || '').trim().toLowerCase();
    const model = String(req.query.model || '').trim().slice(0, 80);
    const severity = String(req.query.severity || '').trim().toLowerCase();
    const userId = String(req.query.userId || '').trim();
    const search = String(req.query.search || '').trim().slice(0, 100);
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;

    if (tenantId) where.OR = [{ tenantId }, { targetTenantId: tenantId }];
    if (branchId) where.branchId = branchId;
    if (action) where.action = { contains: action, mode: 'insensitive' };
    if (model) where.model = { contains: model, mode: 'insensitive' };
    if (severity) where.severity = severity;
    if (userId) where.userId = userId;
    if (from || to) {
      where.createdAt = {};
      if (from && !Number.isNaN(from.getTime())) where.createdAt.gte = from;
      if (to && !Number.isNaN(to.getTime())) where.createdAt.lte = to;
    }
    if (search) {
      const [matchedTenants, matchedUsers, matchedBranches] = await Promise.all([
        prisma.tenant.findMany({
          where: { OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { slug: { contains: search, mode: 'insensitive' } },
          ] },
          select: { id: true },
          take: 100,
        }),
        prisma.user.findMany({ where: { email: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 100 }),
        prisma.branch.findMany({ where: { name: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 100 }),
      ]);
      const searchClause = { OR: [
        { action: { contains: search, mode: 'insensitive' } },
        { model: { contains: search, mode: 'insensitive' } },
        { userEmail: { contains: search, mode: 'insensitive' } },
        { subjectEmail: { contains: search, mode: 'insensitive' } },
        { branchName: { contains: search, mode: 'insensitive' } },
        { branchId: { in: matchedBranches.map(item => item.id) } },
        { ip: { contains: search, mode: 'insensitive' } },
        { userId: { in: matchedUsers.map(item => item.id) } },
        { tenantId: { in: matchedTenants.map(item => item.id) } },
        { targetTenantId: { in: matchedTenants.map(item => item.id) } },
      ] };
      where.AND = [...(where.AND || []), searchClause];
    }

    const hrWhere = {
      ...(tenantId ? { tenantId } : {}),
      ...(branchId ? { branchId } : {}),
      ...(userId ? { userId } : {}),
      ...(severity && severity !== 'info' ? { tenantId: '__no_hr_match__' } : {}),
      ...(action ? { action: { contains: action.replace(/^hr_/, ''), mode: 'insensitive' } } : {}),
      ...(model ? { recordType: { contains: model.replace(/^hr:?/i, ''), mode: 'insensitive' } } : {}),
      ...(from || to ? { createdAt: { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) } } : {}),
    };
    if (search) {
      const matchedHrUsers = await prisma.user.findMany({
        where: { email: { contains: search, mode: 'insensitive' } },
        select: { id: true },
        take: 100,
      });
      hrWhere.OR = [
        { action: { contains: search, mode: 'insensitive' } },
        { recordType: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { recordId: { contains: search, mode: 'insensitive' } },
        { userId: { in: matchedHrUsers.map(user => user.id) } },
      ];
    }

    const [logs, total, hrLogs, hrTotal] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: (page - 1) * limit + limit,
        select: { id: true, tenantId: true, targetTenantId: true, userId: true, userEmail: true, subjectUserId: true, subjectEmail: true, branchId: true, branchName: true, ip: true, action: true, model: true, changes: true, statusCode: true, severity: true, createdAt: true },
      }),
      prisma.auditLog.count({ where }),
      prisma.hRAuditLog.findMany({
        where: hrWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: (page - 1) * limit + limit,
        select: { id: true, tenantId: true, userId: true, branchId: true, recordType: true, recordId: true, employeeId: true, action: true, description: true, journalEntryId: true, createdAt: true },
      }).catch(error => {
        console.error('Platform audit HR activity query failed:', error?.code || error?.message);
        return [];
      }),
      prisma.hRAuditLog.count({ where: hrWhere }).catch(error => {
        console.error('Platform audit HR activity count failed:', error?.code || error?.message);
        return 0;
      }),
    ]);
    const normalizedHrLogs = hrLogs.map(normalizeHRAuditEvent);
    const skip = (page - 1) * limit;
    const mergedLogs = [...logs, ...normalizedHrLogs]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || String(b.id).localeCompare(String(a.id)))
      .slice(skip, skip + limit);
    const relatedTenantIds = [...new Set(mergedLogs.flatMap(log => [log.tenantId === 'platform' ? log.targetTenantId : log.tenantId].filter(Boolean)))];
    const missingBranchUserIds = [...new Set(mergedLogs.filter(log => !log.branchId && log.userId && !log.userId.startsWith('system')).map(log => log.userId))];
    const branchAssignments = missingBranchUserIds.length && relatedTenantIds.length
      ? await prisma.userBranch.findMany({
          where: { userId: { in: missingBranchUserIds }, branch: { tenantId: { in: relatedTenantIds }, isActive: true } },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: { userId: true, branchId: true, isPrimary: true, branch: { select: { tenantId: true, name: true } } },
        })
      : [];
    const attributedLogs = attributeAuditBranches(mergedLogs, branchAssignments);
    const relatedBranchIds = [...new Set(attributedLogs.map(log => log.branchId).filter(Boolean))];
    const tenants = relatedTenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: relatedTenantIds } }, select: { id: true, name: true } })
      : [];
    const branches = relatedBranchIds.length
      ? await prisma.branch.findMany({ where: { id: { in: relatedBranchIds } }, select: { id: true, name: true } })
      : [];
    const tenantNames = new Map(tenants.map(tenant => [tenant.id, tenant.name]));
    const branchNames = new Map(branches.map(branch => [branch.id, branch.name]));
    const missingEmailUserIds = [...new Set(mergedLogs.filter(log => !log.userEmail && log.userId && !log.userId.startsWith('system')).map(log => log.userId))];
    const usersWithEmail = missingEmailUserIds.length
      ? await prisma.user.findMany({ where: { id: { in: missingEmailUserIds } }, select: { id: true, email: true } })
      : [];
    const userEmails = new Map(usersWithEmail.filter(user => user.email).map(user => [user.id, user.email]));

    res.json({
      logs: attributedLogs.map(log => toPlatformAuditEntry(log, tenantNames, userEmails, branchNames)),
      pagination: { page, limit, total: total + hrTotal, pages: Math.max(1, Math.ceil((total + hrTotal) / limit)) },
      refreshedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Platform audit list error:', error);
    res.status(500).json({ error: 'Failed to load platform activity' });
  }
});

router.get('/audit/insights', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const days = parsePositiveInt(req.query.days, 30, 90);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const where = { tenantId: { not: 'platform' }, createdAt: { gte: since } };
    const hrWhere = { createdAt: { gte: since } };
    const [auditLogs, hrLogs, auditCount, hrCount] = await Promise.all([
      prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 20000,
      select: { tenantId: true, userId: true, userEmail: true, branchId: true, branchName: true, model: true, action: true, changes: true, severity: true, createdAt: true },
      }),
      prisma.hRAuditLog.findMany({
        where: hrWhere,
        orderBy: { createdAt: 'desc' },
        take: 20000,
        select: { id: true, tenantId: true, userId: true, branchId: true, recordType: true, recordId: true, employeeId: true, action: true, description: true, journalEntryId: true, createdAt: true },
      }).catch(error => {
        console.error('Platform HR audit insights query failed:', error?.code || error?.message);
        return [];
      }),
      prisma.auditLog.count({ where }),
      prisma.hRAuditLog.count({ where: hrWhere }).catch(error => {
        console.error('Platform HR audit insights count failed:', error?.code || error?.message);
        return 0;
      }),
    ]);
    const logs = [...auditLogs, ...hrLogs.map(normalizeHRAuditEvent)]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const missingActorIds = [...new Set(logs.filter(log => !log.userEmail && log.userId && !String(log.userId).startsWith('system')).map(log => log.userId))];
    const actorRows = missingActorIds.length
      ? await prisma.user.findMany({ where: { id: { in: missingActorIds } }, select: { id: true, email: true } })
      : [];
    const actorEmails = new Map(actorRows.map(user => [user.id, user.email]));
    for (const log of logs) if (!log.userEmail) log.userEmail = actorEmails.get(log.userId) || '';
    const missingBranchUserIds = [...new Set(logs.filter(log => !log.branchId && log.userId && !log.userId.startsWith('system')).map(log => log.userId))];
    const tenantIds = [...new Set(logs.map(log => log.tenantId).filter(Boolean))];
    const branchAssignments = missingBranchUserIds.length && tenantIds.length
      ? await prisma.userBranch.findMany({
          where: { userId: { in: missingBranchUserIds }, branch: { tenantId: { in: tenantIds }, isActive: true } },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: { userId: true, branchId: true, isPrimary: true, branch: { select: { tenantId: true, name: true } } },
        })
      : [];
    const attributedLogs = attributeAuditBranches(logs, branchAssignments);
    const usageSummary = summarizePlatformAudit(attributedLogs);
    const usageTenantIds = usageSummary.byBusiness.map(item => item.tenantId);
    const usageTenants = usageTenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: usageTenantIds } }, select: { id: true, name: true } })
      : [];
    const usageTenantNames = new Map(usageTenants.map(tenant => [tenant.id, tenant.name]));
    usageSummary.byBusiness = usageSummary.byBusiness.map(item => ({ ...item, tenantName: usageTenantNames.get(item.tenantId) || 'Business unavailable' }));
    const branchIds = [...new Set(usageSummary.byBranch.map(item => item.branchId).filter(Boolean))];
    const branches = branchIds.length
      ? await prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } })
      : [];
    const branchNames = new Map(branches.map(branch => [branch.id, branch.name]));
    usageSummary.byBranch = usageSummary.byBranch.map(item => ({
      ...item,
      branchName: item.branchName || branchNames.get(item.branchId) || (item.branchId ? 'Branch unavailable' : 'Tenant-wide / no branch context'),
      tenantName: usageTenantNames.get(item.tenantId) || 'Business unavailable',
    }));
    const totalEvents = auditCount + hrCount;
    res.json({
      days,
      totalEvents,
      sampledEvents: logs.length,
      truncated: totalEvents > logs.length,
      ...usageSummary,
      refreshedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Platform audit insights error:', error);
    res.status(500).json({ error: 'Failed to load platform usage insights' });
  }
});

// Deep platform analytics - algorithmic metrics over the audit event stream
router.get('/audit/analytics', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const where = { tenantId: { not: 'platform' }, createdAt: { gte: since } };

    const [logs, totalEvents] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 30000,
        select: {
          id: true, tenantId: true, userId: true, userEmail: true, branchId: true,
          ip: true, action: true, model: true, severity: true, createdAt: true, changes: true,
        },
      }),
      prisma.auditLog.count({ where }),
    ]);
    const tenantIds = [...new Set(logs.map(l => l.tenantId).filter(Boolean))];
    const tenantRows = tenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } })
      : [];
    const tenantNames = new Map(tenantRows.map(t => [t.id, t.name]));

    const isEngagement = (action) => action === 'view' || action === 'engagement';
    const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

    // Daily series (zero-filled across the whole window)
    const dailyMap = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(date, { date, events: 0, pageViews: 0, activeMinutes: 0, interactions: 0, users: new Set(), tenants: new Set(), logins: 0, failedLogins: 0, deletes: 0, errors: 0 });
    }
    const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));

    const actionCategories = {
      engagement: new Set(['view', 'engagement']),
      creates: new Set(['create', 'create_sensitive', 'staff_account_created', 'user_account_created']),
      updates: new Set(['update', 'update_sensitive']),
      deletes: new Set(['delete', 'delete_sensitive']),
      signins: new Set(['login']),
      failedSignins: new Set(['login_failed']),
      blockedSignins: new Set(['login_requires_reset', 'login_blocked_subscription', 'login_blocked_schedule']),
    };
    const actionMixMap = new Map();
    const severityMap = new Map();
    const tenantMap = new Map();
    const featureMap = new Map();
    const userMap = new Map();
    const failedIpMap = new Map();

    for (const log of logs) {
      const date = dayKey(log.createdAt);
      const d = dailyMap.get(date);
      const activeMs = Number(log.changes?.activeMs || 0);
      const interactions = Number(log.changes?.interactionCount || 0);
      const dt = new Date(log.createdAt);

      if (d) {
        d.events++;
        if (isEngagement(log.action)) { d.pageViews++; d.activeMinutes += activeMs / 60000; d.interactions += interactions; }
        if (log.userId) d.users.add(log.userId);
        if (log.tenantId) d.tenants.add(log.tenantId);
        if (log.action === 'login') d.logins++;
        if (log.action === 'login_failed') d.failedLogins++;
        if (log.action?.startsWith('delete')) d.deletes++;
        if (log.severity && log.severity !== 'info') d.errors++;
      }
      heatmap[(dt.getUTCDay() + 6) % 7][dt.getUTCHours()]++;

      let category = 'other';
      for (const [name, set] of Object.entries(actionCategories)) if (set.has(log.action)) { category = name; break; }
      actionMixMap.set(category, (actionMixMap.get(category) || 0) + 1);
      const sev = log.severity || 'info';
      severityMap.set(sev, (severityMap.get(sev) || 0) + 1);

      let t = tenantMap.get(log.tenantId);
      if (!t) {
        t = { tenantId: log.tenantId, tenantName: tenantNames.get(log.tenantId) || 'Unknown', events: 0, pageViews: 0, activeMs: 0, interactions: 0, users: new Set(), features: new Set(), logins: 0, failedLogins: 0, deletes: 0, sensitiveActions: 0, lastActiveAt: null, dailyEvents: new Map() };
        tenantMap.set(log.tenantId, t);
      }
      t.events++;
      t.dailyEvents.set(date, (t.dailyEvents.get(date) || 0) + 1);
      if (isEngagement(log.action)) { t.pageViews++; t.activeMs += activeMs; t.interactions += interactions; }
      if (log.userId) t.users.add(log.userId);
      if (log.model) t.features.add(log.model);
      if (log.action === 'login') t.logins++;
      if (log.action === 'login_failed') t.failedLogins++;
      if (log.action?.startsWith('delete')) t.deletes++;
      if (String(log.action).endsWith('_sensitive') || String(log.action).startsWith('delete')) t.sensitiveActions++;
      const ts = new Date(log.createdAt).getTime();
      if (!t.lastActiveAt || ts > new Date(t.lastActiveAt).getTime()) t.lastActiveAt = log.createdAt;

      let f = featureMap.get(log.model);
      if (!f) { f = { feature: log.model, events: 0, activeMs: 0, interactions: 0, tenants: new Set(), users: new Set(), lastUsedAt: null }; featureMap.set(log.model, f); }
      f.events++;
      f.activeMs += activeMs; f.interactions += interactions;
      if (log.tenantId) f.tenants.add(log.tenantId);
      if (log.userId) f.users.add(log.userId);
      const fts = new Date(log.createdAt).getTime();
      if (!f.lastUsedAt || fts > new Date(f.lastUsedAt).getTime()) f.lastUsedAt = log.createdAt;

      const uKey = log.userId || 'unknown';
      let u = userMap.get(uKey);
      if (!u) { u = { userId: log.userId, userEmail: log.userEmail || '', tenantId: log.tenantId, tenantName: tenantNames.get(log.tenantId) || '', events: 0, activeMs: 0, lastActionAt: null }; userMap.set(uKey, u); }
      u.events++; u.activeMs += activeMs;
      const uts = new Date(log.createdAt).getTime();
      if (!u.lastActionAt || uts > new Date(u.lastActionAt).getTime()) { u.lastActionAt = log.createdAt; u.lastAction = log.action; }

      if (log.action === 'login_failed' && log.ip) failedIpMap.set(log.ip, (failedIpMap.get(log.ip) || 0) + 1);
    }

    const daily = Array.from(dailyMap.values()).map(d => ({
      ...d,
      activeMinutes: Math.round(d.activeMinutes * 10) / 10,
      users: d.users.size, tenants: d.tenants.size,
    }));

    const actionMix = Array.from(actionMixMap.entries())
      .map(([category, count]) => ({ category, count, share: logs.length ? Math.round((count / logs.length) * 1000) / 10 : 0 }))
      .sort((a, b) => b.count - a.count);

    const scoreRule = 'score = 45% active-time (cap 10h) + 25% page views (cap 500) + 20% distinct users (cap 5) + 10% feature breadth (cap 8)';
    const tenants = Array.from(tenantMap.values()).map(t => {
      const activeMinutes = t.activeMs / 60000;
      const score = Math.round(100 * (
        0.45 * Math.min(activeMinutes / 600, 1)
        + 0.25 * Math.min(t.pageViews / 500, 1)
        + 0.20 * Math.min(t.users.size / 5, 1)
        + 0.10 * Math.min(t.features.size / 8, 1)
      ));
      const counts = Array.from(t.dailyEvents.values());
      const mean = counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
      const variance = counts.length ? counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length : 0;
      const std = Math.sqrt(variance);
      const latest = counts.length ? counts[counts.length - 1] : 0;
      const zScore = std > 0 ? Math.round(((latest - mean) / std) * 100) / 100 : 0;
      return {
        tenantId: t.tenantId, tenantName: t.tenantName, events: t.events, pageViews: t.pageViews,
        activeMinutes: Math.round(activeMinutes * 10) / 10, interactions: t.interactions,
        users: t.users.size, featuresUsed: t.features.size, logins: t.logins, failedLogins: t.failedLogins,
        deletes: t.deletes, sensitiveActions: t.sensitiveActions,
        lastActiveAt: t.lastActiveAt, engagementScore: score, activityZScore: zScore,
      };
    }).sort((a, b) => b.engagementScore - a.engagementScore || b.events - a.events);

    const features = Array.from(featureMap.values()).map(f => ({
      feature: f.feature, events: f.events, activeMinutes: Math.round((f.activeMs / 60000) * 10) / 10,
      interactions: f.interactions, tenants: f.tenants.size, users: f.users.size, lastUsedAt: f.lastUsedAt,
    })).sort((a, b) => b.activeMinutes - a.activeMinutes || b.events - a.events);

    const users = Array.from(userMap.values())
      .sort((a, b) => b.events - a.events).slice(0, 50)
      .map(u => ({ ...u, activeMinutes: Math.round((u.activeMs / 60000) * 10) / 10 }));

    const anomalies = tenants
      .filter(t => t.activityZScore >= 2 && t.events >= 10)
      .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: 'activity_spike', zScore: t.activityZScore, events: t.events }))
      .concat(
        tenants.filter(t => t.failedLogins >= 5)
          .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: 'failed_login_surge', failedLogins: t.failedLogins }))
      )
      .concat(
        tenants.filter(t => t.sensitiveActions >= 10)
          .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: 'sensitive_action_volume', sensitiveActions: t.sensitiveActions }))
      )
      .sort((a, b) => (b.zScore || 0) - (a.zScore || 0));

    const authMetrics = {
      logins: daily.reduce((s, d) => s + d.logins, 0),
      failedLogins: daily.reduce((s, d) => s + d.failedLogins, 0),
      uniqueUsers: new Set(logs.filter(l => l.action === 'login' && l.userId).map(l => l.userId)).size,
      topFailedIps: Array.from(failedIpMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ip, count]) => ({ ip, count })),
    };
    authMetrics.failureRate = authMetrics.logins + authMetrics.failedLogins > 0
      ? Math.round((authMetrics.failedLogins / (authMetrics.logins + authMetrics.failedLogins)) * 1000) / 10 : 0;

    res.json({
      meta: {
        days, sampledEvents: logs.length, totalEvents, truncated: totalEvents > logs.length,
        scoreRule, generatedAt: new Date().toISOString(),
      },
      totals: {
        events: logs.length, pageViews: daily.reduce((s, d) => s + d.pageViews, 0),
        activeMinutes: Math.round(daily.reduce((s, d) => s + d.activeMinutes, 0) * 10) / 10,
        tenants: tenantMap.size, users: userMap.size,
      },
      daily, heatmap, dayLabels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      actionMix, severity: Array.from(severityMap.entries()).map(([severity, count]) => ({ severity, count })).sort((a, b) => b.count - a.count),
      tenants, features, users: users.slice(0, 20), anomalies, authMetrics,
    });
  } catch (error) {
    console.error('Platform audit analytics error:', error);
    res.status(500).json({ error: 'Failed to load platform analytics' });
  }
});

router.get("/hr-features/catalog", authenticateToken, requirePlatformAdmin, async (_req, res) => {
  res.json({ features: HR_FEATURE_CATALOG });
});

router.get("/hr-features/tenants", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { search } = req.query;
    const tenants = await prisma.tenant.findMany({
      where: search ? {
        OR: [
          { name: { contains: String(search), mode: "insensitive" } },
          { slug: { contains: String(search), mode: "insensitive" } },
        ],
      } : {},
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        plan: { select: { id: true, name: true } },
        hrModuleFeatures: true,
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    });

    res.json({ tenants, features: HR_FEATURE_CATALOG });
  } catch (err) {
    console.error("List HR feature tenants error:", err);
    res.status(500).json({ error: "Failed to load HR feature tenants" });
  }
});

router.get("/hr-features/:tenantId", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.params.tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        hrModuleFeatures: true,
      },
    });

    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    res.json({ tenant, features: HR_FEATURE_CATALOG });
  } catch (err) {
    console.error("Get tenant HR features error:", err);
    res.status(500).json({ error: "Failed to load tenant HR features" });
  }
});

router.put("/hr-features/:tenantId/:featureName", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, featureName } = req.params;
    const { isEnabled, config } = req.body;

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const feature = Boolean(isEnabled)
      ? await hrFeatureService.enableFeature(tenantId, { featureName, config }, req.user.id)
      : await prisma.hRModuleFeature.upsert({
          where: { tenantId_featureName: { tenantId, featureName } },
          create: {
            tenantId,
            featureName,
            isEnabled: false,
            config: { ...(config || {}), updatedBy: req.user.id },
          },
          update: {
            isEnabled: false,
            config: { ...(config || {}), updatedBy: req.user.id },
          },
        });

    res.json({ feature });
  } catch (err) {
    console.error("Update tenant HR feature error:", err);
    res.status(500).json({ error: "Failed to update HR feature" });
  }
});

/**
 * GET /api/platform/tenants/activity/:tenantId
 * Get activity summary for a specific tenant (for SaaS admin visibility)
 */
router.get("/tenants/activity/:tenantId", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { days = 30 } = req.query;

    // Get tenant details
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { plan: true },
    });

    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Get activity summary
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    
    const [totalUsers, activeUsers, totalSales, totalSalesAmount, recentActivities] = await Promise.all([
      prisma.user.count({ where: { tenantId } }),
      prisma.user.count({
        where: {
          tenantId,
          updatedAt: { gte: since },
        },
      }),
      prisma.sale.count({ where: { tenantId, createdAt: { gte: since } } }),
      prisma.sale.aggregate({
        where: { tenantId, createdAt: { gte: since } },
        _sum: { totalAmount: true },
      }),
      prisma.tenantActivityLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);

    // Get feature usage from audit logs
    const featureUsageAudit = await prisma.auditLog.findMany({
      where: {
        tenantId,
        model: "Feature",
        createdAt: { gte: since },
      },
      distinct: ["action"],
    });

    return res.json({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        plan: tenant.plan?.name,
        status: tenant.status,
        createdAt: tenant.createdAt,
      },
      activity: {
        period: `${days} days`,
        totalUsers,
        activeUsers,
        totalSales,
        totalSalesAmount: totalSalesAmount._sum?.totalAmount || 0,
        avgSalesAmount: totalSales > 0 ? (totalSalesAmount._sum?.totalAmount || 0) / totalSales : 0,
        recentActivities,
      },
    });
  } catch (err) {
    console.error("Get tenant activity error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/platform/tenants/audit-trail/:tenantId
 * Get detailed audit trail for a specific tenant
 */
router.get("/tenants/audit-trail/:tenantId", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { action, model, severity, limit = 50, offset = 0 } = req.query;

    // Build filter
    const filter = { tenantId };
    if (action) filter.action = { contains: action, mode: "insensitive" };
    if (model) filter.model = { contains: model, mode: "insensitive" };
    if (severity) filter.severity = severity;

    const [auditLogs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: filter,
        orderBy: { createdAt: "desc" },
        take: parseInt(limit),
        skip: parseInt(offset),
      }),
      prisma.auditLog.count({ where: filter }),
    ]);

    return res.json({
      tenantId,
      total,
      limit: parseInt(limit),
      offset: parseInt(offset),
      auditLogs,
    });
  } catch (err) {
    console.error("Get audit trail error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/platform/tenants/metrics
 * Get metrics across all tenants (for SaaS overview)
 */
router.get("/tenants/metrics", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Get aggregated metrics
    const tenantCount = await prisma.tenant.count();
    const totalUsers = await prisma.user.count();
    const activeUsersCount = await prisma.user.count({
      where: { updatedAt: { gte: since } },
    });
    const totalSales = await prisma.sale.count({
      where: { createdAt: { gte: since } },
    });
    const totalSalesAmount = await prisma.sale.aggregate({
      where: { createdAt: { gte: since } },
      _sum: { totalAmount: true },
    });

    // Get top active tenants
    const topTenants = await prisma.tenantActivityLog.groupBy({
      by: ["tenantId"],
      where: { createdAt: { gte: since } },
      _count: true,
      orderBy: { _count: { tenantId: "desc" } },
      take: 10,
    });

    const topTenantsWithDetails = await Promise.all(
      topTenants.map(async (item) => {
        const tenant = await prisma.tenant.findUnique({
          where: { id: item.tenantId },
          select: { id: true, name: true, slug: true },
        });
        return {
          ...tenant,
          activityCount: item._count,
        };
      })
    );

    // Get critical audit events
    const criticalEvents = await prisma.auditLog.findMany({
      where: {
        severity: "critical",
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    return res.json({
      period: `${days} days`,
      tenants: {
        total: tenantCount,
      },
      users: {
        total: totalUsers,
        active: activeUsersCount,
      },
      sales: {
        total: totalSales,
        totalAmount: totalSalesAmount._sum?.totalAmount || 0,
      },
      topTenants: topTenantsWithDetails,
      criticalEvents,
    });
  } catch (err) {
    console.error("Get metrics error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/platform/tenants/admin-actions
 * Get all SaaS admin actions (operations where tenantId="platform")
 */
router.get("/tenants/admin-actions", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { severity, limit = 50, offset = 0 } = req.query;

    // Build filter
    const filter = { tenantId: "platform" };
    if (severity) filter.severity = severity;

    const [adminActions, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: filter,
        orderBy: { createdAt: "desc" },
        take: parseInt(limit),
        skip: parseInt(offset),
      }),
      prisma.auditLog.count({ where: filter }),
    ]);

    return res.json({
      total,
      limit: parseInt(limit),
      offset: parseInt(offset),
      adminActions,
    });
  } catch (err) {
    console.error("Get admin actions error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/platform/tenants/comparison
 * Compare metrics across multiple tenants
 */
router.get("/tenants/comparison", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Get all tenants with their metrics
    const tenants = await prisma.tenant.findMany({
      include: {
        plan: true,
      },
    });

    const comparison = await Promise.all(
      tenants.map(async (tenant) => {
        const [userCount, activeCount, saleCount, salesAmount, auditCount] = await Promise.all([
          prisma.user.count({ where: { tenantId: tenant.id } }),
          prisma.user.count({
            where: { tenantId: tenant.id, updatedAt: { gte: since } },
          }),
          prisma.sale.count({ where: { tenantId: tenant.id, createdAt: { gte: since } } }),
          prisma.sale.aggregate({
            where: { tenantId: tenant.id, createdAt: { gte: since } },
            _sum: { totalAmount: true },
          }),
          prisma.auditLog.count({
            where: { tenantId: tenant.id, createdAt: { gte: since } },
          }),
        ]);

        return {
          tenantId: tenant.id,
          tenantName: tenant.name,
          slug: tenant.slug,
          plan: tenant.plan?.name,
          status: tenant.status,
          users: {
            total: userCount,
            active: activeCount,
          },
          sales: {
            count: saleCount,
            totalAmount: salesAmount._sum?.totalAmount || 0,
          },
          operationsLogged: auditCount,
        };
      })
    );

    return res.json({
      period: `${days} days`,
      totalTenants: tenants.length,
      comparison: comparison.sort((a, b) => b.sales.totalAmount - a.sales.totalAmount),
    });
  } catch (err) {
    console.error("Get comparison error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
