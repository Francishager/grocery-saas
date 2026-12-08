import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/hooks/use-toast'
import { appConfirm } from '@/lib/appFeedback'
import { customerGroupsApi, inventoryApi, type CustomerGroup } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  canManage: boolean
}

interface PriceDraft {
  productId: string
  price: number
}

export default function CustomerGroupsDialog({ open, onOpenChange, canManage }: Props) {
  const { toast } = useToast()
  const [groups, setGroups] = useState<CustomerGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [editing, setEditing] = useState<CustomerGroup | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [priceGroup, setPriceGroup] = useState<CustomerGroup | null>(null)
  const [priceRows, setPriceRows] = useState<Array<{ id: string; name: string; sku?: string | null; price: number; itemType?: string }>>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [priceSearch, setPriceSearch] = useState('')
  const [priceLoading, setPriceLoading] = useState(false)
  const [savingPrices, setSavingPrices] = useState(false)

  const loadGroups = useCallback(async () => {
    setLoading(true)
    try {
      const data = await customerGroupsApi.list()
      setGroups(data?.groups || [])
    } catch {
      toast({ title: 'Failed to load customer groups', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    if (open) loadGroups()
  }, [open, loadGroups])

  const createGroup = async () => {
    const name = newName.trim()
    if (!name) return
    try {
      await customerGroupsApi.create({ name, description: newDescription.trim() || undefined })
      setNewName('')
      setNewDescription('')
      await loadGroups()
      toast({ title: 'Customer group created' })
    } catch (error: any) {
      toast({ title: error?.message || 'Failed to create group', variant: 'destructive' })
    }
  }

  const saveEdit = async () => {
    if (!editing) return
    const name = editName.trim()
    if (!name) return
    try {
      await customerGroupsApi.update(editing.id, { name, description: editDescription.trim() || null })
      setEditing(null)
      await loadGroups()
      toast({ title: 'Customer group updated' })
    } catch (error: any) {
      toast({ title: error?.message || 'Failed to update group', variant: 'destructive' })
    }
  }

  const toggleActive = async (group: CustomerGroup) => {
    try {
      await customerGroupsApi.update(group.id, { isActive: group.isActive === false })
      await loadGroups()
    } catch (error: any) {
      toast({ title: error?.message || 'Failed to update group', variant: 'destructive' })
    }
  }

  const deleteGroup = async (group: CustomerGroup) => {
    if (!(await appConfirm(`Delete customer group "${group.name}"? Its members will keep standard pricing.`))) return
    try {
      await customerGroupsApi.remove(group.id)
      await loadGroups()
      toast({ title: 'Customer group deleted' })
    } catch (error: any) {
      toast({ title: error?.message || 'Failed to delete group', variant: 'destructive' })
    }
  }

  const openPrices = async (group: CustomerGroup) => {
    setPriceGroup(group)
    setPriceSearch('')
    setPriceLoading(true)
    try {
      const [priceData, items] = await Promise.all([
        customerGroupsApi.prices(group.id),
        inventoryApi.list(),
      ])
      const overrides = new Map((priceData?.prices || []).map((row) => [row.productId, Number(row.price)]))
      const rows = (Array.isArray(items) ? items : [])
        .filter((item: any) => item.isActive !== false && item.itemType !== 'rental')
        .map((item: any) => ({
          id: String(item.id),
          name: item.product_name || item.name || '',
          sku: item.sku || item.product_id || null,
          price: Number(item.unit_price ?? item.price ?? 0),
          itemType: item.itemType || 'product',
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      setPriceRows(rows)
      const next: Record<string, string> = {}
      for (const [productId, price] of overrides) next[productId] = String(price)
      setDrafts(next)
    } catch {
      toast({ title: 'Failed to load group prices', variant: 'destructive' })
      setPriceGroup(null)
    } finally {
      setPriceLoading(false)
    }
  }

  const filteredPriceRows = useMemo(() => {
    const q = priceSearch.trim().toLowerCase()
    if (!q) return priceRows
    return priceRows.filter((row) => row.name.toLowerCase().includes(q) || String(row.sku || '').toLowerCase().includes(q))
  }, [priceRows, priceSearch])

  const dirtyCount = Object.values(drafts).filter((v) => v.trim() !== '').length

  const savePrices = async () => {
    if (!priceGroup) return
    const prices: PriceDraft[] = []
    for (const [productId, raw] of Object.entries(drafts)) {
      const trimmed = String(raw).trim()
      if (trimmed === '') continue
      const value = Number(trimmed)
      if (!Number.isFinite(value) || value < 0) {
        toast({ title: 'Enter a valid non-negative price for every group price', variant: 'destructive' })
        return
      }
      prices.push({ productId, price: value })
    }
    setSavingPrices(true)
    try {
      await customerGroupsApi.savePrices(priceGroup.id, prices)
      toast({ title: `Saved ${prices.length} group price${prices.length === 1 ? '' : 's'}` })
      setPriceGroup(null)
      await loadGroups()
    } catch (error: any) {
      toast({ title: error?.message || 'Failed to save group prices', variant: 'destructive' })
    } finally {
      setSavingPrices(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Customer Groups</DialogTitle>
            <DialogDescription>
              Groups let you give members (e.g. B2B customers) their own selling prices. Assign customers to a group from the customer form.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {canManage && (
              <div className="rounded-md border p-3 space-y-2">
                <p className="text-sm font-medium">New group</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                  <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Group name, e.g. B2B" />
                  <Button type="button" onClick={createGroup} disabled={!newName.trim()}>
                    <Plus className="h-4 w-4 mr-1" /> Add
                  </Button>
                </div>
                <Input value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Description (optional)" />
              </div>
            )}

            {loading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Loading groups…</p>
            ) : groups.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No customer groups yet.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {groups.map((group) => (
                  <li key={group.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{group.name}</span>
                        {group.isActive === false && <Badge variant="secondary">Inactive</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {group._count?.customers ?? 0} customer{(group._count?.customers ?? 0) === 1 ? '' : 's'} · {group._count?.prices ?? 0} price override{(group._count?.prices ?? 0) === 1 ? '' : 's'}
                        {group.description ? ` · ${group.description}` : ''}
                      </p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => openPrices(group)} disabled={priceLoading}>
                      Prices
                    </Button>
                    {canManage && (
                      <>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(group); setEditName(group.name); setEditDescription(group.description || '') }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => toggleActive(group)} title={group.isActive === false ? 'Reactivate' : 'Deactivate'}>
                          {group.isActive === false ? <Plus className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => deleteGroup(group)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename dialog */}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Edit group</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="editGroupName">Name</Label>
              <Input id="editGroupName" value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="editGroupDescription">Description</Label>
              <Input id="editGroupDescription" value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="button" onClick={saveEdit} disabled={!editName.trim()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Prices dialog */}
      <Dialog open={Boolean(priceGroup)} onOpenChange={(o) => !o && setPriceGroup(null)}>
        <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Group prices — {priceGroup?.name}</DialogTitle>
            <DialogDescription>
              Set this group’s selling price, not the item’s cost. Leave a field empty to use the standard selling price. Check that each rate covers your part, labor, and operating costs. {dirtyCount} override{dirtyCount === 1 ? '' : 's'} set.
            </DialogDescription>
          </DialogHeader>

          {priceLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading prices…</p>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={priceSearch} onChange={(e) => setPriceSearch(e.target.value)} placeholder="Search items…" className="pl-9" />
              </div>
              <div className="max-h-[50vh] space-y-1.5 overflow-y-auto rounded-md border p-2">
                {filteredPriceRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">No items match.</p>
                ) : filteredPriceRows.map((row) => {
                  const draft = drafts[row.id]
                  const hasOverride = draft !== undefined && draft.trim() !== ''
                  return (
                    <div key={row.id} className="flex items-center gap-3 rounded px-2 py-1.5 hover:bg-muted/50">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{row.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.itemType === 'service' ? 'Service' : 'Product'}{row.sku ? ` · ${row.sku}` : ''} · standard {formatCurrency(row.price)}
                        </p>
                      </div>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        value={draft ?? ''}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                        placeholder={String(row.price)}
                        className="h-8 w-32 text-sm"
                      />
                      {hasOverride && <Badge variant="secondary" className="shrink-0">Group</Badge>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPriceGroup(null)} disabled={savingPrices}>Cancel</Button>
            <Button type="button" onClick={savePrices} disabled={savingPrices || priceLoading}>
              {savingPrices ? 'Saving…' : 'Save prices'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
