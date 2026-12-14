import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle, XCircle, Loader2 } from 'lucide-react'
import { emailSenderApi } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export default function EmailVerifyPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const token = searchParams.get('token')
    if (!token) {
      setStatus('error')
      setMessage('Invalid verification link. No token provided.')
      return
    }

    const verifyEmail = async () => {
      try {
        const result = await emailSenderApi.completeVerification(token)
        setStatus('success')
        setMessage(result.confirmationSent === false
          ? `Your email ${result.email || ''} is verified, but the confirmation email could not be sent. Contact your JibuSales administrator.`
          : `Your email ${result.email || ''} is verified. A confirmation message has been sent to that address.`)
      } catch (error: any) {
        setStatus('error')
        setMessage(error?.message || 'Failed to verify email. The link may be expired or invalid.')
      }
    }

    verifyEmail()
  }, [searchParams])

  const handleGoToSettings = () => {
    navigate('/tenant/settings#email-sender-settings')
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-center">Email Verification</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === 'loading' && (
            <div className="flex flex-col items-center gap-4 py-8">
              <Loader2 className="h-12 w-12 animate-spin text-primary" />
              <p className="text-center text-muted-foreground">Verifying your email...</p>
            </div>
          )}

          {status === 'success' && (
            <div className="flex flex-col items-center gap-4 py-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/20">
                <CheckCircle className="h-8 w-8 text-green-600 dark:text-green-400" />
              </div>
              <p className="text-center text-green-900 dark:text-green-100">{message}</p>
              <Button onClick={handleGoToSettings} className="w-full">
                Return to Email Marketing
              </Button>
            </div>
          )}

          {status === 'error' && (
            <div className="flex flex-col items-center gap-4 py-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/20">
                <XCircle className="h-8 w-8 text-red-600 dark:text-red-400" />
              </div>
              <p className="text-center text-red-900 dark:text-red-100">{message}</p>
              <Button onClick={handleGoToSettings} variant="outline" className="w-full">
                Return to Email Marketing
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
