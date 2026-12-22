// Currency code constants

export interface CurrencyCode {
  code: string
  name: string
  symbol: string
  flag: string
  decimalDigits: number
}

// African currencies
export const africanCurrencies: CurrencyCode[] = [
  { code: 'UGX', name: 'Ugandan Shilling', symbol: 'USh', flag: '🇺🇬', decimalDigits: 0 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', flag: '🇰🇪', decimalDigits: 2 },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TSh', flag: '🇹🇿', decimalDigits: 2 },
  { code: 'RWF', name: 'Rwandan Franc', symbol: 'FRw', flag: '🇷🇼', decimalDigits: 0 },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', flag: '🇬🇭', decimalDigits: 2 },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', flag: '🇳🇬', decimalDigits: 2 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', flag: '🇿🇦', decimalDigits: 2 },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£', flag: '🇪🇬', decimalDigits: 2 },
  { code: 'MAD', name: 'Moroccan Dirham', symbol: 'د.م.', flag: '🇲🇦', decimalDigits: 2 },
  { code: 'ETB', name: 'Ethiopian Birr', symbol: 'Br', flag: '🇪🇹', decimalDigits: 2 },
  { code: 'BIF', name: 'Burundian Franc', symbol: 'FBu', flag: '🇧🇮', decimalDigits: 0 },
  { code: 'SOS', name: 'Somali Shilling', symbol: 'Sh.So.', flag: '🇸🇴', decimalDigits: 2 },
  { code: 'DJF', name: 'Djiboutian Franc', symbol: 'Fdj', flag: '🇩🇯', decimalDigits: 0 },
  { code: 'ERN', name: 'Eritrean Nakfa', symbol: 'Nfk', flag: '🇪🇷', decimalDigits: 2 },
  { code: 'SSP', name: 'South Sudanese Pound', symbol: 'SSP', flag: '🇸🇸', decimalDigits: 2 },
  { code: 'ZWG', name: 'Zimbabwe Gold (ZiG)', symbol: 'ZiG', flag: '🇿🇼', decimalDigits: 2 },
  { code: 'ZMW', name: 'Zambian Kwacha', symbol: 'K', flag: '🇿🇲', decimalDigits: 2 },
  { code: 'MWK', name: 'Malawian Kwacha', symbol: 'MK', flag: '🇲🇼', decimalDigits: 2 },
  { code: 'MZN', name: 'Mozambican Metical', symbol: 'MT', flag: '🇲🇿', decimalDigits: 2 },
  { code: 'BWP', name: 'Botswana Pula', symbol: 'P', flag: '🇧🇼', decimalDigits: 2 },
  { code: 'NAD', name: 'Namibian Dollar', symbol: 'N$', flag: '🇳🇦', decimalDigits: 2 },
  { code: 'LSL', name: 'Lesotho Loti', symbol: 'L', flag: '🇱🇸', decimalDigits: 2 },
  { code: 'SZL', name: 'Eswatini Lilangeni', symbol: 'E', flag: '🇸🇿', decimalDigits: 2 },
  { code: 'AOA', name: 'Angolan Kwanza', symbol: 'Kz', flag: '🇦🇴', decimalDigits: 2 },
  { code: 'XOF', name: 'West African CFA franc', symbol: 'CFA', flag: '🇸🇳', decimalDigits: 0 },
  { code: 'CVE', name: 'Cape Verdean Escudo', symbol: '$', flag: '🇨🇻', decimalDigits: 2 },
  { code: 'SLE', name: 'Sierra Leonean Leone', symbol: 'Le', flag: '🇸🇱', decimalDigits: 2 },
  { code: 'LRD', name: 'Liberian Dollar', symbol: 'L$', flag: '🇱🇷', decimalDigits: 2 },
  { code: 'GMD', name: 'Gambian Dalasi', symbol: 'D', flag: '🇬🇲', decimalDigits: 2 },
  { code: 'GNF', name: 'Guinean Franc', symbol: 'FG', flag: '🇬🇳', decimalDigits: 0 },
  { code: 'MRU', name: 'Mauritanian Ouguiya', symbol: 'UM', flag: '🇲🇷', decimalDigits: 2 },
  { code: 'XAF', name: 'Central African CFA franc', symbol: 'FCFA', flag: '🇨🇲', decimalDigits: 0 },
  { code: 'CDF', name: 'Congolese Franc', symbol: 'FC', flag: '🇨🇩', decimalDigits: 2 },
  { code: 'STN', name: 'São Tomé & Príncipe Dobra', symbol: 'Db', flag: '🇸🇹', decimalDigits: 2 },
  { code: 'DZD', name: 'Algerian Dinar', symbol: 'DA', flag: '🇩🇿', decimalDigits: 2 },
  { code: 'TND', name: 'Tunisian Dinar', symbol: 'DT', flag: '🇹🇳', decimalDigits: 3 },
  { code: 'LYD', name: 'Libyan Dinar', symbol: 'LD', flag: '🇱🇾', decimalDigits: 3 },
  { code: 'SDG', name: 'Sudanese Pound', symbol: 'SDG', flag: '🇸🇩', decimalDigits: 2 },
  { code: 'MUR', name: 'Mauritian Rupee', symbol: '₨', flag: '🇲🇺', decimalDigits: 2 },
  { code: 'SCR', name: 'Seychellois Rupee', symbol: '₨', flag: '🇸🇨', decimalDigits: 2 },
  { code: 'KMF', name: 'Comorian Franc', symbol: 'CF', flag: '🇰🇲', decimalDigits: 0 },
  { code: 'MGA', name: 'Malagasy Ariary', symbol: 'Ar', flag: '🇲🇬', decimalDigits: 2 },
]

// Major world currencies
export const majorCurrencies: CurrencyCode[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', flag: '🇺🇸', decimalDigits: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', flag: '🇪🇺', decimalDigits: 2 },
  { code: 'GBP', name: 'British Pound', symbol: '£', flag: '🇬🇧', decimalDigits: 2 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', flag: '🇯🇵', decimalDigits: 0 },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', flag: '🇨🇳', decimalDigits: 2 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', flag: '🇮🇳', decimalDigits: 2 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', flag: '🇦🇺', decimalDigits: 2 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$', flag: '🇨🇦', decimalDigits: 2 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', flag: '🇨🇭', decimalDigits: 2 },
]

// All currencies combined
export const allCurrencies: CurrencyCode[] = [...africanCurrencies, ...majorCurrencies]

// Currency code list
export const currencyCodes = allCurrencies.map((c) => c.code)

// Currency options for select
export const currencyOptions = allCurrencies.map((c) => ({
  value: c.code,
  label: `${c.flag} ${c.code} - ${c.name}`,
}))

// African currency options
export const africanCurrencyOptions = africanCurrencies.map((c) => ({
  value: c.code,
  label: `${c.flag} ${c.code} - ${c.name}`,
}))

// Major currency options
export const majorCurrencyOptions = majorCurrencies.map((c) => ({
  value: c.code,
  label: `${c.flag} ${c.code} - ${c.name}`,
}))

// Default currency
export const DEFAULT_CURRENCY = 'UGX'

// Get currency by code
export const getCurrencyByCode = (code: string): CurrencyCode | undefined => {
  return allCurrencies.find((c) => c.code === code)
}

// Get currency symbol
export const getCurrencySymbol = (code: string): string => {
  const currency = getCurrencyByCode(code)
  return currency?.symbol || code
}

// Get currency flag
export const getCurrencyFlag = (code: string): string => {
  const currency = getCurrencyByCode(code)
  return currency?.flag || '🏳️'
}

// Check if currency is African
export const isAfricanCurrency = (code: string): boolean => {
  return africanCurrencies.some((c) => c.code === code)
}

export default allCurrencies
