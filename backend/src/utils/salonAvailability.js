// Shared salon availability engine used by staff previews and the public
// online-booking API. All times are "HH:MM" strings interpreted in the
// business's local wall-clock; dates are UTC calendar days, matching how
// appointments already store scheduledDate/scheduledTime.

export function timeToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function minutesToTime(minutes) {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

export function dayOfWeekFor(date) {
  return new Date(date).getUTCDay();
}

export function dateKeyFor(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function parseDateOnly(value) {
  const date = value instanceof Date ? new Date(value) : new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  const day = new Date(date); day.setUTCHours(0, 0, 0, 0);
  return day;
}

// Appointment end in minutes, handling overnight wrap like service.js does.
export function appointmentEndMinutes(appointment) {
  const start = timeToMinutes(appointment.scheduledTime);
  if (start === null) return null;
  const explicitEnd = timeToMinutes(appointment.endTime);
  if (explicitEnd !== null) return explicitEnd > start ? explicitEnd : explicitEnd + 1440;
  const duration = String(appointment.duration || '').match(/(\d+(?:\.\d+)?)\s*(h|hr|hour|hours|min|minute|minutes)/i);
  if (!duration) return start + 60;
  const amount = Number(duration[1]);
  const minutes = /^(h|hr|hour|hours)$/i.test(duration[2]) ? amount * 60 : amount;
  return start + Math.max(1, Math.round(minutes));
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

// Busy minute-ranges for one technician on one calendar day, combining
// appointments and approved time-off is handled by callers (time-off blocks
// the whole day). Returns [{ start, end }] in minutes, possibly past 1440.
export async function technicianBusyIntervals(db, { tenantId, technicianId, dayStart, dayEnd }) {
  const appointments = await db.appointment.findMany({
    where: {
      tenantId,
      scheduledDate: { gte: dayStart, lt: dayEnd },
      status: { notIn: ['cancelled', 'no_show'] },
      OR: [{ salonStylistId: technicianId }, { salonAssistantId: technicianId }],
    },
    select: { scheduledTime: true, endTime: true, duration: true },
  });
  return appointments
    .map(appt => {
      const start = timeToMinutes(appt.scheduledTime);
      const end = appointmentEndMinutes(appt);
      return start === null || end === null ? null : { start, end };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

export async function technicianTimeOffOn(db, { tenantId, technicianId, dayStart, dayEnd }) {
  return db.salonTimeOff.findFirst({
    where: {
      tenantId,
      technicianId,
      isActive: true,
      startDate: { lt: dayEnd },
      endDate: { gte: dayStart },
    },
    select: { id: true, reason: true },
  });
}

// Free minute-ranges inside the technician's working window for one day,
// minus break and booked appointments. Returns [] when off / on leave.
export async function technicianFreeIntervals(db, { tenantId, technicianId, day, workingHours, intervalMinutes = 30 }) {
  const weekday = dayOfWeekFor(day);
  const shift = (workingHours || []).find(row => row.dayOfWeek === weekday);
  if (!shift) return [];
  const dayStart = new Date(day); dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart); dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
  if (await technicianTimeOffOn(db, { tenantId, technicianId, dayStart, dayEnd })) return [];

  const windowStart = timeToMinutes(shift.startTime);
  const windowEnd = timeToMinutes(shift.endTime);
  if (windowStart === null || windowEnd === null || windowEnd <= windowStart) return [];

  const busy = await technicianBusyIntervals(db, { tenantId, technicianId, dayStart, dayEnd });
  const breakStart = timeToMinutes(shift.breakStart);
  const breakEnd = timeToMinutes(shift.breakEnd);
  const blockers = [...busy];
  if (breakStart !== null && breakEnd !== null && breakEnd > breakStart) {
    blockers.push({ start: breakStart, end: breakEnd });
  }
  blockers.sort((a, b) => a.start - b.start);

  const free = [];
  let cursor = windowStart;
  for (const block of blockers) {
    if (block.start > cursor) free.push({ start: cursor, end: Math.min(block.start, windowEnd) });
    cursor = Math.max(cursor, block.end);
    if (cursor >= windowEnd) break;
  }
  if (cursor < windowEnd) free.push({ start: cursor, end: windowEnd });
  return free.filter(range => range.end > range.start);
}

// All bookable start times (minutes) for a technician on a day. A slot is
// valid when the whole service duration fits inside one free interval and
// respects the booking interval grid.
export async function technicianAvailableSlots(db, { tenantId, technicianId, day, durationMinutes, intervalMinutes = 30, minStartMinute = null, workingHours }) {
  const free = await technicianFreeIntervals(db, { tenantId, technicianId, day, workingHours, intervalMinutes });
  const duration = Math.max(15, Math.round(durationMinutes || 60));
  const step = Math.max(5, Math.round(intervalMinutes || 30));
  const slots = [];
  for (const range of free) {
    const first = Math.ceil(range.start / step) * step;
    for (let start = first; start + duration <= range.end; start += step) {
      if (minStartMinute !== null && start < minStartMinute) continue;
      slots.push(start);
    }
  }
  return [...new Set(slots)].sort((a, b) => a - b);
}

// True when the technician can take an appointment at the given start
// minute for the given duration — used to re-validate at booking time.
export async function technicianSlotIsFree(db, { tenantId, technicianId, day, startMinute, durationMinutes, intervalMinutes = 30, minStartMinute = null, workingHours, excludeAppointmentId = null }) {
  const free = await technicianFreeIntervals(db, { tenantId, technicianId, day, workingHours, intervalMinutes });
  const duration = Math.max(15, Math.round(durationMinutes || 60));
  return free.some(range => startMinute >= range.start && startMinute + duration <= range.end
    && (minStartMinute === null || startMinute >= minStartMinute)
    && startMinute % Math.max(5, Math.round(intervalMinutes || 30)) === 0);
}

export function overlapsAnyInterval(start, end, intervals) {
  return intervals.some(item => intervalsOverlap(start, end, item.start, item.end));
}
