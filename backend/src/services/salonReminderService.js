import prisma from '../db.js'
import { sendMail } from '../../mailer.js'
import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js'

const REMINDER_MIN_HOURS = 12
const REMINDER_MAX_HOURS = 36

function timeToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

// Sends one email reminder per appointment roughly a day before the visit.
// Runs on an interval; reminderSent makes it idempotent across replicas.
export async function deliverSalonAppointmentReminders() {
  const now = new Date()
  const horizon = new Date(now.getTime() + (REMINDER_MAX_HOURS + 24) * 3600 * 1000)
  const appointments = await prisma.appointment.findMany({
    where: {
      status: { in: ['scheduled', 'confirmed'] },
      reminderSent: false,
      customerEmail: { not: null },
      scheduledDate: { gte: new Date(now.getTime() - 86400000), lte: horizon },
    },
    select: {
      id: true, tenantId: true, customerName: true, customerEmail: true, customerPhone: true,
      title: true, scheduledDate: true, scheduledTime: true, endTime: true, duration: true,
      price: true, product: { select: { name: true } },
    },
    take: 500,
  })
  if (!appointments.length) return { sent: 0 }

  const tenantIds = [...new Set(appointments.map(a => a.tenantId))]
  const tenants = await prisma.tenant.findMany({
    where: { id: { in: tenantIds } },
    select: { id: true, name: true, phone: true, address: true, slug: true },
  })
  const tenantById = new Map(tenants.map(t => [t.id, t]))
  const featureCache = new Map()
  const eligible = []
  for (const appt of appointments) {
    const minutes = timeToMinutes(appt.scheduledTime)
    if (minutes === null) continue
    const start = new Date(appt.scheduledDate)
    start.setUTCHours(0, 0, minutes, 0, 0)
    const hoursAway = (start.getTime() - now.getTime()) / 3600 / 1000
    if (hoursAway < REMINDER_MIN_HOURS || hoursAway > REMINDER_MAX_HOURS) continue
    let allowed = featureCache.get(appt.tenantId)
    if (allowed === undefined) {
      const features = await getTenantFeatures(appt.tenantId)
      allowed = hasFeatureAccess(features, 'salon_spa') && hasFeatureAccess(features, 'salon.booking_reminders')
      featureCache.set(appt.tenantId, allowed)
    }
    if (allowed) eligible.push({ appt, start })
  }

  let sent = 0
  for (const { appt, start } of eligible) {
    const tenant = tenantById.get(appt.tenantId)
    if (!tenant) continue
    const serviceName = appt.product?.name || appt.title || 'your appointment'
    const when = start.toUTCString().replace('GMT', '').replace(/\s{2,}/g, ' ')
    const contact = [tenant.phone, tenant.address].filter(Boolean).join(' · ')
    try {
      await sendMail(
        appt.customerEmail,
        `Reminder: ${serviceName} at ${tenant.name}`,
        `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
          <h2 style="color:#be185d;margin-bottom:4px">${escapeHtml(tenant.name)}</h2>
          <p>Hi ${escapeHtml(appt.customerName || 'there')}, this is a friendly reminder about your upcoming visit.</p>
          <table style="border-collapse:collapse;margin:16px 0">
            <tr><td style="padding:4px 16px 4px 0;color:#6b7280">Service</td><td><b>${escapeHtml(serviceName)}</b></td></tr>
            <tr><td style="padding:4px 16px 4px 0;color:#6b7280">When</td><td><b>${escapeHtml(when)}</b></td></tr>
            ${contact ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Where</td><td>${escapeHtml(contact)}</td></tr>` : ''}
          </table>
          <p>If you need to reschedule or cancel, please contact ${escapeHtml(tenant.name)}${tenant.phone ? ` at ${escapeHtml(tenant.phone)}` : ''} as soon as possible.</p>
          <p style="color:#6b7280;font-size:13px">Sent by ${escapeHtml(tenant.name)} via JibuSales.</p>
        </div>`
      )
      await prisma.appointment.update({ where: { id: appt.id }, data: { reminderSent: true, reminderSentAt: now } })
      sent += 1
    } catch (error) {
      console.error('Salon reminder email failed for appointment', appt.id, error.code || error.message)
    }
  }
  return { sent }
}
