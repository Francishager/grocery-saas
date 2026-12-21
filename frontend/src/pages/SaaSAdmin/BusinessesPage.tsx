import { appConfirm, appNotify } from '@/lib/appFeedback'
import { apiFetch } from '../../lib/api'
import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePagination } from '@/hooks/usePagination'
import { Pagination } from '@/components/Pagination'
import { sortAlphabetically } from '@/lib/sorting'
import { Building, Search, Eye, Ban, CheckCircle, Loader2, RefreshCw, X, Plus, ArrowRightLeft, ExternalLink, Pencil, MoreVertical } from 'lucide-react'

interface Tenant {
  id: string; name: string; slug: string; status: string; planId?: string | null
  subscriptionBillingTenantId?: string | null
  ownerName: string; ownerEmail: string; createdAt: string
  subscriptionStart?: string | null
  subscriptionEnd?: string | null
  trialEndsAt?: string | null
  businessType?: string | null
  _count?: { users: number; customers: number; suppliers: number }
  plan?: { id: string; name: string; price: number; currency: string; billingCycle: string } | null
}

const BUSINESS_TYPE_LABELS: Record<string, string> = {
  retail: 'Retail Store', pharmacy: 'Pharmacy', hardware: 'Hardware Store',
  supermarket: 'Supermarket', wholesale: 'Wholesale', restaurant: 'Restaurant',
  bar: 'Bar', restaurant_bar: 'Restaurant & Bar', cafe: 'Cafe',
  coffee_shop: 'Coffee Shop', fast_food: 'Fast Food', hotel_restaurant: 'Hotel Restaurant',
  bakery: 'Bakery', service: 'Service Business', financial_services: 'Financial Services', salon_spa: 'Salon & Spa',
  repair_shop: 'Repair Shop', manufacturing: 'Manufacturing', property_management: 'Property Management', education: 'Education Institute', other: 'Other',
}

interface Plan {
  id: string
  name: string
  price: number
  currency: string
  billingCycle: string
}
interface SharedLogin { id: string; isActive: boolean; isPrimaryOwner?: boolean; user: { id: string; email: string; fname?: string | null; lname?: string | null } }
interface BillingBusiness { id: string; name: string; status: string; plan?: { id: string; name: string; billingCycle?: string } | null; subscriptionEnd?: string | null }

export const BusinessesPage: React.FC = () => {
  const [tenants, setTenants] = useState<Tenant[]>([])
  const sortedTenants = useMemo(() => sortAlphabetically(tenants, (tenant) => tenant.name), [tenants])
  const { paginatedItems: paginatedTenants, currentPage, totalPages, totalItems, goToPage, pageSize } = usePagination(sortedTenants, 10)
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Tenant | null>(null)
  const [planTenant, setPlanTenant] = useState<Tenant | null>(null)
  const [planChanging, setPlanChanging] = useState<string | null>(null)
  const [subStart, setSubStart] = useState('')
  const [subEnd, setSubEnd] = useState('')
  const [autoEnd, setAutoEnd] = useState(true)
  const [sharedLogins, setSharedLogins] = useState<SharedLogin[]>([])
  const [sharedEmail, setSharedEmail] = useState('')
  const [sharedBusy, setSharedBusy] = useState(false)
  const [billingBusinesses, setBillingBusinesses] = useState<BillingBusiness[]>([])
  const [billingBusinessId, setBillingBusinessId] = useState('')
  const [billingBusinessesLoading, setBillingBusinessesLoading] = useState(false)
  const [billingSharingBusy, setBillingSharingBusy] = useState(false)
  const navigate = useNavigate()

  const fetchTenants = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (statusFilter !== 'all') params.append('status', statusFilter)
      if (search) params.append('search', search)
      const res = await apiFetch(`/api/tenants?${params}`, {})
      if (res.ok) { const d = await res.json(); setTenants(Array.isArray(d?.tenants) ? d.tenants : Array.isArray(d) ? d : []) }
    } catch {}
    setLoading(false)
  }

  useEffect(() => { fetchTenants() }, [statusFilter])

  useEffect(() => {
    apiFetch('/api/platform/plans', {})
      .then(r => r.ok ? r.json() : [])
      .then(data => setPlans(Array.isArray(data) ? data : data.plans || []))
      .catch(() => {})
  }, [])

  const loadSharedLogins = async (tenantId: string) => {
    try {
      const response = await apiFetch(`/api/admin/tenants/${tenantId}/shared-logins`, {})
      const data = await response.json().catch(() => ({}))
      if (response.ok) setSharedLogins(Array.isArray(data.sharedLogins) ? data.sharedLogins : [])
    } catch {}
  }

  useEffect(() => {
    setSharedEmail('')
    setSharedLogins([])
    setBillingBusinessId(selected?.subscriptionBillingTenantId || '')
    setBillingBusinesses([])
    if (selected?.id) {
      void loadSharedLogins(selected.id)
      void loadBillingBusinesses(selected.ownerEmail)
    }
  }, [selected?.id])

  const loadBillingBusinesses = async (email: string) => {
    if (!email) return
    setBillingBusinessesLoading(true)
    try {
      const response = await apiFetch(`/api/admin/provision-owner-businesses?email=${encodeURIComponent(email)}`, {})
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not load this owner’s billing businesses.')
      setBillingBusinesses(Array.isArray(data.businesses) ? data.businesses : [])
    } catch (error) {
      setBillingBusinesses([])
      appNotify(error instanceof Error ? error.message : 'Could not load this owner’s billing businesses.')
    } finally { setBillingBusinessesLoading(false) }
  }

  const saveSubscriptionSharing = async (billingTenantId: string | null) => {
    if (!selected) return
    if (billingTenantId && !(await appConfirm(`Share payment billing for ${selected.name} through the selected business? Its plan, feature access, limits, and records will remain separate.`))) return
    if (!billingTenantId && !(await appConfirm(`Stop sharing payment billing for ${selected.name}? Its current plan and business data will remain unchanged.`))) return
    setBillingSharingBusy(true)
    try {
      const response = await apiFetch(`/api/admin/tenants/${selected.id}/subscription-sharing`, {
        method: 'PATCH',
        body: JSON.stringify({ subscriptionBillingTenantId: billingTenantId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update subscription sharing.')
      appNotify(data.message || 'Subscription sharing updated.')
      await fetchTenants()
      const refreshed = await apiFetch(`/api/tenants/${selected.id}`, {})
      if (refreshed.ok) setSelected(await refreshed.json())
      setBillingBusinessId(data.subscriptionBillingTenantId || '')
    } catch (error) {
      appNotify(error instanceof Error ? error.message : 'Could not update subscription sharing.')
    } finally { setBillingSharingBusy(false) }
  }

  const grantSharedLogin = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !sharedEmail.trim()) return
    setSharedBusy(true)
    try {
      const response = await apiFetch(`/api/admin/tenants/${selected.id}/shared-logins`, { method: 'POST', body: JSON.stringify({ email: sharedEmail.trim() }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not grant shared access.')
      appNotify(data.message || 'Shared login granted.')
      setSharedEmail('')
      await loadSharedLogins(selected.id)
    } catch (error) {
      appNotify(error instanceof Error ? error.message : 'Could not grant shared access.')
    } finally { setSharedBusy(false) }
  }

  const revokeSharedLogin = async (membershipId: string) => {
    if (!selected || !(await appConfirm('Revoke this shared login for the business?'))) return
    setSharedBusy(true)
    try {
      const response = await apiFetch(`/api/admin/tenants/${selected.id}/shared-logins/${membershipId}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not revoke access.')
      await loadSharedLogins(selected.id)
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Could not revoke access.') }
    finally { setSharedBusy(false) }
  }

  const handleAction = async (id: string, action: 'activate' | 'suspend') => {
    if (!(await appConfirm(`Are you sure you want to ${action} this tenant?`))) return
    setActionLoading(id)
    try {
      const res = await apiFetch(`/api/tenants/${id}/${action}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        await fetchTenants()
        if (selected?.id === id) {
          setSelected(prev => prev ? { ...prev, status: data?.tenant?.status || (action === 'activate' ? 'active' : 'suspended') } : null)
        }
      } else {
        appNotify(data.error || data.message || `Failed to ${action} tenant`)
      }
    } catch { appNotify('Request failed') }
    setActionLoading(null)
  }

  const handleChangePlan = async (tenant: Tenant, planId: string) => {
    setPlanChanging(planId)
    try {
      const body: Record<string, string> = { planId }
      if (!tenant.subscriptionBillingTenantId) {
        if (subStart) body.subscriptionStart = subStart
        if (!autoEnd && subEnd) body.subscriptionEnd = subEnd
      }
      const res = await apiFetch(`/api/tenants/${tenant.id}/plan`, {
        method: 'PUT',
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.message || 'Failed to change plan')

      await fetchTenants()
      setPlanTenant(null)
      setSubStart('')
      setSubEnd('')
      setAutoEnd(true)
      if (selected?.id === tenant.id) setSelected(null)
    } catch (err) {
      appNotify(err instanceof Error ? err.message : 'Failed to change plan')
    } finally {
      setPlanChanging(null)
    }
  }

  const openPlanModal = (tenant: Tenant) => {
    setPlanTenant(tenant)
    setSubStart(tenant.subscriptionStart ? tenant.subscriptionStart.split('T')[0] : new Date().toISOString().split('T')[0])
    setSubEnd(tenant.subscriptionEnd ? tenant.subscriptionEnd.split('T')[0] : '')
    setAutoEnd(!tenant.subscriptionEnd)
  }

  const statusBadge = (s: string) => {
    const cls: Record<string, string> = { active: 'bg-green-100 text-green-800', suspended: 'bg-red-100 text-red-800', trial: 'bg-blue-100 text-blue-800', cancelled: 'bg-gray-100 text-gray-800' }
    return <span className={`px-2 py-1 rounded-full text-xs font-medium ${cls[s] || 'bg-gray-100 text-gray-800'}`}>{s.charAt(0).toUpperCase() + s.slice(1)}</span>
  }

  const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })
  const fmtMoney = (n: number, c: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: c || 'UGX', minimumFractionDigits: 0 }).format(n)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl sm:text-2xl font-bold">Businesses</h1><p className="text-gray-500">Manage all business tenants on the platform</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={fetchTenants} className="px-3 py-2 border rounded-lg hover:bg-gray-50"><RefreshCw size={18} /></button>
          <button
            onClick={() => navigate('/saas/provision')}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-white hover:bg-blue-700"
          >
            <Plus size={18} />
            Create Business
          </button>
        </div>
      </div>

      <div className="flex gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && fetchTenants()} placeholder="Search by name or email..." className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500" />
        </div>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="px-4 py-2 border rounded-lg">
          <option value="all">All Status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="trial">Trial</option><option value="cancelled">Cancelled</option>
        </select>
      </div>

      <div className="bg-white rounded-lg border overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>
        ) : tenants.length === 0 ? (
          <div className="text-center py-12"><Building className="w-12 h-12 text-gray-300 mx-auto mb-4" /><p className="text-gray-500">No tenants found</p></div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full min-w-[800px]">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Business</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Type</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Owner</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Plan</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Status</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Users</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Customers</th>
                <th className="text-left px-4 py-3 text-sm font-medium text-gray-500">Created</th>
                <th className="text-right px-4 py-3 text-sm font-medium text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {paginatedTenants.map(t => (
                <tr key={t.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3"><div className="flex items-center gap-3"><div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center"><Building size={20} className="text-blue-600" /></div><div><div className="text-sm font-medium">{t.name}</div><div className="text-xs text-gray-500">{t.slug}</div></div></div></td>
                  <td className="px-4 py-3 text-sm text-gray-500">{BUSINESS_TYPE_LABELS[t.businessType || ''] || t.businessType || '-'}</td>
                  <td className="px-4 py-3"><div className="text-sm font-medium">{t.ownerName || '-'}</div><div className="text-xs text-gray-500">{t.ownerEmail || '-'}</div></td>
                  <td className="px-4 py-3 text-sm text-gray-500">{t.plan?.name || '-'}</td>
                  <td className="px-4 py-3">{statusBadge(t.status)}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{t._count?.users || 0}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{t._count?.customers || 0}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{fmtDate(t.createdAt)}</td>
                  <td className="px-4 py-3 text-right relative">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenMenuId(openMenuId === t.id ? null : t.id)
                      }}
                      className="p-1.5 rounded hover:bg-gray-100 inline-flex items-center justify-center"
                      title="Actions"
                    >
                      <MoreVertical size={18} className="text-gray-500" />
                    </button>
                    {openMenuId === t.id && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setOpenMenuId(null)} />
                        <div className="absolute right-0 top-full z-50 mt-1 w-48 rounded-md border bg-white shadow-lg py-1">
                          <button onClick={() => { setOpenMenuId(null); navigate(`/saas/businesses/${t.id}`) }} className="flex items-center gap-2 w-full px-3 py-2 text-sm text-left hover:bg-gray-50 text-gray-700">
                            <ExternalLink size={14} /> View Details
                          </button>
                          <button onClick={() => { setOpenMenuId(null); navigate(`/saas/businesses/${t.id}?edit=1`) }} className="flex items-center gap-2 w-full px-3 py-2 text-sm text-left hover:bg-gray-50 text-gray-700">
                            <Pencil size={14} /> Edit Business
                          </button>
                          <button onClick={() => { setOpenMenuId(null); setSelected(t) }} className="flex items-center gap-2 w-full px-3 py-2 text-sm text-left hover:bg-gray-50 text-gray-700">
                            <Eye size={14} /> Quick View
                          </button>
                          <button onClick={() => { setOpenMenuId(null); openPlanModal(t) }} className="flex items-center gap-2 w-full px-3 py-2 text-sm text-left hover:bg-gray-50 text-gray-700">
                            <ArrowRightLeft size={14} /> Change Plan
                          </button>
                          <div className="border-t my-1" />
                          <button
                            onClick={() => { setOpenMenuId(null); handleAction(t.id, t.status === 'suspended' ? 'activate' : 'suspend') }}
                            disabled={actionLoading === t.id}
                            className={`flex items-center gap-2 w-full px-3 py-2 text-sm text-left hover:bg-gray-50 ${t.status === 'suspended' ? 'text-green-600' : 'text-red-600'}`}
                          >
                            {actionLoading === t.id ? <Loader2 size={14} className="animate-spin" /> : t.status === 'suspended' ? <CheckCircle size={14} /> : <Ban size={14} />}
                            {t.status === 'suspended' ? 'Activate' : 'Suspend'}
                          </button>
                        </div>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={goToPage}
        />
      </div>

      {selected && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-h-[90vh] max-w-lg w-full overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-semibold">{selected.name}</h2><button onClick={() => setSelected(null)} className="p-1 hover:bg-gray-100 rounded"><X size={20} /></button></div>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">Slug</span><span>{selected.slug}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Type</span><span>{BUSINESS_TYPE_LABELS[selected.businessType || ''] || selected.businessType || '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Status</span>{statusBadge(selected.status)}</div>
              <div className="flex justify-between"><span className="text-gray-500">Plan</span><span>{selected.plan?.name || '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Owner</span><span>{selected.ownerName || '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Email</span><span>{selected.ownerEmail || '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Users</span><span>{selected._count?.users || 0}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Customers</span><span>{selected._count?.customers || 0}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Created</span><span>{fmtDate(selected.createdAt)}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Sub. Start</span><span>{selected.subscriptionStart ? fmtDate(selected.subscriptionStart) : '-'}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">Sub. End</span><span>{selected.subscriptionEnd ? fmtDate(selected.subscriptionEnd) : '-'}</span></div>
            </div>
            <section className="mt-5 border-t pt-4" aria-label="Shared business login management">
              <h3 className="text-sm font-semibold">Shared owner login</h3>
              <p className="mt-1 text-xs text-muted-foreground">Link an existing business-owner login. It will switch into this business with its own books and features.</p>
              <form onSubmit={grantSharedLogin} className="mt-3 flex gap-2">
                <input type="email" required value={sharedEmail} onChange={event => setSharedEmail(event.target.value)} placeholder="Existing owner email" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
                <button disabled={sharedBusy} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Grant</button>
              </form>
              <div className="mt-3 max-h-28 space-y-2 overflow-y-auto">
                {sharedLogins.filter(item => item.isActive).map(item => <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate">{item.user.email}{item.isPrimaryOwner ? ' · primary owner' : ''}</span>
                  {!item.isPrimaryOwner && <button type="button" disabled={sharedBusy} onClick={() => void revokeSharedLogin(item.id)} className="shrink-0 text-destructive hover:underline disabled:opacity-50">Revoke</button>}
                </div>)}
                {!sharedLogins.some(item => item.isActive) && <p className="text-xs text-muted-foreground">No additional shared logins.</p>}
              </div>
            </section>
            <section className="mt-5 border-t pt-4" aria-label="Subscription sharing management">
              <h3 className="text-sm font-semibold">Subscription billing</h3>
              <p className="mt-1 text-xs text-muted-foreground">Share payment billing with another business owned by the same account. This business keeps its own plan, feature access, limits, and records.</p>
              <label className="mt-3 block text-sm">
                Billing business
                <select value={billingBusinessId} onChange={event => setBillingBusinessId(event.target.value)} disabled={billingBusinessesLoading || billingSharingBusy} className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60">
                  <option value="">Use this business’s own subscription</option>
                  {billingBusinesses.map(business => <option key={business.id} value={business.id}>{business.name} · {business.plan?.name || 'No plan'} · {business.status}</option>)}
                </select>
              </label>
              {selected.subscriptionBillingTenantId && <p className="mt-2 text-xs text-blue-700">Currently shares billing with {billingBusinesses.find(business => business.id === selected.subscriptionBillingTenantId)?.name || 'another business owned by this account'}.</p>}
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button type="button" disabled={billingSharingBusy || billingBusinessesLoading || !billingBusinessId || billingBusinessId === selected.subscriptionBillingTenantId} onClick={() => void saveSubscriptionSharing(billingBusinessId)} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{billingSharingBusy ? 'Saving…' : selected.subscriptionBillingTenantId ? 'Change billing business' : 'Share payment billing'}</button>
                {selected.subscriptionBillingTenantId && <button type="button" disabled={billingSharingBusy} onClick={() => void saveSubscriptionSharing(null)} className="rounded-md border px-3 py-2 text-sm disabled:opacity-50">Detach</button>}
              </div>
            </section>
            <div className="mt-4 flex gap-2">
              <button onClick={() => navigate(`/saas/businesses/${selected.id}`)} className="flex-1 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700">
                View Full Details
              </button>
              <button onClick={() => openPlanModal(selected)} className="flex-1 px-4 py-2 rounded-lg border hover:bg-gray-50">
                Change Plan
              </button>
              <button onClick={() => handleAction(selected.id, selected.status === 'suspended' ? 'activate' : 'suspend')} className={`flex-1 px-4 py-2 rounded-lg text-white ${selected.status === 'suspended' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}>
                {selected.status === 'suspended' ? 'Activate' : 'Suspend'}
              </button>
              <button onClick={() => setSelected(null)} className="flex-1 px-4 py-2 border rounded-lg hover:bg-gray-50">Close</button>
            </div>
          </div>
        </div>
      )}

      {planTenant && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-md w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Change Plan - {planTenant.name}</h2>
              <button onClick={() => setPlanTenant(null)} className="p-1 hover:bg-gray-100 rounded"><X size={20} /></button>
            </div>
            <div className="mb-4 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Current Plan</span>
                <span className="font-medium">{planTenant.plan?.name || '-'}</span>
              </div>
            </div>
            <div className="space-y-2 mb-4">
              {plans.length === 0 ? (
                <p className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">No plans are available yet.</p>
              ) : (
                plans.map((plan) => (
                  <button
                    key={plan.id}
                    onClick={() => handleChangePlan(planTenant, plan.id)}
                    disabled={planChanging === plan.id}
                    className={`w-full flex items-center justify-between rounded-lg border p-3 text-left hover:bg-blue-50 ${plan.id === planTenant.planId || plan.id === planTenant.plan?.id ? 'border-blue-500 bg-blue-50' : ''}`}
                  >
                    <span className="text-sm font-medium">{plan.name}</span>
                    <span className="text-sm text-gray-500">{fmtMoney(plan.price, plan.currency)}/{plan.billingCycle}</span>
                  </button>
                ))
              )}
            </div>
            {planTenant.subscriptionBillingTenantId ? (
              <p className="border-t pt-4 text-sm text-gray-600">This business’s plan can be changed independently. Subscription dates and payments remain shared with its billing business.</p>
            ) : <div className="space-y-3 border-t pt-4">
              <div className="text-sm font-medium text-gray-700">Subscription Period</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Start Date</label>
                  <input type="date" value={subStart} onChange={e => setSubStart(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">End Date</label>
                  <input type="date" value={subEnd} onChange={e => setSubEnd(e.target.value)} disabled={autoEnd} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-gray-100 disabled:text-gray-400" />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-600">
                <input type="checkbox" checked={autoEnd} onChange={e => { setAutoEnd(e.target.checked); if (e.target.checked) setSubEnd('') }} />
                Auto-calculate end date from plan billing cycle
              </label>
              {planTenant.subscriptionStart && (
                <div className="text-xs text-gray-500">
                  Current: {fmtDate(planTenant.subscriptionStart)} → {planTenant.subscriptionEnd ? fmtDate(planTenant.subscriptionEnd) : '—'}
                </div>
              )}
            </div>}
            <button onClick={() => setPlanTenant(null)} className="mt-4 w-full px-4 py-2 border rounded-lg hover:bg-gray-50">Cancel</button>
          </div>
        </div>
      )}

    </div>
  )
}

export default BusinessesPage
