import { useMemo } from 'react'
import { useJWTAuth } from '@/contexts/JWTAuthContext'

// Mirrors backend/src/utils/businessProfile.js — keep the two in sync.
// The profile only controls which UI is shown; it never changes calculations.

export interface BusinessProfile {
  sellsGoods: boolean
  offersServices: boolean
  managesProperty: boolean
  sellsFuel: boolean
  hospitality: boolean
  clinic: boolean
  pharmacy: boolean
  education: boolean
  agriculture: boolean
}

const GOODS_TYPES = new Set([
  'retail', 'supermarket', 'wholesale', 'hardware', 'manufacturing', 'other',
])
const HOSPITALITY_TYPES = new Set([
  'restaurant', 'bar', 'restaurant_bar', 'cafe', 'coffee_shop', 'fast_food',
  'hotel_restaurant', 'bakery', 'food_beverage', 'catering_business', 'catering',
])
const SERVICE_TYPES = new Set(['service', 'salon_spa', 'repair_shop', 'consultancy', 'freelance'])
const EVENT_TYPES = new Set(['event', 'event_management', 'events', 'event_planning'])
const PROPERTY_TYPES = new Set(['property', 'property_management', 'real_estate', 'rentals', 'rental',
  'hotel', 'lodge', 'guest_house', 'hostel', 'resort', 'motel'])
const PHARMACY_TYPES = new Set(['pharmacy', 'chemistry'])
const FUEL_TYPES = new Set(['fuel', 'fuel_station', 'petrol_station'])
const EDUCATION_TYPES = new Set(['education', 'school', 'college', 'university', 'academy', 'institute', 'kindergarten', 'training'])
const AGRICULTURE_TYPES = new Set(['agriculture', 'farming', 'farm', 'agribusiness', 'crop_farming', 'livestock'])

export const BUSINESS_CAPABILITY_KEYS: (keyof BusinessProfile)[] = [
  'sellsGoods', 'offersServices', 'managesProperty', 'sellsFuel', 'hospitality', 'clinic', 'pharmacy', 'education', 'agriculture',
]

export function defaultBusinessProfile(businessType?: string | null): BusinessProfile {
  const type = String(businessType || '').trim().toLowerCase()
  const profile: BusinessProfile = {
    sellsGoods: GOODS_TYPES.has(type) || HOSPITALITY_TYPES.has(type),
    offersServices: SERVICE_TYPES.has(type) || EVENT_TYPES.has(type) || type === 'clinic',
    managesProperty: PROPERTY_TYPES.has(type),
    sellsFuel: FUEL_TYPES.has(type),
    hospitality: HOSPITALITY_TYPES.has(type),
    clinic: type === 'clinic',
    pharmacy: PHARMACY_TYPES.has(type),
    education: EDUCATION_TYPES.has(type),
    agriculture: AGRICULTURE_TYPES.has(type),
  }
  if (profile.pharmacy || profile.hospitality || profile.education || profile.agriculture) profile.sellsGoods = true
  if (!type || type === 'other') {
    profile.sellsGoods = true
    profile.offersServices = true
  }
  return profile
}

export function resolveBusinessProfile(businessType?: string | null, profile?: Partial<BusinessProfile> | null): BusinessProfile {
  const resolved = defaultBusinessProfile(businessType)
  if (profile && typeof profile === 'object') {
    for (const key of BUSINESS_CAPABILITY_KEYS) {
      const value = (profile as Record<string, unknown>)[key]
      if (typeof value === 'boolean') resolved[key] = value
    }
  }
  return resolved
}

export function useBusinessProfile(): BusinessProfile {
  const { user } = useJWTAuth()
  const businessType = user?.businessType
  const stored = user?.businessProfile
  return useMemo(
    () => resolveBusinessProfile(businessType, stored),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [businessType, JSON.stringify(stored)]
  )
}
