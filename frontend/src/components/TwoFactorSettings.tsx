import { useState, useEffect } from 'react'
import { ShieldCheck, Loader2 } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { appConfirm } from '@/lib/appFeedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/hooks/use-toast'
import { useOnlineStatus } from '@/db/hooks'

export default function TwoFactorSettings() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState('')
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const { toast } = useToast()
  const online = useOnlineStatus()

  useEffect(() => {
    if (online) loadStatus()
  }, [online])

  const loadStatus = async () => {
    setLoading(true)
    try {
      const response = await apiFetch('/api/auth/2fa/status')
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not load two-factor status')
      setEnabled(Boolean(data.enabled))
      setEmail(data.email || '')
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Failed to load two-factor settings', description: error?.message || 'Please try again later' })
    } finally {
      setLoading(false)
    }
  }

  const submit = async (action: 'enable' | 'disable') => {
    if (!password) {
      toast({ variant: 'destructive', title: 'Password required', description: 'Enter your account password to confirm this change.' })
      return
    }
    setBusy(true)
    try {
      const response = await apiFetch(`/api/auth/2fa/${action}`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not update two-factor sign-in')
      setEnabled(action === 'enable')
      setShowPasswordForm(false)
      setPassword('')
      toast({
        title: action === 'enable' ? 'Two-factor sign-in enabled' : 'Two-factor sign-in disabled',
        description: action === 'enable'
          ? 'You will enter an email code each time you sign in.'
          : 'Your account now signs in with password only.',
      })
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Update failed', description: error?.message || 'Please try again' })
    } finally {
      setBusy(false)
    }
  }

  const requestToggle = async () => {
    const action = enabled ? 'disable' : 'enable'
    const confirmed = await appConfirm(
      action === 'enable'
        ? 'Enable two-factor sign-in? You will need access to your email each time you sign in.'
        : 'Disable two-factor sign-in? Your account will no longer require an email code at sign-in.'
    )
    if (confirmed) setShowPasswordForm(true)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />Two-factor sign-in</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <div>
                <p className="text-sm font-medium">{enabled ? 'Enabled' : 'Disabled'}</p>
                <p className="text-xs text-muted-foreground">
                  {enabled
                    ? `A 6-digit code is emailed to ${email} at every sign-in.`
                    : 'Add a second step: a code emailed to you at sign-in.'}
                </p>
              </div>
              <Button variant={enabled ? 'outline' : 'default'} onClick={requestToggle} disabled={busy || !online}>
                {enabled ? 'Disable' : 'Enable'}
              </Button>
            </div>

            {showPasswordForm && (
              <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                <div className="space-y-2">
                  <Label htmlFor="twoFactorPassword">Confirm your password</Label>
                  <Input
                    id="twoFactorPassword"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void submit(enabled ? 'disable' : 'enable')} disabled={busy || !password}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Confirm {enabled ? 'disable' : 'enable'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setShowPasswordForm(false); setPassword('') }} disabled={busy}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
