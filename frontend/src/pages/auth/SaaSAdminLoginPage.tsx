import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Shield, Loader2, Building } from 'lucide-react'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/hooks/use-toast'
import { loginGreeting } from '@/lib/loginGreeting'

export default function SaaSAdminLoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState('')
  const { login, verifyTwoFactor, resendTwoFactorCode, isAuthenticated, user } = useJWTAuth()
  const navigate = useNavigate()
  const { toast } = useToast()

  // Redirect already-authenticated users (works offline since tokens are cached)
  useEffect(() => {
    if (isAuthenticated) {
      if (user?.isPlatformUser || user?.role === 'saas_admin') {
        navigate('/saas/dashboard', { replace: true })
      } else {
        navigate('/tenant/dashboard', { replace: true })
      }
    }
  }, [isAuthenticated, user, navigate])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      const result = await login(email, password, 'saas_admin')

      if (result.forceReset) {
        toast({ title: 'Password Reset Required', description: result.message || 'Please reset your password' })
        navigate(`/forgot-password?email=${encodeURIComponent(result.email || email)}&mode=reset`)
        return
      }

      if (result.requiresTwoFactor && result.twoFactorToken) {
        setTwoFactorToken(result.twoFactorToken)
        setOtpCode('')
        toast({ title: 'Two-factor verification', description: `We emailed a sign-in code to ${result.email || email}.` })
        return
      }

      // Route based on the actual login response (not stale React state)
      if (result.user?.role !== 'saas_admin' && !result.user?.isPlatformUser) {
        toast({
          variant: 'destructive',
          title: 'Access Denied',
          description: 'This login is for JibuSales Admin only. Business owners should login at /login',
        })
        return
      }

      toast({
        title: loginGreeting(result.user),
        description: 'Logged in successfully',
      })

      navigate('/saas/dashboard')
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Login failed',
        description: error.message || 'Invalid credentials',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!twoFactorToken || !otpCode.trim()) return
    setLoading(true)
    try {
      const result = await verifyTwoFactor(twoFactorToken, otpCode.trim())
      if (result.forceReset) {
        toast({ title: 'Password Reset Required', description: result.message || 'Please reset your password' })
        navigate(`/forgot-password?email=${encodeURIComponent(result.email || email)}&mode=reset`)
        return
      }
      setTwoFactorToken(null)
      toast({ title: loginGreeting(result.user), description: 'Logged in successfully' })
      navigate('/saas/dashboard')
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Verification failed', description: error.message || 'Invalid or expired code' })
    } finally {
      setLoading(false)
    }
  }

  const handleResendCode = async () => {
    if (!twoFactorToken) return
    try {
      await resendTwoFactorCode(twoFactorToken)
      toast({ title: 'Code resent', description: 'Check your email for the new sign-in code.' })
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Could not resend', description: error.message || 'Try again shortly.' })
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 p-4">
      <Card className="w-full max-w-md border-slate-700 bg-slate-800">
        <CardHeader className="text-center">
          <div className="flex justify-center mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-blue-600">
              <Shield className="h-8 w-8 text-white" />
            </div>
          </div>
          <CardTitle className="text-2xl text-white">JibuSales Admin Portal</CardTitle>
          <CardDescription className="text-slate-400">
            JibuSales Administration Access
          </CardDescription>
        </CardHeader>
        <CardContent>
          {twoFactorToken ? (
            <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="otpCode" className="text-slate-200">Verification code</Label>
                <Input
                  id="otpCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  required
                  disabled={loading}
                  className="bg-slate-700 border-slate-600 text-white text-center text-lg tracking-[0.5em] placeholder:text-slate-400"
                  autoFocus
                />
                <p className="text-xs text-slate-400">Enter the 6-digit code sent to {email}.</p>
              </div>
              <Button type="submit" className="w-full bg-blue-600 hover:bg-blue-700" disabled={loading || otpCode.length !== 6}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Verify &amp; sign in
              </Button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => { setTwoFactorToken(null); setOtpCode('') }} className="text-slate-400 hover:text-slate-200">
                  ← Back to sign in
                </button>
                <button type="button" onClick={handleResendCode} className="text-blue-400 hover:text-blue-300">
                  Resend code
                </button>
              </div>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email" className="text-slate-200">Admin Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                placeholder="admin@saas.internal"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
                className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-400"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="text-slate-200">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
                className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-400"
              />
            </div>
            <Button type="submit" className="w-full bg-blue-600 hover:bg-blue-700" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sign In as JibuSales Admin
            </Button>
          </form>
          )}
          
          <div className="mt-6 pt-6 border-t border-slate-700">
            <div className="text-center">
              <p className="text-sm text-slate-400 mb-2">Are you a business owner?</p>
              <Link 
                to="/login"
                className="inline-flex items-center gap-2 text-sm text-blue-400 hover:text-blue-300"
              >
                <Building className="h-4 w-4" />
                Login to your business account
              </Link>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
