const toMoney = (value) => Math.round((Number(value) || 0) * 100) / 100

// Multi-layer tax engine.
// A tenant configures named tax components (VAT, NHIL, GETFund, levies...).
// Each component applies its percentage to the same taxable base (non-compound),
// matching how African multi-tax regimes work (e.g. Ghana: VAT 15% + NHIL 2.5%
// + GETFund 2.5% + COVID levy 1% all levied on the same base).
// Tenants without components fall back to the legacy single taxRate/taxEnabled pair.

export async function loadActiveTaxComponents(db, tenantId) {
  const components = await db.tenantTaxComponent.findMany({
    where: { tenantId, active: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, rate: true },
  })
  return components.filter((c) => Number(c.rate) > 0)
}

// Returns the effective tax configuration for a tenant:
// { mode: 'components' | 'single' | 'none', components: [{name, rate}], totalRate }
export async function resolveTaxConfig(db, tenantId) {
  const components = await loadActiveTaxComponents(db, tenantId)
  if (components.length) {
    return {
      mode: 'components',
      components: components.map((c) => ({ name: c.name, rate: Number(c.rate) })),
      totalRate: components.reduce((sum, c) => sum + Number(c.rate), 0),
    }
  }

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { taxEnabled: true, taxRate: true },
  })
  if (tenant?.taxEnabled && Number(tenant.taxRate) > 0) {
    return {
      mode: 'single',
      components: [{ name: 'Tax', rate: Number(tenant.taxRate) }],
      totalRate: Number(tenant.taxRate),
    }
  }
  return { mode: 'none', components: [], totalRate: 0 }
}

// Compute per-component tax amounts on a taxable base.
// Returns { tax, breakdown: [{ name, rate, amount }] }.
export function computeTaxBreakdown(taxableBase, components = []) {
  const base = Math.max(0, Number(taxableBase) || 0)
  const breakdown = components
    .map((c) => ({
      name: String(c.name || 'Tax'),
      rate: Number(c.rate) || 0,
      amount: toMoney(base * (Number(c.rate) || 0) / 100),
    }))
    .filter((c) => c.rate > 0)
  const tax = toMoney(breakdown.reduce((sum, c) => sum + c.amount, 0))
  return { tax, breakdown }
}

// One-call helper for sale flows: resolve config then compute on the base.
export async function computeSaleTax(db, tenantId, taxableBase) {
  const config = await resolveTaxConfig(db, tenantId)
  const { tax, breakdown } = computeTaxBreakdown(taxableBase, config.components)
  return { tax, breakdown, mode: config.mode }
}
