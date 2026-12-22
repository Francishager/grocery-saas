import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, smsApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { appConfirm } from '@/lib/appFeedback'
import { cn, formatCurrency } from '@/lib/utils'
import { MessageSquare, Send, Users, LayoutTemplate, Wallet, Search } from 'lucide-react'

const STATUS_STYLES: Record<string, string> = {
  queued: 'bg-slate-100 text-slate-700',
  scheduled: 'bg-blue-100 text-blue-700',
  sending: 'bg-amber-100 text-amber-700',
  sent: 'bg-sky-100 text-sky-700',
  delivered: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  undelivered: 'bg-orange-100 text-orange-700',
  cancelled: 'bg-slate-200 text-slate-500',
}

const CAMPAIGN_STYLES: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  scheduled: 'bg-blue-100 text-blue-700',
  queued: 'bg-amber-100 text-amber-700',
  running: 'bg-amber-100 text-amber-700',
  completed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-slate-200 text-slate-500',
  failed: 'bg-red-100 text-red-700',
}

const SOURCE_OPTIONS = ['ui', 'api', 'crm', 'financial_services', 'campaign', 'system']
const VARIABLES_HINT = 'Available variables: {{name}}, {{phone}}, {{customerName}}'

function fmtDate(value?: string | null) {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString()
}

function toLocalInput(value?: string | null) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromLocalInput(value: string) {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function renderPreview(body: string, variables: Record<string, string> = {}) {
  const sample = { name: 'John', phone: '+256700000000', customerName: 'John Doe', ...variables }
  return String(body || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => sample[key] ?? `{{${key}}}`)
}

interface SmsMessage {
  id: string; toPhone: string; body: string; status: string; segments: number
  encoding?: string; source?: string; senderId?: string; amount?: number; currency?: string
  creditsCharged?: number; attempts?: number; lastError?: string; scheduledAt?: string
  sentAt?: string; deliveredAt?: string; createdAt: string; templateId?: string; campaignId?: string
  customerId?: string; providerMessageId?: string
}

interface SmsTemplate { id: string; name: string; body: string; category?: string; isActive?: boolean; createdAt?: string }
interface SmsCampaign {
  id: string; name: string; status: string; templateId?: string; body?: string
  audience?: any; scheduledAt?: string; sentCount?: number; stats?: Array<{ status: string; count: number; credits: number }>
  createdAt: string
}

export default function SmsPage() {
  const { hasPermission } = useAuth()
  const { toast } = useToast()
  const [searchParams] = useSearchParams()
  const canViewMessages = hasPermission('canViewSMSMessages')
  const canViewTemplates = hasPermission('canViewSMSTemplates')
  const canViewCampaigns = hasPermission('canViewSMSCampaigns')
  const canViewReports = hasPermission('canViewSMSReports')
  const canSend = hasPermission('canSendSMS')
  const canRetry = hasPermission('canRetrySMS')
  const canLaunch = hasPermission('canLaunchSMSCampaign')
  const canCreateTemplate = hasPermission('canCreateSMSTemplate')
  const canCreateCampaign = hasPermission('canCreateSMSCampaign')
  const canEditTemplate = hasPermission('canEditSMSTemplate')
  const canCancelMessage = hasPermission('canCancelSMSMessage')
  const canCancelCampaign = hasPermission('canCancelSMSCampaign')
  const canDeleteTemplate = hasPermission('canDeleteSMSTemplate')

  const SMS_TABS = ['send', 'messages', 'templates', 'campaigns', 'credits'] as const
  const tabPermissions: Record<string, boolean> = {
    send: canSend,
    messages: canViewMessages,
    templates: canViewTemplates,
    campaigns: canViewCampaigns,
    credits: canViewReports,
  }
  const visibleTabs = SMS_TABS.filter(t => tabPermissions[t])
  const [requestedTab, setTab] = useState(searchParams.get('tab') || '')
  const tab = (visibleTabs as readonly string[]).includes(requestedTab) ? requestedTab : (visibleTabs[0] || 'messages')
  const [balance, setBalance] = useState<{ balance: number; currency: string } | null>(null)

  // ---------- Send ----------
  const [sendMode, setSendMode] = useState<'single' | 'bulk'>('single')
  const [to, setTo] = useState(searchParams.get('to') || '')
  const [recipientName, setRecipientName] = useState(searchParams.get('name') || '')
  const [customerId, setCustomerId] = useState(searchParams.get('customerId') || '')
  const [bulkRecipients, setBulkRecipients] = useState('')
  const [messageBody, setMessageBody] = useState(searchParams.get('body') || '')
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [sending, setSending] = useState(false)
  const [templates, setTemplates] = useState<SmsTemplate[]>([])
  const [customerQuery, setCustomerQuery] = useState('')
  const [customerOptions, setCustomerOptions] = useState<Array<{ id: string; name: string; phone?: string }>>([])
  const [showCustomerResults, setShowCustomerResults] = useState(false)

  // ---------- Messages ----------
  const [messages, setMessages] = useState<SmsMessage[]>([])
  const [messageStats, setMessageStats] = useState<Array<{ status: string; count: number }>>([])
  const [messageTotal, setMessageTotal] = useState(0)
  const [messagePage, setMessagePage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [loadingMessages, setLoadingMessages] = useState(false)

  // ---------- Templates ----------
  const [templateDialog, setTemplateDialog] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<SmsTemplate | null>(null)
  const [templateForm, setTemplateForm] = useState({ name: '', category: '', body: '' })

  // ---------- Campaigns ----------
  const [campaigns, setCampaigns] = useState<SmsCampaign[]>([])
  const [campaignDialog, setCampaignDialog] = useState(false)
  const [campaignForm, setCampaignForm] = useState({
    name: '', templateId: '', body: '', audienceType: 'phones',
    phones: '', customerIds: '', scheduledAt: '',
  })

  // ---------- Credits & usage ----------
  const [credits, setCredits] = useState<{ balance: number; currency: string } | null>(null)
  const [ledger, setLedger] = useState<any[]>([])
  const [usage, setUsage] = useState<any>(null)

  const loadBalance = useCallback(async () => {
    try {
      const data = await smsApi.getCredits({ page: 1, pageSize: 1 })
      setBalance(data?.balance || { balance: 0, currency: 'USD' })
    } catch { /* non-fatal */ }
  }, [])

  const loadTemplates = useCallback(async () => {
    try {
      const data = await smsApi.listTemplates()
      setTemplates(Array.isArray(data) ? data : data?.templates || [])
    } catch { setTemplates([]) }
  }, [])

  const loadMessages = useCallback(async () => {
    setLoadingMessages(true)
    try {
      const data = await smsApi.listMessages({
        status: statusFilter === 'all' ? undefined : statusFilter,
        source: sourceFilter === 'all' ? undefined : sourceFilter,
        page: messagePage, pageSize: 25,
      })
      setMessages(data?.messages || [])
      setMessageTotal(data?.total || 0)
      setMessageStats(data?.stats || [])
    } catch (e: any) {
      toast({ title: 'Failed to load messages', description: e?.message, variant: 'destructive' })
    } finally { setLoadingMessages(false) }
  }, [statusFilter, sourceFilter, messagePage, toast])

  const loadCampaigns = useCallback(async () => {
    try {
      const data = await smsApi.listCampaigns()
      setCampaigns(Array.isArray(data) ? data : data?.campaigns || [])
    } catch { setCampaigns([]) }
  }, [])

  const loadCredits = useCallback(async () => {
    try {
      const [creditData, usageData] = await Promise.all([
        smsApi.getCredits({ page: 1, pageSize: 25 }),
        smsApi.getUsage(),
      ])
      setCredits(creditData?.balance || { balance: 0, currency: 'USD' })
      setLedger(creditData?.ledger?.entries || [])
      setUsage(usageData)
    } catch { /* non-fatal */ }
  }, [])

  useEffect(() => { if (canViewReports) loadBalance() }, [canViewReports, loadBalance])
  useEffect(() => { if (canViewTemplates) loadTemplates() }, [canViewTemplates, loadTemplates])
  useEffect(() => { if (tab === 'messages' && canViewMessages) loadMessages() }, [tab, canViewMessages, loadMessages])
  useEffect(() => {
    if (tab !== 'messages' || !canViewMessages) return
    const id = setInterval(() => { void loadMessages() }, 15000)
    return () => clearInterval(id)
  }, [tab, canViewMessages, loadMessages])
  useEffect(() => { if (tab === 'campaigns' && canViewCampaigns) loadCampaigns() }, [tab, canViewCampaigns, loadCampaigns])
  useEffect(() => { if (tab === 'credits' && canViewReports) loadCredits() }, [tab, canViewReports, loadCredits])

  // Customer search for recipient picker (best-effort — receivables permission may differ)
  useEffect(() => {
    const q = customerQuery.trim()
    if (q.length < 2) { setCustomerOptions([]); return }
    const handle = setTimeout(async () => {
      try {
        const data = await api.get<any>('/api/receivables/customers', { params: { search: q, limit: 8 } })
        const rows = data?.customers || data?.records || data?.items || []
        setCustomerOptions(rows.filter((c: any) => c?.phone).map((c: any) => ({ id: c.id, name: c.name, phone: c.phone })))
      } catch { setCustomerOptions([]) }
    }, 300)
    return () => clearTimeout(handle)
  }, [customerQuery])

  const pickTemplate = (id: string) => {
    setSelectedTemplateId(id)
    const tpl = templates.find(t => t.id === id)
    if (tpl && !messageBody.trim()) setMessageBody(tpl.body)
  }

  const variablesForSend = useMemo(() => {
    const vars: Record<string, string> = {}
    if (recipientName.trim()) vars.name = recipientName.trim()
    if (to.trim()) vars.phone = to.trim()
    if (recipientName.trim()) vars.customerName = recipientName.trim()
    return vars
  }, [recipientName, to])

  const handleSend = async () => {
    if (!canSend) return
    setSending(true)
    try {
      const when = fromLocalInput(scheduledAt)
      if (sendMode === 'single') {
        if (!to.trim()) throw new Error('Recipient phone number is required.')
        if (!messageBody.trim() && !selectedTemplateId) throw new Error('Message body or template is required.')
        const result = await smsApi.sendMessage({
          to: to.trim(), body: messageBody.trim() || undefined,
          templateId: selectedTemplateId || undefined,
          variables: variablesForSend,
          scheduledAt: when || undefined,
          source: 'ui', customerId: customerId || undefined,
        })
        toast({ title: result?.status === 'scheduled' ? 'Message scheduled' : 'Message queued', description: `To ${result?.to || to}` })
      } else {
        const recipients = bulkRecipients.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
        if (!recipients.length) throw new Error('Add at least one recipient (one per line).')
        if (!messageBody.trim() && !selectedTemplateId) throw new Error('Message body or template is required.')
        const result = await smsApi.sendBulk({
          recipients, body: messageBody.trim() || undefined,
          templateId: selectedTemplateId || undefined,
          variables: variablesForSend,
          scheduledAt: when || undefined,
          source: 'ui',
        })
        toast({ title: 'Bulk messages queued', description: `${result?.count ?? recipients.length} recipient(s)` })
      }
      setMessageBody(''); setBulkRecipients(''); setScheduledAt(''); setSelectedTemplateId('')
      setCustomerId(''); setRecipientName(''); setTo('')
      if (canViewReports) loadBalance()
    } catch (e: any) {
      toast({ title: 'Send failed', description: e?.message || 'Unknown error', variant: 'destructive' })
    } finally { setSending(false) }
  }

  const handleTemplateSave = async () => {
    if (!(editingTemplate ? canEditTemplate : canCreateTemplate)) return
    try {
      if (!templateForm.name.trim() || !templateForm.body.trim()) throw new Error('Name and body are required.')
      if (editingTemplate) await smsApi.updateTemplate(editingTemplate.id, templateForm)
      else await smsApi.createTemplate(templateForm)
      setTemplateDialog(false); setEditingTemplate(null)
      setTemplateForm({ name: '', category: '', body: '' })
      loadTemplates()
      toast({ title: editingTemplate ? 'Template updated' : 'Template created' })
    } catch (e: any) {
      toast({ title: 'Template save failed', description: e?.message, variant: 'destructive' })
    }
  }

  const handleTemplateDelete = async (tpl: SmsTemplate) => {
    if (!(await appConfirm(`Delete template "${tpl.name}"?`))) return
    try {
      await smsApi.deleteTemplate(tpl.id)
      loadTemplates()
      toast({ title: 'Template deleted' })
    } catch (e: any) {
      toast({ title: 'Delete failed', description: e?.message, variant: 'destructive' })
    }
  }

  const handleCampaignSave = async () => {
    if (!canCreateCampaign) return
    try {
      const audience: any = { type: campaignForm.audienceType }
      if (campaignForm.audienceType === 'phones') {
        audience.phones = campaignForm.phones.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
        if (!audience.phones.length) throw new Error('Add at least one phone number.')
      } else if (campaignForm.audienceType === 'customer_ids') {
        audience.customerIds = campaignForm.customerIds.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
        if (!audience.customerIds.length) throw new Error('Add at least one customer ID.')
      }
      await smsApi.createCampaign({
        name: campaignForm.name.trim(),
        templateId: campaignForm.templateId || undefined,
        body: campaignForm.body.trim() || undefined,
        audience,
        scheduledAt: fromLocalInput(campaignForm.scheduledAt) || undefined,
      })
      setCampaignDialog(false)
      setCampaignForm({ name: '', templateId: '', body: '', audienceType: 'phones', phones: '', customerIds: '', scheduledAt: '' })
      loadCampaigns()
      toast({ title: 'Campaign created', description: 'Launch it from the campaigns list when ready.' })
    } catch (e: any) {
      toast({ title: 'Campaign failed', description: e?.message, variant: 'destructive' })
    }
  }

  const handleCampaignLaunch = async (c: SmsCampaign) => {
    try {
      const result = await smsApi.launchCampaign(c.id)
      toast({ title: 'Campaign launched', description: `${result?.queued ?? 0} message(s) queued` })
      loadCampaigns(); if (canViewReports) loadBalance()
    } catch (e: any) {
      toast({ title: 'Launch failed', description: e?.message, variant: 'destructive' })
    }
  }

  const handleCampaignCancel = async (c: SmsCampaign) => {
    if (!(await appConfirm(`Cancel campaign "${c.name}"?`))) return
    try {
      await smsApi.cancelCampaign(c.id)
      loadCampaigns()
      toast({ title: 'Campaign cancelled' })
    } catch (e: any) {
      toast({ title: 'Cancel failed', description: e?.message, variant: 'destructive' })
    }
  }

  const handleMessageAction = async (m: SmsMessage, action: 'cancel' | 'retry') => {
    try {
      if (action === 'cancel') await smsApi.cancelMessage(m.id)
      else await smsApi.retryMessage(m.id)
      loadMessages()
      toast({ title: action === 'cancel' ? 'Message cancelled' : 'Message re-queued' })
    } catch (e: any) {
      toast({ title: 'Action failed', description: e?.message, variant: 'destructive' })
    }
  }

  const estimatedSegments = useMemo(() => {
    const text = renderPreview(messageBody, variablesForSend)
    if (!text.trim()) return 0
    // GSM-7 vs UCS-2 approximation matching backend messagePlanning rules
    const gsmSafe = /^[\x20-\x7E\n\r]*$/.test(text)
    const limit = gsmSafe ? 160 : 70
    const perPart = gsmSafe ? 153 : 67
    return text.length <= limit ? 1 : Math.ceil(text.length / perPart)
  }, [messageBody, variablesForSend])

  const audienceLabel = (c: SmsCampaign) => {
    const a = c.audience || {}
    if (a.type === 'all_customers') return 'All customers'
    if (a.type === 'customer_ids') return `${(a.customerIds || []).length} customer(s)`
    return `${(a.phones || []).length} phone(s)`
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><MessageSquare className="h-6 w-6" /> SMS Messaging</h1>
          <p className="text-sm text-muted-foreground">Send, schedule and track SMS through your connected provider.</p>
        </div>
        {canViewReports && (
          <div className="flex items-center gap-3">
            <Badge variant="outline" className="text-sm">
              <Wallet className="mr-1 h-4 w-4" />
              {balance ? `${formatCurrency(balance.balance, balance.currency)} credits` : 'Loading credits…'}
            </Badge>
          </div>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          {canSend && <TabsTrigger value="send"><Send className="mr-1 h-4 w-4" />Send</TabsTrigger>}
          {canViewMessages && <TabsTrigger value="messages">Messages</TabsTrigger>}
          {canViewTemplates && <TabsTrigger value="templates"><LayoutTemplate className="mr-1 h-4 w-4" />Templates</TabsTrigger>}
          {canViewCampaigns && <TabsTrigger value="campaigns"><Users className="mr-1 h-4 w-4" />Campaigns</TabsTrigger>}
          {canViewReports && <TabsTrigger value="credits">Credits & Usage</TabsTrigger>}
        </TabsList>

        {/* ============ SEND ============ */}
        <TabsContent value="send" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">Compose message</CardTitle>
                <div className="flex gap-1">
                  <Button size="sm" variant={sendMode === 'single' ? 'default' : 'outline'} onClick={() => setSendMode('single')}>Single</Button>
                  <Button size="sm" variant={sendMode === 'bulk' ? 'default' : 'outline'} onClick={() => setSendMode('bulk')}>Bulk</Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {sendMode === 'single' ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Recipient phone</Label>
                    <Input value={to} onChange={e => { setTo(e.target.value); setCustomerId('') }} placeholder="+256 700 000 000" />
                    <div className="relative">
                      <Input
                        value={customerQuery}
                        onChange={e => { setCustomerQuery(e.target.value); setShowCustomerResults(true) }}
                        onFocus={() => setShowCustomerResults(true)}
                        placeholder="Search customer to autofill…"
                        className="pl-8"
                      />
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      {showCustomerResults && customerOptions.length > 0 && (
                        <div className="absolute z-10 mt-1 w-full rounded-md border bg-popover shadow-md">
                          {customerOptions.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              className="flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-accent"
                              onClick={() => {
                                setTo(c.phone || ''); setRecipientName(c.name); setCustomerId(c.id)
                                setCustomerQuery(''); setCustomerOptions([]); setShowCustomerResults(false)
                              }}
                            >
                              <span className="font-medium">{c.name}</span>
                              <span className="text-xs text-muted-foreground">{c.phone}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {customerId && <p className="text-xs text-muted-foreground">Linked to customer record.</p>}
                  </div>
                  <div className="space-y-2">
                    <Label>Recipient name (for {'{{name}}'})</Label>
                    <Input value={recipientName} onChange={e => setRecipientName(e.target.value)} placeholder="Optional" />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Recipients — one phone number per line (max 500)</Label>
                  <Textarea rows={5} value={bulkRecipients} onChange={e => setBulkRecipients(e.target.value)} placeholder={'+256700000001\n+256700000002'} />
                </div>
              )}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Template (optional)</Label>
                  <Select value={selectedTemplateId || 'none'} onValueChange={v => pickTemplate(v === 'none' ? '' : v)}>
                    <SelectTrigger><SelectValue placeholder="No template" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No template</SelectItem>
                      {templates.filter(t => t.isActive !== false).map(t => (
                        <SelectItem key={t.id} value={t.id}>{t.name}{t.category ? ` · ${t.category}` : ''}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Schedule for later (optional)</Label>
                  <Input type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Message</Label>
                  <span className="text-xs text-muted-foreground">{renderPreview(messageBody, variablesForSend).length} chars · ~{estimatedSegments} segment{estimatedSegments === 1 ? '' : 's'}</span>
                </div>
                <Textarea rows={4} value={messageBody} onChange={e => setMessageBody(e.target.value)} placeholder="Type your message…" />
                <p className="text-xs text-muted-foreground">{VARIABLES_HINT}</p>
                {selectedTemplateId && messageBody.trim() === templates.find(t => t.id === selectedTemplateId)?.body && (
                  <p className="text-xs text-muted-foreground">Preview: {renderPreview(messageBody, variablesForSend).slice(0, 120)}{renderPreview(messageBody, variablesForSend).length > 120 ? '…' : ''}</p>
                )}
              </div>

              {canSend && (
                <Button onClick={handleSend} disabled={sending}>
                  <Send className="mr-2 h-4 w-4" />
                  {sending ? 'Sending…' : scheduledAt ? 'Schedule message' : sendMode === 'bulk' ? 'Send bulk SMS' : 'Send SMS'}
                </Button>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ============ MESSAGES ============ */}
        <TabsContent value="messages" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">Message history</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={statusFilter} onValueChange={v => { setStatusFilter(v); setMessagePage(1) }}>
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      {['queued', 'scheduled', 'sending', 'sent', 'delivered', 'failed', 'undelivered', 'cancelled'].map(s => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={sourceFilter} onValueChange={v => { setSourceFilter(v); setMessagePage(1) }}>
                    <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All sources</SelectItem>
                      {SOURCE_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <span className="text-xs text-muted-foreground">Auto-refreshes every 15s</span>
                </div>
              </div>
              {messageStats.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {messageStats.map(s => (
                    <Badge key={s.status} variant="secondary" className={cn('capitalize', STATUS_STYLES[s.status])}>
                      {s.status}: {s.count}
                    </Badge>
                  ))}
                </div>
              )}
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>To</TableHead><TableHead>Message</TableHead><TableHead>Status</TableHead>
                      <TableHead>Source</TableHead><TableHead>Segments</TableHead><TableHead>Cost</TableHead>
                      <TableHead>Created</TableHead><TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {messages.length === 0 && (
                      <TableRow><TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                        {loadingMessages ? 'Loading…' : 'No messages yet.'}
                      </TableCell></TableRow>
                    )}
                    {messages.map(m => (
                      <TableRow key={m.id}>
                        <TableCell className="font-mono text-xs">{m.toPhone}</TableCell>
                        <TableCell className="max-w-[280px]">
                          <div className="truncate text-sm" title={m.body}>{m.body}</div>
                          {m.lastError && <div className="text-xs text-red-600">{m.lastError}</div>}
                        </TableCell>
                        <TableCell><Badge variant="secondary" className={cn('capitalize', STATUS_STYLES[m.status])}>{m.status}</Badge></TableCell>
                        <TableCell className="text-xs">{m.source || 'api'}</TableCell>
                        <TableCell>{m.segments ?? '—'}</TableCell>
                        <TableCell className="text-xs">{m.creditsCharged != null ? `${m.creditsCharged} ${m.currency || ''}` : '—'}</TableCell>
                        <TableCell className="text-xs">{fmtDate(m.createdAt)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {canCancelMessage && ['queued', 'scheduled'].includes(m.status) && (
                              <Button size="sm" variant="outline" onClick={() => handleMessageAction(m, 'cancel')}>Cancel</Button>
                            )}
                            {canRetry && ['failed', 'undelivered'].includes(m.status) && (
                              <Button size="sm" variant="outline" onClick={() => handleMessageAction(m, 'retry')}>Retry</Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-muted-foreground">
                <span>{messageTotal} message(s)</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={messagePage <= 1} onClick={() => setMessagePage(p => p - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={messagePage * 25 >= messageTotal} onClick={() => setMessagePage(p => p + 1)}>Next</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ============ TEMPLATES ============ */}
        <TabsContent value="templates" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">SMS templates</CardTitle>
                {canCreateTemplate && (
                  <Button size="sm" onClick={() => { setEditingTemplate(null); setTemplateForm({ name: '', category: '', body: '' }); setTemplateDialog(true) }}>
                    New template
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Name</TableHead><TableHead>Category</TableHead><TableHead>Body</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {templates.length === 0 && (
                    <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No templates yet.</TableCell></TableRow>
                  )}
                  {templates.map(t => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell className="text-xs">{t.category || '—'}</TableCell>
                      <TableCell className="max-w-[320px]"><div className="truncate text-sm" title={t.body}>{t.body}</div></TableCell>
                      <TableCell><Badge variant="secondary">{t.isActive === false ? 'inactive' : 'active'}</Badge></TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {canEditTemplate && (
                            <Button size="sm" variant="outline" onClick={() => { setEditingTemplate(t); setTemplateForm({ name: t.name, category: t.category || '', body: t.body }); setTemplateDialog(true) }}>Edit</Button>
                          )}
                          {canDeleteTemplate && (
                            <Button size="sm" variant="outline" onClick={() => handleTemplateDelete(t)}>Delete</Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ============ CAMPAIGNS ============ */}
        <TabsContent value="campaigns" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">Campaigns</CardTitle>
                {canCreateCampaign && (
                  <Button size="sm" onClick={() => setCampaignDialog(true)}>New campaign</Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Name</TableHead><TableHead>Audience</TableHead><TableHead>Status</TableHead><TableHead>Scheduled</TableHead><TableHead>Queued</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {campaigns.length === 0 && (
                    <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No campaigns yet.</TableCell></TableRow>
                  )}
                  {campaigns.map(c => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-xs">{audienceLabel(c)}</TableCell>
                      <TableCell><Badge variant="secondary" className={cn('capitalize', CAMPAIGN_STYLES[c.status])}>{c.status}</Badge></TableCell>
                      <TableCell className="text-xs">{fmtDate(c.scheduledAt)}</TableCell>
                      <TableCell>{c.sentCount ?? '—'}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {canLaunch && ['draft', 'scheduled'].includes(c.status) && (
                            <Button size="sm" variant="outline" onClick={() => handleCampaignLaunch(c)}>Launch</Button>
                          )}
                          {canCancelCampaign && ['draft', 'scheduled'].includes(c.status) && (
                            <Button size="sm" variant="outline" onClick={() => handleCampaignCancel(c)}>Cancel</Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ============ CREDITS & USAGE ============ */}
        <TabsContent value="credits" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
            <Card><CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">Credit balance</p>
              <p className="text-2xl font-bold">{credits ? formatCurrency(credits.balance, credits.currency) : '—'}</p>
            </CardContent></Card>
            <Card><CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">Messages sent</p>
              <p className="text-2xl font-bold">{usage?.totals?.messages ?? '—'}</p>
            </CardContent></Card>
            <Card><CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">Delivered</p>
              <p className="text-2xl font-bold text-emerald-600">{usage?.totals?.delivered ?? '—'}</p>
            </CardContent></Card>
            <Card><CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">Credits used</p>
              <p className="text-2xl font-bold">{usage?.totals?.credits ?? '—'}</p>
            </CardContent></Card>
          </div>

          {usage?.bySource?.length > 0 && (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">By source</CardTitle></CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Source</TableHead><TableHead>Messages</TableHead><TableHead>Credits</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {usage.bySource.map((s: any) => (
                      <TableRow key={s.source}><TableCell className="capitalize">{s.source}</TableCell><TableCell>{s.messages}</TableCell><TableCell>{s.credits}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Credit ledger</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Amount</TableHead><TableHead>Balance after</TableHead><TableHead>Note</TableHead><TableHead>Date</TableHead></TableRow></TableHeader>
                <TableBody>
                  {ledger.length === 0 && (
                    <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No credit activity yet.</TableCell></TableRow>
                  )}
                  {ledger.map((l: any) => (
                    <TableRow key={l.id}>
                      <TableCell className="capitalize">{l.type}</TableCell>
                      <TableCell className={cn(l.amount < 0 && 'text-red-600')}>{Number(l.amount)}</TableCell>
                      <TableCell>{Number(l.balanceAfter)}</TableCell>
                      <TableCell className="max-w-[280px]"><div className="truncate text-sm" title={l.note || ''}>{l.note || '—'}</div></TableCell>
                      <TableCell className="text-xs">{fmtDate(l.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Template dialog */}
      <Dialog open={templateDialog} onOpenChange={setTemplateDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTemplate ? 'Edit template' : 'New template'}</DialogTitle>
            <DialogDescription>Use {'{{name}}'}, {'{{phone}}'} or {'{{customerName}}'} as placeholders.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Name</Label>
              <Input value={templateForm.name} onChange={e => setTemplateForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Payment receipt" />
            </div>
            <div className="space-y-2">
              <Label>Category (optional)</Label>
              <Input value={templateForm.category} onChange={e => setTemplateForm(f => ({ ...f, category: e.target.value }))} placeholder="e.g. receipts" />
            </div>
            <div className="space-y-2">
              <Label>Body</Label>
              <Textarea rows={4} value={templateForm.body} onChange={e => setTemplateForm(f => ({ ...f, body: e.target.value }))} />
              <p className="text-xs text-muted-foreground">Preview: {renderPreview(templateForm.body).slice(0, 140)}{renderPreview(templateForm.body).length > 140 ? '…' : ''}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateDialog(false)}>Cancel</Button>
            <Button onClick={handleTemplateSave}>{editingTemplate ? 'Save changes' : 'Create template'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Campaign dialog */}
      <Dialog open={campaignDialog} onOpenChange={setCampaignDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New campaign</DialogTitle>
            <DialogDescription>Campaigns queue one message per recipient when launched.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Campaign name</Label>
              <Input value={campaignForm.name} onChange={e => setCampaignForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Template (optional)</Label>
                <Select value={campaignForm.templateId || 'none'} onValueChange={v => setCampaignForm(f => ({ ...f, templateId: v === 'none' ? '' : v }))}>
                  <SelectTrigger><SelectValue placeholder="No template" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No template</SelectItem>
                    {templates.filter(t => t.isActive !== false).map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Audience</Label>
                <Select value={campaignForm.audienceType} onValueChange={v => setCampaignForm(f => ({ ...f, audienceType: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="phones">Phone list</SelectItem>
                    <SelectItem value="customer_ids">Selected customers</SelectItem>
                    <SelectItem value="all_customers">All customers</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {campaignForm.audienceType === 'phones' && (
              <div className="space-y-2">
                <Label>Phone numbers — one per line</Label>
                <Textarea rows={3} value={campaignForm.phones} onChange={e => setCampaignForm(f => ({ ...f, phones: e.target.value }))} />
              </div>
            )}
            {campaignForm.audienceType === 'customer_ids' && (
              <div className="space-y-2">
                <Label>Customer IDs — one per line</Label>
                <Textarea rows={3} value={campaignForm.customerIds} onChange={e => setCampaignForm(f => ({ ...f, customerIds: e.target.value }))} placeholder="Find IDs via CRM or receivables" />
              </div>
            )}
            <div className="space-y-2">
              <Label>Message body {!campaignForm.templateId && '(required if no template)'}</Label>
              <Textarea rows={3} value={campaignForm.body} onChange={e => setCampaignForm(f => ({ ...f, body: e.target.value }))} placeholder="Campaign message…" />
              <p className="text-xs text-muted-foreground">{VARIABLES_HINT} — customer audiences get {'{{name}}'} automatically.</p>
            </div>
            <div className="space-y-2">
              <Label>Schedule launch (optional)</Label>
              <Input type="datetime-local" value={campaignForm.scheduledAt} onChange={e => setCampaignForm(f => ({ ...f, scheduledAt: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCampaignDialog(false)}>Cancel</Button>
            <Button onClick={handleCampaignSave}>Create campaign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
