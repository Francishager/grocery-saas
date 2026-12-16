// Business capability profile: which kinds of trading activity a tenant performs.
// Defaults are derived from businessType; admins can override individual flags via
// Tenant.businessProfile (JSON). The profile only controls UI visibility — it never
// changes how sales, stock, or accounting are calculated.

export const BUSINESS_CAPABILITIES = [
  'sellsGoods',        // physical products → inventory, COGS, gross profit, stock reports
  'offersServices',    // services/appointments → service invoices, technician reports
  'managesProperty',   // rental units / property management
  'sellsFuel',         // fuel station pumps & fuel stock
  'hospitality',       // restaurant/bar/cafe ordering, tables, kitchen
  'clinic',            // clinic / patient management
  'pharmacy',          // pharmacy batches, prescriptions
  'education',         // school / college / institute management
  'agriculture',       // farm / crop / livestock management
];

const GOODS_TYPES = new Set([
  'retail', 'supermarket', 'wholesale', 'hardware', 'manufacturing', 'other',
]);
const HOSPITALITY_TYPES = new Set([
  'restaurant', 'bar', 'restaurant_bar', 'cafe', 'coffee_shop', 'fast_food',
  'hotel_restaurant', 'bakery', 'food_beverage', 'catering_business', 'catering',
]);
const SERVICE_TYPES = new Set(['service', 'salon_spa', 'repair_shop', 'consultancy', 'freelance']);
const EVENT_TYPES = new Set(['event', 'event_management', 'events', 'event_planning']);
const PROPERTY_TYPES = new Set(['property', 'property_management', 'real_estate', 'rentals', 'rental',
  'hotel', 'lodge', 'guest_house', 'hostel', 'resort', 'motel']);
const PHARMACY_TYPES = new Set(['pharmacy', 'chemistry']);
const FUEL_TYPES = new Set(['fuel', 'fuel_station', 'petrol_station']);
const EDUCATION_TYPES = new Set(['education', 'school', 'college', 'university', 'academy', 'institute', 'kindergarten', 'training']);
const AGRICULTURE_TYPES = new Set(['agriculture', 'farming', 'farm', 'agribusiness', 'crop_farming', 'livestock']);

export function defaultBusinessProfile(businessType) {
  const type = String(businessType || '').trim().toLowerCase();
  const profile = {
    sellsGoods: GOODS_TYPES.has(type) || HOSPITALITY_TYPES.has(type),
    offersServices: SERVICE_TYPES.has(type) || EVENT_TYPES.has(type) || type === 'clinic',
    managesProperty: PROPERTY_TYPES.has(type),
    sellsFuel: FUEL_TYPES.has(type),
    hospitality: HOSPITALITY_TYPES.has(type),
    clinic: type === 'clinic',
    pharmacy: PHARMACY_TYPES.has(type),
    education: EDUCATION_TYPES.has(type),
    agriculture: AGRICULTURE_TYPES.has(type),
  };
  // Pharmacy/hospitality/education/agriculture businesses also sell physical goods.
  if (profile.pharmacy || profile.hospitality || profile.education || profile.agriculture) profile.sellsGoods = true;
  // 'other' and empty types: show everything rather than hide something the
  // business may actually use; the admin can restrict it in settings.
  if (!type || type === 'other') {
    profile.sellsGoods = true;
    profile.offersServices = true;
  }
  return profile;
}

export function resolveBusinessProfile(tenant) {
  const defaults = defaultBusinessProfile(tenant?.businessType);
  const overrides = tenant?.businessProfile;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return defaults;
  const resolved = { ...defaults };
  for (const key of BUSINESS_CAPABILITIES) {
    if (typeof overrides[key] === 'boolean') resolved[key] = overrides[key];
  }
  return resolved;
}
