import express from 'express'
import prisma from '../src/db.js'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { authenticateToken, requirePlatformAdmin, tenantAccountAccessPayload } from '../middleware/auth.js'
import { filterPlanFeaturesByPlanList, invalidateFeatureCache, planFeatureIsAllowedByPlanList } from '../middleware/featureCheck.js'
import { ensureTenantAccountingSetup } from '../src/services/tenantAccountingSetupService.js'
import { attributeAuditBranches, normalizeHRAuditEvent } from '../src/utils/platformAuditInsights.js'
import { getTenantUsageStats } from '../src/utils/usageLimits.js'
import { BUSINESS_CAPABILITIES, resolveBusinessProfile } from '../src/utils/businessProfile.js'
import { auditLog } from '../src/utils/audit.js'
import { getCountryPreset } from '../src/utils/countryPresets.js'

const router = express.Router()
const VALID_TENANT_STATUSES = new Set(['active', 'suspended', 'cancelled', 'trial'])

router.post('/client-errors', authenticateToken, async (req, res) => {
  const tenantId = req.user?.tenantId || null
  const userId = req.user?.id
  if (!userId) return res.sendStatus(204)

  try {
    const recentCount = await prisma.auditLog.count({
      where: {
        tenantId: 'platform',
        model: 'ClientRuntimeError',
        userId,
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
    })
    if (recentCount >= 10) return res.sendStatus(204)

    const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : ''
    const source = ['react-boundary', 'window-error', 'unhandled-rejection', 'console-error'].includes(req.body?.source)
      ? req.body.source
      : 'window-error'
    const scrub = (value, max) => text(value, max)
      .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, '[redacted]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/\b(?:\+?\d[\d ()-]{7,}\d)\b/g, '[number]')
      .replace(/(?:password|token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, '[redacted]')

    await auditLog({
      tenantId: 'platform',
      targetTenantId: tenantId,
      userId,
      userEmail: req.user?.email || '',
      action: 'client_error',
      model: 'ClientRuntimeError',
      statusCode: 500,
      severity: 'critical',
      ip: req.ip || req.socket?.remoteAddress,
      changes: {
        source,
        route: scrub(req.body?.route, 160),
        summary: scrub(req.body?.summary, 600),
        stack: scrub(req.body?.stack, 4000),
        fingerprint: scrub(req.body?.fingerprint, 220),
      },
    })
    return res.sendStatus(204)
  } catch (error) {
    console.error('Client error report could not be stored:', error?.code || error?.message)
    return res.sendStatus(204)
  }
})

function sanitizeInstallmentOptions(value) {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const min = Number(value.minInstallmentAmount ?? value.minAmount ?? 0)
  return {
    enabled: value.enabled !== false,
    minInstallmentAmount: Number.isFinite(min) && min > 0 ? min : 0,
  }
}

// === FEATURE ACCESS CONTROL ===

// Platform stats
router.get('/stats', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [tenants, users, plans, features] = await Promise.all([
      prisma.tenant.count(),
      prisma.user.count(),
      prisma.plan.count(),
      prisma.feature.count(),
    ])
    const activeTenants = await prisma.tenant.count({ where: { status: 'active' } })
    res.json({ tenants, activeTenants, users, plans, features })
  } catch (err) {
    console.error('Platform stats error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Get all features (for SaaS Admin)
router.get('/features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { category } = req.query
    const where = category ? { category } : {}

    const features = await prisma.feature.findMany({
      where,
      include: { _count: { select: { planFeatures: true, tenantFeatures: true } } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }]
    })

    res.json(features)
  } catch (error) {
    console.error('Get features error:', error)
    res.status(500).json({ error: 'Failed to fetch features' })
  }
})

// Create feature
router.post('/features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { name, displayName, description, category, module: featureModule, isActive } = req.body
    if (!name || !displayName) {
      return res.status(400).json({ error: 'name and displayName are required' })
    }
    const feature = await prisma.feature.create({
      data: {
        name,
        displayName,
        description: description || null,
        category: category || 'core',
        module: featureModule || name.split('.')[0] || 'core',
        isActive: isActive !== false
      }
    })
    res.status(201).json({ message: 'Feature created', feature })
  } catch (err) {
    console.error('Create feature error:', err)
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'Feature name already exists' })
    }
    res.status(500).json({ error: 'Internal server error', detail: err.message })
  }
})

// Delete feature
router.delete('/features/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await prisma.planFeature.deleteMany({ where: { featureId: req.params.id } })
    await prisma.tenantFeature.deleteMany({ where: { featureId: req.params.id } })
    await prisma.feature.delete({ where: { id: req.params.id } })
    res.json({ message: 'Feature deleted' })
  } catch (err) {
    console.error('Delete feature error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Get tenant's accessible features
router.get('/tenant/:tenantId/features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params

    // Get tenant with plan
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        plan: true,
        features: {
          where: { feature: { isActive: true } },
          include: {
            feature: true
          }
        }
      }
    })

    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' })
    }

    const [allFeatures, planFeatures] = await Promise.all([
      prisma.feature.findMany({ where: { isActive: true } }),
      tenant.planId
        ? prisma.planFeature.findMany({
            where: { planId: tenant.planId, enabled: true, feature: { isActive: true } },
            include: { feature: true }
          })
        : Promise.resolve([])
    ])

    // Build feature access map
    const featureAccess = {}

    for (const feature of allFeatures) {
      featureAccess[feature.name] = { enabled: false, source: 'default' }
    }

    planFeatures.forEach((pf) => {
      if (pf.feature?.name && planFeatureIsAllowedByPlanList(tenant.plan, pf.feature.name)) {
        featureAccess[pf.feature.name] = { enabled: true, source: 'plan' }
      }
    })

    tenant.features.forEach((tf) => {
      if (tf.feature?.name) featureAccess[tf.feature.name] = { enabled: tf.enabled, source: 'override' }
    })

    res.json({
      tenantId,
      planName: tenant.plan?.name || 'No Plan',
      features: featureAccess
    })
  } catch (error) {
    console.error('Get tenant features error:', error)
    res.status(500).json({ error: 'Failed to fetch tenant features' })
  }
})

// Update tenant feature override
router.post('/tenant/:tenantId/features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const requested = Array.isArray(req.body?.features) ? req.body.features : []
    if (!requested.length || requested.some(item => !item || typeof item.name !== 'string' || typeof item.enabled !== 'boolean')) {
      return res.status(400).json({ error: 'features must contain feature names and enabled values' })
    }

    const overrides = [...new Map(requested.map(item => [item.name, { name: item.name, enabled: item.enabled }])).values()]
    const [tenant, catalog] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } }),
      prisma.feature.findMany({
        where: { name: { in: overrides.map(item => item.name) }, isActive: true },
        select: { id: true, name: true },
      }),
    ])
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' })
    if (catalog.length !== overrides.length) return res.status(404).json({ error: 'One or more features were not found' })

    const featureByName = new Map(catalog.map(feature => [feature.name, feature]))
    await prisma.$transaction(overrides.map(item => {
      const feature = featureByName.get(item.name)
      return prisma.tenantFeature.upsert({
        where: { tenantId_featureId: { tenantId, featureId: feature.id } },
        update: { enabled: item.enabled },
        create: { tenantId, featureId: feature.id, enabled: item.enabled },
      })
    }))
    invalidateFeatureCache(tenantId)
    res.json({ message: 'Tenant feature overrides saved', updated: overrides.length })
  } catch (error) {
    console.error('Bulk tenant feature override error:', error)
    res.status(500).json({ error: 'Failed to update tenant features' })
  }
})

router.post('/tenant/:tenantId/features/:featureName', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, featureName } = req.params
    const { enabled } = req.body

    // Get feature
    const feature = await prisma.feature.findUnique({
      where: { name: featureName }
    })

    if (!feature) {
      return res.status(404).json({ error: 'Feature not found' })
    }

    // Update or create tenant feature override
    const tenantFeature = await prisma.tenantFeature.upsert({
      where: {
        tenantId_featureId: {
          tenantId,
          featureId: feature.id
        }
      },
      update: { enabled },
      create: {
        tenantId,
        featureId: feature.id,
        enabled
      }
    })

    res.json({
      message: `Feature ${featureName} ${enabled ? 'enabled' : 'disabled'} for tenant`,
      tenantFeature
    })
  } catch (error) {
    console.error('Update tenant feature error:', error)
    res.status(500).json({ error: 'Failed to update tenant feature' })
  }
})

// === PLAN MANAGEMENT ===

// Get all plans with features
router.get('/plans', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const plans = await prisma.plan.findMany({
      include: {
        planFeatures: {
          include: {
            feature: true
          }
        },
        _count: { select: { tenants: true } }
      },
      orderBy: { price: 'asc' }
    })

    res.json(plans.map((plan) => ({
      ...plan,
      planFeatures: filterPlanFeaturesByPlanList(plan, plan.planFeatures),
    })))
  } catch (error) {
    console.error('Get plans error:', error)
    res.status(500).json({ error: 'Failed to fetch plans' })
  }
})

// Create new plan
router.post('/plans', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { name, slug, price, currency = 'USD', billingCycle = 'monthly', maxUsers = 5, maxProducts = 100, maxBranches = 3, maxCustomers = 100, maxSuppliers = 50, maxTransactionAccounts = 10, maxTransactionsPerMonth = -1, transactionTopUpUnitSize = 100, transactionTopUpUnitPrice = 0, isDefault = false, installmentOptions, features = [] } = req.body

    if (!name || !name.trim()) return res.status(400).json({ error: 'Plan name is required' })
    if (!slug || !slug.trim()) return res.status(400).json({ error: 'Plan slug is required' })
    if (price === undefined || price === null || price < 0) return res.status(400).json({ error: 'Price is required and cannot be negative' })
    if (!currency || !String(currency).trim()) return res.status(400).json({ error: 'Currency is required' })
    if (!billingCycle || !billingCycle.trim()) return res.status(400).json({ error: 'Billing cycle is required' })
    if (maxUsers < 1) return res.status(400).json({ error: 'Max users must be at least 1' })
    if (maxProducts < 1) return res.status(400).json({ error: 'Max products must be at least 1' })
    if (maxBranches < 1) return res.status(400).json({ error: 'Max branches must be at least 1' })
    if (maxTransactionAccounts < 0) return res.status(400).json({ error: 'Max transaction accounts cannot be negative' })
    if (!Number.isInteger(Number(maxTransactionsPerMonth)) || Number(maxTransactionsPerMonth) < -1) return res.status(400).json({ error: 'Max transactions per month must be -1 (unlimited) or a positive integer' })
    if (!Number.isInteger(Number(transactionTopUpUnitSize)) || Number(transactionTopUpUnitSize) < 1) return res.status(400).json({ error: 'Transaction top-up unit size must be a positive integer' })
    if (!Number.isFinite(Number(transactionTopUpUnitPrice)) || Number(transactionTopUpUnitPrice) < 0) return res.status(400).json({ error: 'Transaction top-up unit price cannot be negative' })

    // Check if slug already exists
    const existingPlan = await prisma.plan.findUnique({
      where: { slug }
    })

    if (existingPlan) {
      return res.status(400).json({ error: 'Plan with this slug already exists' })
    }

    const plan = await prisma.plan.create({
      data: {
        name,
        slug,
        price,
        currency: String(currency).trim().toUpperCase(),
        billingCycle,
        maxUsers,
        maxProducts,
        maxBranches,
        maxCustomers,
        maxSuppliers,
        maxTransactionAccounts,
        maxTransactionsPerMonth: Math.trunc(Number(maxTransactionsPerMonth)),
        transactionTopUpUnitSize: Math.trunc(Number(transactionTopUpUnitSize)),
        transactionTopUpUnitPrice: Number(transactionTopUpUnitPrice),
        isDefault: Boolean(isDefault),
        ...(sanitizeInstallmentOptions(installmentOptions) !== undefined ? { installmentOptions: sanitizeInstallmentOptions(installmentOptions) } : {}),
        features
      }
    })

    // Add features to plan — auto-create Feature rows if they don't exist
    if (features && features.length > 0) {
      for (const featureName of features) {
        let feature = await prisma.feature.findUnique({
          where: { name: featureName }
        })

        if (!feature) {
          feature = await prisma.feature.create({
            data: {
              name: featureName,
              displayName: featureName.split('.').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' '),
              category: featureName.split('.')[0] || 'core',
              module: featureName.split('.')[0] || 'core',
              isActive: true,
            }
          })
        }

        await prisma.planFeature.create({
          data: {
            planId: plan.id,
            featureId: feature.id,
            enabled: true
          }
        })
      }
    }

    res.status(201).json(plan)
  } catch (error) {
    console.error('Create plan error:', error)
    res.status(500).json({ error: 'Failed to create plan' })
  }
})

// Update plan
router.put('/plans/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { id } = req.params
    const { name, slug, price, currency, billingCycle, maxUsers, maxProducts, maxBranches, maxCustomers, maxSuppliers, maxTransactionAccounts, maxTransactionsPerMonth, transactionTopUpUnitSize, transactionTopUpUnitPrice, isDefault, installmentOptions, features = [] } = req.body

    if (slug !== undefined && slug !== null && String(slug).trim()) {
      const slugOwner = await prisma.plan.findUnique({ where: { slug: String(slug).trim() } })
      if (slugOwner && slugOwner.id !== id) return res.status(400).json({ error: 'Plan with this slug already exists' })
    }

    const plan = await prisma.plan.update({
      where: { id },
      data: {
        name,
        ...(slug !== undefined ? { slug: String(slug).trim() } : {}),
        price,
        ...(currency !== undefined ? { currency: String(currency).trim().toUpperCase() } : {}),
        billingCycle,
        maxUsers,
        maxProducts,
        maxBranches,
        maxCustomers,
        maxSuppliers,
        maxTransactionAccounts,
        ...(maxTransactionsPerMonth !== undefined ? { maxTransactionsPerMonth: Math.trunc(Number(maxTransactionsPerMonth)) } : {}),
        ...(transactionTopUpUnitSize !== undefined ? { transactionTopUpUnitSize: Math.trunc(Number(transactionTopUpUnitSize)) } : {}),
        ...(transactionTopUpUnitPrice !== undefined ? { transactionTopUpUnitPrice: Number(transactionTopUpUnitPrice) } : {}),
        ...(isDefault !== undefined ? { isDefault: Boolean(isDefault) } : {}),
        ...(sanitizeInstallmentOptions(installmentOptions) !== undefined ? { installmentOptions: sanitizeInstallmentOptions(installmentOptions) } : {}),
        features
      }
    })

    // Update plan features
    await prisma.planFeature.deleteMany({
      where: { planId: id }
    })

    for (const featureName of features) {
      let feature = await prisma.feature.findUnique({
        where: { name: featureName }
      })

      if (!feature) {
        feature = await prisma.feature.create({
          data: {
            name: featureName,
            displayName: featureName.split('.').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' '),
            category: featureName.split('.')[0] || 'core',
            module: featureName.split('.')[0] || 'core',
            isActive: true,
          }
        })
      }

      await prisma.planFeature.create({
        data: {
          planId: id,
          featureId: feature.id,
          enabled: true
        }
      })
    }

    // Invalidate feature cache for all tenants on this plan
    const affectedTenants = await prisma.tenant.findMany({
      where: { planId: id },
      select: { id: true },
    })
    for (const t of affectedTenants) {
      invalidateFeatureCache(t.id)
    }

    res.json(plan)
  } catch (error) {
    console.error('Update plan error:', error)
    res.status(500).json({ error: 'Failed to update plan' })
  }
})

// Delete plan
router.delete('/plans/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    // Get all tenants on this plan before nullifying
    const affectedTenants = await prisma.tenant.findMany({
      where: { planId: req.params.id },
      select: { id: true },
    })

    // Nullify planId on all tenants that had this plan — they lose feature access
    // but their business data stays intact
    await prisma.tenant.updateMany({
      where: { planId: req.params.id },
      data: { planId: null },
    })
    await prisma.planFeature.deleteMany({ where: { planId: req.params.id } })
    await prisma.plan.delete({ where: { id: req.params.id } })

    // Invalidate feature cache for all affected tenants so they immediately lose access
    for (const t of affectedTenants) {
      invalidateFeatureCache(t.id)
    }

    res.json({ message: `Plan deleted — ${affectedTenants.length} tenant(s) unassigned and lost feature access` })
  } catch (err) {
    console.error('Delete plan error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Get plan features (for toggling UI)
router.get('/plans/:planId/features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const plan = await prisma.plan.findUnique({
      where: { id: req.params.planId },
      select: { features: true }
    })
    const pfs = await prisma.planFeature.findMany({
      where: { planId: req.params.planId },
      include: { feature: true }
    })
    res.json(filterPlanFeaturesByPlanList(plan, pfs))
  } catch (err) {
    console.error('Get plan features error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Override feature for tenant (by featureId)
router.post('/tenant-features', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId, featureId, enabled = true } = req.body
    if (!tenantId || !featureId) return res.status(400).json({ error: 'tenantId and featureId required' })
    const tf = await prisma.tenantFeature.upsert({
      where: { tenantId_featureId: { tenantId, featureId } },
      update: { enabled },
      create: { tenantId, featureId, enabled }
    })
    invalidateFeatureCache(tenantId)
    res.json({ message: 'Tenant feature override saved', tenantFeature: tf })
  } catch (err) {
    console.error('Override feature error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Seed dev data
router.post('/seed', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const bcrypt = (await import('bcryptjs')).default
    const plan = await prisma.plan.upsert({
      where: { name: 'Starter' },
      update: {},
      create: { name: 'Starter', slug: 'starter', price: 0, billingCycle: 'monthly', features: ['inventory', 'sales', 'reports'], maxUsers: 5, maxProducts: 100, isDefault: true },
    })
    const tenant = await prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({ data: { name: 'Dev Business', slug: 'dev-business', email: 'dev@example.com', status: 'active', planId: plan.id } })
      await ensureTenantAccountingSetup(tx, { tenantId: created.id, userId: req.user?.id, enableNewSetups: true })
      return created
    })
    const hashed = await bcrypt.hash('password123', 12)
    const user = await prisma.user.create({ data: { email: 'owner@dev.com', password: hashed, fname: 'Dev', lname: 'Owner', tenantId: tenant.id, role: 'owner' } })
    const products = await Promise.all([
      prisma.product.create({ data: { name: 'Rice (1kg)', sku: 'RICE-1', price: 3500, cost: 2800, quantity: 50, tenantId: tenant.id } }),
      prisma.product.create({ data: { name: 'Sugar (1kg)', sku: 'SUG-1', price: 4000, cost: 3200, quantity: 30, tenantId: tenant.id } }),
      prisma.product.create({ data: { name: 'Cooking Oil (1L)', sku: 'OIL-1', price: 6000, cost: 4800, quantity: 20, tenantId: tenant.id } }),
    ])
    res.status(201).json({ message: 'Seed data created', tenant, user: { email: 'owner@dev.com' }, products: products.length })
  } catch (err) {
    console.error('Seed error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// === TENANT MANAGEMENT ===

// Lightweight tenant list for dropdowns
router.get('/tenants/list', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const tenants = await prisma.tenant.findMany({
      select: { id: true, name: true, planId: true, plan: { select: { name: true } } },
      orderBy: { name: 'asc' }
    })
    res.json(tenants)
  } catch (error) {
    console.error('Get tenant list error:', error)
    res.status(500).json({ error: 'Failed to fetch tenant list' })
  }
})

// Get all tenants with usage stats
router.get('/tenants', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 50, search, status } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    let normalizedStatus = null
    if (status) {
      normalizedStatus = String(status).trim().toLowerCase()
      if (!VALID_TENANT_STATUSES.has(normalizedStatus)) {
        return res.status(400).json({ error: 'Invalid tenant status' })
      }
    }

    const where = {
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search, mode: 'insensitive' } }
        ]
      }),
      ...(normalizedStatus && { status: normalizedStatus })
    }

    const [tenants, total] = await Promise.all([
      prisma.tenant.findMany({
        where,
        skip,
        take: Number(limit),
        include: {
          plan: { select: { id: true, name: true, price: true } },
          usageLimit: true,
          _count: {
            select: {
              users: { where: { isActive: true } },
              customers: true,
              suppliers: true
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.tenant.count({ where })
    ])

    res.json({
      tenants: tenants.map(tenant => ({
        ...tenant,
        userCount: tenant._count.users,
        customerCount: tenant._count.customers,
        supplierCount: tenant._count.suppliers
      })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    })
  } catch (error) {
    console.error('Get tenants error:', error)
    res.status(500).json({ error: 'Failed to fetch tenants' })
  }
})

// Update tenant usage limits
router.put('/tenants/:tenantId/limits', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const { maxProducts, maxUsers, maxBranches, maxCustomers, maxSuppliers, maxTransactionAccounts, maxTransactionsPerMonth } = req.body

    const limitFields = Object.fromEntries(Object.entries({ maxProducts, maxUsers, maxBranches, maxCustomers, maxSuppliers, maxTransactionAccounts, maxTransactionsPerMonth })
      .filter(([, value]) => value !== undefined))
    for (const [key, value] of Object.entries(limitFields)) {
      // null on maxTransactionsPerMonth means "inherit the plan limit".
      if (value === null && key === 'maxTransactionsPerMonth') { limitFields[key] = null; continue }
      if (value === null) {
        return res.status(400).json({ error: `${key} cannot be null` })
      }
      const num = Number(value)
      if (!Number.isFinite(num)) {
        return res.status(400).json({ error: `${key} must be a number` })
      }
      limitFields[key] = Math.trunc(num)
    }

    const tenantExists = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } })
    if (!tenantExists) return res.status(404).json({ error: 'Tenant not found' })

    const usageLimit = await prisma.usageLimit.upsert({
      where: { tenantId },
      update: limitFields,
      create: { tenantId, ...limitFields }
    })

    // Always point the Tenant's usageLimitId at this record — the detail and
    // limits queries resolve usageLimit via usageLimitId, not usageLimit.tenantId,
    // so a stale link would silently ignore these saved values.
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { usageLimitId: usageLimit.id }
    })

    res.json({
      message: 'Usage limits updated successfully',
      usageLimit
    })
  } catch (error) {
    console.error('Update usage limits error:', error)
    res.status(500).json({ error: error?.message || 'Failed to update usage limits' })
  }
})

// === USAGE TOP-UPS ===
// Tenants purchase extra rolling-30-day transaction quota. Top-ups stay
// 'pending' until the platform admin confirms payment, then become 'active'
// and raise the tenant's effective transaction limit.

router.get('/usage-top-ups', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const status = ['pending', 'active', 'rejected', 'refunded'].includes(req.query.status) ? req.query.status : null
    const tenantId = typeof req.query.tenantId === 'string' && req.query.tenantId.trim() ? req.query.tenantId.trim() : null
    const topUps = await prisma.usageTopUp.findMany({
      where: { ...(status ? { status } : {}), ...(tenantId ? { tenantId } : {}) },
      include: {
        tenant: { select: { id: true, name: true, slug: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    res.json({ topUps })
  } catch (error) {
    console.error('List usage top-ups error:', error)
    res.status(500).json({ error: 'Failed to fetch usage top-ups' })
  }
})

router.post('/usage-top-ups/:id/status', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const status = String(req.body?.status || '').trim().toLowerCase()
    if (!['active', 'rejected', 'refunded'].includes(status)) {
      return res.status(400).json({ error: 'Status must be active, rejected or refunded' })
    }
    const topUp = await prisma.usageTopUp.findUnique({ where: { id: req.params.id } })
    if (!topUp) return res.status(404).json({ error: 'Top-up not found' })
    if (topUp.status === 'active' && status !== 'refunded') {
      return res.status(409).json({ error: 'Top-up is already active' })
    }
    const updated = await prisma.usageTopUp.update({
      where: { id: topUp.id },
      data: {
        status,
        activatedAt: status === 'active' ? new Date() : topUp.activatedAt,
        activatedByEmail: status === 'active' ? (req.user?.email || null) : topUp.activatedByEmail,
      },
    })
    res.json({ topUp: updated })
  } catch (error) {
    console.error('Update usage top-up error:', error)
    res.status(500).json({ error: 'Failed to update usage top-up' })
  }
})

// Suspend/activate tenant
router.put('/tenants/:tenantId/status', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const status = String(req.body?.status || '').trim().toLowerCase()
    if (!VALID_TENANT_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid tenant status' })
    }

    const existing = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, trialEndsAt: true } })
    if (!existing) return res.status(404).json({ error: 'Tenant not found' })
    if (status === 'trial' && (!existing.trialEndsAt || existing.trialEndsAt <= new Date())) {
      return res.status(400).json({ error: 'Set a future trial end date in subscription settings before enabling trial status' })
    }

    const tenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: { status }
    })
    const blockPayload = tenantAccountAccessPayload(tenant, { role: 'owner' })

    res.json({
      message: blockPayload?.message || `Tenant status changed to ${status}`,
      code: blockPayload?.code,
      tenant
    })
  } catch (error) {
    console.error('Update tenant status error:', error)
    res.status(500).json({ error: 'Failed to update tenant status' })
  }
})

// === USAGE ANALYTICS ===

// Get platform usage analytics
router.get('/analytics/usage', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query

    const dateFilter = startDate && endDate ? {
      createdAt: {
        gte: new Date(startDate),
        lte: new Date(endDate)
      }
    } : {}

    const [
      totalTenants,
      activeTenants,
      totalUsers,
      totalSales,
      totalRevenue,
      planDistribution
    ] = await Promise.all([
      // Total tenants
      prisma.tenant.count(),
      
      // Active tenants
      prisma.tenant.count({ where: { status: 'active' } }),
      
      // Total users
      prisma.user.count({ where: { isActive: true } }),
      
      // Total sales
      prisma.saleRecord.count({
        where: dateFilter
      }),
      
      // Total revenue (sum of sales)
      prisma.saleRecord.aggregate({
        where: dateFilter,
        _sum: { total: true }
      }),

      // Plan distribution
      prisma.tenant.groupBy({
        by: ['planId'],
        _count: true,
        where: { status: 'active' }
      })
    ])

    // Get plan names for distribution
    const planIds = planDistribution.map(p => p.planId).filter(Boolean)
    const plans = await prisma.plan.findMany({
      where: { id: { in: planIds } },
      select: { id: true, name: true }
    })

    const planMap = plans.reduce((map, plan) => {
      map[plan.id] = plan.name
      return map
    }, {})

    const distribution = planDistribution.map(p => ({
      planId: p.planId,
      planName: planMap[p.planId] || 'Unknown',
      count: p._count
    }))

    res.json({
      overview: {
        totalTenants,
        activeTenants,
        totalUsers,
        totalSales,
        totalRevenue: totalRevenue._sum.total || 0
      },
      planDistribution: distribution
    })
  } catch (error) {
    console.error('Get usage analytics error:', error)
    res.status(500).json({ error: 'Failed to fetch usage analytics' })
  }
})

// === TENANT DETAIL (comprehensive) ===

// Get tenant detail with usage, features, users (with IPs), audit logs
router.get('/tenants/:tenantId/detail', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        plan: true,
        owner: { select: { id: true, email: true, fname: true, lname: true, role: true, isActive: true, lastLogin: true, phone: true, createdAt: true } },
        usageLimit: true,
        users: {
          select: { id: true, email: true, fname: true, lname: true, role: true, isActive: true, lastLogin: true, phone: true, createdAt: true },
          orderBy: { createdAt: 'desc' }
        },
        branches: {
          select: { id: true, name: true, address: true, isActive: true, createdAt: true, updatedAt: true },
          orderBy: { createdAt: 'asc' }
        },
        _count: {
          select: {
            users: true,
            customers: true,
            suppliers: true,
            branches: true,
          }
        }
      }
    })

    if (!tenant) return res.status(404).json({ error: 'Tenant not found' })

    // Get product count per branch
    const branchesWithCounts = await Promise.all(
      tenant.branches.map(async (b) => {
        const productCount = await prisma.product.count({ where: { branchId: b.id, isActive: { not: false } } })
        const userCount = await prisma.userBranch.count({ where: { branchId: b.id } })
        return { ...b, productCount, userCount }
      })
    )

    // Get enabled features
    const [allFeatures, planFeatures, tenantFeatureOverrides] = await Promise.all([
      prisma.feature.findMany({ where: { isActive: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
      tenant.planId
        ? prisma.planFeature.findMany({ where: { planId: tenant.planId, enabled: true, feature: { isActive: true } }, include: { feature: true } })
        : Promise.resolve([]),
      prisma.tenantFeature.findMany({ where: { tenantId, feature: { isActive: true } }, include: { feature: true } })
    ])

    const featureAccess = {}
    for (const feature of allFeatures) {
      featureAccess[feature.name] = { enabled: false, source: 'default', displayName: feature.displayName, category: feature.category }
    }
    planFeatures.forEach((pf) => {
      if (pf.feature?.name && planFeatureIsAllowedByPlanList(tenant.plan, pf.feature.name)) {
        featureAccess[pf.feature.name] = { enabled: true, source: 'plan', displayName: pf.feature.displayName, category: pf.feature.category }
      }
    })
    tenantFeatureOverrides.forEach((tf) => {
      if (tf.feature?.name) featureAccess[tf.feature.name] = { enabled: tf.enabled, source: 'override', displayName: tf.feature.displayName, category: tf.feature.category }
    })

    const enabledFeatures = Object.entries(featureAccess)
      .filter(([_, info]) => info.enabled)
      .map(([name, info]) => ({ name, ...info }))

    // Get recent audit logs with IPs (last 50)
    const auditLogs = await prisma.auditLog.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, userId: true, userEmail: true, action: true, model: true, recordId: true, ip: true, createdAt: true }
    })

    // Build IP map for users
    const userIds = tenant.users.map(u => u.id)
    const userAuditLogs = await prisma.auditLog.findMany({
      where: { userId: { in: userIds }, ip: { not: null } },
      select: { userId: true, ip: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      distinct: ['userId', 'ip']
    })

    const ipMap = {}
    userAuditLogs.forEach(log => {
      if (!ipMap[log.userId]) ipMap[log.userId] = []
      ipMap[log.userId].push({ ip: log.ip, lastSeen: log.createdAt })
    })

    // Get unique IPs from audit logs
    const uniqueIPs = [...new Set(auditLogs.map(log => log.ip).filter(Boolean))]

    // Build usage stats via the shared helper so admin and tenant-facing
    // endpoints always report identical counts, limits and percentages.
    const usageStats = await getTenantUsageStats(tenantId)
    const usage = usageStats?.usage || {}

    res.json({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        email: tenant.email,
        phone: tenant.phone,
        address: tenant.address,
        logo: tenant.logo,
        status: tenant.status,
        businessType: tenant.businessType,
        businessProfile: resolveBusinessProfile(tenant),
        country: tenant.country,
        currency: tenant.currency,
        timezone: tenant.timezone,
        taxRate: tenant.taxRate,
        taxEnabled: tenant.taxEnabled,
        taxId: tenant.taxId,
        subscriptionStart: tenant.subscriptionStart,
        subscriptionEnd: tenant.subscriptionEnd,
        trialEndsAt: tenant.trialEndsAt,
        createdAt: tenant.createdAt,
        updatedAt: tenant.updatedAt,
        plan: tenant.plan,
        owner: tenant.owner,
        usageLimit: tenant.usageLimit,
        users: tenant.users.map((u) => ({
          ...u,
          name: `${u.fname || ''} ${u.lname || ''}`.trim() || u.email,
          ips: ipMap[u.id] || [],
        })),
        branches: branchesWithCounts,
        auditLogs,
        uniqueIPs,
        usage,
        enabledFeatures,
        allFeatures: featureAccess,
      }
    })
  } catch (error) {
    console.error('Get tenant detail error:', error)
    console.error('Stack:', error?.stack)
    console.error('Tenant ID:', req.params.tenantId)
    res.status(500).json({ error: 'Failed to fetch tenant detail', detail: error?.message })
  }
})

// Get tenant usage limits
router.get('/tenants/:tenantId/limits', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { usageLimit: true, plan: true }
    })
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' })

    res.json({
      usageLimit: tenant.usageLimit,
      planDefaults: {
        maxUsers: tenant.plan?.maxUsers || 5,
        maxProducts: tenant.plan?.maxProducts || 100,
        maxTransactionAccounts: tenant.plan?.maxTransactionAccounts ?? 10,
      }
    })
  } catch (error) {
    console.error('Get usage limits error:', error)
    res.status(500).json({ error: 'Failed to fetch usage limits' })
  }
})

// Get tenant users with IPs from audit logs
router.get('/tenants/:tenantId/users', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params

    const users = await prisma.user.findMany({
      where: { tenantId },
      select: { id: true, email: true, fname: true, lname: true, role: true, isActive: true, lastLogin: true, phone: true, createdAt: true },
      orderBy: { createdAt: 'desc' }
    })

    // Get IPs for each user from audit logs
    const userIds = users.map(u => u.id)
    const auditLogs = await prisma.auditLog.findMany({
      where: { userId: { in: userIds }, ip: { not: null } },
      select: { userId: true, ip: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      distinct: ['userId', 'ip']
    })

    // Build IP map: userId -> [{ ip, lastSeen }]
    const ipMap = {}
    auditLogs.forEach(log => {
      if (!ipMap[log.userId]) ipMap[log.userId] = []
      ipMap[log.userId].push({ ip: log.ip, lastSeen: log.createdAt })
    })

    res.json({
      users: users.map(u => ({
        ...u,
        name: `${u.fname || ''} ${u.lname || ''}`.trim() || u.email,
        ips: ipMap[u.id] || [],
      }))
    })
  } catch (error) {
    console.error('Get tenant users error:', error)
    res.status(500).json({ error: 'Failed to fetch tenant users' })
  }
})

// Get tenant audit logs with IPs
router.get('/tenants/:tenantId/audit', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const { page = 1, limit = 50, action, model, search } = req.query
    const skip = (Number(page) - 1) * Number(limit)

    const where = {
      tenantId,
      ...(action && { action }),
      ...(model && { model }),
      ...(search && {
        OR: [
          { userEmail: { contains: search, mode: 'insensitive' } },
          { action: { contains: search, mode: 'insensitive' } },
          { model: { contains: search, mode: 'insensitive' } },
          { ip: { contains: search, mode: 'insensitive' } },
        ]
      })
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: Number(limit),
      }),
      prisma.auditLog.count({ where })
    ])

    res.json({
      logs,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) }
    })
  } catch (error) {
    console.error('Get tenant audit error:', error)
    res.status(500).json({ error: 'Failed to fetch audit logs' })
  }
})

// Update tenant info (name, email, phone, address, businessType, status)
router.put('/tenants/:tenantId', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params
    const { name, email, phone, address, businessType, status, country, currency, timezone, taxRate, taxEnabled, taxId, businessProfile } = req.body

    if (name !== undefined && !name.trim()) return res.status(400).json({ error: 'Business name cannot be empty' })
    if (email !== undefined && !email.trim()) return res.status(400).json({ error: 'Business email cannot be empty' })
    if (currency !== undefined && !currency.trim()) return res.status(400).json({ error: 'Currency cannot be empty' })
    if (timezone !== undefined && !timezone.trim()) return res.status(400).json({ error: 'Timezone cannot be empty' })
    if (status !== undefined && !VALID_TENANT_STATUSES.has(String(status).trim().toLowerCase())) return res.status(400).json({ error: 'Invalid status value' })

    let countryPreset = null
    if (country !== undefined) {
      const code = String(country || '').trim().toUpperCase().slice(0, 2)
      countryPreset = getCountryPreset(code)
      if (!countryPreset) return res.status(400).json({ error: 'Unknown country. Pick a supported African country.' })
    }

    if (String(status || '').trim().toLowerCase() === 'trial') {
      const existing = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { trialEndsAt: true } })
      if (!existing) return res.status(404).json({ error: 'Tenant not found' })
      if (!existing.trialEndsAt || existing.trialEndsAt <= new Date()) return res.status(400).json({ error: 'Set a future trial end date in subscription settings before enabling trial status' })
    }

    const data = {}
    if (name !== undefined) data.name = name
    if (email !== undefined) data.email = email
    if (phone !== undefined) data.phone = phone?.trim() || null
    if (address !== undefined) data.address = address?.trim() || null
    if (businessType !== undefined) data.businessType = businessType?.trim() || null
    if (status !== undefined) data.status = String(status).trim().toLowerCase()
    if (countryPreset) {
      data.country = String(country).trim().toUpperCase().slice(0, 2)
      // When the country changes, default currency and timezone to the country
      // preset unless the admin explicitly overrides them in the same request.
      const current = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { country: true } })
      if ((current?.country || '').toUpperCase() !== data.country) {
        if (currency === undefined) data.currency = countryPreset.currency
        if (timezone === undefined) data.timezone = countryPreset.timezone
      }
    }
    if (currency !== undefined) data.currency = currency
    if (timezone !== undefined) data.timezone = timezone
    if (taxRate !== undefined) data.taxRate = taxRate
    if (taxEnabled !== undefined) data.taxEnabled = taxEnabled
    if (taxId !== undefined) data.taxId = taxId?.trim() || null
    if (businessProfile !== undefined) {
      if (!businessProfile || typeof businessProfile !== 'object' || Array.isArray(businessProfile)) {
        return res.status(400).json({ error: 'Business capabilities must be an object of boolean flags.' })
      }
      const clean = {}
      for (const key of BUSINESS_CAPABILITIES) {
        if (typeof businessProfile[key] !== 'boolean') {
          return res.status(400).json({ error: `Business capability ${key} must be true or false.` })
        }
        clean[key] = businessProfile[key]
      }
      data.businessProfile = clean
    }

    const tenant = await prisma.tenant.update({ where: { id: tenantId }, data })
    const blockPayload = tenantAccountAccessPayload(tenant, { role: 'owner' })
    res.json({ message: blockPayload?.message || 'Tenant updated', code: blockPayload?.code, tenant })
  } catch (error) {
    console.error('Update tenant error:', error)
    const msg = error?.code === 'P2002' ? 'A tenant with this email already exists' : error?.message || 'Failed to update tenant'
    res.status(500).json({ error: msg })
  }
})

// Delete tenant
router.delete('/tenants/:tenantId', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const { tenantId } = req.params

    // Check tenant exists
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' })

    // Delete in transaction to cascade properly
    await prisma.$transaction([
      prisma.auditLog.deleteMany({ where: { tenantId } }),
      prisma.usageLimit.deleteMany({ where: { tenantId } }),
      prisma.tenantFeature.deleteMany({ where: { tenantId } }),
      prisma.tenant.delete({ where: { id: tenantId } }),
    ])

    res.json({ message: 'Tenant deleted successfully' })
  } catch (error) {
    console.error('Delete tenant error:', error)
    res.status(500).json({ error: 'Failed to delete tenant' })
  }
})

// === PLATFORM AUDIT LOGS ===

// Get all audit logs across all tenants (with filtering)
router.get('/audit', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page || '1'), 10) || 1))
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || '25'), 10) || 25))
    const skip = (page - 1) * limit
    const { tenantId, branchId, action, model, search, severity, userId, from, to } = req.query
    const range = {}
    if (from && !Number.isNaN(new Date(String(from)).getTime())) range.gte = new Date(String(from))
    if (to && !Number.isNaN(new Date(String(to)).getTime())) range.lte = new Date(String(to))
    const where = {
      ...(tenantId ? { OR: [{ tenantId: String(tenantId) }, { targetTenantId: String(tenantId) }] } : {}),
      ...(branchId ? { branchId: String(branchId) } : {}),
      ...(action ? { action: { contains: String(action), mode: 'insensitive' } } : {}),
      ...(model ? { model: { contains: String(model), mode: 'insensitive' } } : {}),
      ...(severity ? { severity: String(severity) } : {}),
      ...(userId ? { userId: String(userId) } : {}),
      ...(Object.keys(range).length ? { createdAt: range } : {}),
      ...(search ? { AND: [{ OR: [
        { userEmail: { contains: String(search), mode: 'insensitive' } },
        { subjectEmail: { contains: String(search), mode: 'insensitive' } },
        { action: { contains: String(search), mode: 'insensitive' } },
        { model: { contains: String(search), mode: 'insensitive' } },
        { branchName: { contains: String(search), mode: 'insensitive' } },
        { branchId: { contains: String(search), mode: 'insensitive' } },
        { ip: { contains: String(search), mode: 'insensitive' } },
      ] }] } : {}),
    }
    const hrWhere = {
      ...(tenantId ? { tenantId: String(tenantId) } : {}),
      ...(branchId ? { branchId: String(branchId) } : {}),
      ...(userId ? { userId: String(userId) } : {}),
      ...(severity && String(severity) !== 'info' ? { tenantId: '__no_hr_match__' } : {}),
      ...(action ? { action: { contains: String(action).replace(/^hr_/, ''), mode: 'insensitive' } } : {}),
      ...(model ? { recordType: { contains: String(model).replace(/^hr:?/i, ''), mode: 'insensitive' } } : {}),
      ...(Object.keys(range).length ? { createdAt: range } : {}),
      ...(search ? { OR: [
        { action: { contains: String(search), mode: 'insensitive' } },
        { recordType: { contains: String(search), mode: 'insensitive' } },
        { description: { contains: String(search), mode: 'insensitive' } },
        { recordId: { contains: String(search), mode: 'insensitive' } },
      ] } : {}),
    }

    const [auditLogs, total, hrLogs, hrTotal] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: skip + limit,
      }),
      prisma.auditLog.count({ where }),
      prisma.hRAuditLog.findMany({
        where: hrWhere,
        orderBy: { createdAt: 'desc' },
        take: skip + limit,
        select: { id: true, tenantId: true, userId: true, branchId: true, recordType: true, recordId: true, employeeId: true, action: true, description: true, journalEntryId: true, createdAt: true },
      }).catch(error => {
        console.error('Platform HR audit list query failed:', error?.code || error?.message)
        return []
      }),
      prisma.hRAuditLog.count({ where: hrWhere }).catch(error => {
        console.error('Platform HR audit count query failed:', error?.code || error?.message)
        return 0
      }),
    ])

    const relatedTenantIds = [...new Set([...auditLogs.map(log => log.tenantId === 'platform' ? log.targetTenantId : log.tenantId), ...hrLogs.map(log => log.tenantId)].filter(Boolean))]
    const tenants = relatedTenantIds.length ? await prisma.tenant.findMany({ where: { id: { in: relatedTenantIds } }, select: { id: true, name: true } }) : []
    const tenantMap = new Map(tenants.map(tenant => [tenant.id, tenant.name]))
    const normalizedHr = hrLogs.map(normalizeHRAuditEvent)
    const merged = [...auditLogs, ...normalizedHr]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || String(b.id).localeCompare(String(a.id)))
      .slice(skip, skip + limit)
    const missingBranchUsers = [...new Set(merged.filter(log => !log.branchId && log.userId && !String(log.userId).startsWith('system')).map(log => log.userId))]
    const branchAssignments = missingBranchUsers.length && relatedTenantIds.length
      ? await prisma.userBranch.findMany({
        where: { userId: { in: missingBranchUsers }, branch: { tenantId: { in: relatedTenantIds }, isActive: true } },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { userId: true, branchId: true, isPrimary: true, branch: { select: { tenantId: true, name: true } } },
      })
      : []
    const attributed = attributeAuditBranches(merged, branchAssignments)
    const actorIds = [...new Set(attributed.filter(log => !log.userEmail && log.userId && !String(log.userId).startsWith('system')).map(log => log.userId))]
    const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : []
    const actorEmail = new Map(actors.map(actor => [actor.id, actor.email]))
    const branchIds = [...new Set(attributed.map(log => log.branchId).filter(Boolean))]
    const branches = branchIds.length ? await prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : []
    const branchName = new Map(branches.map(branch => [branch.id, branch.name]))

    res.json({
      logs: attributed.map(log => ({
        ...log,
        businessId: log.tenantId === 'platform' ? log.targetTenantId : log.tenantId,
        userEmail: log.userEmail || actorEmail.get(log.userId) || '',
        tenantName: tenantMap.get(log.tenantId === 'platform' ? log.targetTenantId : log.tenantId) || (log.tenantId === 'platform' ? 'Platform' : 'Business unavailable'),
        branchName: log.branchName || branchName.get(log.branchId) || null,
      })),
      pagination: { page, limit, total: total + hrTotal, pages: Math.ceil((total + hrTotal) / limit) },
      refreshedAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Get platform audit logs error:', error)
    res.status(500).json({ error: 'Failed to fetch audit logs' })
  }
})

// === ENHANCED PLATFORM STATS ===

router.get('/stats/detailed', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const [
      totalTenants,
      activeTenants,
      suspendedTenants,
      trialTenants,
      totalUsers,
      activeUsers,
      totalPlans,
      totalFeatures,
      totalSales,
      totalRevenue,
      pendingInvitations,
    ] = await Promise.all([
      prisma.tenant.count(),
      prisma.tenant.count({ where: { status: 'active' } }),
      prisma.tenant.count({ where: { status: 'suspended' } }),
      prisma.tenant.count({ where: { status: 'trial' } }),
      prisma.user.count(),
      prisma.user.count({ where: { isActive: true } }),
      prisma.plan.count(),
      prisma.feature.count(),
      prisma.saleRecord.count(),
      prisma.saleRecord.aggregate({ _sum: { total: true } }),
      prisma.invitation.count({ where: { status: 'pending' } }),
    ])

    // Plan distribution
    const planDistribution = await prisma.tenant.groupBy({
      by: ['planId'],
      _count: true,
      where: { status: 'active' }
    })
    const planIds = planDistribution.map(p => p.planId).filter(Boolean)
    const plans = await prisma.plan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true, price: true, currency: true } })
    const planMap = plans.reduce((map, p) => { map[p.id] = p; return map }, {})
    const distribution = planDistribution.map(p => ({
      planId: p.planId,
      planName: planMap[p.planId]?.name || 'No Plan',
      count: p._count,
      price: planMap[p.planId]?.price || 0,
      currency: planMap[p.planId]?.currency || 'UGX',
    }))

    // Monthly revenue (sum of plan prices for active tenants)
    const monthlyRevenue = distribution.reduce((sum, p) => {
      const price = p.price || 0
      const cycle = planMap[p.planId]?.billingCycle || 'monthly'
      const monthly = cycle === 'yearly' ? price / 12 : price
      return sum + (monthly * p.count)
    }, 0)

    // Expiring subscriptions (within 7 days)
    const sevenDaysFromNow = new Date()
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7)
    const expiringSubscriptions = await prisma.tenant.count({
      where: {
        status: 'active',
        subscriptionEnd: { gte: new Date(), lte: sevenDaysFromNow }
      }
    })
    const expiringTenants = await prisma.tenant.findMany({
      where: {
        status: 'active',
        subscriptionEnd: { gte: new Date(), lte: sevenDaysFromNow },
      },
      orderBy: { subscriptionEnd: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        subscriptionEnd: true,
        plan: { select: { name: true } },
      },
    })

    // Recent tenants
    const recentTenants = await prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: { plan: { select: { name: true } }, _count: { select: { users: true } } }
    })

    // Audit activity is supplementary; a missing optional audit column must not
    // take down the platform's tenant and subscription metrics.
    let recentActivity = []
    let warnings = []
    try {
      recentActivity = await prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, tenantId: true, userEmail: true, action: true, model: true, ip: true, createdAt: true }
      })
    } catch (error) {
      console.error('Get platform dashboard activity failed:', { code: error?.code, message: error?.message })
      warnings.push('Recent activity could not be loaded; platform totals are still available.')
    }

    res.json({
      overview: {
        totalTenants,
        activeTenants,
        suspendedTenants,
        trialTenants,
        totalUsers,
        activeUsers,
        totalPlans,
        totalFeatures,
        totalSales,
        totalRevenue: totalRevenue._sum.total || 0,
        pendingInvitations,
        monthlyRevenue: Math.round(monthlyRevenue),
        expiringSubscriptions,
      },
      planDistribution: distribution,
      expiringTenants: expiringTenants.map(tenant => ({
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        subscriptionEnd: tenant.subscriptionEnd,
        planName: tenant.plan?.name || 'No Plan',
      })),
      recentTenants: recentTenants.map(t => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status,
        planName: t.plan?.name || 'No Plan',
        userCount: t._count.users,
        createdAt: t.createdAt,
      })),
      recentActivity,
      warnings,
    })
  } catch (error) {
    console.error('Get detailed stats error:', error)
    res.status(500).json({ error: 'Failed to fetch detailed stats' })
  }
})

export default router
