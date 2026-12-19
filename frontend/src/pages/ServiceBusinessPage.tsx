import { useState, useEffect, useCallback } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { apiFetch as rawApiFetch } from '@/lib/api'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useFeatureAccess } from '@/services/featureAccessService'
import { SERVICE_PERMISSION_DEFINITIONS, servicePagePermissions, servicePermission } from '@/lib/servicePermissions'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { Wrench, Plus, Trash2, CalendarClock, ClipboardList, FileText, Droplet, Star, UserCog, ThumbsUp, Edit, QrCode, Printer, Copy, Share2, MoreHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn, formatCurrency, formatDisplayDate } from '@/lib/utils'
import QRCode from 'qrcode'

interface ServiceJobCard {
  saleReceiptNo?: string | null
  soldProductName?: string | null
  serviceSource?: string
  serviceQuantity?: number
  sale?: { receiptNo: string; status: string; user?: { fname: string; lname: string } } | null
}

interface Appointment { id: string; customerId?: string | null; customerName: string; customerPhone: string | null; customerEmail?: string | null; title: string; description?: string | null; scheduledDate: string; scheduledTime: string; endTime?: string | null; duration: string | null; status: string; bookingType?: string; price: number; actualPrice: number; notes?: string | null; branchId?: string | null; productId?: string | null; salonStylistId?: string | null; salonAssistantId?: string | null; salonChairId?: string | null; salonStylist?: { id: string; name: string } | null; salonAssistant?: { id: string; name: string } | null; salonChair?: { id: string; name: string; code?: string | null } | null; product?: { id: string; name: string; itemType?: string } | null; customer?: { id: string; name: string } | null; technician?: { id: string; fname: string; lname: string } | null }
interface WorkOrder { id: string; customerId?: string | null; branchId?: string | null; productId?: string | null; orderNo: string; customerName: string; customerPhone: string | null; customerEmail?: string | null; title: string; description?: string | null; status: string; priority: string; serviceCategory?: string | null; estimatedCost: number; actualCost: number; laborCost: number; partsCost: number; startDate: string | null; endDate: string | null; diagnostics?: string | null; warrantyInfo?: string | null; notes?: string | null; product?: { id: string; name: string; itemType?: string } | null; technician?: { id: string; fname: string; lname: string } | null }
interface ServiceContract { id: string; contractNo: string; title: string; description?: string | null; serviceCategory?: string | null; customer: { id: string; name: string }; startDate: string; endDate: string | null; renewalDate?: string | null; autoRenew: boolean; nextBillingDate?: string | null; value: number; billingCycle: string; discountPercent: number; status: string; terms?: string | null }
interface CarWashRecord { id: string; createdAt: string; customerName: string; title: string; estimatedCost: number; technicianId?: string | null; notes?: string | null }
interface GarageRecord { id: string; createdAt: string; customerName: string; title: string; estimatedCost: number; status?: string | null; technicianId?: string | null; notes?: string | null }
interface ServiceTechnician { id: string; name: string; email?: string | null; phone?: string | null; role: string; skills: string[]; specializations: string[]; hourlyRate: number; availability: string; rating: number; totalJobs: number; completedJobs: number; isActive: boolean; hireDate?: string | null; notes?: string | null; branch?: { name: string } | null; user?: { id: string; fname: string; lname: string } | null }
interface ServiceJobCard { id: string; cardNo: string; appointmentId?: string | null; workOrderId?: string | null; productId?: string | null; technicianId?: string | null; customerName: string; customerPhone?: string | null; serviceTitle: string; serviceDescription?: string | null; status: string; priority: string; scheduledStart?: string | null; scheduledEnd?: string | null; actualStart?: string | null; actualEnd?: string | null; laborHours: number; laborCost: number; partsCost: number; totalCost: number; partsUsed?: any; qualityCheckPassed: boolean; qualityNotes?: string | null; completionNotes?: string | null; technician?: ServiceTechnician | null; appointment?: { id: string; title: string } | null; workOrder?: { id: string; orderNo: string; title: string } | null; product?: { id: string; name: string; serviceCategory?: string | null; duration?: string | null } | null }
interface ServiceFeedback { id: string; customerName: string; customerPhone?: string | null; rating: number; serviceQuality: number; timeliness: number; professionalism: number; valueForMoney: number; comment?: string | null; wouldRecommend: boolean; status: string; response?: string | null; respondedAt?: string | null; createdAt: string; appointment?: { id: string; title: string } | null; workOrder?: { id: string; orderNo: string } | null; contract?: { id: string; contractNo: string } | null; product?: { id: string; name: string; serviceCategory?: string | null } | null; customer?: { id: string; name: string } | null }
interface ServiceShareRequest { id: string; recordType: 'work-order' | 'job-card'; recordId: string; recordLabel: string; requesterName: string; targetName: string; status: string; canApprove: boolean }

const contractPeriodKey = (contract: ServiceContract) => (contract.nextBillingDate || contract.startDate || '').slice(0, 10)

const statusColors: Record<string, string> = {
  scheduled: 'bg-blue-100 text-blue-700',
  confirmed: 'bg-green-100 text-green-700',
  in_progress: 'bg-purple-100 text-purple-700',
  completed: 'bg-gray-100 text-gray-600',
  cancelled: 'bg-red-100 text-red-700',
  no_show: 'bg-red-100 text-red-700',
  open: 'bg-blue-100 text-blue-700',
  on_hold: 'bg-yellow-100 text-yellow-700',
  pending: 'bg-yellow-100 text-yellow-700',
  active: 'bg-green-100 text-green-700',
  expired: 'bg-gray-100 text-gray-600',
  terminated: 'bg-red-100 text-red-700',
  pending_renewal: 'bg-orange-100 text-orange-700',
}

async function apiFetch(path: string, init?: RequestInit) {
  const response = await rawApiFetch(path, init)
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || data.message || 'Request failed') }
  return response
}

export default function ServiceBusinessPage({ initialTab }: { initialTab?: string } = {}) {
  const { tab: urlTab } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [completionDraft, setCompletionDraft] = useState('')
  const { hasPermission } = useJWTAuth()
  const { canAccessFeature } = useFeatureAccess()
  const canCreateServiceInvoice = canAccessFeature('receivables') && hasPermission('canCreateReceivable')
  const tab = urlTab || initialTab || SERVICE_PERMISSION_DEFINITIONS.find(p => p.action !== 'Report' && hasPermission(p.id))?.tab || 'appointments'
  const can = useCallback((action: string, section = tab) => hasPermission(servicePermission(section, action)), [hasPermission, tab])
  const canOpen = servicePagePermissions(tab).some(hasPermission)
  const [technicianOptions, setTechnicianOptions] = useState<{ id: string; name: string; userId?: string | null; isCurrentUser?: boolean }[]>([])
  const [employeeOptions, setEmployeeOptions] = useState<{ id: string; name: string; email?: string; phone?: string; role?: string; hireDate?: string | null; branchId?: string | null }[]>([])
  const [serviceCategories, setServiceCategories] = useState<{ id: string; name: string }[]>([])
  const [shareRequests, setShareRequests] = useState<ServiceShareRequest[]>([])
  const [shareRecord, setShareRecord] = useState<{ type: 'work-orders' | 'job-cards'; id: string; label: string } | null>(null)
  const [shareTechnicianId, setShareTechnicianId] = useState('')
  const [replyTo, setReplyTo] = useState<ServiceFeedback | null>(null)
  const [replyText, setReplyText] = useState('')
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [billingCustomers, setBillingCustomers] = useState<{ id: string; name: string; phone?: string | null; email?: string | null }[]>([])
  const [appointmentInvoices, setAppointmentInvoices] = useState<Record<string, any>>({})
  const [workOrderInvoices, setWorkOrderInvoices] = useState<Record<string, any>>({})
  const [contractInvoices, setContractInvoices] = useState<Record<string, any>>({})
  const [invoiceAppointment, setInvoiceAppointment] = useState<Appointment | null>(null)
  const [invoiceCustomerId, setInvoiceCustomerId] = useState('')
  const [invoiceWorkOrder, setInvoiceWorkOrder] = useState<WorkOrder | null>(null)
  const [invoiceWorkOrderCustomerId, setInvoiceWorkOrderCustomerId] = useState('')
  const [invoiceWorkOrderAmount, setInvoiceWorkOrderAmount] = useState('')
  const [creatingAppointmentInvoice, setCreatingAppointmentInvoice] = useState(false)
  const [invoiceContract, setInvoiceContract] = useState<ServiceContract | null>(null)
  const [invoiceContractProductId, setInvoiceContractProductId] = useState('')
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [contracts, setContracts] = useState<ServiceContract[]>([])
  const [carWashRecords, setCarWashRecords] = useState<CarWashRecord[]>([])
  const [garageRecords, setGarageRecords] = useState<GarageRecord[]>([])
  const [technicians, setTechnicians] = useState<ServiceTechnician[]>([])
  const [jobCards, setJobCards] = useState<ServiceJobCard[]>([])
  const selectedJob = jobCards.find(job => job.id === selectedJobId)
  useEffect(() => {
    const job = jobCards.find(card => card.id === searchParams.get('jobCardId'))
    if (job) { setSelectedJobId(job.id); setCompletionDraft(job.completionNotes || '') }
  }, [jobCards, searchParams])
  const openJobDetails = (job: ServiceJobCard) => { setSelectedJobId(job.id); setCompletionDraft(job.completionNotes || '') }
  const [feedback, setFeedback] = useState<ServiceFeedback[]>([])
  const [services, setServices] = useState<{ id: string; product_name: string; description: string; unit_price: number; serviceCategory?: string | null; categoryName?: string | null; isActive: boolean }[]>([])
  const [savingService, setSavingService] = useState(false)
  const [creatingQr, setCreatingQr] = useState(false)
  const [showCarWashModal, setShowCarWashModal] = useState(false)
  const [showGarageModal, setShowGarageModal] = useState(false)
  const [carWashForm, setCarWashForm] = useState({ vehicle: '', serviceType: '', amount: 0, attendantId: '', notes: '' })
  const [garageForm, setGarageForm] = useState({ vehicle: '', service: '', cost: 0, attendantId: '', notes: '' })
  const [editingCarWashId, setEditingCarWashId] = useState<string | null>(null)
  const [editingGarageId, setEditingGarageId] = useState<string | null>(null)
  const [showApptModal, setShowApptModal] = useState(false)
  const [assignmentFor, setAssignmentFor] = useState<Appointment | null>(null)
  const [assignmentDraft, setAssignmentDraft] = useState({ salonStylistId: '', salonAssistantId: '', salonChairId: '' })
  const [savingAssignment, setSavingAssignment] = useState(false)
  const [showWOModal, setShowWOModal] = useState(false)
  const [showContractModal, setShowContractModal] = useState(false)
  const [showTechModal, setShowTechModal] = useState(false)
  const [showJobCardModal, setShowJobCardModal] = useState(false)
  const [showFeedbackModal, setShowFeedbackModal] = useState(false)
  const [salonChairs, setSalonChairs] = useState<{ id: string; name: string; code?: string | null; branchId?: string | null; branch?: { name: string } | null }[]>([])
  const [salonStylists, setSalonStylists] = useState<{ id: string; name: string; role: string; isActive: boolean }[]>([])
  const [apptForm, setApptForm] = useState({ bookingType: 'appointment', customerId: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', salonStylistId: '', salonAssistantId: '', salonChairId: '', branchId: '', title: '', description: '', scheduledDate: '', scheduledTime: '', endTime: '', duration: '', price: 0, notes: '' })
  const [woForm, setWoForm] = useState({ orderNo: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', title: '', description: '', priority: 'normal', serviceCategory: '', estimatedCost: 0 })
  const [contractForm, setContractForm] = useState({ contractNo: '', customerId: '', title: '', description: '', serviceCategory: '', startDate: '', endDate: '', renewalDate: '', autoRenew: false, value: 0, billingCycle: 'monthly', discountPercent: 0, terms: '' })
  const [techForm, setTechForm] = useState({ employeeId: '', name: '', email: '', phone: '', role: 'technician', skills: '', specializations: '', hourlyRate: 0, availability: 'full_time', hireDate: '', notes: '' })
  const [jobCardForm, setJobCardForm] = useState({ appointmentId: '', workOrderId: '', productId: '', technicianId: '', customerName: '', customerPhone: '', serviceTitle: '', serviceDescription: '', priority: 'normal', scheduledStart: '', scheduledEnd: '', laborCost: 0, partsCost: 0 })
  const [feedbackLinkForm, setFeedbackLinkForm] = useState({ productId: '', appointmentId: '', workOrderId: '', contractId: '' })
  const [feedbackQr, setFeedbackQr] = useState<{ url: string; qrDataUrl: string; businessName: string; logo?: string | null; service: { id: string; name: string; category?: string | null; duration?: string | null } } | null>(null)
  const [editingTechId, setEditingTechId] = useState<string | null>(null)
  const [editingJobCardId, setEditingJobCardId] = useState<string | null>(null)
  const { toast } = useToast()

  const loadData = useCallback(async () => {
    try {
      const readSection = async (section: string) => tab === section && (can('View', section) || (section === 'job-cards' && canOpen)) ? (await apiFetch('/api/service/' + section)).json() : []
      const [a, w, c, car, gar, tech, jc, fb, svc, options, employees, categories, shares] = await Promise.all([
        readSection('appointments'),
        readSection('work-orders'),
        readSection('contracts'),
        readSection('car-wash'),
        readSection('garage'),
        readSection('technicians'),
        readSection('job-cards'),
        readSection('feedback'),
        canOpen && (['Create', 'Edit', 'GenerateQR'].some(action => can(action)) || (tab === 'contracts' && canCreateServiceInvoice)) ? apiFetch('/api/service/catalog').then(r => r.json()) : Promise.resolve([]),
        (can('Assign') || can('Create')) ? apiFetch('/api/service/technician-options').then(r => r.json()) : Promise.resolve([]),
        tab === 'technicians' && can('Create', 'technicians') ? apiFetch('/api/service/employee-options').then(r => r.json()) : Promise.resolve([]),
        canOpen ? rawApiFetch('/api/inventory/categories?type=service').then(r => r.ok ? r.json() : []).catch(() => []) : Promise.resolve([]),
        (tab === 'work-orders' || tab === 'job-cards') && canOpen ? apiFetch('/api/service/' + tab + '/share-requests').then(r => r.json()).catch(() => []) : Promise.resolve([]),
      ])
      setAppointments(Array.isArray(a) ? a : [])
      const canLinkCustomers = tab === 'appointments' && hasPermission('canViewCustomer')
      if (['appointments', 'work-orders', 'contracts'].includes(tab) && (canCreateServiceInvoice || canLinkCustomers)) {
        const appointmentRows: Appointment[] = Array.isArray(a) ? a : []
        const workOrderRows: WorkOrder[] = Array.isArray(w) ? w : []
        const contractRows: ServiceContract[] = Array.isArray(c) ? c : []
        const contractPeriodIds = contractRows.filter(row => row.status === 'active' && contractPeriodKey(row)).map(row => `${row.id}|${contractPeriodKey(row)}`)
        const [invoiceResult, customerResult] = await Promise.allSettled([
          canCreateServiceInvoice && tab === 'appointments' && appointmentRows.length
            ? apiFetch(`/api/receivables/source-invoices?sourceType=service_appointment&sourceIds=${appointmentRows.map(row => row.id).join(',')}`).then(response => response.json())
            : tab === 'work-orders' && workOrderRows.length
              ? apiFetch(`/api/receivables/source-invoices?sourceType=service_work_order&sourceIds=${workOrderRows.map(row => row.id).join(',')}`).then(response => response.json())
            : tab === 'contracts' && contractPeriodIds.length
              ? apiFetch(`/api/receivables/source-invoices?sourceType=service_contract_period&sourceIds=${encodeURIComponent(contractPeriodIds.join(','))}`).then(response => response.json())
              : Promise.resolve({ invoices: [] }),
          canLinkCustomers || (canCreateServiceInvoice && hasPermission('canViewCustomer'))
            ? apiFetch('/api/receivables/customers?limit=1000').then(response => response.json())
            : Promise.resolve({ customers: [] }),
        ])
        if (invoiceResult.status === 'fulfilled') {
          const invoiceMap = Object.fromEntries((invoiceResult.value.invoices || []).map((row: any) => [row.sourceId, row]))
          if (tab === 'appointments') setAppointmentInvoices(invoiceMap)
          else if (tab === 'work-orders') setWorkOrderInvoices(invoiceMap)
          else setContractInvoices(invoiceMap)
        }
        if (customerResult.status === 'fulfilled') setBillingCustomers((customerResult.value.customers || []).map((row: any) => ({ id: row.id, name: row.name, phone: row.phone || null, email: row.email || null })))
      } else {
        setAppointmentInvoices({})
        setWorkOrderInvoices({})
        setContractInvoices({})
        setBillingCustomers([])
      }
      setWorkOrders(Array.isArray(w) ? w : [])
      setContracts(Array.isArray(c) ? c : [])
      setCarWashRecords(Array.isArray(car) ? car : [])
      setGarageRecords(Array.isArray(gar) ? gar : [])
      setTechnicians(Array.isArray(tech) ? tech : [])
      setJobCards(Array.isArray(jc) ? jc : [])
      setFeedback(Array.isArray(fb) ? fb : [])
      setServices(Array.isArray(svc) ? svc : [])
      setTechnicianOptions(Array.isArray(options) ? options : [])
      setEmployeeOptions(Array.isArray(employees) ? employees : [])
      setServiceCategories(Array.isArray(categories) ? categories : [])
      setShareRequests(Array.isArray(shares) ? shares : [])
    } catch (e) { console.error(e); toast({ variant: 'destructive', title: 'Unable to load service data. Please try again.' }) }
  }, [can, canCreateServiceInvoice, canOpen, hasPermission, tab, toast])

  const createAppointmentInvoice = async () => {
    if (!invoiceAppointment) return
    const customerId = invoiceAppointment.customerId || invoiceCustomerId
    if (!customerId) { toast({ variant: 'destructive', title: 'Select the customer for this invoice' }); return }
    if (!invoiceAppointment.productId || invoiceAppointment.product?.itemType !== 'service') {
      toast({ variant: 'destructive', title: 'This appointment needs a saved service item before it can be invoiced' })
      return
    }
    setCreatingAppointmentInvoice(true)
    try {
      const response = await apiFetch('/api/receivables/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          branchId: invoiceAppointment.branchId || localStorage.getItem('selectedBranchId') || undefined,
          items: [{ productId: invoiceAppointment.productId, quantity: 1, price: Number(invoiceAppointment.actualPrice || invoiceAppointment.price || 0) }],
          paymentMethod: 'credit',
          amountPaid: 0,
          notes: `Service appointment ${invoiceAppointment.id}`,
          sourceType: 'service_appointment',
          sourceId: invoiceAppointment.id,
        }),
      })
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Could not create invoice') }
      const invoice = await response.json()
      setAppointmentInvoices(current => ({ ...current, [invoiceAppointment.id]: invoice }))
      setInvoiceAppointment(null)
      setInvoiceCustomerId('')
      toast({ title: 'Customer invoice created', description: `${invoice.receiptNo} is now in Receivables.` })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not create invoice' }) }
    finally { setCreatingAppointmentInvoice(false) }
  }

  const createWorkOrderInvoice = async () => {
    if (!invoiceWorkOrder) return
    const customerId = invoiceWorkOrder.customerId || invoiceWorkOrderCustomerId
    const amount = Number(invoiceWorkOrderAmount)
    if (!customerId) { toast({ variant: 'destructive', title: 'Select the customer for this invoice' }); return }
    if (!invoiceWorkOrder.productId || invoiceWorkOrder.product?.itemType !== 'service' || !Number.isFinite(amount) || amount <= 0) {
      toast({ variant: 'destructive', title: 'Select a valid service charge amount for this work order' })
      return
    }
    setCreatingAppointmentInvoice(true)
    try {
      const response = await apiFetch('/api/receivables/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          branchId: invoiceWorkOrder.branchId || localStorage.getItem('selectedBranchId') || undefined,
          items: [{ productId: invoiceWorkOrder.productId, quantity: 1, price: amount }],
          paymentMethod: 'credit',
          amountPaid: 0,
          notes: `Service work order ${invoiceWorkOrder.orderNo}`,
          sourceType: 'service_work_order',
          sourceId: invoiceWorkOrder.id,
        }),
      })
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Could not create invoice') }
      const invoice = await response.json()
      setWorkOrderInvoices(current => ({ ...current, [invoiceWorkOrder.id]: invoice }))
      setInvoiceWorkOrder(null)
      setInvoiceWorkOrderCustomerId('')
      toast({ title: 'Customer invoice created', description: `${invoice.receiptNo} is now in Receivables.` })
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not create invoice' }) }
    finally { setCreatingAppointmentInvoice(false) }
  }

  const createContractInvoice = async () => {
    if (!invoiceContract) return
    if (!invoiceContractProductId) { toast({ variant: 'destructive', title: 'Choose the service item for this contract invoice' }); return }
    setCreatingAppointmentInvoice(true)
    const period = contractPeriodKey(invoiceContract)
    try {
      const response = await apiFetch('/api/receivables/sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: invoiceContract.customer.id,
          branchId: localStorage.getItem('selectedBranchId') || undefined,
          items: [{ productId: invoiceContractProductId, quantity: 1, price: Number(invoiceContract.value) }],
          paymentMethod: 'credit', amountPaid: 0,
          notes: `Service contract ${invoiceContract.contractNo} · billing period ${period}`,
          sourceType: 'service_contract_period', sourceId: `${invoiceContract.id}|${period}`,
        }),
      })
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Could not create invoice') }
      const invoice = await response.json()
      setContractInvoices(current => ({ ...current, [`${invoiceContract.id}|${period}`]: invoice }))
      setInvoiceContract(null); setInvoiceContractProductId('')
      toast({ title: 'Contract invoice created', description: `${invoice.receiptNo} is now in Receivables.` })
      loadData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not create invoice' }) }
    finally { setCreatingAppointmentInvoice(false) }
  }

  useEffect(() => { loadData() }, [loadData])

  useEffect(() => {
    if (tab !== 'appointments' || !canAccessFeature('salon.chair_scheduling') || !(hasPermission('canViewSalonChair') || hasPermission('canAssignSalonChair'))) {
      setSalonChairs([])
      return
    }
    apiFetch('/api/salon/chairs').then(async response => response.ok ? response.json() : [])
      .then(rows => setSalonChairs(Array.isArray(rows) ? rows.filter((chair: any) => chair.isActive) : []))
      .catch(() => setSalonChairs([]))
  }, [tab, canAccessFeature, hasPermission])

  useEffect(() => {
    if (tab !== 'appointments' || !canAccessFeature('salon_spa') || !(hasPermission('canViewSalonStylist') || hasPermission('canAssignSalonStylist') || hasPermission('canViewSalonAssistant') || hasPermission('canAssignSalonAssistant'))) {
      setSalonStylists([])
      return
    }
    apiFetch('/api/salon/stylists').then(async response => response.ok ? response.json() : [])
      .then(rows => setSalonStylists(Array.isArray(rows) ? rows.filter((stylist: any) => stylist.isActive) : []))
      .catch(() => setSalonStylists([]))
  }, [tab, canAccessFeature, hasPermission])

  const createAppt = async () => {
    if (apptForm.bookingType !== 'walk_in' && !apptForm.customerName.trim()) { toast({ variant: 'destructive', title: 'Customer name is required' }); return }
    if (!apptForm.scheduledDate) { toast({ variant: 'destructive', title: 'Date is required' }); return }
    if (!apptForm.scheduledTime) { toast({ variant: 'destructive', title: 'Time is required' }); return }
    try { await apiFetch('/api/service/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(apptForm) })
    setShowApptModal(false); setApptForm({ bookingType: 'appointment', customerId: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', salonStylistId: '', salonAssistantId: '', salonChairId: '', branchId: '', title: '', description: '', scheduledDate: '', scheduledTime: '', endTime: '', duration: '', price: 0, notes: '' }); loadData() } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Failed to create appointment' }) }
  }
  const createWO = async () => {
    if (savingService) return
    if (!woForm.customerName.trim()) { toast({ variant: 'destructive', title: 'Customer name is required' }); return }
    if (!woForm.productId) { toast({ variant: 'destructive', title: 'Select a saved service' }); return }
    setSavingService(true)
    try { const res = await apiFetch('/api/service/work-orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(woForm) })
    if (!res.ok) throw new Error((await res.json()).error || 'Failed to create work order')
    setShowWOModal(false); setWoForm({ orderNo: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', title: '', description: '', priority: 'normal', serviceCategory: '', estimatedCost: 0 }); loadData() } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Failed to create work order' }) } finally { setSavingService(false) }
  }
  const createContract = async () => {
    if (!contractForm.title.trim()) { toast({ variant: 'destructive', title: 'Title is required' }); return }
    if (!contractForm.customerId) { toast({ variant: 'destructive', title: 'Select a customer' }); return }
    if (!contractForm.startDate) { toast({ variant: 'destructive', title: 'Start date is required' }); return }
    try { await apiFetch('/api/service/contracts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(contractForm) })
    setShowContractModal(false); setContractForm({ contractNo: '', customerId: '', title: '', description: '', serviceCategory: '', startDate: '', endDate: '', renewalDate: '', autoRenew: false, value: 0, billingCycle: 'monthly', discountPercent: 0, terms: '' }); loadData() } catch { toast({ variant: 'destructive', title: 'Failed to create contract' }) }
  }
  const updateApptStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/api/service/appointments/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      await loadData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to update appointment' }) }
  }
  const openSalonAssignment = (appointment: Appointment) => {
    setAssignmentFor(appointment)
    setAssignmentDraft({ salonStylistId: appointment.salonStylistId || 'none', salonAssistantId: appointment.salonAssistantId || 'none', salonChairId: appointment.salonChairId || 'none' })
  }
  const saveSalonAssignment = async () => {
    if (!assignmentFor) return
    const canAssignStylist = canAccessFeature('salon_spa') && hasPermission('canAssignSalonStylist')
    const canAssignAssistant = canAccessFeature('salon_spa') && hasPermission('canAssignSalonAssistant')
    const canAssignChair = canAccessFeature('salon.chair_scheduling') && hasPermission('canAssignSalonChair')
    const payload: Record<string, string | null> = {}
    if (canAssignStylist) payload.salonStylistId = assignmentDraft.salonStylistId === 'none' ? null : assignmentDraft.salonStylistId
    if (canAssignAssistant) payload.salonAssistantId = assignmentDraft.salonAssistantId === 'none' ? null : assignmentDraft.salonAssistantId
    if (canAssignChair) payload.salonChairId = assignmentDraft.salonChairId === 'none' ? null : assignmentDraft.salonChairId
    if (!Object.keys(payload).length) return toast({ variant: 'destructive', title: 'You do not have permission to change Salon assignments.' })
    setSavingAssignment(true)
    try {
      await apiFetch(`/api/service/appointments/${assignmentFor.id}/salon-assignment`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      toast({ title: 'Salon team and chair assignment updated' })
      setAssignmentFor(null)
      await loadData()
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Could not update Salon assignment' })
    } finally { setSavingAssignment(false) }
  }
  const updateWOStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/api/service/work-orders/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      await loadData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to update work order' }) }
  }
  const deleteAppt = async (id: string) => { try { await apiFetch(`/api/service/appointments/${id}`, { method: 'DELETE' }); loadData() } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to delete appointment' }) } }
  const deleteWO = async (id: string) => { try { await apiFetch(`/api/service/work-orders/${id}`, { method: 'DELETE' }) } catch {} ; loadData() }
  const deleteContract = async (id: string) => { try { await apiFetch(`/api/service/contracts/${id}`, { method: 'DELETE' }) } catch {} ; loadData() }

  const saveTechnician = async () => {
    if (!techForm.name.trim()) { toast({ variant: 'destructive', title: 'Technician name is required' }); return }
    try {
      const payload = { ...techForm, skills: techForm.skills.split(',').map(s => s.trim()).filter(Boolean), specializations: techForm.specializations.split(',').map(s => s.trim()).filter(Boolean) }
      if (editingTechId) {
        await apiFetch(`/api/service/technicians/${editingTechId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        setEditingTechId(null)
      } else {
        await apiFetch('/api/service/technicians', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      }
      setShowTechModal(false); setTechForm({ employeeId: '', name: '', email: '', phone: '', role: 'technician', skills: '', specializations: '', hourlyRate: 0, availability: 'full_time', hireDate: '', notes: '' }); loadData()
    } catch { toast({ variant: 'destructive', title: 'Failed to save technician' }) }
  }
  const deleteTechnician = async (id: string) => { try { await apiFetch(`/api/service/technicians/${id}`, { method: 'DELETE' }) } catch {} ; loadData() }

  const saveJobCard = async () => {
    if (savingService) return
    if (!jobCardForm.customerName.trim()) { toast({ variant: 'destructive', title: 'Customer name is required' }); return }
    if (!jobCardForm.productId) { toast({ variant: 'destructive', title: 'Select a saved service' }); return }
    setSavingService(true)
    try {
      if (editingJobCardId) {
        const original = jobCards.find(card => card.id === editingJobCardId)
        const changes = Object.fromEntries(Object.entries(jobCardForm).filter(([key, value]) => {
          if (['appointmentId', 'workOrderId'].includes(key)) return false
          const previous = (original as any)?.[key]
          if (key === 'scheduledStart' || key === 'scheduledEnd') return (previous ? new Date(previous).getTime() : 0) !== (value ? new Date(value).getTime() : 0)
          return (previous ?? '') !== value
        }))
        if (!Object.keys(changes).length) { setShowJobCardModal(false); return }
        const res = await apiFetch(`/api/service/job-cards/${editingJobCardId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) })
        if (!res.ok) throw new Error((await res.json()).error || 'Failed to save job card')
        setEditingJobCardId(null)
      } else {
        const res = await apiFetch('/api/service/job-cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(jobCardForm) })
        if (!res.ok) throw new Error((await res.json()).error || 'Failed to save job card')
      }
      setShowJobCardModal(false); setJobCardForm({ appointmentId: '', workOrderId: '', productId: '', technicianId: '', customerName: '', customerPhone: '', serviceTitle: '', serviceDescription: '', priority: 'normal', scheduledStart: '', scheduledEnd: '', laborCost: 0, partsCost: 0 }); loadData()
    } catch (e) { toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Failed to save job card' }) } finally { setSavingService(false) }
  }
  const updateJobCardStatus = async (id: string, status: string, completionNotes?: string) => {
    try {
      await apiFetch(`/api/service/job-cards/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, ...(completionNotes !== undefined ? { completionNotes } : {}) }) })
      await loadData()
    } catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to update job card' }) }
  }
  const editJobCard = (job: ServiceJobCard) => {
    const localDate = (value?: string | null) => { if (!value) return ''; const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
    setEditingJobCardId(job.id)
    setJobCardForm({ appointmentId: job.appointmentId || '', workOrderId: job.workOrderId || '', productId: job.productId || '', technicianId: job.technicianId || '', customerName: job.customerName, customerPhone: job.customerPhone || '', serviceTitle: job.serviceTitle, serviceDescription: job.serviceDescription || '', priority: job.priority, scheduledStart: localDate(job.scheduledStart), scheduledEnd: localDate(job.scheduledEnd), laborCost: job.laborCost, partsCost: job.partsCost })
    setShowJobCardModal(true)
  }
  const deleteJobCard = async (id: string) => { try { await apiFetch(`/api/service/job-cards/${id}`, { method: 'DELETE' }) } catch {} ; loadData() }

  const submitShare = async () => {
    if (!shareRecord || !shareTechnicianId) {
      toast({ variant: 'destructive', title: 'Select a technician to share with' })
      return
    }
    try {
      const response = await apiFetch(`/api/service/${shareRecord.type}/${shareRecord.id}/share-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetTechnicianId: shareTechnicianId }),
      })
      const request = await response.json()
      toast({ title: request.status === 'approved' ? 'Work shared' : 'Share request sent for creator approval' })
      setShareRecord(null)
      setShareTechnicianId('')
      loadData()
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to share this record' })
    }
  }

  const createFeedbackQr = async () => {
    if (creatingQr) return
    if (!feedbackLinkForm.productId) { toast({ variant: 'destructive', title: 'Select a saved service' }); return }
    setCreatingQr(true)
    try {
      const res = await apiFetch('/api/service/feedback-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(feedbackLinkForm) })
      if (!res.ok) throw new Error('Failed')
      const data = await res.json()
      const url = new URL(data.path, window.location.origin).href
      const qrDataUrl = await QRCode.toDataURL(url, { width: 512, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      setFeedbackQr({ ...data, url, qrDataUrl })
    } catch { toast({ variant: 'destructive', title: 'Failed to create feedback QR' }) } finally { setCreatingQr(false) }
  }

  const printFeedbackQr = () => {
    if (!feedbackQr) return
    const win = window.open('', '_blank', 'width=520,height=720')
    if (!win) { toast({ variant: 'destructive', title: 'Allow pop-ups to print the feedback QR.' }); return }
    win.document.write('<!doctype html><html><head><title>Customer Feedback QR</title><style>@page{margin:15mm}body{font-family:Arial,sans-serif;margin:0;padding:24px;text-align:center;color:#000}h1,p{overflow-wrap:anywhere}h1{font-size:26px}img{width:320px;max-width:100%;height:auto}button{padding:12px 24px}@media print{button{display:none}}</style></head><body><h1 id="brand"></h1><h2>Share your feedback</h2><p id="service"></p><img id="qr" alt="Customer feedback QR code"/><p>Scan to rate this service and send feedback.</p><button id="print">Print QR</button></body></html>')
    win.document.close()
    win.document.getElementById('brand')!.textContent = feedbackQr.businessName
    win.document.getElementById('service')!.textContent = feedbackQr.service.name
    win.document.getElementById('print')!.onclick = () => { win.focus(); win.print() }
    const qrImage = win.document.getElementById('qr') as HTMLImageElement
    qrImage.onload = () => { win.focus(); win.print() }
    qrImage.src = feedbackQr.qrDataUrl
  }
  const deleteFeedback = async (id: string) => { try { await apiFetch(`/api/service/feedback/${id}`, { method: 'DELETE' }) } catch {} ; loadData() }

  const deleteCarWash = async (id: string) => { try { await apiFetch(`/api/service/car-wash/${id}`, { method: 'DELETE' }) } catch (e) { console.error(e) } ; loadData() }
  const deleteGarage = async (id: string) => { try { await apiFetch(`/api/service/garage/${id}`, { method: 'DELETE' }) } catch (e) { console.error(e) } ; loadData() }

  const openEditCarWash = (r: CarWashRecord) => {
    setEditingCarWashId(r.id)
    setCarWashForm({ vehicle: r.customerName || '', serviceType: r.title || '', amount: r.estimatedCost || 0, attendantId: r.technicianId || '', notes: r.notes || '' })
    setShowCarWashModal(true)
  }

  const openEditGarage = (g: GarageRecord) => {
    setEditingGarageId(g.id)
    setGarageForm({ vehicle: g.customerName || '', service: g.title || '', cost: g.estimatedCost || 0, attendantId: g.technicianId || '', notes: g.notes || '' })
    setShowGarageModal(true)
  }

  const upcomingAppts = appointments.filter(a => a.status === 'scheduled' || a.status === 'confirmed').length
  const openWOs = workOrders.filter(w => w.status === 'open' || w.status === 'in_progress').length
  const activeContracts = contracts.filter(c => c.status === 'active').length

  const sectionLabels: Record<string, string> = {
    appointments: 'Appointments',
    'work-orders': 'Work Orders',
    contracts: 'Contracts',
    technicians: 'Technicians',
    'job-cards': 'Job Cards',
    feedback: 'Feedback & Ratings',
    'car-wash': 'Car Wash',
    garage: 'Garage Services',
  }
  const sectionDescription: Record<string, string> = {
    appointments: 'Manage scheduled service appointments and confirmations.',
    'work-orders': 'Track work orders, priorities, and status updates.',
    contracts: 'Manage service contracts, billing cycles, and renewals.',
    technicians: 'Manage technician profiles, skills, and assignments.',
    'job-cards': 'Track detailed job cards with time, parts, and quality control.',
    feedback: 'Customer ratings, reviews, and feedback management.',
    'car-wash': 'Record and manage car wash services.',
    garage: 'Record and manage garage services and repairs.',
  }
  const currentSectionLabel = sectionLabels[tab] || 'Appointments'
  const currentSectionDescription = sectionDescription[tab] || 'Manage scheduled service appointments and confirmations.'
  const serviceOptions = services.filter(s => s.isActive !== false)
  const serviceCategoryOptions = [...new Set([...serviceCategories.map(category => category.name), ...serviceOptions.map(service => service.serviceCategory || service.categoryName), 'Maintenance'].filter((category): category is string => Boolean(category)))].sort((a, b) => a.localeCompare(b))
  const currentTechnician = technicianOptions.find(technician => technician.isCurrentUser)
  const canShareWork = (section: 'work-orders' | 'job-cards') => ['View', 'Create', 'Edit', 'Assign', 'UpdateStatus'].some(action => can(action, section))

  const applyWorkOrderService = (id: string) => {
    const service = serviceOptions.find(item => String(item.id) === id)
    setWoForm(prev => ({ ...prev, productId: id, title: service?.product_name || prev.title, description: service?.description ?? '', serviceCategory: service?.serviceCategory || service?.categoryName || '', estimatedCost: Number(service?.unit_price ?? 0) }))
  }

  const applyAppointmentService = (id: string) => {
    const service = serviceOptions.find(item => String(item.id) === id)
    setApptForm(previous => ({ ...previous, productId: id, title: service?.product_name || previous.title, description: service?.description || '', price: Number(service?.unit_price ?? previous.price) }))
  }

  const openWalkIn = () => {
    const now = new Date()
    const localNow = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    setApptForm({ bookingType: 'walk_in', customerId: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', salonStylistId: '', salonAssistantId: '', salonChairId: '', branchId: '', title: '', description: '', scheduledDate: localNow.toISOString().slice(0, 10), scheduledTime: localNow.toISOString().slice(11, 16), endTime: '', duration: '', price: 0, notes: '' })
    setShowApptModal(true)
  }

  const applyJobCardService = (id: string) => {
    const service = serviceOptions.find(item => String(item.id) === id)
    setJobCardForm(prev => ({ ...prev, productId: id, serviceTitle: service?.product_name || prev.serviceTitle, serviceDescription: service?.description ?? '', laborCost: Number(service?.unit_price ?? 0) }))
  }

  const applyTechnicianEmployee = (employeeId: string) => {
    const employee = employeeOptions.find(option => option.id === employeeId)
    if (!employee) return
    setTechForm(previous => ({ ...previous, employeeId, name: employee.name, email: employee.email || '', phone: employee.phone || '', role: employee.role || previous.role, hireDate: employee.hireDate ? new Date(employee.hireDate).toISOString().slice(0, 10) : previous.hireDate }))
  }

  const storeCurrentTechnician = (technician: { id: string; name: string; userId?: string | null; isCurrentUser?: boolean }) => {
    setTechnicianOptions(previous => {
      const nextTechnician = { ...technician, isCurrentUser: true }
      const normalized = previous.map(option => ({ ...option, isCurrentUser: false }))
      const index = normalized.findIndex(option => option.id === technician.id)
      if (index >= 0) {
        normalized[index] = { ...normalized[index], ...nextTechnician }
        return normalized.sort((a, b) => a.name.localeCompare(b.name))
      }
      return [...normalized, nextTechnician].sort((a, b) => a.name.localeCompare(b.name))
    })
  }

  const ensureCurrentTechnician = async () => {
    if (currentTechnician) return currentTechnician
    try {
      const response = await apiFetch('/api/service/current-technician', { method: 'POST' })
      const technician = await response.json()
      storeCurrentTechnician(technician)
      return technician as { id: string; name: string; userId?: string | null; isCurrentUser?: boolean }
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to identify the signed-in technician' })
      return null
    }
  }

  useEffect(() => {
    if (!currentTechnician) return
    if (showWOModal && !woForm.technicianId && currentTechnician.userId) {
      setWoForm(previous => ({ ...previous, technicianId: currentTechnician.userId || '' }))
    }
    if (showJobCardModal && !jobCardForm.technicianId) {
      setJobCardForm(previous => ({ ...previous, technicianId: currentTechnician.id }))
    }
  }, [currentTechnician, showWOModal, showJobCardModal, woForm.technicianId, jobCardForm.technicianId])

  const openWorkOrderForm = async () => {
    const technician = await ensureCurrentTechnician()
    setWoForm({ orderNo: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: technician?.userId || '', title: '', description: '', priority: 'normal', serviceCategory: '', estimatedCost: 0 })
    setShowWOModal(true)
  }

  const openJobCardForm = async () => {
    setEditingJobCardId(null)
    const technician = await ensureCurrentTechnician()
    setJobCardForm({ appointmentId: '', workOrderId: '', productId: '', technicianId: technician?.id || '', customerName: '', customerPhone: '', serviceTitle: '', serviceDescription: '', priority: 'normal', scheduledStart: '', scheduledEnd: '', laborCost: 0, partsCost: 0 })
    setShowJobCardModal(true)
  }

  const decideShareRequest = async (requestId: string, decision: 'approve' | 'reject') => {
    try {
      await apiFetch('/api/service/' + tab + '/share-requests/' + requestId + '/' + decision, { method: 'POST' })
      toast({ title: decision === 'approve' ? 'Share request approved' : 'Share request rejected' })
      loadData()
    } catch (error) {
      toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to update share request' })
    }
  }
  if (!canOpen) return <div role="alert" className="p-6">You do not have permission to access this service section.</div>

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2"><Wrench className="h-7 w-7" /> Service Business</h1>
            <p className="text-sm text-muted-foreground">{currentSectionLabel}</p>
          </div>
          <div className="rounded-xl border border-muted/50 bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            {currentSectionDescription}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        {tab === 'appointments' && can('View') && <Card><CardContent className="pt-6"><div className="text-2xl font-bold">{upcomingAppts}</div><p className="text-xs text-muted-foreground">Upcoming Appts</p></CardContent></Card>}
        {tab === 'work-orders' && can('View') && <Card><CardContent className="pt-6"><div className="text-2xl font-bold">{openWOs}</div><p className="text-xs text-muted-foreground">Open Work Orders</p></CardContent></Card>}
        {tab === 'contracts' && can('View') && <Card><CardContent className="pt-6"><div className="text-2xl font-bold">{activeContracts}</div><p className="text-xs text-muted-foreground">Active Contracts</p></CardContent></Card>}
        {tab === 'feedback' && can('View') && <Card><CardContent className="pt-6"><div className="text-2xl font-bold">{feedback.length > 0 ? (feedback.reduce((s, f) => s + f.rating, 0) / feedback.length).toFixed(1) : '0.0'}<Star className="inline h-4 w-4 ml-1 text-yellow-400" /></div><p className="text-xs text-muted-foreground">Avg Rating ({feedback.length})</p></CardContent></Card>}
      </div>

      {tab === 'appointments' && (
        <div className="space-y-4">
          {can('Create', 'appointments') && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => { setApptForm({ bookingType: 'appointment', customerId: '', customerName: '', customerPhone: '', customerEmail: '', productId: '', technicianId: '', salonStylistId: '', salonAssistantId: '', salonChairId: '', branchId: '', title: '', description: '', scheduledDate: '', scheduledTime: '', endTime: '', duration: '', price: 0, notes: '' }); setShowApptModal(true) }}><Plus className="mr-1 h-4 w-4" /> New Appointment</Button>{canAccessFeature('salon_spa') && <Button onClick={openWalkIn}><Plus className="mr-1 h-4 w-4" /> Walk-in Service</Button>}</div>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[780px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Date</th><th className="p-2 text-left">Time</th><th className="p-2 text-left">Customer</th><th className="p-2 text-left">Service</th>{(!canAccessFeature('salon_spa') || hasPermission('canViewSalonStylist') || hasPermission('canAssignSalonStylist')) && <th className="p-2 text-left">{canAccessFeature('salon_spa') ? 'Stylist / barber' : 'Technician'}</th>}{canAccessFeature('salon_spa') && (hasPermission('canViewSalonAssistant') || hasPermission('canAssignSalonAssistant')) && <th className="p-2 text-left">Salon assistant</th>}{canAccessFeature('salon.chair_scheduling') && (hasPermission('canViewSalonChair') || hasPermission('canAssignSalonChair')) && <th className="p-2 text-left">Chair</th>}<th className="p-2 text-right">Price</th><th className="p-2 text-left">Status</th><th></th></tr></thead>
              <tbody>
                {appointments.length === 0 && <tr className="border-t"><td colSpan={7 + ((!canAccessFeature('salon_spa') || hasPermission('canViewSalonStylist') || hasPermission('canAssignSalonStylist')) ? 1 : 0) + ((canAccessFeature('salon_spa') && (hasPermission('canViewSalonAssistant') || hasPermission('canAssignSalonAssistant'))) ? 1 : 0) + ((canAccessFeature('salon.chair_scheduling') && (hasPermission('canViewSalonChair') || hasPermission('canAssignSalonChair'))) ? 1 : 0)} className="p-8 text-center text-muted-foreground">No appointments yet</td></tr>}
                {appointments.map(a => (
                  <tr key={a.id} className="border-t">
                    <td className="p-2">{new Date(a.scheduledDate).toLocaleDateString()}</td>
                    <td className="p-2">{a.scheduledTime}{a.endTime ? `-${a.endTime}` : ''}</td>
                    <td className="p-2">{a.customerName}{a.bookingType === 'walk_in' && <Badge variant="secondary" className="ml-2">Walk-in</Badge>}<div className="text-xs text-muted-foreground">{a.customerPhone}</div></td>
                    <td className="p-2">{a.title}</td>
                    {(!canAccessFeature('salon_spa') || hasPermission('canViewSalonStylist') || hasPermission('canAssignSalonStylist')) && <td className="p-2">{a.salonStylist?.name || (a.technician ? `${a.technician.fname} ${a.technician.lname}` : 'Unassigned')}</td>}
                    {canAccessFeature('salon_spa') && (hasPermission('canViewSalonAssistant') || hasPermission('canAssignSalonAssistant')) && <td className="p-2">{a.salonAssistant?.name || '—'}</td>}
                    {canAccessFeature('salon.chair_scheduling') && (hasPermission('canViewSalonChair') || hasPermission('canAssignSalonChair')) && <td className="p-2">{a.salonChair?.name || salonChairs.find(chair => chair.id === a.salonChairId)?.name || '—'}</td>}
                    <td className="p-2 text-right">{a.status === 'completed' ? (a.actualPrice || a.price).toFixed(0) : a.price.toFixed(0)}</td>
                    <td className="p-2"><Badge className={statusColors[a.status]}>{a.status}</Badge>{appointmentInvoices[a.id] && <div className="mt-1 text-xs text-muted-foreground">{appointmentInvoices[a.id].receiptNo} · Due {formatCurrency(Number(appointmentInvoices[a.id].balance || 0))}</div>}</td>
                    <td className="p-2 text-right">{((canCreateServiceInvoice && a.status === 'completed' && a.product?.itemType === 'service' && !appointmentInvoices[a.id]) || (a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'no_show' && ((canAccessFeature('salon_spa') && (hasPermission('canAssignSalonStylist') || hasPermission('canAssignSalonAssistant'))) || (canAccessFeature('salon.chair_scheduling') && hasPermission('canAssignSalonChair')))) || (can('UpdateStatus', 'appointments') && a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'no_show') || (can('Delete', 'appointments') && a.status !== 'completed')) && <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for ${a.customerName}'s appointment`} title="Appointment actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>{canCreateServiceInvoice && a.status === 'completed' && a.product?.itemType === 'service' && !appointmentInvoices[a.id] && <DropdownMenuItem onClick={() => { setInvoiceAppointment(a); setInvoiceCustomerId(a.customerId || '') }}>Create customer invoice</DropdownMenuItem>}{a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'no_show' && ((canAccessFeature('salon_spa') && (hasPermission('canAssignSalonStylist') || hasPermission('canAssignSalonAssistant'))) || (canAccessFeature('salon.chair_scheduling') && hasPermission('canAssignSalonChair')))&& <DropdownMenuItem onClick={() => openSalonAssignment(a)}>Assign team / chair</DropdownMenuItem>}{a.status === 'scheduled' && can('UpdateStatus', 'appointments') && <DropdownMenuItem onClick={() => updateApptStatus(a.id, 'confirmed')}>Confirm</DropdownMenuItem>}{a.status === 'confirmed' && can('UpdateStatus', 'appointments') && <DropdownMenuItem onClick={() => updateApptStatus(a.id, 'in_progress')}>Start service</DropdownMenuItem>}{a.status === 'in_progress' && can('UpdateStatus', 'appointments') && <DropdownMenuItem onClick={() => updateApptStatus(a.id, 'completed')}>Complete</DropdownMenuItem>}{(a.status === 'scheduled' || a.status === 'confirmed') && can('UpdateStatus', 'appointments') && <DropdownMenuItem onClick={() => updateApptStatus(a.id, 'no_show')}>Mark no-show</DropdownMenuItem>}{a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'no_show' && can('UpdateStatus', 'appointments') && <DropdownMenuItem onClick={() => updateApptStatus(a.id, 'cancelled')}>Cancel appointment</DropdownMenuItem>}{a.status !== 'completed' && can('Delete', 'appointments') && <DropdownMenuItem onClick={() => deleteAppt(a.id)}>Delete appointment</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Dialog open={Boolean(invoiceAppointment)} onOpenChange={open => { if (!open && !creatingAppointmentInvoice) setInvoiceAppointment(null) }}>
            <DialogContent>
              <DialogHeader><DialogTitle>Create service invoice</DialogTitle><DialogDescription>This creates a standard customer receivable. The customer can pay later from their Receivables profile.</DialogDescription></DialogHeader>
              {invoiceAppointment && <div className="space-y-3">
                <div className="rounded-md border border-border p-3 text-sm"><strong>{invoiceAppointment.customerName}</strong><div className="text-muted-foreground">{invoiceAppointment.title} · {formatCurrency(Number(invoiceAppointment.actualPrice || invoiceAppointment.price || 0))}</div></div>
                {!invoiceAppointment.customerId && <label className="grid gap-1 text-sm font-medium">Customer<select className="h-10 rounded-md border border-input bg-background px-3" value={invoiceCustomerId} onChange={event => setInvoiceCustomerId(event.target.value)}><option value="">Select customer</option>{billingCustomers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>}
                {!billingCustomers.length && !invoiceAppointment.customerId && <p className="text-sm text-muted-foreground">No customer list is available. Ask an administrator for customer-view access or link this appointment to a customer first.</p>}
              </div>}
              <DialogFooter><Button variant="outline" onClick={() => setInvoiceAppointment(null)} disabled={creatingAppointmentInvoice}>Cancel</Button><Button onClick={() => void createAppointmentInvoice()} disabled={creatingAppointmentInvoice || (!invoiceAppointment?.customerId && !invoiceCustomerId)}>{creatingAppointmentInvoice ? 'Creating…' : 'Create invoice'}</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {tab === 'work-orders' && (
        <div className="space-y-4">
          {can('Create', 'work-orders') && <Button onClick={openWorkOrderForm}><Plus className="mr-1 h-4 w-4" /> New Work Order</Button>}
          {shareRequests.length > 0 && <div className="rounded-md border bg-muted/30 p-3 text-sm">
            <div className="mb-2 font-medium">Share approvals</div>
            <div className="space-y-2">
              {shareRequests.map(request => <div key={request.id} className="flex flex-col gap-2 rounded-md bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-medium">{request.recordLabel}</div>
                  <div className="text-xs text-muted-foreground">{request.requesterName} wants to share with {request.targetName}</div>
                </div>
                {request.canApprove ? <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => decideShareRequest(request.id, 'approve')}>Approve</Button>
                  <Button size="sm" variant="ghost" onClick={() => decideShareRequest(request.id, 'reject')}>Reject</Button>
                </div> : <Badge variant="secondary">Waiting for creator approval</Badge>}
              </div>)}
            </div>
          </div>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[800px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Order No</th><th className="p-2 text-left">Customer</th><th className="p-2 text-left">Title</th><th className="p-2 text-left">Category</th><th className="p-2 text-left">Tech</th><th className="p-2 text-left">Priority</th><th className="p-2 text-right">Est. Cost</th><th className="p-2 text-left">Status</th><th></th></tr></thead>
              <tbody>
                {workOrders.length === 0 && <tr className="border-t"><td colSpan={9} className="p-8 text-center text-muted-foreground">No work orders yet</td></tr>}
                {workOrders.map(w => (
                  <tr key={w.id} className="border-t">
                    <td className="p-2 font-medium">{w.orderNo}</td>
                    <td className="p-2">{w.customerName}</td>
                    <td className="p-2"><div className="font-medium">{w.product?.name || w.title}</div>{w.title !== w.product?.name && <div className="text-xs text-muted-foreground">{w.title}</div>}</td>
                    <td className="p-2">{w.serviceCategory || '-'}</td>
                    <td className="p-2">{w.technician ? `${w.technician.fname} ${w.technician.lname}` : '-'}</td>
                    <td className="p-2"><Badge variant={w.priority === 'urgent' ? 'destructive' : 'secondary'}>{w.priority}</Badge></td>
                    <td className="p-2 text-right">{w.estimatedCost.toFixed(0)}</td>
                    <td className="p-2"><Badge className={statusColors[w.status]}>{w.status}</Badge>{workOrderInvoices[w.id] && <div className="mt-1 text-xs text-muted-foreground">{workOrderInvoices[w.id].receiptNo} · Due {formatCurrency(Number(workOrderInvoices[w.id].balance || 0))}</div>}</td>
                    <td className="p-2 text-right">
                      {(w.status === 'open' && can('UpdateStatus', 'work-orders')) || (w.status === 'in_progress' && can('UpdateStatus', 'work-orders')) || (canCreateServiceInvoice && w.status === 'completed' && w.product?.itemType === 'service' && !workOrderInvoices[w.id]) || canShareWork('work-orders') || can('Delete', 'work-orders') ? <DropdownMenu><DropdownMenuTrigger aria-label={`Actions for work order ${w.orderNo}`} title="Work order actions"><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger><DropdownMenuContent>
                        {canCreateServiceInvoice && w.status === 'completed' && w.product?.itemType === 'service' && !workOrderInvoices[w.id] && <DropdownMenuItem onClick={() => { setInvoiceWorkOrder(w); setInvoiceWorkOrderCustomerId(w.customerId || ''); setInvoiceWorkOrderAmount(String(Number(w.actualCost || w.estimatedCost || 0))) }}>Create customer invoice</DropdownMenuItem>}
                        {w.status === 'open' && can('UpdateStatus', 'work-orders') && <DropdownMenuItem onClick={() => updateWOStatus(w.id, 'in_progress')}>Start work</DropdownMenuItem>}
                        {w.status === 'in_progress' && can('UpdateStatus', 'work-orders') && <DropdownMenuItem onClick={() => updateWOStatus(w.id, 'completed')}>Complete work</DropdownMenuItem>}
                        {canShareWork('work-orders') && <DropdownMenuItem onClick={() => { setShareRecord({ type: 'work-orders', id: w.id, label: w.orderNo }); setShareTechnicianId('') }}>Share work order</DropdownMenuItem>}
                        {can('Delete', 'work-orders') && <DropdownMenuItem className="text-destructive" onClick={() => deleteWO(w.id)}>Delete work order</DropdownMenuItem>}
                      </DropdownMenuContent></DropdownMenu> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Dialog open={Boolean(invoiceWorkOrder)} onOpenChange={open => { if (!open && !creatingAppointmentInvoice) setInvoiceWorkOrder(null) }}>
            <DialogContent>
              <DialogHeader><DialogTitle>Create work-order invoice</DialogTitle><DialogDescription>This posts the completed service to the shared customer receivables ledger. Payments and receipts are handled from the customer profile.</DialogDescription></DialogHeader>
              {invoiceWorkOrder && <div className="space-y-3">
                <div className="rounded-md border border-border p-3 text-sm"><strong>{invoiceWorkOrder.customerName}</strong><div className="text-muted-foreground">{invoiceWorkOrder.orderNo} · {invoiceWorkOrder.product?.name || invoiceWorkOrder.title}</div></div>
                {!invoiceWorkOrder.customerId && <label className="grid gap-1 text-sm font-medium">Customer<select className="h-10 rounded-md border border-input bg-background px-3" value={invoiceWorkOrderCustomerId} onChange={event => setInvoiceWorkOrderCustomerId(event.target.value)}><option value="">Select customer</option>{billingCustomers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>}
                <label className="grid gap-1 text-sm font-medium">Invoice amount<Input type="number" min="0.01" step="0.01" value={invoiceWorkOrderAmount} onChange={event => setInvoiceWorkOrderAmount(event.target.value)} /></label>
                {!billingCustomers.length && !invoiceWorkOrder.customerId && <p className="text-sm text-muted-foreground">No customer list is available. Ask an administrator for customer-view access or link this work order to a customer first.</p>}
              </div>}
              <DialogFooter><Button variant="outline" onClick={() => setInvoiceWorkOrder(null)} disabled={creatingAppointmentInvoice}>Cancel</Button><Button onClick={() => void createWorkOrderInvoice()} disabled={creatingAppointmentInvoice || (!invoiceWorkOrder?.customerId && !invoiceWorkOrderCustomerId) || !(Number(invoiceWorkOrderAmount) > 0)}>{creatingAppointmentInvoice ? 'Creating…' : 'Create invoice'}</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {tab === 'contracts' && (
        <div className="space-y-4">
          {can('Create', 'contracts') && <Button onClick={() => setShowContractModal(true)}><Plus className="mr-1 h-4 w-4" /> New Contract</Button>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[800px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Contract No</th><th className="p-2 text-left">Customer</th><th className="p-2 text-left">Title</th><th className="p-2 text-left">Category</th><th className="p-2 text-right">Value</th><th className="p-2 text-left">Billing</th><th className="p-2 text-left">Auto-Renew</th><th className="p-2 text-left">Status</th><th></th></tr></thead>
              <tbody>
                {contracts.length === 0 && <tr className="border-t"><td colSpan={9} className="p-8 text-center text-muted-foreground">No contracts yet</td></tr>}
                {contracts.map(c => (
                  (() => {
                    const period = contractPeriodKey(c)
                    const invoice = contractInvoices[`${c.id}|${period}`]
                    const due = c.status === 'active' && period && new Date(`${period}T00:00:00`).getTime() <= new Date(new Date().toDateString()).getTime()
                    return <tr key={c.id} className="border-t">
                    <td className="p-2 font-medium">{c.contractNo}</td>
                    <td className="p-2">{c.customer.name}</td>
                    <td className="p-2">{c.title}</td>
                    <td className="p-2">{c.serviceCategory || '-'}</td>
                    <td className="p-2 text-right">{c.value.toFixed(0)}{c.discountPercent > 0 ? <span className="text-xs text-green-600"> (-{c.discountPercent}%)</span> : ''}</td>
                    <td className="p-2">{c.billingCycle}{period && <div className="text-xs text-muted-foreground">Next: {period}</div>}</td>
                    <td className="p-2">{c.autoRenew ? <Badge className="bg-green-100 text-green-700">Yes</Badge> : '-'}</td>
                    <td className="p-2"><Badge className={statusColors[c.status]}>{c.status}</Badge>{invoice && <div className="mt-1 text-xs text-muted-foreground">{invoice.receiptNo} · Due {formatCurrency(Number(invoice.balance || 0))}</div>}</td>
                    <td className="p-2">{canCreateServiceInvoice && due && !invoice && <Button size="sm" variant="outline" onClick={() => { setInvoiceContract(c); setInvoiceContractProductId('') }}>Invoice due period</Button>}{can('Delete', 'contracts') && <Button variant="ghost" size="sm" className="text-red-500" onClick={() => deleteContract(c.id)}><Trash2 className="h-3 w-3" /></Button>}</td>
                  </tr>
                  })()
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={Boolean(invoiceContract)} onOpenChange={open => { if (!open && !creatingAppointmentInvoice) { setInvoiceContract(null); setInvoiceContractProductId('') } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create contract invoice</DialogTitle><DialogDescription>This bills the due period using the contract value and posts a normal customer receivable. The billing period advances only after the invoice is saved.</DialogDescription></DialogHeader>
          {invoiceContract && <div className="space-y-3">
            <div className="rounded-md border p-3 text-sm"><strong>{invoiceContract.customer.name}</strong><div>{invoiceContract.contractNo} · {invoiceContract.title}</div><div className="text-muted-foreground">Period {contractPeriodKey(invoiceContract)} · {formatCurrency(Number(invoiceContract.value) * (1 - Number(invoiceContract.discountPercent || 0) / 100))}</div></div>
            <label className="grid gap-1 text-sm font-medium">Service item<select className="h-10 rounded-md border border-input bg-background px-3" value={invoiceContractProductId} onChange={event => setInvoiceContractProductId(event.target.value)}><option value="">Select a service item</option>{services.map(service => <option key={service.id} value={service.id}>{service.product_name}</option>)}</select></label>
            {!services.length && <p className="text-sm text-muted-foreground">No service items are available. Add an active service item in the Service catalog first.</p>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setInvoiceContract(null)} disabled={creatingAppointmentInvoice}>Cancel</Button><Button onClick={() => void createContractInvoice()} disabled={creatingAppointmentInvoice || !invoiceContractProductId}>{creatingAppointmentInvoice ? 'Creating…' : 'Create invoice'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {tab === 'technicians' && (
        <div className="space-y-4">
          {can('Create', 'technicians') && <Button onClick={() => { setEditingTechId(null); setTechForm({ employeeId: '', name: '', email: '', phone: '', role: 'technician', skills: '', specializations: '', hourlyRate: 0, availability: 'full_time', hireDate: '', notes: '' }); setShowTechModal(true) }}><Plus className="mr-1 h-4 w-4" /> Add Technician</Button>}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {technicians.length === 0 && <div className="col-span-full text-center text-muted-foreground py-8">No technicians yet. Add your first technician to get started.</div>}
            {technicians.map(tech => (
              <Card key={tech.id}>
                <CardContent className="pt-6">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold">{tech.name.charAt(0).toUpperCase()}</div>
                      <div>
                        <p className="font-medium">{tech.name}</p>
                        <p className="text-xs text-muted-foreground capitalize">{tech.role}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {tech.rating > 0 && <span className="flex items-center gap-0.5 text-sm font-medium"><Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />{tech.rating.toFixed(1)}</span>}
                    </div>
                  </div>
                  <div className="mt-4 space-y-2 text-sm">
                    {tech.phone && <p className="text-muted-foreground">{tech.phone}</p>}
                    {tech.email && <p className="text-muted-foreground">{tech.email}</p>}
                    {tech.skills.length > 0 && <div className="flex flex-wrap gap-1">{tech.skills.map(s => <Badge key={s} variant="secondary" className="text-xs">{s}</Badge>)}</div>}
                    {tech.specializations.length > 0 && <div className="flex flex-wrap gap-1">{tech.specializations.map(s => <Badge key={s} className="bg-purple-100 text-purple-700 text-xs">{s}</Badge>)}</div>}
                    <div className="flex items-center justify-between pt-2">
                      <Badge className={tech.availability === 'full_time' ? 'bg-green-100 text-green-700' : tech.availability === 'part_time' ? 'bg-blue-100 text-blue-700' : tech.availability === 'on_call' ? 'bg-yellow-100 text-yellow-700' : 'bg-gray-100 text-gray-600'}>{tech.availability.replace('_', ' ')}</Badge>
                      <span className="text-xs text-muted-foreground">{tech.completedJobs}/{tech.totalJobs} jobs</span>
                    </div>
                    <div className="text-xs text-muted-foreground">Rate: {tech.hourlyRate.toFixed(0)}/hr</div>
                  </div>
                  <div className="mt-4 flex gap-2">
                    {can('Edit', 'technicians') && <Button size="sm" variant="outline" onClick={() => { setEditingTechId(tech.id); setTechForm({ employeeId: '', name: tech.name, email: tech.email || '', phone: tech.phone || '', role: tech.role, skills: tech.skills.join(', '), specializations: tech.specializations.join(', '), hourlyRate: tech.hourlyRate, availability: tech.availability, hireDate: tech.hireDate ? new Date(tech.hireDate).toISOString().split('T')[0] : '', notes: tech.notes || '' }); setShowTechModal(true) }}><Edit className="h-3 w-3 mr-1" /> Edit</Button>}
                    {can('Delete', 'technicians') && <Button size="sm" variant="ghost" className="text-red-500" onClick={() => deleteTechnician(tech.id)}><Trash2 className="h-3 w-3" /></Button>}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {tab === 'job-cards' && (
        <div className="space-y-4">
          {can('Create', 'job-cards') && <Button onClick={openJobCardForm}><Plus className="mr-1 h-4 w-4" /> New Job Card</Button>}
          {shareRequests.length > 0 && <div className="rounded-md border bg-muted/30 p-3 text-sm">
            <div className="mb-2 font-medium">Share approvals</div>
            <div className="space-y-2">
              {shareRequests.map(request => <div key={request.id} className="flex flex-col gap-2 rounded-md bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-medium">{request.recordLabel}</div>
                  <div className="text-xs text-muted-foreground">{request.requesterName} wants to share with {request.targetName}</div>
                </div>
                {request.canApprove ? <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => decideShareRequest(request.id, 'approve')}>Approve</Button>
                  <Button size="sm" variant="ghost" onClick={() => decideShareRequest(request.id, 'reject')}>Reject</Button>
                </div> : <Badge variant="secondary">Waiting for creator approval</Badge>}
              </div>)}
            </div>
          </div>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[800px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Card No</th><th className="p-2 text-left">Customer</th><th className="p-2 text-left">Service</th><th className="p-2 text-left">Technician</th><th className="p-2 text-right">Total Cost</th><th className="p-2 text-left">Priority</th><th className="p-2 text-left">Status</th><th></th></tr></thead>
              <tbody>
                {jobCards.length === 0 && <tr className="border-t"><td colSpan={8} className="p-8 text-center text-muted-foreground">No job cards yet</td></tr>}
                {jobCards.map(jc => (
                  <tr key={jc.id} className="border-t">
                    <td className="p-2 font-medium"><button className="text-primary underline underline-offset-2 text-left" onClick={() => openJobDetails(jc)}>{jc.cardNo}</button>{jc.saleReceiptNo && <div className="text-xs text-muted-foreground">{jc.saleReceiptNo}<br />Cashier: {[jc.sale?.user?.fname, jc.sale?.user?.lname].filter(Boolean).join(' ') || '-'}</div>}</td>
                    <td className="p-2">{jc.customerName}</td>
                    <td className="p-2">{jc.serviceTitle}{jc.serviceSource !== 'manual' && jc.serviceSource && <div className="text-xs text-muted-foreground">{jc.serviceSource === 'included_service' ? 'Included free' : 'Paid service'} - {jc.soldProductName} x {jc.serviceQuantity}</div>}</td>
                    <td className="p-2">{jc.technician?.name || '-'}</td>
                    <td className="p-2 text-right">{jc.totalCost.toFixed(0)}</td>
                    <td className="p-2"><Badge variant={jc.priority === 'urgent' ? 'destructive' : 'secondary'}>{jc.priority}</Badge></td>
                    <td className="p-2"><Badge className={statusColors[jc.status]}>{jc.status}</Badge></td>
                    <td className="p-2 space-x-1">
                      {jc.status === 'pending' && can('UpdateStatus', 'job-cards') && <Button size="sm" variant="outline" onClick={() => updateJobCardStatus(jc.id, 'in_progress')}>Start</Button>}
                      {jc.status === 'in_progress' && can('UpdateStatus', 'job-cards') && <Button size="sm" variant="outline" onClick={() => jc.serviceSource !== 'manual' ? openJobDetails(jc) : updateJobCardStatus(jc.id, 'completed')}>Complete</Button>}
                      {can('Edit', 'job-cards') && <Button size="sm" variant="ghost" title="Edit job card" onClick={() => editJobCard(jc)}><Edit className="h-3 w-3" /></Button>}
                      {canShareWork('job-cards') && <Button size="sm" variant="ghost" title="Share job card" onClick={() => { setShareRecord({ type: 'job-cards', id: jc.id, label: jc.cardNo }); setShareTechnicianId('') }}><Share2 className="h-3 w-3" /></Button>}
                      {jc.serviceSource === 'manual' && jc.status !== 'completed' && can('Delete', 'job-cards') && <Button variant="ghost" size="sm" className="text-red-500" onClick={() => deleteJobCard(jc.id)}><Trash2 className="h-3 w-3" /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'feedback' && (
        <div className="space-y-4">
          {can('GenerateQR', 'feedback') && <Button onClick={() => { setFeedbackQr(null); setShowFeedbackModal(true) }}><QrCode className="mr-1 h-4 w-4" /> Generate Feedback QR</Button>}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {feedback.length === 0 && <div className="col-span-full text-center text-muted-foreground py-8">No feedback yet. Customer reviews will appear here.</div>}
            {feedback.map(fb => (
              <Card key={fb.id}>
                <CardContent className="pt-6">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-medium">{fb.customerName}</p>
                      <p className="text-xs text-muted-foreground">{new Date(fb.createdAt).toLocaleDateString()}</p>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map(n => <Star key={n} className={cn('h-4 w-4', n <= fb.rating ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300')} />)}
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div>Quality: <span className="font-medium">{fb.serviceQuality}/5</span></div>
                    <div>Timeliness: <span className="font-medium">{fb.timeliness}/5</span></div>
                    <div>Professional: <span className="font-medium">{fb.professionalism}/5</span></div>
                    <div>Value: <span className="font-medium">{fb.valueForMoney}/5</span></div>
                  </div>
                  {fb.comment && <p className="mt-3 text-sm text-muted-foreground italic">"{fb.comment}"</p>}
                  <div className="mt-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {fb.wouldRecommend ? <Badge className="bg-green-100 text-green-700"><ThumbsUp className="h-3 w-3 mr-1" /> Recommends</Badge> : <Badge variant="secondary">Does not recommend</Badge>}
                      {fb.product && <span className="text-xs text-muted-foreground">Service: {fb.product.name}</span>}
                    </div>
                    {can('Delete', 'feedback') && <Button size="sm" variant="ghost" className="text-red-500" onClick={() => deleteFeedback(fb.id)}><Trash2 className="h-3 w-3" /></Button>}
                  </div>
                  {fb.response && <div className="mt-3 rounded-md bg-muted p-2 text-xs"><span className="font-medium">Response:</span> {fb.response}</div>}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {tab === 'car-wash' && (
        <div className="space-y-4">
          {can('Create', 'car-wash') && <Button onClick={() => { setEditingCarWashId(null); setCarWashForm({ vehicle: '', serviceType: '', amount: 0, attendantId: '', notes: '' }); setShowCarWashModal(true) }}><Plus className="mr-1 h-4 w-4" /> New Car Wash</Button>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[500px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Date</th><th className="p-2 text-left">Vehicle</th><th className="p-2 text-left">Service Type</th><th className="p-2 text-right">Amount</th><th className="p-2 text-left">Attendant</th><th></th></tr></thead>
              <tbody>
                {carWashRecords.length === 0 && <tr className="border-t"><td colSpan={6} className="p-8 text-center text-muted-foreground">Car wash records will appear here once logged</td></tr>}
                {carWashRecords.map(r => (
                  <tr key={r.id} className="border-t">
                    <td className="p-2">{new Date(r.createdAt).toLocaleDateString()}</td>
                    <td className="p-2">{r.customerName}</td>
                    <td className="p-2">{r.title}</td>
                    <td className="p-2 text-right">{(r.estimatedCost || 0).toFixed(0)}</td>
                    <td className="p-2">{r.technicianId || '-'}</td>
                    <td className="p-2 space-x-1">
                      {can('Edit', 'car-wash') && <Button size="sm" variant="outline" onClick={() => openEditCarWash(r)}>Edit</Button>}
                      {can('Delete', 'car-wash') && <Button size="sm" variant="ghost" className="text-red-500" onClick={() => deleteCarWash(r.id)}>Delete</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'garage' && (
        <div className="space-y-4">
          {can('Create', 'garage') && <Button onClick={() => { setEditingGarageId(null); setGarageForm({ vehicle: '', service: '', cost: 0, attendantId: '', notes: '' }); setShowGarageModal(true) }}><Plus className="mr-1 h-4 w-4" /> New Garage Service</Button>}
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm min-w-[500px]">
              <thead className="bg-muted"><tr><th className="p-2 text-left">Date</th><th className="p-2 text-left">Vehicle</th><th className="p-2 text-left">Service</th><th className="p-2 text-right">Cost</th><th className="p-2 text-left">Status</th><th></th></tr></thead>
              <tbody>
                {garageRecords.length === 0 && <tr className="border-t"><td colSpan={6} className="p-8 text-center text-muted-foreground">Garage service records will appear here once logged</td></tr>}
                {garageRecords.map(g => (
                  <tr key={g.id} className="border-t">
                    <td className="p-2">{new Date(g.createdAt).toLocaleDateString()}</td>
                    <td className="p-2">{g.customerName}</td>
                    <td className="p-2">{g.title}</td>
                    <td className="p-2 text-right">{(g.estimatedCost || 0).toFixed(0)}</td>
                    <td className="p-2">{g.status || '-'}</td>
                    <td className="p-2 space-x-1">
                      {can('Edit', 'garage') && <Button size="sm" variant="outline" onClick={() => openEditGarage(g)}>Edit</Button>}
                      {can('Delete', 'garage') && <Button size="sm" variant="ghost" className="text-red-500" onClick={() => deleteGarage(g.id)}>Delete</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={showCarWashModal && can(editingCarWashId ? 'Edit' : 'Create', 'car-wash')} onOpenChange={setShowCarWashModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>Record Car Wash</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Vehicle</Label><Input value={carWashForm.vehicle} onChange={e => setCarWashForm({ ...carWashForm, vehicle: e.target.value })} placeholder="Plate or description" /></div>
            <div><Label>Service Type</Label><Input value={carWashForm.serviceType} onChange={e => setCarWashForm({ ...carWashForm, serviceType: e.target.value })} placeholder="Exterior, Full, Valet" /></div>
            <div><Label>Amount</Label><Input type="number" value={carWashForm.amount} onChange={e => setCarWashForm({ ...carWashForm, amount: +e.target.value })} /></div>
            <div><Label>Notes</Label><Input value={carWashForm.notes} onChange={e => setCarWashForm({ ...carWashForm, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={async () => {
            if (!carWashForm.vehicle.trim() || !carWashForm.serviceType.trim()) { toast({ variant: 'destructive', title: 'Vehicle and service type required' }); return }
            try {
              if (editingCarWashId) {
                await apiFetch(`/api/service/car-wash/${editingCarWashId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(carWashForm) })
                setEditingCarWashId(null)
              } else {
                await apiFetch('/api/service/car-wash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(carWashForm) })
              }
              setShowCarWashModal(false); setCarWashForm({ vehicle: '', serviceType: '', amount: 0, attendantId: '', notes: '' }); loadData()
            } catch { toast({ variant: 'destructive', title: 'Failed to record car wash' }) }
          }}>{editingCarWashId ? 'Update' : 'Create'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showGarageModal && can(editingGarageId ? 'Edit' : 'Create', 'garage')} onOpenChange={setShowGarageModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>Record Garage Service</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Vehicle</Label><Input value={garageForm.vehicle} onChange={e => setGarageForm({ ...garageForm, vehicle: e.target.value })} placeholder="Plate or description" /></div>
            <div><Label>Service</Label><Input value={garageForm.service} onChange={e => setGarageForm({ ...garageForm, service: e.target.value })} placeholder="Brake repair, Oil change" /></div>
            <div><Label>Cost</Label><Input type="number" value={garageForm.cost} onChange={e => setGarageForm({ ...garageForm, cost: +e.target.value })} /></div>
            <div><Label>Notes</Label><Input value={garageForm.notes} onChange={e => setGarageForm({ ...garageForm, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={async () => {
            if (!garageForm.vehicle.trim() || !garageForm.service.trim()) { toast({ variant: 'destructive', title: 'Vehicle and service required' }); return }
            try {
              if (editingGarageId) {
                await apiFetch(`/api/service/garage/${editingGarageId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(garageForm) })
                setEditingGarageId(null)
              } else {
                await apiFetch('/api/service/garage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(garageForm) })
              }
              setShowGarageModal(false); setGarageForm({ vehicle: '', service: '', cost: 0, attendantId: '', notes: '' }); loadData()
            } catch { toast({ variant: 'destructive', title: 'Failed to record garage service' }) }
          }}>{editingGarageId ? 'Update' : 'Create'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showApptModal && can('Create', 'appointments')} onOpenChange={setShowApptModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>{apptForm.bookingType === 'walk_in' ? 'Start Walk-in Service' : 'New Appointment'}</DialogTitle><DialogDescription>{apptForm.bookingType === 'walk_in' ? 'Record a customer who arrived without an appointment. The service starts now.' : 'Schedule a customer and assign the service team.'}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            {hasPermission('canViewCustomer') && <div><Label>Existing customer (optional)</Label><select value={apptForm.customerId || 'none'} onChange={event => {
              const selected = billingCustomers.find(customer => customer.id === event.target.value)
              setApptForm(previous => ({ ...previous, customerId: selected?.id || '', customerName: selected?.name || previous.customerName, customerPhone: selected?.phone || previous.customerPhone, customerEmail: selected?.email || previous.customerEmail }))
            }} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="none">Enter a new or walk-in customer</option>{billingCustomers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}</select>{!billingCustomers.length && <p className="mt-1 text-xs text-muted-foreground">No customer records are available; you can still enter walk-in details below.</p>}</div>}
            <div><Label>Customer Name {apptForm.bookingType === 'walk_in' ? '(optional)' : ''}</Label><Input value={apptForm.customerName} onChange={e => setApptForm({ ...apptForm, customerName: e.target.value })} placeholder={apptForm.bookingType === 'walk_in' ? 'Walk-in customer' : 'Customer name'} /></div>
            {apptForm.bookingType !== 'walk_in' && <div className="grid grid-cols-2 gap-3">
              <div><Label>Phone</Label><Input value={apptForm.customerPhone} onChange={e => setApptForm({ ...apptForm, customerPhone: e.target.value })} /></div>
              <div><Label>Email</Label><Input value={apptForm.customerEmail} onChange={e => setApptForm({ ...apptForm, customerEmail: e.target.value })} /></div>
            </div>}
            {serviceOptions.length > 0 && <div><Label>Service menu</Label><Select value={apptForm.productId || 'none'} onValueChange={value => applyAppointmentService(value === 'none' ? '' : value)}><SelectTrigger><SelectValue placeholder="Choose service" /></SelectTrigger><SelectContent><SelectItem value="none">Enter a service manually</SelectItem>{serviceOptions.map(service => <SelectItem key={service.id} value={service.id}>{service.product_name} · {formatCurrency(Number(service.unit_price || 0))}</SelectItem>)}</SelectContent></Select></div>}
            {canAccessFeature('salon_spa') ? <>
              {hasPermission('canAssignSalonStylist') && <div><Label>Stylist / barber</Label><Select value={apptForm.salonStylistId || 'none'} onValueChange={value => setApptForm(previous => ({ ...previous, salonStylistId: value === 'none' ? '' : value }))}><SelectTrigger><SelectValue placeholder="Assign stylist or barber" /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{salonStylists.filter(person => !/(assistant|shampoo|wash|washer|massage)/i.test(person.role || '')).map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent></Select></div>}
              {hasPermission('canAssignSalonAssistant') && <div><Label>Salon assistant (optional)</Label><Select value={apptForm.salonAssistantId || 'none'} onValueChange={value => setApptForm(previous => ({ ...previous, salonAssistantId: value === 'none' ? '' : value }))}><SelectTrigger><SelectValue placeholder="Assign assistant" /></SelectTrigger><SelectContent><SelectItem value="none">No assistant assigned</SelectItem>{salonStylists.filter(person => /(assistant|shampoo|wash|washer|massage)/i.test(person.role || '')).map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent></Select>{salonStylists.filter(person => /(assistant|shampoo|wash|washer|massage)/i.test(person.role || '')).length === 0 && <p className="mt-1 text-xs text-muted-foreground">Create a Salon Assistant in Salon & Spa → Salon Team first.</p>}</div>}
            </> : <div><Label>Technician</Label>
              <Select disabled={!can('Assign')} value={apptForm.technicianId} onValueChange={v => setApptForm({ ...apptForm, technicianId: v })}>
                <SelectTrigger><SelectValue placeholder="Assign technician" /></SelectTrigger><SelectContent>
                  {technicianOptions.filter(tech => tech.userId).map(tech => <SelectItem key={tech.id} value={tech.userId!}>{tech.name}</SelectItem>)}
                </SelectContent>
              </Select>
             </div>}
            <div><Label>Service / Title</Label><Input value={apptForm.title} onChange={e => setApptForm({ ...apptForm, title: e.target.value })} placeholder="e.g. Haircut, Bridal Makeup" /></div>
            <div><Label>Service details</Label><Input value={apptForm.description} onChange={e => setApptForm({ ...apptForm, description: e.target.value })} /></div>
            {canAccessFeature('salon.chair_scheduling') && hasPermission('canAssignSalonChair') && salonChairs.length > 0 && <div><Label>Chair / station</Label>
              <Select value={apptForm.salonChairId || 'none'} onValueChange={value => {
                const chair = salonChairs.find(option => option.id === value)
                setApptForm({ ...apptForm, salonChairId: value === 'none' ? '' : value, branchId: chair?.branchId || '' })
              }}>
                <SelectTrigger><SelectValue placeholder="No chair assigned" /></SelectTrigger><SelectContent>
                  <SelectItem value="none">No chair assigned</SelectItem>
                  {salonChairs.map(chair => <SelectItem key={chair.id} value={chair.id}>{chair.name}{chair.code ? ` (${chair.code})` : ''}{chair.branch?.name ? ` - ${chair.branch.name}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>}
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Date</Label><Input type="date" value={apptForm.scheduledDate} onChange={e => setApptForm({ ...apptForm, scheduledDate: e.target.value })} /></div>
              <div><Label>Time</Label><Input type="time" value={apptForm.scheduledTime} onChange={e => setApptForm({ ...apptForm, scheduledTime: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>End Time</Label><Input type="time" value={apptForm.endTime} onChange={e => setApptForm({ ...apptForm, endTime: e.target.value })} /></div>
              <div><Label>Duration</Label><Input value={apptForm.duration} onChange={e => setApptForm({ ...apptForm, duration: e.target.value })} placeholder="1 hour" /></div>
            </div>
            <div><Label>Price</Label><Input type="number" value={apptForm.price} onChange={e => setApptForm({ ...apptForm, price: +e.target.value })} /></div>
            <div><Label>Notes</Label><Input value={apptForm.notes} onChange={e => setApptForm({ ...apptForm, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={createAppt}>{apptForm.bookingType === 'walk_in' ? 'Start Service' : 'Create Appointment'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(assignmentFor)} onOpenChange={open => { if (!open && !savingAssignment) setAssignmentFor(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Assign stylist and chair</DialogTitle><DialogDescription>{assignmentFor ? `${assignmentFor.customerName} · ${assignmentFor.title} · ${formatDisplayDate(assignmentFor.scheduledDate)}` : 'Update appointment staffing.'}</DialogDescription></DialogHeader>
          <div className="space-y-4">
            {canAccessFeature('salon_spa') && hasPermission('canAssignSalonStylist') && <div><Label>Stylist / barber</Label><Select value={assignmentDraft.salonStylistId} onValueChange={value => setAssignmentDraft(previous => ({ ...previous, salonStylistId: value }))}><SelectTrigger><SelectValue placeholder="Select stylist / barber" /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{salonStylists.filter(person => !/(assistant|shampoo|wash|washer|massage)/i.test(person.role || '')).map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent></Select></div>}
            {canAccessFeature('salon_spa') && hasPermission('canAssignSalonAssistant') && <div><Label>Salon assistant (optional)</Label><Select value={assignmentDraft.salonAssistantId} onValueChange={value => setAssignmentDraft(previous => ({ ...previous, salonAssistantId: value }))}><SelectTrigger><SelectValue placeholder="Select assistant" /></SelectTrigger><SelectContent><SelectItem value="none">No assistant assigned</SelectItem>{salonStylists.filter(person => /(assistant|shampoo|wash|washer|massage)/i.test(person.role || '')).map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent></Select></div>}
            {canAccessFeature('salon.chair_scheduling') && hasPermission('canAssignSalonChair') && <div><Label>Chair / station</Label><Select value={assignmentDraft.salonChairId} onValueChange={value => setAssignmentDraft(previous => ({ ...previous, salonChairId: value }))}><SelectTrigger><SelectValue placeholder="Select chair" /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{salonChairs.map(chair => <SelectItem key={chair.id} value={chair.id}>{chair.name}{chair.code ? ` (${chair.code})` : ''}{chair.branch?.name ? ` · ${chair.branch.name}` : ''}</SelectItem>)}</SelectContent></Select></div>}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setAssignmentFor(null)} disabled={savingAssignment}>Cancel</Button><Button onClick={() => void saveSalonAssignment()} disabled={savingAssignment}>{savingAssignment ? 'Saving…' : 'Save assignment'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showWOModal && can('Create', 'work-orders')} onOpenChange={setShowWOModal}>
        <DialogContent>
          <DialogHeader><DialogTitle>New Work Order</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Order No</Label><Input value={woForm.orderNo} onChange={e => setWoForm({ ...woForm, orderNo: e.target.value })} placeholder="Auto-generated if empty" /></div>
            <div><Label>Customer Name</Label><Input value={woForm.customerName} onChange={e => setWoForm({ ...woForm, customerName: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Phone</Label><Input value={woForm.customerPhone} onChange={e => setWoForm({ ...woForm, customerPhone: e.target.value })} /></div>
              <div><Label>Email</Label><Input value={woForm.customerEmail} onChange={e => setWoForm({ ...woForm, customerEmail: e.target.value })} /></div>
            </div>
            <div><Label>Service</Label>
              <Select value={woForm.productId} onValueChange={applyWorkOrderService}>
                <SelectTrigger><SelectValue placeholder="Select saved service" /></SelectTrigger><SelectContent>
                  {serviceOptions.map(service => <SelectItem key={String(service.id)} value={String(service.id)}>{service.product_name}{service.unit_price ? ` - ${Number(service.unit_price).toFixed(0)}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Title</Label><Input value={woForm.title} onChange={e => setWoForm({ ...woForm, title: e.target.value })} /></div>
            <div><Label>Description</Label><Input value={woForm.description} onChange={e => setWoForm({ ...woForm, description: e.target.value })} /></div>
            <div><Label>Service Category</Label>
              <Select value={woForm.serviceCategory} onValueChange={value => setWoForm({ ...woForm, serviceCategory: value })}>
                <SelectTrigger><SelectValue placeholder="Select service category" /></SelectTrigger><SelectContent>
                  {serviceCategoryOptions.map(category => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Technician</Label>
              <Select disabled={!can('Assign')} value={woForm.technicianId} onValueChange={v => setWoForm({ ...woForm, technicianId: v })}>
                <SelectTrigger><SelectValue placeholder="Assign technician" /></SelectTrigger><SelectContent>
                  {technicianOptions.filter(tech => tab === 'job-cards' || tech.userId).map(tech => <SelectItem key={tech.id} value={tab === 'job-cards' ? tech.id : tech.userId!}>{tech.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Priority</Label>
              <Select value={woForm.priority} onValueChange={v => setWoForm({ ...woForm, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                  <SelectItem value="low">Low</SelectItem><SelectItem value="normal">Normal</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="urgent">Urgent</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Estimated Cost</Label><Input type="number" value={woForm.estimatedCost} onChange={e => setWoForm({ ...woForm, estimatedCost: +e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={createWO} disabled={savingService || !woForm.productId}>{savingService ? 'Saving...' : 'Create Work Order'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showContractModal && can('Create', 'contracts')} onOpenChange={setShowContractModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Service Contract</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Contract No</Label><Input value={contractForm.contractNo} onChange={e => setContractForm({ ...contractForm, contractNo: e.target.value })} placeholder="Auto-generated if empty" /></div>
            <div><Label>Customer ID</Label><Input value={contractForm.customerId} onChange={e => setContractForm({ ...contractForm, customerId: e.target.value })} placeholder="Customer ID" /></div>
            <div><Label>Title</Label><Input value={contractForm.title} onChange={e => setContractForm({ ...contractForm, title: e.target.value })} /></div>
            <div><Label>Description</Label><Input value={contractForm.description} onChange={e => setContractForm({ ...contractForm, description: e.target.value })} /></div>
            <div><Label>Service Category</Label>
              <Select value={contractForm.serviceCategory} onValueChange={value => setContractForm({ ...contractForm, serviceCategory: value })}>
                <SelectTrigger><SelectValue placeholder="Select service category" /></SelectTrigger><SelectContent>
                  {serviceCategoryOptions.map(category => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Start Date</Label><Input type="date" value={contractForm.startDate} onChange={e => setContractForm({ ...contractForm, startDate: e.target.value })} /></div>
              <div><Label>End Date</Label><Input type="date" value={contractForm.endDate} onChange={e => setContractForm({ ...contractForm, endDate: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Renewal Date</Label><Input type="date" value={contractForm.renewalDate} onChange={e => setContractForm({ ...contractForm, renewalDate: e.target.value })} /></div>
              <div><Label>Discount %</Label><Input type="number" value={contractForm.discountPercent} onChange={e => setContractForm({ ...contractForm, discountPercent: +e.target.value })} /></div>
            </div>
            <div><Label>Value</Label><Input type="number" value={contractForm.value} onChange={e => setContractForm({ ...contractForm, value: +e.target.value })} /></div>
            <div><Label>Billing Cycle</Label>
              <Select value={contractForm.billingCycle} onValueChange={v => setContractForm({ ...contractForm, billingCycle: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                  <SelectItem value="one_time">One Time</SelectItem><SelectItem value="monthly">Monthly</SelectItem><SelectItem value="quarterly">Quarterly</SelectItem><SelectItem value="yearly">Yearly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="autoRenew" checked={contractForm.autoRenew} onChange={e => setContractForm({ ...contractForm, autoRenew: e.target.checked })} />
              <Label htmlFor="autoRenew">Auto-renew</Label>
            </div>
            <div><Label>Terms</Label><Input value={contractForm.terms} onChange={e => setContractForm({ ...contractForm, terms: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={createContract}>Create Contract</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showTechModal && can(editingTechId ? 'Edit' : 'Create', 'technicians')} onOpenChange={setShowTechModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editingTechId ? 'Edit Technician' : 'Add Technician'}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {!editingTechId && <div><Label>HR Employee</Label>
              <Select value={techForm.employeeId} onValueChange={applyTechnicianEmployee}>
                <SelectTrigger><SelectValue placeholder="Select employee to fill details" /></SelectTrigger><SelectContent>
                  {employeeOptions.map(employee => <SelectItem key={employee.id} value={employee.id}>{employee.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>}
            <div><Label>Name</Label><Input value={techForm.name} onChange={e => setTechForm({ ...techForm, name: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Phone</Label><Input value={techForm.phone} onChange={e => setTechForm({ ...techForm, phone: e.target.value })} /></div>
              <div><Label>Email</Label><Input value={techForm.email} onChange={e => setTechForm({ ...techForm, email: e.target.value })} /></div>
            </div>
            <div><Label>Role</Label>
              <Select value={techForm.role} onValueChange={v => setTechForm({ ...techForm, role: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                  <SelectItem value="technician">Technician</SelectItem><SelectItem value="specialist">Specialist</SelectItem><SelectItem value="senior_technician">Senior Technician</SelectItem><SelectItem value="supervisor">Supervisor</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Skills (comma-separated)</Label><Input value={techForm.skills} onChange={e => setTechForm({ ...techForm, skills: e.target.value })} placeholder="electrical, plumbing, HVAC" /></div>
            <div><Label>Specializations (comma-separated)</Label><Input value={techForm.specializations} onChange={e => setTechForm({ ...techForm, specializations: e.target.value })} placeholder="bridal makeup, color treatment" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Hourly Rate</Label><Input type="number" value={techForm.hourlyRate} onChange={e => setTechForm({ ...techForm, hourlyRate: +e.target.value })} /></div>
              <div><Label>Availability</Label>
                <Select value={techForm.availability} onValueChange={v => setTechForm({ ...techForm, availability: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                    <SelectItem value="full_time">Full Time</SelectItem><SelectItem value="part_time">Part Time</SelectItem><SelectItem value="on_call">On Call</SelectItem><SelectItem value="unavailable">Unavailable</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Hire Date</Label><Input type="date" value={techForm.hireDate} onChange={e => setTechForm({ ...techForm, hireDate: e.target.value })} /></div>
            <div><Label>Notes</Label><Input value={techForm.notes} onChange={e => setTechForm({ ...techForm, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={saveTechnician}>{editingTechId ? 'Update' : 'Add'} Technician</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedJob} onOpenChange={open => { if (!open) { setSelectedJobId(null); const next = new URLSearchParams(searchParams); next.delete('jobCardId'); setSearchParams(next, { replace: true }) } }}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-4xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{selectedJob?.cardNo}</DialogTitle><DialogDescription>{selectedJob?.customerName} - {selectedJob?.serviceTitle}</DialogDescription></DialogHeader>
          {selectedJob && <div className="space-y-4 min-w-0">
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
              {[
                ['Customer', selectedJob.customerName], ['Receipt', selectedJob.saleReceiptNo || '-'],
                ['Product / service', selectedJob.soldProductName || selectedJob.serviceTitle],
                ['Cashier', [selectedJob.sale?.user?.fname, selectedJob.sale?.user?.lname].filter(Boolean).join(' ') || '-'],
                ['Technician', selectedJob.technician?.name || 'Unassigned'], ['Status', selectedJob.status],
                ['Service type', selectedJob.serviceSource === 'included_service' ? 'Included free' : selectedJob.serviceSource === 'paid_service' ? 'Paid service' : 'Manual'],
                ['Quantity', selectedJob.serviceQuantity || 1], ['Costs', formatCurrency(selectedJob.totalCost)],
                ['Scheduled', selectedJob.scheduledStart ? formatDisplayDate(selectedJob.scheduledStart) : '-'],
              ].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium break-words">{value}</dd></div>)}
            </dl>
            <p className="whitespace-pre-wrap break-words text-sm">{selectedJob.serviceDescription}</p>
            {can('Assign', 'job-cards') && <label className="block text-sm">Assigned technician<select className="block mt-1 w-full rounded-md border bg-background p-2" value={selectedJob.technicianId || ''} onChange={async e => {
              try { await apiFetch(`/api/service/job-cards/${selectedJob.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ technicianId: e.target.value }) }); await loadData() }
              catch (error) { toast({ variant: 'destructive', title: error instanceof Error ? error.message : 'Unable to assign technician' }) }
            }}><option value="" disabled>Select technician</option>{technicianOptions.map(tech => <option key={tech.id} value={tech.id}>{tech.name}</option>)}</select></label>}
            <label className="block text-sm">Completion notes<textarea className="block mt-1 w-full rounded-md border bg-background p-2" rows={4} maxLength={4000} value={completionDraft} readOnly={!can('UpdateStatus', 'job-cards') || selectedJob.status === 'completed'} onChange={e => setCompletionDraft(e.target.value)} /></label>
            {can('UpdateStatus', 'job-cards') && <div className="flex flex-wrap gap-2">
              {selectedJob.status === 'pending' && <Button onClick={() => updateJobCardStatus(selectedJob.id, 'in_progress')}>Start job</Button>}
              {selectedJob.status === 'in_progress' && <Button disabled={!completionDraft.trim()} onClick={() => updateJobCardStatus(selectedJob.id, 'completed', completionDraft)}>Complete job</Button>}
              {!['completed', 'cancelled'].includes(selectedJob.status) && <Button variant="outline" onClick={() => updateJobCardStatus(selectedJob.id, 'cancelled')}>Cancel job</Button>}
            </div>}
          </div>}
        </DialogContent>
      </Dialog>

      <Dialog open={showJobCardModal && can(editingJobCardId ? 'Edit' : 'Create', 'job-cards')} onOpenChange={setShowJobCardModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editingJobCardId ? 'Edit Job Card' : 'New Job Card'}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Customer Name</Label><Input value={jobCardForm.customerName} onChange={e => setJobCardForm({ ...jobCardForm, customerName: e.target.value })} /></div>
            <div><Label>Customer Phone</Label><Input value={jobCardForm.customerPhone} onChange={e => setJobCardForm({ ...jobCardForm, customerPhone: e.target.value })} /></div>
            <div><Label>Service</Label>
              <Select value={jobCardForm.productId} onValueChange={applyJobCardService}>
                <SelectTrigger><SelectValue placeholder="Select saved service" /></SelectTrigger><SelectContent>
                  {serviceOptions.map(service => <SelectItem key={String(service.id)} value={String(service.id)}>{service.product_name}{service.unit_price ? ` - ${Number(service.unit_price).toFixed(0)}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Service Title</Label><Input value={jobCardForm.serviceTitle} onChange={e => setJobCardForm({ ...jobCardForm, serviceTitle: e.target.value })} /></div>
            <div><Label>Service Description</Label><Input value={jobCardForm.serviceDescription} onChange={e => setJobCardForm({ ...jobCardForm, serviceDescription: e.target.value })} /></div>
            <div><Label>Technician</Label>
              <Select disabled={!can('Assign')} value={jobCardForm.technicianId} onValueChange={v => setJobCardForm({ ...jobCardForm, technicianId: v })}>
                <SelectTrigger><SelectValue placeholder="Assign technician" /></SelectTrigger><SelectContent>
                  {technicianOptions.filter(tech => tab === 'job-cards' || tech.userId).map(tech => <SelectItem key={tech.id} value={tab === 'job-cards' ? tech.id : tech.userId!}>{tech.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Priority</Label>
              <Select value={jobCardForm.priority} onValueChange={v => setJobCardForm({ ...jobCardForm, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                  <SelectItem value="low">Low</SelectItem><SelectItem value="normal">Normal</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="urgent">Urgent</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Scheduled Start</Label><Input type="datetime-local" value={jobCardForm.scheduledStart} onChange={e => setJobCardForm({ ...jobCardForm, scheduledStart: e.target.value })} /></div>
              <div><Label>Scheduled End</Label><Input type="datetime-local" value={jobCardForm.scheduledEnd} onChange={e => setJobCardForm({ ...jobCardForm, scheduledEnd: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Labor Cost</Label><Input type="number" value={jobCardForm.laborCost} onChange={e => setJobCardForm({ ...jobCardForm, laborCost: +e.target.value })} /></div>
              <div><Label>Parts Cost</Label><Input type="number" value={jobCardForm.partsCost} onChange={e => setJobCardForm({ ...jobCardForm, partsCost: +e.target.value })} /></div>
            </div>
          </div>
          <DialogFooter><Button onClick={saveJobCard} disabled={savingService || !jobCardForm.productId}>{savingService ? 'Saving...' : editingJobCardId ? 'Update Job Card' : 'Create Job Card'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(shareRecord)} onOpenChange={open => { if (!open) { setShareRecord(null); setShareTechnicianId('') } }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Share {shareRecord?.label}</DialogTitle><DialogDescription>The technician who created this record approves the share request.</DialogDescription></DialogHeader>
          <div><Label>Technician</Label>
            <Select value={shareTechnicianId} onValueChange={setShareTechnicianId}>
              <SelectTrigger><SelectValue placeholder="Select technician" /></SelectTrigger><SelectContent>
                {technicianOptions.map(technician => <SelectItem key={technician.id} value={technician.id}>{technician.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter><Button onClick={submitShare}>Send Share Request</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showFeedbackModal && can('GenerateQR', 'feedback')} onOpenChange={setShowFeedbackModal}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Customer Feedback QR</DialogTitle><DialogDescription>{feedbackQr?.businessName || 'Customer feedback'}</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div><Label>Service Offered</Label>
              <Select disabled={creatingQr} value={feedbackLinkForm.productId} onValueChange={v => { setFeedbackQr(null); setFeedbackLinkForm({ ...feedbackLinkForm, productId: v }) }}>
                <SelectTrigger><SelectValue placeholder="Select saved service" /></SelectTrigger><SelectContent>
                  {serviceOptions.map(service => <SelectItem key={String(service.id)} value={String(service.id)}>{service.product_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={createFeedbackQr} disabled={creatingQr || !feedbackLinkForm.productId} className="w-full"><QrCode className="mr-2 h-4 w-4" /> {creatingQr ? 'Creating...' : 'Create QR'}</Button>
            {feedbackQr && (
              <div className="rounded-lg border p-4 text-center space-y-3">
                <div>
                  <p className="font-semibold">{feedbackQr.businessName}</p>
                  <p className="text-sm text-muted-foreground">{feedbackQr.service.name}</p>
                </div>
                <img src={feedbackQr.qrDataUrl} alt="Customer feedback QR" className="mx-auto aspect-square w-64 max-w-full bg-white" />
                <Input value={feedbackQr.url} readOnly className="text-xs" />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className="flex-1" onClick={async () => { try { await navigator.clipboard.writeText(feedbackQr.url); toast({ title: 'Link copied' }) } catch { toast({ variant: 'destructive', title: 'Unable to copy. Select the link above to copy it.' }) } }}><Copy className="mr-2 h-4 w-4" /> Copy Link</Button>
                  <Button type="button" className="flex-1" onClick={printFeedbackQr}><Printer className="mr-2 h-4 w-4" /> Print QR</Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
