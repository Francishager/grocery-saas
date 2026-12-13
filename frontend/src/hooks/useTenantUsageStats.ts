import { useEffect, useState } from 'react'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { apiFetch } from '@/lib/api'

export interface TenantUsageEntry {
  count: number
  limit: number
  percentage: number
}

export type TenantUsageStats = Record<string, TenantUsageEntry>

/**
 * Fetches the tenant's live usage stats (GET /api/tenants/me/limits) so pages
 * can hide create/add actions once a plan or admin-set limit is reached.
 */
export function useTenantUsageStats() {
  const { user } = useJWTAuth()
  const [usage, setUsage] = useState<TenantUsageStats | null>(null)

  useEffect(() => {
    let cancelled = false
    setUsage(null)
    if (!user?.tenantId || (typeof navigator !== 'undefined' && !navigator.onLine)) return

    apiFetch('/api/tenants/me/limits')
      .then(async (res) => {
        if (!res.ok) return
        const data = await res.json().catch(() => ({}))
        if (!cancelled && data?.usage && typeof data.usage === 'object') {
          setUsage(data.usage)
        }
      })
      .catch(() => {})

    return () => { cancelled = true }
  }, [user?.tenantId])

  const isLimitReached = (resource: string) => {
    const entry = usage?.[resource]
    return !!entry && entry.limit > 0 && entry.count >= entry.limit
  }

  return { usage, isLimitReached }
}
