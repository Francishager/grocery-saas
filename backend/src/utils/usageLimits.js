import prisma from '../db.js'
import { getTransactionQuota } from './transactionQuota.js'

/**
 * Get the effective usage limits for a tenant (from UsageLimit override or Plan defaults).
 * @param {string} tenantId
 * @returns {Promise<{maxUsers:number,maxProducts:number,maxBranches:number,maxCustomers:number,maxSuppliers:number,maxTransactionAccounts:number}>}
 */
export async function getTenantLimits(tenantId, client = prisma) {
  const tenant = await client.tenant.findUnique({
    where: { id: tenantId },
    include: { plan: true, usageLimit: true },
  })
  if (!tenant) return null

  return {
    maxUsers: tenant.usageLimit?.maxUsers ?? tenant.plan?.maxUsers ?? 5,
    maxProducts: tenant.usageLimit?.maxProducts ?? tenant.plan?.maxProducts ?? 100,
    maxBranches: tenant.usageLimit?.maxBranches ?? tenant.plan?.maxBranches ?? 1,
    maxCustomers: tenant.usageLimit?.maxCustomers ?? tenant.plan?.maxCustomers ?? 100,
    maxSuppliers: tenant.usageLimit?.maxSuppliers ?? tenant.plan?.maxSuppliers ?? 50,
    maxTransactionAccounts: tenant.usageLimit?.maxTransactionAccounts ?? tenant.plan?.maxTransactionAccounts ?? 10,
    maxTransactionsPerMonth: tenant.usageLimit?.maxTransactionsPerMonth ?? tenant.plan?.maxTransactionsPerMonth ?? -1,
  }
}

/**
 * Get the effective usage limits AND actual usage counts for a tenant.
 * Single source of truth shared by the tenant-facing limits endpoint and the
 * platform-admin tenant detail endpoint so both always show identical numbers.
 * @param {string} tenantId
 * @returns {Promise<{limits:object, usage:object}|null>}
 */
export async function getTenantUsageStats(tenantId, client = prisma) {
  const limits = await getTenantLimits(tenantId, client)
  if (!limits) return null

  const [branchCount, userCount, productCount, customerCount, supplierCount, transactionAccountCount] = await Promise.all([
    client.branch.count({ where: { tenantId } }),
    client.user.count({ where: { tenantId, isActive: true, isSystemUser: false } }),
    client.product.count({ where: { tenantId, isActive: { not: false } } }),
    client.customer.count({ where: { tenantId } }),
    client.supplier.count({ where: { tenantId } }),
    client.cashAccount.count({ where: { tenantId, isActive: true } }),
  ])

  const transactionQuota = await getTransactionQuota(tenantId, { client }).catch(() => null)

  const pct = (count, limit) => (limit > 0 ? Math.round((count / limit) * 100) : 0)
  const usage = {
    users: { count: userCount, limit: limits.maxUsers, percentage: pct(userCount, limits.maxUsers) },
    products: { count: productCount, limit: limits.maxProducts, percentage: pct(productCount, limits.maxProducts) },
    branches: { count: branchCount, limit: limits.maxBranches, percentage: pct(branchCount, limits.maxBranches) },
    customers: { count: customerCount, limit: limits.maxCustomers, percentage: pct(customerCount, limits.maxCustomers) },
    suppliers: { count: supplierCount, limit: limits.maxSuppliers, percentage: pct(supplierCount, limits.maxSuppliers) },
    transactionAccounts: { count: transactionAccountCount, limit: limits.maxTransactionAccounts, percentage: pct(transactionAccountCount, limits.maxTransactionAccounts) },
    transactions: transactionQuota ? {
      count: transactionQuota.used,
      limit: transactionQuota.limit,
      unlimited: transactionQuota.unlimited,
      percentage: transactionQuota.unlimited ? 0 : pct(transactionQuota.used, transactionQuota.limit),
      warn: transactionQuota.warn,
      exceeded: transactionQuota.exceeded,
      topUpUnits: transactionQuota.topUpUnits,
      byModule: transactionQuota.byModule,
      windowDays: transactionQuota.windowDays,
    } : null,
  }

  return { limits, usage }
}

/**
 * Check if a tenant has reached its limit for a given resource type.
 * Throws { statusCode: 403, message } if limit reached.
 * @param {string} tenantId
 * @param {'users'|'products'|'branches'|'customers'|'suppliers'|'transactionAccounts'|'cashAccounts'} resource
 */
export async function checkUsageLimit(tenantId, resource, client = prisma) {
  const limits = await getTenantLimits(tenantId, client)
  if (!limits) return

  const normalized = resource === 'cashAccounts' ? 'transactionAccounts' : resource
  const limit = limits[normalized === 'users' ? 'maxUsers'
    : normalized === 'products' ? 'maxProducts'
    : normalized === 'branches' ? 'maxBranches'
    : normalized === 'customers' ? 'maxCustomers'
    : normalized === 'suppliers' ? 'maxSuppliers'
    : normalized === 'transactionAccounts' ? 'maxTransactionAccounts'
    : null]

  if (limit === null || limit === undefined || limit < 0) return

  let count
  switch (normalized) {
    case 'users':
      count = await client.user.count({ where: { tenantId, isActive: true, isSystemUser: false } })
      break
    case 'products':
      count = await client.product.count({ where: { tenantId, isActive: { not: false } } })
      break
    case 'branches':
      count = await client.branch.count({ where: { tenantId } })
      break
    case 'customers':
      count = await client.customer.count({ where: { tenantId } })
      break
    case 'suppliers':
      count = await client.supplier.count({ where: { tenantId } })
      break
    case 'transactionAccounts':
      count = await client.cashAccount.count({ where: { tenantId, isActive: true } })
      break
    default:
      return
  }

  if (count >= limit) {
    const err = new Error(`${normalized.charAt(0).toUpperCase() + normalized.slice(1)} limit reached (${count}/${limit}). Contact JibuSales Admin to increase the limit.`)
    err.statusCode = 403
    err.code = 'LIMIT_REACHED'
    throw err
  }
}
