import { appNotify } from '@/lib/appFeedback'
import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '@/lib/api'
import { Search, Shield, ShieldAlert, User, Mail, Building2, Settings, MoreVertical, Edit, Trash2 } from 'lucide-react'
import SearchInput from '@/components/SearchInput'

type Permission = { id: string; name: string; description: string; category: string }
type JobPreset = { id: string; name: string; permissions: string[] }
type Staff = { id: string; email: string; fname?: string; lname?: string; phone?: string; role: string; isActive: boolean; createdAt: string; platformPermissions?: string[] }

export default function PlatformStaffPage() {
  const [staff, setStaff] = useState<Staff[]>([])
  const [filteredStaff, setFilteredStaff] = useState<Staff[]>([])
  const [permissions, setPermissions] = useState<Permission[]>([])
  const [presets, setPresets] = useState<JobPreset[]>([])
  const [form, setForm] = useState({ name: '', email: '', password: '', phone: '' })
  const [job, setJob] = useState('tenant_support')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(false)
  const [editingStaff, setEditingStaff] = useState<Staff | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const grouped = useMemo(() => permissions.reduce<Record<string, Permission[]>>((groups, permission) => {
    (groups[permission.category] ||= []).push(permission)
    return groups
  }, {}), [permissions])

  const load = async () => {
    const [staffResponse, schemaResponse] = await Promise.all([
      apiFetch('/api/admin/platform-staff'),
      apiFetch('/api/admin/platform-staff/permission-schema'),
    ])
    if (staffResponse.ok) {
      const staffData = (await staffResponse.json()).staff || []
      setStaff(staffData)
      setFilteredStaff(staffData)
    }
    if (schemaResponse.ok) {
      const schema = await schemaResponse.json()
      setPermissions(schema.permissions || [])
      setPresets(schema.jobPresets || [])
      if (!Object.keys(selected).length) setSelected(Object.fromEntries((schema.jobPresets?.[0]?.permissions || []).map((key: string) => [key, true])))
    }
  }
  useEffect(() => { load().catch(() => appNotify('Unable to load SaaS staff')) }, [])

  // Filter staff based on search query
  useEffect(() => {
    if (!searchQuery.trim()) {
      setFilteredStaff(staff)
      return
    }
    const query = searchQuery.toLowerCase()
    const filtered = staff.filter(member =>
      member.email?.toLowerCase().includes(query) ||
      member.fname?.toLowerCase().includes(query) ||
      member.lname?.toLowerCase().includes(query) ||
      `${member.fname} ${member.lname}`.toLowerCase().includes(query)
    )
    setFilteredStaff(filtered)
  }, [searchQuery, staff])

  const applyJob = (jobId: string) => {
    setJob(jobId)
    const preset = presets.find(item => item.id === jobId)
    setSelected(Object.fromEntries((preset?.permissions || []).map(key => [key, true])))
  }
  const toggleCategory = (category: string, checked: boolean) => setSelected(previous => ({
    ...previous,
    ...Object.fromEntries((grouped[category] || []).map(permission => [permission.id, checked])),
  }))

  const saveStaffPermissions = async () => {
    if (!editingStaff) return
    const platformPermissions = permissions.filter(permission => selected[permission.id]).map(permission => permission.id)
    if (!platformPermissions.length) { appNotify('Assign at least one SaaS platform task.'); return }
    setLoading(true)
    try {
      const response = await apiFetch('/api/admin/platform-staff/' + editingStaff.id + '/permissions', { method: 'PUT', body: JSON.stringify({ platformPermissions }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Unable to update platform staff access')
      setEditingStaff(null)
      await load()
      appNotify('SaaS staff access updated')
    } catch (error) { appNotify(error instanceof Error ? error.message : 'Unable to update platform staff access') }
    finally { setLoading(false) }
  }

  const createStaff = async () => {
    const assigned = permissions.filter(permission => selected[permission.id]).map(permission => permission.id)
    if (!form.name.trim() || !form.email.trim() || form.password.length < 10 || !assigned.length) {
      appNotify('Enter staff details, use a password of at least 10 characters, and assign at least one platform task.')
      return
    }
    setLoading(true)
    try {
      const response = await apiFetch('/api/admin/platform-staff', { method: 'POST', body: JSON.stringify({ ...form, platformPermissions: assigned, job }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Failed to create SaaS staff member')
      setForm({ name: '', email: '', password: '', phone: '' })
      applyJob('tenant_support')
      await load()
      appNotify('SaaS staff member created')
    } catch (error) {
      appNotify(error instanceof Error ? error.message : 'Failed to create SaaS staff member')
    } finally {
      setLoading(false)
    }
  }

  const getPermissionCount = (member: Staff) => (member.platformPermissions || []).length
  const getPermissionSummary = (member: Staff) => {
    const permIds = member.platformPermissions || []
    const permNames = permIds.map(key => permissions.find(item => item.id === key)?.name || key).slice(0, 3)
    const remaining = permIds.length - 3
    return remaining > 0 ? `${permNames.join(', ')} +${remaining} more` : permNames.join(', ') || 'No tasks assigned'
  }

  return <div className="space-y-6">
    <header className="space-y-2">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-blue-100 p-2.5">
          <Shield className="h-6 w-6 text-blue-700" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">JibuSales Admin Staff</h1>
          <p className="text-sm text-gray-600">Create platform staff accounts and assign the SaaS work they are responsible for. Platform users cannot access tenant business data.</p>
        </div>
      </div>
      <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 text-amber-600 mt-0.5 flex-shrink-0" />
        <div className="text-sm">
          <p className="font-medium text-amber-800">Security Notice</p>
          <p className="text-amber-700 mt-1">Platform users (including SaaS Admin and Platform Staff) have no access to tenant business data (sales, inventory, products, customers, etc.). Tenant data is strictly for tenant users only.</p>
        </div>
      </div>
    </header>

    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
        <User className="h-5 w-5 text-gray-600" />
        Add SaaS staff member
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Full name</label>
          <input
            autoComplete="name"
            value={form.name}
            onChange={event => setForm({ ...form, name: event.target.value })}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
            placeholder="Enter full name"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Work email</label>
          <input
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={event => setForm({ ...form, email: event.target.value })}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
            placeholder="name@company.com"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Initial password</label>
          <input
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={event => setForm({ ...form, password: event.target.value })}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
            placeholder="Enter password"
          />
          <span className="text-xs text-gray-500">At least 10 characters</span>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Phone (optional)</label>
          <input
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={event => setForm({ ...form, phone: event.target.value })}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
            placeholder="+256 700 000 000"
          />
        </div>
      </div>
      <div className="mt-5 max-w-md space-y-1.5">
        <label className="text-sm font-medium text-gray-700" htmlFor="platform-job">Platform assignment</label>
        <select
          id="platform-job"
          value={job}
          onChange={event => applyJob(event.target.value)}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
        >
          {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
        </select>
      </div>
      <div className="mt-6 space-y-5">
        {Object.entries(grouped).map(([category, items]) => {
          const allChecked = items.length > 0 && items.every(item => selected[item.id])
          return (
            <fieldset key={category} className="border-t border-gray-200 pt-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <legend className="font-medium text-gray-900">{category}</legend>
                <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={event => toggleCategory(category, event.target.checked)}
                    className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  Select all
                </label>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {items.map(permission => (
                  <label
                    key={permission.id}
                    className="flex items-start gap-3 rounded-lg border border-gray-200 px-3 py-2.5 hover:bg-gray-50 hover:border-gray-300 cursor-pointer transition-all"
                  >
                    <input
                      className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      type="checkbox"
                      checked={!!selected[permission.id]}
                      onChange={event => setSelected(previous => ({ ...previous, [permission.id]: event.target.checked }))}
                    />
                    <span>
                      <span className="block text-sm font-medium text-gray-900">{permission.name}</span>
                      <span className="block text-xs text-gray-500 mt-0.5">{permission.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )
        })}
      </div>
      <button
        onClick={createStaff}
        disabled={loading}
        className="mt-6 w-full sm:w-auto rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
      >
        {loading ? (
          <>
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            Creating account...
          </>
        ) : (
          <>
            <User className="h-4 w-4" />
            Create SaaS staff account
          </>
        )}
      </button>
    </section>

    {editingStaff && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-platform-access"
          className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-4 mb-6">
            <div>
              <h2 id="edit-platform-access" className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <Settings className="h-5 w-5 text-gray-600" />
                Edit SaaS tasks
              </h2>
              <p className="text-sm text-gray-600 mt-1">{[editingStaff.fname, editingStaff.lname].filter(Boolean).join(' ') || editingStaff.email}</p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setEditingStaff(null)}
              className="rounded-lg p-2 hover:bg-gray-100 transition-colors"
            >
              <MoreVertical className="h-5 w-5 text-gray-500" />
            </button>
          </div>
          <div className="space-y-5">
            {Object.entries(grouped).map(([category, items]) => (
              <fieldset key={category} className="border-t border-gray-200 pt-4">
                <div className="mb-3 flex items-center justify-between">
                  <legend className="font-medium text-gray-900">{category}</legend>
                  <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={items.length > 0 && items.every(item => selected[item.id])}
                      onChange={event => toggleCategory(category, event.target.checked)}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    Select all
                  </label>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {items.map(permission => (
                    <label key={permission.id} className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!selected[permission.id]}
                        onChange={event => setSelected(previous => ({ ...previous, [permission.id]: event.target.checked }))}
                        className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        <span className="block text-sm text-gray-900">{permission.name}</span>
                        <span className="text-xs text-gray-500">{permission.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          <div className="mt-6 flex justify-end gap-3 pt-4 border-t border-gray-200">
            <button
              type="button"
              onClick={() => setEditingStaff(null)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={saveStaffPermissions}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? 'Saving...' : 'Save access'}
            </button>
          </div>
        </section>
      </div>
    )}

    <section className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
      <div className="p-6 border-b border-gray-200">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Building2 className="h-5 w-5 text-gray-600" />
            Platform Staff
            <span className="text-sm font-normal text-gray-500">({filteredStaff.length} members)</span>
          </h2>
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search by name or email..."
            size="sm"
            className="w-full sm:w-64"
          />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Staff member</th>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Email</th>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Platform role</th>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Status</th>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Platform tasks</th>
              <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {filteredStaff.map(member => (
              <tr key={member.id} className="hover:bg-gray-50 transition-colors">
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-medium text-sm">
                      {(member.fname?.[0] || member.email[0]).toUpperCase()}
                    </div>
                    <div>
                      <div className="font-medium text-gray-900">
                        {[member.fname, member.lname].filter(Boolean).join(' ') || '—'}
                      </div>
                      <div className="text-xs text-gray-500">{member.phone || '—'}</div>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-2 text-gray-700">
                    <Mail className="h-4 w-4 text-gray-400" />
                    {member.email}
                  </div>
                </td>
                <td className="px-6 py-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
                    {member.role === 'saas_admin' ? 'SaaS Admin' : 'Platform Staff'}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    member.isActive
                      ? 'bg-green-50 text-green-700'
                      : 'bg-gray-100 text-gray-600'
                  }`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${member.isActive ? 'bg-green-500' : 'bg-gray-400'}`} />
                    {member.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <div className="space-y-1">
                    <div className="text-xs text-gray-600 max-w-xs truncate">{getPermissionSummary(member)}</div>
                    <div className="text-xs text-gray-400">{getPermissionCount(member)} task{getPermissionCount(member) !== 1 ? 's' : ''} assigned</div>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50 transition-colors"
                    onClick={() => {
                      setEditingStaff(member)
                      setSelected(Object.fromEntries((member.platformPermissions || []).map(key => [key, true])))
                    }}
                  >
                    <Edit className="h-3.5 w-3.5" />
                    Edit access
                  </button>
                </td>
              </tr>
            ))}
            {!filteredStaff.length && (
              <tr>
                <td colSpan={6} className="px-6 py-12 text-center text-gray-500">
                  <div className="flex flex-col items-center gap-3">
                    <User className="h-12 w-12 text-gray-300" />
                    <p>No platform staff found.</p>
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery('')}
                        className="text-sm text-blue-600 hover:text-blue-700"
                      >
                        Clear search
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  </div>
}
