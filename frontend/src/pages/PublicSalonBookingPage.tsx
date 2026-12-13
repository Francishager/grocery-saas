import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { CalendarDays, CheckCircle2, Clock, Loader2, MapPin, Phone, Scissors, User } from 'lucide-react'

type Service = { id: string; name: string; description?: string | null; price: number; image?: string | null; serviceCategory?: string | null; estimatedHours?: number | null; durationMinutes: number; category?: { name: string } | null }
type Stylist = { id: string; name: string; role?: string | null; skills?: string[]; specializations?: string[] }
type SlotTech = { id: string; name: string }
type Slot = { time: string; technicians: SlotTech[] }
type BookingInfo = {
  business: { name: string; slug: string; logo?: string | null; address?: string | null; phone?: string | null }
  enabled: boolean
  instructions?: string | null
  allowStylistChoice: boolean
  bookingWindowDays: number
  services: Service[]
  stylists: Stylist[]
}
type Confirmation = { businessName: string; customerName: string; service: string; stylist: string; date: string; time: string; endTime: string; price: number }

const ANY_STYLIST = '__any__'

function formatPrice(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function todayKey(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return d.toISOString().slice(0, 10)
}

export default function PublicSalonBookingPage() {
  const { slug } = useParams()
  const [info, setInfo] = useState<BookingInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [serviceId, setServiceId] = useState('')
  const [stylistId, setStylistId] = useState(ANY_STYLIST)
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState('')
  const [time, setTime] = useState('')

  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const [waitlistOpen, setWaitlistOpen] = useState(false)
  const [waitlistDone, setWaitlistDone] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api.get<BookingInfo>(`/api/public/salon/${encodeURIComponent(slug || '')}`, { skipAuth: true })
      .then(data => { if (active) setInfo(data) })
      .catch(() => { if (active) setError('Online booking is not available for this business.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [slug])

  const service = useMemo(() => info?.services.find(s => s.id === serviceId) || null, [info, serviceId])
  const maxDate = useMemo(() => info ? todayKey(info.bookingWindowDays) : '', [info])

  useEffect(() => {
    setTime('')
    setSlots([])
    setSlotsError('')
    if (!serviceId || !date) return
    let active = true
    setSlotsLoading(true)
    const params = new URLSearchParams({ date, productId: serviceId })
    if (stylistId !== ANY_STYLIST) params.set('technicianId', stylistId)
    api.get<{ slots: Slot[] }>(`/api/public/salon/${encodeURIComponent(slug || '')}/availability?${params}`, { skipAuth: true })
      .then(data => { if (active) setSlots(data.slots || []) })
      .catch(err => { if (active) setSlotsError(err?.message || 'Could not load available times.') })
      .finally(() => { if (active) setSlotsLoading(false) })
    return () => { active = false }
  }, [slug, serviceId, stylistId, date])

  async function submitBooking() {
    if (submitting) return
    setSubmitError('')
    if (!customerName.trim()) return setSubmitError('Please enter your name.')
    if (!customerPhone.trim() && !customerEmail.trim()) return setSubmitError('Please enter a phone number or email.')
    if (!time) return setSubmitError('Please choose a time.')
    setSubmitting(true)
    try {
      const result = await api.post<Confirmation>(`/api/public/salon/${encodeURIComponent(slug || '')}/bookings`, {
        skipAuth: true,
        body: {
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim() || undefined,
          productId: serviceId,
          technicianId: stylistId === ANY_STYLIST ? undefined : stylistId,
          date,
          time,
          notes: notes.trim() || undefined,
        },
      })
      setConfirmation(result)
    } catch (err: any) {
      setSubmitError(err?.message || 'Could not complete your booking. Please try another time.')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitWaitlist() {
    if (submitting) return
    setSubmitError('')
    if (!customerName.trim()) return setSubmitError('Please enter your name.')
    if (!customerPhone.trim() && !customerEmail.trim()) return setSubmitError('Please enter a phone number or email.')
    setSubmitting(true)
    try {
      await api.post(`/api/public/salon/${encodeURIComponent(slug || '')}/waitlist`, {
        skipAuth: true,
        body: {
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim() || undefined,
          productId: serviceId || undefined,
          preferredDate: date || undefined,
          preferredTime: time || undefined,
          notes: notes.trim() || undefined,
        },
      })
      setWaitlistDone(true)
    } catch (err: any) {
      setSubmitError(err?.message || 'Could not join the waitlist. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-50"><Loader2 className="h-8 w-8 animate-spin text-pink-600" /></div>
  }
  if (error || !info) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
          <Scissors className="mx-auto mb-4 h-10 w-10 text-slate-300" />
          <h1 className="text-xl font-semibold text-slate-900">Booking unavailable</h1>
          <p className="mt-2 text-sm text-slate-500">{error || 'This business does not offer online booking.'}</p>
        </div>
      </div>
    )
  }
  if (!info.enabled) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
          <Scissors className="mx-auto mb-4 h-10 w-10 text-slate-300" />
          <h1 className="text-xl font-semibold text-slate-900">{info.business.name}</h1>
          <p className="mt-2 text-sm text-slate-500">Online booking is currently closed. Please contact the business directly{info.business.phone ? ` at ${info.business.phone}` : ''} to make an appointment.</p>
        </div>
      </div>
    )
  }
  if (confirmation) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm">
          <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-500" />
          <h1 className="text-2xl font-bold text-slate-900">Booking confirmed</h1>
          <p className="mt-2 text-sm text-slate-500">{info.business.name} will see your appointment. Please arrive a few minutes early.</p>
          <div className="mt-6 space-y-2 rounded-xl bg-slate-50 p-5 text-left text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Service</span><span className="font-medium">{confirmation.service}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">With</span><span className="font-medium">{confirmation.stylist}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Date</span><span className="font-medium">{confirmation.date}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Time</span><span className="font-medium">{confirmation.time} – {confirmation.endTime}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Price</span><span className="font-medium">{formatPrice(confirmation.price)}</span></div>
          </div>
          <Button className="mt-6" variant="outline" onClick={() => { setConfirmation(null); setServiceId(''); setStylistId(ANY_STYLIST); setDate(''); setTime(''); setCustomerName(''); setCustomerPhone(''); setCustomerEmail(''); setNotes('') }}>Book another appointment</Button>
        </div>
      </div>
    )
  }

  const step = !serviceId ? 1 : !date ? 2 : !time ? 3 : 4
  const selectedSlot = slots.find(s => s.time === time)

  return (
    <div className="min-h-screen bg-gradient-to-b from-pink-50 to-slate-50 py-10">
      <div className="mx-auto w-full max-w-2xl px-4">
        <div className="mb-8 text-center">
          {info.business.logo ? <img src={info.business.logo} alt={info.business.name} className="mx-auto mb-3 h-16 w-16 rounded-2xl object-cover" /> : <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-pink-100"><Scissors className="h-8 w-8 text-pink-600" /></div>}
          <h1 className="text-2xl font-bold text-slate-900">{info.business.name}</h1>
          <p className="mt-1 text-sm text-slate-500">Book your appointment online</p>
          {(info.business.address || info.business.phone) && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-500">
              {info.business.address && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{info.business.address}</span>}
              {info.business.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{info.business.phone}</span>}
            </div>
          )}
        </div>

        <div className="mb-6 flex items-center justify-center gap-2 text-xs font-medium">
          {['Service', 'Date', 'Time', 'Details'].map((label, i) => (
            <div key={label} className="flex items-center gap-2">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full ${step > i ? 'bg-pink-600 text-white' : 'bg-slate-200 text-slate-500'}`}>{i + 1}</span>
              <span className={step > i ? 'text-slate-900' : 'text-slate-400'}>{label}</span>
              {i < 3 && <span className="mx-1 h-px w-6 bg-slate-300" />}
            </div>
          ))}
        </div>

        <div className="rounded-2xl border bg-white p-6 shadow-sm">
          {info.instructions && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{info.instructions}</p>}

          {!serviceId && (
            <div>
              <h2 className="mb-4 text-lg font-semibold">Choose a service</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {info.services.map(s => (
                  <button key={s.id} onClick={() => setServiceId(s.id)} className="rounded-xl border p-4 text-left transition hover:border-pink-400 hover:shadow-sm">
                    {s.image && <img src={s.image} alt="" className="mb-3 h-24 w-full rounded-lg object-cover" />}
                    <div className="font-medium text-slate-900">{s.name}</div>
                    {s.category?.name || s.serviceCategory ? <div className="text-xs text-slate-400">{s.category?.name || s.serviceCategory}</div> : null}
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-sm font-semibold text-pink-700">{formatPrice(s.price)}</span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Clock className="h-3.5 w-3.5" />{s.durationMinutes >= 60 ? `${Math.floor(s.durationMinutes / 60)}h${s.durationMinutes % 60 ? ` ${s.durationMinutes % 60}m` : ''}` : `${s.durationMinutes}m`}</span>
                    </div>
                  </button>
                ))}
              </div>
              {info.services.length === 0 && <p className="text-sm text-slate-500">No services are available for online booking yet.</p>}
            </div>
          )}

          {serviceId && !date && (
            <div>
              <button onClick={() => setServiceId('')} className="mb-3 text-sm text-pink-600 hover:underline">← Change service</button>
              <h2 className="mb-4 text-lg font-semibold">Choose a date</h2>
              <Input type="date" min={todayKey()} max={maxDate} value={date} onChange={e => setDate(e.target.value)} className="max-w-xs" />
            </div>
          )}

          {serviceId && date && !time && (
            <div>
              <button onClick={() => setDate('')} className="mb-3 text-sm text-pink-600 hover:underline">← Change date</button>
              <div className="mb-4 flex items-center gap-2">
                <h2 className="text-lg font-semibold">{service?.name}</h2>
                <Badge variant="secondary">{formatPrice(service?.price || 0)}</Badge>
              </div>

              {info.allowStylistChoice && info.stylists.length > 0 && (
                <div className="mb-5">
                  <Label className="mb-2 block text-sm font-medium">Preferred team member</Label>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => setStylistId(ANY_STYLIST)} className={`rounded-full border px-4 py-1.5 text-sm ${stylistId === ANY_STYLIST ? 'border-pink-600 bg-pink-600 text-white' : 'border-slate-300 text-slate-600 hover:border-pink-400'}`}>Anyone available</button>
                    {info.stylists.map(st => (
                      <button key={st.id} onClick={() => setStylistId(st.id)} className={`rounded-full border px-4 py-1.5 text-sm ${stylistId === st.id ? 'border-pink-600 bg-pink-600 text-white' : 'border-slate-300 text-slate-600 hover:border-pink-400'}`}>{st.name}</button>
                    ))}
                  </div>
                </div>
              )}

              <Label className="mb-2 flex items-center gap-1 text-sm font-medium"><CalendarDays className="h-4 w-4" />Available times for {date}</Label>
              {slotsLoading && <div className="flex items-center gap-2 py-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading times…</div>}
              {slotsError && <p className="py-4 text-sm text-red-600">{slotsError}</p>}
              {!slotsLoading && !slotsError && slots.length === 0 && (
                <div className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600">
                  <p className="font-medium">No open slots on this date.</p>
                  <p className="mt-1">Try another day, or join the waitlist and we'll contact you when a slot opens.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => setWaitlistOpen(true)}>Join the waitlist</Button>
                </div>
              )}
              {!slotsLoading && slots.length > 0 && (
                <div className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                  {slots.map(s => (
                    <button key={s.time} onClick={() => setTime(s.time)} className={`rounded-lg border px-3 py-2 text-sm font-medium ${time === s.time ? 'border-pink-600 bg-pink-600 text-white' : 'border-slate-200 text-slate-700 hover:border-pink-400'}`}>
                      {s.time}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {serviceId && date && time && (
            <div>
              <button onClick={() => setTime('')} className="mb-3 text-sm text-pink-600 hover:underline">← Change time</button>
              <div className="mb-4 flex items-center gap-2">
                <h2 className="text-lg font-semibold">Your details</h2>
                <Badge variant="secondary">{selectedSlot?.technicians.length === 1 ? selectedSlot.technicians[0].name : 'First available'}</Badge>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="bk-name" className="mb-1 flex items-center gap-1 text-sm"><User className="h-3.5 w-3.5" />Full name *</Label>
                  <Input id="bk-name" value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Your name" />
                </div>
                <div>
                  <Label htmlFor="bk-phone" className="mb-1 text-sm">Phone</Label>
                  <Input id="bk-phone" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} placeholder="e.g. 0772 000 000" />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="bk-email" className="mb-1 text-sm">Email</Label>
                  <Input id="bk-email" type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} placeholder="you@example.com" />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="bk-notes" className="mb-1 text-sm">Notes for the team (optional)</Label>
                  <Textarea id="bk-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Anything we should know before your visit" rows={3} />
                </div>
              </div>
              <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">{service?.name}</span><span className="font-medium">{formatPrice(service?.price || 0)}</span></div>
                <div className="mt-1 flex justify-between text-slate-500"><span>{date} at {time}</span><span>{service?.durationMinutes ?? 60} min</span></div>
              </div>
              {submitError && <p className="mt-3 text-sm text-red-600">{submitError}</p>}
              <div className="mt-5 flex gap-3">
                <Button onClick={submitBooking} disabled={submitting} className="flex-1 bg-pink-600 hover:bg-pink-700">
                  {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                  Confirm booking
                </Button>
                <Button variant="outline" onClick={() => setWaitlistOpen(true)}>Can't make it? Join waitlist</Button>
              </div>
            </div>
          )}
        </div>

        {waitlistOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setWaitlistOpen(false)}>
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" onClick={e => e.stopPropagation()}>
              {waitlistDone ? (
                <div className="text-center">
                  <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-emerald-500" />
                  <h3 className="text-lg font-semibold">You're on the list</h3>
                  <p className="mt-1 text-sm text-slate-500">{info.business.name} will contact you when a matching slot opens.</p>
                  <Button className="mt-4" variant="outline" onClick={() => { setWaitlistOpen(false); setWaitlistDone(false) }}>Close</Button>
                </div>
              ) : (
                <>
                  <h3 className="text-lg font-semibold">Join the waitlist</h3>
                  <p className="mt-1 text-sm text-slate-500">Leave your details and preferred time — we'll reach out when a slot opens.</p>
                  <div className="mt-4 space-y-3">
                    <Input placeholder="Full name *" value={customerName} onChange={e => setCustomerName(e.target.value)} />
                    <Input placeholder="Phone" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} />
                    <Input placeholder="Email" type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} />
                    {submitError && <p className="text-sm text-red-600">{submitError}</p>}
                    <div className="flex gap-3">
                      <Button variant="outline" className="flex-1" onClick={() => { setWaitlistOpen(false); setSubmitError('') }}>Cancel</Button>
                      <Button className="flex-1 bg-pink-600 hover:bg-pink-700" onClick={submitWaitlist} disabled={submitting}>{submitting ? 'Saving…' : 'Join waitlist'}</Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
