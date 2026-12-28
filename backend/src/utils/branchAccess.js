export const tenantIdFromUser = (user) =>
  user?.tenantId || user?.tenant_id || user?.business_id || null;

const ownerRoles = new Set(["owner"]);
const teamSalesRoles = new Set(["owner", "admin", "manager", "accountant", "saas_admin", "platform_admin", "super_admin"]);
const teamSalesPermissions = new Set([
  "*",
  "canViewStaff",
  "canCreateStaff",
  "canEditStaff",
  "canEditStaffDetails",
  'canEditStaffPermissions',
  "canDeleteStaff",
  "canViewStaffTillSheet",
  'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance',
  "canCreateHRPayroll",
  "canApproveHRPayroll",
  "canPostHRPayroll",
  "canPayHRPayroll",
  'canRecordHROpeningBalance',
  "canApproveHRPayroll",
]);

export function isOwner(user) {
  return ownerRoles.has(user?.role);
}

export function canViewTeamSales(user) {
  if (!user) return false;
  if (user.isPlatformUser) return true;

  const role = String(user.role || "").trim().toLowerCase();
  if (teamSalesRoles.has(role)) return true;

  const permissions = Array.isArray(user.permissions) ? user.permissions : [];
  return permissions.some((permission) => teamSalesPermissions.has(permission));
}

export function visibleSalesUserId(req, requestedUserId = null) {
  const requested = String(requestedUserId || "").trim();
  if (canViewTeamSales(req.user)) return requested || null;
  return req.user?.id || "__no_authenticated_user__";
}

export function salesUserWhere(req, requestedUserId = null, field = "userId") {
  const userId = visibleSalesUserId(req, requestedUserId);
  return userId ? { [field]: userId } : {};
}

export function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function requestedBranchId(req, source = "query") {
  if (source === "body") return req.body?.branchId || req.body?.branch_id || null;
  if (source === "params") return req.params?.branchId || req.params?.branch_id || null;
  return req.query?.branchId || req.query?.branch_id || null;
}

async function tenantBranch(prisma, tenantId, branchId) {
  if (!branchId) return null;

  return prisma.branch.findFirst({
    where: { id: branchId, tenantId, isActive: true },
    select: { id: true, name: true },
  });
}

async function fallbackTenantBranch(prisma, tenantId) {
  return prisma.branch.findFirst({
    where: { tenantId, isActive: true },
    orderBy: [{ createdAt: "asc" }],
    select: { id: true, name: true },
  });
}

async function userBranches(prisma, tenantId, userId) {
  return prisma.userBranch.findMany({
    where: {
      userId,
      branch: { tenantId, isActive: true },
    },
    include: { branch: { select: { id: true, name: true } } },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
}

export async function resolveBranchScope(prisma, req, options = {}) {
  const {
    source = "query",
    requireBranch = false,
    allowOwnerAll = true,
  } = options;

  const tenantId = tenantIdFromUser(req.user);
  if (!tenantId) throw httpError(403, "Tenant access required");

  const branchId = requestedBranchId(req, source);

  if (isOwner(req.user)) {
    if (branchId) {
      const branch = await tenantBranch(prisma, tenantId, branchId);
      if (!branch) throw httpError(404, "Branch not found");
      return { tenantId, branchId: branch.id, branch, canAccessAllBranches: false };
    }

    if (requireBranch || !allowOwnerAll) {
      const branch = await fallbackTenantBranch(prisma, tenantId);
      if (!branch) throw httpError(400, "Create a branch before adding branch data");
      return { tenantId, branchId: branch.id, branch, canAccessAllBranches: false };
    }

    return { tenantId, branchId: null, branch: null, canAccessAllBranches: true };
  }

  const assignments = await userBranches(prisma, tenantId, req.user?.id);
  if (!assignments.length) {
    throw httpError(403, "No branch assigned to this user");
  }

  if (branchId) {
    const assignment = assignments.find((item) => item.branchId === branchId);
    if (!assignment) throw httpError(403, "You do not have access to this branch");
    return {
      tenantId,
      branchId: assignment.branchId,
      branch: assignment.branch,
      canAccessAllBranches: false,
    };
  }

  const primary = assignments[0];
  return {
    tenantId,
    branchId: primary.branchId,
    branch: primary.branch,
    canAccessAllBranches: false,
  };
}

export function scopedWhere(scope, extra = {}) {
  return {
    ...extra,
    tenantId: scope.tenantId,
    ...(scope.branchId ? { branchId: scope.branchId } : {}),
  };
}

// Customers can be tenant-wide (branchId null, e.g. clinic/hospital patients
// created without a branch), so branch-scoped lookups must also match them.
export function customerScopedWhere(scope, extra = {}) {
  const where = { ...extra, tenantId: scope.tenantId };
  if (scope.branchId) where.OR = [{ branchId: scope.branchId }, { branchId: null }];
  return where;
}

export function ensureSameBranch(record, scope, label = "Record") {
  if (!record) throw httpError(404, `${label} not found`);
  if (scope.branchId && record.branchId && record.branchId !== scope.branchId) {
    throw httpError(403, `${label} belongs to another branch`);
  }
  return record;
}

export function handleBranchError(res, error, fallback = "Internal server error") {
  // Expected client errors (for example an active-order table conflict) are not server faults.
  if (!error?.statusCode || error.statusCode >= 500) {
    try {
      console.error('Branch access error:', error && (error.stack || error));
    } catch (logErr) {
      // ignore logging errors
    }
  }

  if (error?.statusCode) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  // In production we still return a generic message, but we've logged details server-side
  return res.status(500).json({ error: fallback });
}
