import prisma from '../db.js'
import { COUNTRY_PRESETS, DEFAULT_COUNTRY_CODE } from '../utils/countryPresets.js'

// Backfill tenant locale fields for rows created before country/currency/
// timezone were enforced. Uses raw SQL throughout because legacy rows may hold
// NULLs that the (now non-nullable) Prisma client refuses to deserialize.
// Country defaults to UG; missing currency/timezone are derived from the
// tenant's country preset (falling back to the UG defaults).
try {
  const tenants = await prisma.$queryRawUnsafe(
    `SELECT id, country, currency, timezone FROM tenants`
  )

  let updated = 0
  for (const tenant of tenants) {
    const storedCountry = String(tenant.country || '').trim()
    const storedCurrency = String(tenant.currency || '').trim()
    const storedTimezone = String(tenant.timezone || '').trim()

    const code = storedCountry.toUpperCase() || DEFAULT_COUNTRY_CODE
    const preset = COUNTRY_PRESETS[code] || COUNTRY_PRESETS[DEFAULT_COUNTRY_CODE]
    const country = storedCountry.toUpperCase() || DEFAULT_COUNTRY_CODE
    const currency = storedCurrency || preset.currency
    const timezone = storedTimezone || preset.timezone

    if (country === storedCountry && currency === storedCurrency && timezone === storedTimezone) continue
    await prisma.$executeRawUnsafe(
      `UPDATE tenants SET country = $1, currency = $2, timezone = $3 WHERE id = $4`,
      country, currency, timezone, tenant.id
    )
    updated += 1
  }

  console.log(`Tenant locale ready (${tenants.length} tenants checked, ${updated} updated).`)
} catch (error) {
  console.error('Unable to prepare tenant locale:', error.code || error.message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
