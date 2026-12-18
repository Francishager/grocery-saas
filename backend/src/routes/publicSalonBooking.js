import { Router } from 'express'
import prisma from '../db.js'
import { createRateLimiter } from '../middleware/rateLimit.js'
import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js'
import {
  timeToMinutes, minutesToTime, dateKeyFor,
  technicianAvailableSlots, technicianSlotIsFree,
} from '../utils/salonAvailability.js'

const router = Router()
const limitBookingReads = createRateLimiter({ windowMs: 60 * 1000, max: 120, policyName: 'public-salon-booking-reads' })
const limitBookingWrites = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20, policyName: 'public-salon-booking-writes' })

const BOOKING_DEFAULTS = { onlineBookingEnabled: false, bookingWindowDays: 30, slotIntervalMinutes: 30, minAdvanceMinutes: 120, allowStylistChoice: true, autoAssignChair: false, bookingInstructions: null }
const isSalonAssistantRole = role => /(assistant|shampoo|wash|washer|massage)/i.test(String(role || ''))
const isValidDateOnly = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && dateKeyFor(date) === value
}

async function loadBookingTenant(slug) {
  const tenant = await prisma.tenant.findUnique({
    where: { slug: String(slug || '').trim().toLowerCase() },
    select: { id: true, name: true, slug: true, logo: true, address: true, phone: true, email: true, timezone: true, isActive: true },
  })
  if (!tenant || tenant.isActive === false) return null
  const features = await getTenantFeatures(tenant.id)
  if (!hasFeatureAccess(features, 'salon_spa') || !hasFeatureAccess(features, 'salon.online_booking')) return null
  const settings = await prisma.salonBookingSettings.findUnique({ where: { tenantId: tenant.id } })
  return { tenant, features, settings: { ...BOOKING_DEFAULTS, ...(settings || {}) } }
}

async function loadServices(tenantId) {
  return prisma.product.findMany({
    where: { tenantId, itemType: 'service', isActive: true },
    select: { id: true, name: true, description: true, price: true, image: true, serviceCategory: true, estimatedHours: true, category: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
}

async function loadStylists(tenantId) {
  const team = await prisma.serviceTechnician.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, role: true, skills: true, specializations: true },
    orderBy: { name: 'asc' },
  })
  return team.filter(person => !isSalonAssistantRole(person.role))
}

function durationMinutesFor(product) {
  return product ? Math.max(15, Math.round((Number(product.estimatedHours) || 1) * 60)) : 60
}

function bookingWindowError(settings, day) {
  const today = new Date(); today.setUTCHours(0, 0, 0, 0)
  if (day < today) return 'Choose a date in the future.'
  if (day.getTime() - today.getTime() > (settings.bookingWindowDays || 30) * 86400000) return 'That date is outside the booking window.'
  return null
}

function minStartMinuteFor(settings, date) {
  const earliest = new Date(Date.now() + (settings.minAdvanceMinutes ?? 120) * 60000)
  if (earliest.toISOString().slice(0, 10) !== date) return null
  return earliest.getUTCHours() * 60 + earliest.getUTCMinutes()
}

// GET /api/public/salon/:slug — public booking page bootstrap
router.get('/:slug', limitBookingReads, async (req, res) => {
  try {
    const loaded = await loadBookingTenant(req.params.slug)
    if (!loaded) return res.status(404).json({ error: 'Online booking is not available for this business.' })
    const { tenant, settings } = loaded
    const enabled = Boolean(settings.onlineBookingEnabled)
    const [services, stylists] = enabled
      ? await Promise.all([loadServices(tenant.id), loadStylists(tenant.id)])
      : [[], []]
    res.json({
      business: { name: tenant.name, slug: tenant.slug, logo: tenant.logo, address: tenant.address, phone: tenant.phone },
      enabled,
      instructions: settings.bookingInstructions || null,
      allowStylistChoice: settings.allowStylistChoice,
      slotIntervalMinutes: settings.slotIntervalMinutes,
      bookingWindowDays: settings.bookingWindowDays,
      services: services.map(s => ({ ...s, durationMinutes: durationMinutesFor(s) })),
      stylists: settings.allowStylistChoice ? stylists : [],
    })
  } catch { res.status(500).json({ error: 'Could not load booking information.' }) }
})

// GET /api/public/salon/:slug/availability?date=YYYY-MM-DD&productId=&technicianId=
router.get('/:slug/availability', limitBookingReads, async (req, res) => {
  try {
    const loaded = await loadBookingTenant(req.params.slug)
    if (!loaded || !loaded.settings.onlineBookingEnabled) return res.status(404).json({ error: 'Online booking is not available for this business.' })
    const { tenant, settings } = loaded
    const date = String(req.query.date || '').slice(0, 10)
    const day = new Date(`${date}T00:00:00.000Z`)
    if (!isValidDateOnly(date)) return res.status(400).json({ error: 'Enter a valid date.' })
    const windowError = bookingWindowError(settings, day)
    if (windowError) return res.status(400).json({ error: windowError })

    const productId = String(req.query.productId || '').trim()
    const product = await prisma.product.findFirst({ where: { id: productId, tenantId: tenant.id, itemType: 'service', isActive: true }, select: { id: true, name: true, price: true, estimatedHours: true } })
    if (!product) return res.status(404).json({ error: 'Service not found.' })
    const durationMinutes = durationMinutesFor(product)

    const technicianId = String(req.query.technicianId || '').trim() || null
    const stylists = await prisma.serviceTechnician.findMany({
      where: { tenantId: tenant.id, isActive: true, ...(technicianId ? { id: technicianId } : {}) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })
    if (technicianId && !stylists.length) return res.status(404).json({ error: 'Team member not found.' })
    const workingHours = await prisma.salonWorkingHours.findMany({ where: { tenantId: tenant.id } })
    const minStartMinute = minStartMinuteFor(settings, date)

    const perTech = await Promise.all(stylists.map(async tech => ({
      id: tech.id,
      name: tech.name,
      slots: await technicianAvailableSlots(prisma, {
        tenantId: tenant.id, technicianId: tech.id, day, durationMinutes,
        intervalMinutes: settings.slotIntervalMinutes, minStartMinute,
        workingHours: workingHours.filter(row => row.technicianId === tech.id),
      }),
    })))
    const byTime = new Map()
    for (const tech of perTech) {
      for (const slot of tech.slots) {
        if (!byTime.has(slot)) byTime.set(slot, [])
        byTime.get(slot).push({ id: tech.id, name: tech.name })
      }
    }
    const slots = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([minutes, techs]) => ({ time: minutesToTime(minutes), technicians: settings.allowStylistChoice ? techs : [] }))
    res.json({ date, service: { id: product.id, name: product.name, price: product.price, durationMinutes }, slots })
  } catch { res.status(500).json({ error: 'Could not load availability.' }) }
})

// POST /api/public/salon/:slug/bookings
router.post('/:slug/bookings', limitBookingWrites, async (req, res) => {
  try {
    const loaded = await loadBookingTenant(req.params.slug)
    if (!loaded || !loaded.settings.onlineBookingEnabled) return res.status(404).json({ error: 'Online booking is not available for this business.' })
    const { tenant, settings, features } = loaded

    const customerName = String(req.body?.customerName || '').trim().slice(0, 160)
    const customerPhone = String(req.body?.customerPhone || '').trim().slice(0, 60)
    const customerEmail = String(req.body?.customerEmail || '').trim().slice(0, 160) || null
    const productId = String(req.body?.productId || '').trim()
    const date = String(req.body?.date || '').slice(0, 10)
    const time = String(req.body?.time || '').trim()
    const notes = String(req.body?.notes || '').trim().slice(0, 500) || null
    let technicianId = String(req.body?.technicianId || '').trim() || null

    if (!customerName) return res.status(400).json({ error: 'Your name is required.' })
    if (!customerPhone && !customerEmail) return res.status(400).json({ error: 'A phone number or email is required so we can confirm your booking.' })
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return res.status(400).json({ error: 'Enter a valid email address.' })

    const day = new Date(`${date}T00:00:00.000Z`)
    if (!isValidDateOnly(date)) return res.status(400).json({ error: 'Enter a valid date.' })
    const windowError = bookingWindowError(settings, day)
    if (windowError) return res.status(400).json({ error: windowError })
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return res.status(400).json({ error: 'Choose a valid time.' })

    const product = await prisma.product.findFirst({ where: { id: productId, tenantId: tenant.id, itemType: 'service', isActive: true }, select: { id: true, name: true, price: true, estimatedHours: true } })
    if (!product) return res.status(404).json({ error: 'Service not found.' })
    const durationMinutes = durationMinutesFor(product)
    const startMinute = timeToMinutes(time)

    const minStartMinute = minStartMinuteFor(settings, date)
    if (minStartMinute !== null && startMinute < minStartMinute) return res.status(400).json({ error: 'That time is too soon. Please choose a later slot.' })
    if (startMinute % Math.max(5, settings.slotIntervalMinutes) !== 0) return res.status(400).json({ error: 'That time is not an available slot.' })

    const workingHours = await prisma.salonWorkingHours.findMany({ where: { tenantId: tenant.id } })
    if (!settings.allowStylistChoice) technicianId = null
    const candidates = await prisma.serviceTechnician.findMany({
      where: { tenantId: tenant.id, isActive: true, ...(technicianId ? { id: technicianId } : {}) },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    }).then(team => team.filter(person => !isSalonAssistantRole(person.role)))
    if (technicianId && !candidates.length) return res.status(404).json({ error: 'Team member not found.' })
    if (!candidates.length) return res.status(400).json({ error: 'This business has no bookable team members right now.' })

    // Pick the requested stylist, or the first stylist free at this slot.
    let assigned = null
    for (const candidate of candidates) {
      const free = await technicianSlotIsFree(prisma, {
        tenantId: tenant.id, technicianId: candidate.id, day, startMinute,
        durationMinutes, intervalMinutes: settings.slotIntervalMinutes, minStartMinute,
        workingHours: workingHours.filter(row => row.technicianId === candidate.id),
      })
      if (free) { assigned = candidate; break }
      if (technicianId) break
    }
    if (!assigned) return res.status(409).json({ error: 'That time was just booked. Please choose another slot.' })
    technicianId = assigned.id

    // Optionally auto-assign the first chair that is free for the slot.
    let salonChairId = null
    if (settings.autoAssignChair && hasFeatureAccess(features, 'salon.chair_scheduling')) {
      const chairs = await prisma.salonChair.findMany({ where: { tenantId: tenant.id, isActive: true }, select: { id: true }, orderBy: { name: 'asc' } })
      const dayStart = new Date(day); const dayEnd = new Date(day); dayEnd.setUTCDate(dayEnd.getUTCDate() + 1)
      for (const chair of chairs) {
        const conflicts = await prisma.appointment.findMany({
          where: { tenantId: tenant.id, salonChairId: chair.id, scheduledDate: { gte: dayStart, lt: dayEnd }, status: { notIn: ['cancelled', 'no_show'] } },
          select: { scheduledTime: true, endTime: true, duration: true },
        })
        const endMinute = startMinute + durationMinutes
        const clash = conflicts.some(item => {
          const otherStart = timeToMinutes(item.scheduledTime)
          if (otherStart === null) return false
          const explicit = timeToMinutes(item.endTime)
          const match = String(item.duration || '').match(/(\d+(?:\.\d+)?)\s*(h|hr|hour|hours|min|minute|minutes)/i)
          const otherEnd = explicit !== null ? (explicit > otherStart ? explicit : explicit + 1440) : (match ? otherStart + Math.round(/^(h|hr|hour|hours)$/i.test(match[2]) ? Number(match[1]) * 60 : Number(match[1])) : otherStart + 60)
          return startMinute < otherEnd && otherStart < endMinute
        })
        if (!clash) { salonChairId = chair.id; break }
      }
    }

    // Link to an existing customer record when the phone/email matches.
    const customer = await prisma.customer.findFirst({
      where: { tenantId: tenant.id, OR: [...(customerPhone ? [{ phone: customerPhone }] : []), ...(customerEmail ? [{ email: customerEmail }] : [])] },
      select: { id: true },
    })

    const endMinute = startMinute + durationMinutes
    const appointment = await prisma.appointment.create({ data: {
      tenantId: tenant.id,
      customerId: customer?.id || null,
      customerName, customerPhone: customerPhone || null, customerEmail,
      productId: product.id,
      salonStylistId: technicianId,
      salonChairId,
      bookingType: 'appointment',
      bookingSource: 'online',
      title: `${product.name} — ${customerName}`,
      scheduledDate: day,
      scheduledTime: time,
      endTime: minutesToTime(endMinute),
      duration: `${durationMinutes} min`,
      price: Number(product.price || 0),
      status: 'scheduled',
      notes,
    } })
    res.status(201).json({
      id: appointment.id,
      businessName: tenant.name,
      customerName,
      service: product.name,
      stylist: assigned.name,
      date: dateKeyFor(day),
      time,
      endTime: minutesToTime(endMinute),
      price: Number(product.price || 0),
    })
  } catch { res.status(500).json({ error: 'Could not complete your booking. Please try again or contact the business directly.' }) }
})

// POST /api/public/salon/:slug/waitlist
router.post('/:slug/waitlist', limitBookingWrites, async (req, res) => {
  try {
    const loaded = await loadBookingTenant(req.params.slug)
    if (!loaded || !loaded.settings.onlineBookingEnabled) return res.status(404).json({ error: 'Online booking is not available for this business.' })
    const { tenant } = loaded
    const customerName = String(req.body?.customerName || '').trim().slice(0, 160)
    const customerPhone = String(req.body?.customerPhone || '').trim().slice(0, 60)
    const customerEmail = String(req.body?.customerEmail || '').trim().slice(0, 160) || null
    if (!customerName) return res.status(400).json({ error: 'Your name is required.' })
    if (!customerPhone && !customerEmail) return res.status(400).json({ error: 'A phone number or email is required.' })
    const productId = String(req.body?.productId || '').trim() || null
    if (productId && !await prisma.product.findFirst({ where: { id: productId, tenantId: tenant.id, isActive: true }, select: { id: true } })) return res.status(400).json({ error: 'Service not found.' })
    const preferredDateValue = req.body?.preferredDate ? String(req.body.preferredDate).slice(0, 10) : ''
    const preferredDate = preferredDateValue ? new Date(`${preferredDateValue}T00:00:00.000Z`) : null
    if (preferredDate && !isValidDateOnly(preferredDateValue)) return res.status(400).json({ error: 'Enter a valid preferred date.' })
    const entry = await prisma.salonWaitlistEntry.create({ data: {
      tenantId: tenant.id,
      customerName,
      customerPhone: customerPhone || null,
      customerEmail,
      productId,
      preferredDate,
      preferredTime: String(req.body?.preferredTime || '').trim().slice(0, 10) || null,
      notes: String(req.body?.notes || '').trim().slice(0, 500) || null,
      source: 'online',
    } })
    res.status(201).json({ id: entry.id, message: `You're on the list — ${tenant.name} will contact you when a slot opens.` })
  } catch { res.status(500).json({ error: 'Could not join the waitlist. Please try again.' }) }
})

export default router
