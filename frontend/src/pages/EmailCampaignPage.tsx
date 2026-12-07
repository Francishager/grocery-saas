import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { ArrowLeft, Eye, Send, Loader2 } from 'lucide-react'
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
  const [previewing, setPreviewing] = useState(false)
  const [campaign, setCampaign] = useState<any>(null)
  const isNew = !id

  useEffect(() => {
    if (id) {
      loadCampaign(id)
    }
  }, [id])

  const loadCampaign = async (campaignId: string) => {
    setLoading(true)
    try {
      const data = await emailMarketingApi.getCampaign(campaignId)
      setCampaign(data.campaign)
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
      toast({ title: 'Campaign sent', description: 'Email campaign has been sent successfully.' })
      await loadCampaign(campaign.id)
    } catch (error: any) {
      toast({ title: 'Send failed', description: error?.message || 'Could not send campaign.', variant: 'destructive' })
    } finally {
      setSending(false)
    }
  }

  const handlePreview = async () => {
    if (!campaign) return
    setPreviewing(true)
    try {
      const preview = await emailMarketingApi.previewRecipients(campaign.id)
      toast({ title: 'Preview', description: `This campaign will be sent to ${preview.recipientCount} recipients.` })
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
        {!isNew && campaign?.status === 'draft' && (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handlePreview} disabled={previewing}>
              {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
              Preview
            </Button>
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
        <Card>
          <CardHeader>
            <CardTitle>Campaign Details</CardTitle>
            <CardDescription>View and manage your email campaign</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <div className="text-sm text-muted-foreground">Status</div>
                <div className="font-medium capitalize">{campaign.status}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground">Recipients</div>
                <div className="font-medium">{campaign.recipientCount || 0}</div>
              </div>
              <div>
                <div className="text-sm text-muted-foreground">Created</div>
                <div className="font-medium">{new Date(campaign.createdAt).toLocaleDateString()}</div>
              </div>
              {campaign.scheduledFor && (
                <div>
                  <div className="text-sm text-muted-foreground">Scheduled</div>
                  <div className="font-medium">{new Date(campaign.scheduledFor).toLocaleDateString()}</div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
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
