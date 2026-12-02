export const publicAssistantKnowledge = {
  platform: 'JibuSales is a business operations and financial management platform. It connects day-to-day work with accounting and reporting in one workspace. Businesses can be configured with separate modules and features; availability depends on the business plan and assigned access.',
  sharedCapabilities: [
    'Sales, inventory, product units, purchasing and supplier records',
    'Customer records, receivables, payables, expenses and cash accounts',
    'Accounting, transaction records, business reports, branches and staff permissions',
    'Optional CRM, Planner and Team Messaging tools',
    'A shared platform structure for businesses that use more than one industry module',
  ],
  industryModules: {
    'Retail and wholesale': 'Product catalog, stock, purchasing, sales, customer balances and business reports.',
    'Hardware and building supplies': 'Product inventory with varied units, purchasing, counter sales, customer balances and branch operations.',
    Restaurants: 'Menu items, order workflows, service operations, stock and daily financial visibility.',
    Bars: 'A separately assignable Bar module for menu and order workflows, with its own feature access.',
    'Rental services': 'Rental items, availability, reservations, bookings, checkout, returns, deposits, rental receivables and supplier sourcing workflows.',
    'Salons and spas': 'Appointments and walk-ins, service teams, chair scheduling and stylist or service commissions.',
    Clinics: 'Patient workflows, appointments and prescriptions, subject to assigned Clinic access.',
    Pharmacies: 'Prescription fulfilment and pharmacy workflows. When a business enables both Clinic and Pharmacy, prescriptions can flow to Pharmacy for fulfilment; pharmacy staff should only see the prescription information needed for that workflow.',
    'Property management': 'Properties, units, tenants, agreements, rent periods, collections, deposits and arrears.',
    'Fuel operations': 'Fuel-station operational workflows and related business reporting, subject to the configured feature set.',
  },
  commercialBoundaries: [
    'Plans and module access are configured for each business; never assume every module is included.',
    'A business can ask JibuSales Admin to discuss plan fit, setup, integrations or current pricing.',
    'Do not claim a capability, integration, performance result, customer story or price unless it appears in this guide or the public website.',
  ],
}

export const publicPlanPricing = {
  monthlyStartingUgx: 125000,
  annualStartingUgx: 1500000,
  includedBranches: 2,
}

export function buildPublicPricingContext(rateQuote) {
  const usdPerUgx = Number(rateQuote?.rates?.USD)
  const hasRate = Number.isFinite(usdPerUgx) && usdPerUgx > 0
  return {
    currency: 'UGX',
    monthlyStartingPrice: publicPlanPricing.monthlyStartingUgx,
    annualStartingPrice: publicPlanPricing.annualStartingUgx,
    includedBranches: publicPlanPricing.includedBranches,
    priceQualification: 'Starting prices only. Final pricing varies by business type, required modules/features and setup; it may be higher.',
    usdReferenceEstimate: hasRate ? {
      monthly: Math.round(publicPlanPricing.monthlyStartingUgx * usdPerUgx),
      annual: Math.round(publicPlanPricing.annualStartingUgx * usdPerUgx),
      usdPerUgx,
      rateDate: rateQuote.rateDate || null,
      freshness: rateQuote.cacheStatus || 'fresh',
    } : null,
  }
}

export function shouldResearchPublicQuestion(question) {
  return /\b(research|real[- ]world|latest|current|today|recent|market|industry data|industry trend|industry benchmark|benchmark|statistics|statistic|data analyst|evidence|source|trend|competitor|competition|compare|economic|inflation|exchange rate|best practice)\b/i.test(String(question || ''))
}

const financialReportFields = ['revenue', 'costOfGoodsSold', 'operatingExpenses', 'cashSales', 'creditSales', 'collections']
const cleanReportText = (value, limit) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) : ''

export function normalizePublicFinancialReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const figures = Object.fromEntries(financialReportFields.map(field => {
    const amount = value[field]
    return [field, typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= 1e15 ? amount : null]
  }))
  const additionalFigures = Array.isArray(value.additionalFigures) ? value.additionalFigures.slice(0, 15).flatMap(item => {
    const label = cleanReportText(item?.label, 80)
    const amount = item?.amount
    return label && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= 1e15
      ? [{ label, amount }]
      : []
  }) : []
  if (!financialReportFields.some(field => figures[field] !== null) && !additionalFigures.length) return null
  const currency = cleanReportText(value.currency, 10).toUpperCase()
  return {
    title: cleanReportText(value.title, 100) || 'Business financial summary',
    period: cleanReportText(value.period, 80) || 'Period not specified',
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'UGX',
    ...figures,
    additionalFigures,
    assumptions: Array.isArray(value.assumptions) ? value.assumptions.slice(0, 8).map(item => cleanReportText(item, 240)).filter(Boolean) : [],
  }
}

export const publicAssistantSkills = 'Discovery: understand business type, workflow and desired outcome; ask one focused question at a time. Industry fit: connect stated needs to the closest documented JibuSales workflows, and name only relevant modules. Workflow guidance: give short practical steps and distinguish confirmed product behavior from details that need confirmation. Business value: explain benefits without promising savings, revenue, compliance or specific results. Concern handling: acknowledge, answer directly and offer a useful next step without pressure or false urgency. Demo handoff: offer the demo action when useful; a demo is only booked after form submission. Be attentive, calm and warm without pretending to be human. Reflect visitor concerns, remember their stated goal, avoid canned greetings and repeated questions, and use their name naturally but not in every reply.'
