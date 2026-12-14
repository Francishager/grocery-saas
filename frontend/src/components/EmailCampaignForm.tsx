import { useState, useEffect, useCallback, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RichTextArea } from '@/components/RichTextArea'
import EmailBuilder from '@/components/EmailBuilder'
import { useToast } from '@/hooks/use-toast'
import { emailMarketingApi, settingsApi } from '@/lib/api'
import { Megaphone, Users, Mail, Calendar, Building2, Phone, Globe, MapPin, Image as ImageIcon, Send, Eye, X, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

type Customer = { id: string; name: string; email: string; phone?: string }
const isManagedLogoUrl = (value?: string | null) => {
  try { return new URL(String(value || '')).hostname === 'res.cloudinary.com' } catch { return false }
}

interface EmailCampaignFormProps {
  open: boolean
  onClose: () => void
  onSuccess: () => void
  editingCampaign?: any
  canCreate?: boolean
  /** Render as a full page section instead of a dialog */
  inline?: boolean
}

export default function EmailCampaignForm({ open, onClose, onSuccess, editingCampaign, canCreate = true, inline = false }: EmailCampaignFormProps) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewData, setPreviewData] = useState<any>(null)
  
  // Form state
  const [name, setName] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [scheduledFor, setScheduledFor] = useState('')
  
  // Recipient selection
  const [recipientMode, setRecipientMode] = useState<'segment' | 'specific'>('segment')
  const [segment, setSegment] = useState('all')
  const [selectedCustomers, setSelectedCustomers] = useState<string[]>([])
  const [customerSearch, setCustomerSearch] = useState('')
  const [availableCustomers, setAvailableCustomers] = useState<Customer[]>([])
  const [customersLoading, setCustomersLoading] = useState(false)
  const [customerLoadError, setCustomerLoadError] = useState('')
  const [customerLoadAttempt, setCustomerLoadAttempt] = useState(0)
  
  // Branding
  const [useBranding, setUseBranding] = useState(false)
  
  // Visual email builder
  const [useVisualBuilder, setUseVisualBuilder] = useState(false)
  const [emailBuilderData, setEmailBuilderData] = useState<any>(null)
  const [logoUrl, setLogoUrl] = useState('')
  const [logoIsUploaded, setLogoIsUploaded] = useState(false)
  const [logoUploading, setLogoUploading] = useState(false)
  const logoInputRef = useRef<HTMLInputElement>(null)
  const [businessName, setBusinessName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [website, setWebsite] = useState('')
  const [address, setAddress] = useState('')
  
  // UI state
  const [expandedSection, setExpandedSection] = useState<'recipients' | 'branding' | null>(null)

  const segments = [
    { value: 'all', label: 'All Customers', description: 'Send to all customers with email addresses' },
    { value: 'active', label: 'Active Customers', description: 'Customers with recent activity (last 30 days)' },
    { value: 'overdue', label: 'Overdue Customers', description: 'Customers with outstanding balances' },
    { value: 'loyal', label: 'Loyal Customers', description: 'High-value customers' },
    { value: 'inactive', label: 'Inactive Customers', description: 'Customers with no recent activity (last 90 days)' },
  ]

  useEffect(() => {
    if (!(open || inline) || recipientMode !== 'specific') return
    let active = true
    setCustomersLoading(true)
    setCustomerLoadError('')
    emailMarketingApi.listRecipients({ search: customerSearch.trim() || undefined, limit: 100 })
      .then(data => { if (active) setAvailableCustomers(data.customers || []) })
      .catch((error: any) => { if (active) setCustomerLoadError(error?.message || 'Could not load campaign recipients.') })
      .finally(() => { if (active) setCustomersLoading(false) })
    return () => { active = false }
  }, [open, inline, recipientMode, customerSearch, customerLoadAttempt])

  // Initialize form when editing
  useEffect(() => {
    if (editingCampaign) {
      setName(editingCampaign.name || '')
      setSubject(editingCampaign.subject || '')
      setBody(editingCampaign.body || '')
      setScheduledFor(editingCampaign.scheduledFor ? editingCampaign.scheduledFor.slice(0, 16) : '')
      
      if (editingCampaign.recipientIds && editingCampaign.recipientIds.length > 0) {
        setRecipientMode('specific')
        setSelectedCustomers(editingCampaign.recipientIds)
      } else {
        setRecipientMode('segment')
        setSegment(editingCampaign.segmentCriteria?.segment || 'all')
      }
      
      if (editingCampaign.branding) {
        setUseBranding(editingCampaign.branding.useCustomBranding || false)
        setLogoUrl(editingCampaign.branding.logoUrl || '')
        setLogoIsUploaded(isManagedLogoUrl(editingCampaign.branding.logoUrl))
        setBusinessName(editingCampaign.branding.businessName || '')
        setContactEmail(editingCampaign.branding.contactEmail || '')
        setContactPhone(editingCampaign.branding.contactPhone || '')
        setWebsite(editingCampaign.branding.website || '')
        setAddress(editingCampaign.branding.address || '')
      }
    } else {
      // Reset form for new campaign
      setName('')
      setSubject('')
      setBody('')
      setScheduledFor('')
      setRecipientMode('segment')
      setSegment('all')
      setSelectedCustomers([])
      setUseBranding(false)
      setLogoUrl('')
      setLogoIsUploaded(false)
      setBusinessName('')
      setContactEmail('')
      setContactPhone('')
      setWebsite('')
      setAddress('')
    }
  }, [editingCampaign, open, inline])

  useEffect(() => {
    if (!(open || inline) || editingCampaign) return
    let active = true
    settingsApi.getBusinessProfile().then((profile: any) => {
      if (!active) return
      setLogoUrl(profile.logo || '')
      setLogoIsUploaded(isManagedLogoUrl(profile.logo))
      setBusinessName(profile.name || '')
      setContactEmail(profile.email || '')
      setContactPhone(profile.phone || '')
      setAddress(profile.address || '')
      setUseBranding(true)
    }).catch(() => {
      // Branding remains editable when profile details are unavailable.
    })
    return () => { active = false }
  }, [open, inline, editingCampaign])

  const uploadLogo = async (file?: File) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
      toast({ title: 'Unsupported image', description: 'Choose a JPG, PNG, GIF, or WebP logo.', variant: 'destructive' })
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: 'Logo is too large', description: 'Choose an image under 5 MB.', variant: 'destructive' })
      return
    }
    setLogoUploading(true)
    try {
      const result = await emailMarketingApi.uploadImage(file, editingCampaign?.id, undefined, 'Business logo')
      const uploadedUrl = result?.image?.url
      if (!uploadedUrl) throw new Error(result?.error || 'The upload did not return an image URL.')
      setLogoUrl(uploadedUrl)
      setLogoIsUploaded(true)
      toast({ title: 'Logo uploaded', description: 'It will appear in the campaign email.' })
    } catch (error: any) {
      toast({ title: 'Logo upload failed', description: error?.message || 'Please try again.', variant: 'destructive' })
    } finally {
      setLogoUploading(false)
      if (logoInputRef.current) logoInputRef.current.value = ''
    }
  }

  const campaignValidationError = () => {
    if (!name.trim() || !subject.trim() || !body.trim()) return 'Please fill in campaign name, subject, and body.'
    if (name.trim().length > 180 || subject.trim().length > 180) return 'Campaign name and subject must be 180 characters or fewer.'
    if (body.trim().length > 10000) return 'Campaign content exceeds 10,000 characters. Shorten the message or remove extra formatting.'
    if (recipientMode === 'specific' && selectedCustomers.length === 0) return 'Select at least one customer.'
    if (recipientMode === 'specific' && selectedCustomers.length > 5000) return 'Select no more than 5,000 customers per campaign.'
    if (recipientMode === 'segment' && !segments.some(item => item.value === segment)) return 'Choose a valid customer segment.'
    if (scheduledFor && (!Number.isFinite(new Date(scheduledFor).getTime()) || new Date(scheduledFor) <= new Date())) return 'Choose a future schedule time.'
    if (useBranding) {
      if (logoUrl.trim()) {
        try {
          if (new URL(logoUrl.trim()).protocol !== 'https:') return 'Use a public HTTPS image link or upload the logo file.'
        } catch {
          return 'Use a public HTTPS image link or upload the logo file.'
        }
      }
      if (logoUrl.length > 500) return 'Logo URL must be 500 characters or fewer.'
      if (businessName.length > 180) return 'Business name must be 180 characters or fewer.'
      if (contactEmail.length > 180) return 'Contact email must be 180 characters or fewer.'
      if (contactPhone.length > 80) return 'Contact phone must be 80 characters or fewer.'
      if (website.length > 500) return 'Website URL must be 500 characters or fewer.'
      if (address.length > 500) return 'Address must be 500 characters or fewer.'
    }
    return ''
  }

  const handlePreview = async () => {
    const validationError = campaignValidationError()
    if (validationError) {
      toast({ title: 'Check campaign details', description: validationError, variant: 'destructive' })
      return
    }

    setPreviewing(true)
    try {
      const data = {
        name: name.trim(),
        subject: subject.trim(),
        body: body.trim(),
        segmentCriteria: recipientMode === 'segment' ? { segment } : null,
        recipientIds: recipientMode === 'specific' ? selectedCustomers : null,
        branding: useBranding ? {
          logoUrl,
          businessName,
          contactEmail,
          contactPhone,
          website,
          address,
          useCustomBranding: true,
        } : null,
      }

      if (editingCampaign) {
        await emailMarketingApi.updateCampaign(editingCampaign.id, data)
      } else {
        const result = await emailMarketingApi.createCampaign(data)
        // Preview the newly created campaign
        const preview = await emailMarketingApi.previewRecipients(result.campaign.id)
        setPreviewData(preview)
      }
      toast({ title: 'Preview ready', description: 'See recipient count below.' })
    } catch (error: any) {
      toast({ title: 'Preview failed', description: error?.message || 'Could not preview recipients.', variant: 'destructive' })
    } finally {
      setPreviewing(false)
    }
  }

  const handleSave = async () => {
    const validationError = campaignValidationError()
    if (validationError) {
      toast({ title: 'Check campaign details', description: validationError, variant: 'destructive' })
      return
    }

    setSaving(true)
    try {
      const data: any = {
        name: name.trim(),
        subject: subject.trim(),
        body: body.trim(),
        segmentCriteria: recipientMode === 'segment' ? { segment } : null,
        recipientIds: recipientMode === 'specific' ? selectedCustomers : null,
        scheduledFor: scheduledFor || null,
        branding: useBranding ? {
          logoUrl,
          businessName,
          contactEmail,
          contactPhone,
          website,
          address,
          useCustomBranding: true,
        } : null,
      }

      // Add email builder data if visual builder was used
      if (useVisualBuilder && emailBuilderData) {
        data.headerHtml = emailBuilderData.headerHtml
        data.footerHtml = emailBuilderData.footerHtml
        data.layoutConfig = emailBuilderData.layoutConfig
        data.styles = emailBuilderData.styles
        data.embeddedImages = emailBuilderData.embeddedImages
      }

      if (editingCampaign) {
        await emailMarketingApi.updateCampaign(editingCampaign.id, data)
        toast({ title: 'Campaign updated' })
      } else {
        await emailMarketingApi.createCampaign(data)
        toast({ title: 'Campaign created' })
      }
      onClose()
      onSuccess()
    } catch (error: any) {
      toast({ title: 'Could not save campaign', description: error?.message || 'Please try again.', variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const toggleCustomerSelection = (customerId: string) => {
    setSelectedCustomers(prev => 
      prev.includes(customerId) 
        ? prev.filter(id => id !== customerId)
        : [...prev, customerId]
    )
  }

  const filteredCustomers = availableCustomers.filter(c =>
    Boolean(c.email?.trim()) && (
      c.name.toLowerCase().includes(customerSearch.toLowerCase()) ||
      c.email.toLowerCase().includes(customerSearch.toLowerCase())
    )
  )

  const formBody = (
    <>
      <div className="space-y-6">
          {/* Campaign Basics */}
          <Card className="border-2 border-primary/20">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                Campaign Details
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="name">Campaign Name</Label>
                <Input
                  id="name"
                  placeholder="e.g., Summer Sale 2024"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  maxLength={180}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="subject">Email Subject</Label>
                <Input
                  id="subject"
                  placeholder="e.g., Special Offer Inside - 20% Off!"
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  maxLength={180}
                  className="mt-1.5"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label htmlFor="body">Email Content</Label>
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-blue-500" />
                    <Switch
                      checked={useVisualBuilder}
                      onCheckedChange={setUseVisualBuilder}
                    />
                    <span className="text-sm text-muted-foreground">Visual Builder</span>
                  </div>
                </div>
                {useVisualBuilder ? (
                  <div className="mt-1.5 border rounded-lg overflow-hidden">
                    <EmailBuilder
                      initialData={{ subject, body: emailBuilderData?.bodyHtml || body }}
                      onSave={(data) => {
                        setEmailBuilderData(data)
                        setBody(data.bodyHtml)
                        setSubject(data.subject || subject)
                      }}
                      onCancel={() => setUseVisualBuilder(false)}
                    />
                  </div>
                ) : (
                  <>
                    <div className="mt-1.5">
                      <RichTextArea
                        id="email-body"
                        value={body}
                        onChange={setBody}
                        placeholder="Write your email content here. Use {{name}} to personalize with customer name..."
                        className="min-h-[200px]"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Tip: Use {'{{name}}'} to personalize with customer name
                    </p>
                  </>
                )}
              </div>
              <div>
                <Label htmlFor="schedule">Schedule For (Optional)</Label>
                <Input
                  id="schedule"
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={e => setScheduledFor(e.target.value)}
                  className="mt-1.5"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Leave empty to send immediately
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Recipient Selection */}
          <Card className="border-2">
            <CardHeader 
              className="pb-3 cursor-pointer hover:bg-muted/50 transition-colors"
              onClick={() => setExpandedSection(expandedSection === 'recipients' ? null : 'recipients')}
            >
              <CardTitle className="text-lg flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  Recipients
                </div>
                {expandedSection === 'recipients' ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </CardTitle>
            </CardHeader>
            {expandedSection === 'recipients' && (
              <CardContent className="space-y-4 pt-4">
                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={() => setRecipientMode('segment')}
                    className={`flex-1 p-4 rounded-lg border-2 text-left transition-all ${
                      recipientMode === 'segment' 
                        ? 'border-primary bg-primary/5' 
                        : 'border-border hover:border-primary/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <Users className="h-4 w-4" />
                      <span className="font-medium">By Segment</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Send to customer groups based on activity
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientMode('specific')}
                    className={`flex-1 p-4 rounded-lg border-2 text-left transition-all ${
                      recipientMode === 'specific' 
                        ? 'border-primary bg-primary/5' 
                        : 'border-border hover:border-primary/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <Mail className="h-4 w-4" />
                      <span className="font-medium">Specific Customers</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Choose individual customers
                    </p>
                  </button>
                </div>

                {recipientMode === 'segment' && (
                  <div className="space-y-2">
                    <Label>Select Segment</Label>
                    {segments.map(s => (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => setSegment(s.value)}
                        className={`w-full p-4 rounded-lg border-2 text-left transition-all ${
                          segment === s.value 
                            ? 'border-primary bg-primary/5' 
                            : 'border-border hover:border-primary/50'
                        }`}
                      >
                        <div className="font-medium">{s.label}</div>
                        <div className="text-sm text-muted-foreground mt-1">{s.description}</div>
                      </button>
                    ))}
                  </div>
                )}

                {recipientMode === 'specific' && (
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="customer-search">Search Customers</Label>
                      <Input
                        id="customer-search"
                        placeholder="Search by name or email..."
                        value={customerSearch}
                        onChange={e => setCustomerSearch(e.target.value)}
                        className="mt-1.5"
                      />
                    </div>
                    <div className="border rounded-lg max-h-60 overflow-y-auto">
                      {customersLoading ? (
                        <p className="p-4 text-sm text-muted-foreground text-center">Loading customers…</p>
                      ) : customerLoadError ? (
                        <div className="p-4 text-center"><p className="text-sm text-destructive">{customerLoadError}</p><Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setCustomerLoadAttempt(value => value + 1)}>Retry</Button></div>
                      ) : filteredCustomers.length === 0 ? (
                        <p className="p-4 text-sm text-muted-foreground text-center">
                          No customers found
                        </p>
                      ) : (
                        filteredCustomers.map(customer => (
                          <div
                            key={customer.id}
                            onClick={() => toggleCustomerSelection(customer.id)}
                            className={`p-3 border-b last:border-b-0 cursor-pointer hover:bg-muted/50 transition-colors ${
                              selectedCustomers.includes(customer.id) ? 'bg-primary/5' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div>
                                <div className="font-medium">{customer.name}</div>
                                <div className="text-sm text-muted-foreground">{customer.email}</div>
                              </div>
                              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                                selectedCustomers.includes(customer.id) 
                                  ? 'bg-primary border-primary' 
                                  : 'border-border'
                              }`}>
                                {selectedCustomers.includes(customer.id) && (
                                  <div className="w-2.5 h-2.5 rounded-full bg-white" />
                                )}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {selectedCustomers.length} customer{selectedCustomers.length !== 1 ? 's' : ''} selected
                    </p>
                  </div>
                )}
              </CardContent>
            )}
          </Card>

          {/* Business Branding */}
          <Card className="border-2">
            <CardHeader 
              className="pb-3 cursor-pointer hover:bg-muted/50 transition-colors"
              onClick={() => setExpandedSection(expandedSection === 'branding' ? null : 'branding')}
            >
              <CardTitle className="text-lg flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-primary" />
                  Business Branding
                </div>
                {expandedSection === 'branding' ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </CardTitle>
            </CardHeader>
            {expandedSection === 'branding' && (
              <CardContent className="space-y-4 pt-4">
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="branding-toggle">Enable Custom Branding</Label>
                    <p className="text-sm text-muted-foreground">Add your business logo and contact info to emails</p>
                  </div>
                  <Switch
                    id="branding-toggle"
                    checked={useBranding}
                    onCheckedChange={setUseBranding}
                  />
                </div>

                {useBranding && (
                  <div className="space-y-4 pt-4 border-t">
                    <div>
                      <Label htmlFor="logo">Business logo</Label>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        {logoUrl && <img src={logoUrl} alt="Campaign logo preview" className="h-14 w-14 rounded-md border bg-white object-contain p-1" />}
                        <input ref={logoInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" className="sr-only" onChange={event => void uploadLogo(event.target.files?.[0])} />
                        <Button type="button" variant="outline" onClick={() => logoInputRef.current?.click()} disabled={logoUploading}>
                          <ImageIcon className="mr-2 h-4 w-4" />{logoUploading ? 'Uploading…' : logoUrl ? 'Replace logo' : 'Upload logo'}
                        </Button>
                        {logoUrl && <Button type="button" variant="ghost" onClick={() => { setLogoUrl(''); setLogoIsUploaded(false) }}>Remove</Button>}
                      </div>
                      <div className="mt-3">
                        <Input
                          id="logo"
                          type="url"
                          placeholder={logoIsUploaded ? 'Uploaded logo selected' : 'Or paste a public HTTPS image link'}
                          value={logoIsUploaded ? '' : logoUrl}
                          onChange={e => { setLogoUrl(e.target.value); setLogoIsUploaded(false) }}
                          maxLength={500}
                          className="w-full"
                        />
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {logoIsUploaded ? 'Uploaded logo selected. Its storage address is hidden.' : 'Upload a logo or use a public HTTPS image link.'}
                      </p>
                    </div>

                    <div>
                      <Label htmlFor="business-name">Business Name</Label>
                      <Input
                        id="business-name"
                        placeholder="Your Business Name"
                        value={businessName}
                        onChange={e => setBusinessName(e.target.value)}
                        maxLength={180}
                        className="mt-1.5"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="contact-email">Contact Email</Label>
                        <Input
                          id="contact-email"
                          type="email"
                          placeholder="contact@business.com"
                          value={contactEmail}
                          onChange={e => setContactEmail(e.target.value)}
                          maxLength={180}
                          className="mt-1.5"
                        />
                      </div>
                      <div>
                        <Label htmlFor="contact-phone">Contact Phone</Label>
                        <Input
                          id="contact-phone"
                          type="tel"
                          placeholder="+256 700 000 000"
                          value={contactPhone}
                          onChange={e => setContactPhone(e.target.value)}
                          maxLength={80}
                          className="mt-1.5"
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="website">Website</Label>
                      <Input
                        id="website"
                        type="url"
                        placeholder="https://yourbusiness.com"
                        value={website}
                        onChange={e => setWebsite(e.target.value)}
                        maxLength={500}
                        className="mt-1.5"
                      />
                    </div>

                    <div>
                      <Label htmlFor="address">Address</Label>
                      <Textarea
                        id="address"
                        placeholder="123 Business Street, City, Country"
                        value={address}
                        onChange={e => setAddress(e.target.value)}
                        maxLength={500}
                        rows={2}
                        className="mt-1.5"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            )}
          </Card>

          {/* Preview */}
          {previewData && (
            <Card className="border-2 border-sky-200 bg-sky-50 dark:bg-sky-950/20">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-sm">
                  <Eye className="h-4 w-4 text-sky-600" />
                  <span className="font-medium text-sky-900 dark:text-sky-100">
                    Estimated Recipients: {previewData.totalRecipients}
                  </span>
                  {previewData.selectionMethod === 'specific' && (
                    <span className="text-muted-foreground">(specific customers)</span>
                  )}
                  {previewData.selectionMethod === 'segment' && (
                    <span className="text-muted-foreground">(segment: {previewData.segment})</span>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
      </div>

      <div className="flex justify-end gap-3 border-t pt-4">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={handlePreview}
          disabled={previewing || !name || !subject || !body}
        >
          <Eye className="h-4 w-4 mr-2" />
          {previewing ? 'Loading...' : 'Preview Recipients'}
        </Button>
        {canCreate && (
          <Button
            type="button"
            onClick={handleSave}
            disabled={saving || !name || !subject || !body}
          >
            <Send className="h-4 w-4 mr-2" />
            {saving ? 'Saving...' : editingCampaign ? 'Update Campaign' : 'Create Campaign'}
          </Button>
        )}
      </div>
    </>
  )

  if (inline) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-primary" />
            {editingCampaign ? 'Edit Email Campaign' : 'Create Email Campaign'}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Design and send professional email campaigns to your customers
          </p>
        </div>
        {formBody}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-primary" />
            {editingCampaign ? 'Edit Email Campaign' : 'Create Email Campaign'}
          </DialogTitle>
          <DialogDescription>
            Design and send professional email campaigns to your customers
          </DialogDescription>
        </DialogHeader>
        {formBody}
      </DialogContent>
    </Dialog>
  )
}
