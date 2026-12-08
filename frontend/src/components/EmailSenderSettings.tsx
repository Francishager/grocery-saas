import { useState, useEffect } from 'react'
import { Mail, CheckCircle, XCircle, Clock, Loader2, AlertCircle } from 'lucide-react'
import { emailSenderApi } from '@/lib/api'
import { appConfirm } from '@/lib/appFeedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/hooks/use-toast'
import { useOnlineStatus } from '@/db/hooks'

interface EmailSenderConfig {
  senderEmail: string | null
  verified: boolean
  verifiedAt: string | null
}

export default function EmailSenderSettings() {
  const [config, setConfig] = useState<EmailSenderConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [clearing, setClearing] = useState(false)
  const { toast } = useToast()
  const online = useOnlineStatus()

  useEffect(() => {
    if (online) loadConfig()
  }, [online])

  const loadConfig = async () => {
    setLoading(true)
    try {
      const data = await emailSenderApi.getConfig()
      setConfig(data)
      setEmail(data.senderEmail || '')
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Failed to load email sender configuration',
        description: error?.message || 'Please try again later',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleRequestVerification = async () => {
    if (!email || !email.trim()) {
      toast({
        variant: 'destructive',
        title: 'Email required',
        description: 'Please enter an email address',
      })
      return
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(email)) {
      toast({
        variant: 'destructive',
        title: 'Invalid email',
        description: 'Please enter a valid email address',
      })
      return
    }

    setVerifying(true)
    try {
      await emailSenderApi.requestVerification(email.trim())
      toast({
        title: 'Verification email sent',
        description: `Check ${email.trim()} for a verification link`,
      })
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Failed to send verification email',
        description: error?.message || 'Please try again later',
      })
    } finally {
      setVerifying(false)
    }
  }

  const handleClearConfig = async () => {
    if (!(await appConfirm('Are you sure you want to clear the custom sender email? Email campaigns will use the default sender.'))) {
      return
    }

    setClearing(true)
    try {
      await emailSenderApi.clearConfig()
      setConfig({ senderEmail: null, verified: false, verifiedAt: null })
      setEmail('')
      toast({
        title: 'Sender email cleared',
        description: 'Email campaigns will now use the default sender',
      })
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Failed to clear sender email',
        description: error?.message || 'Please try again later',
      })
    } finally {
      setClearing(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card id="email-sender-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="h-5 w-5" />
          Email Campaign Sender
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {config?.verified && config.senderEmail ? (
          <div className="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-4 dark:border-green-900 dark:bg-green-950/20">
            <CheckCircle className="h-5 w-5 text-green-600 dark:text-green-400 mt-0.5" />
            <div className="flex-1">
              <p className="font-medium text-green-900 dark:text-green-100">Verified business reply address</p>
              <p className="text-sm text-green-700 dark:text-green-300">{config.senderEmail}</p>
              <p className="mt-1 text-xs text-green-700 dark:text-green-300">Campaigns are sent through JibuSales’ verified delivery service; customer replies go to this address.</p>
              {config.verifiedAt && (
                <p className="text-xs text-green-600 dark:text-green-400 mt-1">
                  Verified on {new Date(config.verifiedAt).toLocaleDateString('en-GB')}
                </p>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleClearConfig}
              disabled={clearing || !online}
            >
              {clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Clear'}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
              <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 mt-0.5" />
              <div className="flex-1">
                <p className="font-medium text-amber-900 dark:text-amber-100">Business reply address not configured</p>
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  Campaigns use JibuSales’ verified delivery service. Verify your business email so customer replies reach your team.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sender-email">Business Reply Email</Label>
              <Input
                id="sender-email"
                type="email"
                placeholder="your-email@business.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={verifying || !online}
              />
              <p className="text-xs text-muted-foreground">
                Customer replies will go to this email after you verify that you control it.
              </p>
            </div>

            <Button
              onClick={handleRequestVerification}
              disabled={verifying || !online || !email.trim()}
              className="w-full"
            >
              {verifying ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Sending verification...
                </>
              ) : (
                <>
                  <Mail className="mr-2 h-4 w-4" />
                  Send Verification Email
                </>
              )}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
