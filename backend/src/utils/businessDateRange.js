const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

function validDateParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function datePartsAt(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = type => Number(parts.find(part => part.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') }
}

export function businessMidnightUtc(value, timeZone = 'Africa/Kampala') {
  const match = DATE_ONLY.exec(String(value || ''))
  if (!match) return null
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  if (!validDateParts(year, month, day)) return null

  const target = Date.UTC(year, month - 1, day)
  let candidate = target
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = datePartsAt(new Date(candidate), timeZone)
    const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second)
    const correction = target - represented
    candidate += correction
    if (correction === 0) break
  }
  return new Date(candidate)
}

function nextCalendarDate(value) {
  const match = DATE_ONLY.exec(String(value || ''))
  if (!match) return null
  const [, year, month, day] = match
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) + 1)).toISOString().slice(0, 10)
}

function boundary(value, timeZone, nextDay = false) {
  if (value == null || value === '') return null
  const text = String(value)
  if (DATE_ONLY.test(text)) return businessMidnightUtc(nextDay ? nextCalendarDate(text) : text, timeZone)
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

export function businessDateRange(from, to, timeZone = 'Africa/Kampala') {
  let zone = timeZone || 'Africa/Kampala'
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format() }
  catch { zone = 'Africa/Kampala' }
  return {
    from: boundary(from, zone),
    toExclusive: boundary(to, zone, DATE_ONLY.test(String(to || ''))),
    timeZone: zone,
  }
}
