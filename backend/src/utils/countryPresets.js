// Country presets for SaaS tenant provisioning.
// Each entry maps an ISO-3166 alpha-2 country code to the operational defaults
// a business in that country typically needs: currency, IANA timezone, standard
// consumption-tax rate (VAT/GST where applicable), and dialing code.
// Admins can override any of these values at provisioning time.

export const COUNTRY_PRESETS = {
  // East Africa
  UG: { name: 'Uganda', currency: 'UGX', timezone: 'Africa/Kampala', taxRate: 18, taxEnabled: true, phoneCode: '+256' },
  KE: { name: 'Kenya', currency: 'KES', timezone: 'Africa/Nairobi', taxRate: 16, taxEnabled: true, phoneCode: '+254' },
  TZ: { name: 'Tanzania', currency: 'TZS', timezone: 'Africa/Dar_es_Salaam', taxRate: 18, taxEnabled: true, phoneCode: '+255' },
  RW: { name: 'Rwanda', currency: 'RWF', timezone: 'Africa/Kigali', taxRate: 18, taxEnabled: true, phoneCode: '+250' },
  BI: { name: 'Burundi', currency: 'BIF', timezone: 'Africa/Bujumbura', taxRate: 18, taxEnabled: true, phoneCode: '+257' },
  SS: { name: 'South Sudan', currency: 'SSP', timezone: 'Africa/Juba', taxRate: 18, taxEnabled: true, phoneCode: '+211' },
  ET: { name: 'Ethiopia', currency: 'ETB', timezone: 'Africa/Addis_Ababa', taxRate: 15, taxEnabled: true, phoneCode: '+251' },
  SO: { name: 'Somalia', currency: 'SOS', timezone: 'Africa/Mogadishu', taxRate: 0, taxEnabled: false, phoneCode: '+252' },
  DJ: { name: 'Djibouti', currency: 'DJF', timezone: 'Africa/Djibouti', taxRate: 10, taxEnabled: true, phoneCode: '+253' },
  ER: { name: 'Eritrea', currency: 'ERN', timezone: 'Africa/Asmara', taxRate: 0, taxEnabled: false, phoneCode: '+291' },

  // Southern Africa
  ZA: { name: 'South Africa', currency: 'ZAR', timezone: 'Africa/Johannesburg', taxRate: 15, taxEnabled: true, phoneCode: '+27' },
  ZW: { name: 'Zimbabwe', currency: 'ZWG', timezone: 'Africa/Harare', taxRate: 15, taxEnabled: true, phoneCode: '+263' },
  ZM: { name: 'Zambia', currency: 'ZMW', timezone: 'Africa/Lusaka', taxRate: 16, taxEnabled: true, phoneCode: '+260' },
  MW: { name: 'Malawi', currency: 'MWK', timezone: 'Africa/Blantyre', taxRate: 16.5, taxEnabled: true, phoneCode: '+265' },
  MZ: { name: 'Mozambique', currency: 'MZN', timezone: 'Africa/Maputo', taxRate: 16, taxEnabled: true, phoneCode: '+258' },
  BW: { name: 'Botswana', currency: 'BWP', timezone: 'Africa/Gaborone', taxRate: 14, taxEnabled: true, phoneCode: '+267' },
  NA: { name: 'Namibia', currency: 'NAD', timezone: 'Africa/Windhoek', taxRate: 15, taxEnabled: true, phoneCode: '+264' },
  LS: { name: 'Lesotho', currency: 'LSL', timezone: 'Africa/Maseru', taxRate: 15, taxEnabled: true, phoneCode: '+266' },
  SZ: { name: 'Eswatini', currency: 'SZL', timezone: 'Africa/Mbabane', taxRate: 15, taxEnabled: true, phoneCode: '+268' },
  AO: { name: 'Angola', currency: 'AOA', timezone: 'Africa/Luanda', taxRate: 14, taxEnabled: true, phoneCode: '+244' },

  // West Africa
  GH: { name: 'Ghana', currency: 'GHS', timezone: 'Africa/Accra', taxRate: 15, taxEnabled: true, phoneCode: '+233', taxComponents: [
    { name: 'VAT', rate: 15 },
    { name: 'NHIL', rate: 2.5 },
    { name: 'GETFund', rate: 2.5 },
    { name: 'COVID-19 Health Recovery Levy', rate: 1 },
  ] },
  NG: { name: 'Nigeria', currency: 'NGN', timezone: 'Africa/Lagos', taxRate: 7.5, taxEnabled: true, phoneCode: '+234' },
  SN: { name: 'Senegal', currency: 'XOF', timezone: 'Africa/Dakar', taxRate: 18, taxEnabled: true, phoneCode: '+221' },
  CI: { name: "Côte d'Ivoire", currency: 'XOF', timezone: 'Africa/Abidjan', taxRate: 18, taxEnabled: true, phoneCode: '+225' },
  ML: { name: 'Mali', currency: 'XOF', timezone: 'Africa/Bamako', taxRate: 18, taxEnabled: true, phoneCode: '+223' },
  BF: { name: 'Burkina Faso', currency: 'XOF', timezone: 'Africa/Ouagadougou', taxRate: 18, taxEnabled: true, phoneCode: '+226' },
  NE: { name: 'Niger', currency: 'XOF', timezone: 'Africa/Niamey', taxRate: 19, taxEnabled: true, phoneCode: '+227' },
  TG: { name: 'Togo', currency: 'XOF', timezone: 'Africa/Lome', taxRate: 18, taxEnabled: true, phoneCode: '+228' },
  BJ: { name: 'Benin', currency: 'XOF', timezone: 'Africa/Porto-Novo', taxRate: 18, taxEnabled: true, phoneCode: '+229' },
  GW: { name: 'Guinea-Bissau', currency: 'XOF', timezone: 'Africa/Bissau', taxRate: 15, taxEnabled: true, phoneCode: '+245' },
  CV: { name: 'Cabo Verde', currency: 'CVE', timezone: 'Atlantic/Cape_Verde', taxRate: 15, taxEnabled: true, phoneCode: '+238' },
  SL: { name: 'Sierra Leone', currency: 'SLE', timezone: 'Africa/Freetown', taxRate: 15, taxEnabled: true, phoneCode: '+232' },
  LR: { name: 'Liberia', currency: 'LRD', timezone: 'Africa/Monrovia', taxRate: 10, taxEnabled: true, phoneCode: '+231' },
  GM: { name: 'Gambia', currency: 'GMD', timezone: 'Africa/Banjul', taxRate: 15, taxEnabled: true, phoneCode: '+220' },
  GN: { name: 'Guinea', currency: 'GNF', timezone: 'Africa/Conakry', taxRate: 18, taxEnabled: true, phoneCode: '+224' },
  MR: { name: 'Mauritania', currency: 'MRU', timezone: 'Africa/Nouakchott', taxRate: 15, taxEnabled: true, phoneCode: '+222' },

  // Central Africa
  CM: { name: 'Cameroon', currency: 'XAF', timezone: 'Africa/Douala', taxRate: 19.25, taxEnabled: true, phoneCode: '+237' },
  GA: { name: 'Gabon', currency: 'XAF', timezone: 'Africa/Libreville', taxRate: 18, taxEnabled: true, phoneCode: '+241' },
  CG: { name: 'Congo (Republic)', currency: 'XAF', timezone: 'Africa/Brazzaville', taxRate: 18, taxEnabled: true, phoneCode: '+242' },
  TD: { name: 'Chad', currency: 'XAF', timezone: 'Africa/Ndjamena', taxRate: 18, taxEnabled: true, phoneCode: '+235' },
  CF: { name: 'Central African Republic', currency: 'XAF', timezone: 'Africa/Bangui', taxRate: 19, taxEnabled: true, phoneCode: '+236' },
  GQ: { name: 'Equatorial Guinea', currency: 'XAF', timezone: 'Africa/Malabo', taxRate: 15, taxEnabled: true, phoneCode: '+240' },
  CD: { name: 'DR Congo', currency: 'CDF', timezone: 'Africa/Kinshasa', taxRate: 16, taxEnabled: true, phoneCode: '+243' },
  ST: { name: 'São Tomé & Príncipe', currency: 'STN', timezone: 'Africa/Sao_Tome', taxRate: 15, taxEnabled: true, phoneCode: '+239' },

  // North Africa
  EG: { name: 'Egypt', currency: 'EGP', timezone: 'Africa/Cairo', taxRate: 14, taxEnabled: true, phoneCode: '+20' },
  MA: { name: 'Morocco', currency: 'MAD', timezone: 'Africa/Casablanca', taxRate: 20, taxEnabled: true, phoneCode: '+212' },
  DZ: { name: 'Algeria', currency: 'DZD', timezone: 'Africa/Algiers', taxRate: 19, taxEnabled: true, phoneCode: '+213' },
  TN: { name: 'Tunisia', currency: 'TND', timezone: 'Africa/Tunis', taxRate: 19, taxEnabled: true, phoneCode: '+216' },
  LY: { name: 'Libya', currency: 'LYD', timezone: 'Africa/Tripoli', taxRate: 0, taxEnabled: false, phoneCode: '+218' },
  SD: { name: 'Sudan', currency: 'SDG', timezone: 'Africa/Khartoum', taxRate: 17, taxEnabled: true, phoneCode: '+249' },

  // Indian Ocean
  MU: { name: 'Mauritius', currency: 'MUR', timezone: 'Indian/Mauritius', taxRate: 15, taxEnabled: true, phoneCode: '+230' },
  SC: { name: 'Seychelles', currency: 'SCR', timezone: 'Indian/Mahe', taxRate: 15, taxEnabled: true, phoneCode: '+248' },
  KM: { name: 'Comoros', currency: 'KMF', timezone: 'Indian/Comoro', taxRate: 10, taxEnabled: true, phoneCode: '+269' },
  MG: { name: 'Madagascar', currency: 'MGA', timezone: 'Indian/Antananarivo', taxRate: 20, taxEnabled: true, phoneCode: '+261' },
}

export const DEFAULT_COUNTRY_CODE = 'UG';

export function getCountryPreset(code) {
  if (!code) return null
  return COUNTRY_PRESETS[String(code).trim().toUpperCase()] || null
}

// Resolve the tenant locale triple (country, currency, timezone). Country is
// mandatory — it defaults to DEFAULT_COUNTRY_CODE and must be a supported
// preset. Currency and timezone default to the country's preset values but may
// be overridden explicitly (e.g. a business billing in USD).
// Returns { country, currency, timezone } or throws an Error with a message
// suitable for a 400 response.
export function resolveTenantLocale({ country, currency, timezone } = {}) {
  const code = String(country || DEFAULT_COUNTRY_CODE).trim().toUpperCase().slice(0, 2);
  const preset = getCountryPreset(code);
  if (!preset) throw new Error('Unknown country. Pick a supported country.');

  const resolvedCurrency = String(currency || preset.currency).trim().toUpperCase().slice(0, 8);
  if (!resolvedCurrency || resolvedCurrency.length < 3) throw new Error('Currency is required');
  const resolvedTimezone = String(timezone || preset.timezone).trim().slice(0, 64);
  if (!resolvedTimezone) throw new Error('Timezone is required');

  return { country: code, currency: resolvedCurrency, timezone: resolvedTimezone };
}

export function listCountryPresets() {
  return Object.entries(COUNTRY_PRESETS).map(([code, preset]) => ({ code, ...preset }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
