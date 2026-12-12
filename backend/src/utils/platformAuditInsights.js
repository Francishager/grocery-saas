const KAMPALA_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Kampala',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function attributeAuditBranches(logs, assignments) {
  const assignedByActor = new Map();
  for (const assignment of assignments) {
    const key = `${assignment.branch?.tenantId || ''}:${assignment.userId}`;
    const rows = assignedByActor.get(key) || [];
    rows.push(assignment);
    assignedByActor.set(key, rows);
  }

  return logs.map(log => {
    if (log.branchId || !log.userId || !log.tenantId || log.tenantId === 'platform') {
      return { ...log, branchAttribution: log.branchId ? 'recorded' : 'no-branch-context' };
    }
    const candidates = assignedByActor.get(`${log.tenantId}:${log.userId}`) || [];
    const primary = candidates.find(item => item.isPrimary);
    const assignment = primary || (candidates.length === 1 ? candidates[0] : null);
    if (!assignment) return { ...log, branchAttribution: 'no-branch-context' };
    return {
      ...log,
      branchId: assignment.branchId,
      branchName: log.branchName || assignment.branch?.name || null,
      branchAttribution: primary ? 'actor-primary-branch' : 'actor-only-branch',
    };
  });
}

export function normalizeHRAuditEvent(log) {
  return {
    id: `hr:${log.id}`,
    tenantId: log.tenantId,
    targetTenantId: null,
    userId: log.userId,
    userEmail: '',
    subjectUserId: log.employeeId || null,
    subjectEmail: null,
    branchId: log.branchId || null,
    branchName: null,
    ip: null,
    action: `hr_${log.action}`,
    model: `HR:${log.recordType}`,
    changes: { description: log.description || null, journalEntryId: log.journalEntryId || null },
    statusCode: 200,
    severity: 'info',
    createdAt: log.createdAt,
  };
}

export function summarizePlatformAudit(logs) {
  const featureVisits = new Set();
  const featureStats = new Map();
  const byAction = new Map();
  const byUser = new Map();
  const bySeverity = new Map();
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0, pageViews: 0, activeMs: 0, interactionCount: 0 }));
  const pageViews = new Map();
  const pagesByHour = Array.from({ length: 24 }, () => new Map());
  const tenantFeatureStats = new Map();
  const byDay = new Map();
  const branchStats = new Map();

  for (const log of logs) {
    const localTime = Object.fromEntries(KAMPALA_FORMATTER.formatToParts(log.createdAt).map(({ type, value }) => [type, value]));
    const localDay = `${localTime.year}-${localTime.month}-${localTime.day}`;
    const isFeatureUsage = log.action === 'view' || log.action === 'engagement';
    const feature = String(log.model || 'Other').trim();
    const branchKey = `${log.tenantId}:${log.branchId || 'unassigned'}`;
    const branch = branchStats.get(branchKey) || {
      tenantId: log.tenantId,
      branchId: log.branchId || null,
      branchName: log.branchName || null,
      eventCount: 0,
      pageViews: 0,
      activeMs: 0,
      interactionCount: 0,
      inferredEventCount: 0,
    };
    branch.eventCount += 1;
    if (log.branchAttribution === 'actor-primary-branch' || log.branchAttribution === 'actor-only-branch') branch.inferredEventCount += 1;
    if (isFeatureUsage) {
      const metrics = log.changes && typeof log.changes === 'object' ? log.changes : {};
      branch.pageViews += log.action === 'view' ? 1 : 0;
      branch.activeMs += Math.max(0, Number(metrics.activeMs) || 0);
      branch.interactionCount += Math.max(0, Number(metrics.interactionCount) || 0);
    }
    if (!branch.branchName && log.branchName) branch.branchName = log.branchName;
    branchStats.set(branchKey, branch);
    if (isFeatureUsage && feature) {
      const stats = featureStats.get(feature) || { feature, count: 0, activeMs: 0, interactionCount: 0, maxScrollDepth: 0 };
      const visitKey = `${log.tenantId}:${log.userId}:${feature.toLowerCase()}:${localDay}`;
      if (!featureVisits.has(visitKey)) {
        featureVisits.add(visitKey);
        stats.count += 1;
      }
      const metrics = log.changes && typeof log.changes === 'object' ? log.changes : {};
      stats.activeMs += Math.max(0, Number(metrics.activeMs) || 0);
      stats.interactionCount += Math.max(0, Number(metrics.interactionCount) || 0);
      stats.maxScrollDepth = Math.max(stats.maxScrollDepth, Math.min(100, Number(metrics.maxScrollDepth) || 0));
      featureStats.set(feature, stats);

      const tenantFeatureKey = `${log.tenantId}:${feature.toLowerCase()}`;
      const tenantStats = tenantFeatureStats.get(tenantFeatureKey) || {
        tenantId: log.tenantId, feature, count: 0, activeMs: 0, interactionCount: 0, maxScrollDepth: 0,
      };
      if (!featureVisits.has(`${visitKey}:tenant`)) {
        featureVisits.add(`${visitKey}:tenant`);
        tenantStats.count += 1;
      }
      tenantStats.activeMs += Math.max(0, Number(metrics.activeMs) || 0);
      tenantStats.interactionCount += Math.max(0, Number(metrics.interactionCount) || 0);
      tenantStats.maxScrollDepth = Math.max(tenantStats.maxScrollDepth, Math.min(100, Number(metrics.maxScrollDepth) || 0));
      tenantFeatureStats.set(tenantFeatureKey, tenantStats);
    }

    const actionStats = byAction.get(log.action) || { action: log.action, count: 0, severity: 'info' };
    actionStats.count += 1;
    if (log.severity === 'critical' || (log.severity === 'warning' && actionStats.severity !== 'critical')) {
      actionStats.severity = log.severity;
    }
    byAction.set(log.action, actionStats);
    bySeverity.set(log.severity || 'info', (bySeverity.get(log.severity || 'info') || 0) + 1);

    if (log.userId && !String(log.userId).startsWith('system')) {
      const userStats = byUser.get(log.userId) || {
        userId: log.userId,
        userEmail: log.userEmail || '',
        actionCount: 0,
        activeMs: 0,
        lastAction: log.action,
        lastActionAt: log.createdAt,
      };
      userStats.actionCount += 1;
      userStats.activeMs += isFeatureUsage ? Math.max(0, Number(log.changes?.activeMs) || 0) : 0;
      if (!userStats.userEmail && log.userEmail) userStats.userEmail = log.userEmail;
      if (log.createdAt > userStats.lastActionAt) {
        userStats.lastAction = log.action;
        userStats.lastActionAt = log.createdAt;
      }
      byUser.set(log.userId, userStats);
    }
    const hour = byHour[Number(localTime.hour)];
    hour.count += 1;
    if (isFeatureUsage) {
      const metrics = log.changes && typeof log.changes === 'object' ? log.changes : {};
      hour.pageViews += log.action === 'view' ? 1 : 0;
      hour.activeMs += Math.max(0, Number(metrics.activeMs) || 0);
      hour.interactionCount += Math.max(0, Number(metrics.interactionCount) || 0);
      if (log.action === 'view') {
        pageViews.set(feature, (pageViews.get(feature) || 0) + 1);
        const pages = pagesByHour[Number(localTime.hour)];
        pages.set(feature, (pages.get(feature) || 0) + 1);
      }
    }
    byDay.set(localDay, (byDay.get(localDay) || 0) + 1);
  }

  return {
    featureRankingRule: 'All features, including Dashboard; rank by visible active time, then interactions, then distinct business-user-days. Time pauses while hidden or idle.',
    byFeature: [...featureStats.values()].sort((a, b) => b.activeMs - a.activeMs || b.interactionCount - a.interactionCount || b.count - a.count).slice(0, 12),
    byAction: [...byAction.values()].sort((a, b) => b.count - a.count),
    bySeverity: [...bySeverity].map(([severity, count]) => ({ severity, count })).sort((a, b) => b.count - a.count || a.severity.localeCompare(b.severity)),
    byUser: [...byUser.values()].sort((a, b) => b.actionCount - a.actionCount || b.activeMs - a.activeMs || a.userEmail.localeCompare(b.userEmail)).slice(0, 20),
    byHour: byHour.map((item, hour) => ({
      ...item,
      topPages: [...pagesByHour[hour]].map(([page, views]) => ({ page, views })).sort((a, b) => b.views - a.views || a.page.localeCompare(b.page)).slice(0, 8),
    })),
    byPage: [...pageViews].map(([page, views]) => ({ page, views })).sort((a, b) => b.views - a.views || a.page.localeCompare(b.page)).slice(0, 20),
    byBranch: [...branchStats.values()].sort((a, b) => b.eventCount - a.eventCount || String(a.branchId || '').localeCompare(String(b.branchId || ''))),
    byBusiness: [...new Set([...tenantFeatureStats.values()].map(item => item.tenantId))].map(tenantId => {
      const allFeatures = [...tenantFeatureStats.values()].filter(item => item.tenantId === tenantId)
        .sort((a, b) => b.activeMs - a.activeMs || b.interactionCount - a.interactionCount || b.count - a.count);
      return {
        tenantId,
        tenantName: '',
        activeMs: allFeatures.reduce((sum, item) => sum + item.activeMs, 0),
        interactionCount: allFeatures.reduce((sum, item) => sum + item.interactionCount, 0),
        features: allFeatures.slice(0, 5),
      };
    }).sort((a, b) => b.activeMs - a.activeMs || b.interactionCount - a.interactionCount).slice(0, 30),
    byDay: [...byDay].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)),
  };
}
