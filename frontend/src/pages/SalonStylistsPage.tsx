import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useToast } from '@/hooks/use-toast'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Loader2, MoreHorizontal, Plus } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

type Stylist = { id: string; name: string; employeeId?: string | null; phone?: string | null; email?: string | null; role?: string; isActive: boolean }
const emptyForm = { name: '', employeeId: '', phone: '', email: '', role: 'stylist' }
const isAssistantRole = (role?: string) => /(assistant|shampoo|wash|washer|massage)/i.test(String(role || ''))
const roleOptions = [
  { value: 'stylist', label: 'Stylist', assistant: false },
  { value: 'barber', label: 'Barber', assistant: false },
  { value: 'salon_assistant', label: 'Salon Assistant', assistant: true },
  { value: 'shampoo_assistant', label: 'Shampoo Assistant', assistant: true },
  { value: 'massage_assistant', label: 'Massage Assistant', assistant: true },
]
const roleOptionValue = (role?: string) => {
  const value = String(role || '').toLowerCase()
  if (value.includes('shampoo') || value.includes('wash')) return 'shampoo_assistant'
  if (value.includes('massage')) return 'massage_assistant'
  if (isAssistantRole(role)) return 'salon_assistant'
  return value.includes('barber') ? 'barber' : 'stylist'
}

async function request(path: string, init?: RequestInit) {
  const response = await apiFetch(path, init)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Request failed')
  return body
}

export default function SalonStylistsPage() {
  const { hasPermission } = useJWTAuth()
  const { toast } = useToast()
  const [stylists, setStylists] = useState<Stylist[]>([])
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const canViewStylists = hasPermission('canViewSalonStylist')
  const canViewAssistants = hasPermission('canViewSalonAssistant')
  const canCreateStylists = hasPermission('canCreateSalonStylist')
  const canCreateAssistants = hasPermission('canCreateSalonAssistant')
  const canEditRole = (role?: string) => hasPermission(isAssistantRole(role) ? 'canEditSalonAssistant' : 'canEditSalonStylist')
  const canDeactivateRole = (role?: string) => hasPermission(isAssistantRole(role) ? 'canDeactivateSalonAssistant' : 'canDeactivateSalonStylist')
  const canSeeStylists = canViewStylists || canEditRole('stylist') || canDeactivateRole('stylist')
  const canSeeAssistants = canViewAssistants || canEditRole('salon_assistant') || canDeactivateRole('salon_assistant')
  const formIsAssistant = isAssistantRole(form.role)
  const canSubmit = editingId ? canEditRole(stylists.find(person => person.id === editingId)?.role) : formIsAssistant ? canCreateAssistants : canCreateStylists
  const availableRoleOptions = roleOptions.filter(option => {
    if (editingId) return option.assistant === isAssistantRole(stylists.find(person => person.id === editingId)?.role)
    return option.assistant ? canCreateAssistants : canCreateStylists
  })

  const load = useCallback(async () => {
    setLoading(true)
    try { const rows = await request('/api/salon/stylists'); setStylists(Array.isArray(rows) ? rows : []) }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not load stylists' }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!form.name.trim()) return toast({ variant: 'destructive', title: 'Enter the team member name' })
    setSaving(true)
    try {
      await request(editingId ? `/api/salon/stylists/${editingId}` : '/api/salon/stylists', {
        method: editingId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, skills: [], specializations: [] }),
      })
      toast({ title: editingId ? 'Team member updated' : formIsAssistant ? 'Salon Assistant created' : 'Team member added' })
      setForm(emptyForm); setEditingId(null); await load()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not save stylist' }) }
    finally { setSaving(false) }
  }

  const deactivate = async (stylist: Stylist) => {
    setSaving(true)
    try { await request(`/api/salon/stylists/${stylist.id}/deactivate`, { method: 'POST' }); toast({ title: 'Team member deactivated' }); await load() }
    catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not deactivate stylist' }) }
    finally { setSaving(false) }
  }

  return <main className="mx-auto w-full max-w-[1440px] space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-semibold">Salon Team</h1><p className="text-sm text-muted-foreground">Manage stylists, barbers, shampoo assistants, and other salon team members.</p></div></header>
    {(canCreateStylists || canCreateAssistants || (editingId && (canEditRole(stylists.find(person => person.id === editingId)?.role))) ) && <Card className="rounded-md"><CardHeader><CardTitle className="text-base">{editingId ? 'Edit team member' : 'Add team member'}</CardTitle></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div><Label>Name</Label><Input value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} placeholder="Team member name" /></div>
      <div><Label>HR employee ID (optional)</Label><Input value={form.employeeId} onChange={e => setForm(v => ({ ...v, employeeId: e.target.value }))} placeholder="Only if HR is enabled" /><p className="mt-1 text-xs text-muted-foreground">Salon staffing, appointments, and direct commission payments work without HR.</p></div>
      <div><Label>Team role</Label><select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={editingId ? roleOptionValue(stylists.find(person => person.id === editingId)?.role) : form.role} disabled={Boolean(editingId)} onChange={e => setForm(v => ({ ...v, role: e.target.value }))}>{availableRoleOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select><p className="mt-1 text-xs text-muted-foreground">Create Salon Assistants here, then assign them separately from the stylist on appointments.</p></div>
      <div><Label>Phone</Label><Input value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} /></div>
      <div><Label>Email</Label><Input type="email" value={form.email} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} /></div>
      <div className="flex items-end gap-2"><Button onClick={() => void save()} disabled={saving || !canSubmit}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}{editingId ? 'Save changes' : `Add ${formIsAssistant ? 'assistant' : 'team member'}`}</Button>{editingId && <Button variant="outline" onClick={() => { setEditingId(null); setForm(emptyForm) }}>Cancel</Button>}</div>
    </CardContent></Card>}
    {(canSeeStylists || canSeeAssistants) && <Card className="rounded-md"><CardContent className="overflow-x-auto p-0"><table className="w-full min-w-[680px] text-sm"><thead className="bg-muted/60 text-left"><tr><th className="p-3">Name</th><th className="p-3">Role</th><th className="p-3">Phone</th><th className="p-3">Email</th><th className="p-3">Employee</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead><tbody>{stylists.map(person => { const assistant = isAssistantRole(person.role); return <tr key={person.id} className="border-t"><td className="p-3 font-medium">{person.name}</td><td className="p-3">{person.role || 'Stylist'}</td><td className="p-3">{person.phone || '—'}</td><td className="p-3">{person.email || '—'}</td><td className="p-3">{person.employeeId || '—'}</td><td className="p-3"><Badge variant={person.isActive ? 'default' : 'secondary'}>{person.isActive ? 'Active' : 'Inactive'}</Badge></td><td className="p-3 text-right">{(person.isActive && (canEditRole(person.role) || canDeactivateRole(person.role))) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${person.name}`} title="Team member actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{person.isActive && canEditRole(person.role) && <DropdownMenuItem onClick={() => { setEditingId(person.id); setForm({ name: person.name, employeeId: person.employeeId || '', phone: person.phone || '', email: person.email || '', role: roleOptionValue(person.role) }) }}>Edit team member</DropdownMenuItem>}{person.isActive && canDeactivateRole(person.role) && <DropdownMenuItem onClick={() => void deactivate(person)} disabled={saving}>Deactivate team member</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</td></tr> })}</tbody></table>{loading && <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>}{!loading && stylists.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No salon team members have been added yet.</p>}</CardContent></Card>}
  </main>
}
