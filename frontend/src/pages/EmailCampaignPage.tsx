import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { ArrowLeft, Eye, Send, Loader2, MousePointerClick, Mail, AlertTriangle, Users } from 'lucide-react'
import { emailMarketingApi } from '@/lib/api'
import { useToast } from '@/hooks/use-toast'
import EmailCampaignForm from '@/components/EmailCampaignForm'
import { useJWTAuth } from '@/contexts/JWTAuthContext'

export default function EmailCampaignPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { hasPermission } = useJWTAuth()
  const canCreate = hasPermission('canCreateEmailCampaign')
  const canEdit = hasPermission('canEditEmailCampaign')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [testing, setTesting] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [campaign, setCampaign] = useState<any>(null)
  const [analytics, setAnalytics] = useState<any>(null)
  const isNew = !id

  useEffect(() => {
    if (id) {
      loadCampaign(id)
    }
  }, [id])

  const loadCampaign = async (campaignId: string) => {
    setLoading(true)
    try {
      const [data, report] = await Promise.all([
        emailMarketingApi.getCampaign(campaignId),
        emailMarketingApi.getAnalytics(campaignId).catch(() => null),
      ])
      setCampaign(data.campaign)
      setAnalytics(report)
    } catch (error: any) {
      toast({ title: 'Failed to load campaign', description: error?.message || 'Could not load campaign.', variant: 'destructive' })
      navigate('/tenant/rentals/crm?tab=marketing')
    } finally {
      setLoading(false)
    }
  }

  const handleSend = async () => {
    if (!campaign) return
    setSending(true)
    try {
      await emailMarketingApi.sendCampaign(campaign.id)
      toast({ title: 'Campaign sending', description: 'The campaign is being delivered. Refresh in a moment to see progress.' })
      await loadCampaign(campaign.id)
    } catch (error: any) {
      toast({ title: 'Send failed', description: error?.message || 'Could not send campaign.', variant: 'destructive' })
    } finally {
      setSending(false)
    }
  }

  const handleTestSend = async () => {
    if (!campaign) return
    setTesting(true)
    try {
      const result = await emailMarketingApi.testSendCampaign(campaign.id)
      toast({ title: 'Test sent', description: result?.message || 'Check your inbox (and spam folder).' })
    } catch (error: any) {
      toast({ title: 'Test send failed', description: error?.message || 'Could not send test email.', variant: 'destructive' })
    } finally {
      setTesting(false)
    }
  }

  const handlePreview = async () => {
    if (!campaign) return
    setPreviewing(true)
    try {
      const preview = await emailMarketingApi.previewRecipients(campaign.id)
      toast({ title: 'Preview', description: `This campaign will be sent to ${preview.totalRecipients ?? preview.recipientCount ?? 0} recipients.` })
    } catch (error: any) {
      toast({ title: 'Preview failed', description: error?.message || 'Could not preview recipients.', variant: 'destructive' })
    } finally {
      setPreviewing(false)
    }
  }

  if (loading && !isNew) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" onClick={() => navigate('/tenant/rentals/crm?tab=marketing')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">
              {isNew ? 'Create Email Campaign' : campaign?.name || 'Email Campaign'}
            </h1>
            <p className="text-muted-foreground mt-1">
              {isNew ? 'Design and send professional email campaigns to your customers' : campaign?.subject}
            </p>
          </div>
        </div>
        {!isNew && ['draft', 'failed', 'scheduled', 'sending'].includes(campaign?.status) && (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handlePreview} disabled={previewing}>
              {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
              Preview
            </Button>
            {canEdit && (
              <Button variant="outline" onClick={handleTestSend} disabled={testing}>
                {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                Send test
              </Button>
            )}
            {canEdit && (
              <Button onClick={handleSend} disabled={sending}>
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Send Campaign
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Campaign Details */}
      {campaign && !isNew && (
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Campaign performance</CardTitle><CardDescription>Recipient engagement for this campaign. Opens are estimates; privacy features can affect them.</CardDescription></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <ReportMetric icon={Mail} label="Sent" value={analytics?.stats?.sent ?? campaign.stats?.sent ?? 0} />
              <ReportMetric icon={Mail} label="Bounced" value={analytics?.stats?.bounced ?? campaign.stats?.bounced ?? 0} />
              <ReportMetric icon={Eye} label="Unique opens*" value={analytics?.stats?.opened ?? campaign.stats?.opened ?? 0} detail={`${analytics?.stats?.openRate ?? campaign.stats?.openRate ?? 0}% of sent`} />
              <ReportMetric icon={MousePointerClick} label="Unique clickers" value={analytics?.stats?.clicked ?? campaign.stats?.clicked ?? 0} detail={`${analytics?.stats?.clickRate ?? campaign.stats?.clickRate ?? 0}% of sent`} />
              <ReportMetric icon={Users} label="Recipients" value={analytics?.stats?.totalRecipients ?? campaign.recipients?.length ?? 0} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Recipient activity</CardTitle><CardDescription>Latest recipient statuses recorded for this campaign.</CardDescription></CardHeader>
            <CardContent className="overflow-x-auto p-0"><table className="w-full min-w-[640px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3 font-medium">Recipient</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium">Opened</th><th className="p-3 font-medium">Clicked</th></tr></thead><tbody>{campaign.recipients?.length ? campaign.recipients.map((recipient: any) => <tr key={recipient.id} className="border-b last:border-0"><td className="p-3"><p className="font-medium">{recipient.name}</p><p className="text-xs text-muted-foreground">{recipient.email}</p></td><td className="p-3 capitalize">{recipient.status}</td><td className="p-3">{recipient.openedAt ? new Date(recipient.openedAt).toLocaleString() : '—'}</td><td className="p-3">{recipient.clickedAt ? new Date(recipient.clickedAt).toLocaleString() : '—'}</td></tr>) : <tr><td className="p-5 text-center text-muted-foreground" colSpan={4}>No recipient activity recorded yet.</td></tr>}</tbody></table></CardContent>
          </Card>
          <Card><CardContent className="grid gap-3 p-4 sm:grid-cols-3"><Info label="Status" value={campaign.status} /><Info label="Created" value={new Date(campaign.createdAt).toLocaleDateString()} /><Info label="Scheduled" value={campaign.scheduledFor ? new Date(campaign.scheduledFor).toLocaleDateString() : 'Not scheduled'} /></CardContent></Card>
          {analytics?.openTrackingNote && <p className="flex items-start gap-2 text-xs text-muted-foreground"><AlertTriangle className="h-4 w-4 shrink-0" />{analytics.openTrackingNote}</p>}
        </div>
      )}

      {/* Email Campaign Form — rendered inline as a full page */}
      <EmailCampaignForm
        inline
        open
        onClose={() => navigate('/tenant/rentals/crm?tab=marketing')}
        onSuccess={() => {
          if (id) {
            loadCampaign(id)
          } else {
            navigate('/tenant/rentals/crm?tab=marketing')
          }
        }}
        editingCampaign={campaign}
        canCreate={canCreate || canEdit}
      />
    </div>
  )
}

function ReportMetric({ icon: Icon, label, value, detail }: { icon: typeof Mail; label: string; value: string | number; detail?: string }) {
  return <div className="rounded-md border p-4"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4" />{label}</div><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>{detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}</div>
}

function Info({ label, value }: { label: string; value: string }) {
  return <div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-medium capitalize">{value}</p></div>
}
