import { currentRequestContext } from './requestContext.js';

// Tenant-isolation safety net.
//
// Tenant scoping is enforced in application code (scopedWhere / explicit
// tenantId filters). This Prisma client extension watches queries on models
// that have a tenantId column and reports any guarded read/write whose `where`
// clause does not reference tenantId while a tenant request context is active.
//
// Modes (env TENANT_QUERY_GUARD):
//   off     - disabled
//   warn    - log each distinct model+action once per process (default)
//   enforce - throw, turning a missed scope into a request failure
//
// Platform roles (saas_admin / platform_admin / platform_staff / super_admin)
// are exempt because they legitimately query across tenants.

const MODE = String(process.env.TENANT_QUERY_GUARD || 'warn').trim().toLowerCase();
const PLATFORM_ROLES = new Set(['saas_admin', 'platform_admin', 'platform_staff', 'super_admin']);
const GUARDED_ACTIONS = new Set([
  'findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy',
  'updateMany', 'deleteMany',
]);

function tenantScopedModels(client) {
  const models = client._runtimeDataModel?.models;
  const names = new Set();
  if (models) {
    for (const [name, model] of Object.entries(models)) {
      const fields = model?.fields || [];
      if (fields.some((field) => field.name === 'tenantId')) names.add(name);
    }
  }
  return names;
}

const reported = new Set();

function containsTenantId(node, depth = 0) {
  if (depth > 6 || node === null || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some((item) => containsTenantId(item, depth + 1));
  if (Object.prototype.hasOwnProperty.call(node, 'tenantId')) return true;
  return Object.values(node).some((value) => containsTenantId(value, depth + 1));
}

export function isApprovedCrossTenantLookup(model, operation, args, context) {
  const where = args?.where || {};
  if (model === 'TenantMembership' && operation === 'findMany') {
    return Boolean(context?.userId && where.userId === context.userId && !where.OR && !where.NOT);
  }

  // Push tokens are keyed by a globally-unique browser endpoint; endpoint-based
  // dedup, per-user delivery, and platform-admin broadcasts legitimately span tenants.
  if (model === 'PushToken') {
    const tokenFilter = where.token;
    const endpointScoped = tokenFilter && typeof tokenFilter === 'object'
      && (typeof tokenFilter.contains === 'string' || Array.isArray(tokenFilter.in));
    const userScoped = typeof where.userId === 'string';
    const platformBroadcast = Array.isArray(where.user?.role?.in)
      && where.user.role.in.every((role) => ['saas_admin', 'platform_admin', 'super_admin', 'platform_staff'].includes(role));
    if ((endpointScoped || userScoped || platformBroadcast) && !where.OR && !where.NOT) return true;
  }

  if (model !== 'User' || operation !== 'findFirst') return false;
  if (context?.userId && where.id === context.userId && !where.OR && !where.NOT) return true;

  const publicProfileFields = new Set(['id', 'fname', 'lname', 'avatar', 'jibuId']);
  const selectedFields = Object.entries(args?.select || {});
  return Boolean(
    typeof where.jibuId === 'string'
    && where.jibuNetworkEnabled === true
    && where.isActive === true
    && selectedFields.length > 0
    && selectedFields.every(([field, selected]) => publicProfileFields.has(field) && selected === true)
    && !args?.include
    && !where.OR
    && !where.NOT
  );
}

function guard(model, operation, args) {
  if (MODE === 'off' || !GUARDED_ACTIONS.has(operation)) return;
  if (!model || !tenantModels.has(model)) return;

  const ctx = currentRequestContext();
  const tenantId = ctx?.tenantId;
  if (!tenantId || PLATFORM_ROLES.has(String(ctx?.role || ''))) return;

  const where = args?.where;
  if (where && containsTenantId(where)) return;
  if (isApprovedCrossTenantLookup(model, operation, args, ctx)) return;

  const fingerprint = `${model}.${operation}`;
  const detail = { model, action: operation, tenantId, where: where ? 'present-without-tenantId' : 'absent' };
  if (MODE === 'enforce') {
    const error = new Error(`Tenant scope missing on ${model}.${operation}`);
    error.code = 'TENANT_SCOPE_MISSING';
    error.detail = detail;
    throw error;
  }
  if (!reported.has(fingerprint)) {
    reported.add(fingerprint);
    console.warn(`[tenant-guard] Query on tenant-scoped model without tenantId filter: model=${model} action=${operation} tenant=${tenantId} where=${detail.where}`);
  }
}

let tenantModels = new Set();

export function extendTenantQueryGuard(client) {
  if (MODE === 'off' || !client) return client;
  tenantModels = tenantScopedModels(client);
  if (tenantModels.size === 0) return client;

  const wrap = (operation) => async ({ model, args, query }) => {
    guard(model, operation, args);
    return query(args);
  };

  return client.$extends({
    query: {
      $allModels: {
        findMany: wrap('findMany'),
        findFirst: wrap('findFirst'),
        findFirstOrThrow: wrap('findFirstOrThrow'),
        count: wrap('count'),
        aggregate: wrap('aggregate'),
        groupBy: wrap('groupBy'),
        updateMany: wrap('updateMany'),
        deleteMany: wrap('deleteMany'),
      },
    },
  });
}
