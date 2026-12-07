import React, { FormEvent, useEffect, useState } from 'react'
import { Fingerprint, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { startRegistration } from '@simplewebauthn/browser'
import { getApiAuthEndpoint } from '@/lib/apiConfig'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { Button } from '@/components/ui/button'

type SecurityStatus = { setupRequired: boolean; method: 'passkey' | 'password' | null; passkeyCount: number }

export default function SecurityEnrollmentPage({ onCompleted }: { onCompleted?: () => void }) {
  const { user, tokens, updateUser, logout } = useJWTAuth()
  const [status, setStatus] = useState<SecurityStatus | null>(null)
  const [passkeyPassword, setPasskeyPassword] = useState('')
  const [fallbackPassword, setFallbackPassword] = useState('')
  const [passkeyName, setPasskeyName] = useState('This device')
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  const nativeWindow = window as Window & { JibuNativePasskey?: { create?: (request: Record<string, unknown>) => Promise<Record<string, unknown>> } }
  const passkeysSupported = Boolean(nativeWindow.JibuNativePasskey?.create) || (window.isSecureContext && 'PublicKeyCredential' in window)

  const authRequest = async (path: string, body?: Record<string, unknown>) => {
    if (!tokens?.accessToken) throw new Error('Sign in again to set up account security.')
    const response = await fetch(`${getApiAuthEndpoint()}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${tokens.accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || data.message || 'Could not verify account security.')
    return data
  }

  const loadStatus = async () => {
    setLoading(true)
    setError('')
    try {
      const result = await authRequest('/security/status') as SecurityStatus
      setStatus(result)
      if (!result.setupRequired) {
        updateUser({ securitySetupRequired: false, securityScopeVersion: 2, businessSwitchSecurityMethod: result.method })
        onCompleted?.()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account security could not be checked. Reconnect and retry.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadStatus() }, [])

  const completeSetup = (method: 'passkey' | 'password', passkeyCount: number) => {
    updateUser({ securitySetupRequired: false, securityScopeVersion: 2, businessSwitchSecurityMethod: method })
    setStatus({ setupRequired: false, method, passkeyCount })
    onCompleted?.()
  }

  const enrollPasskey = async (event: FormEvent) => {
    event.preventDefault()
    setWorking(true)
    setError('')
    try {
      const nativeCreate = nativeWindow.JibuNativePasskey?.create
      if (!nativeCreate && (!window.isSecureContext || !('PublicKeyCredential' in window))) throw new Error('Passkeys are unavailable in this browser. Use a supported HTTPS browser or choose password confirmation below.')
      const options = await authRequest('/security/passkey/register/options', { password: passkeyPassword })
      const response = nativeCreate
        ? await nativeCreate(options as Record<string, unknown>)
        : await startRegistration({ optionsJSON: options })
      const result = await authRequest('/security/passkey/register/verify', { response, name: passkeyName })
      setPasskeyPassword('')
      completeSetup('passkey', Number(result.passkeyCount || 1))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Passkey setup failed. Try again or choose password confirmation.')
    } finally {
      setWorking(false)
    }
  }

  const enablePasswordConfirmation = async (event: FormEvent) => {
    event.preventDefault()
    setWorking(true)
    setError('')
    try {
      const result = await authRequest('/security/password-method', { password: fallbackPassword })
      setFallbackPassword('')
      completeSetup('password', Number(result.passkeyCount || 0))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not enable password confirmation.')
    } finally {
      setWorking(false)
    }
  }

  if (loading) return <main className="flex min-h-screen items-center justify-center bg-background text-foreground"><Loader2 className="mr-2 size-5 animate-spin" /> Checking account security…</main>
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-8 text-foreground">
      <section className="w-full max-w-xl rounded-lg border bg-card p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-md bg-primary/10 text-primary"><ShieldCheck className="size-6" /></div>
          <div><h1 className="text-xl font-semibold">Business switch security</h1><p className="text-sm text-muted-foreground">Manage how you confirm it’s you</p></div>
        </div>
        <p className="mb-5 text-sm leading-6 text-muted-foreground">Choose device verification or your JibuSales password when switching between businesses. Passkeys use your device’s supported verification, such as fingerprint, Face ID, or device PIN. JibuSales never receives biometric data.</p>
        {status && !status.setupRequired && <div className="mb-5 flex items-center gap-3 rounded-md border bg-muted/30 p-3 text-sm">
          <ShieldCheck className="size-5 shrink-0 text-emerald-600" />
          <div><p className="font-medium">Verification is active</p><p className="text-xs text-muted-foreground">{status.passkeyCount ? `${status.passkeyCount} passkey${status.passkeyCount === 1 ? '' : 's'} registered. Use a passkey or your account password when switching.` : 'Password works now. Add a passkey below to enable device verification too.'}</p></div>
        </div>}
        {error && <div role="alert" className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
        {!passkeysSupported && <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">This device or browser does not support passkeys. Use the password confirmation option below, or open JibuSales in a supported browser to add device verification.</div>}
        <form onSubmit={enrollPasskey} className="space-y-3 rounded-md border p-4">
          <div className="flex items-start gap-3"><Fingerprint className="mt-0.5 size-5 shrink-0 text-primary" /><div><h2 className="text-sm font-semibold">Device verification</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Add a passkey for fingerprint, Face ID, device PIN, or a security key. Your device will show the available options.</p></div></div>
          <label className="block space-y-1.5 text-xs font-medium" htmlFor="passkey-security-password">Current JibuSales password
            <input id="passkey-security-password" type="password" autoComplete="current-password" required value={passkeyPassword} onChange={event => setPasskeyPassword(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm font-normal" />
          </label>
          <label className="block text-xs font-medium" htmlFor="passkey-name">Device name</label>
          <input id="passkey-name" maxLength={80} value={passkeyName} onChange={event => setPasskeyName(event.target.value)} className="h-9 w-full rounded-md border bg-background px-3 text-sm" />
          <Button type="submit" disabled={working || !passkeyPassword || !passkeysSupported} className="w-full">{working ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Fingerprint className="mr-2 size-4" />}{status?.passkeyCount ? 'Add this device' : 'Set up device verification'}</Button>
        </form>
        <form onSubmit={enablePasswordConfirmation} className="mt-4 rounded-md border p-4">
          <div className="flex items-start gap-3"><KeyRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" /><div><h2 className="text-sm font-semibold">Password fallback</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Keep password confirmation available if a passkey cannot be used on a device.</p></div></div>
          <label className="mt-3 block space-y-1.5 text-xs font-medium" htmlFor="fallback-security-password">Current JibuSales password
            <input id="fallback-security-password" type="password" autoComplete="current-password" required value={fallbackPassword} onChange={event => setFallbackPassword(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm font-normal" />
          </label>
          <Button type="submit" variant="outline" disabled={working || !fallbackPassword} className="mt-3 w-full">Use password confirmation</Button>
        </form>
        <div className="mt-5 flex items-center justify-between border-t pt-4 text-sm"><span className="text-muted-foreground">Signed in as {user?.email}</span><div className="flex items-center gap-4"><button type="button" className="text-muted-foreground hover:underline" onClick={() => window.history.back()}>Back</button><button type="button" className="text-destructive hover:underline" onClick={() => void logout()}>Sign out</button></div></div>
      </section>
    </main>
  )
}
