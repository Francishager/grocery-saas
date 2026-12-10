const SYSTEM_ACTORS = new Set(['', 'system', 'unknown']);

function actorKey(event) {
  const id = String(event.userId || '').trim();
  return SYSTEM_ACTORS.has(id.toLowerCase()) ? null : id;
}

function timestamp(event) {
  const value = new Date(event.createdAt).getTime();
  return Number.isFinite(value) ? value : 0;
}

export function buildTopUsersByActivity(auditEvents = [], tenantEvents = []) {
  const users = new Map();
  const add = (event, source) => {
    const userId = actorKey(event);
    if (!userId) return;

    let user = users.get(userId);
    if (!user) {
      user = {
        userId,
        userEmail: '',
        auditCount: 0,
        tenantCount: 0,
        activeMs: 0,
        lastAction: event.action || '',
        lastActionAt: event.createdAt,
      };
      users.set(userId, user);
    }

    user.userEmail ||= String(event.userEmail || '').trim();
    if (source === 'audit') {
      user.auditCount++;
      user.activeMs += Number(event.changes?.activeMs) || 0;
    } else {
      user.tenantCount++;
    }

    if (timestamp(event) > timestamp({ createdAt: user.lastActionAt })) {
      user.lastAction = event.action || user.lastAction;
      user.lastActionAt = event.createdAt;
    }
  };

  auditEvents.forEach(event => add(event, 'audit'));
  tenantEvents.forEach(event => add(event, 'tenant'));

  return Array.from(users.values())
    .map(({ auditCount, tenantCount, ...user }) => ({
      ...user,
      userEmail: user.userEmail || 'Business user',
      // Successful operations are written to both streams. Use the larger count
      // so those duplicate records do not inflate a user's activity ranking.
      actionCount: Math.max(auditCount, tenantCount),
    }))
    .sort((a, b) => b.actionCount - a.actionCount || timestamp({ createdAt: b.lastActionAt }) - timestamp({ createdAt: a.lastActionAt }))
    .slice(0, 50);
}
