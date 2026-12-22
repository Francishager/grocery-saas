import { appConfirm } from '@/lib/appFeedback'
import { apiFetch } from '../../lib/api'
import React, { useState, useEffect } from 'react'
import { applyFeatureBranchSelection, buildFeatureEntitlementTree, isStandaloneFeatureBranch, FeatureEntitlementTree } from '@/components/FeatureEntitlementTree'
import { ToggleLeft, ToggleRight, Loader2, RefreshCw, Plus, Trash2, DollarSign, Package, ShoppingCart, Briefcase, BarChart3, Save, X, Users, Building2, CreditCard, FileText, ClipboardList, Clock, Wrench, GitBranch, MessageSquare, Settings, LayoutDashboard, UtensilsCrossed, Wine, Fuel, Factory, Sprout, Database, Code, Gift, Store, Search } from 'lucide-react'

interface Feature { id: string; name: string; displayName: string; slug: string; category: string; module: string; description: string; isActive: boolean }

const emptyFeatureForm = { name: '', displayName: '', category: 'core', module: '', description: '', isActive: true }

const MODULES = [
  {
    id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard, color: 'text-indigo-600 bg-indigo-100', features: [
      { name: 'dashboard', displayName: 'Dashboard' },
      { name: 'dashboard.analytics', displayName: 'Analytics Widgets' },
    ]
  },
  {
    id: 'sales', name: 'Sales Management', icon: ShoppingCart, color: 'text-blue-600 bg-blue-100', features: [
      { name: 'sales', displayName: 'Sales / POS' },
      { name: 'sales.pos', displayName: 'POS' },
      { name: 'sales.quotes', displayName: 'Quotes' },
      { name: 'sales.returns', displayName: 'Returns & Refunds' },
      { name: 'sales.discounts', displayName: 'Discounts' },
      { name: 'sales.suspended', displayName: 'Suspended Sales' },
    ]
  },
  {
    id: 'inventory', name: 'Inventory Management', icon: Package, color: 'text-orange-600 bg-orange-100', features: [
      { name: 'inventory', displayName: 'Inventory Management' },
      { name: 'inventory.products', displayName: 'Products' },
      { name: 'inventory.services', displayName: 'Services' },
      { name: 'inventory.rentals', displayName: 'Legacy Rental Items entitlement' },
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
      { name: 'inventory.size_field', displayName: 'Size Field' },
      { name: 'inventory.brand_field', displayName: 'Brand Field' },
      { name: 'inventory.design_field', displayName: 'Design Field' },
      { name: 'inventory.batch_number_field', displayName: 'Batch Number Field' },
      { name: 'inventory.expiry_date_field', displayName: 'Expiry Date Field' },
    ]
  },
  {
    id: 'customers', name: 'Customer Management', icon: Users, color: 'text-teal-600 bg-teal-100', features: [
      { name: 'customers', displayName: 'Customer Management' },
      { name: 'customers.credit_limits', displayName: 'Customer Credit Limits' },
      { name: 'customers.groups', displayName: 'Customer Groups' },
      { name: 'customers.loyalty', displayName: 'Loyalty Program' },
      { name: 'customers.wallet', displayName: 'Customer Wallet' },
      { name: 'customers.statements', displayName: 'Customer Statements' },
      { name: 'customers.email_marketing', displayName: 'Email Marketing' },
    ]
  },
  {
    id: 'suppliers', name: 'Supplier Management', icon: Building2, color: 'text-amber-600 bg-amber-100', features: [
      { name: 'suppliers', displayName: 'Supplier Management' },
      { name: 'suppliers.purchase_orders', displayName: 'Purchase Orders' },
      { name: 'suppliers.grn', displayName: 'Goods Received Notes' },
      { name: 'suppliers.statements', displayName: 'Supplier Statements' },
    ]
  },
  {
    id: 'procurement', name: 'Procurement Network', icon: Store, color: 'text-teal-700 bg-teal-100', features: [
      { name: 'procurement.buyer', displayName: 'Procurement · Buyer' },
      { name: 'procurement.seller', displayName: 'Supplier Marketplace · Seller' },
    ]
  },
  {
    id: 'financial', name: 'Financial Management', icon: DollarSign, color: 'text-green-600 bg-green-100', features: [
      { name: 'expenses', displayName: 'Expense Tracking' },
      { name: 'financial.income', displayName: 'Income Tracking' },
      { name: 'financial.cashbook', displayName: 'Cashbook' },
      { name: 'financial.bank_accounts', displayName: 'Bank Accounts' },
      { name: 'financial.petty_cash', displayName: 'Petty Cash' },
    ]
  },
  {
    id: 'receivables', name: 'Receivables', icon: CreditCard, color: 'text-cyan-600 bg-cyan-100', features: [
      { name: 'receivables', displayName: 'Receivables' },
      { name: 'receivables.payments', displayName: 'Customer Payments' },
      { name: 'receivables.aging', displayName: 'Aging Report' },
    ]
  },
  {
    id: 'payables', name: 'Payables', icon: FileText, color: 'text-rose-600 bg-rose-100', features: [
      { name: 'payables', displayName: 'Payables' },
      { name: 'payables.payments', displayName: 'Supplier Payments' },
      { name: 'payables.aging', displayName: 'Payables Aging' },
    ]
  },
  {
    id: 'accounting', name: 'Accounting', icon: Briefcase, color: 'text-purple-600 bg-purple-100', features: [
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
    id: 'reports', name: 'Reports & Insights', icon: BarChart3, color: 'text-sky-600 bg-sky-100', features: [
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
    id: 'hr', name: 'HR Management', icon: Users, color: 'text-pink-600 bg-pink-100', features: [
      { name: 'hr', displayName: 'HR Management' },
      { name: 'hr.employees', displayName: 'Employees' },
      { name: 'hr.attendance', displayName: 'Attendance' },
      { name: 'hr.payroll', displayName: 'Payroll' },
      { name: 'hr.leave', displayName: 'Leave Management' },
    ]
  },
  {
    id: 'service', name: 'Service Business', icon: Wrench, color: 'text-yellow-600 bg-yellow-100', features: [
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
    id: 'salon_spa', name: 'Salon & Spa', icon: Clock, color: 'text-pink-600 bg-pink-100', features: [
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
    id: 'financial_services', name: 'Financial Services', icon: ClipboardList, color: 'text-emerald-700 bg-emerald-100', features: [
      { name: 'financial_services', displayName: 'Financial Services' },
      { name: 'financial_services.providers', displayName: 'Provider Directory' },
      { name: 'financial_services.commissions', displayName: 'Commission Register' },
      { name: 'financial_services.transactions', displayName: 'Customer Transaction Register' },
      { name: 'financial_services.customers', displayName: 'Customer Wallets' },
      { name: 'financial_services.reconciliation', displayName: 'Provider Reconciliation' },
      { name: 'financial_services.reports', displayName: 'Financial Services Reports' },
      { name: 'financial_services.float_accounts', displayName: 'Float Accounts' },
      { name: 'financial_services.live', displayName: 'Live Provider Execution' },
      { name: 'financial_services.reversals', displayName: 'Transaction Reversal' },
      { name: 'financial_services.limits', displayName: 'Transaction & Float Limits' },
      { name: 'financial_services.day_close', displayName: 'End-of-Day Closing' },
      { name: 'financial_services.statements', displayName: 'Float Statements' },
      { name: 'financial_services.settlements', displayName: 'Commission Settlement' },
      { name: 'financial_services.notifications', displayName: 'Agent Notifications' },
    ]
  },
  {
    id: 'clinic_management', name: 'Clinic Management', icon: ClipboardList, color: 'text-emerald-700 bg-emerald-100', features: [
      { name: 'clinic_management', displayName: 'Clinic Management' },
    ]
  },
  {
    id: 'pharmacy_management', name: 'Pharmacy Management', icon: Package, color: 'text-cyan-700 bg-cyan-100', features: [
      { name: 'pharmacy_management', displayName: 'Pharmacy Management' },
    ]
  },
  {
    id: 'multi_branch', name: 'Multi-Branch', icon: GitBranch, color: 'text-lime-600 bg-lime-100', features: [
      { name: 'multi_branch', displayName: 'Multi-Branch' },
      { name: 'multi_branch.transfers', displayName: 'Branch Transfers' },
      { name: 'multi_branch.reports', displayName: 'Branch Reports' },
    ]
  },
  {
    id: 'rentals', name: 'Rentals', icon: Clock, color: 'text-violet-600 bg-violet-100', features: [
      { name: 'rentals', displayName: 'Rentals (Bookings & Hire Assets)' },
    ]
  },
  { id: 'business_tools', name: 'Business Tools', icon: Clock, color: 'text-sky-700 bg-sky-100', features: [
    { name: 'planner', displayName: 'Planner' },
    { name: 'crm', displayName: 'Customer Relationship Management (CRM)' },
  ] },
  {
    id: 'property_management', name: 'Property Management', icon: Building2, color: 'text-emerald-700 bg-emerald-100', features: [
      { name: 'property_management.landlord', displayName: 'Landlord' },
      { name: 'property_management.agent', displayName: 'Property Agent' },
    ]
  },
  {
    id: 'bar', name: 'Bar', icon: Wine, color: 'text-rose-700 bg-rose-100', features: [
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
    id: 'restaurant', name: 'Restaurant & Bar', icon: UtensilsCrossed, color: 'text-orange-600 bg-orange-100', features: [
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
    id: 'communication', name: 'Communication', icon: MessageSquare, color: 'text-blue-400 bg-blue-50', features: [
      { name: 'communication', displayName: 'Communication' },
      { name: 'communication.team_messaging', displayName: 'Team Messaging' },
      { name: 'communication.sms', displayName: 'SMS Notifications' },
      { name: 'communication.email', displayName: 'Email Notifications' },
      { name: 'communication.whatsapp', displayName: 'WhatsApp Integration' },
      { name: 'communication.notifications', displayName: 'In-App Notifications' },
    ]
  },
  {
    id: 'integrations', name: 'Integrations', icon: CreditCard, color: 'text-emerald-600 bg-emerald-100', features: [
      { name: 'integrations', displayName: 'Integrations' },
      { name: 'integrations.mobile_money', displayName: 'Mobile Money' },
      { name: 'integrations.stripe', displayName: 'Stripe' },
      { name: 'integrations.flutterwave', displayName: 'Flutterwave' },
      { name: 'integrations.qr_payments', displayName: 'QR Payments' },
      { name: 'integrations.api_access', displayName: 'API Access' },
    ]
  },
  {
    id: 'settings', name: 'Settings', icon: Settings, color: 'text-slate-600 bg-slate-200', features: [
      { name: 'settings', displayName: 'Business Settings' },
      { name: 'settings.taxes', displayName: 'Taxes' },
      { name: 'settings.currencies', displayName: 'Currencies' },
      { name: 'settings.units', displayName: 'Units' },
      { name: 'settings.roles', displayName: 'Roles & Permissions' },
      { name: 'settings.users', displayName: 'Users' },
    ]
  },
  {
    id: 'audit', name: 'Audit & Security', icon: ClipboardList, color: 'text-red-600 bg-red-100', features: [
      { name: 'audit', displayName: 'Audit Log' },
    ]
  },
  {
    id: 'fuel_station', name: 'Fuel Station', icon: Fuel, color: 'text-yellow-700 bg-yellow-100', features: [
      { name: 'fuel_station', displayName: 'Fuel Station Module' },
      { name: 'fuel_station.tanks', displayName: 'Tank Management' },
      { name: 'fuel_station.pumps', displayName: 'Pump Management' },
      { name: 'fuel_station.deliveries', displayName: 'Fuel Deliveries' },
      { name: 'fuel_station.meter_readings', displayName: 'Meter Readings' },
      { name: 'fuel_station.dipstick', displayName: 'Dipstick Readings' },
      { name: 'fuel_station.tank_calibration', displayName: 'Tank Calibration' },
      { name: 'fuel_station.shift_reports', displayName: 'Shift Reports' },
      { name: 'fuel_station.pricing', displayName: 'Price Management' },
      { name: 'fuel_station.fuel_cards', displayName: 'Fuel Cards' },
      { name: 'fuel_station.credit_accounts', displayName: 'Fuel Credit Accounts' },
      { name: 'fuel_station.lubricants', displayName: 'Lubricants & Dry Stock' },
      { name: 'fuel_station.convenience', displayName: 'Convenience Shop' },
      { name: 'fuel_station.compliance', displayName: 'Environmental Compliance' },
      { name: 'fuel_station.fleet', displayName: 'Fleet & Vehicle Authorization' },
      { name: 'fuel_station.maintenance', displayName: 'Equipment Maintenance & Calibration' },
      { name: 'fuel_station.reports', displayName: 'Fuel Station Reports' },
    ]
  },
  {
    id: 'manufacturing', name: 'Manufacturing', icon: Factory, color: 'text-stone-600 bg-stone-100', features: [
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
    id: 'agriculture', name: 'Agriculture', icon: Sprout, color: 'text-green-700 bg-green-100', features: [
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
    id: 'assets', name: 'Asset & Resource Engine', icon: Database, color: 'text-cyan-700 bg-cyan-100', features: [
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
    id: 'developer', name: 'Developer & Data', icon: Code, color: 'text-slate-700 bg-slate-100', features: [
      { name: 'developer', displayName: 'Developer Tools' },
      { name: 'developer.data_importer', displayName: 'Data Importer' },
      { name: 'developer.data_exporter', displayName: 'Data Exporter' },
      { name: 'developer.api_keys', displayName: 'API Keys' },
      { name: 'developer.webhooks', displayName: 'Webhooks' },
    ]
  },
  {
    id: 'referrals', name: 'Referrals', icon: Gift, color: 'text-emerald-700 bg-emerald-100', features: [
      { name: 'referrals', displayName: 'Refer & Earn' },
    ]
  },
]

const FEATURE_SECTIONS = [
  { id: 'business-operations', title: 'Business Operations', description: 'Core selling, inventory, customer, supplier, branch and financial workflows.', modules: ['dashboard', 'sales', 'inventory', 'customers', 'suppliers', 'procurement', 'financial', 'receivables', 'payables', 'accounting', 'reports', 'multi_branch'] },
  { id: 'industry-modules', title: 'Industry Modules', description: 'Specialized workflows for healthcare, bar, property, salon, service, hospitality, fuel, manufacturing and agriculture businesses.', modules: ['clinic_management', 'pharmacy_management', 'bar', 'restaurant', 'salon_spa', 'service', 'rentals', 'property_management', 'fuel_station', 'manufacturing', 'agriculture', 'assets', 'financial_services'] },
  { id: 'people-platform', title: 'People & Platform', description: 'Workforce, communication, planning, customer relationships, administration, security and developer tools.', modules: ['hr', 'business_tools', 'communication', 'integrations', 'settings', 'audit', 'developer', 'referrals'] },
]

interface TenantListItem { id: string; name: string; planId: string; plan: { name: string } }
interface TenantFeatureAccess { [key: string]: { enabled: boolean; source: string } }

export const FeaturesPage: React.FC = () => {
  const [features, setFeatures] = useState<Feature[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [showFeatureForm, setShowFeatureForm] = useState(false)
  const [featureForm, setFeatureForm] = useState(emptyFeatureForm)

  // Tenant override state
  const [tenants, setTenants] = useState<TenantListItem[]>([])
  const [selectedTenant, setSelectedTenant] = useState<string>('')
  const [tenantFeatureAccess, setTenantFeatureAccess] = useState<TenantFeatureAccess>({})
  const [tenantLoading, setTenantLoading] = useState(false)
  const [featureSearch, setFeatureSearch] = useState('')

  const fetchData = async () => {
    setLoading(true)
    try {
      const fRes = await apiFetch('/api/platform/features')
      if (fRes.ok) setFeatures(await fRes.json())
    } catch {}
    setLoading(false)
  }

  const fetchTenants = async () => {
    try {
      const res = await apiFetch('/api/platform/tenants/list')
      if (res.ok) {
        const data = await res.json()
        setTenants(data)
        if (data.length && !selectedTenant) setSelectedTenant(data[0].id)
      }
    } catch {}
  }

  const fetchTenantFeatures = async (tenantId: string) => {
    if (!tenantId) return
    setTenantLoading(true)
    try {
      const res = await apiFetch(`/api/platform/tenant/${tenantId}/features`)
      if (res.ok) {
        const data = await res.json()
        setTenantFeatureAccess(data.features || {})
      }
    } catch {}
    setTenantLoading(false)
  }

  useEffect(() => { fetchData() }, [])
  useEffect(() => { fetchTenants() }, [])
  useEffect(() => { if (selectedTenant) fetchTenantFeatures(selectedTenant) }, [selectedTenant])

  const toFeatureName = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')

  const handleTenantToggleBranch = async (names: string[], enabled: boolean) => {
    if (!selectedTenant) { setError('Select a tenant first'); return }
    setSaving(true); setError('')
    try {
      const allCatalogItems = MODULES.flatMap(module => module.features.map(feature => ({ ...feature, module })))
      const allNames = [...new Set([...features.map(feature => feature.name), ...allCatalogItems.map(feature => feature.name)])]
      const selectedNow = allNames.filter(name => getTenantFeatureState(name) === 'enabled')
      const selectedNext = applyFeatureBranchSelection(allNames, selectedNow, names, enabled, { cascadeAncestors: !isStandaloneFeatureBranch(names) })
      const changedNames = allNames.filter(name => selectedNext.has(name) !== selectedNow.includes(name))
      if (!changedNames.length) { setSaving(false); return }
      const catalogItems = changedNames.map(name => {
        const module = MODULES.find(item => item.features.some(feature => feature.name === name))
        const feature = module?.features.find(item => item.name === name)
        return { name, displayName: feature?.displayName || features.find(item => item.name === name)?.displayName || name, module }
      })
      for (const item of catalogItems) {
        if (features.some(feature => feature.name === item.name)) continue
        const createRes = await apiFetch('/api/platform/features', {
          method: 'POST',
          body: JSON.stringify({ name: item.name, displayName: item.displayName, category: item.module?.id || item.name.split('.')[0] || 'other', module: item.module?.id || item.name.split('.')[0] || 'other', description: item.displayName, isActive: true, slug: item.name })
        })
        if (!createRes.ok) {
          const error = await createRes.json().catch(() => ({}))
          throw new Error(error.error || error.message || `Could not create feature ${item.displayName}`)
        }
      }
      const res = await apiFetch(`/api/platform/tenant/${selectedTenant}/features`, {
        method: 'POST',
        body: JSON.stringify({ features: changedNames.map(name => ({ name, enabled: selectedNext.has(name) })) })
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to update tenant feature') }
      await fetchData()
      await fetchTenantFeatures(selectedTenant)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    }
    setSaving(false)
  }

  const handleSeedFeatures = async () => {
    if (!(await appConfirm('Create all jibuSales module features?'))) return
    setSaving(true)
    for (const mod of MODULES) {
      for (const f of mod.features) {
        if (!features.find(ef => ef.name === f.name)) {
          await apiFetch('/api/platform/features', { method: 'POST', body: JSON.stringify({ name: f.name, displayName: f.displayName, category: mod.id, module: mod.id, description: f.displayName, isActive: true, slug: f.name }) })
        }
      }
    }
    await fetchData(); setSaving(false)
  }

  const handleCreateFeature = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      const displayName = featureForm.displayName.trim()
      const name = toFeatureName(featureForm.name || displayName)
      if (!name || !displayName) throw new Error('Feature name and display name are required')
      const res = await apiFetch('/api/platform/features', {
        method: 'POST',
        body: JSON.stringify({
          name,
          displayName,
          category: featureForm.category.trim() || 'core',
          module: featureForm.module.trim() || name.split('.')[0] || 'core',
          description: featureForm.description.trim() || displayName,
          isActive: featureForm.isActive,
        }),
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || e.message || 'Failed to create feature') }
      setFeatureForm(emptyFeatureForm)
      setShowFeatureForm(false)
      await fetchData()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    }
    setSaving(false)
  }

  const handleDeleteFeature = async (id: string) => {
    if (!(await appConfirm('Delete this feature?'))) return
    try { const res = await apiFetch(`/api/platform/features/${id}`, { method: 'DELETE' }); if (res.ok) fetchData() } catch {}
  }

  const getTenantFeatureState = (featureName: string): 'enabled' | 'disabled' | 'default' => {
    const access = tenantFeatureAccess[featureName]
    if (!access) return 'default'
    if (access.source === 'override') return access.enabled ? 'enabled' : 'disabled'
    return access.enabled ? 'enabled' : 'default'
  }

  const searchTerm = featureSearch.trim().toLowerCase()
  const featureSections = FEATURE_SECTIONS.map(section => ({
    ...section,
    moduleItems: section.modules.flatMap(moduleId => {
      const mod = MODULES.find(module => module.id === moduleId)
      if (!mod) return []
      const moduleMatches = !searchTerm || mod.name.toLowerCase().includes(searchTerm)
      const matchingFeatures = mod.features.filter(feature => moduleMatches || `${feature.displayName} ${feature.name}`.toLowerCase().includes(searchTerm))
      return matchingFeatures.length ? [{ ...mod, features: matchingFeatures }] : []
    }),
  })).filter(section => section.moduleItems.length > 0)
  const ungroupedFeatures = features
    .filter(feature => !MODULES.some(module => module.features.some(item => item.name === feature.name)))
    .filter(feature => !searchTerm || `${feature.displayName} ${feature.name} ${feature.category}`.toLowerCase().includes(searchTerm))
    .sort((a, b) => `${a.category}:${a.displayName || a.name}`.localeCompare(`${b.category}:${b.displayName || b.name}`))
  const displayFeatureName = (feature: Feature) => {
    if (feature.name === 'inventory.rentals') return 'Legacy rental entitlement · existing plans only'
    if (feature.name === 'production' || feature.name.startsWith('production.')) return `Legacy production engine · ${feature.displayName || feature.name}`
    return feature.displayName || feature.name
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl sm:text-2xl font-bold text-white">Features</h1><p className="text-slate-400">Manage feature catalog & tenant overrides — plan features are assigned in Plans & Pricing</p></div>
        <div className="flex flex-wrap gap-2">
          <button onClick={fetchData} className="px-3 py-2 border border-slate-700 text-slate-300 rounded-lg hover:bg-slate-800"><RefreshCw size={18} /></button>
          <button onClick={() => setShowFeatureForm(true)} disabled={saving} className="px-4 py-2 bg-slate-700 text-white rounded-lg hover:bg-slate-600 flex items-center gap-2 disabled:opacity-50">
            <Plus size={18} /> New Feature
          </button>
          <button onClick={handleSeedFeatures} disabled={saving} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2 disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus size={18} />} Seed All Modules
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-900/40 border border-red-700 text-red-200 rounded-lg px-4 py-2 text-sm flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-red-300 hover:text-white">×</button>
        </div>
      )}

      {/* === TENANT OVERRIDES === */}
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="text-sm font-medium text-slate-300">Customize features for tenant:</label>
          <select value={selectedTenant} onChange={e => setSelectedTenant(e.target.value)} className="px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg text-sm min-w-0 w-full sm:w-auto sm:min-w-[200px]">
            {tenants.map(t => <option key={t.id} value={t.id}>{t.name} ({t.plan?.name || 'No Plan'})</option>)}
          </select>
          {selectedTenant && (
            <span className="text-xs text-slate-400">
              Green = enabled (override or plan), Red = explicitly disabled (override), Gray = not in plan
            </span>
          )}
        </div>
        <label className="relative mt-4 block max-w-xl">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input value={featureSearch} onChange={event => setFeatureSearch(event.target.value)} placeholder="Find a module or feature" className="w-full rounded-md border border-slate-700 bg-slate-800 py-2 pl-9 pr-3 text-sm text-white placeholder:text-slate-500" />
        </label>
      </div>

      {tenantLoading ? (
        <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>
      ) : selectedTenant ? (
        <div className="space-y-4">
          {featureSections.map(section => <section key={section.id} className="space-y-3">
            <div><h2 className="text-lg font-semibold text-white">{section.title}</h2><p className="text-sm text-slate-400">{section.description}</p></div>
            <div className="space-y-4">{section.moduleItems.map(mod => {
            const ModIcon = mod.icon
            const featureTree = buildFeatureEntitlementTree(mod.features.map(feature => {
              const state = getTenantFeatureState(feature.name)
              return {
                name: feature.name,
                displayName: feature.displayName,
                enabled: state === 'enabled',
                source: state === 'enabled' || state === 'disabled' ? 'override' : undefined,
              }
            }))
            return (
              <div key={mod.id} className="bg-slate-900 rounded-lg border border-slate-800 overflow-hidden">
                <div className="p-4 border-b border-slate-800 flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${mod.color}`}><ModIcon className="w-5 h-5" /></div>
                  <div><h2 className="font-semibold text-white">{mod.name}</h2><p className="text-xs text-slate-400">{mod.features.length} features</p></div>
                </div>
                <div className="p-4">
                  <FeatureEntitlementTree
                    nodes={featureTree}
                    onToggle={handleTenantToggleBranch}
                    disabled={saving}
                    getClassName={item => item.source === 'override' ? 'border-blue-500/40 bg-slate-700 text-slate-200' : 'border-slate-700 bg-slate-800 text-slate-200'}
                  />
                </div>
              </div>
            )
            })}</div>
          </section>)}

          {ungroupedFeatures.length > 0 && (
            <div className="bg-slate-900 rounded-lg border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800"><h2 className="font-semibold text-white">Other &amp; Legacy Features</h2><p className="mt-1 text-xs text-slate-400">Older feature keys remain visible for existing tenant assignments; new production access is managed under Manufacturing.</p></div>
              <div className="divide-y divide-slate-800">
                {ungroupedFeatures.map(f => {
                  const state = getTenantFeatureState(f.name)
                  const isOn = state === 'enabled'
                  const isOverride = state === 'enabled' || state === 'disabled'
                  return (
                    <div key={f.id} className={`flex items-center justify-between p-4 ${isOverride ? 'bg-slate-800/50' : ''}`}>
                      <div>
                        <p className="font-medium text-sm text-slate-200">{displayFeatureName(f)}</p>
                        <p className="text-xs text-slate-400">{f.category}{isOverride && ' · custom override'}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button onClick={() => handleTenantToggleBranch([f.name], !isOn)} disabled={saving}>
                          {isOn ? <ToggleRight className="w-5 h-5 text-green-500" /> : <ToggleLeft className={`w-5 h-5 ${state === 'disabled' ? 'text-red-500' : 'text-slate-500'}`} />}
                        </button>
                        <button onClick={() => handleDeleteFeature(f.id)} className="p-1 hover:bg-red-900 text-red-400 rounded"><Trash2 size={14} /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="text-center py-12 text-slate-400">Select a tenant to customize features</div>
      )}

      {showFeatureForm && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-lg border border-slate-800 max-w-lg w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-white">New Feature</h2>
              <button onClick={() => setShowFeatureForm(false)} className="p-1 hover:bg-slate-800 rounded text-slate-300"><X size={20} /></button>
            </div>
            <form onSubmit={handleCreateFeature} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1 text-slate-300">Display Name *</label>
                <input required value={featureForm.displayName} onChange={e => setFeatureForm(p => ({ ...p, displayName: e.target.value }))} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg" placeholder="Customer Credit" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1 text-slate-300">Feature Key</label>
                <input value={featureForm.name} onChange={e => setFeatureForm(p => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg" placeholder="customer_credit" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1 text-slate-300">Category</label>
                <input value={featureForm.category} onChange={e => setFeatureForm(p => ({ ...p, category: e.target.value }))} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg" placeholder="core" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1 text-slate-300">Module</label>
                <input value={featureForm.module} onChange={e => setFeatureForm(p => ({ ...p, module: e.target.value }))} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg" placeholder="sales, inventory, customers..." />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1 text-slate-300">Description</label>
                <textarea value={featureForm.description} onChange={e => setFeatureForm(p => ({ ...p, description: e.target.value }))} rows={3} className="w-full px-3 py-2 bg-slate-800 border border-slate-700 text-white rounded-lg" />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={featureForm.isActive} onChange={e => setFeatureForm(p => ({ ...p, isActive: e.target.checked }))} />
                Active
              </label>
              <div className="flex gap-3">
                <button type="button" onClick={() => setShowFeatureForm(false)} className="flex-1 px-4 py-2 border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-800">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save size={16} />} Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default FeaturesPage
