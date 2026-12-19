import prisma from "../db.js";
import { createTenantNotification } from "./notifications.js";

/**
 * Log an audit event (SaaS admin operations or system events)
 * @param {object} opts
 * @param {string} opts.tenantId - tenant ID or "platform" for SaaS admin operations
 * @param {string} [opts.targetTenantId] - which tenant was affected by this operation (for cross-tenant operations)
 * @param {string} opts.userId
 * @param {string} opts.userEmail
 * @param {string} [opts.subjectUserId] - affected user, when different from the actor
 * @param {string} [opts.subjectEmail]
 * @param {string} [opts.branchId]
 * @param {string} [opts.branchName]
 * @param {string} opts.action - create | update | delete | login | checkout | bulk_import | suspend | enable | disable | reset | etc.
 * @param {string} opts.model - Product | Sale | Purchase | User | Plan | Tenant | Feature | etc.
 * @param {string} [opts.recordId]
 * @param {object} [opts.changes] - { before, after } or { data }
 * @param {string} [opts.ip]
 * @param {number} [opts.statusCode] - HTTP status code (default 200)
 * @param {string} [opts.severity] - info | warning | critical (default: derived from statusCode)
 */
export async function auditLog(opts) {
  try {
    const severity = opts.severity || (opts.statusCode && opts.statusCode >= 400 ? "warning" : "info");
    let userEmail = opts.userEmail || "";
    if (!userEmail && opts.userId && !String(opts.userId).startsWith('system')) {
      const actor = await prisma.user.findUnique({ where: { id: opts.userId }, select: { email: true } });
      userEmail = actor?.email || "";
    }
    await prisma.auditLog.create({
      data: {
        tenantId: opts.tenantId || "platform",
        targetTenantId: opts.targetTenantId || null,
        userId: opts.userId || "system",
        userEmail,
        subjectUserId: opts.subjectUserId || null,
        subjectEmail: opts.subjectEmail || null,
        branchId: opts.branchId || null,
        branchName: opts.branchName || null,
        action: opts.action,
        model: opts.model,
        recordId: opts.recordId || null,
        changes: opts.changes || null,
        ip: opts.ip || null,
        statusCode: opts.statusCode || 200,
        severity,
      },
    });
  } catch (err) {
    // Never let audit logging break the main operation
    console.error("Audit log write failed:", err.message);
  }
}

/**
 * Log a tenant activity event (captures what users in a tenant are doing)
 * @param {object} opts
 * @param {string} opts.tenantId - tenant ID
 * @param {string} opts.userId - user ID
 * @param {string} opts.userEmail - user email
 * @param {string} opts.action - login, create_product, create_sale, update_product, delete_sale, view_report, etc.
 * @param {string} opts.model - Product, Sale, User, Report, etc.
 * @param {string} [opts.recordId] - ID of the affected record
 * @param {object} [opts.details] - additional context (e.g., { quantity: 10, amount: 500 })
 */
export async function logTenantActivity(opts) {
  try {
    await prisma.tenantActivityLog.create({
      data: {
        tenantId: opts.tenantId,
        userId: opts.userId,
        userEmail: opts.userEmail,
        action: opts.action,
        model: opts.model,
        recordId: opts.recordId || null,
        details: opts.details || null,
      },
    });
  } catch (err) {
    console.error("Tenant activity log write failed:", err.message);
  }
}

export async function resolveAuditBranch(req) {
  const explicitBranchId = req.body?.branchId || req.body?.branch_id || req.params?.branchId
    || req.query?.branchId || req.headers?.['x-jibusales-branch'];
  const fallbackBranchId = req.user?.branchId || req.user?.cashAccount?.branchId || null;
  const candidateId = explicitBranchId || fallbackBranchId;
  const tenantId = req.user?.tenantId;
  if (!candidateId || !tenantId || candidateId === 'all') return null;

  const branch = await prisma.branch.findFirst({
    where: { id: String(candidateId), tenantId },
    select: { id: true, name: true },
  });
  if (!branch) return null;

  if (!['owner', 'admin'].includes(String(req.user?.role || '').toLowerCase())) {
    const assignment = await prisma.userBranch.findUnique({
      where: { userId_branchId: { userId: req.user.id, branchId: branch.id } },
      select: { id: true },
    });
    if (!assignment) return null;
  }

  return { branchId: branch.id, branchName: branch.name };
}

function changedFieldNames(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  return Object.keys(body).filter(key => /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)).slice(0, 20);
}

const SENSITIVE_KEY = /pass|secret|token|pin|otp|cvv|card|authorization|credential|signature|salt|hash/i;
const MAX_AUDIT_PAYLOAD_CHARS = 4000;

function sanitizeAuditValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:') || value.length > 500) return `[${value.length} chars]`;
    return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 4) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 25).map(item => sanitizeAuditValue(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) { out[key] = '[redacted]'; continue; }
      out[key] = sanitizeAuditValue(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

function sanitizeAuditPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const sanitized = sanitizeAuditValue(body);
  try {
    const json = JSON.stringify(sanitized);
    return json.length > MAX_AUDIT_PAYLOAD_CHARS ? { _truncated: true, preview: json.slice(0, MAX_AUDIT_PAYLOAD_CHARS) } : sanitized;
  } catch {
    return null;
  }
}

/**
 * Express middleware to auto-audit all mutating requests
 * Captures POST/PUT/PATCH/DELETE and logs all responses (success and failure)
 * Logs SaaS admin operations at platform level
 */
export function auditMiddleware() {
  return async (req, res, next) => {
    // Chat content has its own private store; do not duplicate it in shared audit logs.
    if (req.originalUrl.split('?')[0].startsWith('/api/ai/')) return next();
    // Feature view events are emitted explicitly with a validated, non-sensitive module name.
    if (req.originalUrl.split('?')[0] === '/api/audit/feature-view') return next();
    // Client error reports are diagnostic events, not tenant business activity.
    if (req.originalUrl.split('?')[0] === '/api/platform/client-errors') return next();
    // Only audit mutating methods
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();

    const originalEnd = res.end.bind(res);
    let responseBody = "";
    const maxResponseCapture = 64 * 1024;
    const captureResponseChunk = (chunk) => {
      if (!chunk || responseBody.length >= maxResponseCapture) return;
      const text = typeof chunk === "string"
        ? chunk
        : (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : "");
      if (text) responseBody += text.slice(0, maxResponseCapture - responseBody.length);
    };

    // Capture response body
    const originalWrite = res.write.bind(res);
    res.write = function (chunk, ...args) {
      captureResponseChunk(chunk);
      return originalWrite(chunk, ...args);
    };

    res.end = function (chunk, ...args) {
      captureResponseChunk(chunk);

      // Audit all mutating requests (both success and failure) if an actor is authenticated.
      // Waiter-portal sessions authenticate via req.waiterSession instead of req.user.
      const waiterActor = !req.user && req.waiterSession?.waiter ? {
        id: `waiter:${req.waiterSession.waiter.id}`,
        email: `${req.waiterSession.waiter.name || 'Waiter'} (Waiter)`,
        tenantId: req.waiterSession.tenant?.id || null,
        role: 'waiter',
      } : null;
      const actor = req.user || waiterActor;
      if (actor) {
        const action = req.method === "POST" ? "create"
          : req.method === "PUT" || req.method === "PATCH" ? "update"
          : req.method === "DELETE" ? "delete" : "update";

        const model = extractModel(req.originalUrl);
        const recordId = extractRecordId(req) || (res.statusCode < 400 ? extractResponseRecordId(responseBody, model) : null);
        const isSaaSAdmin = actor.role === "saas_admin";
        const isPlatformRoute = req.originalUrl.includes("/api/admin") || req.originalUrl.includes("/api/platform");
        const isSensitiveOperation = isSensitive(req.originalUrl, action, model);
        const severity = res.statusCode >= 500 ? "critical" : (res.statusCode >= 400 || isSensitiveOperation ? "warning" : "info");
        const payload = sanitizeAuditPayload(req.body);
        const requestPath = (req.originalUrl || "").split("?")[0];

        // Log with high priority for SaaS admin, failed operations, or sensitive operations
        void (async () => {
          const branch = isSaaSAdmin || isPlatformRoute || waiterActor ? null : await resolveAuditBranch(req);
          await auditLog({
            tenantId: isSaaSAdmin || isPlatformRoute ? "platform" : (actor.tenantId || "unknown"),
            targetTenantId: isPlatformRoute
              ? (req.params?.tenantId || req.body?.tenantId || (req.originalUrl.includes("/subscriptions/") ? req.params?.id : null))
              : null,
            userId: actor.id || "unknown",
            userEmail: actor.email || "",
            branchId: branch?.branchId || null,
            branchName: branch?.branchName || null,
            action: isSensitiveOperation ? action + "_sensitive" : action,
            model,
            recordId,
            changes: { statusCode: res.statusCode, path: requestPath, changedFields: changedFieldNames(req.body), ...(payload ? { data: payload } : {}) },
            ip: req.ip || req.connection?.remoteAddress,
            statusCode: res.statusCode,
            severity: isSensitiveOperation || isSaaSAdmin ? "critical" : severity,
          });

          if (res.statusCode < 400 && !isSaaSAdmin && !isPlatformRoute && actor.tenantId && !waiterActor) {
            await logTenantActivity({
              tenantId: actor.tenantId,
              userId: actor.id,
              userEmail: actor.email,
              action,
              model,
              recordId,
              details: { source: 'api', statusCode: res.statusCode, branchId: branch?.branchId || null, changedFields: changedFieldNames(req.body) },
            });
          }

          // Let the business owner know when staff perform deletions, sensitive
          // operations, or hit server errors — their business, their oversight.
          const ownerNotice = actor.tenantId && !isSaaSAdmin && !isPlatformRoute && actor.role !== 'owner'
            && (action === 'delete' || isSensitiveOperation || res.statusCode >= 500);
          if (ownerNotice) {
            const owners = await prisma.user.findMany({
              where: { tenantId: actor.tenantId, role: 'owner', isActive: true },
              select: { id: true },
            });
            const who = actor.email || actor.id || 'A staff member';
            const what = `${action} on ${model}${recordId ? ` (${String(recordId).slice(0, 8)})` : ''}`;
            const title = res.statusCode >= 500 ? 'Staff action failed' : action === 'delete' ? 'Staff deleted a record' : 'Sensitive staff action';
            const message = `${who} ${what} via ${requestPath}${res.statusCode >= 400 ? ` (status ${res.statusCode})` : ''}.`;
            await Promise.all(owners.map(owner => createTenantNotification({
              tenantId: actor.tenantId,
              userId: owner.id,
              title,
              message,
              type: res.statusCode >= 500 ? 'error' : 'warning',
              metadata: { link: '/tenant/audit', auditAction: action, model, recordId },
            }).catch(err => console.error('Owner audit notification failed:', err.message))));
          }
        })().catch(() => {});
      }

      return originalEnd(chunk, ...args);
    };

    next();
  };
}

/**
 * Check if operation is sensitive and should be marked for high-priority auditing
 */
function isSensitive(url, action, model) {
  const sensitivePatterns = [
    "/admin/",
    "/platform/",
    "subscription",
    "reset-password",
    "permission",
    "feature",
    "plan",
    "tenant",
    "role",
    "invite",
    "provision",
  ];
  return sensitivePatterns.some(p => url.toLowerCase().includes(p));
}

function extractModel(url) {
  // Comprehensive model mapping for all routes
  const modelMap = {
    inventory: "Product",
    sales: "Sale",
    purchases: "Purchase",
    auth: "User",
    tenants: "Tenant",
    admin: "TenantAdmin",
    platform: "PlatformAdmin",
    expenses: "Expense",
    receivables: "Customer",
    payables: "Supplier",
    staff: "Staff",
    branches: "Branch",
    accounting: "Account",
    reports: "Report",
    audit: "AuditLog",
    settings: "Settings",
    integrations: "Integration",
    notifications: "Notification",
    restaurant: "Restaurant",
    fuel: "FuelStation",
    service: "Service",
    manufacturing: "Manufacturing",
    agriculture: "Agriculture",
    rentals: "Rental",
    returns: "Return",
    transfers: "Transfer",
  };

  // Check for specific paths first
  if (url.includes("/subscription")) return "Subscription";
  if (url.includes("/plan")) return "Plan";
  if (url.includes("/feature")) return "Feature";
  if (url.includes("/role")) return "Role";
  if (url.includes("/permission")) return "Permission";
  if (url.includes("/reset-password")) return "User";
  if (url.includes("/invite")) return "Invitation";
  if (url.includes("/provision")) return "Tenant";
  if (url.includes("/create-tenant")) return "Tenant";
  if (url.includes("/businesses")) return "Tenant";

  const segment = url.split("/")[2] || "";
  return modelMap[segment] || segment.charAt(0).toUpperCase() + segment.slice(1) || "Unknown";
}

function extractRecordId(req) {
  // Try to get ID from params or body first
  const direct = req.params?.id || req.body?.id || req.body?.tenantId || req.body?.planId || req.body?.featureId || req.body?.userId || null;
  if (direct) return direct;
  // req.params is empty at the /api mount level, so recover the record id from
  // the URL path: cuid-style ids (cm…), uuids, or trailing numeric ids.
  const segments = String(req.originalUrl || "").split("?")[0].split("/").filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (/^c[a-z0-9]{20,}$/i.test(segment) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) || /^\d{1,20}$/.test(segment)) {
      return segment;
    }
  }
  return null;
}

export function extractResponseRecordId(responseBody, model) {
  if (!responseBody) return null;
  try {
    const payload = JSON.parse(responseBody);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    if (typeof payload.id === "string" && payload.id) return payload.id;

    const modelKey = String(model || "").replace(/[^a-z0-9]/gi, "").toLowerCase();
    const candidates = [modelKey, `${modelKey}s`, "record", "data", "result"];
    for (const key of candidates) {
      const value = payload[key];
      if (value && typeof value === "object" && !Array.isArray(value) && typeof value.id === "string" && value.id) {
        return value.id;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Log user login event
 */
export async function logLogin(req, user, success = true, reason = null) {
  try {
    const action = success ? "login" : "login_failed";
    const statusCode = success ? 200 : 401;

    await auditLog({
      tenantId: user?.tenantId || "platform",
      targetTenantId: user?.tenantId || null,
      userId: user?.id || "unknown",
      userEmail: user?.email || String(req.body?.email || '').trim().toLowerCase().slice(0, 254),
      branchId: req.body?.branchId || req.query?.branchId || user?.branchId || null,
      action,
      model: "Authentication",
      recordId: user?.id || null,
      changes: reason ? { reason } : null,
      ip: req.ip || req.connection?.remoteAddress,
      statusCode,
      severity: success ? "info" : "warning",
    });
  } catch (err) {
    console.error("Login audit log failed:", err.message);
  }
}

/**
 * Log user logout event
 */
export async function logLogout(req, user) {
  try {
    await auditLog({
      tenantId: user?.tenantId || "platform",
      userId: user?.id || "unknown",
      userEmail: user?.email || "",
      branchId: user?.branchId || null,
      action: "logout",
      model: "Authentication",
      recordId: user?.id || null,
      ip: req.ip || req.connection?.remoteAddress,
      statusCode: 200,
      severity: "info",
    });
  } catch (err) {
    console.error("Logout audit log failed:", err.message);
  }
}

/**
 * Log branch switch event
 */
export async function logBranchSwitch(req, user, fromBranchId, toBranchId) {
  try {
    await auditLog({
      tenantId: user?.tenantId || "platform",
      userId: user?.id || "unknown",
      userEmail: user?.email || "",
      branchId: toBranchId || null,
      action: "branch_switch",
      model: "Branch",
      recordId: toBranchId || null,
      changes: { fromBranchId, toBranchId },
      ip: req.ip || req.connection?.remoteAddress,
      statusCode: 200,
      severity: "info",
    });
  } catch (err) {
    console.error("Branch switch audit log failed:", err.message);
  }
}

/**
 * Log page view event
 */
export async function logPageView(req, user, page, branchId = null) {
  try {
    await auditLog({
      tenantId: user?.tenantId || "platform",
      userId: user?.id || "unknown",
      userEmail: user?.email || "",
      branchId: branchId || user?.branchId || null,
      action: "view",
      model: page,
      ip: req.ip || req.connection?.remoteAddress,
      statusCode: 200,
      severity: "info",
    });
  } catch (err) {
    console.error("Page view audit log failed:", err.message);
  }
}
