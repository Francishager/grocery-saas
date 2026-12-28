import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Download, FileText, Mail, MessageCircle, Pencil, Plus, Printer, Search, Send, Trash2, X } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { inventoryApi, type InventoryItem } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { useToast } from '@/hooks/use-toast'
import { formatCurrency } from '@/lib/utils'
import { sortAlphabetically } from '@/lib/sorting'
import { useFeatureAccess } from '@/services/featureAccessService'
import { Switch } from '@/components/ui/switch'

type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'cancelled' | 'converted'
type Customer = { id: string; name: string; phone?: string | null; email?: string | null }
type QuoteLine = { productId: string | null; name: string; description: string; quantity: number; price: number; discount: number; unitName: string | null; conversionFactor: number }
type Quotation = {
  id: string; quoteNumber: string; customerId?: string | null; customerName: string; customerEmail?: string | null; customerPhone?: string | null
  issueDate: string; createdAt?: string | null; validUntil?: string | null; status: QuoteStatus; subtotal: number; tax: number; discount: number; total: number
  items: QuoteLine[]; notes?: string | null; convertedSaleId?: string | null; useBusinessBranding?: boolean
}
type BusinessBrand = { name?: string; logo?: string | null; email?: string | null; phone?: string | null; address?: string | null; currency?: string | null }

const emptyLine = (): QuoteLine => ({ productId: null, name: '', description: '', quantity: 1, price: 0, discount: 0, unitName: null, conversionFactor: 1 })
const emptyForm = () => ({ customerId: '', customerName: '', customerEmail: '', customerPhone: '', issueDate: new Date().toISOString().slice(0, 10), validUntil: '', tax: '0', discount: '0', notes: '', useBusinessBranding: true, items: [emptyLine()] as QuoteLine[] })
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char))
const issuedLabel = (quote: Quotation) => quote.createdAt ? new Date(quote.createdAt).toLocaleString() : new Date(quote.issueDate).toLocaleDateString()

export default function QuotationsPage() {
  const { hasPermission, user } = useJWTAuth()
  const { hasFeature } = useFeatureAccess()
  const { toast } = useToast()
  const [quotes, setQuotes] = useState<Quotation[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [businessBrand, setBusinessBrand] = useState<BusinessBrand>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Quotation | null>(null)
  const [form, setForm] = useState(emptyForm())
  const [convertQuote, setConvertQuote] = useState<Quotation | null>(null)
  const [convertCustomerId, setConvertCustomerId] = useState('')
  const [emailQuote, setEmailQuote] = useState<Quotation | null>(null)
  const [emailTo, setEmailTo] = useState('')
  const [emailSending, setEmailSending] = useState(false)
  const [deleteQuote, setDeleteQuote] = useState<Quotation | null>(null)
  const [deleting, setDeleting] = useState(false)
  const branchId = localStorage.getItem('selectedBranchId') || (user as any)?.branchId || ''
  const canCreate = hasPermission('canCreateQuotation')
  const canView = hasPermission('canViewQuotation')
  const canConvert = hasPermission('canConvertQuotationToSale') && hasFeature('receivables')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const needsCatalog = canCreate
      const needsCustomers = canCreate || canConvert
      const [quoteResponse, customerResponse, stock] = await Promise.all([
        canView ? apiFetch('/api/quotations?limit=250') : Promise.resolve(null),
        needsCustomers ? apiFetch('/api/receivables/customers?limit=500') : Promise.resolve(null),
        needsCatalog ? inventoryApi.list(undefined, branchId || undefined) : Promise.resolve([]),
      ])
      const quoteData = quoteResponse ? await quoteResponse.json() : { quotations: [] }
      const customerData = customerResponse ? await customerResponse.json() : { customers: [] }
      if (quoteResponse && !quoteResponse.ok) throw new Error(quoteData.error || 'Could not load quotations.')
      if (customerResponse && !customerResponse.ok) throw new Error(customerData.error || 'Could not load customers.')
      setQuotes(quoteData.quotations || [])
      setCustomers(sortAlphabetically((Array.isArray(customerData) ? customerData : customerData.customers || []).filter((row: Customer) => row.id && row.name), (row: Customer) => row.name))
      setInventory(sortAlphabetically((stock || []).filter((row) => row.isActive !== false && row.itemType !== 'rental'), (row) => row.product_name))
      const brandResponse = await apiFetch('/api/settings/business-profile').catch(() => null)
      if (brandResponse?.ok) setBusinessBrand(await brandResponse.json())
    } catch (error: any) {
      toast({ title: 'Quotations unavailable', description: error?.message || 'Try again shortly.', variant: 'destructive' })
    } finally { setLoading(false) }
  }, [branchId, canCreate, canConvert, canView, toast])

  useEffect(() => { void loadData() }, [loadData])

  const visibleQuotes = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return quotes.filter((quote) => (statusFilter === 'all' || quote.status === statusFilter) && (!needle || [quote.quoteNumber, quote.customerName, quote.status].some((value) => String(value || '').toLowerCase().includes(needle))))
  }, [quotes, query, statusFilter])
  const quoteStats = useMemo(() => ({
    total: quotes.length,
    awaiting: quotes.filter((quote) => quote.status === 'sent').length,
    accepted: quotes.filter((quote) => quote.status === 'accepted').length,
    value: quotes.filter((quote) => !['declined', 'cancelled', 'converted'].includes(quote.status)).reduce((sum, quote) => sum + Number(quote.total || 0), 0),
  }), [quotes])

  const openNew = () => { setEditing(null); setForm(emptyForm()); setOpen(true) }
  const openEdit = (quote: Quotation) => {
    setEditing(quote)
    setForm({ customerId: quote.customerId || '', customerName: quote.customerName || '', customerEmail: quote.customerEmail || '', customerPhone: quote.customerPhone || '', issueDate: quote.issueDate.slice(0, 10), validUntil: quote.validUntil?.slice(0, 10) || '', tax: String(quote.tax || 0), discount: String(quote.discount || 0), notes: quote.notes || '', useBusinessBranding: quote.useBusinessBranding !== false, items: quote.items?.length ? quote.items.map((line) => ({ ...line })) : [emptyLine()] })
    setOpen(true)
  }
  const patchLine = (index: number, patch: Partial<QuoteLine>) => setForm((previous) => ({ ...previous, items: previous.items.map((line, at) => at === index ? { ...line, ...patch } : line) }))
  const selectCustomer = (id: string) => {
    const customer = customers.find((row) => row.id === id)
    setForm((previous) => ({ ...previous, customerId: id, customerName: customer?.name || '', customerEmail: customer?.email || '', customerPhone: customer?.phone || '' }))
  }
  const selectProduct = (index: number, id: string) => {
    const product = inventory.find((row) => String(row.id) === id)
    if (!product) { patchLine(index, { productId: null }); return }
    patchLine(index, { productId: String(product.id), name: product.product_name, description: product.description || '', price: Number(product.unit_price || 0), unitName: null, conversionFactor: 1 })
  }
  const save = async () => {
    if (!form.customerId && !form.customerName.trim()) return toast({ title: 'Add a customer', description: 'Select a customer or enter a name for this quotation.', variant: 'destructive' })
    if (form.items.some((line) => !line.name.trim() || Number(line.quantity) <= 0 || Number(line.price) < 0)) return toast({ title: 'Check the quote lines', description: 'Every line needs a name, positive quantity, and valid price.', variant: 'destructive' })
    const body = { ...form, branchId: branchId && branchId !== 'all' ? branchId : undefined, items: form.items.map((line) => ({ ...line, quantity: Number(line.quantity), price: Number(line.price), discount: Number(line.discount || 0) })), tax: Number(form.tax || 0), discount: Number(form.discount || 0) }
    setSaving(true)
    try {
      const response = await apiFetch(editing ? `/api/quotations/${editing.id}` : '/api/quotations', { method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not save quotation.')
      setOpen(false)
      toast({ title: editing ? 'Quotation updated' : 'Quotation created' })
      await loadData()
    } catch (error: any) { toast({ title: 'Save failed', description: error?.message, variant: 'destructive' }) }
    finally { setSaving(false) }
  }
  const changeStatus = async (quote: Quotation, status: QuoteStatus) => {
    try {
      const response = await apiFetch(`/api/quotations/${quote.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not update quotation.')
      await loadData()
    } catch (error: any) { toast({ title: 'Status not changed', description: error?.message, variant: 'destructive' }) }
  }
  const removeDraft = async () => {
    if (!deleteQuote) return
    setDeleting(true)
    try {
      const response = await apiFetch(`/api/quotations/${deleteQuote.id}`, { method: 'DELETE' })
      if (!response.ok) { const data = await response.json(); throw new Error(data.error || 'Could not delete draft.') }
      setDeleteQuote(null)
      await loadData()
    } catch (error: any) { toast({ title: 'Delete failed', description: error?.message, variant: 'destructive' }) }
    finally { setDeleting(false) }
  }
  const printQuote = (quote: Quotation) => {
    const popup = window.open('', '_blank', 'width=900,height=700')
    if (!popup) return toast({ title: 'Print window blocked', description: 'Allow pop-ups to print this quotation.', variant: 'destructive' })
    popup.opener = null
    const rows = quote.items.map((line) => `<tr><td>${escapeHtml(line.name)}${line.unitName ? ` (${escapeHtml(line.unitName)})` : ''}</td><td>${line.quantity}</td><td>${formatCurrency(line.price)}</td><td>${formatCurrency(line.discount)}</td><td>${formatCurrency(line.quantity * line.price - line.discount)}</td></tr>`).join('')
    const branded = quote.useBusinessBranding !== false
    const brandHeader = branded ? `<header>${businessBrand.logo ? `<img class="brand-logo" src="${escapeHtml(businessBrand.logo)}" alt="${escapeHtml(businessBrand.name || 'Business logo')}">` : ''}<strong>${escapeHtml(businessBrand.name || 'Business')}</strong><div>${[businessBrand.address, businessBrand.phone, businessBrand.email].filter(Boolean).map(escapeHtml).join(' · ')}</div></header>` : ''
    popup.document.write(`<!doctype html><html><head><title>${escapeHtml(quote.quoteNumber)}</title><style>body{font:14px Arial,sans-serif;max-width:900px;margin:40px auto;color:#17212b}header{border-bottom:2px solid #0f766e;padding-bottom:18px;margin-bottom:24px}header div{color:#64748b;margin-top:6px}.brand-logo{display:block;max-width:190px;max-height:72px;object-fit:contain;margin-bottom:12px}h1{margin-bottom:4px}small{color:#64748b}table{width:100%;border-collapse:collapse;margin:28px 0}th,td{text-align:left;padding:10px;border-bottom:1px solid #dbe2ea}th{background:#f1f5f9}.total{margin-left:auto;width:260px}.total div{display:flex;justify-content:space-between;padding:5px}.grand{font-size:20px;font-weight:bold;border-top:2px solid #17212b;margin-top:8px;padding-top:10px}@media print{body{margin:16mm auto}}</style></head><body>${brandHeader}<h1>Quotation</h1><small>${escapeHtml(quote.quoteNumber)} · Issued ${escapeHtml(issuedLabel(quote))}</small><p><strong>Prepared for:</strong> ${escapeHtml(quote.customerName)}${quote.customerEmail ? ` · ${escapeHtml(quote.customerEmail)}` : ''}${quote.customerPhone ? ` · ${escapeHtml(quote.customerPhone)}` : ''}</p>${quote.validUntil ? `<p>Valid through ${new Date(quote.validUntil).toLocaleDateString()}</p>` : ''}<table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line discount</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="total"><div><span>Subtotal</span><span>${formatCurrency(quote.subtotal)}</span></div><div><span>Tax</span><span>${formatCurrency(quote.tax)}</span></div><div><span>Discount</span><span>${formatCurrency(quote.discount)}</span></div><div class="grand"><span>Total</span><span>${formatCurrency(quote.total)}</span></div></div>${quote.notes ? `<p><strong>Notes:</strong> ${escapeHtml(quote.notes)}</p>` : ''}<p><small>This quotation is not a sale or tax invoice. No stock or accounting entry is created unless it is accepted and converted.</small></p><script>window.onload=()=>window.print()</script></body></html>`)
    popup.document.write(`<style>
      *{box-sizing:border-box}body{max-width:820px;margin:0 auto;padding:48px 56px;font:14px/1.55 Inter,Arial,sans-serif;color:#17212b;background:#fff}
      header{display:flex;align-items:center;gap:22px;border-bottom:1px solid #cbd5e1;padding-bottom:22px;margin-bottom:32px}
      header strong{display:block;font-size:19px;color:#0f3d3b}header div{font-size:12px;line-height:1.6}
      .brand-logo{max-width:150px;max-height:62px;margin:0 10px 0 0}
      h1{font-size:30px;line-height:1.15;letter-spacing:0;margin:0 0 8px;color:#102a2a}
      body>small{display:inline-block;color:#0f766e;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
      p{margin:18px 0}table{width:100%;border-collapse:collapse;margin:28px 0 20px;font-size:12px}
      th{background:#f1f5f9;color:#334155;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
      th,td{padding:12px 10px;border-bottom:1px solid #e2e8f0}tbody tr:nth-child(even){background:#f8fafc}
      th:nth-child(n+2),td:nth-child(n+2){text-align:right}td:first-child{font-weight:600}
      .total{width:300px;border-top:1px solid #cbd5e1;padding-top:10px}.total div{padding:7px 2px;color:#475569}
      .grand{color:#102a2a!important;font-size:20px;border-top:1px solid #94a3b8;margin-top:8px;padding-top:14px!important}
      body>p:last-of-type{border-top:1px solid #e2e8f0;margin-top:40px;padding-top:14px;color:#64748b;font-size:11px}
      @page{size:A4;margin:16mm}@media print{body{max-width:none;padding:0;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}thead{display:table-header-group}tr{break-inside:avoid}header,.total{break-inside:avoid}}
      @media screen{body{margin:32px auto;box-shadow:0 18px 50px #0f172a18;border:1px solid #e2e8f0;min-height:100vh}}
    </style>`)
    popup.document.close()
  }
  const sendQuotationEmail = async () => {
    if (!emailQuote) return
    setEmailSending(true)
    try {
      const response = await apiFetch(`/api/quotations/${emailQuote.id}/email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: emailTo, branchId: branchId && branchId !== 'all' ? branchId : undefined }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not email quotation.')
      setEmailQuote(null)
      toast({ title: 'Quotation emailed', description: `Sent to ${emailTo}.` })
      await loadData()
    } catch (error: any) { toast({ title: 'Email not sent', description: error?.message, variant: 'destructive' }) }
    finally { setEmailSending(false) }
  }
  const createQuotePdf = async (quote: Quotation) => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' })
    const pageWidth = pdf.internal.pageSize.getWidth()
    const margin = 17
    let headerX = margin
    if (quote.useBusinessBranding !== false) {
      if (businessBrand.logo) {
        try {
          const response = await fetch(businessBrand.logo)
          if (response.ok) {
            const logoBlob = await response.blob()
            const image = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result || ''))
              reader.onerror = reject
              reader.readAsDataURL(logoBlob)
            })
            if (image) { pdf.addImage(image, 0, margin, 32, 18); headerX = margin + 39 }
          }
        } catch { /* Logo is optional; keep the quote shareable when a remote image blocks PDF embedding. */ }
      }
      pdf.setTextColor(15, 61, 59)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(15)
      pdf.text(businessBrand.name || 'Business', headerX, margin + 6)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(90, 105, 117)
      const contact = [businessBrand.address, businessBrand.phone, businessBrand.email].filter(Boolean).join('  ·  ')
      if (contact) pdf.text(pdf.splitTextToSize(contact, pageWidth - headerX - margin), headerX, margin + 12)
    }
    const top = quote.useBusinessBranding !== false ? 45 : margin + 3
    pdf.setDrawColor(20, 116, 108)
    pdf.setFillColor(15, 61, 59)
    pdf.roundedRect(margin, top, pageWidth - margin * 2, 27, 2, 2, 'F')
    pdf.setTextColor(255, 255, 255)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(17)
    pdf.text('QUOTATION', margin + 7, top + 10)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.text(quote.quoteNumber, margin + 7, top + 18)
    pdf.text(`Issued ${issuedLabel(quote)}`, pageWidth - margin - 7, top + 10, { align: 'right' })
    if (quote.validUntil) pdf.text(`Valid until ${new Date(quote.validUntil).toLocaleDateString()}`, pageWidth - margin - 7, top + 18, { align: 'right' })
    const customerY = top + 39
    pdf.setTextColor(100, 116, 139)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.text('PREPARED FOR', margin, customerY)
    pdf.setTextColor(23, 33, 43)
    pdf.setFontSize(12)
    pdf.text(quote.customerName, margin, customerY + 7)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(90, 105, 117)
    const customerContact = [quote.customerEmail, quote.customerPhone].filter(Boolean).join('  ·  ')
    if (customerContact) pdf.text(customerContact, margin, customerY + 13)
    autoTable(pdf, {
      startY: customerY + 20,
      margin: { left: margin, right: margin },
      head: [['Item / service', 'Qty', 'Unit price', 'Discount', 'Amount']],
      body: quote.items.map((item) => [
        `${item.name}${item.unitName ? ` (${item.unitName})` : ''}${item.description ? `\n${item.description}` : ''}`,
        String(item.quantity), formatCurrency(item.price), formatCurrency(item.discount), formatCurrency(item.quantity * item.price - item.discount),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [15, 61, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [246, 249, 249] },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 3.2, textColor: [36, 48, 58], overflow: 'linebreak' },
      columnStyles: { 0: { cellWidth: 'auto' }, 1: { halign: 'right', cellWidth: 14 }, 2: { halign: 'right', cellWidth: 28 }, 3: { halign: 'right', cellWidth: 25 }, 4: { halign: 'right', cellWidth: 30, fontStyle: 'bold' } },
      didDrawPage: () => {
        const pages = pdf.getNumberOfPages()
        pdf.setFontSize(8)
        pdf.setTextColor(120, 130, 140)
        pdf.text(`Quotation ${quote.quoteNumber}  ·  Page ${pages}`, pageWidth - margin, pdf.internal.pageSize.getHeight() - 8, { align: 'right' })
      },
    })
    let y = (pdf as any).lastAutoTable.finalY + 10
    if (y > pdf.internal.pageSize.getHeight() - 55) { pdf.addPage(); y = margin }
    const totals = [['Subtotal', quote.subtotal], ['Tax', quote.tax], ['Discount', quote.discount]] as const
    pdf.setFontSize(9)
    totals.forEach(([label, amount]) => {
      pdf.setTextColor(90, 105, 117)
      pdf.text(label, pageWidth - margin - 72, y)
      pdf.setTextColor(36, 48, 58)
      pdf.text(formatCurrency(amount), pageWidth - margin, y, { align: 'right' })
      y += 6
    })
    pdf.setDrawColor(148, 163, 184)
    pdf.line(pageWidth - margin - 74, y, pageWidth - margin, y)
    y += 8
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(14)
    pdf.setTextColor(15, 61, 59)
    pdf.text('TOTAL', pageWidth - margin - 72, y)
    pdf.text(formatCurrency(quote.total), pageWidth - margin, y, { align: 'right' })
    y += 15
    if (quote.notes) {
      if (y > pdf.internal.pageSize.getHeight() - 35) { pdf.addPage(); y = margin }
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      pdf.setTextColor(36, 48, 58)
      pdf.text('NOTES / TERMS', margin, y)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(9)
      pdf.setTextColor(70, 80, 90)
      pdf.text(pdf.splitTextToSize(quote.notes, pageWidth - margin * 2), margin, y + 6)
    }
    const blob = pdf.output('blob')
    return new File([blob], `${quote.quoteNumber}.pdf`, { type: 'application/pdf' })
  }

  const downloadQuotePdf = async (quote: Quotation) => {
    try {
      const file = await createQuotePdf(quote)
      const url = URL.createObjectURL(file)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error: any) {
      toast({ title: 'PDF unavailable', description: error?.message || 'Could not create the quotation PDF.', variant: 'destructive' })
    }
  }

  const shareWhatsApp = async (quote: Quotation) => {
    const recipient = (quote.customerPhone || '').replace(/[^\d]/g, '')
    if (!recipient) return toast({ title: 'Customer phone missing', description: 'Add a phone number to the customer before sharing via WhatsApp.', variant: 'destructive' })
    const lines = quote.items.map((item) => `• ${item.name}${item.unitName ? ` (${item.unitName})` : ''} × ${item.quantity}  |  ${formatCurrency(item.quantity * item.price - item.discount)}`).join('\n')
    const brand = quote.useBusinessBranding !== false ? [businessBrand.name, businessBrand.phone, businessBrand.email].filter(Boolean).join(' · ') : ''
    const text = `*QUOTATION ${quote.quoteNumber}*\nPrepared for: ${quote.customerName}\nIssued: ${issuedLabel(quote)}${quote.validUntil ? `\nValid until: ${new Date(quote.validUntil).toLocaleDateString()}` : ''}\n\n*ITEMS & SERVICES*\n${lines}\n\n*TOTAL: ${formatCurrency(quote.total)}*${brand ? `\n\n${brand}` : ''}${quote.notes ? `\n\nTerms: ${quote.notes}` : ''}\n\n_This is a quotation, not an invoice. No stock or accounting entry has been posted._`
    if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
      try {
        const file = await createQuotePdf(quote)
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: `Quotation ${quote.quoteNumber}`, text })
          return
        }
        await navigator.share({ title: `Quotation ${quote.quoteNumber}`, text })
        return
      } catch (error: any) {
        if (error?.name === 'AbortError') return
        toast({ title: 'PDF share unavailable', description: 'Opening WhatsApp with the formatted quotation details instead.' })
      }
    }
    window.open(`https://wa.me/${recipient}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }
  const convert = async () => {
    if (!convertQuote) return
    const customerId = convertQuote.customerId || convertCustomerId
    if (!customerId) return toast({ title: 'Select a customer', description: 'Choose a saved customer before converting this quote.', variant: 'destructive' })
    setSaving(true)
    try {
      const response = await apiFetch('/api/receivables/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        customerId, branchId: branchId && branchId !== 'all' ? branchId : undefined, sourceType: 'quotation', sourceId: convertQuote.id,
        items: convertQuote.items, tax: convertQuote.tax, discount: convertQuote.discount, amountPaid: 0, paymentMethod: 'credit', notes: convertQuote.notes || `Converted from ${convertQuote.quoteNumber}`,
      }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not convert quotation.')
      setConvertQuote(null)
      toast({ title: 'Invoice created', description: `${convertQuote.quoteNumber} posted as ${data.receiptNo || 'a customer invoice'}. Stock and accounting were updated.` })
      await loadData()
    } catch (error: any) { toast({ title: 'Conversion failed', description: error?.message, variant: 'destructive' }) }
    finally { setSaving(false) }
  }

  if (!canView && !canCreate && !canConvert) return <div className="p-6 text-sm text-muted-foreground">You do not have permission to access quotations.</div>

  return <main className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
    <header className="flex flex-col gap-4 rounded-lg border bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"><div className="flex min-w-0 items-start gap-3"><div className="flex size-11 shrink-0 items-center justify-center rounded-md bg-teal-700 text-white"><FileText className="size-5" /></div><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-teal-700">Sales documents</p><h1 className="mt-1 text-2xl font-semibold">Quotations</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Prepare and share clear customer offers. Inventory and accounts stay unchanged until an accepted quote is converted.</p></div></div>{canCreate && <Button className="shrink-0" onClick={openNew}><Plus className="mr-2 size-4" />New quotation</Button>}</header>
    {canView && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Loaded quotations</p><p className="mt-2 text-2xl font-semibold tabular-nums">{quoteStats.total}</p><p className="mt-1 text-xs text-muted-foreground">Across loaded statuses</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Awaiting response</p><p className="mt-2 text-2xl font-semibold tabular-nums text-amber-700">{quoteStats.awaiting}</p><p className="mt-1 text-xs text-muted-foreground">Sent to customers</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Accepted</p><p className="mt-2 text-2xl font-semibold tabular-nums text-emerald-700">{quoteStats.accepted}</p><p className="mt-1 text-xs text-muted-foreground">Ready for conversion</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Active quoted value</p><p className="mt-2 break-all text-xl font-semibold tabular-nums">{formatCurrency(quoteStats.value)}</p><p className="mt-1 text-xs text-muted-foreground">Excludes declined, cancelled, and converted</p></CardContent></Card></section>}
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="flex w-full flex-col gap-2 sm:max-w-2xl sm:flex-row"><div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9" placeholder="Search quote number or customer" value={query} onChange={(event) => setQuery(event.target.value)} /></div><select aria-label="Filter quotations by status" className="h-10 rounded-md border bg-background px-3 text-sm sm:w-48" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="draft">Draft</option><option value="sent">Sent</option><option value="accepted">Accepted</option><option value="declined">Declined</option><option value="cancelled">Cancelled</option><option value="converted">Converted</option></select></div><div className="text-sm text-muted-foreground">Showing {visibleQuotes.length} of {quotes.length}</div></div>
    {!canView ? <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">You can create quotations, but viewing existing quotations requires separate View Quotations permission.</CardContent></Card> : loading ? <p className="py-10 text-center text-sm text-muted-foreground">Loading quotations…</p> : visibleQuotes.length === 0 ? <Card><CardContent className="py-12 text-center"><FileText className="mx-auto mb-3 size-8 text-muted-foreground" /><p className="font-medium">No quotations yet</p><p className="mt-1 text-sm text-muted-foreground">Create a quote first; inventory changes only when you convert an accepted quote to an invoice.</p></CardContent></Card> : <div className="grid gap-3">{visibleQuotes.map((quote) => { const expired = quote.status === 'sent' && Boolean(quote.validUntil) && new Date(quote.validUntil as string) < new Date(); const status = expired ? 'expired' : quote.status; return <Card key={quote.id} className="min-w-0"><CardContent className="flex min-w-0 flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{quote.quoteNumber}</h2><span className="rounded border px-2 py-0.5 text-xs capitalize">{status}</span></div><p className="mt-1 truncate text-sm">{quote.customerName}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(quote.issueDate).toLocaleDateString()} · {quote.items.length} line{quote.items.length === 1 ? '' : 's'}{quote.validUntil ? ` · Valid to ${new Date(quote.validUntil).toLocaleDateString()}` : ''}</p></div><div className="flex items-center justify-between gap-3 md:justify-end"><strong className="whitespace-nowrap tabular-nums">{formatCurrency(quote.total)}</strong><div className="flex flex-wrap items-center justify-end gap-1">{hasPermission('canEditQuotation') && ['draft', 'sent'].includes(quote.status) && <Button variant="outline" size="icon" title="Edit quotation" onClick={() => openEdit(quote)}><Pencil className="size-4" /></Button>}<Button variant="outline" size="icon" title="Print quotation" onClick={() => printQuote(quote)}><Printer className="size-4" /></Button>{quote.status === 'draft' && hasPermission('canSendQuotation') && <Button variant="outline" size="sm" onClick={() => void changeStatus(quote, 'sent')}><Send className="mr-1 size-4" />Mark sent</Button>}{quote.status === 'sent' && !expired && hasPermission('canAcceptQuotation') && <Button variant="outline" size="sm" onClick={() => void changeStatus(quote, 'accepted')}><Check className="mr-1 size-4" />Accept</Button>}{quote.status === 'sent' && !expired && hasPermission('canDeclineQuotation') && <Button variant="outline" size="sm" onClick={() => void changeStatus(quote, 'declined')}>Decline</Button>}{quote.status === 'accepted' && canConvert && <Button size="sm" onClick={() => { setConvertQuote(quote); setConvertCustomerId(quote.customerId || '') }}>Convert to invoice</Button>}{!['converted', 'cancelled'].includes(quote.status) && hasPermission('canCancelQuotation') && <Button variant="outline" size="icon" title="Cancel quotation" onClick={() => void changeStatus(quote, 'cancelled')}><X className="size-4" /></Button>}{quote.status === 'draft' && hasPermission('canDeleteQuotation') && <Button variant="outline" size="icon" title="Delete draft" onClick={() => setDeleteQuote(quote)}><Trash2 className="size-4" /></Button>}</div></div></CardContent></Card> })}</div>}

    {canView && quotes.some((quote) => ['draft', 'sent'].includes(quote.status)) && <section className="space-y-2"><h2 className="text-sm font-medium">Share quotations</h2><div className="flex flex-wrap gap-2">{quotes.filter((quote) => ['draft', 'sent'].includes(quote.status)).map((quote) => <div key={`share-${quote.id}`} className="flex items-center gap-2 rounded-md border px-3 py-2"><span className="max-w-40 truncate text-sm">{quote.quoteNumber}</span>{hasPermission('canSendQuotation') && <Button variant="outline" size="icon" title={`Email ${quote.quoteNumber}`} onClick={() => { setEmailQuote(quote); setEmailTo(quote.customerEmail || '') }}><Mail className="size-4" /></Button>}{hasPermission('canSendQuotation') && <Button variant="outline" size="icon" title={`Share ${quote.quoteNumber} by WhatsApp`} onClick={() => void shareWhatsApp(quote)}><MessageCircle className="size-4" /></Button>}<Button variant="outline" size="icon" title={`Download ${quote.quoteNumber} as PDF`} onClick={() => void downloadQuotePdf(quote)}><Download className="size-4" /></Button></div>)}</div></section>}

    <Dialog open={emailQuote !== null} onOpenChange={(value) => !value && setEmailQuote(null)}><DialogContent><DialogHeader><DialogTitle>Email quotation</DialogTitle><DialogDescription>JibuSales will email {emailQuote?.quoteNumber || 'this quotation'} using the configured delivery provider. Business branding follows the setting saved on the quotation.</DialogDescription></DialogHeader><div className="space-y-2"><Label htmlFor="quotation-email-recipient">Recipient email</Label><Input id="quotation-email-recipient" type="email" autoComplete="email" value={emailTo} onChange={(event) => setEmailTo(event.target.value)} placeholder="customer@example.com" /></div><DialogFooter><Button variant="outline" onClick={() => setEmailQuote(null)}>Cancel</Button><Button disabled={emailSending || !emailTo.trim()} onClick={() => void sendQuotationEmail()}><Mail className="mr-2 size-4" />{emailSending ? 'Sending…' : 'Send quotation'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>{editing ? 'Edit quotation' : 'Create quotation'}</DialogTitle><DialogDescription>Quoted prices are saved as snapshots. Creating or editing this document does not reserve stock or post to accounts.</DialogDescription></DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Customer</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.customerId} onChange={(event) => selectCustomer(event.target.value)}><option value="">Enter customer details instead</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select>{!form.customerId && <div className="grid gap-2 sm:grid-cols-2"><Input placeholder="Customer or business name" value={form.customerName} onChange={(event) => setForm({ ...form, customerName: event.target.value })} /><Input placeholder="Email (optional)" type="email" value={form.customerEmail} onChange={(event) => setForm({ ...form, customerEmail: event.target.value })} /><Input placeholder="Phone (optional)" value={form.customerPhone} onChange={(event) => setForm({ ...form, customerPhone: event.target.value })} /></div>}</div><div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Issue date</Label><Input type="date" value={form.issueDate} onChange={(event) => setForm({ ...form, issueDate: event.target.value })} /></div><div className="space-y-2"><Label>Valid until</Label><Input type="date" value={form.validUntil} onChange={(event) => setForm({ ...form, validUntil: event.target.value })} /></div></div></div>
      <section className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-medium">Items and services</h3><Button type="button" variant="outline" size="sm" onClick={() => setForm({ ...form, items: [...form.items, emptyLine()] })}><Plus className="mr-1 size-4" />Add line</Button></div>{form.items.map((line, index) => { const selectedProduct = inventory.find((product) => String(product.id) === line.productId); return <div key={index} className="grid min-w-0 gap-2 rounded-md border p-3 sm:grid-cols-12"><div className="sm:col-span-4"><Label className="mb-1 block">Catalog item</Label><select className="h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm" value={line.productId || ''} onChange={(event) => selectProduct(index, event.target.value)}><option value="">Custom line</option>{inventory.map((product) => <option key={product.id} value={product.id}>{product.product_name}</option>)}</select><Input className="mt-2" placeholder="Item or service name" value={line.name} onChange={(event) => patchLine(index, { name: event.target.value, productId: null })} />{selectedProduct?.units?.length ? <select className="mt-2 h-10 w-full rounded-md border bg-background px-2 text-sm" value={line.unitName || ''} aria-label={`Selling unit for ${line.name}`} onChange={(event) => { const unit = selectedProduct.units?.find((option: any) => option.unitName === event.target.value); patchLine(index, { unitName: unit?.unitName || null, conversionFactor: Number(unit?.conversionFactor || 1), price: Number(unit?.sellingPrice ?? selectedProduct.unit_price) }) }}><option value="">Base unit</option>{selectedProduct.units.map((unit: any) => <option key={unit.unitName} value={unit.unitName}>{unit.unitName}</option>)}</select> : null}</div><div className="sm:col-span-2"><Label className="mb-1 block">Description</Label><Input value={line.description} onChange={(event) => patchLine(index, { description: event.target.value })} /></div><div className="sm:col-span-1"><Label className="mb-1 block">Qty</Label><Input type="number" min="1" step="1" value={line.quantity} onChange={(event) => patchLine(index, { quantity: Number(event.target.value) })} /></div><div className="sm:col-span-2"><Label className="mb-1 block">Unit price</Label><Input type="number" min="0" step="0.01" value={line.price} onChange={(event) => patchLine(index, { price: Number(event.target.value) })} /></div><div className="sm:col-span-2"><Label className="mb-1 block">Line discount</Label><Input type="number" min="0" step="0.01" value={line.discount} onChange={(event) => patchLine(index, { discount: Number(event.target.value) })} /></div><div className="flex items-end justify-between sm:col-span-1"><span className="pb-2 text-xs tabular-nums">{formatCurrency(line.quantity * line.price - line.discount)}</span>{form.items.length > 1 && <Button type="button" variant="ghost" size="icon" title="Remove line" onClick={() => setForm({ ...form, items: form.items.filter((_, at) => at !== index) })}><Trash2 className="size-4" /></Button>}</div></div> })}</section>
      <div className="grid gap-4 sm:grid-cols-2"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Tax amount</Label><Input type="number" min="0" step="0.01" value={form.tax} onChange={(event) => setForm({ ...form, tax: event.target.value })} /></div><div className="space-y-2"><Label>Quote discount</Label><Input type="number" min="0" step="0.01" value={form.discount} onChange={(event) => setForm({ ...form, discount: event.target.value })} /></div><div className="space-y-2 sm:col-span-2"><Label>Notes / terms</Label><Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></div></div><div className="flex items-start justify-between gap-4 rounded-md border p-3"><div><Label htmlFor="quotation-branding" className="cursor-pointer">Use business branding</Label><p className="mt-1 text-xs text-muted-foreground">Show the business name, logo, and contact details saved in Business Settings.</p></div><Switch id="quotation-branding" checked={form.useBusinessBranding} onCheckedChange={(checked) => setForm({ ...form, useBusinessBranding: checked })} /></div></div>
      <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save draft'}</Button></DialogFooter>
    </DialogContent></Dialog>

    <Dialog open={!!convertQuote} onOpenChange={(value) => !value && setConvertQuote(null)}><DialogContent><DialogHeader><DialogTitle>Convert quote to invoice</DialogTitle><DialogDescription>This creates an unpaid customer invoice, updates inventory, and posts through the accounting workflow. The customer can then pay through Receivables.</DialogDescription></DialogHeader><div className="space-y-2"><Label>Customer account</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={convertQuote?.customerId || convertCustomerId} disabled={Boolean(convertQuote?.customerId)} onChange={(event) => setConvertCustomerId(event.target.value)}><option value="">Select customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></div><DialogFooter><Button variant="outline" onClick={() => setConvertQuote(null)}>Cancel</Button><Button disabled={saving || !convertQuote?.customerId && !convertCustomerId} onClick={() => void convert()}>{saving ? 'Posting…' : 'Confirm and post invoice'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={deleteQuote !== null} onOpenChange={(value) => !value && !deleting && setDeleteQuote(null)}><DialogContent><DialogHeader><DialogTitle>Delete draft quotation</DialogTitle><DialogDescription>Delete draft {deleteQuote?.quoteNumber || 'this quotation'}? This cannot be undone. Sent, accepted, or converted quotations cannot be deleted.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" disabled={deleting} onClick={() => setDeleteQuote(null)}>Cancel</Button><Button variant="destructive" disabled={deleting} onClick={() => void removeDraft()}>{deleting ? 'Deleting…' : 'Delete draft'}</Button></DialogFooter></DialogContent></Dialog>
  </main>
}
