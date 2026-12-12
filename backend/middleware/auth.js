import jwt from 'jsonwebtoken';
import prisma from '../src/db.js';
import { hasBusinessSwitchSecuritySetup, isBusinessSwitchSecurityEnabled, requiresBusinessSwitchSecurity } from '../src/services/userSecurity.js';
import { resolveEffectivePermissions, ROLE_DEFAULTS } from '../src/utils/permissions.js';
import { platformPermissionForRequest } from '../src/utils/platformPermissions.js';
import { getTenantFeatures, hasFeatureAccess } from './featureCheck.js';
import { workingHoursAccessPayload } from '../src/utils/workingHours.js';
import { shouldSuspendForSubscriptionPayment, getSubscriptionReadOnlyWindow } from '../src/utils/subscriptionPricing.js';
import { getSubscriptionPaymentProgress } from '../src/utils/subscriptionPayments.js';
import { getJwtSecret } from '../src/utils/jwtSecret.js';
import { hasTenantOwnerAccess } from '../src/utils/businessMembership.js';
import { runWithRequestContext } from '../src/utils/requestContext.js';

// Platform admin roles
const PLATFORM_ROLES = ['saas_admin', 'platform_admin', 'super_admin'];
const BLOCKED_TENANT_STATUSES = new Set(['suspended', 'cancelled']);
const TENANT_STATUS_MESSAGES = {
  suspended: 'This business account is suspended due to subscription. Contact JibuSales support or your JibuSales Admin to reactivate it.',
  cancelled: 'This business account has been cancelled. Contact JibuSales support for help.',
  trial_expired: 'This business trial has ended. Contact your JibuSales Admin to activate a subscription.',
};
const PAYMENT_METHOD_PERMISSION_MAP = {
  cash: 'canUseCash',
  safe: 'canUseSafeAccount',
  mobile_money: 'canUseMobileMoney',
  bank_transfer: 'canUseBank',
  bank: 'canUseBank',
  cheque: 'canUseBank',
  card: 'canUseCard',
};

const normalizePermissionValue = (value) => String(value || '').trim().toLowerCase();

const paymentMethodForAccountType = (accountType) => {
  const type = normalizePermissionValue(accountType);
  if (type === 'safe') return 'safe';
  if (type === 'bank') return 'bank';
  if (type === 'mobile_money') return 'mobile_money';
  if (type === 'card') return 'card';
  return type;
};

const accountUsagePermissionKey = (accountType, isOwnCashAccount = false) => {
  const type = normalizePermissionValue(accountType);
  if (type === 'cash') return isOwnCashAccount ? 'canUseOwnCashAccount' : 'canUseOtherStaffCashAccount';
  if (type === 'safe') return 'canUseSafeAccount';
  if (type === 'bank') return 'canUseBankAccount';
  if (type === 'mobile_money') return 'canUseMobileMoneyAccount';
  if (type === 'card') return 'canUseCardAccount';
  return null;
};

export const isPlatformAdminUser = (user = {}) => (
  PLATFORM_ROLES.includes(user.role) ||
  user.isPlatformUser === true ||
  user.is_platform_user === true
);

export const tenantAccountAccessPayload = (tenant, user = {}) => {
  if (!tenant || isPlatformAdminUser(user)) return null;
  const status = String(tenant.status || '').trim().toLowerCase();
  const trialEndsAt = tenant.trialEndsAt ? new Date(tenant.trialEndsAt) : null;
  if (status === 'trial' && trialEndsAt && !Number.isNaN(trialEndsAt.getTime()) && Date.now() >= trialEndsAt.getTime()) {
    const message = TENANT_STATUS_MESSAGES.trial_expired;
    return { message, error: message, code: 'TRIAL_EXPIRED', tenantStatus: 'trial_expired' };
  }
  if (!BLOCKED_TENANT_STATUSES.has(status)) return null;

  return {
    message: TENANT_STATUS_MESSAGES[status] || 'This business account is not active. Contact JibuSales support.',
    error: TENANT_STATUS_MESSAGES[status] || 'Business account is not active',
    code: status === 'suspended' ? 'TENANT_SUSPENDED' : 'TENANT_CANCELLED',
    tenantStatus: status,
  };
};

const isTenantBillingRequest = (req) => {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  return ['GET', 'POST'].includes(String(req.method || '').toUpperCase()) &&
    (path.endsWith('/me/billing-reminder') || path.endsWith('/me/billing-reminder/status'));
};

const isTrialBillingStatusRead = (req) => {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  return String(req.method || '').toUpperCase() === 'GET' && path.endsWith('/me/billing-reminder');
};

const READ_ONLY_SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_ALLOWED_PREFIXES = ['/api/auth/', '/api/tenants/me/billing-reminder'];

const isReadOnlyAllowedRequest = (req) => {
  const method = String(req.method || '').toUpperCase();
  if (READ_ONLY_SAFE_METHODS.has(method)) return true;
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  return READ_ONLY_ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix));
};

export const enforceTenantSubscriptionAccess = async (tenant, user = {}) => {
  const existingBlock = tenantAccountAccessPayload(tenant, user);
  if (existingBlock) {
    const subscriptionExpired = tenant.subscriptionEnd && new Date(tenant.subscriptionEnd) <= new Date();
    if (tenant.status === 'suspended' && tenant.paymentReminderStatus !== 'admin_suspended' && subscriptionExpired) {
      const billing = await getSubscriptionPaymentProgress(prisma, tenant.id);
      if (billing?.hasOutstandingBalance) return { ...existingBlock, code: 'SUBSCRIPTION_PAYMENT_REQUIRED' };
    }
    return existingBlock;
  }
  if (!tenant?.subscriptionEnd || isPlatformAdminUser(user)) return null;
  if (!shouldSuspendForSubscriptionPayment(tenant, true)) return null;

  const billing = await getSubscriptionPaymentProgress(prisma, tenant.id);
  const hasOutstandingBalance = Number(billing?.progress.remainingAmount || 0) > 0.01;
  if (!shouldSuspendForSubscriptionPayment(tenant, hasOutstandingBalance)) return null;

  const readOnlyWindow = getSubscriptionReadOnlyWindow(tenant);
  if (readOnlyWindow?.active) {
    return {
      message: 'Your subscription payment is overdue. This business is in read-only mode: you can view data and reports, but changes are paused until the balance is settled.',
      error: 'Business account is in read-only mode',
      code: 'SUBSCRIPTION_READ_ONLY',
      tenantStatus: 'read_only',
      readOnlyUntil: readOnlyWindow.endsAt,
    };
  }

  const suspended = await prisma.tenant.updateMany({
    where: { id: tenant.id, status: 'active', subscriptionEnd: tenant.subscriptionEnd },
    data: { status: 'suspended', paymentReminderStatus: 'subscription_overdue' },
  });
  if (suspended.count === 1) return { ...tenantAccountAccessPayload({ ...tenant, status: 'suspended' }, user), code: 'SUBSCRIPTION_PAYMENT_REQUIRED' };

  const latestTenant = await prisma.tenant.findUnique({
    where: { id: tenant.id },
    select: { id: true, name: true, status: true, trialEndsAt: true, subscriptionEnd: true, gracePeriodDays: true, readOnlyPeriodDays: true, paymentReminderStatus: true },
  });
  const latestBlock = tenantAccountAccessPayload(latestTenant, user);
  return latestTenant?.status === 'suspended' && latestTenant.paymentReminderStatus === 'subscription_overdue'
    ? { ...latestBlock, code: 'SUBSCRIPTION_PAYMENT_REQUIRED' }
    : latestBlock;
};

export const canUseCashTransactions = (user, hasAssignedCashAccount) => {
  if (!user) return false;

  if (isPlatformAdminUser(user)) {
    return true;
  }

  return Boolean(hasAssignedCashAccount);
};

/**
 * Authenticate JWT token middleware
 */
export const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    return res.status(401).json({ message: 'Access token required' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(403).json({ message: 'Invalid token' });
  }

  if (decoded?.typ === 'restaurant_waiter_only') {
    return res.status(403).json({ message: 'Waiter sessions cannot access the business account API.', code: 'WAITER_PORTAL_ONLY' });
  }

  try {
    // Resolve permissions from the single source of truth.
    // - saas_admin: wildcard "*" (bypasses all checks)
    // - owner: feature-aware access based on the tenant subscription and overrides
    // - other roles: explicit grants from the UserPermission table plus any inherited permissions.
    const currentUser = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, email: true, role: true, tenantId: true, isActive: true, cashAccountId: true, workingHours: true, securitySetupCompletedAt: true, businessSwitchSecurityMethod: true, securityScopeVersion: true },
    });
    if (!currentUser?.isActive) return res.status(401).json({ message: 'User not found or inactive', code: 'USER_INACTIVE' });
    const isSecurityEndpoint = req.baseUrl === '/api/auth' && String(req.path || '').startsWith('/security/');
    const securityRequired = await isBusinessSwitchSecurityEnabled() && await requiresBusinessSwitchSecurity(currentUser) && !hasBusinessSwitchSecuritySetup(currentUser);
    if (securityRequired && !isSecurityEndpoint) {
      return res.status(428).json({ message: 'Complete account security setup before using JibuSales.', code: 'SECURITY_SETUP_REQUIRED' });
    }
    if (isSecurityEndpoint) {
      req.user = { ...decoded, ...currentUser, tenantId: decoded.activeTenantId || decoded.tenantId || currentUser.tenantId };
      return nextWithTenantContext(req, res, next);
    }
    const requestedTenantId = decoded.activeTenantId || decoded.tenantId || currentUser.tenantId;
    let effectiveRole = currentUser.role;
    let crossTenantOwner = false;
    let tenant = null;
    if (requestedTenantId) {
      tenant = await prisma.tenant.findUnique({
        where: { id: requestedTenantId },
        select: { id: true, ownerId: true, name: true, slug: true, status: true, trialEndsAt: true, subscriptionEnd: true, gracePeriodDays: true, readOnlyPeriodDays: true, paymentReminderStatus: true, timezone: true, workingHours: true },
      });
      if (!tenant && !isPlatformAdminUser(decoded)) {
        return res.status(403).json({
          message: 'Business account not found. Contact JibuSales support.',
          error: 'Business account not found',
          code: 'TENANT_NOT_FOUND',
        });
      }
    }
    if (requestedTenantId && requestedTenantId !== currentUser.tenantId) {
      const membership = await prisma.tenantMembership.findUnique({
        where: { userId_tenantId: { userId: currentUser.id, tenantId: requestedTenantId } },
        select: { role: true, isActive: true },
      });
      if (!hasTenantOwnerAccess(currentUser.id, tenant, membership)) {
        return res.status(403).json({ message: 'You do not have access to this business.', code: 'TENANT_ACCESS_REVOKED' });
      }
      crossTenantOwner = true;
      effectiveRole = 'owner';
    }
    const tenantId = requestedTenantId;
    let activeCashAccountId = currentUser.cashAccountId;
    if (crossTenantOwner) {
      const assignment = await prisma.userCashAccountAssignment.findUnique({
        where: { tenantId_userId: { tenantId, userId: currentUser.id } },
        select: { cashAccountId: true, cashAccount: { select: { tenantId: true, isActive: true } } },
      });
      activeCashAccountId = assignment?.cashAccount?.tenantId === tenantId && assignment.cashAccount.isActive
        ? assignment.cashAccountId
        : null;
    }
    decoded = { ...decoded, ...currentUser, tenantId, activeTenantId: tenantId, role: effectiveRole, cashAccountId: activeCashAccountId };
    if (tenantId) {
      const tenantBlock = await enforceTenantSubscriptionAccess(tenant, decoded);
      if (tenantBlock?.code === 'SUBSCRIPTION_READ_ONLY') {
        if (!isReadOnlyAllowedRequest(req)) {
          return res.status(403).json(tenantBlock);
        }
        req.tenantAccessMode = 'read_only';
        decoded.tenantAccessMode = 'read_only';
      } else {
        const allowedBillingAccess = tenantBlock && (
          (tenantBlock.code === 'SUBSCRIPTION_PAYMENT_REQUIRED' && isTenantBillingRequest(req)) ||
          (tenantBlock.code === 'TRIAL_EXPIRED' && isTrialBillingStatusRead(req))
        );
        if (tenantBlock && !allowedBillingAccess) {
          return res.status(403).json(tenantBlock);
        }
      }
      const hoursBlock = workingHoursAccessPayload(currentUser, tenant);
      if (hoursBlock) return res.status(403).json(hoursBlock);
    }

    let userPerm = crossTenantOwner ? null : await prisma.userPermission.findUnique({ where: { userId: decoded.id } });
    const tenantFeatures = tenantId ? await getTenantFeatures(tenantId) : new Set();

    if (!userPerm && !crossTenantOwner) {
      const defaultPermissions = ROLE_DEFAULTS[decoded.role] || ROLE_DEFAULTS.attendant || {};
      userPerm = await prisma.userPermission.create({
        data: {
          userId: decoded.id,
          ...defaultPermissions,
        },
      }).catch((createErr) => {
        console.error('Failed to create missing userPermission row:', createErr);
        return null;
      });
    }

    const permissions = resolveEffectivePermissions(decoded, userPerm, [], tenantFeatures);

    req.user = { ...decoded, permissions, tenantFeatures, tenantStatus: tenant?.status || decoded.tenantStatus || null };
    req.userPermissions = userPerm;
    req.tenantFeatures = tenantFeatures;
  } catch (fetchErr) {
    console.error('Permission lookup error:', fetchErr);
    const tenantId = decoded.tenantId || decoded.tenant_id || decoded.business_id;
    if (tenantId && !isPlatformAdminUser(decoded)) {
      return res.status(503).json({
        message: 'Unable to verify business account status. Please try again.',
        error: 'Unable to verify business account status',
        code: 'TENANT_STATUS_UNAVAILABLE',
      });
    }
    // Fall back to decoded token permissions if available
    req.user = decoded;
  }

  nextWithTenantContext(req, res, next);
};

// Run downstream handlers inside the request-scoped tenant context used by
// the Prisma tenant query guard (see src/utils/tenantQueryGuard.js).
const nextWithTenantContext = (req, res, next) => {
  const tenantId = req.user?.tenantId || req.user?.activeTenantId || req.user?.tenant_id || null;
  const role = req.user?.role || null;
  const userId = req.user?.id || null;
  runWithRequestContext({ tenantId, role, userId }, () => next());
};

/**
 * Require specific role(s)
 */
export const requireRole = (roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    
    const allowedRoles = Array.isArray(roles) ? roles : [roles];
    
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ 
        message: 'Insufficient role permissions',
        required: allowedRoles,
        current: req.user.role,
      });
    }
    
    next();
  };
};

/**
 * Require platform admin role (SaaS Admin only)
 */
export const requirePlatformAdmin = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ message: 'Authentication required' });
  const isPlatformUser = PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser === true || req.user.is_platform_user === true;
  if (!isPlatformUser) return res.status(403).json({ message: 'JibuSales Admin access required', code: 'PLATFORM_ADMIN_REQUIRED' });
  if (req.user.role === 'saas_admin' || ['platform_admin', 'super_admin'].includes(req.user.role)) return next();

  const permission = platformPermissionForRequest(req.method, req.originalUrl || req.path);
  if (!permission) return res.status(403).json({ message: 'This platform task is not assigned to your role.', code: 'PLATFORM_PERMISSION_REQUIRED' });
  try {
    const record = await prisma.userPermission.findUnique({ where: { userId: req.user.id } });
    const permissions = resolveEffectivePermissions(req.user, record, [], new Set());
    req.user.permissions = permissions;
    if (permissions.includes(permission)) return next();
    return res.status(403).json({ message: 'Your SaaS staff assignment does not include this task.', required: permission, code: 'PLATFORM_PERMISSION_DENIED' });
  } catch (error) {
    console.error('Platform permission check failed:', error);
    return res.status(500).json({ message: 'Unable to verify platform staff permissions.' });
  }
};

/**
 * Require tenant access (non-platform users must have tenant)
 */
export const requireTenant = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  
  // Platform admins don't need tenant
  if (isPlatformAdminUser(req.user)) {
    return next();
  }
  
  // Business users must have tenant
  if (!req.user.tenantId && !req.user.business_id && !req.user.tenant_id) {
    return res.status(403).json({ 
      message: 'Tenant access required',
      code: 'TENANT_REQUIRED',
    });
  }

  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  req.tenant = { id: tenantId };
  req.tenantId = tenantId;
  
  next();
};

/**
 * Block platform admins from accessing business data
 */
export const blockPlatformAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  const isPlatformAdmin =
    PLATFORM_ROLES.includes(req.user.role) ||
    req.user.isPlatformUser === true ||
    req.user.is_platform_user === true;

  if (isPlatformAdmin) {
    return res.status(403).json({
      message: 'JibuSales Admin cannot access business data',
      code: 'PLATFORM_ADMIN_BLOCKED',
    });
  }

  next();
};

/**
 * Block ALL platform users from accessing tenant business data
 * This includes saas_admin, platform_staff, platform_admin, and super_admin.
 * Platform users should NEVER access tenant business data (sales, inventory,
 * products, customers, receipts, etc.) - these are strictly for tenant users only.
 *
 * If a platform user needs to access tenant data for support, they must:
 * 1. Be granted a temporary tenant staff role within that specific tenant
 * 2. Or use a separate support mechanism with full audit logging
 */
export const blockPlatformStaffFromTenantData = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  // Block ALL platform users from accessing tenant business data
  const isPlatformUser =
    PLATFORM_ROLES.includes(req.user.role) ||
    req.user.isPlatformUser === true ||
    req.user.is_platform_user === true;

  if (isPlatformUser) {
    return res.status(403).json({
      message: 'Platform users cannot access tenant business data. Tenant data is strictly for tenant users only.',
      code: 'PLATFORM_USER_BLOCKED_FROM_TENANT_DATA',
    });
  }

  next();
};

/**
 * Optional authentication - attach user if token present
 */
export const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return next();
  }
  
  jwt.verify(token, getJwtSecret(), (err, decoded) => {
    if (!err) {
      req.user = decoded;
    }
    next();
  });
};

/**
 * Check specific permission
 */
export const requirePermission = (permission) => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const fallbackPermissions = Array.isArray(req.user.permissions) ? req.user.permissions : [];
    const hasDirectAccess = fallbackPermissions.includes(permission) || fallbackPermissions.includes('*');
    if (hasDirectAccess) {
      return next();
    }

    try {
      const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
      const tenantFeatures = tenantId ? await getTenantFeatures(tenantId) : new Set();
      const userPerm = await prisma.userPermission.findUnique({ where: { userId: req.user.id } });
      const effectivePermissions = resolveEffectivePermissions(req.user, userPerm, [], tenantFeatures);

      req.user.permissions = effectivePermissions;
      req.userPermissions = userPerm;

      if (effectivePermissions.includes(permission) || effectivePermissions.includes('*')) {
        return next();
      }
    } catch (err) {
      console.error('requirePermission fallback error:', err);
    }

    return res.status(403).json({
      message: 'Permission denied',
      required: permission,
    });
  };
};

export const requireAnyPermission = (permissions = []) => {
  const requiredPermissions = Array.isArray(permissions) ? permissions.filter(Boolean) : [permissions].filter(Boolean);

  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (requiredPermissions.length === 0) {
      return next();
    }

    const fallbackPermissions = Array.isArray(req.user.permissions) ? req.user.permissions : [];
    const hasDirectAccess = fallbackPermissions.includes('*') ||
      requiredPermissions.some((permission) => fallbackPermissions.includes(permission));
    if (hasDirectAccess) {
      return next();
    }

    try {
      const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
      const tenantFeatures = tenantId ? await getTenantFeatures(tenantId) : new Set();
      const userPerm = await prisma.userPermission.findUnique({ where: { userId: req.user.id } });
      const effectivePermissions = resolveEffectivePermissions(req.user, userPerm, [], tenantFeatures);

      req.user.permissions = effectivePermissions;
      req.userPermissions = userPerm;

      if (effectivePermissions.includes('*') || requiredPermissions.some((permission) => effectivePermissions.includes(permission))) {
        return next();
      }
    } catch (err) {
      console.error('requireAnyPermission fallback error:', err);
    }

    return res.status(403).json({
      message: 'Permission denied',
      required: requiredPermissions,
    });
  };
};

export const hasAccountingPermission = (req) => {
  if (!req?.user) return false;
  const permissions = Array.isArray(req.user.permissions) ? req.user.permissions : [];

  if (permissions.includes('*')) return true;

  return [
    'canViewAccounting',
    'canCreateAccounting',
    'canEditAccounting',
    'canDeleteAccounting',
    'canReverseAccountingEntry',
    'canPostToProtectedAccounts',
    'canViewChartOfAccounts',
    'canCreateChartOfAccounts',
    'canEditChartOfAccounts',
    'canViewTransactionAccount',
    'canUseOwnCashAccount',
    'canUseOtherStaffCashAccount',
    'canUseSafeAccount',
    'canUseBankAccount',
    'canUseMobileMoneyAccount',
    'canUseCardAccount',
    'canUseAnyTransactionAccount',
    'canUseOtherCashAccount',
    'canCreateTransactionAccount',
    'canEditTransactionAccount',
    'canDeleteTransactionAccount',
  ].some((permission) => permissions.includes(permission));
};

/**
 * Tenant isolation - ensure user can only access their own tenant's data
 */
export const enforceTenantIsolation = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  
  // Platform admins bypass tenant isolation
  if (PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser) {
    return next();
  }
  
  // Attach tenant filter to request for use in controllers
  req.tenantFilter = {
    tenant_id: req.user.tenantId || req.user.tenant_id || req.user.business_id,
    business_id: req.user.business_id || req.user.tenantId || req.user.tenant_id,
  };
  
  next();
};

/**
 * Require a feature to be enabled for the tenant.
 * Usage: router.get("/", authenticateToken, requireFeature("inventory"), handler)
 * Platform admins bypass. When offline or no tenant, access is allowed (graceful degradation).
 */
export const requireFeature = (featureName) => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
    if (!tenantId) {
      return res.status(403).json({
        message: 'Tenant access required',
        code: 'TENANT_REQUIRED',
      });
    }

    try {
      const features = await getTenantFeatures(tenantId);
      if (!hasFeatureAccess(features, featureName)) {
        return res.status(403).json({
          message: 'This feature is not available on your current subscription plan.',
          feature: featureName,
          code: 'FEATURE_NOT_ENABLED',
        });
      }

      req.tenantFeatures = features;
      next();
    } catch (err) {
      console.error('requireFeature error:', err);
      return res.status(500).json({ message: 'Failed to verify feature access' });
    }
  };
};

/**
 * Require the authenticated user to have a cash account assigned.
 * Enforces cash-handling accountability — no user can record sales,
 * receive payments, or make payments without being assigned to a
 * cash account.
 *
 * Business owner accounts are explicitly blocked from performing
 * cash transactions and must instead use a staff account when
 * handling money. Platform admins still bypass this check.
 * Also loads the user's permissions for payment method gating.
 */
export const requireCashAccount = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  // Platform admins bypass
  if (PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser) {
    return next();
  }

  // Check if user has a cash account assigned
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      isActive: true,
      permissions: true,
    },
  });

  if (!user) {
    return res.status(403).json({
      error: 'User account not found. Please contact your administrator.',
      code: 'NO_CASH_ACCOUNT',
    });
  }

  const cashAccount = req.user.cashAccountId
    ? await prisma.cashAccount.findFirst({
      where: { id: req.user.cashAccountId, tenantId: req.user.tenantId, isActive: true },
      select: { id: true, name: true, type: true, balance: true, accountNumber: true, bankName: true },
    })
    : null;
  if (!canUseCashTransactions(req.user, Boolean(cashAccount))) {
    return res.status(403).json({
      error: req.user.role === 'owner'
        ? 'No cash account assigned. Assign a cash account to this owner account before recording sales or payments.'
        : 'No cash account assigned. You cannot handle cash, record sales, or make payments until an administrator assigns you a cash account.',
      code: 'NO_CASH_ACCOUNT',
    });
  }

  // Attach the cash account and permissions for downstream use
  req.userCashAccountId = cashAccount?.id || null;
  req.userCashAccount = cashAccount;
  req.userPermissions = Array.isArray(user.permissions) ? user.permissions[0] : user.permissions;
  next();
};

/**
 * Resolve payment-method permissions from either the JWT effective
 * permission list or Prisma's UserPermission relation.
 */
export const getPaymentMethodPermissions = (req, permissionRecordOrList = null) => {
  if (PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser) {
    return { canUseCash: true, canUseSafeAccount: true, canUseMobileMoney: true, canUseBank: true, canUseCard: true };
  }

  const hasPermission = (key) => hasResolvedPermission(req, key, permissionRecordOrList);

  return {
    canUseCash: hasPermission('canUseCash'),
    canUseSafeAccount: hasPermission('canUseSafeAccount'),
    canUseMobileMoney: hasPermission('canUseMobileMoney'),
    canUseBank: hasPermission('canUseBank'),
    canUseCard: hasPermission('canUseCard'),
  };
};

const hasResolvedPermission = (req, key, permissionRecordOrList = null) => {
  if (PLATFORM_ROLES.includes(req.user?.role) || req.user?.isPlatformUser) return true;

  const effectivePermissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  const rawPermissionRecord = permissionRecordOrList || req.userPermissions;
  const permissionRecord = Array.isArray(rawPermissionRecord) ? rawPermissionRecord[0] : rawPermissionRecord;

  return (
    effectivePermissions.includes('*') ||
    effectivePermissions.includes(key) ||
    Boolean(permissionRecord?.[key])
  );
};

export const resolveReqPermissions = async (req) => {
  if (!req?.user) return [];
  const tenantId = req.user.tenantId || req.user.tenant_id || req.user.business_id;
  const tenantFeatures = tenantId ? await getTenantFeatures(tenantId) : new Set();
  const userPerm = await prisma.userPermission.findUnique({ where: { userId: req.user.id } });
  const effectivePermissions = resolveEffectivePermissions(req.user, userPerm, [], tenantFeatures);
  req.user.permissions = effectivePermissions;
  req.userPermissions = userPerm;
  return effectivePermissions;
};

/**
 * Check if the user has permission to use a specific payment method.
 * Must be called after requireCashAccount or loadUserPermissions.
 */
export const checkPaymentMethodPermission = (req, paymentMethod) => {
  const permKey = PAYMENT_METHOD_PERMISSION_MAP[String(paymentMethod || '').trim().toLowerCase()];
  if (!permKey) return false;

  return Boolean(getPaymentMethodPermissions(req)[permKey]);
};

export const canUseTransactionAccountForPayment = (req, cashAccount, paymentMethod = null) => {
  if (!req?.user || !cashAccount) return false;
  if (PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser) return true;

  const accountType = normalizePermissionValue(cashAccount.type);
  const normalizedMethod = normalizePermissionValue(paymentMethod) || paymentMethodForAccountType(accountType);
  if (normalizedMethod && !checkPaymentMethodPermission(req, normalizedMethod)) return false;

  const assignedCashAccountId = req.userCashAccountId || req.user?.cashAccountId;
  const isOwnCashAccount = accountType === 'cash' && assignedCashAccountId &&
    String(cashAccount.id) === String(assignedCashAccountId);

  const specificPermission = accountUsagePermissionKey(accountType, Boolean(isOwnCashAccount));
  if (specificPermission && hasResolvedPermission(req, specificPermission)) return true;

  if (isOwnCashAccount && hasResolvedPermission(req, 'canUseCash')) return true;
  if (accountType === 'cash' && hasResolvedPermission(req, 'canUseOtherCashAccount')) return true;
  if (accountType === 'safe' && hasResolvedPermission(req, 'canUseOtherCashAccount')) return true;

  return hasResolvedPermission(req, 'canUseAnyTransactionAccount');
};

export const canUsePaymentMethodOrAssignedCash = (req, paymentMethod, cashAccountId = null) => {
  const normalizedMethod = String(paymentMethod || '').trim().toLowerCase();
  const assignedCashAccountId = req.userCashAccountId || req.user?.cashAccountId;
  const hasPaymentMethod = checkPaymentMethodPermission(req, normalizedMethod);

  if (!['cash', 'safe'].includes(normalizedMethod)) {
    return hasPaymentMethod;
  }

  if (!hasPaymentMethod) return false;

  const selectedCashAccountId = cashAccountId || assignedCashAccountId;
  const isOwnCashAccount = selectedCashAccountId && assignedCashAccountId &&
    String(selectedCashAccountId) === String(assignedCashAccountId);

  if (isOwnCashAccount) {
    return Boolean(
      hasResolvedPermission(req, 'canUseOwnCashAccount') ||
      hasResolvedPermission(req, 'canUseCash') ||
      hasResolvedPermission(req, 'canUseAnyTransactionAccount')
    );
  }

  if (normalizedMethod === 'safe') {
    return Boolean(
      hasResolvedPermission(req, 'canUseSafeAccount') ||
      hasResolvedPermission(req, 'canUseOtherCashAccount') ||
      hasResolvedPermission(req, 'canUseAnyTransactionAccount')
    );
  }

  return Boolean(
    hasResolvedPermission(req, 'canUseOtherStaffCashAccount') ||
    hasResolvedPermission(req, 'canUseSafeAccount') ||
    hasResolvedPermission(req, 'canUseOtherCashAccount') ||
    hasResolvedPermission(req, 'canUseAnyTransactionAccount')
  );
};

/**
 * Load user permissions without requiring a cash account.
 * Used when cash account is optional (e.g., expenses with fallback account resolution).
 * Loads userPermissions for payment method gating in routes.
 */
export const loadUserPermissions = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  // Platform admins bypass
  if (PLATFORM_ROLES.includes(req.user.role) || req.user.isPlatformUser) {
    return next();
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        permissions: true,
      },
    });

    if (user) {
      req.userCashAccountId = req.user.cashAccountId || null;
      req.userPermissions = Array.isArray(user.permissions) ? user.permissions[0] : user.permissions;
    }
  } catch (err) {
    console.error('loadUserPermissions error:', err);
  }

  next();
};

export default {
  authenticateToken,
  requireRole,
  requirePlatformAdmin,
  requireTenant,
  blockPlatformAdmin,
  blockPlatformStaffFromTenantData,
  optionalAuth,
  requirePermission,
  requireAnyPermission,
  requireFeature,
  enforceTenantIsolation,
  requireCashAccount,
  loadUserPermissions,
  checkPaymentMethodPermission,
  canUsePaymentMethodOrAssignedCash,
  canUseTransactionAccountForPayment,
  getPaymentMethodPermissions,
  canUseCashTransactions,
  isPlatformAdminUser,
  tenantAccountAccessPayload,
};
