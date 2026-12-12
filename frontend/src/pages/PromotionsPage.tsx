import { useEffect, useState } from 'react'
import { Pencil, Plus, Tag, Trash2 } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { inventoryApi } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { useOnlineStatus } from '@/db/hooks'

interface Promotion {
  id: string
  name: string
  description?: string | null
  productId?: string | null
  product?: { id: string; name: string; price: number } | null
  promoUnit?: string | null
  promoType: 'percent_off' | 'price_override' | 'bulk_price'
  discountPercent?: number | null
  promoPrice?: number | null
  bundleSize?: number | null
  bundlePrice?: number | null
  minQuantity: number
  startTime?: string | null
  endTime?: string | null
  daysOfWeek?: string | null
  startDate?: string | null
  endDate?: string | null
  isActive: boolean
}

interface ProductOption {
  id: string
  name: string
  price?: number
  baseUnit?: string
  contentsUnit?: string | null
  contentsPerBaseUnit?: number | null
  units?: { unitName: string; conversionFactor?: number }[]
}

const emptyForm = {
  name: '', description: '', productId: '', promoUnit: '', promoType: 'percent_off' as Promotion['promoType'],
  discountPercent: '', promoPrice: '', bundleSize: '', bundlePrice: '', minQuantity: '1',
  startTime: '', endTime: '', daysOfWeek: '', startDate: '', endDate: '',
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function describe(p: Promotion) {
  const unit = p.promoUnit ? ` ${p.promoUnit}` : ''
  if (p.promoType === 'percent_off') return `${p.discountPercent}% off`
  if (p.promoType === 'price_override') return `flat ${p.promoUnit ? `${p.promoPrice} per ${p.promoUnit}` : p.promoPrice}`
  return `${p.bundleSize}${unit} for ${p.bundlePrice}`
}

function scheduleLabel(p: Promotion) {
  const parts: string[] = []
  if (p.daysOfWeek) {
    const days = p.daysOfWeek.split(',').map((d) => DAY_LABELS[Number(d.trim())]).filter(Boolean).join(', ')
    parts.push(days)
  }
  if (p.startTime && p.endTime) parts.push(`${p.startTime}–${p.endTime}`)
  if (p.startDate || p.endDate) parts.push(`${p.startDate ? p.startDate.slice(0, 10) : '…'} → ${p.endDate ? p.endDate.slice(0, 10) : '…'}`)
  return parts.length ? parts.join(' · ') : 'Always'
}

export default function PromotionsPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Promotion | null>(null)
  const [form, setForm] = useState(emptyForm)
  const { toast } = useToast()
  const { hasPermission } = useAuth()
  const canManage = hasPermission('canEditSettings')
  const online = useOnlineStatus()

  const load = async () => {
    try {
      const res = await apiFetch('/api/promotions')
      if (res.ok) {
        const data = await res.json()
        setPromotions(data.promotions || [])
      }
    } catch { /* offline */ } finally { setLoading(false) }
  }

  useEffect(() => {
    load()
    if (online) {
      inventoryApi.list().then((items: any[]) =>
        setProducts((items || []).map((p: any) => ({
          id: p.id, name: p.product_name || p.name, price: p.selling_price ?? p.price ?? p.unit_price,
          baseUnit: p.baseUnit, contentsUnit: p.contentsUnit, contentsPerBaseUnit: p.contentsPerBaseUnit,
          units: p.units || [],
        })))
      ).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online])

  const selectedProduct = products.find((p) => p.id === form.productId)
  const dealUnits = selectedProduct
    ? [...new Set([selectedProduct.baseUnit, selectedProduct.contentsUnit, ...(selectedProduct.units || []).map((u) => u.unitName)].filter(Boolean))] as string[]
    : []

  const openCreate = () => { setEditing(null); setForm(emptyForm); setShowForm(true) }
  const openEdit = (p: Promotion) => {
    setEditing(p)
    setForm({
      name: p.name, description: p.description || '', productId: p.productId || '', promoUnit: p.promoUnit || '', promoType: p.promoType,
      discountPercent: p.discountPercent != null ? String(p.discountPercent) : '',
      promoPrice: p.promoPrice != null ? String(p.promoPrice) : '',
      bundleSize: p.bundleSize != null ? String(p.bundleSize) : '',
      bundlePrice: p.bundlePrice != null ? String(p.bundlePrice) : '',
      minQuantity: String(p.minQuantity || 1),
      startTime: p.startTime || '', endTime: p.endTime || '', daysOfWeek: p.daysOfWeek || '',
      startDate: p.startDate ? p.startDate.slice(0, 10) : '', endDate: p.endDate ? p.endDate.slice(0, 10) : '',
    })
    setShowForm(true)
  }

  const payload = () => ({
    name: form.name,
    description: form.description || null,
    productId: form.productId || null,
    promoUnit: form.promoUnit || null,
    promoType: form.promoType,
    discountPercent: form.discountPercent === '' ? undefined : Number(form.discountPercent),
    promoPrice: form.promoPrice === '' ? undefined : Number(form.promoPrice),
    bundleSize: form.bundleSize === '' ? undefined : Number(form.bundleSize),
    bundlePrice: form.bundlePrice === '' ? undefined : Number(form.bundlePrice),
    minQuantity: form.minQuantity === '' ? 1 : Number(form.minQuantity),
    startTime: form.startTime || null,
    endTime: form.endTime || null,
    daysOfWeek: form.daysOfWeek || null,
    startDate: form.startDate || null,
    endDate: form.endDate || null,
  })

  const handleSave = async () => {
    if (!form.name.trim()) { toast({ variant: 'destructive', title: 'Promotion name is required' }); return }
    setSaving(true)
    try {
      const res = await apiFetch(editing ? `/api/promotions/${editing.id}` : '/api/promotions', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload()),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to save promotion')
      toast({ title: editing ? 'Promotion updated' : 'Promotion created' })
      setShowForm(false)
      load()
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Save failed', description: err?.message })
    } finally { setSaving(false) }
  }

  const handleToggle = async (p: Promotion) => {
    try {
      const res = await apiFetch(`/api/promotions/${p.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !p.isActive }),
      })
      if (res.ok) load()
    } catch { /* ignore */ }
  }

  const handleDelete = async (p: Promotion) => {
    try {
      const res = await apiFetch(`/api/promotions/${p.id}`, { method: 'DELETE' })
      if (res.ok) { toast({ title: 'Promotion deleted' }); load() }
    } catch { /* ignore */ }
  }

  if (loading) return <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2"><Tag className="h-7 w-7" />Sales Promotions</h1>
          <p className="text-muted-foreground">General basket deals and product discounts applied automatically at checkout. Bar time-based offers are managed in Bar Promotions &amp; Happy Hour.</p>
        </div>
        {canManage && online && (
          <Button onClick={openCreate}><Plus className="mr-1 h-4 w-4" />New promotion</Button>
        )}
      </div>

      {!online && <p className="text-sm text-amber-600">Promotions require an internet connection to manage.</p>}

      <div className="space-y-3">
        {promotions.length === 0 && (
          <Card><CardContent className="py-10 text-center text-muted-foreground">
            No promotions yet. Create a basket deal like "6 beers for 30,000" or a flash price for any item.
          </CardContent></Card>
        )}
        {promotions.map((p) => (
          <Card key={p.id} className={!p.isActive ? 'opacity-60' : ''}>
            <CardContent className="flex items-center justify-between gap-4 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium truncate">{p.name}</p>
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{describe(p)}</span>
                  {p.minQuantity > 1 && <span className="rounded bg-muted px-2 py-0.5 text-xs">min {p.minQuantity}</span>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground truncate">
                  {p.product ? p.product.name : 'All items'} · {scheduleLabel(p)}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Switch checked={!!p.isActive} disabled={!canManage || !online} onCheckedChange={() => handleToggle(p)} aria-label={`Toggle ${p.name}`} />
                {canManage && (
                  <>
                    <button onClick={() => openEdit(p)} className="text-muted-foreground hover:text-primary" aria-label={`Edit ${p.name}`}><Pencil className="h-4 w-4" /></button>
                    <button onClick={() => handleDelete(p)} className="text-muted-foreground hover:text-red-600" aria-label={`Delete ${p.name}`}><Trash2 className="h-4 w-4" /></button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowForm(false)}>
          <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <CardHeader><CardTitle>{editing ? 'Edit promotion' : 'New promotion'}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2">
                  <Label>Promotion name *</Label>
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Beer Crate Deal, Flash Friday" />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>Applies to</Label>
                  <select value={form.productId} onChange={(e) => {
                    const pid = e.target.value
                    const prod = products.find((p) => p.id === pid)
                    const defaultUnit = prod?.contentsUnit || prod?.baseUnit || ''
                    setForm({ ...form, productId: pid, promoUnit: pid ? defaultUnit : '' })
                  }} className="w-full rounded-md border px-3 py-2">
                    <option value="">All items</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                {form.productId && dealUnits.length > 0 && (
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Deal counted per</Label>
                    <select value={form.promoUnit} onChange={(e) => setForm({ ...form, promoUnit: e.target.value })} className="w-full rounded-md border px-3 py-2">
                      {dealUnits.map((u) => <option key={u} value={u}>{u}{u === selectedProduct?.contentsUnit ? ' (contents)' : u === selectedProduct?.baseUnit ? ' (package)' : ''}</option>)}
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {selectedProduct?.baseUnit && selectedProduct?.contentsUnit && selectedProduct?.contentsPerBaseUnit
                        ? `This product is stocked as ${selectedProduct.baseUnit}s containing ${selectedProduct.contentsPerBaseUnit} ${selectedProduct.contentsUnit}s — pick which one the deal counts.`
                        : 'The unit the bundle size, minimum quantity and prices are counted in.'}
                    </p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Deal type *</Label>
                  <select value={form.promoType} onChange={(e) => setForm({ ...form, promoType: e.target.value as Promotion['promoType'] })} className="w-full rounded-md border px-3 py-2">
                    <option value="bulk_price">Basket deal — N items for a set price</option>
                    <option value="price_override">Flash price — flat unit price</option>
                    <option value="percent_off">Percentage off</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label>Minimum quantity{form.promoUnit ? ` (${form.promoUnit})` : ''}</Label>
                  <Input type="number" min={1} value={form.minQuantity} onChange={(e) => setForm({ ...form, minQuantity: e.target.value })} />
                </div>
                {form.promoType === 'percent_off' && (
                  <div className="space-y-2">
                    <Label>Discount (%) *</Label>
                    <Input type="number" step="any" min={0} max={100} value={form.discountPercent} onChange={(e) => setForm({ ...form, discountPercent: e.target.value })} placeholder="20" />
                  </div>
                )}
                {form.promoType === 'price_override' && (
                  <div className="space-y-2">
                    <Label>Promo unit price *</Label>
                    <Input type="number" step="any" min={0} value={form.promoPrice} onChange={(e) => setForm({ ...form, promoPrice: e.target.value })} placeholder="e.g. 3000" />
                  </div>
                )}
                {form.promoType === 'bulk_price' && (
                  <>
                    <div className="space-y-2">
                      <Label>Bundle size{form.promoUnit ? ` (${form.promoUnit})` : ''} *</Label>
                      <Input type="number" min={1} value={form.bundleSize} onChange={(e) => setForm({ ...form, bundleSize: e.target.value })} placeholder="6" />
                    </div>
                    <div className="space-y-2">
                      <Label>Bundle total price *</Label>
                      <Input type="number" step="any" min={0} value={form.bundlePrice} onChange={(e) => setForm({ ...form, bundlePrice: e.target.value })} placeholder="30000" />
                    </div>
                  </>
                )}
              </div>

              <div className="rounded-md border p-4 space-y-3">
                <p className="text-sm font-medium">Schedule (optional)</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Days</Label>
                    <div className="flex flex-wrap gap-2">
                      {DAY_LABELS.map((d, i) => {
                        const active = (form.daysOfWeek || '').split(',').includes(String(i))
                        return (
                          <button key={d} type="button"
                            onClick={() => {
                              const set = new Set((form.daysOfWeek || '').split(',').map((x) => x.trim()).filter(Boolean))
                              if (set.has(String(i))) set.delete(String(i)); else set.add(String(i))
                              setForm({ ...form, daysOfWeek: [...set].sort().join(',') })
                            }}
                            className={`rounded px-2 py-1 text-xs border ${active ? 'bg-primary text-primary-foreground' : 'bg-background'}`}>
                            {d}
                          </button>
                        )
                      })}
                    </div>
                    <p className="text-xs text-muted-foreground">No days selected = every day</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>From</Label>
                      <Input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>To</Label>
                      <Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
                    </div>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Start date</Label>
                    <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label>End date</Label>
                    <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Description (optional)</Label>
                <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Shown to staff managing promotions" />
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
                <Button onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save promotion'}</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
