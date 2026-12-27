export interface BusinessNouns {
  party: string
  parties: string
  partyLower: string
  partiesLower: string
  invoice: string
  invoices: string
  invoiceLower: string
  invoicesLower: string
  supplier: string
  suppliers: string
  supplierLower: string
  suppliersLower: string
  purchase: string
  purchases: string
  purchaseLower: string
  purchasesLower: string
  item: string
  items: string
  itemLower: string
  itemsLower: string
  sale: string
  sales: string
  saleLower: string
  salesLower: string
}

const SERVICE_BUSINESS_TYPES = new Set(['service', 'salon_spa', 'repair_shop', 'consultancy', 'freelance'])

const GOODS_NOUNS: BusinessNouns = {
  party: 'Customer',
  parties: 'Customers',
  partyLower: 'customer',
  partiesLower: 'customers',
  invoice: 'Credit Sale',
  invoices: 'Credit Sales',
  invoiceLower: 'credit sale',
  invoicesLower: 'credit sales',
  supplier: 'Supplier',
  suppliers: 'Suppliers',
  supplierLower: 'supplier',
  suppliersLower: 'suppliers',
  purchase: 'Purchase',
  purchases: 'Purchases',
  purchaseLower: 'purchase',
  purchasesLower: 'purchases',
  item: 'Item',
  items: 'Items',
  itemLower: 'item',
  itemsLower: 'items',
  sale: 'Sale',
  sales: 'Sales',
  saleLower: 'sale',
  salesLower: 'sales',
}

const SERVICE_NOUNS: BusinessNouns = {
  party: 'Client',
  parties: 'Clients',
  partyLower: 'client',
  partiesLower: 'clients',
  invoice: 'Service Invoice',
  invoices: 'Service Invoices',
  invoiceLower: 'service invoice',
  invoicesLower: 'service invoices',
  supplier: 'Vendor',
  suppliers: 'Vendors',
  supplierLower: 'vendor',
  suppliersLower: 'vendors',
  purchase: 'Bill',
  purchases: 'Bills',
  purchaseLower: 'bill',
  purchasesLower: 'bills',
  item: 'Service',
  items: 'Services',
  itemLower: 'service',
  itemsLower: 'services',
  sale: 'Sale',
  sales: 'Sales',
  saleLower: 'sale',
  salesLower: 'sales',
}

const CLINIC_NOUNS: BusinessNouns = {
  ...SERVICE_NOUNS,
  party: 'Patient',
  parties: 'Patients',
  partyLower: 'patient',
  partiesLower: 'patients',
}

const EVENT_NOUNS: BusinessNouns = {
  ...SERVICE_NOUNS,
  invoice: 'Event Invoice',
  invoices: 'Event Invoices',
  invoiceLower: 'event invoice',
  invoicesLower: 'event invoices',
  item: 'Package',
  items: 'Packages',
  itemLower: 'package',
  itemsLower: 'packages',
}

const HOSPITALITY_NOUNS: BusinessNouns = {
  ...GOODS_NOUNS,
  invoice: 'Bill',
  invoices: 'Bills',
  invoiceLower: 'bill',
  invoicesLower: 'bills',
  item: 'Menu Item',
  items: 'Menu Items',
  itemLower: 'menu item',
  itemsLower: 'menu items',
}

const PHARMACY_NOUNS: BusinessNouns = {
  ...GOODS_NOUNS,
  item: 'Medicine',
  items: 'Medicines',
  itemLower: 'medicine',
  itemsLower: 'medicines',
}

const FUEL_NOUNS: BusinessNouns = {
  ...GOODS_NOUNS,
  invoice: 'Fuel Sale',
  invoices: 'Fuel Sales',
  invoiceLower: 'fuel sale',
  invoicesLower: 'fuel sales',
  item: 'Fuel Product',
  items: 'Fuel Products',
  itemLower: 'fuel product',
  itemsLower: 'fuel products',
}

const PROPERTY_NOUNS: BusinessNouns = {
  ...SERVICE_NOUNS,
  party: 'Tenant',
  parties: 'Tenants',
  partyLower: 'tenant',
  partiesLower: 'tenants',
  supplier: 'Landlord',
  suppliers: 'Landlords',
  supplierLower: 'landlord',
  suppliersLower: 'landlords',
  purchase: 'Expense',
  purchases: 'Expenses',
  purchaseLower: 'expense',
  purchasesLower: 'expenses',
  item: 'Unit',
  items: 'Units',
  itemLower: 'unit',
  itemsLower: 'units',
  invoice: 'Invoice',
  invoices: 'Invoices',
  invoiceLower: 'invoice',
  invoicesLower: 'invoices',
  sale: 'Revenue',
  sales: 'Revenue',
  saleLower: 'revenue',
  salesLower: 'revenue',
}

const EDUCATION_TYPES = new Set(['education', 'school', 'college', 'university', 'academy', 'institute', 'kindergarten', 'training'])

const EDUCATION_NOUNS: BusinessNouns = {
  ...GOODS_NOUNS,
  party: 'Guardian',
  parties: 'Guardians',
  partyLower: 'guardian',
  partiesLower: 'guardians',
  invoice: 'Fee Invoice',
  invoices: 'Fee Invoices',
  invoiceLower: 'fee invoice',
  invoicesLower: 'fee invoices',
}

const EVENT_TYPES = new Set(['event', 'event_management', 'events', 'event_planning', 'catering'])
const HOSPITALITY_TYPES = new Set(['restaurant', 'bar', 'restaurant_bar', 'cafe', 'coffee_shop', 'fast_food', 'hotel_restaurant', 'bakery', 'food_beverage', 'catering_business'])
const PHARMACY_TYPES = new Set(['pharmacy', 'chemistry'])
const FUEL_TYPES = new Set(['fuel', 'fuel_station', 'petrol_station'])
const PROPERTY_TYPES = new Set(['property', 'property_management', 'real_estate', 'rentals', 'rental'])

export function getBusinessNouns(businessType?: string | null, hasFeature?: (feature: string) => boolean): BusinessNouns {
  const type = String(businessType || '').trim().toLowerCase()
  if (type === 'clinic') return CLINIC_NOUNS
  if (EVENT_TYPES.has(type)) return EVENT_NOUNS
  if (HOSPITALITY_TYPES.has(type)) return HOSPITALITY_NOUNS
  if (PHARMACY_TYPES.has(type)) return PHARMACY_NOUNS
  if (FUEL_TYPES.has(type)) return FUEL_NOUNS
  if (PROPERTY_TYPES.has(type)) return PROPERTY_NOUNS
  if (EDUCATION_TYPES.has(type)) return EDUCATION_NOUNS
  if (type === 'salon_spa') return { ...SERVICE_NOUNS, item: 'Treatment', items: 'Treatments', itemLower: 'treatment', itemsLower: 'treatments' }
  if (SERVICE_BUSINESS_TYPES.has(type)) return SERVICE_NOUNS
  if (!type || type === 'other') {
    if (hasFeature?.('clinic')) return CLINIC_NOUNS
    if (hasFeature?.('service') || hasFeature?.('service.contracts')) return SERVICE_NOUNS
  }
  return GOODS_NOUNS
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Rewrites generic report wording (Customer/Product/Sale/Sales) into the
// vocabulary of the tenant's business type so reports read naturally.
export function localizeBusinessLabel(text: string, nouns: BusinessNouns): string {
  if (!text) return text
  const replacements: Array<[RegExp, string]> = [
    [/\bCustomers\b/g, nouns.parties],
    [/\bCustomer\b/g, nouns.party],
    [/\bSuppliers\b/g, nouns.suppliers],
    [/\bSupplier\b/g, nouns.supplier],
    [/\bProducts\b/g, nouns.items],
    [/\bProduct\b/g, nouns.item],
    [/\bItems\b/g, nouns.items],
    [/\bItem\b/g, nouns.item],
    [/\bSales Tax\b/g, 'Tax'],
    [/\bSales Revenue\b/g, nouns.sale === 'Revenue' ? 'Revenue' : 'Sales Revenue'],
    [/\bSales\b/g, nouns.sales],
    [/\bSale\b/g, nouns.sale],
  ]
  let out = replacements.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text)
  out = out.replace(new RegExp(`${escapeRegExp(nouns.item)} & ${escapeRegExp(nouns.item)}`, 'g'), nouns.item)
  out = out.replace(new RegExp(`${escapeRegExp(nouns.items)} & ${escapeRegExp(nouns.items)}`, 'g'), nouns.items)
  return out
}
