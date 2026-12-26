// Shared metadata for the user-guide system: business types and guide categories.
// Guide steps live in user_guide_steps; businessType=NULL means "all business types",
// audience='admin' is the SaaS-admin trainee guide.

export interface BusinessTypeOption {
  value: string
  label: string
}

export const BUSINESS_TYPES: BusinessTypeOption[] = [
  { value: 'retail', label: 'Retail Store' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'hardware', label: 'Hardware Store' },
  { value: 'supermarket', label: 'Supermarket' },
  { value: 'wholesale', label: 'Wholesale' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'bar', label: 'Bar' },
  { value: 'restaurant_bar', label: 'Restaurant & Bar' },
  { value: 'cafe', label: 'Cafe' },
  { value: 'coffee_shop', label: 'Coffee Shop' },
  { value: 'fast_food', label: 'Fast Food' },
  { value: 'hotel_restaurant', label: 'Hotel Restaurant' },
  { value: 'bakery', label: 'Bakery' },
  { value: 'service', label: 'Service Business' },
  { value: 'financial_services', label: 'Financial Services' },
  { value: 'salon_spa', label: 'Salon & Spa' },
  { value: 'repair_shop', label: 'Repair Shop' },
  { value: 'manufacturing', label: 'Manufacturing' },
  { value: 'property_management', label: 'Property Management' },
  { value: 'education', label: 'Education Institute' },
  { value: 'other', label: 'Other' },
]

export const BUSINESS_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  BUSINESS_TYPES.map((t) => [t.value, t.label])
)

export function businessTypeLabel(value: string | null | undefined): string {
  if (!value) return 'All business types'
  return BUSINESS_TYPE_LABELS[value] || value
}

export interface GuideCategoryInfo {
  label: string
  icon: string
  description: string
}

// Category metadata for tenant-facing guide sections. Keys match the `category`
// column of user_guide_steps. Business-type walkthroughs use the type slug as
// the category so each type gets its own titled section.
export const TENANT_GUIDE_CATEGORIES: Record<string, GuideCategoryInfo> = {
  dashboard:      { label: 'Dashboard',              icon: '📊', description: 'Your business command center' },
  inventory:      { label: 'Inventory Management',   icon: '📦', description: 'Track products, services, and rentals' },
  sales:          { label: 'Sales Management',       icon: '💰', description: 'Record and track transactions' },
  accounting:     { label: 'Accounting',             icon: '🧮', description: 'Financial management and bookkeeping' },
  receivables:    { label: 'Receivables',            icon: '🧾', description: 'Track money owed to you' },
  payables:       { label: 'Payables',               icon: '📄', description: 'Track money you owe suppliers' },
  reports:        { label: 'Reports & Analytics',    icon: '📈', description: 'Understand your business performance' },
  fuel:           { label: 'Fuel Station',           icon: '⛽', description: 'Manage fuel pump operations' },
  restaurant:     { label: 'Restaurant',             icon: '🍽️', description: 'Manage restaurant operations' },
  manufacturing:  { label: 'Manufacturing',          icon: '🏭', description: 'Track production processes' },
  agriculture:    { label: 'Agriculture',            icon: '🌾', description: 'Manage farm operations' },
  service:        { label: 'Service Management',     icon: '🔧', description: 'Track service appointments and work orders' },
  staff:          { label: 'Staff & Roles',          icon: '👥', description: 'Manage your team and permissions' },
  branches:       { label: 'Branches',               icon: '🏢', description: 'Multi-location management' },
  settings:       { label: 'Settings',               icon: '⚙️', description: 'Configure your platform' },
  subscription:   { label: 'Subscription & Plans',   icon: '💎', description: 'Manage your subscription' },
  offline:        { label: 'Offline Mode',           icon: '📴', description: 'Work without internet' },
  // Business-type walkthroughs (category = businessType slug)
  retail:         { label: 'Retail Store Guide',     icon: '🏪', description: 'Step-by-step walkthrough for retail businesses' },
  pharmacy:       { label: 'Pharmacy Guide',         icon: '💊', description: 'Step-by-step walkthrough for pharmacies' },
  hardware:       { label: 'Hardware Store Guide',   icon: '🔨', description: 'Step-by-step walkthrough for hardware stores' },
  supermarket:    { label: 'Supermarket Guide',      icon: '🛒', description: 'Step-by-step walkthrough for supermarkets' },
  wholesale:      { label: 'Wholesale Guide',        icon: '📦', description: 'Step-by-step walkthrough for wholesale businesses' },
  bar:            { label: 'Bar Guide',              icon: '🍺', description: 'Step-by-step walkthrough for bars' },
  restaurant_bar: { label: 'Restaurant & Bar Guide', icon: '🍹', description: 'Step-by-step walkthrough for restaurant & bar businesses' },
  cafe:           { label: 'Cafe Guide',             icon: '☕', description: 'Step-by-step walkthrough for cafes' },
  coffee_shop:    { label: 'Coffee Shop Guide',      icon: '☕', description: 'Step-by-step walkthrough for coffee shops' },
  fast_food:      { label: 'Fast Food Guide',        icon: '🍔', description: 'Step-by-step walkthrough for fast food businesses' },
  hotel_restaurant: { label: 'Hotel Restaurant Guide', icon: '🏨', description: 'Step-by-step walkthrough for hotel restaurants' },
  bakery:         { label: 'Bakery Guide',           icon: '🥐', description: 'Step-by-step walkthrough for bakeries' },
  financial_services: { label: 'Financial Services Guide', icon: '💸', description: 'Step-by-step walkthrough for financial service agents' },
  salon_spa:      { label: 'Salon & Spa Guide',      icon: '💇', description: 'Step-by-step walkthrough for salons and spas' },
  repair_shop:    { label: 'Repair Shop Guide',      icon: '🛠️', description: 'Step-by-step walkthrough for repair shops' },
  property_management: { label: 'Property Management Guide', icon: '🏠', description: 'Step-by-step walkthrough for property managers' },
  education:      { label: 'Education Guide',        icon: '🎓', description: 'Step-by-step walkthrough for schools and institutes' },
  other:          { label: 'Business Guide',         icon: '🏢', description: 'Step-by-step walkthrough for your business' },
}

// Category metadata for the SaaS-admin trainee guide (audience='admin').
export const ADMIN_GUIDE_CATEGORIES: Record<string, GuideCategoryInfo> = {
  admin_onboarding:        { label: 'Client Onboarding',        icon: '🤝', description: 'How to welcome and set up a new client' },
  admin_plans_features:    { label: 'Plans & Features',         icon: '💎', description: 'Match plans and features to each business type' },
  admin_type_walkthrough:  { label: 'Business-Type Walkthroughs', icon: '🧭', description: 'How to demo and train each business type' },
  admin_support:           { label: 'Support & Troubleshooting', icon: '🛟', description: 'Common client issues and how to resolve them' },
}

export function guideCategoryInfo(category: string, audience: 'tenant' | 'admin' = 'tenant'): GuideCategoryInfo {
  const table = audience === 'admin' ? ADMIN_GUIDE_CATEGORIES : TENANT_GUIDE_CATEGORIES
  return table[category] || {
    label: category.charAt(0).toUpperCase() + category.slice(1).replace(/_/g, ' '),
    icon: '📋',
    description: '',
  }
}
