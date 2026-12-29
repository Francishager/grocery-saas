import { appNotify, appConfirm } from '@/lib/appFeedback'
import { apiFetch } from '../../lib/api'
import React, { useState, useEffect } from 'react'
import { usePagination } from '@/hooks/usePagination'
import { Pagination } from '@/components/Pagination'
import { applyFeatureBranchSelection, buildFeatureEntitlementTree, isStandaloneFeatureBranch, FeatureEntitlementTree } from '@/components/FeatureEntitlementTree'
import { currencyOptions } from '@/components/Constants/currency-codes'
import { CreditCard, Plus, Edit, Trash2, Loader2, RefreshCw, Save, X, LayoutDashboard, ShoppingCart, Package, Users, Building2, DollarSign, FileText, Briefcase, BarChart3, Clock, Wrench, GitBranch, MessageSquare, Settings, ClipboardList, UtensilsCrossed } from 'lucide-react'

interface PlanFeatureRow {
  featureId: string
  planId: string
  enabled: boolean
  feature: { id: string; name: string; displayName?: string }
}

interface Plan {
  id: string; name: string; slug: string; price: number; currency: string; billingCycle: string
  features: string[]; maxUsers: number; maxProducts: number; maxBranches: number; maxCustomers: number; maxSuppliers: number; maxTransactionAccounts?: number
  maxTransactionsPerMonth?: number; transactionTopUpUnitSize?: number; transactionTopUpUnitPrice?: number
  isDefault: boolean; _count?: { tenants: number }
  installmentOptions?: { enabled?: boolean; minInstallmentAmount?: number } | null
  planFeatures?: PlanFeatureRow[]
}

interface Feature {
  id: string; name: string; displayName?: string; category?: string; module?: string; isActive?: boolean
}

const MODULES = [
  {
    id: 'dashboard', name: 'Dashboard', features: [
      { name: 'dashboard', displayName: 'Dashboard' },
      { name: 'dashboard.analytics', displayName: 'Analytics Widgets' },
    ]
  },
  {
    id: 'sales', name: 'Sales Management', features: [
      { name: 'sales', displayName: 'Sales / POS' },
      { name: 'sales.pos', displayName: 'POS' },
      { name: 'sales.quotes', displayName: 'Quotes' },
      { name: 'sales.returns', displayName: 'Returns & Refunds' },
      { name: 'sales.discounts', displayName: 'Discounts' },
      { name: 'sales.suspended', displayName: 'Suspended Sales' },
    ]
  },
  {
    id: 'inventory', name: 'Inventory Management', features: [
      { name: 'inventory', displayName: 'Inventory Management' },
      { name: 'inventory.products', displayName: 'Products' },
      { name: 'inventory.services', displayName: 'Services' },
      { name: 'inventory.categories', displayName: 'Categories' },
      { name: 'inventory.brands', displayName: 'Brands' },
      { name: 'inventory.adjustments', displayName: 'Stock Adjustments' },
      { name: 'inventory.transfers', displayName: 'Stock Transfers' },
      { name: 'inventory.storehouse', displayName: 'Storehouse & Internal Stock Transfers' },
      { name: 'inventory.counts', displayName: 'Stock Counts' },
      { name: 'inventory.multi_unit', displayName: 'Multi Units of Measure' },
      { name: 'inventory.batch_numbers', displayName: 'Batch Numbers' },
      { name: 'inventory.expiry_tracking', displayName: 'Expiry Tracking' },
      { name: 'inventory.barcode_printing', displayName: 'Barcode Printing' },
      { name: 'fuel_station.lubricants', displayName: 'Lubricants & Dry Stock' },
      { name: 'fuel_station.convenience', displayName: 'Convenience Shop' },
    ]
  },
  {
    id: 'customers', name: 'Customer Management', features: [
      { name: 'customers', displayName: 'Customer Management' },
      { name: 'customers.credit_limits', displayName: 'Customer Credit Limits' },
      { name: 'customers.groups', displayName: 'Customer Groups' },
      { name: 'customers.loyalty', displayName: 'Loyalty Program' },
      { name: 'customers.wallet', displayName: 'Customer Wallet' },
      { name: 'customers.statements', displayName: 'Customer Statements' },
      { name: 'fuel_station.fuel_cards', displayName: 'Fuel Cards' },
      { name: 'fuel_station.credit_accounts', displayName: 'Credit Accounts' },
    ]
  },
  {
    id: 'suppliers', name: 'Supplier Management', features: [
      { name: 'suppliers', displayName: 'Supplier Management' },
      { name: 'suppliers.purchase_orders', displayName: 'Purchase Orders' },
      { name: 'suppliers.grn', displayName: 'Goods Received Notes' },
      { name: 'suppliers.statements', displayName: 'Supplier Statements' },
    ]
  },
  {
    id: 'procurement', name: 'Procurement Network', features: [
      { name: 'procurement.buyer', displayName: 'Procurement · Buyer' },
      { name: 'procurement.seller', displayName: 'Supplier Marketplace · Seller' },
    ]
  },
  {
    id: 'financial', name: 'Financial Management', features: [
      { name: 'expenses', displayName: 'Expense Tracking' },
      { name: 'financial.income', displayName: 'Income Tracking' },
      { name: 'financial.cashbook', displayName: 'Cashbook' },
      { name: 'financial.bank_accounts', displayName: 'Bank Accounts' },
      { name: 'financial.petty_cash', displayName: 'Petty Cash' },
    ]
  },
  {
    id: 'receivables', name: 'Receivables', features: [
      { name: 'receivables', displayName: 'Receivables' },
      { name: 'receivables.payments', displayName: 'Customer Payments' },
      { name: 'receivables.aging', displayName: 'Aging Report' },
    ]
  },
  {
    id: 'payables', name: 'Payables', features: [
      { name: 'payables', displayName: 'Payables' },
      { name: 'payables.payments', displayName: 'Supplier Payments' },
      { name: 'payables.aging', displayName: 'Payables Aging' },
    ]
  },
  {
    id: 'accounting', name: 'Accounting', features: [
      { name: 'accounting', displayName: 'Accounting' },
      { name: 'accounting.chart_of_accounts', displayName: 'Chart of Accounts' },
      { name: 'accounting.journal_entries', displayName: 'Journal Entries' },
      { name: 'accounting.general_ledger', displayName: 'General Ledger' },
      { name: 'accounting.trial_balance', displayName: 'Trial Balance' },
      { name: 'accounting.profit_loss', displayName: 'Profit & Loss' },
      { name: 'accounting.balance_sheet', displayName: 'Balance Sheet' },
    ]
  },
  {
    id: 'reports', name: 'Reports & Insights', features: [
      { name: 'reports', displayName: 'Reports' },
      { name: 'reports.sales', displayName: 'Sales Reports' },
      { name: 'reports.inventory', displayName: 'Inventory Reports' },
      { name: 'reports.customers', displayName: 'Customer Reports' },
      { name: 'reports.suppliers', displayName: 'Supplier Reports' },
      { name: 'reports.financial', displayName: 'Financial Reports' },
      { name: 'reports.audit', displayName: 'Audit Reports' },
      { name: 'reports.services', displayName: 'Service Reports' },
      { name: 'reports.rentals', displayName: 'Rental Reports' },
      { name: 'reports.performance', displayName: 'Performance Reports' },
    ]
  },
  {
    id: 'hr', name: 'HR Management', features: [
      { name: 'hr', displayName: 'HR Management' },
      { name: 'hr.employees', displayName: 'Employees' },
      { name: 'hr.attendance', displayName: 'Attendance' },
      { name: 'hr.payroll', displayName: 'Payroll' },
      { name: 'hr.leave', displayName: 'Leave Management' },
    ]
  },
  {
    id: 'service', name: 'Service Business', features: [
      { name: 'service', displayName: 'Service Business' },
      { name: 'service.appointments', displayName: 'Appointments' },
      { name: 'service.work_orders', displayName: 'Work Orders' },
      { name: 'service.job_cards', displayName: 'Job Cards' },
      { name: 'service.technicians', displayName: 'Technician Assignment' },
      { name: 'service.contracts', displayName: 'Service Contracts' },
      { name: 'fuel_station.car_wash', displayName: 'Car Wash Services' },
      { name: 'fuel_station.garage', displayName: 'Garage Services' },
    ]
  },
  {
    id: 'salon_spa', name: 'Salon & Spa', features: [
      { name: 'salon_spa', displayName: 'Salon & Spa Operations' },
      { name: 'salon.chair_scheduling', displayName: 'Chair Scheduling' },
      { name: 'salon.stylist_commissions', displayName: 'Stylist Commissions' },
      { name: 'salon.online_booking', displayName: 'Online Booking' },
      { name: 'salon.packages', displayName: 'Service Packages' },
      { name: 'salon.booking_reminders', displayName: 'Booking Reminders' },
      { name: 'salon.analytics', displayName: 'Salon Analytics' },
    ]
  },
  {
    id: 'financial_services', name: 'Financial Services', features: [
      { name: 'financial_services', displayName: 'Financial Services' },
      { name: 'financial_services.providers', displayName: 'Provider Directory' },
      { name: 'financial_services.commissions', displayName: 'Commission Register' },
      { name: 'financial_services.transactions', displayName: 'Customer Transaction Register' },
      { name: 'financial_services.reconciliation', displayName: 'Provider Reconciliation' },
      { name: 'financial_services.reports', displayName: 'Financial Services Reports' },
    ]
  },
  {
    id: 'multi_branch', name: 'Multi-Branch', features: [
      { name: 'multi_branch', displayName: 'Multi-Branch' },
      { name: 'multi_branch.transfers', displayName: 'Branch Transfers' },
      { name: 'multi_branch.reports', displayName: 'Branch Reports' },
    ]
  },
  {
    id: 'rentals', name: 'Rentals', features: [
      { name: 'rentals', displayName: 'Rentals (Bookings & Hire Assets)' },
    ]
  },
  { id: 'business_tools', name: 'Business Tools', features: [
    { name: 'planner', displayName: 'Planner' },
    { name: 'crm', displayName: 'Customer Relationship Management (CRM)' },
  ] },
  {
    id: 'property_management', name: 'Property Management', features: [
      { name: 'property_management.landlord', displayName: 'Landlord' },
      { name: 'property_management.agent', displayName: 'Property Agent' },
    ]
  },
  {
    id: 'bar', name: 'Bar', features: [
      { name: 'bar', displayName: 'Bar Management' },
      { name: 'bar.tables', displayName: 'Bar Floor & Tables' },
      { name: 'bar.waiters', displayName: 'Bar Servers' },
      { name: 'bar.reservations', displayName: 'Bar Reservations' },
      { name: 'bar.happy_hour', displayName: 'Bar Promotions & Happy Hour' },
      { name: 'bar.recipes', displayName: 'Bar Recipes & Pour Cost' },
      { name: 'bar.combos', displayName: 'Bar Deals & Bundles' },
      { name: 'bar.split_bills', displayName: 'Bar Split Bills' },
      { name: 'bar.delivery', displayName: 'Bar Delivery' },
      { name: 'bar.tips', displayName: 'Bar Tips' },
      { name: 'bar.reports', displayName: 'Bar Reports' },
      { name: 'restaurant.bar', displayName: 'Legacy Bar Display (existing plans)' },
    ]
  },
  {
    id: 'restaurant', name: 'Restaurant & Bar', features: [
      { name: 'restaurant', displayName: 'Restaurant Module' },
      { name: 'restaurant.tables', displayName: 'Table Management' },
      { name: 'restaurant.orders', displayName: 'Orders' },
      { name: 'restaurant.kitchen', displayName: 'Kitchen Display' },
      { name: 'restaurant.waiters', displayName: 'Waiters' },
      { name: 'restaurant.reservations', displayName: 'Reservations' },
      { name: 'restaurant.recipes', displayName: 'Recipes / Bill of Materials' },
      { name: 'restaurant.happy_hour', displayName: 'Happy Hour Pricing' },
      { name: 'restaurant.combos', displayName: 'Combo Meals' },
      { name: 'restaurant.split_bills', displayName: 'Split Bills' },
      { name: 'restaurant.merge_tables', displayName: 'Merge Tables' },
      { name: 'restaurant.delivery', displayName: 'Delivery' },
      { name: 'restaurant.tips', displayName: 'Tips' },
      { name: 'restaurant.reports', displayName: 'Restaurant Reports' },
    ]
  },
  {
    id: 'communication', name: 'Communication', features: [
      { name: 'communication', displayName: 'Communication' },
      { name: 'communication.team_messaging', displayName: 'Team Messaging' },
      { name: 'communication.sms', displayName: 'SMS Notifications' },
      { name: 'communication.email', displayName: 'Email Notifications' },
      { name: 'communication.whatsapp', displayName: 'WhatsApp Integration' },
      { name: 'communication.notifications', displayName: 'In-App Notifications' },
    ]
  },
  {
    id: 'integrations', name: 'Integrations', features: [
      { name: 'integrations', displayName: 'Integrations' },
      { name: 'integrations.mobile_money', displayName: 'Mobile Money' },
      { name: 'integrations.stripe', displayName: 'Stripe' },
      { name: 'integrations.flutterwave', displayName: 'Flutterwave' },
      { name: 'integrations.qr_payments', displayName: 'QR Payments' },
      { name: 'integrations.api_access', displayName: 'API Access' },
    ]
  },
  {
    id: 'settings', name: 'Settings', features: [
      { name: 'settings', displayName: 'Business Settings' },
      { name: 'settings.taxes', displayName: 'Taxes' },
      { name: 'settings.currencies', displayName: 'Currencies' },
      { name: 'settings.units', displayName: 'Units' },
      { name: 'settings.roles', displayName: 'Roles & Permissions' },
      { name: 'settings.users', displayName: 'Users' },
    ]
  },
  {
    id: 'audit', name: 'Audit & Security', features: [
      { name: 'audit', displayName: 'Audit Log' },
    ]
  },
  {
    id: 'fuel_station', name: 'Fuel Station', features: [
      { name: 'fuel_station', displayName: 'Fuel Station Module' },
      { name: 'fuel_station.tanks', displayName: 'Tank Management' },
      { name: 'fuel_station.pumps', displayName: 'Pump Management' },
      { name: 'fuel_station.deliveries', displayName: 'Fuel Deliveries' },
      { name: 'fuel_station.meter_readings', displayName: 'Meter Readings' },
      { name: 'fuel_station.dipstick', displayName: 'Dipstick Readings' },
      { name: 'fuel_station.tank_calibration', displayName: 'Tank Calibration' },
      { name: 'fuel_station.shift_reports', displayName: 'Shift Reports' },
      { name: 'fuel_station.pricing', displayName: 'Price Management' },
      { name: 'fuel_station.compliance', displayName: 'Environmental Compliance' },
      { name: 'fuel_station.fleet', displayName: 'Fleet & Vehicle Authorization' },
      { name: 'fuel_station.maintenance', displayName: 'Equipment Maintenance & Calibration' },
      { name: 'fuel_station.reports', displayName: 'Fuel Station Reports' },
    ]
  },
  {
    id: 'manufacturing', name: 'Manufacturing', features: [
      { name: 'manufacturing', displayName: 'Manufacturing Module' },
      { name: 'manufacturing.bom', displayName: 'Bill of Materials' },
      { name: 'manufacturing.production_orders', displayName: 'Production Orders' },
      { name: 'manufacturing.finished_goods', displayName: 'Finished Goods' },
      { name: 'manufacturing.costing', displayName: 'Production Costing' },
      { name: 'manufacturing.waste', displayName: 'Waste Tracking' },
      { name: 'manufacturing.reports', displayName: 'Production Reports' },
    ]
  },
  {
    id: 'agriculture', name: 'Agriculture', features: [
      { name: 'agriculture', displayName: 'Agriculture Module' },
      { name: 'agriculture.crop_farming', displayName: 'Crop Farming' },
      { name: 'agriculture.livestock', displayName: 'Livestock' },
      { name: 'agriculture.harvesting', displayName: 'Harvesting' },
      { name: 'agriculture.farm_inventory', displayName: 'Farm Inventory' },
      { name: 'agriculture.farm_expenses', displayName: 'Farm Expenses' },
      { name: 'agriculture.fields', displayName: 'Field Management' },
      { name: 'agriculture.harvest_reports', displayName: 'Harvest Reports' },
      { name: 'agriculture.milk_reports', displayName: 'Milk Reports' },
      { name: 'agriculture.egg_reports', displayName: 'Egg Reports' },
      { name: 'agriculture.yield_reports', displayName: 'Yield Reports' },
    ]
  },
  {
    id: 'assets', name: 'Asset & Resource Engine', features: [
      { name: 'assets', displayName: 'Asset & Resource Management' },
      { name: 'assets.restaurant_tables', displayName: 'Restaurant Tables' },
      { name: 'assets.fuel_pumps', displayName: 'Fuel Pumps' },
      { name: 'assets.fuel_tanks', displayName: 'Fuel Tanks' },
      { name: 'assets.farm_fields', displayName: 'Farm Fields' },
      { name: 'assets.machines', displayName: 'Machines' },
      { name: 'assets.vehicles', displayName: 'Vehicles' },
    ]
  },
  {
    id: 'developer', name: 'Developer & Data', features: [
      { name: 'developer', displayName: 'Developer Tools' },
      { name: 'developer.data_importer', displayName: 'Data Importer' },
      { name: 'developer.data_exporter', displayName: 'Data Exporter' },
      { name: 'developer.api_keys', displayName: 'API Keys' },
      { name: 'developer.webhooks', displayName: 'Webhooks' },
    ]
  },
  {
    id: 'referrals', name: 'Referrals', features: [
      { name: 'referrals', displayName: 'Refer & Earn' },
    ]
  },
]

const slugifyPlanName = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const emptyForm = { name: '', slug: '', price: 0, currency: 'UGX', billingCycle: 'monthly', features: '', maxUsers: 5, maxProducts: 100, maxBranches: 3, maxCustomers: 100, maxSuppliers: 50, maxTransactionAccounts: 10, maxTransactionsPerMonth: -1, transactionTopUpUnitSize: 100, transactionTopUpUnitPrice: 0, isDefault: false, installmentsEnabled: true, minInstallmentAmount: 0 }

export const PlansPage: React.FC = () => {
  const [plans, setPlans] = useState<Plan[]>([])
  const { paginatedItems: paginatedPlans, currentPage, totalPages, totalItems, goToPage, pageSize } = usePagination(plans, 10)
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [slugTouched, setSlugTouched] = useState(false)
  const [features, setFeatures] = useState<Feature[]>([])
  const [featuresLoading, setFeaturesLoading] = useState(false)
  const [featuresError, setFeaturesError] = useState('')

  const fetchPlans = async () => {
    setLoading(true)
    try { const r = await apiFetch('/api/platform/plans'); if (r.ok) setPlans(await r.json()) } catch {}
    setLoading(false)
  }

  const fetchFeatures = async () => {
    setFeaturesLoading(true)
    setFeaturesError('')
    try {
      const r = await apiFetch('/api/platform/features')
      if (r.ok) {
        const data = await r.json()
        const list = Array.isArray(data) ? data : data.features || []
        setFeatures(list)
      } else setFeaturesError('Could not load the current module and feature catalog.')
    } catch { setFeaturesError('Could not load the current module and feature catalog.') }
    setFeaturesLoading(false)
  }

  useEffect(() => { fetchPlans(); fetchFeatures() }, [])

  const openCreate = () => { setEditingId(null); setForm(emptyForm); setSlugTouched(false); setShowForm(true) }
  const openEdit = (p: Plan) => {
    setEditingId(p.id)
    setSlugTouched(true)
    const enabledFeatureNames = (p.planFeatures || [])
      .filter(pf => pf.enabled)
      .map(pf => pf.feature?.name)
      .filter(Boolean)
    setForm({ name: p.name, slug: p.slug, price: p.price, currency: p.currency, billingCycle: p.billingCycle, features: enabledFeatureNames.join(', '), maxUsers: p.maxUsers, maxProducts: p.maxProducts, maxBranches: p.maxBranches || 3, maxCustomers: p.maxCustomers || 100, maxSuppliers: p.maxSuppliers || 50, maxTransactionAccounts: p.maxTransactionAccounts ?? 10, maxTransactionsPerMonth: p.maxTransactionsPerMonth ?? -1, transactionTopUpUnitSize: p.transactionTopUpUnitSize ?? 100, transactionTopUpUnitPrice: p.transactionTopUpUnitPrice ?? 0, isDefault: p.isDefault, installmentsEnabled: p.installmentOptions?.enabled !== false, minInstallmentAmount: Number(p.installmentOptions?.minInstallmentAmount ?? 0) })
    setShowForm(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) { appNotify('Plan name is required'); return }
    const resolvedSlug = form.slug.trim() || slugifyPlanName(form.name)
    if (!resolvedSlug) { appNotify('Plan slug is required'); return }
    if (form.price < 0) { appNotify('Price cannot be negative'); return }
    if (!form.currency.trim()) { appNotify('Currency is required'); return }
    if (!form.billingCycle.trim()) { appNotify('Billing cycle is required'); return }
    if (form.maxUsers < 1) { appNotify('Max users must be at least 1'); return }
    if (form.maxProducts < 1) { appNotify('Max products must be at least 1'); return }
    if (form.maxBranches < 1) { appNotify('Max branches must be at least 1'); return }
    if (form.maxTransactionAccounts < 0) { appNotify('Max transaction accounts cannot be negative'); return }
    if (!Number.isInteger(form.maxTransactionsPerMonth) || form.maxTransactionsPerMonth < -1) { appNotify('Max transactions per month must be -1 (unlimited) or a positive integer'); return }
    if (!Number.isInteger(form.transactionTopUpUnitSize) || form.transactionTopUpUnitSize < 1) { appNotify('Top-up unit size must be a positive integer'); return }
    if (form.transactionTopUpUnitPrice < 0) { appNotify('Top-up unit price cannot be negative'); return }
    setSaving(true)
    try {
      const payload = { ...form, slug: resolvedSlug, features: form.features.split(',').map((f: string) => f.trim()).filter(Boolean), installmentOptions: { enabled: form.installmentsEnabled, minInstallmentAmount: Math.max(0, Number(form.minInstallmentAmount) || 0) } }
      delete (payload as any).installmentsEnabled
      delete (payload as any).minInstallmentAmount
      const url = editingId ? `/api/platform/plans/${editingId}` : '/api/platform/plans'
      const method = editingId ? 'PUT' : 'POST'
      const res = await apiFetch(url, { method, body: JSON.stringify(payload) })
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || d.message || 'Failed') }
      setShowForm(false); fetchPlans()
    } catch (err) { appNotify(err instanceof Error ? err.message : 'Failed') }
    setSaving(false)
  }

  const handleDelete = async (id: string) => {
    if (!(await appConfirm('Delete this plan? Tenants on this plan will need reassignment.'))) return
    try {
      const res = await apiFetch(`/api/platform/plans/${id}`, { method: 'DELETE' })
      if (res.ok) fetchPlans(); else appNotify('Failed to delete')
    } catch { appNotify('Request failed') }
  }

  const fmt = (n: number, c: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c || 'UGX', minimumFractionDigits: 0 }).format(n)

  // Build display name lookup from MODULES (for nicer labels)
  const moduleDisplayNames: Record<string, string> = {}
  const moduleGroupLabels: Record<string, string> = {}
  for (const mod of MODULES) {
    moduleGroupLabels[mod.id] = mod.name
    for (const f of mod.features) {
      moduleDisplayNames[f.name] = f.displayName
    }
  }
  moduleDisplayNames['inventory.rentals'] = 'Legacy Rental Items entitlement'
  const isLegacyFeature = (name: string) => name === 'inventory.rentals' || name === 'production' || name.startsWith('production.')
  moduleGroupLabels.legacy = 'Legacy entitlements (existing plans only)'

  // Use API features as primary source; fall back to catalog if API hasn't loaded
  const apiFeatures: Feature[] = features.map(f => ({
    id: f.id,
    name: f.name,
    displayName: isLegacyFeature(f.name) ? `Legacy · ${moduleDisplayNames[f.name] || f.displayName || f.name}` : moduleDisplayNames[f.name] || f.displayName || f.name,
    category: isLegacyFeature(f.name) ? 'legacy' : f.module || f.category || f.name.split('.')[0] || 'other',
    module: isLegacyFeature(f.name) ? 'legacy' : f.module || f.category || f.name.split('.')[0] || 'other',
    isActive: f.isActive !== false,
  }))
  const catalogFeatures: Feature[] = MODULES.flatMap(mod => mod.features.map(feature => ({
    id: feature.name,
    name: feature.name,
    displayName: feature.displayName,
    category: mod.id,
    module: mod.id,
    isActive: true,
  })))
  // Merge: API features first, then catalog features not in API
  const featureOptions = [
    ...apiFeatures,
    ...catalogFeatures.filter(cf => !apiFeatures.some(af => af.name === cf.name)),
  ]
  const selectedFeatureNames = form.features.split(',').map((f: string) => f.trim()).filter(Boolean)
  const featureLabel = (name: string) => featureOptions.find(f => f.name === name)?.displayName || name
  const featureGroups = featureOptions.reduce<Record<string, Feature[]>>((groups, feature) => {
    const category = feature.name.split('.')[0] || feature.module || feature.category || 'other'
    groups[category] = groups[category] || []
    groups[category].push(feature)
    return groups
  }, {})
  const toggleFeatureBranch = (names: string[], checked: boolean) => {
    setForm(current => {
      const selected = new Set(current.features.split(',').map((name: string) => name.trim()).filter(Boolean))
      const allowedNames = featureOptions
        .filter(feature => !isLegacyFeature(feature.name) || (editingId && selected.has(feature.name)))
        .map(feature => feature.name)
      const next = applyFeatureBranchSelection(allowedNames, selected, names, checked, { cascadeAncestors: !isStandaloneFeatureBranch(names) })
      return { ...current, features: Array.from(next).join(', ') }
    })
  }
  const toggleModule = (group: Feature[], checked: boolean) => {
    setForm(current => {
      const selected = new Set(current.features.split(',').map((name: string) => name.trim()).filter(Boolean))
      for (const feature of group) {
        const lockedLegacy = isLegacyFeature(feature.name) && (!editingId || !selected.has(feature.name))
        if (lockedLegacy) continue
        if (checked) selected.add(feature.name)
        else selected.delete(feature.name)
      }
      return { ...current, features: Array.from(selected).join(', ') }
    })
  }
  const featureTrees = Object.fromEntries(Object.entries(featureGroups).map(([category, group]) => [
    category,
    buildFeatureEntitlementTree(group.map(feature => ({
      name: feature.name,
      displayName: feature.displayName,
      enabled: selectedFeatureNames.includes(feature.name),
    }))),
  ]))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl sm:text-2xl font-bold">Plans & Pricing</h1><p className="text-gray-500">Manage subscription plans and limits</p></div>
        <div className="flex flex-wrap gap-2">
          <button onClick={fetchPlans} className="px-3 py-2 border rounded-lg hover:bg-gray-50"><RefreshCw size={18} /></button>
          <button onClick={openCreate} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"><Plus size={18} /> New Plan</button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>
      ) : plans.length === 0 ? (
        <div className="text-center py-12"><CreditCard className="w-12 h-12 text-gray-300 mx-auto mb-4" /><p className="text-gray-500">No plans yet. Create your first plan.</p></div>
      ) : (
        <>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {paginatedPlans.map(p => (
            <div key={p.id} className="bg-white rounded-lg border p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div><h3 className="text-lg font-semibold">{p.name}</h3><p className="text-sm text-gray-500">{p.slug}</p></div>
                <div className="flex gap-1">
                  <button onClick={() => openEdit(p)} className="p-1 hover:bg-gray-100 rounded"><Edit size={16} /></button>
                  <button onClick={() => handleDelete(p.id)} className="p-1 hover:bg-red-50 text-red-600 rounded"><Trash2 size={16} /></button>
                </div>
              </div>
              <div className="text-3xl font-bold">{fmt(p.price, p.currency)}<span className="text-sm font-normal text-gray-500">/{p.billingCycle}</span></div>
              <div className="flex flex-wrap gap-2">
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxUsers} users</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxProducts} products</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxBranches || 3} branches</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxCustomers || 100} customers</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxSuppliers || 50} suppliers</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{p.maxTransactionAccounts ?? 10} accounts</span>
                <span className="px-2 py-1 bg-gray-100 rounded text-xs">{(p.maxTransactionsPerMonth ?? -1) < 0 ? 'Unlimited transactions' : `${p.maxTransactionsPerMonth}/mo transactions`}</span>
                {(p.transactionTopUpUnitPrice ?? 0) > 0 && <span className="px-2 py-1 bg-gray-100 rounded text-xs">Top-up: {p.transactionTopUpUnitSize ?? 100} for {fmt(p.transactionTopUpUnitPrice, p.currency)}</span>}
              </div>
              {(() => {
                const enabledNames = (p.planFeatures || [])
                  .filter(pf => pf.enabled)
                  .map(pf => pf.feature?.name)
                  .filter(Boolean)
                return enabledNames.length > 0 ? (
                  <div className="flex flex-wrap gap-1">{enabledNames.slice(0, 8).map((f: string, i: number) => <span key={i} className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded text-xs">{featureLabel(f)}</span>)}{enabledNames.length > 8 && <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded text-xs">+{enabledNames.length - 8} more</span>}</div>
                ) : null
              })()}
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">{p._count?.tenants || 0} tenants</span>
                <span className={`px-2 py-1 rounded text-xs ${p.isDefault ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>{p.isDefault ? 'Default' : 'Custom'}</span>
              </div>
            </div>
          ))}
        </div>
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={goToPage}
        />
        </>
      )}

      {showForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-semibold">{editingId ? 'Edit Plan' : 'New Plan'}</h2><button onClick={() => setShowForm(false)} className="p-1 hover:bg-gray-100 rounded"><X size={20} /></button></div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div><label className="block text-sm font-medium mb-1">Name *</label><input required value={form.name} onChange={e => { const name = e.target.value; setForm(p => ({ ...p, name, ...(!slugTouched ? { slug: slugifyPlanName(name) } : {}) })) }} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Slug {slugTouched ? '*' : <span className="font-normal text-gray-400">(auto from name)</span>}</label><input required={slugTouched} value={form.slug} onChange={e => { setSlugTouched(true); setForm(p => ({ ...p, slug: e.target.value })) }} placeholder={slugifyPlanName(form.name) || 'auto-generated'} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Price *</label><input required type="number" step="0.01" value={form.price} onChange={e => setForm(p => ({ ...p, price: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Currency</label><select value={form.currency} onChange={e => setForm(p => ({ ...p, currency: e.target.value }))} className="w-full px-3 py-2 border rounded-lg"><option value="">Select currency...</option>{currencyOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
                <div><label className="block text-sm font-medium mb-1">Billing Cycle</label><select value={form.billingCycle} onChange={e => setForm(p => ({ ...p, billingCycle: e.target.value }))} className="w-full px-3 py-2 border rounded-lg"><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>
                <div><label className="block text-sm font-medium mb-1">Max Users</label><input type="number" value={form.maxUsers} onChange={e => setForm(p => ({ ...p, maxUsers: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Products</label><input type="number" value={form.maxProducts} onChange={e => setForm(p => ({ ...p, maxProducts: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Branches</label><input type="number" value={form.maxBranches} onChange={e => setForm(p => ({ ...p, maxBranches: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Customers</label><input type="number" value={form.maxCustomers} onChange={e => setForm(p => ({ ...p, maxCustomers: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Suppliers</label><input type="number" value={form.maxSuppliers} onChange={e => setForm(p => ({ ...p, maxSuppliers: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Transaction Accounts</label><input type="number" min="0" value={form.maxTransactionAccounts} onChange={e => setForm(p => ({ ...p, maxTransactionAccounts: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Max Transactions / 30 days <span className="font-normal text-gray-400">(-1 = unlimited)</span></label><input type="number" min="-1" value={form.maxTransactionsPerMonth} onChange={e => setForm(p => ({ ...p, maxTransactionsPerMonth: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Top-up Unit Size <span className="font-normal text-gray-400">(transactions per pack)</span></label><input type="number" min="1" value={form.transactionTopUpUnitSize} onChange={e => setForm(p => ({ ...p, transactionTopUpUnitSize: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label className="block text-sm font-medium mb-1">Top-up Unit Price <span className="font-normal text-gray-400">(0 = top-ups disabled)</span></label><input type="number" min="0" step="0.01" value={form.transactionTopUpUnitPrice} onChange={e => setForm(p => ({ ...p, transactionTopUpUnitPrice: Number(e.target.value) }))} className="w-full px-3 py-2 border rounded-lg" /></div>
                <div className="col-span-2">
                  <label className="block text-sm font-medium mb-1">Features</label>
                  <div className="max-h-60 space-y-3 overflow-y-auto rounded-lg border p-3">
                    {featuresLoading && (
                      <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin text-blue-600" /> Loading modules and features...</div>
                    )}
                    {featuresError && <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><span>{featuresError}</span><button type="button" className="shrink-0 underline" onClick={() => void fetchFeatures()}>Retry</button></div>}
                    {Object.entries(featureGroups).map(([category, group]) => (
                      <div key={category} className="space-y-2">
                        <label className="flex items-center gap-2 text-xs font-semibold uppercase text-gray-700">
                          <input type="checkbox" checked={group.every(feature => selectedFeatureNames.includes(feature.name))} onChange={event => toggleModule(group, event.target.checked)} />
                          <span>{(moduleGroupLabels[category] || category).replace(/_/g, ' ')}</span>
                          <span className="font-normal normal-case text-gray-500">{group.filter(feature => selectedFeatureNames.includes(feature.name)).length}/{group.length}</span>
                        </label>
                        <FeatureEntitlementTree
                          nodes={featureTrees[category] || []}
                          onToggle={toggleFeatureBranch}
                          canToggle={item => !(isLegacyFeature(item.name) && (!editingId || !selectedFeatureNames.includes(item.name)))}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.isDefault} onChange={e => setForm(p => ({ ...p, isDefault: e.target.checked }))} /> Default plan</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.installmentsEnabled} onChange={e => setForm(p => ({ ...p, installmentsEnabled: e.target.checked }))} /> Allow installment payments</label>
                {form.installmentsEnabled && <label className="flex items-center gap-2 text-sm">Min installment <input type="number" min="0" step="0.01" value={form.minInstallmentAmount} onChange={e => setForm(p => ({ ...p, minInstallmentAmount: Number(e.target.value) }))} className="w-28 px-2 py-1 border rounded" /> {form.currency}</label>}
              </div>
              <div className="flex gap-3">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 px-4 py-2 border rounded-lg hover:bg-gray-50">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save size={16} />} {editingId ? 'Update' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default PlansPage
