import { getApiBaseUrl, resolveApiUrl } from './apiConfig'
import { cacheTenantFormattingSettings } from './utils'
import type { WorkingHours } from '@/components/WorkingHoursEditor'

const API_URL = getApiBaseUrl()

interface RequestOptions {
  cache?: RequestCache
  signal?: AbortSignal
  params?: Record<string, string | number | boolean | undefined>
  body?: unknown
  headers?: Record<string, string>
  skipAuth?: boolean
}

class ApiError extends Error {
  status: number
  data: unknown

  constructor(message: string, status: number, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

export function getAuthToken(): string | null {
  const stored = localStorage.getItem('auth_tokens')
  if (stored) {
    try { return JSON.parse(stored).accessToken } catch { return null }
  }
  return localStorage.getItem('token')
}

function addSelectedBranchHeader(headers: Record<string, string>) {
  const branchId = localStorage.getItem('selectedBranchId')
  if (branchId && branchId !== 'all') headers['X-JibuSales-Branch'] = branchId
  return headers
}

function clearStoredAuth(): string | null {
  let role: string | null = null
  try {
    const storedUser = localStorage.getItem('auth_user') || localStorage.getItem('user')
    role = storedUser ? JSON.parse(storedUser)?.role || null : null
  } catch { /* Continue clearing malformed local auth state. */ }
  localStorage.removeItem('token')
  localStorage.removeItem('auth_tokens')
  localStorage.removeItem('auth_user')
  localStorage.removeItem('user')
  return role
}

function isTenantAccountBlockedResponse(status: number, data: any) {
  return status === 403 && ['TENANT_SUSPENDED', 'TENANT_CANCELLED', 'TENANT_NOT_FOUND', 'OUTSIDE_WORKING_HOURS'].includes(data?.code)
}

function rememberTenantAccountBlockedMessage(data: any) {
  sessionStorage.setItem(
    'tenant_account_blocked_message',
    data?.message || data?.error || 'This business account is not active.'
  )
}

export const SECURITY_SETUP_REQUIRED_EVENT = 'jibu:security-setup-required'

export function markSecuritySetupRequired() {
  try {
    for (const key of ['auth_user', 'user']) {
      const stored = localStorage.getItem(key)
      if (!stored) continue
      const parsed = JSON.parse(stored)
      if (parsed && typeof parsed === 'object') {
        parsed.securitySetupRequired = true
        parsed.securityScopeVersion = 2
        localStorage.setItem(key, JSON.stringify(parsed))
      }
    }
  } catch { /* Storage may be unavailable; the event still updates the session. */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SECURITY_SETUP_REQUIRED_EVENT))
}

function isSecuritySetupRequiredResponse(status: number, data: any) {
  return status === 428 && data?.code === 'SECURITY_SETUP_REQUIRED'
}

function redirectToTenantLogin(role: string | null = null) {
  const platformRoles = new Set(['saas_admin', 'platform_admin', 'super_admin', 'platform_staff'])
  const loginPath = role && platformRoles.has(role) ? '/saas/login' : '/login'
  if (window.location.pathname !== loginPath) window.location.href = loginPath
}

function buildUrl(path: string, params?: Record<string, string | number | boolean | undefined>): string {
  const url = resolveApiUrl(path, API_URL)
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value))
      }
    })
  }
  return url.toString()
}

async function request<T>(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { params, body, headers, skipAuth, cache, signal } = options
  const url = buildUrl(path, params)
  const token = getAuthToken()

  const fetchHeaders: Record<string, string> = {
    'Accept': 'application/json',
    ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }
  if (!skipAuth) addSelectedBranchHeader(fetchHeaders)

  if (token && !skipAuth) {
    fetchHeaders['Authorization'] = `Bearer ${token}`
  }

  let response = await fetch(url, {
    method,
    cache,
    signal,
    headers: fetchHeaders,
    body: body ? JSON.stringify(body) : undefined,
  })

  if (response.status === 431 && token && !skipAuth) {
    const refreshedToken = await tryRefreshToken()
    if (refreshedToken) {
      fetchHeaders['Authorization'] = `Bearer ${refreshedToken}`
      response = await fetch(url, {
        method,
        cache,
        signal,
        headers: fetchHeaders,
        body: body ? JSON.stringify(body) : undefined,
      })
    }
  }

  const contentType = response.headers.get('content-type') || ''
  const isJson = contentType.includes('application/json')
  const data = isJson ? await response.json().catch(() => ({})) : await response.text()

  if (!response.ok) {
    if (isSecuritySetupRequiredResponse(response.status, data)) {
      markSecuritySetupRequired()
    }
    if (isTenantAccountBlockedResponse(response.status, data)) {
      rememberTenantAccountBlockedMessage(data)
      redirectToTenantLogin(clearStoredAuth())
    }
    if (response.status === 401 || (response.status === 403 && data?.message === 'Invalid token')) {
      redirectToTenantLogin(clearStoredAuth())
    }
    throw new ApiError(
      data?.error || data?.message || `HTTP ${response.status}`,
      response.status,
      data
    )
  }

  if (path.startsWith('/api/settings')) {
    cacheTenantFormattingSettings(data?.tenant || data)
  }

  return data
}
// Drop-in fetch replacement  prepends API_URL and adds auth
let isRefreshing = false
let refreshPromise: Promise<string | null> | null = null

async function tryRefreshToken(): Promise<string | null> {
  if (isRefreshing && refreshPromise) return refreshPromise
  isRefreshing = true
  refreshPromise = (async () => {
    try {
      const stored = localStorage.getItem('auth_tokens')
      if (!stored) return null
      const tokens = JSON.parse(stored)
      if (!tokens?.refreshToken) return null
      const API_BASE = getApiBaseUrl()
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      })
      if (!res.ok) {
        const data = await res.clone().json().catch(() => ({}))
        if (isTenantAccountBlockedResponse(res.status, data)) {
          rememberTenantAccountBlockedMessage(data)
          redirectToTenantLogin(clearStoredAuth())
        }
        return null
      }
      const data = await res.json()
      if (data.tokens?.accessToken) {
        localStorage.setItem('auth_tokens', JSON.stringify(data.tokens))
        if (data.user) localStorage.setItem('auth_user', JSON.stringify(data.user))
        return data.tokens.accessToken
      }
      return null
    } catch {
      return null
    } finally {
      isRefreshing = false
    }
  })()
  return refreshPromise
}

export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = getAuthToken()
  const headers: Record<string, string> = { ...((init?.headers as Record<string, string>) || {}) }
  addSelectedBranchHeader(headers)
  const currentPath = typeof window !== 'undefined' ? window.location.pathname : ''
  if (path.startsWith('/api/restaurant/') && (currentPath.startsWith('/tenant/bar/') || currentPath === '/tenant/bar')) {
    headers['X-JibuSales-Module'] = 'bar'
  }
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (init?.body && !isFormData && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
  const url = path.startsWith('http') ? path : `${API_URL}${path.startsWith('/') ? '' : '/'}${path}`
  return fetch(url, { ...init, headers }).then(async (res) => {
    if (res.status === 431 && token) {
      const newToken = await tryRefreshToken()
      if (newToken) {
        return fetch(url, { ...init, headers: { ...headers, Authorization: `Bearer ${newToken}` } })
      }
    }
    if (res.status === 428) {
      const data = await res.clone().json().catch(() => ({}))
      if (isSecuritySetupRequiredResponse(res.status, data)) markSecuritySetupRequired()
    }
    if (res.status === 403) {
      const data = await res.clone().json().catch(() => ({}))
      if (isTenantAccountBlockedResponse(res.status, data)) {
        rememberTenantAccountBlockedMessage(data)
        redirectToTenantLogin(clearStoredAuth())
      }
    }
    if (res.status === 401) {
      const data = await res.clone().json().catch(() => ({}))
      const msg = data?.message || ''
      // Token expired or invalid — try refresh once, then redirect if it fails
      if (msg === 'Token expired' || msg === 'Invalid token' || msg === 'Access token required' || msg === 'Invalid or expired refresh token') {
        const newToken = await tryRefreshToken()
        if (newToken) {
          // Retry the original request with the new token
          const retryHeaders = { ...headers, Authorization: `Bearer ${newToken}` }
          return fetch(url, { ...init, headers: retryHeaders })
        }
        // Refresh failed — clear auth and redirect
        redirectToTenantLogin(clearStoredAuth())
      }
    }
    return res
  })
}

export async function apiFetchTelemetry(path: string, init?: RequestInit): Promise<Response | null> {
  let token = getAuthToken()
  if (!token) return null

  try {
    const encodedPayload = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/')
    const payload = encodedPayload?.padEnd(Math.ceil(encodedPayload.length / 4) * 4, '=')
    const expiresAt = payload ? Number(JSON.parse(atob(payload)).exp) * 1000 : 0
    if (!expiresAt || expiresAt <= Date.now() + 90_000) {
      const refreshed = await tryRefreshToken()
      if (!refreshed) return null
      token = refreshed
    }
  } catch {
    return null
  }

  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${token}`)
  const branchId = localStorage.getItem('selectedBranchId')
  if (branchId && branchId !== 'all') headers.set('X-JibuSales-Branch', branchId)
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const url = path.startsWith('http') ? path : `${API_URL}${path.startsWith('/') ? '' : '/'}${path}`
  try {
    return await fetch(url, { ...init, headers })
  } catch {
    return null
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, options?: RequestOptions) => request<T>('POST', path, options),
  put: <T>(path: string, options?: RequestOptions) => request<T>('PUT', path, options),
  patch: <T>(path: string, options?: RequestOptions) => request<T>('PATCH', path, options),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
}

export const aiWritingApi = {
  draft: (module: 'crm' | 'planner', field: string, instruction: string) =>
    api.post<{ text: string }>(`/api/ai-writing/${module}`, { body: { field, instruction } }),
  draftGeneral: (instruction: string) =>
    api.post<{ text: string }>('/api/ai-writing/general', { body: { field: 'business text', instruction } }),
}

// Auth endpoints
export const authApi = {
  login: (email: string, password: string, portal: 'tenant' | 'saas_admin' = 'tenant') =>
    api.post<{ message: string; tokens: { accessToken: string }; user: User }>('/api/auth/login', {
      body: { email, password, portal },
      skipAuth: true,
    }),

  register: (data: RegisterData) =>
    api.post<{ message: string; user: User }>('/api/auth/register', {
      body: data,
      skipAuth: true,
    }),

  requestReset: (email: string) =>
    api.post<{ message: string; emailSent?: boolean; emailError?: string; otp?: string }>('/api/auth/request-reset', {
      body: { email },
      skipAuth: true,
    }),

  resetPassword: (data: { email: string; otp: string; newPassword: string }) =>
    api.post<{ message: string }>('/api/auth/reset-password', {
      body: data,
      skipAuth: true,
    }),

  validateToken: () =>
    api.get<{ valid: boolean; user: User }>('/api/auth/me'),

  logout: () =>
    api.post<{ message: string }>('/api/auth/logout'),

  updateProfile: (data: { fname?: string; lname?: string; phone?: string; preferredLanguage?: string; theme?: 'light' | 'dark' }) =>
    api.put<{ message: string; user: any }>('/api/auth/profile', { body: data }),

  changePassword: (currentPassword: string, newPassword: string) =>
    api.put<{ message: string }>('/api/auth/change-password', { body: { currentPassword, newPassword } }),

  uploadAvatar: (file: File) => {
    const formData = new FormData()
    formData.append('avatar', file)
    return fetch(`${API_URL}/api/auth/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getAuthToken()}` },
      body: formData,
    }).then(r => r.json())
  },
}

// Dashboard endpoints
export const dashboardApi = {
  getKpis: (signal?: AbortSignal) =>
    api.get<DashboardKpis>('/api/dashboard/kpis', { cache: 'no-store', signal }),

  getSalesChart: (signal?: AbortSignal) =>
    api.get<SalesChartData>('/api/dashboard/sales-chart', { cache: 'no-store', signal }),

  getProfitLoss: (signal?: AbortSignal) =>
    api.get<ProfitLossData>('/api/dashboard/profit-loss', { cache: 'no-store', signal }),

  getTopProducts: (signal?: AbortSignal) =>
    api.get<TopProduct[]>('/api/dashboard/top-products', { cache: 'no-store', signal }),

  getPaymentMethods: (signal?: AbortSignal) =>
    api.get<PaymentMethodData[]>('/api/dashboard/payment-methods', { cache: 'no-store', signal }),

  getDailyPerformance: (signal?: AbortSignal) =>
    api.get<DailyPerformanceData>('/api/dashboard/daily-performance', { cache: 'no-store', signal }),
}

// Inventory endpoints
export const inventoryApi = {
  getAttributeOptions: () =>
    api.get<{ sizes: string[]; brands: string[]; designs: string[] }>('/api/inventory/attributes/options'),

  list: async (q?: string, branchId?: string, itemType?: string) => {
    const data = await api.get<any>('/api/inventory', { params: { search: q, branchId, itemType, limit: 1000000 } })
    const products = Array.isArray(data?.products) ? data.products : Array.isArray(data) ? data : []
    return products.map(mapProductToInventory)
  },

  listWithDailyMovements: async (
    q?: string,
    branchId?: string,
    itemType?: string,
    movementParams?: { from?: string; to?: string },
    hospitalityView?: string
  ) => {
    const data = await api.get<any>('/api/inventory', {
      params: {
        search: q,
        branchId,
        itemType,
        hospitalityView,
        limit: 1000000,
        includeDailyMovements: true,
        from: movementParams?.from,
        to: movementParams?.to,
      },
    })
    const products = Array.isArray(data?.products) ? data.products : Array.isArray(data) ? data : []
    const movementProducts = Array.isArray(data?.movementProducts) ? data.movementProducts : products
    return { ...data, products: products.map(mapProductToInventory), movementProducts: movementProducts.map(mapProductToInventory) }
  },

  get: async (id: string) => {
    const data = await api.get<any>(`/api/inventory/${id}`)
    return mapProductToInventory(data)
  },

  create: (data: any) =>
    api.post<InventoryItem>('/api/inventory', { body: {
      name: data.product_name,
      linkedItemIds: data.linkedItemIds,
      price: data.unit_price,
      cost: data.cost_price !== '' && data.cost_price != null ? Number(data.cost_price) : 0,
      quantity: data.quantity !== '' && data.quantity != null ? Number(data.quantity) : 0,
      initialStorehouseId: data.initialStorehouseId || undefined,
      minStock: data.low_stock_alert,
      sku: data.product_id || data.sku,
      barcode: data.barcode || null,
      size: data.size || null,
      brand: data.brand || null,
      design: data.design || null,
      batchNumber: data.batchNumber || null,
      expiryDate: data.expiryDate || null,
      categoryId: data.categoryId || null,
      branchId: data.branchId || null,
      baseUnit: data.baseUnit || 'Piece',
      contentsPerBaseUnit: data.contentsPerBaseUnit === '' || data.contentsPerBaseUnit == null ? null : Number(data.contentsPerBaseUnit),
      contentsUnit: data.contentsUnit || null,
      itemType: data.itemType || 'product',
      serviceCategory: data.serviceCategory || null,
      estimatedHours: data.estimatedHours || null,
      duration: data.duration || null,
      description: data.description || null,
      rentalPrice: data.rentalPrice || null,
      rentalPeriod: data.rentalPeriod || null,
      depositAmount: data.depositAmount || null,
      replacementValue: data.replacementValue || null,
    } }),

  uploadRentalImage: async (id: string, file: File) => {
    const formData = new FormData()
    formData.append('image', file)
    const response = await apiFetch(`/api/inventory/${id}/image`, { method: 'POST', body: formData })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new ApiError(data?.error || `HTTP ${response.status}`, response.status, data)
    return data as { id: string; image: string }
  },

  deleteRentalImage: (id: string) => api.delete<{ message: string }>(`/api/inventory/${id}/image`),

  update: (id: string, data: any) =>
    api.put<InventoryItem>(`/api/inventory/${id}`, { body: {
      linkedItemIds: data.linkedItemIds,
      name: data.product_name,
      price: data.unit_price,
      cost: data.cost_price !== '' && data.cost_price != null ? Number(data.cost_price) : 0,
      minStock: data.low_stock_alert,
      sku: data.product_id || data.sku,
      barcode: data.barcode || null,
      size: data.size || null,
      brand: data.brand || null,
      design: data.design || null,
      batchNumber: data.batchNumber || null,
      expiryDate: data.expiryDate || null,
      categoryId: data.categoryId || null,
      branchId: data.branchId || null,
      baseUnit: data.baseUnit || 'Piece',
      contentsPerBaseUnit: data.contentsPerBaseUnit === '' || data.contentsPerBaseUnit == null ? null : Number(data.contentsPerBaseUnit),
      contentsUnit: data.contentsUnit || null,
      itemType: data.itemType || 'product',
      serviceCategory: data.serviceCategory || null,
      estimatedHours: data.estimatedHours || null,
      duration: data.duration || null,
      description: data.description || null,
      rentalPrice: data.rentalPrice || null,
      rentalPeriod: data.rentalPeriod || null,
      depositAmount: data.depositAmount || null,
      replacementValue: data.replacementValue || null,
    } }),

  adjustStock: (id: string, data: { adjustmentType: 'stock_in' | 'stock_out'; quantity: number; enteredQuantity?: number; unitId?: string; stockUnitName?: string; reason?: string; branchId?: string | null }) =>
    api.post<any>(`/api/inventory/${id}/stock-adjust`, { body: data }),

  getPriceHistory: async (id: string) => {
    const data = await api.get<{ history: ProductPriceHistory[] }>(`/api/inventory/${id}/price-history`)
    return Array.isArray(data?.history) ? data.history : []
  },

  delete: (id: string) =>
    api.delete<{ message: string }>(`/api/inventory/${id}`),

  // Product Units (Multi-UOM)
  getUnits: (productId: string) =>
    api.get<any>(`/api/inventory/${productId}/units`),

  addUnit: (productId: string, data: { unitName: string; conversionFactor: number; sellingPrice: number; isDefault?: boolean }) =>
    api.post<any>(`/api/inventory/${productId}/units`, { body: data }),

  updateUnit: (productId: string, unitId: string, data: { unitName?: string; conversionFactor?: number; sellingPrice?: number; isDefault?: boolean }) =>
    api.put<any>(`/api/inventory/${productId}/units/${unitId}`, { body: data }),

  deleteUnit: (productId: string, unitId: string) =>
    api.delete<any>(`/api/inventory/${productId}/units/${unitId}`),
}

// Map backend Product model to frontend InventoryItem
function mapProductToInventory(p: any): InventoryItem {
  return {
    isActive: p.isActive !== false,
    id: p.id,
    business_id: p.tenantId,
    product_id: p.sku || '',
    product_name: p.name,
    quantity: Number(p.quantity ?? 0),
    unit_price: p.price ?? 0,
    cost_price: p.cost ?? 0,
    low_stock_alert: p.minStock ?? 10,
    barcode: p.barcode || '',
    sku: p.sku || '',
    size: p.size || '',
    brand: p.brand || '',
    design: p.design || '',
    batchNumber: p.batchNumber || null,
    expiryDate: p.expiryDate || null,
    categoryId: p.categoryId ? String(p.categoryId) : p.category?.id ? String(p.category.id) : '',
    categoryName: p.category?.name || null,
    branchId: p.branchId || p.branch?.id || null,
    branch: p.branch || null,
    updated_at: p.updatedAt || p.createdAt,
    baseUnit: p.baseUnit || 'Piece',
    contentsPerBaseUnit: p.contentsPerBaseUnit == null ? null : Number(p.contentsPerBaseUnit),
    contentsUnit: p.contentsUnit || null,
    units: p.units || [],
    itemType: p.itemType || 'product',
    includedServices: p.includedServices || [],
    includedInProducts: p.includedInProducts || [],
    isUncategorized: Boolean(p.isUncategorized || (!p.categoryId && !p.category?.id && !p.category)),
    serviceCategory: p.serviceCategory || null,
    estimatedHours: p.estimatedHours || null,
    duration: p.duration || null,
    description: p.description || null,
    image: p.image || null,
    rentalPrice: p.rentalPrice || null,
    rentalPeriod: p.rentalPeriod || null,
    depositAmount: p.depositAmount || null,
    replacementValue: p.replacementValue || null,
    dailyMovement: p.dailyMovement || undefined,
  }
}

// Rentals endpoints
export const rentalsApi = {
  catalog: async () => {
    const data = await api.get<any>('/api/rentals/catalog')
    return Array.isArray(data?.items) ? data.items : []
  },
  crmOverview: async (params: { from: string; to: string; page?: number; limit?: number; search?: string }) =>
    api.get<any>('/api/rentals/crm/overview', { params }),
  crmWorkspace: () => api.get<any>('/api/rentals/crm/workspace'),
  crmShareUsers: () => api.get<{ users: Array<{ id: string; name: string }> }>('/api/rentals/crm/share-users'),
  crmShare: (collection: 'leads' | 'activities' | 'cases' | 'campaigns', id: string, data: { visibility: 'workspace' | 'restricted'; sharedWith: Array<{ userId: string; role: 'viewer' | 'editor' }> }) =>
    api.post<any>(`/api/rentals/crm/workspace/${collection}/${id}/share`, { body: data }),
  crmCreate: (collection: 'leads' | 'activities' | 'cases' | 'campaigns', data: any) =>
    api.post<any>(`/api/rentals/crm/workspace/${collection}`, { body: data }),
  crmUpdate: (collection: 'leads' | 'activities' | 'cases' | 'campaigns', id: string, data: any) =>
    api.patch<any>(`/api/rentals/crm/workspace/${collection}/${id}`, { body: data }),
  crmDelete: (collection: 'leads' | 'activities' | 'cases' | 'campaigns', id: string) =>
    api.delete<any>(`/api/rentals/crm/workspace/${collection}/${id}`),
  crmConvert: (id: string, data: { customerId?: string; creditLimit?: number; customerName?: string }) =>
    api.post<any>(`/api/rentals/crm/leads/${id}/convert`, { body: data }),
  crmFindCustomers: (params: { page: number; limit: number; search: string }) =>
    api.get<any>('/api/receivables/customers', { params }),

  list: async (params?: { status?: string; customerId?: string; startDate?: string; endDate?: string; page?: number; limit?: number }) => {
    const data = await api.get<any>('/api/rentals', { params })
    return data
  },

  receivables: async (params?: { page?: number; limit?: number }) => {
    return api.get<any>('/api/rentals/receivables', { params })
  },

  get: async (id: string) => {
    const data = await api.get<any>(`/api/rentals/${id}`)
    return data
  },

  create: (data: any) =>
    api.post<any>('/api/rentals', { body: data }),

  createHistorical: (data: any) =>
    api.post<any>('/api/rentals/historical', { body: data }),

  makeHistoricalReceivable: (id: string, data: { customerId?: string; historicalReference?: string }) =>
    api.post<any>(`/api/rentals/${id}/historical-receivable`, { body: data }),

  issueCreditNote: (id: string, data: { amount: number; reason: string; notes?: string; idempotencyKey?: string }) =>
    api.post<any>(`/api/rentals/${id}/credit-notes`, { body: data }),
  cancelCreditNote: (id: string, noteId: string, reason: string) =>
    api.patch<any>(`/api/rentals/${id}/credit-notes/${noteId}/cancel`, { body: { reason } }),
  refundCreditNote: (id: string, noteId: string, data: { amount: number; paymentMethod: string; cashAccountId: string; idempotencyKey?: string; transactionRef?: string; mobileProvider?: string; phoneNumber?: string; notes?: string }) =>
    api.post<any>(`/api/rentals/${id}/credit-notes/${noteId}/refunds`, { body: data }),

  paymentAccounts: async (paymentMethod = 'cash', branchId?: string) => {
    const data = await api.get<any>('/api/rentals/payment-accounts', { params: { paymentMethod, branchId } })
    return Array.isArray(data?.accounts) ? data.accounts : []
  },

  recordPayment: (id: string, data: { amount: number; paymentMethod: string; cashAccountId: string; idempotencyKey?: string; transactionRef?: string; mobileProvider?: string; phoneNumber?: string; notes?: string }) =>
    api.post<any>(`/api/rentals/${id}/payments`, { body: data }),

  recordSupplierPayment: (id: string, data: { rentalItemId: string; amount: number; paymentMethod: string; cashAccountId: string; idempotencyKey?: string; transactionRef?: string; mobileProvider?: string; phoneNumber?: string; reference?: string; notes?: string }) =>
    api.post<any>(`/api/rentals/${id}/supplier-payments`, { body: data }),

  refundDeposit: (id: string, data: { amount: number; paymentMethod: string; cashAccountId: string; idempotencyKey?: string; transactionRef?: string; mobileProvider?: string; phoneNumber?: string; notes?: string }) =>
    api.post<any>(`/api/rentals/${id}/deposit-refunds`, { body: data }),

  refundAdvance: (id: string, data: { amount: number; paymentMethod: string; cashAccountId: string; idempotencyKey?: string; transactionRef?: string; mobileProvider?: string; phoneNumber?: string; notes?: string }) =>
    api.post<any>(`/api/rentals/${id}/advance-refunds`, { body: data }),

  forfeitDeposit: (id: string, reason: string) =>
    api.post<any>(`/api/rentals/${id}/deposit-forfeitures`, { body: { reason, idempotencyKey: crypto.randomUUID() } }),

  receipt: (id: string, paymentId: string) =>
    api.get<any>(`/api/rentals/${id}/payments/${paymentId}/receipt`),

  return: (id: string, data: { items?: any[]; depositStatus?: string; damageFees?: Record<string, number> }) =>
    api.post<any>(`/api/rentals/${id}/return`, { body: data }),

  update: (id: string, data: any) =>
    api.put<any>(`/api/rentals/${id}`, { body: data }),

  cancel: (id: string, data: { chargePercent?: number; reason: string }) =>
    api.post<any>(`/api/rentals/${id}/cancel`, { body: data }),

  summary: () =>
    api.get<any>('/api/rentals/report/summary'),

  dashboardSummary: () =>
    api.get<any>('/api/rentals/dashboard/summary'),

  availability: (productIds: string[], startDate: string, endDate: string, branchId?: string) =>
    api.get<any>('/api/rentals/availability', { params: { productIds: productIds.join(','), startDate, endDate, branchId } }),

  checkout: (id: string, branchId?: string) =>
    api.post<any>(`/api/rentals/${id}/checkout`, { body: { branchId } }),

  generateContract: (id: string) =>
    api.post<any>(`/api/rentals/${id}/contract-draft`, { body: {} }),

  saveContractDraft: (id: string, contractDraft: string) =>
    api.put<any>(`/api/rentals/${id}/contract-draft`, { body: { contractDraft } }),
}

// Email Marketing endpoints
export const emailMarketingApi = {
  listRecipients: (params?: { search?: string; limit?: number }) =>
    api.get<any>('/api/email-marketing/recipients', { params }),

  getQuota: () =>
    api.get<any>('/api/email-marketing/quota'),
  
  listCampaigns: (params?: { status?: string; page?: number; limit?: number }) =>
    api.get<any>('/api/email-marketing/campaigns', { params }),
  
  getCampaign: (id: string) =>
    api.get<any>(`/api/email-marketing/campaigns/${id}`),

  getAnalytics: (id: string) =>
    api.get<any>(`/api/email-marketing/campaigns/${id}/analytics`),
  
  createCampaign: (data: { 
    name: string; 
    subject: string; 
    body: string; 
    segmentCriteria?: { segment: string }; 
    recipientIds?: string[];
    scheduledFor?: string;
    branding?: {
      logoUrl?: string;
      businessName?: string;
      contactEmail?: string;
      contactPhone?: string;
      website?: string;
      address?: string;
      useCustomBranding?: boolean;
    };
  }) =>
    api.post<any>('/api/email-marketing/campaigns', { body: data }),
  
  updateCampaign: (id: string, data: { 
    name?: string; 
    subject?: string; 
    body?: string; 
    segmentCriteria?: { segment: string }; 
    recipientIds?: string[];
    scheduledFor?: string;
    branding?: {
      logoUrl?: string;
      businessName?: string;
      contactEmail?: string;
      contactPhone?: string;
      website?: string;
      address?: string;
      useCustomBranding?: boolean;
    };
  }) =>
    api.put<any>(`/api/email-marketing/campaigns/${id}`, { body: data }),
  
  deleteCampaign: (id: string) =>
    api.delete<any>(`/api/email-marketing/campaigns/${id}`),
  
  previewRecipients: (id: string) =>
    api.get<any>(`/api/email-marketing/campaigns/${id}/preview-recipients`),
  
  sendCampaign: (id: string) =>
    api.post<any>(`/api/email-marketing/campaigns/${id}/send`),
  testSendCampaign: (id: string, email?: string) =>
    api.post<any>(`/api/email-marketing/campaigns/${id}/test-send`, { body: { email } }),
  
  listTemplates: () =>
    api.get<any>('/api/email-marketing/templates'),
  
  createTemplate: (data: { name: string; subject: string; body: string; category?: string; tags?: string[] }) =>
    api.post<any>('/api/email-marketing/templates', { body: data }),

  // Image management
  uploadImage: (file: File, campaignId?: string, templateId?: string, altText?: string) => {
    const formData = new FormData()
    formData.append('image', file)
    if (campaignId) formData.append('campaignId', campaignId)
    if (templateId) formData.append('templateId', templateId)
    if (altText) formData.append('altText', altText)

    return fetch('/api/email-marketing/images', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getAuthToken() || ''}`
      },
      body: formData
    }).then(async res => {
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || data?.message || `Image upload failed (${res.status}).`)
      return data
    })
  },

  listImages: (params?: { campaignId?: string; templateId?: string }) =>
    api.get<any>('/api/email-marketing/images', { params }),

  deleteImage: (id: string) =>
    api.delete<any>(`/api/email-marketing/images/${id}`),
}

// Email Sender Configuration endpoints
export const emailSenderApi = {
  getConfig: () =>
    api.get<any>('/api/email-sender/config'),

  requestVerification: (email: string) =>
    api.post<any>('/api/email-sender/verify', { body: { email } }),

  completeVerification: (token: string) =>
    api.post<any>('/api/email-sender/verify/complete', { body: { token } }),

  updateConfig: (email: string) =>
    api.put<any>('/api/email-sender/config', { body: { email } }),

  clearConfig: () =>
    api.delete<any>('/api/email-sender/config'),

  getVerifications: () =>
    api.get<any>('/api/email-sender/verifications'),
}

export const plannerApi = {
  list: () => api.get<any>('/api/widgets/planner'),
  save: (items: any[]) => api.put<any>('/api/widgets/planner', { body: { items } }),
  createEntry: (item: Record<string, unknown>) => api.post<any>('/api/widgets/planner/entry', { body: item }),
  shareUsers: () => api.get<{ users: Array<{ id: string; name: string }> }>('/api/widgets/planner/share-users'),
  share: (id: string, data: { visibility: 'workspace' | 'restricted'; sharedWith: Array<{ userId: string; role: 'viewer' | 'editor' }> }) =>
    api.post<any>(`/api/widgets/planner/${encodeURIComponent(id)}/share`, { body: data }),
  updateShared: (id: string, data: Record<string, unknown>) => api.patch<any>(`/api/widgets/planner/${encodeURIComponent(id)}`, { body: data }),
  deleteEntry: (id: string) => api.delete<any>(`/api/widgets/planner/${encodeURIComponent(id)}`),
}

// Sales endpoints
export const salesApi = {
  list: async (params?: { start?: string; end?: string }) => {
    const mappedParams: Record<string, string | number | boolean | undefined> = {}
    if (params?.start) mappedParams.from = params.start
    if (params?.end) mappedParams.to = params.end
    const data = await api.get<any>('/api/sales', { params: { ...mappedParams, limit: 1000000 } })
    return Array.isArray(data?.sales) ? data.sales : Array.isArray(data) ? data : []
  },

  create: (data: Partial<Sale>) =>
    api.post<Sale>('/api/sales', { body: data }),

  checkout: (cart: CartItem[], payment_mode: string, cashDiscount?: number, paymentDetails?: { mobileProvider?: string; phoneNumber?: string; transactionId?: string; customerName?: string; customerId?: string; amountPaid?: number; changeGiven?: number; currency?: string; unitsPerBase?: number; priceGroupId?: string; gateway?: { method?: string; channel?: string; msisdn?: string; accountId?: string } }) =>
    api.post<{ message: string; count: number; total: number; foreignTotal?: number; baseCurrency?: string; exchangeRateToBase?: number; sale: any; payment?: any; paymentError?: string | null }>('/api/sales/checkout', {
      body: {
        cart: cart.map(c => c.isCustom ? {
          customName: c.name,
          qty: c.qty,
          price: c.selling_price * (paymentDetails?.unitsPerBase || 1),
          discount: (c.discount || 0) * (paymentDetails?.unitsPerBase || 1),
          cashDiscount: (c.cashDiscount || 0) * (paymentDetails?.unitsPerBase || 1),
        } : {
          serviceJobs: c.serviceJobs,
          productId: c.productId || c.id,
          qty: c.qty,
          price: c.selling_price * (paymentDetails?.unitsPerBase || 1),
          discount: (c.discount || 0) * (paymentDetails?.unitsPerBase || 1),
          cashDiscount: (c.cashDiscount || 0) * (paymentDetails?.unitsPerBase || 1),
          unitName: c.unitName || null,
          conversionFactor: c.conversionFactor ?? null,
          useGroupPrice: c.groupPriced === true,
        }),
        paymentMethod: payment_mode,
        cashDiscount: (cashDiscount || 0) * (paymentDetails?.unitsPerBase || 1),
        mobileProvider: paymentDetails?.mobileProvider,
        phoneNumber: paymentDetails?.phoneNumber,
        transactionId: paymentDetails?.transactionId,
        customerName: paymentDetails?.customerName,
        customerId: paymentDetails?.customerId,
        amountPaid: paymentDetails?.amountPaid,
        changeGiven: paymentDetails?.changeGiven,
        currency: paymentDetails?.currency,
        unitsPerBase: paymentDetails?.unitsPerBase,
        priceGroupId: paymentDetails?.priceGroupId || undefined,
        gateway: paymentDetails?.gateway,
      },
    }),
}

// Purchases endpoints
export const purchasesApi = {
  list: async (params?: { start?: string; end?: string }) => {
    const mappedParams: Record<string, string | number | boolean | undefined> = {}
    if (params?.start) mappedParams.from = params.start
    if (params?.end) mappedParams.to = params.end
    const data = await api.get<any>('/api/purchases', { params: { ...mappedParams, limit: 1000000 } })
    return Array.isArray(data?.purchases) ? data.purchases : Array.isArray(data) ? data : []
  },

  create: (data: Partial<Purchase>) =>
    api.post<Purchase>('/api/purchases', { body: data }),

  checkout: (items: PurchaseItem[], vendor_name: string, invoice_no: string, date?: string, paymentMethod?: string) =>
    api.post<{ message: string; count: number; total: number; purchase: any }>('/api/purchases/checkout', {
      body: {
        cart: items.map((item) => ({
          productId: item.id,
          quantity: item.qty,
          cost: item.unit_cost,
        })),
        supplier: vendor_name,
        refNo: invoice_no,
        notes: date,
        paymentMethod: paymentMethod || 'cash',
      },
    }),
}

// Categories endpoint
export const categoriesApi = {
  list: async (type?: string) => {
    const url = type ? `/api/inventory/categories?type=${type}` : '/api/inventory/categories'
    const data = await api.get<any>(url)
    const categories = Array.isArray(data)
      ? data
      : Array.isArray(data?.categories)
        ? data.categories
        : Array.isArray(data?.data)
          ? data.data
          : []

    return categories
      .filter((category: any) => category?.id && category?.name)
      .map((category: any) => ({
        ...category,
        id: String(category.id),
        name: String(category.name),
      })) as Array<{ id: string; name: string; slug?: string; categoryType?: 'product' | 'service' | 'rental' }>
  },
  create: (data: { name: string; slug?: string; categoryType: 'product' | 'service' | 'rental' }) =>
    api.post<{ category: { id: string; name: string; categoryType: 'product' | 'service' | 'rental' } }>('/api/inventory/categories', { body: data }),
}

// Reports endpoints
const lineCogs = (item: any) => {
  const rawCost = item?.cost
  if (rawCost !== null && rawCost !== undefined && rawCost !== '') {
    const savedCost = Number(rawCost)
    if (Number.isFinite(savedCost)) return savedCost * Number(item?.quantity || 0)
  }
  const productCost = Number(item?.product?.cost || 0)
  const conversionFactor = Number(item?.conversionFactor || 1)
  const effectiveCost = productCost * (Number.isFinite(conversionFactor) && conversionFactor > 0 ? conversionFactor : 1)
  return effectiveCost * Number(item?.quantity || 0)
}

const saleNetRevenue = (sale: any) => Math.max(0, Number(sale?.total || 0) - Number(sale?.tax || 0))

export const reportsApi = {
  getProducts: async () => {
    const data = await api.get<any>('/api/reports/sales')
    const sales = Array.isArray(data?.sales) ? data.sales : Array.isArray(data) ? data : []
    // Aggregate top products from sale items
    const productMap: Record<string, { product: string; quantity: number; revenue: number; profit: number }> = {}
    for (const sale of sales) {
      for (const item of sale.items || []) {
        const name = item.product?.name || item.productId || 'Unknown'
        if (!productMap[name]) productMap[name] = { product: name, quantity: 0, revenue: 0, profit: 0 }
        productMap[name].quantity += item.quantity || 0
        productMap[name].revenue += item.total || 0
        productMap[name].profit += (item.total || 0) - lineCogs(item)
      }
    }
    return Object.values(productMap).sort((a, b) => b.profit - a.profit)
  },

  getStaff: async () => {
    const data = await api.get<any>('/api/reports/sales')
    const sales = Array.isArray(data?.sales) ? data.sales : Array.isArray(data) ? data : []
    // Aggregate staff performance from sales
    const staffMap: Record<string, { staff: string; sales_count: number; total_revenue: number; profit: number }> = {}
    for (const sale of sales) {
      const name = sale.user ? `${sale.user.fname || ''} ${sale.user.lname || ''}`.trim() || 'Unknown' : 'Unknown'
      if (!staffMap[name]) staffMap[name] = { staff: name, sales_count: 0, total_revenue: 0, profit: 0 }
      staffMap[name].sales_count += 1
      staffMap[name].total_revenue += saleNetRevenue(sale)
      const cost = (sale.items || []).reduce((s: number, i: any) => s + lineCogs(i), 0)
      staffMap[name].profit += saleNetRevenue(sale) - cost
    }
    return Object.values(staffMap).sort((a, b) => b.profit - a.profit)
  },

  getDaily: async () => {
    const data = await api.get<any>('/api/reports/sales')
    const sales = Array.isArray(data?.sales) ? data.sales : Array.isArray(data) ? data : []
    // Group by day
    const dayMap: Record<string, { date: string; gross: number; discount: number; tax: number; cost: number; profit: number }> = {}
    for (const sale of sales) {
      const day = new Date(sale.createdAt).toISOString().slice(0, 10)
      if (!dayMap[day]) dayMap[day] = { date: day, gross: 0, discount: 0, tax: 0, cost: 0, profit: 0 }
      const revenue = saleNetRevenue(sale)
      dayMap[day].gross += revenue
      dayMap[day].discount += sale.discount || 0
      dayMap[day].tax += sale.tax || 0
      const cost = (sale.items || []).reduce((s: number, i: any) => s + lineCogs(i), 0)
      dayMap[day].cost += cost
      dayMap[day].profit += revenue - cost
    }
    return Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date))
  },

  getMonthly: async () => {
    const data = await api.get<any>('/api/reports/sales')
    const sales = Array.isArray(data?.sales) ? data.sales : Array.isArray(data) ? data : []
    // Group by month
    const monthMap: Record<string, { month: string; gross: number; discount: number; tax: number; cost: number; profit: number }> = {}
    for (const sale of sales) {
      const m = new Date(sale.createdAt).toISOString().slice(0, 7)
      if (!monthMap[m]) monthMap[m] = { month: m, gross: 0, discount: 0, tax: 0, cost: 0, profit: 0 }
      const revenue = saleNetRevenue(sale)
      monthMap[m].gross += revenue
      monthMap[m].discount += sale.discount || 0
      monthMap[m].tax += sale.tax || 0
      const cost = (sale.items || []).reduce((s: number, i: any) => s + lineCogs(i), 0)
      monthMap[m].cost += cost
      monthMap[m].profit += revenue - cost
    }
    return Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month))
  },
}

// ==================== NEW REPORTS API (v2) ====================
export type ReportParams = Record<string, string | number | boolean | undefined>

export const reportsApiV2 = {
  clinicOperations: (params?: ReportParams) => api.get<any>('/api/clinic/reports', { params }),
  hospitalReports: (params?: ReportParams) => api.get<any>('/api/hospital/reports', { params }),
  pharmacyOperations: (params?: ReportParams) => api.get<any>('/api/pharmacy/reports', { params }),
  propertyManagement: (params?: ReportParams) => api.get<any>('/api/property-management/reports', { params }),
  schoolReports: (params?: ReportParams) => api.get<any>('/api/school/reports', { params }),
  restaurantReports: (params?: ReportParams) => api.get<any>('/api/restaurant/reports/sales', { params }),
  restaurantOrderReports: (params?: ReportParams) => api.get<any>('/api/restaurant/reports/orders', { params }),
  agricultureReports: (params?: ReportParams) => api.get<any>('/api/agriculture/reports', { params }),
  financialServicesReports: (params?: ReportParams) => api.get<any>('/api/financial-services/reports', { params }),
  propertyTenancies: () => api.get<any[]>('/api/property-management/reports/tenancies'),
  propertyTenancyStatement: (tenancyId: string) => api.get<any>(`/api/property-management/tenancies/${encodeURIComponent(tenancyId)}/statement`),
  // Sales Reports
  salesSummary: (params?: ReportParams) => api.get<any>('/api/reports/sales/summary', { params }),
  dailyBusiness: (params?: ReportParams) => api.get<any>('/api/reports/daily-business', { params }),
  salesDaily: (params?: ReportParams) => api.get<any>('/api/reports/sales/daily', { params }),
  salesWeekly: (params?: ReportParams) => api.get<any>('/api/reports/sales/weekly', { params }),
  salesMonthly: (params?: ReportParams) => api.get<any>('/api/reports/sales/monthly', { params }),
  salesByProduct: (params?: ReportParams) => api.get<any>('/api/reports/sales/by-product', { params }),
  salesByCategory: (params?: ReportParams) => api.get<any>('/api/reports/sales/by-category', { params }),
  salesByCustomer: (params?: ReportParams) => api.get<any>('/api/reports/sales/by-customer', { params }),
  salesByUser: (params?: ReportParams) => api.get<any>('/api/reports/sales/by-user', { params }),
  salesByBranch: (params?: ReportParams) => api.get<any>('/api/reports/sales/by-branch', { params }),
  salesDiscounts: (params?: ReportParams) => api.get<any>('/api/reports/sales/discounts', { params }),
  salesReturns: (params?: ReportParams) => api.get<any>('/api/reports/sales/returns', { params }),

  // Inventory Reports
  inventoryStock: (params?: ReportParams) => api.get<any>('/api/reports/inventory/stock', { params }),
  inventoryValuation: (params?: ReportParams) => api.get<any>('/api/reports/inventory/valuation', { params }),
  inventoryLowStock: (params?: ReportParams) => api.get<any>('/api/reports/inventory/low-stock', { params }),
  inventoryOutOfStock: (params?: ReportParams) => api.get<any>('/api/reports/inventory/out-of-stock', { params }),
  inventoryStockMovement: (params?: ReportParams) => api.get<any>('/api/reports/inventory/stock-movement', { params }),
  inventoryStockIn: (params?: ReportParams) => api.get<any>('/api/reports/inventory/stock-in', { params }),
  inventoryAdjustments: (params?: ReportParams) => api.get<any>('/api/reports/inventory/adjustments', { params }),
  inventoryExpiry: (params?: ReportParams) => api.get<any>('/api/reports/inventory/expiry', { params }),
  inventoryDamaged: (params?: ReportParams) => api.get<any>('/api/reports/inventory/damaged', { params }),
  inventoryFastMoving: (params?: ReportParams) => api.get<any>('/api/reports/inventory/fast-moving', { params }),
  inventorySlowMoving: (params?: ReportParams) => api.get<any>('/api/reports/inventory/slow-moving', { params }),
  inventoryProductLedger: (params?: ReportParams) => api.get<any>('/api/reports/inventory/product-ledger', { params }),

  // Financial Reports
  financialProfitLoss: (params?: ReportParams) => api.get<any>('/api/reports/financial/profit-loss', { params }),
  financialIncome: (params?: ReportParams) => api.get<any>('/api/reports/financial/income', { params }),
  financialExpense: (params?: ReportParams) => api.get<any>('/api/reports/financial/expense', { params }),
  financialCashFlow: (params?: ReportParams) => api.get<any>('/api/reports/financial/cash-flow', { params }),
  financialTrialBalance: (params?: ReportParams) => api.get<any>('/api/reports/financial/trial-balance', { params }),
  financialBalanceSheet: (params?: ReportParams) => api.get<any>('/api/reports/financial/balance-sheet', { params }),
  financialGeneralLedger: (params?: ReportParams) => api.get<any>('/api/reports/financial/general-ledger', { params }),
  financialBankTransactions: (params?: ReportParams) => api.get<any>('/api/reports/financial/bank-transactions', { params }),
  financialTax: (params?: ReportParams) => api.get<any>('/api/reports/financial/tax', { params }),

  // Customer Reports
  customersList: (params?: ReportParams) => api.get<any>('/api/reports/customers/list', { params }),
  customersSales: (params?: ReportParams) => api.get<any>('/api/reports/customers/sales', { params }),
  customersBalance: (params?: ReportParams) => api.get<any>('/api/reports/customers/balance', { params }),
  customersReceivables: (params?: ReportParams) => api.get<any>('/api/reports/customers/receivables', { params }),
  customersTop: (params?: ReportParams) => api.get<any>('/api/reports/customers/top', { params }),
  customersLedger: (params?: ReportParams) => api.get<any>('/api/reports/customers/ledger', { params }),
  customersStatement: (params?: ReportParams) => api.get<any>('/api/reports/customers/statement', { params }),
  customersCreditNotes: (params?: ReportParams) => api.get<any>('/api/reports/customers/credit-notes', { params }),

  // Supplier Reports
  suppliersList: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/list', { params }),
  suppliersPurchases: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/purchases', { params }),
  suppliersPayables: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/payables', { params }),
  suppliersBalance: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/balance', { params }),
  suppliersStatement: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/statement', { params }),
  suppliersLedger: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/ledger', { params }),
  suppliersDebitNotes: (params?: ReportParams) => api.get<any>('/api/reports/suppliers/debit-notes', { params }),
  decisionSupport: (params?: ReportParams) => api.get<any>('/api/reports/decision-support', { params }),

  // Receivables Reports
  receivablesOutstanding: (params?: ReportParams) => api.get<any>('/api/reports/receivables/outstanding', { params }),
  receivablesAging: (params?: ReportParams) => api.get<any>('/api/reports/receivables/aging', { params }),
  receivablesCollection: (params?: ReportParams) => api.get<any>('/api/reports/receivables/collection', { params }),
  receivablesOverdue: (params?: ReportParams) => api.get<any>('/api/reports/receivables/overdue', { params }),

  // Payables Reports
  payablesOutstanding: (params?: ReportParams) => api.get<any>('/api/reports/payables/outstanding', { params }),
  payablesAging: (params?: ReportParams) => api.get<any>('/api/reports/payables/aging', { params }),
  payablesPaymentHistory: (params?: ReportParams) => api.get<any>('/api/reports/payables/payment-history', { params }),
  payablesOverdue: (params?: ReportParams) => api.get<any>('/api/reports/payables/overdue', { params }),

  // Business Performance Reports
  performanceBranch: (params?: ReportParams) => api.get<any>('/api/reports/performance/branch', { params }),
  performanceProduct: (params?: ReportParams) => api.get<any>('/api/reports/performance/product', { params }),
  performanceCategory: (params?: ReportParams) => api.get<any>('/api/reports/performance/category', { params }),
  performanceUserActivity: (params?: ReportParams) => api.get<any>('/api/reports/performance/user-activity', { params }),
  performanceTopProducts: (params?: ReportParams) => api.get<any>('/api/reports/performance/top-products', { params }),
  performanceLeastProducts: (params?: ReportParams) => api.get<any>('/api/reports/performance/least-products', { params }),

  // Service Reports
  servicesSummary: (params?: ReportParams) => api.get<any>('/api/reports/services/summary', { params }),
  servicesList: (params?: ReportParams) => api.get<any>('/api/reports/services/list', { params }),
  servicesSales: (params?: ReportParams) => api.get<any>('/api/reports/services/sales', { params }),
  servicesByCategory: (params?: ReportParams) => api.get<any>('/api/reports/services/by-category', { params }),
  servicesByBranch: (params?: ReportParams) => api.get<any>('/api/reports/services/by-branch', { params }),
  servicesTop: (params?: ReportParams) => api.get<any>('/api/reports/services/top', { params }),

  // Service Business Reports
  svcAppointments: (params?: ReportParams) => api.get<any>('/api/reports/service-business/appointments', { params }),
  svcTechnicians: (params?: ReportParams) => api.get<any>('/api/reports/service-business/technicians', { params }),
  svcContracts: (params?: ReportParams) => api.get<any>('/api/reports/service-business/contracts', { params }),
  svcFeedback: (params?: ReportParams) => api.get<any>('/api/reports/service-business/feedback', { params }),
  svcJobCards: (params?: ReportParams) => api.get<any>('/api/reports/service-business/job-cards', { params }),
  salesServiceJobs: (params?: ReportParams) => api.get<any>('/api/reports/sales/service-jobs', { params }),
  svcWorkOrders: (params?: ReportParams) => api.get<any>('/api/reports/service-business/work-orders', { params }),

  // Rental Reports
  rentalsSummary: (params?: ReportParams) => api.get<any>('/api/reports/rentals/summary', { params }),
  rentalsList: (params?: ReportParams) => api.get<any>('/api/reports/rentals/list', { params }),
  rentalsByItem: (params?: ReportParams) => api.get<any>('/api/reports/rentals/by-item', { params }),
  rentalsByCustomer: (params?: ReportParams) => api.get<any>('/api/reports/rentals/by-customer', { params }),
  rentalsByBranch: (params?: ReportParams) => api.get<any>('/api/reports/rentals/by-branch', { params }),
  rentalsActive: (params?: ReportParams) => api.get<any>('/api/reports/rentals/active', { params }),
  rentalsOverdue: (params?: ReportParams) => api.get<any>('/api/reports/rentals/overdue', { params }),
  rentalsReturns: (params?: ReportParams) => api.get<any>('/api/reports/rentals/returns', { params }),
  rentalsDaily: (params?: ReportParams) => api.get<any>('/api/reports/rentals/daily', { params }),
  rentalsMonthly: (params?: ReportParams) => api.get<any>('/api/reports/rentals/monthly', { params }),

  // Fuel Station Reports
  fuelSalesSummary: (params?: ReportParams) => api.get<any>('/api/reports/fuel/sales-summary', { params }),
  fuelSalesByPump: (params?: ReportParams) => api.get<any>('/api/reports/fuel/sales-by-pump', { params }),
  fuelTankStock: (params?: ReportParams) => api.get<any>('/api/reports/fuel/tank-stock', { params }),
  fuelDeliveries: (params?: ReportParams) => api.get<any>('/api/reports/fuel/deliveries', { params }),
  fuelShiftSummary: (params?: ReportParams) => api.get<any>('/api/reports/fuel/shift-summary', { params }),
  fuelLubricantSales: (params?: ReportParams) => api.get<any>('/api/reports/fuel/lubricant-sales', { params }),
  fuelCarWashIncome: (params?: ReportParams) => api.get<any>('/api/reports/fuel/car-wash-income', { params }),
  fuelMeterReadings: (params?: ReportParams) => api.get<any>('/api/reports/fuel/meter-readings', { params }),

  // Manufacturing Reports
  manufacturingSummary: (params?: ReportParams) => api.get<any>('/api/reports/manufacturing/summary', { params }),
  manufacturingByProduct: (params?: ReportParams) => api.get<any>('/api/reports/manufacturing/by-product', { params }),
  manufacturingWaste: (params?: ReportParams) => api.get<any>('/api/reports/manufacturing/waste', { params }),
  manufacturingCostAnalysis: (params?: ReportParams) => api.get<any>('/api/reports/manufacturing/cost-analysis', { params }),
  manufacturingBom: (params?: ReportParams) => api.get<any>('/api/reports/manufacturing/bom', { params }),

  // Business Analysis
  executiveSummary: (params?: ReportParams) => api.get<any>('/api/reports/analysis/executive-summary', { params }),
}

// Admin endpoints
export const adminApi = {
  getMetrics: () =>
    api.get<AdminMetrics>('/api/admin/metrics'),

  getBusinesses: () =>
    api.get<Business[]>('/api/admin/businesses'),

  createBusiness: (data: Partial<Business>) =>
    api.post<Business>('/api/admin/businesses', { body: data }),

  createOwner: (data: CreateOwnerData) =>
    api.post<{ message: string; email: string; business_id: string }>('/api/admin/owners', { body: data }),

  getSubscriptions: () =>
    api.get<Subscription[]>('/api/admin/subscriptions'),

  createSubscription: (data: Partial<Subscription>) =>
    api.post<Subscription>('/api/admin/subscriptions', { body: data }),

  getInvoices: () =>
    api.get<Invoice[]>('/api/admin/invoices'),

  schemaCheck: () =>
    api.get<{ ok: boolean; tables: SchemaTable[]; report: string }>('/api/admin/schema-check'),

  getOwners: (params?: { search?: string }) =>
    api.get<any[]>('/api/admin/owners', { params }),

  resetOwnerPassword: (id: string, password: string) =>
    api.post<{ message: string }>(`/api/admin/owners/${id}/reset-password`, { body: { password } }),

  updateSubscription: (id: string, data: { planId?: string; status?: string }) =>
    api.patch<any>(`/api/admin/subscriptions/${id}`, { body: data }),
}

// Platform endpoints
export const platformApi = {
  getStats: () =>
    api.get<any>('/api/platform/stats'),

  getPlans: () =>
    api.get<any[]>('/api/platform/plans'),

  createPlan: (data: any) =>
    api.post<any>('/api/platform/plans', { body: data }),

  updatePlan: (id: string, data: any) =>
    api.put<any>(`/api/platform/plans/${id}`, { body: data }),

  deletePlan: (id: string) =>
    api.delete<{ message: string }>(`/api/platform/plans/${id}`),

  getFeatures: () =>
    api.get<any[]>('/api/platform/features'),

  createFeature: (data: any) =>
    api.post<any>('/api/platform/features', { body: data }),

  deleteFeature: (id: string) =>
    api.delete<{ message: string }>(`/api/platform/features/${id}`),

  getPlanFeatures: (planId: string) =>
    api.get<any[]>(`/api/platform/plans/${planId}/features`),

  togglePlanFeature: (planId: string, featureId: string, enabled: boolean) =>
    api.post<any>(`/api/platform/plans/${planId}/features/${featureId}`, { body: { enabled } }),
}

// Tenant endpoints
export const tenantsApi = {
  list: (params?: { status?: string; search?: string }) =>
    api.get<any>('/api/tenants', { params }),

  get: (id: string) =>
    api.get<any>(`/api/tenants/${id}`),

  activate: (id: string) =>
    api.post<any>(`/api/tenants/${id}/activate`),

  suspend: (id: string) =>
    api.post<any>(`/api/tenants/${id}/suspend`),

  updatePlan: (id: string, planId: string) =>
    api.put<any>(`/api/tenants/${id}/plan`, { body: { planId } }),
}

// Branch endpoints
export const branchesApi = {
  active: async () => {
    const data = await api.get<any>('/api/branches/options')
    return (Array.isArray(data?.branches) ? data.branches : Array.isArray(data) ? data : []) as BranchOption[]
  },
  list: async () => {
    const data = await api.get<any>('/api/branches')
    return (Array.isArray(data?.branches) ? data.branches : Array.isArray(data) ? data : []) as BranchOption[]
  },
  create: (data: { name: string; address?: string; isActive?: boolean }) =>
    api.post<{ message: string; branch: any }>('/api/branches', { body: data }),
  update: (id: string, data: { name?: string; address?: string; isActive?: boolean }) =>
    api.put<{ message: string; branch: any }>(`/api/branches/${id}`, { body: data }),
  delete: (id: string) =>
    api.delete<{ message: string }>(`/api/branches/${id}`),
}

// Staff endpoints
export const staffApi = {
  list: async () => {
    const data = await api.get<any>('/api/staff')
    return (Array.isArray(data?.staff) ? data.staff : Array.isArray(data) ? data : []) as StaffMember[]
  },

  create: (data: StaffPayload) =>
    api.post<{ message: string; staff: StaffMember; password?: string }>('/api/staff', { body: data }),

  update: (id: string, data: Partial<StaffPayload> & { isActive?: boolean; workingHours?: WorkingHours | null }) =>
    api.patch<{ message: string; staff: StaffMember }>(`/api/staff/${id}`, { body: data }),

  deactivate: (id: string) =>
    api.delete<{ message: string; staff: StaffMember }>(`/api/staff/${id}`),

  getPermissions: (id: string) =>
    api.get<any>(`/api/staff/${id}/permissions`),

  getPermissionsSchema: () =>
    api.get<{
      keys: string[]
      defaults: Record<string, Record<string, boolean>>
      permissions?: Array<{ id: string; name: string; description?: string; category: string; available?: boolean }>
      categories?: Array<{ id: string; name: string; description?: string }>
    }>('/api/staff/permissions/schema'),

  updatePermissions: (id: string, data: Record<string, boolean>) =>
    api.put<{ message: string; permissions: any }>(`/api/staff/${id}/permissions`, { body: data }),
}

// Settings endpoints
export const settingsApi = {
  get: () =>
    api.get<any>('/api/settings'),

  getTaxConfig: () =>
    api.get<any>('/api/settings/tax-config'),

  getTaxComponents: () =>
    api.get<{ components: any[] }>('/api/settings/tax-components'),

  createTaxComponent: (data: { name: string; rate: number; active?: boolean; sortOrder?: number }) =>
    api.post<{ component: any }>('/api/settings/tax-components', { body: data }),

  updateTaxComponent: (id: string, data: { name?: string; rate?: number; active?: boolean; sortOrder?: number }) =>
    api.put<{ component: any }>(`/api/settings/tax-components/${id}`, { body: data }),

  deleteTaxComponent: (id: string) =>
    api.delete<{ message: string }>(`/api/settings/tax-components/${id}`),

  getTaxTemplates: () =>
    api.get<{ country: string | null; template: { name: string; rate: number }[] }>('/api/settings/tax-templates'),

  getEfrisConfig: () =>
    api.get<{ enabled: boolean; connectionStatus: string }>('/api/settings/efris-config'),

  updateEfrisConfig: (enabled: boolean) =>
    api.put<{ enabled: boolean; connectionStatus: string }>('/api/settings/efris-config', { body: { enabled } }),

  getBusinessProfile: () =>
    api.get<any>('/api/settings/business-profile'),

  update: (data: Record<string, any>) =>
    api.put<{ message: string; tenant: any }>('/api/settings', { body: data }),

  uploadLogo: (file: File) => {
    const formData = new FormData()
    formData.append('logo', file)
    return fetch(`${API_URL}/api/settings/logo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getAuthToken()}` },
      body: formData,
    }).then(r => r.json())
  },
}

export interface LiveCurrencyRates {
  baseCurrency: string
  rates: Record<string, number>
  provider: string
  rateDate: string | null
  nextUpdateAt: string | null
  cacheStatus: 'fresh' | 'stale'
  warning?: string
}

export const currencyApi = {
  rates: (base?: string) => api.get<LiveCurrencyRates>('/api/currencies/rates', { params: { base } }),
}

export const subscriptionBillingApi = {
  get: () => api.get<any>('/api/tenants/me/billing-reminder'),
  startPayment: (data: { periodCount: number; paymentMethod: 'mobile_money' | 'card'; phoneNumber?: string; email?: string; gateway?: 'relworx' | 'pesapal'; networkProvider?: string; amount?: string | number; paymentRequestId?: string }) =>
    api.post<any>('/api/tenants/me/billing-reminder', { body: { ...data, gateway: data.gateway || 'relworx' } }),
  getPaymentStatus: (reference: string) => api.get<any>('/api/tenants/me/billing-reminder/status', { params: { reference } }),
}

// Transaction quota (rolling 30-day usage + purchasable top-ups)
export const transactionQuotaApi = {
  get: () => api.get<any>('/api/tenants/usage/transactions'),
  listTopUps: () => api.get<{ topUps: any[] }>('/api/tenants/usage/topups'),
  createTopUp: (units: number, note?: string) =>
    api.post<any>('/api/tenants/usage/topups', { body: { units, note } }),
}

// Receipt endpoints
export const receiptsApi = {
  get: async (saleId: string) => {
    const data = await api.get<any>(`/api/receipts/${saleId}`)
    return (data?.receipt || data) as ReceiptPreview
  },

  getPdf: (saleId: string) => {
    const token = getAuthToken()
    return `${API_URL}/api/receipts/${saleId}/pdf${token ? `?token=${token}` : ''}`
  },

  getEscPos: (saleId: string) =>
    api.get<{ commands: string[]; receiptNo: string }>(`/api/receipts/${saleId}/escpos`),
}

// Audit endpoints
export const auditApi = {
  list: (params?: { model?: string; action?: string; userId?: string; from?: string; to?: string; page?: number; limit?: number }) =>
    api.get<AuditLogList>('/api/audit', { params }),

  summary: () =>
    api.get<AuditSummary>('/api/audit/summary'),
}

// Barcode lookup
export const barcodeApi = {
  lookup: (barcode: string) =>
    api.get<{ products: InventoryItem[]; total: number }>('/api/inventory', { params: { barcode } }),
}

// Types
export interface User {
  id: string | number
  email: string
  role: 'saas_admin' | 'owner' | 'manager' | 'accountant' | 'attendant'
  fname: string
  lname: string
  mname?: string
  business_id?: string
  business_name?: string
  phone_number?: string
  is_active?: boolean
}

export interface BranchOption {
  id: string
  name: string
  address?: string | null
  isActive?: boolean
}

export interface StaffMember {
  id: string
  email: string
  name: string
  fname?: string
  lname?: string
  phone?: string | null
  role: 'manager' | 'accountant' | 'attendant'
  isActive: boolean
  branchId?: string | null
  branch?: BranchOption | null
  branches?: Array<{ id: string; name: string; isPrimary?: boolean }>
  cashAccountId?: string | null
  cashAccount?: { id: string; name: string; type: string } | null
}

export interface StaffPayload {
  name?: string
  fname?: string
  lname?: string
  email?: string
  password?: string
  phone?: string
  role: 'manager' | 'accountant' | 'attendant'
  branchId: string
  permissions?: Record<string, boolean>
  cashAccountId?: string | null
}

export interface RegisterData {
  email: string
  password: string
  fname: string
  lname: string
  role: string
  business_name?: string
  business_id?: string
}

export interface DashboardKpis {
  revenue: number | null
  revenueChange: number | null
  salesCount: number | null
  taxCollected: number | null
  totalDiscount: number | null
  purchases: number | null
  expenses: number | null
  cogs: number | null
  grossProfit: number | null
  netProfit: number | null
  productCount: number | null
  lowStockCount: number | null
  expiringCount?: number | null
  customerCount: number | null
  customerWithBalanceCount?: number | null
  customerWithoutBalanceCount?: number | null
    customerWalletFunds?: number | null
    customerWalletCustomerCount?: number | null
  receivablesOutstanding: number | null
  receivablesCount: number | null
  payablesOutstanding?: number | null
  supplierPayablesOutstanding?: number | null
  propertyOwnerPayablesOutstanding?: number | null
  propertyRentOutstanding?: number | null
  propertyRentTenantCount?: number | null
  propertyRentCollected?: number | null
  propertyRentIncome?: number | null
  schoolFeesCollected?: number | null
  schoolFeesOutstanding?: number | null
  schoolActiveStudents?: number | null
}

export interface SalesChartData {
  labels: string[]
  revenue: number[] | null
  expenses: number[] | null
}

export interface ProfitLossData {
  labels: string[]
  grossProfit: number[]
  netProfit: number[]
}

export interface TopProduct {
  productId: string
  name: string
  quantity: number
  revenue: number
  salesCount: number
}

export interface PaymentMethodData {
  method: string
  total: number
  count: number
}

export interface DailyPerformanceData {
  data: { day: number; label: string; revenue: number | null; cogs: number | null; expenses: number | null; profit: number | null; salesCount: number | null }[]
  summary: {
    bestDay: { day: number; revenue: number } | null
    worstDay: { day: number; revenue: number } | null
    avgDailyRevenue: number | null
    daysElapsed: number
    daysInMonth: number
  }
}

export interface InventoryItem {
  includedServices?: IncludedService[]
  includedInProducts?: IncludedService[]
  isActive?: boolean
  id: string | number
  business_id: string
  product_id: string
  product_name: string
  quantity: number
  unit_price: number
  cost_price: number
  low_stock_alert: number
  barcode?: string
  sku?: string
  size?: string | null
  brand?: string | null
  design?: string | null
  batchNumber?: string | null
  expiryDate?: string | null
  categoryId?: string
  branchId?: string | null
  branch?: BranchOption | null
  categoryName?: string | null
  updated_at: string
  baseUnit?: string
  contentsPerBaseUnit?: number | null
  contentsUnit?: string | null
  units?: any[]
  itemType?: 'product' | 'service' | 'rental'
  serviceCategory?: string | null
  estimatedHours?: number | null
  duration?: string | null
  description?: string | null
  image?: string | null
  rentalPrice?: number | null
  rentalPeriod?: string | null
  depositAmount?: number | null
  replacementValue?: number | null
  isUncategorized?: boolean
  dailyMovement?: {
    openingStock: number
    stockIn: number
    soldToday: number
    posSold: number
    receivableSold: number
    otherStockOut: number
    returns: number
    closingStock: number
    currentStock: number
    stockInDetails?: InventoryMovementDetail[]
    soldDetails?: InventoryMovementDetail[]
    otherStockOutDetails?: InventoryMovementDetail[]
    returnDetails?: InventoryMovementDetail[]
  }
}

export interface InventoryMovementDetail {
  time?: string
  type?: string
  reference?: string
  referenceId?: string
  quantity?: number
  baseQuantity?: number
  conversionFactor?: number
  unit?: string
  reason?: string
  staff?: string
  status?: string
  productName?: string
  productSku?: string
  branchName?: string
  customerId?: string | null
  customerName?: string
  customerPhone?: string
  customerBalance?: number
  customerCreditLimit?: number
  supplierId?: string | null
  supplierName?: string
  supplierPhone?: string
  supplierBalance?: number
  paymentMethod?: string
  refundMethod?: string
  lineTotal?: number
  unitPrice?: number
  unitCost?: number
  saleTotal?: number
  purchaseTotal?: number
  returnTotal?: number
  amountPaid?: number
  balance?: number
  changeGiven?: number
}

export interface ProductPriceHistory {
  id: string
  productId: string
  oldCost?: number | null
  newCost?: number | null
  oldPrice?: number | null
  newPrice?: number | null
  source?: string | null
  reference?: string | null
  reason?: string | null
  createdAt: string
  changedBy?: {
    fname?: string | null
    lname?: string | null
    email?: string | null
  } | null
}

export interface ReceiptPreview {
  id: string
  receiptNo: string
  business: {
    name: string
    email?: string | null
    phone?: string | null
    address?: string | null
    logo?: string | null
    receiptHeader?: string | null
    receiptFooter?: string | null
    currency?: string
  }
  branch?: BranchOption | null
  cashier?: string
  cashierLabel?: string
  servedBy?: string | null
  customerName?: string | null
  partyLabel?: string
  paymentMethod: string
  createdAt: string
  subtotal: number
  discount: number
  tax: number
  total: number
  baseCurrency?: string
  transactionCurrency?: string
  foreignTotal?: number
  baseTotal?: number
  exchangeRateToBase?: number
  exchangeRateAsOf?: string | null
  exchangeRateSource?: string | null
  amountPaid?: number | null
  changeGiven?: number | null
  documentTitle?: string | null
  amountLabel?: string | null
  additionalDetails?: Array<{ label: string; value: string }>
  items: Array<{
    id: string
    name: string
    sku?: string | null
    quantity: number
    price: number
    total: number
  }>
}

export interface Sale {
  id: string | number
  business_id: string
  product_id: string
  product_name: string
  quantity: number
  unit_price: number
  discount: number
  tax: number
  total: number
  cost_of_goods: number
  staff_name: string
  date: string
  payment_mode?: string
  notes?: string
}

export interface Purchase {
  id: string | number
  business_id: string
  product_id: string
  product_name: string
  quantity: number
  unit_cost: number
  total_cost: number
  vendor_name: string
  invoice_no: string
  date: string
  staff_name: string
}

export interface IncludedService { id: string; name: string; description?: string | null }
export interface SaleServiceJob { serviceProductId: string; technicianId: string; description: string; priority: string; scheduledStart?: string }

export interface CartItem {
  itemType?: string
  includedServices?: IncludedService[]
  serviceJobs?: SaleServiceJob[]
  isCustom?: boolean
  id: string | number
  productId?: string | number
  product_id: string
  name: string
  qty: number
  selling_price: number
  cost_price: number
  discount?: number
  tax?: number
  cashDiscount?: number
  unitName?: string | null
  conversionFactor?: number | null
  groupPriced?: boolean
  manualPrice?: boolean
}

export interface PurchaseItem {
  id: string | number
  product_id: string
  name: string
  qty: number
  unit_cost: number
}

export interface TopProduct {
  product: string
  quantity: number
  revenue: number
  profit: number
}

export interface StaffLeaderboard {
  staff: string
  sales_count: number
  total_revenue: number
  profit: number
}

export interface DailyReport {
  date: string
  gross: number
  discount: number
  tax: number
  cost: number
  profit: number
}

export interface MonthlyReport {
  month: string
  gross: number
  discount: number
  tax: number
  cost: number
  profit: number
}

export interface Business {
  id: string | number
  name: string
  business_id: string
  owner_id?: string
  subscription_id?: string
  subscription_tier?: string
  start_date?: string
  end_date?: string
  logo_url?: string
  status?: string
  is_active?: boolean
  created_at: string
}

export interface Subscription {
  id: string | number
  business_id?: string
  owner_email?: string
  plan: string
  billing_cycle: string
  amount: number
  status: string
  start_date?: string
  renewed_at?: string
  is_active?: boolean
  created_at?: string
}

export interface Invoice {
  id: string | number
  date: string
  amount: number
  status: 'paid' | 'pending' | 'overdue'
}

export interface CreateOwnerData {
  email: string
  password: string
  fname: string
  lname: string
  mname?: string
  business_id: string
  business_name?: string
}

export interface SchemaTable {
  table: string
  present: boolean
  columns: string[]
  missingColumns: string[]
  extraColumns: string[]
}

export interface AdminMetrics {
  cards: {
    totalBusinesses: number
    totalRegistered: number
    activeSubscriptions: number
    monthlyRevenue: number
  }
  charts: {
    revenue: { labels: string[]; data: number[] }
    plans: { labels: string[]; data: number[] }
  }
  recent: Array<{ name: string; tier: string; created_at: string | null }>
  churnRate: number
  uptimeHours: number
}

export interface AuditLogEntry {
  id: string
  tenantId: string
  userId: string
  userEmail: string
  action: string
  model: string
  recordId: string | null
  changes: { before?: Record<string, any>; after?: Record<string, any>; data?: Record<string, any> } | null
  ip: string | null
  createdAt: string
}

export interface AuditLogList {
  logs: AuditLogEntry[]
  total: number
  page: number
  limit: number
}

export interface AuditSummary {
  byModel: Record<string, number>
  byAction: Record<string, number>
  byDay: Record<string, number>
  total: number
}

// =====================
// Referral System
// =====================

export interface ReferralStats {
  totalReferrals: number
  pending: number
  signedUp: number
  subscribed: number
  completed: number
  rewardsClaimed: number
  rewardsPending: number
}

export interface Referral {
  id: string
  referralCodeId: string
  referrerTenantId: string
  referredTenantId: string | null
  referredEmail: string
  status: 'pending' | 'invited' | 'signed_up' | 'subscribed' | 'completed' | 'expired' | 'cancelled'
  rewardType: 'subscription_discount' | 'free_months' | 'credit' | 'feature_unlock'
  rewardValue: number
  rewardStatus: 'unclaimed' | 'claimed' | 'expired'
  appliedAt: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  referredTenant?: { id: string; name: string; slug: string; status: string } | null
  referrerTenant?: { id: string; name: string; slug: string } | null
  referralCode?: { code: string } | null
}

export interface ReferralReward {
  id: string
  referralId: string
  tenantId: string
  type: string
  value: number
  description: string | null
  claimedAt: string
  referral?: { referredEmail: string; status: string }
}

export interface MyReferralData {
  code: string
  referrals: Referral[]
  stats: ReferralStats
}

export interface AdminReferralStats {
  totalCodes: number
  totalReferrals: number
  pendingReferrals: number
  signedUpReferrals: number
  completedReferrals: number
  conversionRate: string
  claimedRewards: number
  totalRewards: number
}

export interface TopReferrer {
  tenant: { id: string; name: string; slug: string; email: string }
  code: string
  totalReferrals: number
  completed: number
  rewardsClaimed: number
}

export const referralApi = {
  getMyCode: () =>
    api.get<MyReferralData>('/api/referrals/my-code'),

  regenerateCode: () =>
    api.post<{ code: string }>('/api/referrals/regenerate-code', { body: {} }),

  refer: (email: string, rewardType?: string, rewardValue?: number) =>
    api.post<{ message: string; referral: Partial<Referral> }>('/api/referrals/refer', {
      body: { email, rewardType, rewardValue },
    }),

  claimReward: (referralId: string) =>
    api.post<{ message: string; reward: Partial<ReferralReward> }>(`/api/referrals/claim-reward/${referralId}`, { body: {} }),

  getRewards: () =>
    api.get<{ rewards: ReferralReward[] }>('/api/referrals/rewards'),

  trackSignup: (code: string, email: string, tenantId: string) =>
    api.post<{ message: string }>('/api/referrals/track-signup', { body: { code, email, tenantId } }),

  adminStats: () =>
    api.get<{ stats: AdminReferralStats; topReferrers: TopReferrer[]; recentReferrals: Referral[] }>('/api/referrals/admin/stats'),

  adminAll: (page = 1, limit = 20) =>
    api.get<{ referrals: Referral[]; pagination: { page: number; limit: number; total: number; pages: number } }>('/api/referrals/admin/all', { params: { page, limit } }),
}

// User Guide Steps
export interface UserGuideStep {
  id: string;
  category: string;
  stepNumber: number;
  title: string;
  description: string;
  imageUrl: string | null;
  imagePublicId: string | null;
  businessType: string | null;
  audience: 'tenant' | 'admin';
  createdAt: string;
  updatedAt: string;
}

export const userGuideApi = {
  list: (params?: { category?: string; audience?: 'tenant' | 'admin'; businessType?: string }) =>
    api.get<UserGuideStep[]>('/api/user-guide', { params }),

  grouped: (params?: { audience?: 'tenant' | 'admin'; businessType?: string }) =>
    api.get<Record<string, UserGuideStep[]>>('/api/user-guide/grouped', { params }),

  create: (data: { category: string; stepNumber?: number; title: string; description: string; businessType?: string | null; audience?: 'tenant' | 'admin' }) =>
    api.post<{ message: string; step: UserGuideStep }>('/api/user-guide', { body: data }),

  update: (id: string, data: Partial<{ category: string; stepNumber: number; title: string; description: string; imageUrl: string | null; imagePublicId: string | null; businessType: string | null; audience: 'tenant' | 'admin' }>) =>
    api.put<{ message: string; step: UserGuideStep }>(`/api/user-guide/${id}`, { body: data }),

  delete: (id: string) =>
    api.delete<{ message: string }>(`/api/user-guide/${id}`),

  uploadImage: (id: string, file: File) => {
    const formData = new FormData()
    formData.append('image', file)
    return fetch(`${API_URL}/api/user-guide/${id}/image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getAuthToken()}` },
      body: formData,
    }).then(r => r.json())
  },

  reorder: (category: string, steps: { id: string; stepNumber: number }[]) =>
    api.put<{ message: string }>(`/api/user-guide/reorder/${category}`, { body: { steps } }),
}

// Credit & Debit Notes endpoints
export const customerGroupsApi = {
  list: () => api.get<{ groups: CustomerGroup[] }>('/api/receivables/customer-groups'),
  create: (data: { name: string; description?: string }) =>
    api.post<{ group: CustomerGroup }>('/api/receivables/customer-groups', { body: data }),
  update: (id: string, data: { name?: string; description?: string; isActive?: boolean }) =>
    api.put<{ group: CustomerGroup }>(`/api/receivables/customer-groups/${id}`, { body: data }),
  remove: (id: string) => api.delete<{ message: string }>(`/api/receivables/customer-groups/${id}`),
  prices: (id: string) =>
    api.get<{ prices: CustomerGroupPrice[] }>(`/api/receivables/customer-groups/${id}/prices`),
  savePrices: (id: string, prices: Array<{ productId: string; price: number }>) =>
    api.put<{ message: string; count: number }>(`/api/receivables/customer-groups/${id}/prices`, { body: { prices } }),
}

export interface CustomerGroup {
  id: string
  name: string
  description?: string | null
  isActive: boolean
  _count?: { customers: number; prices: number }
}

export interface CustomerGroupPrice {
  id: string
  productId: string
  price: number
  product?: { id: string; name: string; sku?: string | null; price: number; itemType?: string; isActive?: boolean }
}

export const creditNotesApi = {
  list: (params?: { page?: number; limit?: number; customerId?: string; status?: string; search?: string; from?: string; to?: string }) =>
    api.get<{ data: any[]; pagination: any }>('/api/credit-debit-notes/credit-notes', { params }),
  get: (id: string) =>
    api.get<any>(`/api/credit-debit-notes/credit-notes/${id}`),
  create: (data: { customerId: string; saleId?: string; amount: number; reason: string; notes?: string; branchId?: string; items?: Array<{ productId: string; quantity: number }> }) =>
    api.post<any>('/api/credit-debit-notes/credit-notes', { body: data }),
  update: (id: string, data: { amount?: number; reason?: string; notes?: string }) =>
    api.put<any>(`/api/credit-debit-notes/credit-notes/${id}`, { body: data }),
  cancel: (id: string) =>
    api.patch<any>(`/api/credit-debit-notes/credit-notes/${id}/cancel`),
}

export const debitNotesApi = {
  list: (params?: { page?: number; limit?: number; supplierId?: string; status?: string; search?: string; from?: string; to?: string }) =>
    api.get<{ data: any[]; pagination: any }>('/api/credit-debit-notes/debit-notes', { params }),
  get: (id: string) =>
    api.get<any>(`/api/credit-debit-notes/debit-notes/${id}`),
  create: (data: { supplierId: string; purchaseId?: string; amount: number; reason: string; notes?: string; branchId?: string; items?: Array<{ productId: string; quantity: number }> }) =>
    api.post<any>('/api/credit-debit-notes/debit-notes', { body: data }),
  update: (id: string, data: { amount?: number; reason?: string; notes?: string }) =>
    api.put<any>(`/api/credit-debit-notes/debit-notes/${id}`, { body: data }),
  cancel: (id: string) =>
    api.patch<any>(`/api/credit-debit-notes/debit-notes/${id}/cancel`),
}

// =====================
// JibuSales Pay — payment orchestration
// =====================
export interface PaymentTransactionRecord {
  id: string
  tenantId: string
  branchId?: string | null
  accountId?: string | null
  reference: string
  provider: string
  adapter: string
  method: string
  channel: string
  country: string
  currency: string
  amount: number | string
  feeAmount?: number | string | null
  status: string
  msisdn?: string | null
  customerName?: string | null
  customerPhone?: string | null
  description?: string | null
  saleId?: string | null
  invoiceId?: string | null
  paymentInvoiceId?: string | null
  railType?: string
  providerPaymentId?: string | null
  providerRef?: string | null
  providerEventId?: string | null
  settledGrossAmount?: number | string | null
  gatewayFeeAmount?: number | string | null
  netPayoutAmount?: number | string | null
  ledgerStatus?: string
  ledgerEntryId?: string | null
  qrPayload?: string | null
  checkoutUrl?: string | null
  expiresAt?: string | null
  failureReason?: string | null
  completedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface PaymentInvoiceRecord {
  id: string
  tenantId: string
  branchId?: string | null
  customerId?: string | null
  customer?: { id: string; name: string; phone?: string | null; email?: string | null } | null
  invoiceNo: string
  currency: string
  country: string
  totalAmount: number | string
  amountPaid: number | string
  balanceDue: number | string
  status: 'draft' | 'unpaid' | 'partially_paid' | 'paid' | 'overpaid' | 'void' | string
  description?: string | null
  saleId?: string | null
  sourceType?: string | null
  sourceId?: string | null
  metadata?: Record<string, unknown>
  dueDate?: string | null
  issuedAt?: string | null
  paidAt?: string | null
  voidedAt?: string | null
  voidReason?: string | null
  _count?: { intents: number }
  intents?: PaymentTransactionRecord[]
  createdAt: string
  updatedAt: string
}

export interface MerchantPaymentAccountRecord {
  id: string
  provider: string
  adapter: string
  label: string
  country: string
  currency: string
  accountNo?: string | null
  methods: string[]
  capabilities: Record<string, unknown>
  status: string
  isActive: boolean
  settlementAccount?: string | null
  branchId?: string | null
  hasCredentials?: boolean
  credentialHints?: Record<string, string>
  environment?: string
  webhookUrl?: string | null
  createdAt: string
}

export interface PaymentSummary {
  totals: { count: number; volume: number; fees: number }
  successful: { count: number; volume: number; fees: number }
  pendingCount: number
  failedCount: number
  refunded: number
  byStatus: Array<{ status: string; count: number; volume: number }>
  byMethod: Array<{ method: string; count: number; volume: number }>
  byProvider: Array<{ provider: string; count: number; volume: number }>
}

export const paymentsApi = {
  providers: () =>
    api.get<{ adapters: Array<{ key: string; name: string; methods: string[]; channels: string[]; countries: string[]; currencies: string[] }>; accounts: MerchantPaymentAccountRecord[]; statuses: string[] }>('/api/payments/providers'),
  accounts: () =>
    api.get<{ accounts: MerchantPaymentAccountRecord[] }>('/api/payments/accounts'),
  gateways: () =>
    api.get<{ gateways: MerchantPaymentAccountRecord[] }>('/api/payments/gateways'),
  createAccount: (data: { provider?: string; adapter?: string; label?: string; country?: string; currency?: string; accountNo?: string; credentials?: Record<string, string>; methods?: string[]; branchId?: string; settlementAccount?: string; config?: Record<string, unknown>; status?: string }) =>
    api.post<{ account: MerchantPaymentAccountRecord }>('/api/payments/accounts', { body: data }),
  updateAccount: (id: string, data: Record<string, unknown>) =>
    api.patch<{ account: MerchantPaymentAccountRecord }>(`/api/payments/accounts/${id}`, { body: data }),
  validateAccount: (id: string) =>
    api.post<{ account: MerchantPaymentAccountRecord; valid: boolean; configured?: boolean; missing?: string[]; liveEnabled?: boolean }>(`/api/payments/accounts/${id}/validate`, { body: {} }),
  devices: (branchId?: string) =>
    api.get<{ devices: any[] }>('/api/payments/devices', { params: branchId ? { branchId } : undefined }),
  registerDevice: (data: { provider: string; name: string; deviceRef?: string; accountId?: string; branchId?: string; meta?: Record<string, unknown> }) =>
    api.post<{ device: any }>('/api/payments/devices', { body: data }),
  list: (params?: { status?: string; method?: string; provider?: string; branchId?: string; from?: string; to?: string; search?: string; page?: number; pageSize?: number }) =>
    api.get<{ items: PaymentTransactionRecord[]; total: number; page: number; pageSize: number }>('/api/payments/payments', { params }),
  summary: (params?: { from?: string; to?: string }) =>
    api.get<PaymentSummary>('/api/payments/payments/summary', { params }),
  initiate: (data: { method: string; channel?: string; amount: number; currency?: string; country?: string; msisdn?: string; customerName?: string; customerPhone?: string; customerEmail?: string; description?: string; accountId?: string; saleId?: string; invoiceId?: string; paymentInvoiceId?: string; customerId?: string; idempotencyKey?: string; metadata?: Record<string, unknown> }) =>
    api.post<{ payment: PaymentTransactionRecord; deduplicated: boolean; softPosIntent?: any; callbackToken?: string }>('/api/payments/payments/initiate', { body: data }),
  get: (id: string) =>
    api.get<{ payment: PaymentTransactionRecord; events: any[]; refunds: any[] }>(`/api/payments/payments/${id}`),
  status: (id: string) =>
    api.get<{ id: string; reference: string; status: string; amount: number; currency: string; method: string; provider: string; failureReason?: string | null; checkoutUrl?: string | null; qrPayload?: string | null }>(`/api/payments/payments/${id}/status`),
  cancel: (id: string, reason?: string) =>
    api.post<{ payment: PaymentTransactionRecord }>(`/api/payments/payments/${id}/cancel`, { body: { reason } }),
  refund: (id: string, data: { amount?: number; reason?: string }) =>
    api.post<{ refund: any; payment: PaymentTransactionRecord }>(`/api/payments/payments/${id}/refund`, { body: data }),
  qr: (id: string) =>
    api.get<{ reference: string; payload: string; amount: number; currency: string; status: string }>(`/api/payments/payments/${id}/qr`),
  invoices: (params?: { status?: string; customerId?: string; branchId?: string; search?: string; from?: string; to?: string; page?: number; pageSize?: number }) =>
    api.get<{ items: PaymentInvoiceRecord[]; total: number; page: number; pageSize: number }>('/api/payments/payment-invoices', { params }),
  invoiceSummary: (params?: { from?: string; to?: string }) =>
    api.get<any>('/api/payments/payment-invoices/summary', { params }),
  invoice: (id: string) =>
    api.get<{ invoice: PaymentInvoiceRecord }>(`/api/payments/payment-invoices/${id}`),
  invoiceIntents: (id: string, params?: { page?: number; pageSize?: number }) =>
    api.get<{ invoice: PaymentInvoiceRecord; items: PaymentTransactionRecord[]; total: number; page: number; pageSize: number }>(`/api/payments/payment-invoices/${id}/intents`, { params }),
  createInvoice: (data: { customerId?: string; invoiceNo?: string; currency?: string; country?: string; totalAmount: number; description?: string; saleId?: string; sourceType?: string; sourceId?: string; metadata?: Record<string, unknown>; dueDate?: string; status?: string; branchId?: string }) =>
    api.post<{ invoice: PaymentInvoiceRecord }>('/api/payments/payment-invoices', { body: data }),
  updateInvoiceStatus: (id: string, data: { status: string; reason?: string }) =>
    api.patch<{ invoice: PaymentInvoiceRecord }>(`/api/payments/payment-invoices/${id}/status`, { body: data }),
  initiateInvoicePayment: (id: string, data: { method: string; channel?: string; amount?: number; accountId?: string; msisdn?: string; customerName?: string; customerPhone?: string; customerEmail?: string; description?: string; idempotencyKey?: string; metadata?: Record<string, unknown> }) =>
    api.post<{ payment: PaymentTransactionRecord; invoice: PaymentInvoiceRecord; deduplicated: boolean; remainingBefore: number; softPosIntent?: any; callbackToken?: string }>(`/api/payments/payment-invoices/${id}/intents`, { body: data }),
  initiateInvoiceSoftPos: (id: string, data: { amount?: number; accountId?: string; customerName?: string; customerPhone?: string; customerEmail?: string; description?: string; idempotencyKey?: string; metadata?: Record<string, unknown> }) =>
    api.post<{ payment: PaymentTransactionRecord; invoice: PaymentInvoiceRecord; deduplicated: boolean; remainingBefore: number; softPosIntent?: any; callbackToken?: string }>(`/api/payments/payment-invoices/${id}/intents/softpos`, { body: data }),
  settlements: () =>
    api.get<{ settlements: any[] }>('/api/payments/settlements'),
  reconciliation: () =>
    api.get<any>('/api/payments/reconciliation'),
  sweep: (olderThanMinutes?: number) =>
    api.post<{ expired: number; scanned: number }>('/api/payments/sweep', { body: { olderThanMinutes } }),
  simulate: (id: string, status: string) =>
    api.post<{ accepted: boolean; applied: number }>(`/api/payments/payments/${id}/simulate`, { body: { status } }),
}

export const platformPaymentsApi = {
  overview: (date?: string) =>
    api.get<any>('/api/platform/payments/overview', { params: date ? { date } : undefined }),
  transactions: (params?: { status?: string; method?: string; provider?: string; tenantId?: string; search?: string; from?: string; to?: string; page?: number; pageSize?: number }) =>
    api.get<{ items: PaymentTransactionRecord[]; total: number; page: number; pageSize: number }>('/api/platform/payments/transactions', { params }),
  accounts: () =>
    api.get<{ accounts: any[] }>('/api/platform/payments/accounts'),
  webhooks: (limit?: number) =>
    api.get<{ logs: any[] }>('/api/platform/payments/webhooks', { params: limit ? { limit } : undefined }),
  paymentInvoices: (params?: { status?: string; tenantId?: string; search?: string; from?: string; to?: string; page?: number; pageSize?: number }) =>
    api.get<{ items: PaymentInvoiceRecord[]; total: number; page: number; pageSize: number }>('/api/platform/payments/payment-invoices', { params }),
  settlements: () =>
    api.get<{ settlements: any[] }>('/api/platform/payments/settlements'),
  tenant: (tenantId: string) =>
    api.get<any>(`/api/platform/payments/tenants/${tenantId}`),
  adapters: () =>
    api.get<{ adapters: Array<{ key: string; name: string; methods: string[]; channels: string[]; countries: string[]; currencies: string[] }> }>('/api/platform/payments/adapters'),
  createTenantAccount: (tenantId: string, data: { provider?: string; adapter?: string; label?: string; country?: string; currency?: string; accountNo?: string; credentials?: Record<string, string>; methods?: string[]; branchId?: string; settlementAccount?: string; config?: Record<string, unknown>; status?: string }) =>
    api.post<{ account: MerchantPaymentAccountRecord }>(`/api/platform/payments/tenants/${tenantId}/accounts`, { body: data }),
  updateTenantAccount: (tenantId: string, accountId: string, data: Record<string, unknown>) =>
    api.patch<{ account: MerchantPaymentAccountRecord }>(`/api/platform/payments/tenants/${tenantId}/accounts/${accountId}`, { body: data }),
  validateTenantAccount: (tenantId: string, accountId: string) =>
    api.post<{ account: MerchantPaymentAccountRecord; valid: boolean; configured?: boolean; missing?: string[] }>(`/api/platform/payments/tenants/${tenantId}/accounts/${accountId}/validate`, { body: {} }),
}

export const smsApi = {
  listMessages: (params?: { status?: string; source?: string; from?: string; to?: string; page?: number; pageSize?: number }) =>
    api.get<any>('/api/sms/messages', { params }),
  getMessage: (id: string) =>
    api.get<any>(`/api/sms/messages/${id}`),
  sendMessage: (data: { to: string; body?: string; templateId?: string; variables?: Record<string, string>; scheduledAt?: string; source?: string; customerId?: string }) =>
    api.post<any>('/api/sms/messages', { body: data }),
  sendBulk: (data: { recipients: Array<string | { to: string; variables?: Record<string, string>; customerId?: string }>; body?: string; templateId?: string; variables?: Record<string, string>; scheduledAt?: string; source?: string }) =>
    api.post<any>('/api/sms/messages/bulk', { body: data }),
  cancelMessage: (id: string) =>
    api.post<any>(`/api/sms/messages/${id}/cancel`),
  retryMessage: (id: string) =>
    api.post<any>(`/api/sms/messages/${id}/retry`),
  listTemplates: (params?: { category?: string }) =>
    api.get<any>('/api/sms/templates', { params }),
  createTemplate: (data: { name: string; body: string; category?: string }) =>
    api.post<any>('/api/sms/templates', { body: data }),
  updateTemplate: (id: string, data: { name?: string; body?: string; category?: string; isActive?: boolean }) =>
    api.patch<any>(`/api/sms/templates/${id}`, { body: data }),
  deleteTemplate: (id: string) =>
    api.delete<any>(`/api/sms/templates/${id}`),
  previewTemplate: (id: string, variables?: Record<string, string>) =>
    api.post<any>(`/api/sms/templates/${id}/preview`, { body: { variables } }),
  listCampaigns: () =>
    api.get<any>('/api/sms/campaigns'),
  getCampaign: (id: string) =>
    api.get<any>(`/api/sms/campaigns/${id}`),
  createCampaign: (data: { name: string; templateId?: string; body?: string; audience: any; scheduledAt?: string }) =>
    api.post<any>('/api/sms/campaigns', { body: data }),
  launchCampaign: (id: string, scheduledAt?: string) =>
    api.post<any>(`/api/sms/campaigns/${id}/launch`, { body: { scheduledAt } }),
  cancelCampaign: (id: string) =>
    api.post<any>(`/api/sms/campaigns/${id}/cancel`),
  getCredits: (params?: { page?: number; pageSize?: number }) =>
    api.get<any>('/api/sms/credits', { params }),
  getUsage: (params?: { from?: string; to?: string }) =>
    api.get<any>('/api/sms/usage', { params }),
  listAdapters: () =>
    api.get<any>('/api/sms/adapters'),
}
