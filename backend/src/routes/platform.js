import { Router } from "express";
import prisma from "../db.js";
import { authenticateToken, requirePlatformAdmin } from "../../middleware/auth.js";
import { ensureTenantAccountingSetup } from "../services/tenantAccountingSetupService.js";
import { invalidateFeatureCache } from "../../middleware/featureCheck.js";
import { platformRuntimeMetrics } from "../utils/platformRuntimeMetrics.js";
import { getRailwayStatus, getCloudflareStatus } from "../utils/externalStatus.js";
import { buildTopUsersByActivity } from "../utils/platformAuditUserRanking.js";
import { normalizeHRAuditEvent } from "../utils/platformAuditInsights.js";

const router = Router();

// Platform audit logs - for SaaS admin to view all system activity
router.get("/audit", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { search, tenantId, branchId, action, model, severity, userId, page = 1, limit = 25, from, to } = req.query;

    const where = {};
    if (search) {
      where.OR = [
        { userEmail: { contains: String(search), mode: "insensitive" } },
        { subjectEmail: { contains: String(search), mode: "insensitive" } },
        { action: { contains: String(search), mode: "insensitive" } },
        { model: { contains: String(search), mode: "insensitive" } },
      ];
    }
    if (tenantId) where.tenantId = String(tenantId);
    if (branchId) where.branchId = String(branchId);
    if (action) where.action = String(action);
    if (model) where.model = String(model);
    if (severity) where.severity = String(severity);
    if (userId) where.userId = String(userId);
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }

    const skip = (Number(page) - 1) * Number(limit);
    const [auditLogs, total, hrLogs, hrTotal] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: skip + Number(limit),
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
        },
      }),
      prisma.auditLog.count({ where }),
      prisma.hRAuditLog.findMany({
        where: {
          ...(tenantId ? { tenantId: String(tenantId) } : {}),
          ...(branchId ? { branchId: String(branchId) } : {}),
          ...(userId ? { userId: String(userId) } : {}),
          ...(severity && String(severity) !== "info" ? { tenantId: "__no_hr_match__" } : {}),
          ...(action ? { action: { contains: String(action).replace(/^hr_/, ""), mode: "insensitive" } } : {}),
          ...(model ? { recordType: { contains: String(model).replace(/^hr:?/i, ""), mode: "insensitive" } } : {}),
          ...(from || to ? { createdAt: { ...(from ? { gte: new Date(String(from)) } : {}), ...(to ? { lte: new Date(String(to)) } : {}) } } : {}),
          ...(search ? { OR: [
            { action: { contains: String(search), mode: "insensitive" } },
            { recordType: { contains: String(search), mode: "insensitive" } },
            { description: { contains: String(search), mode: "insensitive" } },
            { recordId: { contains: String(search), mode: "insensitive" } },
          ] } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: skip + Number(limit),
        select: { id: true, tenantId: true, userId: true, branchId: true, recordType: true, recordId: true, employeeId: true, action: true, description: true, journalEntryId: true, createdAt: true },
      }).catch(err => {
        console.error("Platform HR audit list query failed:", err?.code || err?.message);
        return [];
      }),
      prisma.hRAuditLog.count({
        where: {
          ...(tenantId ? { tenantId: String(tenantId) } : {}),
          ...(branchId ? { branchId: String(branchId) } : {}),
          ...(userId ? { userId: String(userId) } : {}),
          ...(severity && String(severity) !== "info" ? { tenantId: "__no_hr_match__" } : {}),
          ...(action ? { action: { contains: String(action).replace(/^hr_/, ""), mode: "insensitive" } } : {}),
          ...(model ? { recordType: { contains: String(model).replace(/^hr:?/i, ""), mode: "insensitive" } } : {}),
          ...(from || to ? { createdAt: { ...(from ? { gte: new Date(String(from)) } : {}), ...(to ? { lte: new Date(String(to)) } : {}) } } : {}),
          ...(search ? { OR: [
            { action: { contains: String(search), mode: "insensitive" } },
            { recordType: { contains: String(search), mode: "insensitive" } },
            { description: { contains: String(search), mode: "insensitive" } },
            { recordId: { contains: String(search), mode: "insensitive" } },
          ] } : {}),
        },
      }).catch(err => {
        console.error("Platform HR audit count query failed:", err?.code || err?.message);
        return 0;
      }),
    ]);

    const hrTenantIds = [...new Set(hrLogs.map(log => log.tenantId).filter(Boolean))];
    const hrTenants = hrTenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: hrTenantIds } }, select: { id: true, name: true } })
      : [];
    const hrTenantNames = new Map(hrTenants.map(tenant => [tenant.id, tenant.name]));
    const logs = [...auditLogs, ...hrLogs.map(log => ({
      ...normalizeHRAuditEvent(log),
      tenant: { id: log.tenantId, name: hrTenantNames.get(log.tenantId) || "Business unavailable" },
    }))]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(skip, skip + Number(limit));

    const enrichedLogs = await Promise.all(logs.map(async (log) => {
      let tenantName = log.tenant?.name || "Platform";
      let branchName = log.branchName || null;

      // Fetch branch name if not present
      if (log.branchId && !branchName) {
        const branch = await prisma.branch.findUnique({
          where: { id: log.branchId },
          select: { name: true },
        });
        branchName = branch?.name || null;
      }

      // Get actor name if available
      let actor = null;
      if (log.userId && log.userId !== "system") {
        const user = await prisma.user.findUnique({
          where: { id: log.userId },
          select: { fname: true, lname: true },
        });
        actor = user ? [user.fname, user.lname].filter(Boolean).join(" ") || log.userEmail || null : log.userEmail || null;
      }

      return {
        ...log,
        tenantName,
        branchName,
        actor,
      };
    }));

    res.json({
      logs: enrichedLogs,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total: total + hrTotal,
        pages: Math.ceil((total + hrTotal) / Number(limit)),
      },
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Platform audit list error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Platform audit insights - analytics dashboard
router.get("/audit/insights", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const businessAuditWhere = { tenantId: { not: "platform" }, createdAt: { gte: since } };
    const hrWhere = { createdAt: { gte: since } };
    const [auditLogs, tenantActivity, hrLogs, auditTotal, hrTotal] = await Promise.all([
      prisma.auditLog.findMany({
        where: businessAuditWhere,
        orderBy: { createdAt: "desc" },
        take: 20000,
        include: { tenant: { select: { id: true, name: true } } },
      }),
      prisma.tenantActivityLog.findMany({
        where: { tenantId: { not: "platform" }, createdAt: { gte: since } },
        select: { userId: true, userEmail: true, action: true, createdAt: true },
      }),
      prisma.hRAuditLog.findMany({
        where: hrWhere,
        orderBy: { createdAt: "desc" },
        take: 20000,
        select: { id: true, tenantId: true, userId: true, branchId: true, recordType: true, recordId: true, employeeId: true, action: true, description: true, journalEntryId: true, createdAt: true },
      }).catch(err => {
        console.error("Platform HR audit insights query failed:", err?.code || err?.message);
        return [];
      }),
      prisma.auditLog.count({ where: businessAuditWhere }),
      prisma.hRAuditLog.count({ where: hrWhere }).catch(err => {
        console.error("Platform HR audit insights count failed:", err?.code || err?.message);
        return 0;
      }),
    ]);
    const hrTenantIds = [...new Set(hrLogs.map(log => log.tenantId).filter(Boolean))];
    const hrTenants = hrTenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: hrTenantIds } }, select: { id: true, name: true } })
      : [];
    const hrTenantNames = new Map(hrTenants.map(tenant => [tenant.id, tenant.name]));
    const logs = [...auditLogs, ...hrLogs.map(log => ({
      ...normalizeHRAuditEvent(log),
      tenant: { id: log.tenantId, name: hrTenantNames.get(log.tenantId) || "Business unavailable" },
    }))].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const userIdsWithoutEmail = [...new Set(logs.filter(log => !log.userEmail && log.userId && !String(log.userId).startsWith("system")).map(log => log.userId))];
    const actorUsers = userIdsWithoutEmail.length
      ? await prisma.user.findMany({ where: { id: { in: userIdsWithoutEmail } }, select: { id: true, email: true } })
      : [];
    const actorEmails = new Map(actorUsers.map(user => [user.id, user.email]));
    for (const log of logs) if (!log.userEmail) log.userEmail = actorEmails.get(log.userId) || "";

    // Total events
    const totalEvents = auditTotal + hrTotal;

    // By branch
    const byBranchMap = new Map();
    logs.forEach(log => {
      const key = `${log.tenantId}_${log.branchId || 'null'}`;
      if (!byBranchMap.has(key)) {
        byBranchMap.set(key, {
          tenantId: log.tenantId,
          tenantName: log.tenant?.name || "Unknown",
          branchId: log.branchId,
          branchName: log.branchName || "Main",
          eventCount: 0,
          pageViews: 0,
          activeMs: 0,
          interactionCount: 0,
          inferredEventCount: 0,
        });
      }
      const data = byBranchMap.get(key);
      data.eventCount++;
      if (log.action === "view" || log.action === "engagement") {
        data.pageViews++;
        data.activeMs += log.changes?.activeMs || 0;
        data.interactionCount += log.changes?.interactionCount || 0;
      }
    });
    const byBranch = Array.from(byBranchMap.values());

    // By feature (model)
    const byFeatureMap = new Map();
    logs.forEach(log => {
      if (!byFeatureMap.has(log.model)) {
        byFeatureMap.set(log.model, {
          feature: log.model,
          count: 0,
          activeMs: 0,
          interactionCount: 0,
          maxScrollDepth: 0,
        });
      }
      const data = byFeatureMap.get(log.model);
      data.count++;
      data.activeMs += log.changes?.activeMs || 0;
      data.interactionCount += log.changes?.interactionCount || 0;
      data.maxScrollDepth = Math.max(data.maxScrollDepth, log.changes?.maxScrollDepth || 0);
    });
    const byFeature = Array.from(byFeatureMap.values()).sort((a, b) => b.count - a.count);

    // By hour
    const byHourMap = new Map();
    logs.forEach(log => {
      const hour = new Date(log.createdAt).getHours();
      if (!byHourMap.has(hour)) {
        byHourMap.set(hour, {
          hour,
          count: 0,
          pageViews: 0,
          activeMs: 0,
          interactionCount: 0,
          topPages: new Map(),
        });
      }
      const data = byHourMap.get(hour);
      data.count++;
      if (log.action === "view" || log.action === "engagement") {
        data.pageViews++;
        data.activeMs += log.changes?.activeMs || 0;
        data.interactionCount += log.changes?.interactionCount || 0;
        const page = log.model;
        data.topPages.set(page, (data.topPages.get(page) || 0) + 1);
      }
    });
    const byHour = Array.from(byHourMap.values())
      .sort((a, b) => a.hour - b.hour)
      .map(h => ({
        ...h,
        topPages: Array.from(h.topPages.entries())
          .map(([page, views]) => ({ page, views }))
          .sort((a, b) => b.views - a.views)
          .slice(0, 5),
      }));

    // By page
    const byPageMap = new Map();
    logs.forEach(log => {
      if (log.action === "view" || log.action === "engagement") {
        byPageMap.set(log.model, (byPageMap.get(log.model) || 0) + 1);
      }
    });
    const byPage = Array.from(byPageMap.entries())
      .map(([page, views]) => ({ page, views }))
      .sort((a, b) => b.views - a.views);

    // By business (tenant)
    const byBusinessMap = new Map();
    logs.forEach(log => {
      if (!byBusinessMap.has(log.tenantId)) {
        byBusinessMap.set(log.tenantId, {
          tenantId: log.tenantId,
          tenantName: log.tenant?.name || "Unknown",
          activeMs: 0,
          interactionCount: 0,
          features: new Map(),
        });
      }
      const data = byBusinessMap.get(log.tenantId);
      data.activeMs += log.changes?.activeMs || 0;
      data.interactionCount += log.changes?.interactionCount || 0;

      if (!data.features.has(log.model)) {
        data.features.set(log.model, {
          feature: log.model,
          count: 0,
          activeMs: 0,
          interactionCount: 0,
          maxScrollDepth: 0,
        });
      }
      const featureData = data.features.get(log.model);
      featureData.count++;
      featureData.activeMs += log.changes?.activeMs || 0;
      featureData.interactionCount += log.changes?.interactionCount || 0;
      featureData.maxScrollDepth = Math.max(featureData.maxScrollDepth, log.changes?.maxScrollDepth || 0);
    });
    const byBusiness = Array.from(byBusinessMap.values()).map(b => ({
      ...b,
      features: Array.from(b.features.values()).sort((a, b) => b.count - a.count),
    }));

    // By user
    const byUser = buildTopUsersByActivity(logs, tenantActivity);

    // By action type
    const byActionMap = new Map();
    logs.forEach(log => {
      if (!byActionMap.has(log.action)) {
        byActionMap.set(log.action, {
          action: log.action,
          count: 0,
          severity: log.severity,
        });
      }
      byActionMap.get(log.action).count++;
    });
    const byAction = Array.from(byActionMap.values())
      .sort((a, b) => b.count - a.count);

    // By severity
    const bySeverityMap = new Map();
    logs.forEach(log => {
      const severity = log.severity || "info";
      if (!bySeverityMap.has(severity)) {
        bySeverityMap.set(severity, {
          severity,
          count: 0,
        });
      }
      bySeverityMap.get(log.severity).count++;
    });
    const bySeverity = Array.from(bySeverityMap.values())
      .sort((a, b) => b.count - a.count);

    res.json({
      totalEvents,
      sampledEvents: logs.length,
      byBranch,
      byFeature,
      byHour,
      byPage,
      byBusiness,
      byUser,
      byAction,
      bySeverity,
      featureRankingRule: "Activity metrics use recorded feature views, measured time and interactions; action activity is ranked separately.",
      truncated: totalEvents > logs.length,
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Platform audit insights error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Deep platform analytics - algorithmic metrics over the audit event stream
router.get("/audit/analytics", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const logs = await prisma.auditLog.findMany({
      where: { tenantId: { not: "platform" }, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 30000,
      select: {
        id: true, tenantId: true, userId: true, userEmail: true, branchId: true,
        ip: true, action: true, model: true, severity: true, createdAt: true, changes: true,
        tenant: { select: { id: true, name: true } },
      },
    });
    const totalEvents = await prisma.auditLog.count({ where: { tenantId: { not: "platform" }, createdAt: { gte: since } } });

    const isEngagement = (action) => action === "view" || action === "engagement";
    const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

    // ---- Daily series (zero-filled across the whole window) ----
    const dailyMap = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(date, { date, events: 0, pageViews: 0, activeMinutes: 0, interactions: 0, users: new Set(), tenants: new Set(), logins: 0, failedLogins: 0, deletes: 0, errors: 0 });
    }
    const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));

    const actionCategories = {
      engagement: new Set(["view", "engagement"]),
      creates: new Set(["create", "create_sensitive", "staff_account_created", "user_account_created"]),
      updates: new Set(["update", "update_sensitive"]),
      deletes: new Set(["delete", "delete_sensitive"]),
      signins: new Set(["login"]),
      failedSignins: new Set(["login_failed"]),
      blockedSignins: new Set(["login_requires_reset", "login_blocked_subscription", "login_blocked_schedule"]),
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
        if (log.action === "login") d.logins++;
        if (log.action === "login_failed") d.failedLogins++;
        if (log.action?.startsWith("delete")) d.deletes++;
        if (log.severity && log.severity !== "info") d.errors++;
      }
      const dow = (dt.getUTCDay() + 6) % 7; // Mon=0
      heatmap[dow][dt.getUTCHours()]++;

      let category = "other";
      for (const [name, set] of Object.entries(actionCategories)) if (set.has(log.action)) { category = name; break; }
      actionMixMap.set(category, (actionMixMap.get(category) || 0) + 1);
      const sev = log.severity || "info";
      severityMap.set(sev, (severityMap.get(sev) || 0) + 1);

      // Per-tenant rollup
      let t = tenantMap.get(log.tenantId);
      if (!t) {
        t = { tenantId: log.tenantId, tenantName: log.tenant?.name || "Unknown", events: 0, pageViews: 0, activeMs: 0, interactions: 0, users: new Set(), features: new Set(), logins: 0, failedLogins: 0, deletes: 0, sensitiveActions: 0, lastActiveAt: null, dailyEvents: new Map() };
        tenantMap.set(log.tenantId, t);
      }
      t.events++;
      t.dailyEvents.set(date, (t.dailyEvents.get(date) || 0) + 1);
      if (isEngagement(log.action)) { t.pageViews++; t.activeMs += activeMs; t.interactions += interactions; }
      if (log.userId) t.users.add(log.userId);
      if (log.model) t.features.add(log.model);
      if (log.action === "login") t.logins++;
      if (log.action === "login_failed") t.failedLogins++;
      if (log.action?.startsWith("delete")) t.deletes++;
      if (String(log.action).endsWith("_sensitive") || String(log.action).startsWith("delete")) t.sensitiveActions++;
      const ts = new Date(log.createdAt).getTime();
      if (!t.lastActiveAt || ts > new Date(t.lastActiveAt).getTime()) t.lastActiveAt = log.createdAt;

      // Feature adoption
      let f = featureMap.get(log.model);
      if (!f) { f = { feature: log.model, events: 0, activeMs: 0, interactions: 0, tenants: new Set(), users: new Set(), lastUsedAt: null }; featureMap.set(log.model, f); }
      f.events++;
      f.activeMs += activeMs; f.interactions += interactions;
      if (log.tenantId) f.tenants.add(log.tenantId);
      if (log.userId) f.users.add(log.userId);
      const fts = new Date(log.createdAt).getTime();
      if (!f.lastUsedAt || fts > new Date(f.lastUsedAt).getTime()) f.lastUsedAt = log.createdAt;

      // User activity
      let u = userMap.get(log.userId || "unknown");
      if (!u) { u = { userId: log.userId, userEmail: log.userEmail || "", tenantId: log.tenantId, tenantName: log.tenant?.name || "", events: 0, activeMs: 0, lastActionAt: null }; userMap.set(log.userId || "unknown", u); }
      u.events++; u.activeMs += activeMs;
      const uts = new Date(log.createdAt).getTime();
      if (!u.lastActionAt || uts > new Date(u.lastActionAt).getTime()) { u.lastActionAt = log.createdAt; u.lastAction = log.action; }

      if (log.action === "login_failed" && log.ip) failedIpMap.set(log.ip, (failedIpMap.get(log.ip) || 0) + 1);
    }

    const daily = Array.from(dailyMap.values()).map(d => ({
      ...d,
      activeMinutes: Math.round(d.activeMinutes * 10) / 10,
      users: d.users.size, tenants: d.tenants.size,
    }));

    const actionMix = Array.from(actionMixMap.entries())
      .map(([category, count]) => ({ category, count, share: logs.length ? Math.round((count / logs.length) * 1000) / 10 : 0 }))
      .sort((a, b) => b.count - a.count);

    // Engagement score 0-100: sustained use matters more than raw clicks
    const scoreRule = "score = 45% active-time (cap 10h) + 25% page views (cap 500) + 20% distinct users (cap 5) + 10% feature breadth (cap 8)";
    const tenants = Array.from(tenantMap.values()).map(t => {
      const activeMinutes = t.activeMs / 60000;
      const score = Math.round(100 * (
        0.45 * Math.min(activeMinutes / 600, 1)
        + 0.25 * Math.min(t.pageViews / 500, 1)
        + 0.20 * Math.min(t.users.size / 5, 1)
        + 0.10 * Math.min(t.features.size / 8, 1)
      ));
      // Anomaly: latest-day events vs the tenant's own daily baseline (z-score)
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
      .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: "activity_spike", zScore: t.activityZScore, events: t.events }))
      .concat(
        tenants.filter(t => t.failedLogins >= 5)
          .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: "failed_login_surge", failedLogins: t.failedLogins }))
      )
      .concat(
        tenants.filter(t => t.sensitiveActions >= 10)
          .map(t => ({ tenantId: t.tenantId, tenantName: t.tenantName, kind: "sensitive_action_volume", sensitiveActions: t.sensitiveActions }))
      )
      .sort((a, b) => (b.zScore || 0) - (a.zScore || 0));

    const authMetrics = {
      logins: daily.reduce((s, d) => s + d.logins, 0),
      failedLogins: daily.reduce((s, d) => s + d.failedLogins, 0),
      uniqueUsers: new Set(logs.filter(l => l.action === "login" && l.userId).map(l => l.userId)).size,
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
      daily, heatmap, dayLabels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      actionMix, severity: Array.from(severityMap.entries()).map(([severity, count]) => ({ severity, count })).sort((a, b) => b.count - a.count),
      tenants, features, users: users.slice(0, 20), anomalies, authMetrics,
    });
  } catch (err) {
    console.error("Platform audit analytics error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Runtime health endpoint
router.get("/runtime-health", authenticateToken, requirePlatformAdmin, async (_req, res) => {
  const { platformRuntimeMetrics } = await import("../utils/platformRuntimeMetrics.js");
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
  const heapLimit = require('v8').getHeapStatistics().heap_size_limit;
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

// Railway platform status
router.get("/railway-status", authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    const response = await fetch('https://status.railway.app/v1/status.json');
    if (!response.ok) throw new Error('Failed to fetch Railway status');
    const data = await response.json();
    res.json({
      status: data.indicator === 'none' ? 'operational' : data.indicator === 'minor' ? 'degraded' : 'unavailable',
      description: data.description || data.indicator,
      checkedAt: new Date().toISOString(),
      stale: false,
      incidents: data.incidents || [],
      affectedComponents: data.components?.filter(c => c.status !== 'operational').map(c => ({ name: c.name, status: c.status })) || [],
      scheduledMaintenances: data.scheduled_maintenances || [],
      sourceUrl: 'https://status.railway.com/',
    });
  } catch {
    res.json({
      status: 'unavailable',
      description: 'Railway status could not be checked right now.',
      checkedAt: new Date().toISOString(),
      stale: true,
      incidents: [],
      affectedComponents: [],
      scheduledMaintenances: [],
      sourceUrl: 'https://status.railway.com/',
    });
  }
});

// Cloudflare status
router.get("/cloudflare-status", authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    const response = await fetch('https://www.cloudflarestatus.com/api/v2/summary.json');
    if (!response.ok) throw new Error('Failed to fetch Cloudflare status');
    const data = await response.json();
    const incidents = data.incidents || [];
    const components = data.components || [];
    res.json({
      status: data.status?.indicator === 'none' ? 'operational' : data.status?.indicator === 'minor' ? 'degraded' : 'unavailable',
      description: data.status?.description || 'Cloudflare platform status',
      checkedAt: new Date().toISOString(),
      stale: false,
      incidents: incidents.map(i => ({
        name: i.name,
        status: i.status,
        impact: i.impact,
        updatedAt: i.updated_at,
        components: i.components || [],
      })),
      affectedComponents: components.filter(c => c.status !== 'operational').map(c => ({ name: c.name, status: c.status })) || [],
      scheduledMaintenances: data.scheduled_maintenances || [],
      frontend: { status: 'reachable', httpStatus: 200, latencyMs: null, url: 'https://core.jibusales.app' },
      sourceUrl: 'https://www.cloudflarestatus.com/',
    });
  } catch {
    res.json({
      status: 'unavailable',
      description: 'Cloudflare status could not be checked right now.',
      checkedAt: new Date().toISOString(),
      stale: true,
      incidents: [],
      affectedComponents: [],
      scheduledMaintenances: [],
      frontend: { status: 'unreachable', httpStatus: null, latencyMs: null, url: '' },
      sourceUrl: 'https://www.cloudflarestatus.com/',
    });
  }
});

// Platform stats
router.get("/stats", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [tenants, users, plans, features] = await Promise.all([
      prisma.tenant.count(),
      prisma.user.count(),
      prisma.plan.count(),
      prisma.feature.count(),
    ]);
    const activeTenants = await prisma.tenant.count({ where: { status: "active" } });
    res.json({ tenants, activeTenants, users, plans, features });
  } catch (err) {
    console.error("Platform stats error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// List plans
router.get("/plans", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const plans = await prisma.plan.findMany({ include: { _count: { select: { tenants: true } } }, orderBy: { price: "asc" } });
    res.json(plans);
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

function sanitizeInstallmentOptions(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const min = Number(value.minInstallmentAmount ?? value.minAmount ?? 0);
  return {
    enabled: value.enabled !== false,
    minInstallmentAmount: Number.isFinite(min) && min > 0 ? min : 0,
  };
}

// Create plan
router.post("/plans", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { installmentOptions, ...rest } = req.body || {};
    const sanitized = sanitizeInstallmentOptions(installmentOptions);
    const plan = await prisma.plan.create({ data: { ...rest, ...(sanitized !== undefined ? { installmentOptions: sanitized } : {}) } });
    res.status(201).json({ message: "Plan created", plan });
  } catch (err) {
    console.error("Create plan error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Update plan
router.put("/plans/:id", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { installmentOptions, ...rest } = req.body || {};
    const sanitized = sanitizeInstallmentOptions(installmentOptions);
    const plan = await prisma.plan.update({ where: { id: req.params.id }, data: { ...rest, ...(sanitized !== undefined ? { installmentOptions: sanitized } : {}) } });
    invalidateFeatureCache();
    res.json({ message: "Plan updated", plan });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});


// Delete plan
router.delete("/plans/:id", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await prisma.planFeature.deleteMany({ where: { planId: req.params.id } });
    await prisma.plan.delete({ where: { id: req.params.id } });
    res.json({ message: "Plan deleted" });
  } catch (err) {
    console.error("Delete plan error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get plan features
router.get("/plans/:planId/features", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const pfs = await prisma.planFeature.findMany({ where: { planId: req.params.planId }, include: { feature: true } });
    res.json(pfs);
  } catch (err) {
    console.error("Get plan features error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Delete feature
router.delete("/features/:id", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await prisma.planFeature.deleteMany({ where: { featureId: req.params.id } });
    await prisma.tenantFeature.deleteMany({ where: { featureId: req.params.id } });
    await prisma.feature.delete({ where: { id: req.params.id } });
    res.json({ message: "Feature deleted" });
  } catch (err) {
    console.error("Delete feature error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
// List features
router.get("/features", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const features = await prisma.feature.findMany({ include: { _count: { select: { planFeatures: true, tenantFeatures: true } } }, orderBy: { name: "asc" } });
    res.json(features);
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Create feature
router.post("/features", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { name, displayName, description, category, module: featureModule, isActive } = req.body;
    if (!name || !displayName) {
      return res.status(400).json({ error: "name and displayName are required" });
    }
    const feature = await prisma.feature.create({
      data: { name, displayName, description: description || null, category: category || "core", module: featureModule || name.split(".")[0] || "core", isActive: isActive !== false }
    });
    res.status(201).json({ message: "Feature created", feature });
  } catch (err) {
    console.error("Create feature error:", err);
    if (err.code === "P2002") {
      return res.status(409).json({ error: "Feature name already exists" });
    }
    res.status(500).json({ error: "Internal server error", detail: err.message });
  }
});

// Assign feature to plan
router.post("/plan-features", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { planId, featureId, enabled = true } = req.body;
    if (!planId || !featureId) return res.status(400).json({ error: "planId and featureId required" });
    const pf = await prisma.planFeature.upsert({ where: { planId_featureId: { planId, featureId } }, update: { enabled }, create: { planId, featureId, enabled } });
    const tenants = await prisma.tenant.findMany({ where: { planId }, select: { id: true } });
    tenants.forEach(({ id }) => invalidateFeatureCache(id));
    res.status(201).json({ message: "Feature assigned to plan", planFeature: pf });
  } catch (err) {
    console.error("Assign feature error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Override feature for tenant
router.post("/tenant-features", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, featureId, enabled = true } = req.body;
    if (!tenantId || !featureId) return res.status(400).json({ error: "tenantId and featureId required" });
    const tf = await prisma.tenantFeature.upsert({ where: { tenantId_featureId: { tenantId, featureId } }, update: { enabled }, create: { tenantId, featureId, enabled } });
    invalidateFeatureCache(tenantId);
    res.json({ message: "Tenant feature override saved", tenantFeature: tf });
  } catch (err) {
    console.error("Override feature error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Seed dev data
router.post("/seed", authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const bcrypt = (await import("bcryptjs")).default;

    // Create plan if not exists
    const plan = await prisma.plan.upsert({
      where: { name: "Starter" },
      update: {},
      create: { name: "Starter", slug: "starter", price: 0, billingCycle: "monthly", features: ["inventory", "sales", "reports"], maxUsers: 5, maxProducts: 100, isDefault: true },
    });

    // Create tenant
    const tenant = await prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({ data: { name: "Dev Business", slug: "dev-business", email: "dev@example.com", status: "active", planId: plan.id } });
      await ensureTenantAccountingSetup(tx, { tenantId: created.id, userId: req.user?.id, enableNewSetups: true });
      return created;
    });

    // Create owner
    const hashed = await bcrypt.hash("password123", 12);
    const user = await prisma.user.create({ data: { email: "owner@dev.com", password: hashed, fname: "Dev", lname: "Owner", tenantId: tenant.id, role: "owner" } });

    // Create sample products
    const products = await Promise.all([
      prisma.product.create({ data: { name: "Rice (1kg)", sku: "RICE-1", price: 3500, cost: 2800, quantity: 50, tenantId: tenant.id } }),
      prisma.product.create({ data: { name: "Sugar (1kg)", sku: "SUG-1", price: 4000, cost: 3200, quantity: 30, tenantId: tenant.id } }),
      prisma.product.create({ data: { name: "Cooking Oil (1L)", sku: "OIL-1", price: 6000, cost: 4800, quantity: 20, tenantId: tenant.id } }),
    ]);

    res.status(201).json({ message: "Seed data created", tenant, user: { email: "owner@dev.com" }, products: products.length });
  } catch (err) {
    console.error("Seed error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
