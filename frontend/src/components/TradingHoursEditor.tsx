import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export type TradingHoursDay = { open: string; close: string; closed: boolean }
export type TradingHours = Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', TradingHoursDay>>

const DAY_ORDER = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
] as const

// 00:00-00:00 is a full 24-hour window; close earlier than open rolls past midnight.
export const defaultTradingHours = (): TradingHours =>
  Object.fromEntries(DAY_ORDER.map(({ key }) => [key, { open: '00:00', close: '00:00', closed: false }]))

const toTimeInput = (value: string | undefined, fallback: string) => {
  // <input type="time"> cannot represent 24:00; it is equivalent to 00:00 next day.
  const raw = value || fallback
  return raw === '24:00' ? '00:00' : raw
}

export default function TradingHoursEditor({ value, onChange, disabled = false }: {
  value: TradingHours | null | undefined
  onChange: (value: TradingHours | null) => void
  disabled?: boolean
}) {
  const id = useId()
  const enabled = Boolean(value)
  const schedule: TradingHours = value || defaultTradingHours()
  const updateDay = (key: string, changes: Partial<TradingHoursDay>) => onChange({
    ...schedule,
    [key]: { ...(schedule[key as keyof TradingHours] || { open: '00:00', close: '00:00', closed: false }), ...changes },
  })
  return <fieldset disabled={disabled} className="min-w-0 space-y-3 border-t pt-4">
    <legend className="text-base font-semibold">Trading Hours (report days)</legend>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex min-h-10 items-center gap-3 text-sm">
        <input type="checkbox" className="h-4 w-4" checked={enabled} onChange={(event) => onChange(event.target.checked ? defaultTradingHours() : null)} />
        Use custom trading hours for reports
      </label>
    </div>
    {!enabled && <p className="text-sm text-muted-foreground">Reports group sales by calendar day (midnight to midnight). Enable this to define each day's trading window — e.g. a bar open 18:00 to 06:00.</p>}
    {enabled && <>
      <p className="text-sm text-muted-foreground">Reports assign activity to the day it opens until the next reporting day begins. Overnight closing times carry into the next morning. Closed days retain any recorded activity; the preceding overnight session stays on its opening day.</p>
      <div className="divide-y">
        {DAY_ORDER.map(({ key, label }) => {
          const day = schedule[key] || { open: '00:00', close: '00:00', closed: false }
          const open = toTimeInput(day.open, '00:00')
          const close = toTimeInput(day.close, '00:00')
          const hint = day.closed ? null
            : open === close ? 'Open 24 hours'
            : close === '00:00' ? (open === '00:00' ? 'Open 24 hours' : 'Closes at midnight')
            : close < open ? 'Closes after midnight'
            : null
          return <div key={key} className="grid min-w-0 gap-3 py-3 sm:grid-cols-[minmax(120px,1fr)_minmax(0,2fr)]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-sm font-medium">{label}</span>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4" checked={day.closed} onChange={(event) => updateDay(key, { closed: event.target.checked })} aria-label={`${label} closed`} />Closed</label>
            </div>
            {!day.closed ? <div className="min-w-0">
              <div className="grid min-w-0 grid-cols-2 gap-3">
                <div className="min-w-0"><Label className="text-xs" htmlFor={`${id}-${key}-open`}>Opens</Label><Input id={`${id}-${key}-open`} aria-label={`${label} opening`} className="w-full min-w-0" type="time" value={open} onChange={(event) => updateDay(key, { open: event.target.value })} /></div>
                <div className="min-w-0"><Label className="text-xs" htmlFor={`${id}-${key}-close`}>Closes</Label><Input id={`${id}-${key}-close`} aria-label={`${label} closing`} className="w-full min-w-0" type="time" value={close} onChange={(event) => updateDay(key, { close: event.target.value })} /></div>
              </div>
              {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
            </div> : <p className="self-center text-sm text-muted-foreground">No trading this day</p>}
          </div>
        })}
      </div>
    </>}
  </fieldset>
}
