import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ImagePlus, MessageSquareQuote, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appConfirm, appNotify } from '@/lib/appFeedback'
import AdvisorMarkdown from '@/components/AdvisorMarkdown'

type Testimonial = { id: string; personName: string; businessName: string; businessType: string | null; quote: string; imageUrl: string | null; published: boolean; displayOrder: number }
type FormState = Omit<Testimonial, 'id'>
const emptyForm: FormState = { personName: '', businessName: '', businessType: '', quote: '', imageUrl: null, published: false, displayOrder: 0 }

export default function PublicTestimonialsPage() {
  const [items, setItems] = useState<Testimonial[]>([])
  const [form, setForm] = useState<FormState>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  useEffect(() => {
    if (!imageFile) { setImagePreview(form.imageUrl || null); return }
    const url = URL.createObjectURL(imageFile)
    setImagePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [imageFile, form.imageUrl])
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await apiFetch('/api/public/testimonials/manage')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not load testimonials.')
      setItems(data.testimonials || [])
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not load testimonials.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const reset = () => { setEditingId(null); setForm(emptyForm); setImageFile(null) }
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true)
    try {
      const payload = { ...form, published: imageFile ? false : form.published }
      const response = await apiFetch(editingId ? `/api/public/testimonials/${editingId}` : '/api/public/testimonials', { method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save testimonial.')
      const testimonialId = editingId || data.testimonial?.id
      if (imageFile && testimonialId) {
        const payload = new FormData(); payload.append('image', imageFile)
        const uploadResponse = await apiFetch(`/api/public/testimonials/${testimonialId}/image`, { method: 'POST', body: payload })
        const uploadResult = await uploadResponse.json().catch(() => ({}))
        if (!uploadResponse.ok) throw new Error(uploadResult.error || 'Testimonial saved, but the image upload failed.')
        if (form.published) {
          const publishResponse = await apiFetch(`/api/public/testimonials/${testimonialId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
          const publishResult = await publishResponse.json().catch(() => ({}))
          if (!publishResponse.ok) throw new Error(publishResult.error || 'Photo uploaded, but the testimonial could not be published.')
        }
      }
      appNotify(editingId ? 'Testimonial updated.' : 'Testimonial added.')
      reset(); await load()
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not save testimonial.') }
    finally { setSaving(false) }
  }
  const edit = (item: Testimonial) => { setEditingId(item.id); setImageFile(null); setForm({ personName: item.personName, businessName: item.businessName, businessType: item.businessType || '', quote: item.quote, imageUrl: item.imageUrl, published: item.published, displayOrder: item.displayOrder }); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const removeImage = async () => {
    if (!editingId || !form.imageUrl) { setImageFile(null); setImagePreview(null); setForm(current => ({ ...current, imageUrl: null })); return }
    try {
      const response = await apiFetch(`/api/public/testimonials/${editingId}/image`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not remove testimonial image.')
      setImageFile(null); setImagePreview(null); setForm(current => ({ ...current, imageUrl: null }))
      setItems(current => current.map(item => item.id === editingId ? { ...item, imageUrl: null } : item))
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not remove testimonial image.') }
  }
  const remove = async (item: Testimonial) => {
    if (!(await appConfirm(`Remove the testimonial from ${item.businessName}?`))) return
    try {
      const response = await apiFetch(`/api/public/testimonials/${item.id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not remove testimonial.')
      setItems(current => current.filter(row => row.id !== item.id))
      if (editingId === item.id) reset()
      appNotify('Testimonial removed.')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not remove testimonial.') }
  }

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-teal-700">Public website content</p><h1 className="mt-1 text-2xl font-semibold">Testimonials</h1><p className="mt-1 text-sm text-muted-foreground">Add wording and photos you have permission to share. Publishing makes the testimonial visible on the public homepage; you can change or remove it at any time.</p></div><button className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button></header>
    <form onSubmit={submit} className="grid gap-4 rounded-md border bg-card p-4 sm:grid-cols-2"><div className="flex items-center justify-between sm:col-span-2"><h2 className="font-semibold">{editingId ? 'Edit testimonial' : 'Add testimonial'}</h2>{editingId && <button type="button" onClick={reset} className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted"><X className="h-4 w-4" />Cancel edit</button>}</div>
      <label className="grid gap-1.5 text-sm font-medium">Customer name<input required maxLength={120} value={form.personName} onChange={event => setForm({ ...form, personName: event.target.value })} className="h-10 rounded-md border bg-background px-3 font-normal" /></label>
      <label className="grid gap-1.5 text-sm font-medium">Business name<input required maxLength={160} value={form.businessName} onChange={event => setForm({ ...form, businessName: event.target.value })} className="h-10 rounded-md border bg-background px-3 font-normal" /></label>
      <label className="grid gap-1.5 text-sm font-medium">Business type (optional)<input maxLength={100} value={form.businessType || ''} onChange={event => setForm({ ...form, businessType: event.target.value })} className="h-10 rounded-md border bg-background px-3 font-normal" /></label>
      <label className="grid gap-1.5 text-sm font-medium">Display order<input type="number" min={0} max={10000} value={form.displayOrder} onChange={event => setForm({ ...form, displayOrder: Number(event.target.value) })} className="h-10 rounded-md border bg-background px-3 font-normal" /></label>
      <div className="grid gap-2 sm:col-span-2"><span className="text-sm font-medium">Customer or business photo</span><div className="flex flex-wrap items-center gap-4">{imagePreview && <img src={imagePreview} alt="Testimonial preview" className="h-20 w-20 rounded-md border object-cover" />}<label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted"><ImagePlus className="h-4 w-4" />{imageFile ? 'Choose another image' : 'Upload photo'}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => setImageFile(event.target.files?.[0] || null)} /></label>{imagePreview && <button type="button" onClick={() => void removeImage()} className="h-10 rounded-md px-3 text-sm text-destructive hover:bg-destructive/10">Remove image</button>}<small className="text-xs text-muted-foreground">JPG, PNG or WebP, up to 5 MB.</small></div></div>
      <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Approved quote<textarea required minLength={12} maxLength={1200} rows={4} value={form.quote} onChange={event => setForm({ ...form, quote: event.target.value })} className="resize-y rounded-md border bg-background px-3 py-2 font-normal" placeholder="Use the customer's approved wording." /><small className="font-normal text-muted-foreground">Formatting supported: **bold**, *italic*, and line breaks.</small></label>
      <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.published} onChange={event => setForm({ ...form, published: event.target.checked })} className="mt-1" /><span><strong>Publish on homepage</strong><small className="block text-muted-foreground">Use this once the quote and photo are approved for public sharing. No additional customer review step is required in JibuSales.</small></span></label>
      <button type="submit" disabled={saving} className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 sm:col-span-2">{saving ? 'Saving…' : editingId ? <><Pencil className="h-4 w-4" />Save changes</> : <><Plus className="h-4 w-4" />Add testimonial</>}</button>
    </form>
    {loading ? <p className="py-10 text-center text-sm text-muted-foreground">Loading testimonials…</p> : items.length === 0 ? <div className="grid justify-items-center gap-2 py-12 text-center text-muted-foreground"><MessageSquareQuote className="h-8 w-8 opacity-40" /><p className="text-sm">No testimonials yet. Add a customer-approved quote above.</p></div> : <div className="divide-y rounded-md border">{items.map(item => <article key={item.id} className="flex flex-wrap items-start justify-between gap-4 p-4">{item.imageUrl && <img src={item.imageUrl} alt={`${item.personName} from ${item.businessName}`} className="h-16 w-16 rounded-md border object-cover" />}<div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{item.personName}</strong><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${item.published ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground'}`}>{item.published ? 'Published' : 'Draft'}</span></div><p className="mt-1 text-xs text-muted-foreground">{item.businessName}{item.businessType ? ` · ${item.businessType}` : ''}</p><blockquote className="mt-3 text-sm leading-6">“<AdvisorMarkdown>{item.quote}</AdvisorMarkdown>”</blockquote></div><div className="flex shrink-0 gap-2"><button onClick={() => edit(item)} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted"><Pencil className="h-4 w-4" />Edit</button><button onClick={() => void remove(item)} aria-label={`Remove testimonial from ${item.businessName}`} className="grid h-9 w-9 place-items-center rounded-md border text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></button></div></article>)}</div>}
  </section>
}
