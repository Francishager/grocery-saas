import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Megaphone, Plus, Mail, Calendar, Users, Send, Eye, Trash2, Edit, Loader2 } from 'lucide-react'
import { emailMarketingApi } from '@/lib/api'
import { useToast } from '@/hooks/use-toast'
import EmailCampaignForm from '@/components/EmailCampaignForm'
import { RecordShareDialog } from '@/components/RecordShareDialog'
import { appConfirm } from '@/lib/appFeedback'

export default function EmailMarketingPage() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [campaigns, setCampaigns] = useState<any[]>([])
  const [quota, setQuota] = useState<any>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingCampaign, setEditingCampaign] = useState<any>(null)
  const [selectedTab, setSelectedTab] = useState<'campaigns' | 'templates'>('campaigns')
  const [sendingId, setSendingId] = useState<string | null>(null)

  useEffect(() => {
    loadData()
  }, [])

  const loadData = async () => {
    setLoading(true)
    try {
      const [campaignsRes, quotaRes] = await Promise.all([
        emailMarketingApi.listCampaigns(),
        emailMarketingApi.getQuota()
      ])
      
      setCampaigns(campaignsRes.campaigns || [])
      setQuota(quotaRes)
    } catch (error) {
      console.error('Failed to load email marketing data:', error)
      toast({ title: 'Failed to load data', description: 'Could not load email marketing campaigns.', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  const handleCreateCampaign = () => {
    setEditingCampaign(null)
    setFormOpen(true)
  }

  const handleEditCampaign = (campaign: any) => {
    setEditingCampaign(campaign)
    setFormOpen(true)
  }

  const handleDeleteCampaign = async (campaignId: string) => {
    const confirmed = await appConfirm('Are you sure you want to delete this campaign?')
    if (!confirmed) return

    try {
      await emailMarketingApi.deleteCampaign(campaignId)
      toast({ title: 'Campaign deleted' })
      loadData()
    } catch (error: any) {
      toast({ title: 'Delete failed', description: error?.message || 'Could not delete campaign.', variant: 'destructive' })
    }
  }

  const handleSendCampaign = async (campaignId: string) => {
    setSendingId(campaignId)
    try {
      await emailMarketingApi.sendCampaign(campaignId)
      toast({ title: 'Campaign sent', description: 'Email campaign has been sent successfully.' })
      loadData()
    } catch (error: any) {
      toast({ title: 'Send failed', description: error?.message || 'Could not send campaign.', variant: 'destructive' })
    } finally {
      setSendingId(null)
    }
  }

  const handlePreviewCampaign = async (campaignId: string) => {
    try {
      const preview = await emailMarketingApi.previewRecipients(campaignId)
      toast({ title: 'Preview', description: `This campaign will be sent to ${preview.recipientCount} recipients.` })
    } catch (error: any) {
      toast({ title: 'Preview failed', description: error?.message || 'Could not preview recipients.', variant: 'destructive' })
    }
  }

  const getStatusBadge = (status: string) => {
    const colors = {
      draft: 'bg-gray-100 text-gray-800',
      scheduled: 'bg-blue-100 text-blue-800',
      sending: 'bg-yellow-100 text-yellow-800',
      sent: 'bg-green-100 text-green-800',
      failed: 'bg-red-100 text-red-800',
    }
    return colors[status as keyof typeof colors] || colors.draft
  }

  if (loading) {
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
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Megaphone className="h-6 w-6 text-primary" />
            Email Marketing
          </h1>
          <p className="text-muted-foreground mt-1">
            Create and send professional email campaigns to your customers
          </p>
        </div>
        <Button onClick={handleCreateCampaign}>
          <Plus className="mr-2 h-4 w-4" />
          Create Campaign
        </Button>
      </div>

      {/* Quota Card */}
      {quota && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">Email Quota</CardTitle>
            <CardDescription>Monthly email sending limits</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-3 gap-4">
              <div className="text-center">
                <div className="text-2xl font-bold text-primary">{quota.sent}</div>
                <div className="text-sm text-muted-foreground">Sent</div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold">{quota.limit}</div>
                <div className="text-sm text-muted-foreground">Monthly Limit</div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-orange-600">{quota.remaining}</div>
                <div className="text-sm text-muted-foreground">Remaining</div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b">
        <button
          onClick={() => setSelectedTab('campaigns')}
          className={`px-4 py-2 font-medium transition-colors ${
            selectedTab === 'campaigns'
              ? 'border-b-2 border-primary text-primary'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Campaigns
        </button>
        <button
          onClick={() => setSelectedTab('templates')}
          className={`px-4 py-2 font-medium transition-colors ${
            selectedTab === 'templates'
              ? 'border-b-2 border-primary text-primary'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Templates
        </button>
      </div>

      {/* Campaigns List */}
      {selectedTab === 'campaigns' && (
        <div className="space-y-4">
          {campaigns.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <Mail className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-semibold mb-2">No campaigns yet</h3>
                <p className="text-muted-foreground text-center mb-4">
                  Create your first email campaign to start reaching your customers
                </p>
                <Button onClick={handleCreateCampaign}>
                  <Plus className="mr-2 h-4 w-4" />
                  Create Campaign
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {campaigns.map(campaign => (
                <Card key={campaign.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <CardTitle className="text-lg flex items-center gap-2">
                          {campaign.name}
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusBadge(campaign.status)}`}>
                            {campaign.status}
                          </span>
                        </CardTitle>
                        <CardDescription className="mt-1">
                          {campaign.subject}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        {campaign.status === 'draft' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handlePreviewCampaign(campaign.id)}
                            >
                              <Eye className="h-4 w-4 mr-1" />
                              Preview
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleEditCampaign(campaign)}
                            >
                              <Edit className="h-4 w-4 mr-1" />
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => handleSendCampaign(campaign.id)}
                              disabled={sendingId === campaign.id}
                            >
                              {sendingId === campaign.id ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-1" />
                              ) : (
                                <Send className="h-4 w-4 mr-1" />
                              )}
                              Send
                            </Button>
                          </>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDeleteCampaign(campaign.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      <div>
                        <div className="text-muted-foreground">Created</div>
                        <div>{new Date(campaign.createdAt).toLocaleDateString()}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Recipients</div>
                        <div>{campaign.recipientCount || 0}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Segment</div>
                        <div className="capitalize">{campaign.segmentCriteria?.segment || 'All'}</div>
                      </div>
                      {campaign.scheduledFor && (
                        <div>
                          <div className="text-muted-foreground">Scheduled</div>
                          <div>{new Date(campaign.scheduledFor).toLocaleDateString()}</div>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Templates Tab */}
      {selectedTab === 'templates' && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Mail className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Email Templates</h3>
            <p className="text-muted-foreground text-center">
              Template management coming soon. You can create templates from the campaign form.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Campaign Form Dialog */}
      <EmailCampaignForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSuccess={loadData}
        editingCampaign={editingCampaign}
      />
    </div>
  )
}
