import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Boxes, Loader2, MapPin, Plus, Warehouse } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/use-toast'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Branch = { id: string; name: string; isPrimary?: boolean }
type Storehouse = { id: string; name: string; address?: string | null; isActive: boolean; branch?: Branch; _count?: { stocks: number } }
type Product = { id: string; name: string; sku?: string | null; barcode?: string | null; baseUnit: string; quantity: number | string }
type StorehouseStock = { id: string; quantity: number | string; product: Product }
type Movement = { id: string; direction: string; quantity: number | string; reference?: string | null; notes?: string | null; createdAt: string; product: { name: string; baseUnit: string }; actorId?: string | null }

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Request failed')
  return body
}

const qty = (value: number | string | null | undefined) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 6 })

export default function StorehousePage() {
  const { hasPermission } = useAuth()
  const { toast } = useToast()
  const canManage = hasPermission(['canCreateStorehouse', 'canEditStorehouse', 'canDeleteStorehouse'])
  const canTransfer = hasPermission('canTransferStorehouseStock')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [branches, setBranches] = useState<Branch[]>([])
  const [branchId, setBranchId] = useState('')
  const [storehouses, setStorehouses] = useState<Storehouse[]>([])
  const [storehouseId, setStorehouseId] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [stocks, setStocks] = useState<StorehouseStock[]>([])
  const [movements, setMovements] = useState<Movement[]>([])
  const [locationOpen, setLocationOpen] = useState(false)
  const [editing, setEditing] = useState<Storehouse | null>(null)
  const [locationForm, setLocationForm] = useState({ name: '', address: '' })
  const [transferForm, setTransferForm] = useState({ productId: '', direction: 'to_storehouse', quantity: '', reference: '', notes: '' })
  const [productSearch, setProductSearch] = useState('')

  const activeStorehouses = useMemo(() => storehouses.filter(location => location.isActive), [storehouses])
  const productById = useMemo(() => new Map(products.map(product => [product.id, product])), [products])
  const stockByProduct = useMemo(() => new Map(stocks.map(stock => [stock.product.id, Number(stock.quantity)])), [stocks])

  const loadBranches = useCallback(async () => {
    const data = await readJson(await apiFetch('/api/branches/options'))
    const list: Branch[] = data.branches || []
    setBranches(list)
    setBranchId(current => current && list.some(branch => branch.id === current) ? current : list.find(branch => branch.isPrimary)?.id || list[0]?.id || '')
  }, [])

  const loadLocations = useCallback(async () => {
    if (!branchId) { setStorehouses([]); setProducts([]); setStorehouseId(''); return }
    const qs = `branchId=${encodeURIComponent(branchId)}`
    const [locationData, productData] = await Promise.all([
      readJson(await apiFetch(`/api/storehouses?${qs}`)),
      readJson(await apiFetch(`/api/storehouses/products?${qs}`)),
    ])
    const list: Storehouse[] = Array.isArray(locationData) ? locationData : []
    setStorehouses(list)
    setProducts(Array.isArray(productData) ? productData : [])
    setStorehouseId(current => list.some(location => location.id === current && location.isActive) ? current : list.find(location => location.isActive)?.id || '')
  }, [branchId])

  const loadStock = useCallback(async () => {
    if (!branchId || !storehouseId) { setStocks([]); setMovements([]); return }
    const data = await readJson(await apiFetch(`/api/storehouses/${encodeURIComponent(storehouseId)}/stock?branchId=${encodeURIComponent(branchId)}`))
    setStocks(data.stocks || [])
    setMovements(data.movements || [])
  }, [branchId, storehouseId])

  useEffect(() => {
    let active = true
    setLoading(true)
    loadBranches().catch(error => {
      if (active) toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not load branches' })
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadBranches, toast])
  useEffect(() => {
    if (!branchId) return
    let active = true
    setLoading(true)
    Promise.resolve().then(loadLocations).catch(error => {
      if (active) toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not load branch storehouses' })
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [branchId, loadLocations, toast])
  useEffect(() => {
    let active = true
    Promise.resolve().then(loadStock).catch(error => {
      if (active) toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not load storehouse stock' })
    })
    return () => { active = false }
  }, [loadStock, toast])

  const openLocation = (location?: Storehouse) => {
    setEditing(location || null)
    setLocationForm({ name: location?.name || '', address: location?.address || '' })
    setLocationOpen(true)
  }

  const saveLocation = async () => {
    if (!branchId || !locationForm.name.trim()) return toast({ variant: 'destructive', title: 'Choose a branch and enter a storehouse name' })
    setBusy(true)
    try {
      await readJson(await apiFetch(editing ? `/api/storehouses/${editing.id}` : '/api/storehouses', {
        method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branchId, name: locationForm.name, address: locationForm.address }),
      }))
      toast({ title: editing ? 'Storehouse updated' : 'Storehouse created' })
      setLocationOpen(false)
      await loadLocations()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not save storehouse' }) }
    finally { setBusy(false) }
  }

  const toggleLocation = async (location: Storehouse) => {
    setBusy(true)
    try {
      await readJson(await apiFetch(`/api/storehouses/${location.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branchId, isActive: !location.isActive }) }))
      toast({ title: location.isActive ? 'Storehouse deactivated' : 'Storehouse activated' })
      await loadLocations()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update storehouse' }) }
    finally { setBusy(false) }
  }

  const transfer = async () => {
    if (!storehouseId || !transferForm.productId || !transferForm.quantity) return toast({ variant: 'destructive', title: 'Choose a storehouse, product and quantity' })
    setBusy(true)
    try {
      await readJson(await apiFetch(`/api/storehouses/${storehouseId}/transfer`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...transferForm, branchId }),
      }))
      toast({ title: transferForm.direction === 'to_storehouse' ? 'Stock transferred to storehouse' : 'Stock transferred to selling inventory' })
      setTransferForm(current => ({ ...current, quantity: '', reference: '', notes: '' }))
      await Promise.all([loadLocations(), loadStock()])
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not transfer stock' }) }
    finally { setBusy(false) }
  }

  const currentLocation = storehouses.find(location => location.id === storehouseId)
  const selectedProduct = productById.get(transferForm.productId)
  const visibleProducts = products.filter(product => `${product.name} ${product.sku || ''} ${product.barcode || ''}`.toLowerCase().includes(productSearch.trim().toLowerCase()))

  return <div className="mx-auto w-full max-w-[1440px] space-y-5 p-3 sm:p-4 md:p-6">
    <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200"><Warehouse className="h-5 w-5" /></div><div className="min-w-0"><h1 className="text-xl font-semibold">Storehouse</h1><p className="text-sm text-muted-foreground">Keep reserve stock separate from the inventory used for sales, within the same branch.</p></div></div>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:flex sm:shrink-0 sm:items-center"><select className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm sm:w-auto sm:max-w-[220px]" value={branchId} onChange={event => { setBranchId(event.target.value); setStorehouseId('') }} aria-label="Branch">{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>{canManage && <Button className="w-full whitespace-nowrap sm:w-auto" onClick={() => openLocation()}><Plus className="mr-2 h-4 w-4" />New storehouse</Button>}</div>
    </header>

    {loading ? <div className="flex min-h-40 items-center justify-center text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Loading Storehouse…</div> : !branches.length ? <Card className="rounded-md"><CardContent className="p-8 text-center text-sm text-muted-foreground">Create or assign a branch before setting up a storehouse.</CardContent></Card> : <>
      <div className="grid min-w-0 gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Card className="min-w-0 rounded-md"><CardHeader className="flex-row items-center justify-between"><CardTitle className="text-base">Locations</CardTitle>{canManage && <Button variant="ghost" size="icon" title="Add storehouse" onClick={() => openLocation()}><Plus className="h-4 w-4" /></Button>}</CardHeader><CardContent className="min-w-0 space-y-2">
          {storehouses.map(location => <div key={location.id} className={`min-w-0 rounded-md border p-3 ${storehouseId === location.id ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30' : ''}`}>
            <button className="w-full min-w-0 text-left" onClick={() => setStorehouseId(location.id)}><div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><span className="min-w-0 flex-1 break-words font-medium">{location.name}</span><Badge className="shrink-0" variant={location.isActive ? 'default' : 'secondary'}>{location.isActive ? 'Active' : 'Inactive'}</Badge></div><span className="mt-1 flex min-w-0 items-start gap-1 break-words text-xs text-muted-foreground"><MapPin className="mt-0.5 h-3 w-3 shrink-0" />{location.address || location.branch?.name || 'Branch location'}</span></button>
            {canManage && <div className="mt-2 flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => openLocation(location)}>Edit</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void toggleLocation(location)}>{location.isActive ? 'Deactivate' : 'Activate'}</Button></div>}
          </div>)}
          {!storehouses.length && <p className="py-4 text-sm text-muted-foreground">No storehouses in this branch yet.</p>}
        </CardContent></Card>

        <div className="min-w-0 space-y-5">
          {currentLocation ? <>
            <Card className="min-w-0 rounded-md"><CardHeader><CardTitle className="flex min-w-0 items-center gap-2 text-base"><ArrowLeftRight className="h-4 w-4 shrink-0" /><span>Internal stock transfer</span></CardTitle></CardHeader><CardContent className="min-w-0 space-y-4">
              <p className="text-sm text-muted-foreground">Move stock between <strong>{currentLocation.name}</strong> and this branch’s selling inventory. This changes location balances only; it does not create a sale, purchase, or accounting entry.</p>
              {canTransfer ? <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="min-w-0"><Label>Direction</Label><select className="mt-1 h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm sm:px-3" value={transferForm.direction} onChange={event => setTransferForm(value => ({ ...value, direction: event.target.value }))}><option value="to_storehouse">Selling inventory → Storehouse</option><option value="to_selling_stock">Storehouse → Selling inventory</option></select></div>
                <div className="min-w-0"><Label>Find product</Label><Input className="mt-1 min-w-0" value={productSearch} onChange={event => setProductSearch(event.target.value)} placeholder="Search by name, SKU or barcode" /><select className="mt-2 h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm sm:px-3" value={transferForm.productId} onChange={event => setTransferForm(value => ({ ...value, productId: event.target.value }))}><option value="">Select product</option>{visibleProducts.map(product => <option key={product.id} value={product.id}>{product.name}{product.sku ? ` · ${product.sku}` : ''}</option>)}</select></div>
                <div><Label>Quantity ({selectedProduct?.baseUnit || 'base unit'})</Label><Input className="mt-1" type="number" min="0.000001" step="0.000001" value={transferForm.quantity} onChange={event => setTransferForm(value => ({ ...value, quantity: event.target.value }))} placeholder="0.000000" /></div>
                <div><Label>Reference (optional)</Label><Input className="mt-1" value={transferForm.reference} onChange={event => setTransferForm(value => ({ ...value, reference: event.target.value }))} placeholder="Stock movement reference" /></div>
                <div className="sm:col-span-2"><Label>Note (optional)</Label><Input className="mt-1" value={transferForm.notes} onChange={event => setTransferForm(value => ({ ...value, notes: event.target.value }))} placeholder="Reason for the transfer" /></div>
                <div className="flex items-end"><Button className="w-full" onClick={() => void transfer()} disabled={busy || !products.length}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowLeftRight className="mr-2 h-4 w-4" />}Transfer stock</Button></div>
              </div> : <p className="text-sm text-muted-foreground">You have view-only access. Ask the business owner to grant Storehouse transfer permission.</p>}
            </CardContent></Card>

            <Card className="rounded-md"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Boxes className="h-4 w-4" />Stock by location</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><table className="w-full min-w-[620px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Product</th><th className="p-3 text-right">Selling inventory</th><th className="p-3 text-right">Storehouse</th><th className="p-3 text-right">Selling + this storehouse</th></tr></thead><tbody>
              {products.map(product => { const storeQty = stockByProduct.get(product.id) || 0; const mainQty = Number(product.quantity || 0); return <tr key={product.id} className="border-t"><td className="p-3"><div className="font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{[product.sku, product.baseUnit].filter(Boolean).join(' · ')}</div></td><td className="p-3 text-right tabular-nums">{qty(product.quantity)} {product.baseUnit}</td><td className="p-3 text-right tabular-nums">{qty(storeQty)} {product.baseUnit}</td><td className="p-3 text-right font-medium tabular-nums">{qty(mainQty + storeQty)} {product.baseUnit}</td></tr> })}
            </tbody></table>{!products.length && <p className="p-8 text-center text-sm text-muted-foreground">No active inventory products are assigned to this branch.</p>}</CardContent></Card>

            <Card className="rounded-md"><CardHeader><CardTitle className="text-base">Recent movements</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><table className="w-full min-w-[680px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Date</th><th className="p-3">Product</th><th className="p-3">Direction</th><th className="p-3 text-right">Quantity</th><th className="p-3">Reference / note</th></tr></thead><tbody>
              {movements.map(movement => <tr key={movement.id} className="border-t"><td className="p-3 whitespace-nowrap">{new Date(movement.createdAt).toLocaleString()}</td><td className="p-3">{movement.product.name}</td><td className="p-3"><Badge variant="outline">{movement.direction === 'opening_stock' ? 'Opening stock' : movement.direction === 'to_storehouse' ? 'To storehouse' : 'To selling inventory'}</Badge></td><td className="p-3 text-right tabular-nums">{qty(movement.quantity)} {movement.product.baseUnit}</td><td className="p-3">{[movement.reference, movement.notes].filter(Boolean).join(' · ') || '—'}</td></tr>)}
            </tbody></table>{!movements.length && <p className="p-8 text-center text-sm text-muted-foreground">No stock movements recorded for this location.</p>}</CardContent></Card>
          </> : <Card className="rounded-md"><CardContent className="p-8 text-center text-sm text-muted-foreground">{activeStorehouses.length ? 'Select a storehouse to view its stock and transfers.' : 'Create a storehouse in this branch to start separating reserve stock from selling inventory.'}</CardContent></Card>}
        </div>
      </div>
    </>}

    <Dialog open={locationOpen} onOpenChange={open => { if (!open) setLocationOpen(false) }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>{editing ? 'Edit storehouse' : 'Create storehouse'}</DialogTitle><DialogDescription>Storehouses are internal stock locations within the selected branch; they are not separate branches.</DialogDescription></DialogHeader>
        <div className="space-y-4"><div><Label>Storehouse name</Label><Input className="mt-1" value={locationForm.name} onChange={event => setLocationForm(value => ({ ...value, name: event.target.value }))} placeholder="Main reserve, back room, bulk store" /></div><div><Label>Location detail (optional)</Label><Input className="mt-1" value={locationForm.address} onChange={event => setLocationForm(value => ({ ...value, address: event.target.value }))} placeholder="Building, room or area" /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setLocationOpen(false)}>Cancel</Button><Button onClick={() => void saveLocation()} disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save storehouse</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
