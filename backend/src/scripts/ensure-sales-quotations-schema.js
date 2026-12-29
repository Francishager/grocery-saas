import prisma from '../db.js'
import { explicitPlanFeatureNames, invalidateFeatureCache } from '../../middleware/featureCheck.js'

const SALES_QUOTES_FEATURE = {
  name: 'sales.quotes',
  displayName: 'Quotes',
  module: 'sales',
  category: 'advanced',
  description: 'Create and manage sales quotes',
  isActive: true,
}

const QUOTE_TIER_FEATURES = new Set(['sales.discounts', 'sales.suspended'])

async function ensureSalesQuotesEntitlement() {
  const quoteFeature = await prisma.feature.upsert({
    where: { name: SALES_QUOTES_FEATURE.name },
    update: {
      displayName: SALES_QUOTES_FEATURE.displayName,
      module: SALES_QUOTES_FEATURE.module,
      category: SALES_QUOTES_FEATURE.category,
      description: SALES_QUOTES_FEATURE.description,
      isActive: true,
    },
    create: SALES_QUOTES_FEATURE,
  })

  const salesFeature = await prisma.feature.findUnique({ where: { name: 'sales' }, select: { id: true } })
  if (!salesFeature) return

  const plans = await prisma.plan.findMany({
    include: {
      planFeatures: {
        where: { enabled: true, feature: { isActive: true } },
        include: { feature: { select: { name: true } } },
      },
    },
  })
  const quoteDecisions = new Map(
    (await prisma.planFeature.findMany({
      where: { featureId: quoteFeature.id },
      select: { planId: true, enabled: true },
    })).map((row) => [row.planId, row.enabled])
  )

  let changed = false
  for (const plan of plans) {
    if (quoteDecisions.get(plan.id) === false) continue
    const explicit = explicitPlanFeatureNames(plan)
    const effective = new Set()
    for (const planFeature of plan.planFeatures) {
      const name = planFeature.feature?.name
      if (name && (!explicit || explicit.has(name))) effective.add(name)
    }

    const hasSales = effective.has('sales')
    const hasQuoteTier = [...QUOTE_TIER_FEATURES].some((name) => effective.has(name)) || explicit?.has('sales.quotes')
    if (!hasSales || !hasQuoteTier || effective.has('sales.quotes')) continue

    await prisma.planFeature.upsert({
      where: { planId_featureId: { planId: plan.id, featureId: quoteFeature.id } },
      update: { enabled: true },
      create: { planId: plan.id, featureId: quoteFeature.id, enabled: true },
    })
    if (explicit && !explicit.has('sales.quotes') && Array.isArray(plan.features) && !plan.features.includes('sales.quotes')) {
      await prisma.plan.update({ where: { id: plan.id }, data: { features: [...plan.features, 'sales.quotes'] } })
    }
    changed = true
  }

  if (changed) invalidateFeatureCache()
}

try {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "sales_quotations" (
      "id" TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "branchId" TEXT,
      "quoteNumber" TEXT NOT NULL,
      "customerId" TEXT,
      "customerName" TEXT NOT NULL,
      "customerEmail" TEXT,
      "customerPhone" TEXT,
      "issueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "validUntil" TIMESTAMP(3),
      "status" TEXT NOT NULL DEFAULT 'draft',
      "useBusinessBranding" BOOLEAN NOT NULL DEFAULT TRUE,
      "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "tax" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "discount" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "total" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "items" JSONB NOT NULL DEFAULT '[]'::jsonb,
      "notes" TEXT,
      "convertedSaleId" TEXT,
      "createdById" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe(`ALTER TABLE "sales_quotations" ADD COLUMN IF NOT EXISTS "useBusinessBranding" BOOLEAN NOT NULL DEFAULT TRUE`);
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "sales_quotations_tenant_quote_number_key" ON "sales_quotations" ("tenantId", "quoteNumber")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "sales_quotations_tenant_branch_status_idx" ON "sales_quotations" ("tenantId", "branchId", "status")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "sales_quotations_tenant_customer_idx" ON "sales_quotations" ("tenantId", "customerId")`);
  await ensureSalesQuotesEntitlement();
  console.log('Sales quotation schema is ready.');
} catch (error) {
  console.error('Unable to prepare sales quotation schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
