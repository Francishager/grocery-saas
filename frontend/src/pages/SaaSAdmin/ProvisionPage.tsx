import React, { useEffect, useState } from 'react'
import { AlertTriangle, Building2, CheckCircle, Copy, Eye, EyeOff, Loader2, RefreshCw, Share2, User } from 'lucide-react'
import { apiFetch } from '../../lib/api'

interface Plan {
  id: string
  name: string
  price: number
  currency: string
  billingCycle: string
}

interface CountryPreset {
  code: string
  name: string
  currency: string
  timezone: string
  taxRate: number
  taxEnabled: boolean
  phoneCode: string
}

interface OwnerBusiness {
  id: string
  name: string
  status: string
  subscriptionEnd: string | null
  plan: { id: string; name: string; currency: string; billingCycle: string } | null
}

interface ProvisionResult {
  message?: string
  tenantId?: string
  slug?: string
  status?: string
  trialEndsAt?: string | null
  trialDays?: number | null
  ownerEmail?: string
  emailSent?: boolean
  emailError?: string | null
  tempPassword?: string
  otp?: string
  reusedOwnerAccount?: boolean
  subscriptionMode?: 'shared' | 'separate'
  subscriptionBillingBusinessName?: string | null
  planName?: string | null
  alreadyProvisioned?: boolean
}

function generatePassword(length = 14) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*'
  const bytes = new Uint32Array(length)
  window.crypto?.getRandomValues(bytes)
  return Array.from(bytes, (value) => chars[value % chars.length]).join('')
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}

const createEmptyForm = () => ({
  businessName: '',
  businessSlug: '',
  businessEmail: '',
  businessPhone: '',
  businessType: '',
  country: 'UG',
  currency: 'UGX',
  timezone: 'Africa/Kampala',
  marketplaceSellerType: '',
  marketplaceCategory: '',
  planId: '',
  startTrial: false,
  trialDays: '14',
  ownerName: '',
  ownerEmail: '',
  ownerPhone: '',
  ownerPassword: generatePassword(),
  reuseExistingOwner: false,
  subscriptionMode: 'separate' as 'separate' | 'shared',
  subscriptionBillingTenantId: '',
})

type ProvisionForm = ReturnType<typeof createEmptyForm>

export const ProvisionPage: React.FC = () => {
  const [plans, setPlans] = useState<Plan[]>([])
  const [countries, setCountries] = useState<CountryPreset[]>([])
  const [ownerBusinesses, setOwnerBusinesses] = useState<OwnerBusiness[]>([])
  const [ownerBusinessesLoading, setOwnerBusinessesLoading] = useState(false)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ProvisionResult | null>(null)
  const [form, setForm] = useState<ProvisionForm>(() => createEmptyForm())
  const [showPassword, setShowPassword] = useState(false)
  const [copyMessage, setCopyMessage] = useState<string | null>(null)

  useEffect(() => {
    apiFetch('/api/platform/plans', {})
      .then((r) => r.ok ? r.json() : [])
      .then((data) => setPlans(Array.isArray(data) ? data : data.plans || []))
      .catch(() => {})
    apiFetch('/api/admin/country-presets', {})
      .then((r) => r.ok ? r.json() : { countries: [] })
      .then((data) => setCountries(Array.isArray(data.countries) ? data.countries : []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const email = form.ownerEmail.trim()
    if (!form.reuseExistingOwner || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setOwnerBusinesses([])
      return
    }
    let active = true
    setOwnerBusinessesLoading(true)
    apiFetch(`/api/admin/provision-owner-businesses?email=${encodeURIComponent(email)}`, {})
      .then(response => response.ok ? response.json() : { businesses: [] })
      .then(data => {
        if (!active) return
        const businesses = Array.isArray(data.businesses) ? data.businesses : []
        setOwnerBusinesses(businesses)
        setForm(previous => ({
          ...previous,
          subscriptionBillingTenantId: businesses.some((item: OwnerBusiness) => item.id === previous.subscriptionBillingTenantId)
            ? previous.subscriptionBillingTenantId
            : businesses[0]?.id || '',
        }))
      })
      .catch(() => { if (active) setOwnerBusinesses([]) })
      .finally(() => { if (active) setOwnerBusinessesLoading(false) })
    return () => { active = false }
  }, [form.ownerEmail, form.reuseExistingOwner])

  const handleChange = (field: keyof ProvisionForm, value: string | boolean) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value }
      if (field === 'subscriptionMode' && value === 'shared') next.startTrial = false
      if (field === 'businessName' && typeof value === 'string' && (!prev.businessSlug || prev.businessSlug === slugify(prev.businessName))) {
        next.businessSlug = slugify(value)
      }
      return next
    })
    setError(null)
  }

  const handleCountryChange = (code: string) => {
    const preset = countries.find((c) => c.code === code)
    setForm((prev) => ({
      ...prev,
      country: code,
      ...(preset ? {
        currency: preset.currency,
        timezone: preset.timezone,
      } : {}),
    }))
    setError(null)
  }

  const credentialsText = () => {
    if (!result) return ''
    return [
      `Business: ${form.businessName || result.slug || 'Created business'}`,
      result.tenantId ? `Business ID: ${result.tenantId}` : null,
      result.slug ? `Slug: ${result.slug}` : null,
      result.ownerEmail ? `Owner email: ${result.ownerEmail}` : null,
      result.reusedOwnerAccount ? 'Access: existing owner login; switch businesses after signing in' : null,
      result.tempPassword ? `Temporary password: ${result.tempPassword}` : null,
      result.otp ? `OTP: ${result.otp}` : null,
      'Login: /login',
    ].filter(Boolean).join('\n')
  }

  const copyCredentials = async () => {
    const text = credentialsText()
    if (!text) return

    try {
      await navigator.clipboard.writeText(text)
      setCopyMessage('Credentials copied')
    } catch {
      setCopyMessage('Copy failed')
    }
  }

  const shareCredentials = async () => {
    const text = credentialsText()
    if (!text) return

    if (navigator.share) {
      try {
        await navigator.share({ title: 'Business owner credentials', text })
        setCopyMessage('Share sheet opened')
        return
      } catch {
        return
      }
    }

    await copyCredentials()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.businessName.trim()) { setError('Business name is required'); return }
    if (!form.businessType) { setError('Business type is required'); return }
    if (form.subscriptionMode === 'shared') {
      if (!form.reuseExistingOwner) { setError('Use an existing owner login before sharing its subscription'); return }
      if (!form.subscriptionBillingTenantId) { setError('Choose the business whose subscription will be shared'); return }
    } else if (!form.planId) { setError('Subscription plan is required'); return }
    if (!form.ownerEmail.trim()) { setError('Owner email is required'); return }
    if (!form.reuseExistingOwner && (!form.ownerPassword || form.ownerPassword.length < 12)) { setError('Password must be at least 12 characters'); return }
    setLoading(true)
    setError(null)
    setSuccess(false)
    setResult(null)

    try {
      const res = await apiFetch('/api/admin/provision-tenant', {
        method: 'POST',
        body: JSON.stringify({
          business: {
            name: form.businessName,
            slug: form.businessSlug,
            email: form.businessEmail || undefined,
            phone: form.businessPhone,
            businessType: form.businessType || undefined,
            country: form.country || undefined,
            currency: form.currency || undefined,
            timezone: form.timezone || undefined,
            planId: form.planId || undefined,
            subscriptionMode: form.subscriptionMode,
            ...(form.subscriptionMode === 'shared' ? { subscriptionBillingTenantId: form.subscriptionBillingTenantId } : {}),
            startTrial: form.startTrial,
            ...(form.startTrial ? { trialDays: Number(form.trialDays) } : {}),
            ...(form.marketplaceSellerType ? { marketplaceProfile: { sellerType: form.marketplaceSellerType, category: form.marketplaceCategory } } : {}),
          },
          owner: {
            name: form.ownerName,
            email: form.ownerEmail,
            phone: form.ownerPhone || undefined,
            ...(form.reuseExistingOwner ? { reuseExistingAccount: true } : { password: form.ownerPassword || undefined }),
          },
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.message || 'Failed to provision business')

      setResult(data)
      setSuccess(true)
      setCopyMessage(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Provisioning failed')
    } finally {
      setLoading(false)
    }
  }

  if (success) return (
    <div className="flex items-center justify-center min-h-[400px]">
      <div className="max-w-md text-center">
        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <CheckCircle className="w-8 h-8 text-green-600" />
        </div>
        <h2 className="text-xl font-semibold">{result?.alreadyProvisioned ? 'Business Already Provisioned' : 'Business Provisioned!'}</h2>
        <p className="text-gray-500 mt-2">{result?.alreadyProvisioned ? 'This request matched the business already linked to this owner. No duplicate was created.' : 'The business and owner account have been created successfully.'}</p>
        {result?.subscriptionMode === 'shared' && <div className="mt-4 rounded-md border border-blue-200 bg-blue-50 p-3 text-left text-sm text-blue-900"><p className="font-medium">Subscription shared</p><p className="mt-1">{result.planName || 'The existing plan'} is billed through {result.subscriptionBillingBusinessName || 'the selected billing business'}. Both businesses use that subscription term and payment history; their business records and plan limits remain separate.</p></div>}
        {result?.status === 'trial' && result.trialEndsAt && (
          <div className="mt-4 rounded-md border border-blue-200 bg-blue-50 p-3 text-left text-sm text-blue-900">
            <p className="font-medium">{result.subscriptionMode === 'shared' ? 'Existing subscription trial shared' : `Trial activated for ${result.trialDays} days`}</p>
            <p className="mt-1">Access ends {new Date(result.trialEndsAt).toLocaleDateString('en-GB')} unless the subscription is updated.</p>
          </div>
        )}
        <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-left">
          <p className="text-sm font-medium text-slate-900">{result?.reusedOwnerAccount ? 'Existing owner login linked' : 'Owner credentials backup'}</p>
          <p className="mt-1 text-xs text-slate-500">{result?.reusedOwnerAccount ? `The owner keeps their existing credentials. This business has its own separate books and appears in their business switcher${result.subscriptionMode === 'shared' ? ', with subscription billing shared as selected' : ''}.` : 'The setup email is sent to the owner. Keep this one-time backup secure and share it only with them.'}</p>
          <div className="mt-3 space-y-1 text-sm text-slate-700">
            {result?.tenantId && <p><span className="font-medium">Business ID:</span> {result.tenantId}</p>}
            {result?.ownerEmail && <p><span className="font-medium">Owner email:</span> {result.ownerEmail}</p>}
            {result?.tempPassword && <p><span className="font-medium">Temporary password:</span> {result.tempPassword}</p>}
            {result?.otp && <p><span className="font-medium">OTP:</span> {result.otp}</p>}
          </div>
          {!result?.reusedOwnerAccount && <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={copyCredentials} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-white">
              <Copy className="h-4 w-4" />
              Copy
            </button>
            <button type="button" onClick={shareCredentials} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-white">
              <Share2 className="h-4 w-4" />
              Share
            </button>
          </div>}
          {copyMessage && <p className="mt-2 text-xs text-slate-500">{copyMessage}</p>}
        </div>
        {result?.emailSent === false ? (
          <div className="mt-4 rounded-md border border-yellow-200 bg-yellow-50 p-4 text-left">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-5 w-5 text-yellow-700" />
              <div>
                <p className="font-medium text-yellow-900">Owner setup email could not be sent.</p>
                <p className="mt-1 text-sm text-yellow-800">{result.emailError || result.message}</p>
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-green-700">
            {result?.reusedOwnerAccount ? `The owner was notified that ${form.businessName} is available under their existing login.` : `The email provider accepted the setup email for ${result?.ownerEmail || 'the owner'}. Inbox delivery can take a few minutes; check spam or junk if it does not appear. Credentials are available above.`}
          </p>
        )}
        <button
          onClick={() => {
            setSuccess(false)
            setResult(null)
            setForm(createEmptyForm())
            setCopyMessage(null)
          }}
          className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          Provision Another
        </button>
      </div>
    </div>
  )

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold">Provision Business</h1>
        <p className="text-gray-500">Create a new business tenant and owner in one step</p>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-md"><p className="text-sm text-red-600">{error}</p></div>}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="bg-white rounded-lg border p-6 space-y-4">
          <h2 className="text-lg font-semibold flex items-center gap-2"><Building2 className="w-5 h-5" /> Business Details</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block text-sm font-medium mb-1">Business Name *</label><input required value={form.businessName} onChange={(e) => handleChange('businessName', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Fresh Mart" /></div>
            <div><label className="block text-sm font-medium mb-1">Slug</label><input value={form.businessSlug} onChange={(e) => handleChange('businessSlug', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="fresh-mart" /></div>
            <div><label className="block text-sm font-medium mb-1">Business Email</label><input type="email" value={form.businessEmail} onChange={(e) => handleChange('businessEmail', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="info@freshmart.com" /></div>
            <div><label className="block text-sm font-medium mb-1">Phone</label><input value={form.businessPhone} onChange={(e) => handleChange('businessPhone', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="+256 700 123 456" /></div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Business Type *</label>
            <select value={form.businessType} onChange={(e) => handleChange('businessType', e.target.value)} className="w-full px-3 py-2 border rounded-lg">
              <option value="">Select business type...</option>
              <option value="retail">Retail Store</option>
              <option value="pharmacy">Pharmacy</option>
              <option value="hardware">Hardware Store</option>
              <option value="supermarket">Supermarket</option>
              <option value="wholesale">Wholesale</option>
              <option value="restaurant">Restaurant</option>
              <option value="bar">Bar</option>
              <option value="restaurant_bar">Restaurant & Bar</option>
              <option value="cafe">Cafe</option>
              <option value="coffee_shop">Coffee Shop</option>
              <option value="fast_food">Fast Food</option>
              <option value="hotel_restaurant">Hotel Restaurant</option>
              <option value="bakery">Bakery</option>
              <option value="service">Service Business</option>
              <option value="salon_spa">Salon & Spa</option>
              <option value="repair_shop">Repair Shop</option>
              <option value="manufacturing">Manufacturing</option>
              <option value="property_management">Property Management</option>
              <option value="education">Education Institute (School)</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-md border p-4">
            <div>
              <label className="block text-sm font-medium mb-1">Country</label>
              <select value={form.country} onChange={(e) => handleCountryChange(e.target.value)} className="w-full px-3 py-2 border rounded-lg">
                <option value="">Select country...</option>
                {countries.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
              </select>
              {countries.find((c) => c.code === form.country) && (
                <p className="mt-1 text-xs text-gray-500">
                  Auto-fills currency and timezone. Phone code {countries.find((c) => c.code === form.country)?.phoneCode}.
                </p>
              )}
            </div>
            <div><label className="block text-sm font-medium mb-1">Currency</label><input value={form.currency} onChange={(e) => handleChange('currency', e.target.value.toUpperCase())} className="w-full px-3 py-2 border rounded-lg" placeholder="UGX" maxLength={8} /></div>
            <div className="md:col-span-2"><label className="block text-sm font-medium mb-1">Timezone</label><input value={form.timezone} onChange={(e) => handleChange('timezone', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Africa/Kampala" /></div>
            <div className="md:col-span-2">
              <p className="text-xs text-gray-500">Taxes are configured by the business owner after setup (Settings → Taxes), including multi-layer taxes like VAT + levies.</p>
            </div>
          </div>
          <div className="rounded-md border p-4 space-y-3">
            <div>
              <h3 className="font-medium">Marketplace seller profile</h3>
              <p className="mt-1 text-sm text-gray-500">Optional. The business remains a standard JibuSales tenant and can use POS and other modules included in its plan.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="block text-sm font-medium mb-1">Seller type</label><select value={form.marketplaceSellerType} onChange={(e) => handleChange('marketplaceSellerType', e.target.value)} className="w-full px-3 py-2 border rounded-lg"><option value="">No marketplace profile</option><option value="supplier">Supplier / reseller</option><option value="manufacturer">Manufacturer</option><option value="both">Supplier and manufacturer</option></select></div>
              {form.marketplaceSellerType && <div><label className="block text-sm font-medium mb-1">Marketplace category *</label><input required value={form.marketplaceCategory} onChange={(e) => handleChange('marketplaceCategory', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="e.g. Food wholesaler, building materials" /></div>}
            </div>
            {form.marketplaceSellerType && <p className="text-xs text-gray-500">This creates a discoverable marketplace profile. Private quotations, customers, purchase history, invoices, and balances remain private.</p>}
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Subscription Plan *</label>
            <select value={form.planId} onChange={(e) => handleChange('planId', e.target.value)} disabled={form.subscriptionMode === 'shared'} className="w-full px-3 py-2 border rounded-lg disabled:bg-gray-100 disabled:text-gray-500">
              <option value="">Select a plan</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name} - {p.price} {p.currency}/{p.billingCycle}</option>)}
            </select>
            {form.subscriptionMode === 'shared' && <p className="mt-1 text-xs text-gray-500">The new business inherits the selected billing business’s plan and term.</p>}
          </div>
          <div className="rounded-md border p-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={form.startTrial}
                onChange={(e) => handleChange('startTrial', e.target.checked)}
                disabled={form.subscriptionMode === 'shared'}
                className="mt-1 h-4 w-4 rounded border-gray-300"
              />
              <span>
                <span className="block text-sm font-medium">Start this business on a trial</span>
                <span className="mt-1 block text-sm text-gray-500">The selected plan applies during the trial. Login access is automatically blocked when the trial expires unless the subscription is updated.</span>
              </span>
            </label>
            {form.startTrial && (
              <div className="mt-4 max-w-xs">
                <label htmlFor="trial-days" className="mb-1 block text-sm font-medium">Trial duration (days) *</label>
                <input
                  id="trial-days"
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  required
                  value={form.trialDays}
                  onChange={(e) => handleChange('trialDays', e.target.value)}
                  className="w-full rounded-lg border px-3 py-2"
                />
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-lg border p-6 space-y-4">
          <h2 className="text-lg font-semibold flex items-center gap-2"><User className="w-5 h-5" /> Owner Account</h2>
          <label className="flex items-start gap-3 rounded-md border p-3">
            <input type="checkbox" checked={form.reuseExistingOwner} onChange={event => handleChange('reuseExistingOwner', event.target.checked)} className="mt-1 h-4 w-4" />
            <span><span className="block text-sm font-medium">Use an existing owner login</span><span className="mt-1 block text-xs text-gray-500">Attach this business to an existing owner. Active owner emails are also linked automatically if this option is left unchecked.</span></span>
          </label>
          {form.reuseExistingOwner && <div className="rounded-md border p-4 space-y-3">
            <h3 className="text-sm font-medium">Subscription billing</h3>
            <div className="space-y-2">
              <label className="flex items-start gap-3">
                <input type="radio" name="subscription-mode" checked={form.subscriptionMode === 'separate'} onChange={() => handleChange('subscriptionMode', 'separate')} className="mt-1" />
                <span><span className="block text-sm font-medium">Separate subscription</span><span className="block text-xs text-gray-500">This business has its own plan, invoices, and payment history.</span></span>
              </label>
              <label className="flex items-start gap-3">
                <input type="radio" name="subscription-mode" checked={form.subscriptionMode === 'shared'} onChange={() => handleChange('subscriptionMode', 'shared')} className="mt-1" />
                <span><span className="block text-sm font-medium">Share an existing subscription</span><span className="block text-xs text-gray-500">One subscription payment covers both businesses. Their operations, records, feature overrides, and plan limits remain separate per business.</span></span>
              </label>
            </div>
            {form.subscriptionMode === 'shared' && <div>
              <label className="block text-sm font-medium mb-1">Billing business *</label>
              <select value={form.subscriptionBillingTenantId} onChange={event => handleChange('subscriptionBillingTenantId', event.target.value)} disabled={ownerBusinessesLoading || ownerBusinesses.length === 0} className="w-full px-3 py-2 border rounded-lg disabled:bg-gray-100">
                <option value="">{ownerBusinessesLoading ? 'Loading owner businesses…' : 'Select billing business'}</option>
                {ownerBusinesses.map(item => <option key={item.id} value={item.id}>{item.name} — {item.plan?.name || 'No plan'} ({item.status})</option>)}
              </select>
              {!ownerBusinessesLoading && ownerBusinesses.length === 0 && <p className="mt-1 text-xs text-amber-700">No eligible billing business was found for this owner login. Choose a separate subscription instead.</p>}
            </div>}
          </div>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {!form.reuseExistingOwner && <div><label className="block text-sm font-medium mb-1">Owner Name</label><input value={form.ownerName} onChange={(e) => handleChange('ownerName', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Required for a new owner; ignored for an existing login" /></div>}
            <div><label className="block text-sm font-medium mb-1">Owner Email *</label><input required type="email" value={form.ownerEmail} onChange={(e) => handleChange('ownerEmail', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="john@freshmart.com" /></div>
            {!form.reuseExistingOwner && <div><label className="block text-sm font-medium mb-1">Owner Phone</label><input type="tel" value={form.ownerPhone} onChange={(e) => handleChange('ownerPhone', e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="+256 700 123 456" autoComplete="tel" /></div>}
            {!form.reuseExistingOwner && <div className="md:col-span-2">
              <label className="block text-sm font-medium mb-1">Temporary Password</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} value={form.ownerPassword} onChange={(e) => handleChange('ownerPassword', e.target.value)} className="w-full rounded-lg border px-3 py-2 pr-10" placeholder="Auto-generated if empty" />
                  <button type="button" onClick={() => setShowPassword((prev) => !prev)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-500 hover:bg-gray-100">
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button type="button" onClick={() => handleChange('ownerPassword', generatePassword())} className="inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50">
                  <RefreshCw className="h-4 w-4" />
                  Generate
                </button>
                <button type="button" onClick={() => navigator.clipboard.writeText(form.ownerPassword)} className="inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50">
                  <Copy className="h-4 w-4" />
                  Copy
                </button>
              </div>
            </div>}
          </div>
        </div>

        <button type="submit" disabled={loading} className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2">
          {loading ? <><Loader2 className="w-5 h-5 animate-spin" /> Provisioning...</> : <><Building2 className="w-5 h-5" /> Provision Business</>}
        </button>
      </form>
    </div>
  )
}

export default ProvisionPage
