import express from 'express'
import prisma from '../src/db.js'
import { sendMail } from '../mailer.js'
import { authenticateToken, requirePermission, requireTenant, requireFeature } from '../middleware/auth.js'
import { resolveBranchScope, scopedWhere } from '../src/utils/branchAccess.js'

const router = express.Router()
const money = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) return null
  return Math.round(number * 100) / 100
}
const quotePermissions = {
  sent: 'canSendQuotation', accepted: 'canAcceptQuotation', declined: 'canDeclineQuotation', cancelled: 'canCancelQuotation',
}

function normalizedItems(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 200) throw Object.assign(new Error('Add between 1 and 200 quote lines.'), { status: 400 })
  return input.map((item) => {
    const quantity = Number(item.quantity)
    const price = money(item.price)
    const discount = money(item.discount ?? 0)
    const name = String(item.name || item.customName || '').trim()
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1_000_000) throw Object.assign(new Error('Each line quantity must be a positive whole number.'), { status: 400 })
    if (price === null || discount === null || discount > quantity * price) throw Object.assign(new Error('Enter a valid line price and discount.'), { status: 400 })
    if (!name) throw Object.assign(new Error('Every quote line needs an item name.'), { status: 400 })
    const conversionFactor = item.conversionFactor == null ? 1 : Number(item.conversionFactor)
    if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) throw Object.assign(new Error('A selling unit conversion must be greater than zero.'), { status: 400 })
    return {
      productId: item.productId ? String(item.productId) : null,
      name: name.slice(0, 200),
      description: String(item.description || '').trim().slice(0, 1000),
      quantity,
      price,
      discount,
      unitName: item.unitName ? String(item.unitName).trim().slice(0, 80) : null,
      conversionFactor,
    }
  })
}

async function quotePayload(scope, req, data, existing = null) {
  const items = normalizedItems(data.items)
  const validUntil = data.validUntil ? new Date(`${data.validUntil}T23:59:59.999Z`) : null
  if (validUntil && !Number.isFinite(validUntil.getTime())) throw Object.assign(new Error('Enter a valid quotation expiry date.'), { status: 400 })
  const customerId = data.customerId ? String(data.customerId) : null
  let customer = null
  if (customerId) {
    customer = await prisma.customer.findFirst({ where: scopedWhere(scope, { id: customerId }), select: { id: true, name: true, email: true, phone: true } })
    if (!customer) throw Object.assign(new Error('Customer not found in this business or branch.'), { status: 404 })
  }
  const productIds = [...new Set(items.map((item) => item.productId).filter(Boolean))]
  if (productIds.length) {
    const products = await prisma.product.findMany({ where: scopedWhere(scope, { id: { in: productIds }, isActive: { not: false } }), select: { id: true, name: true, itemType: true, units: { select: { unitName: true, conversionFactor: true } } } })
    if (products.length !== productIds.length) throw Object.assign(new Error('One or more catalog items are unavailable in this branch.'), { status: 400 })
    const byId = new Map(products.map((product) => [product.id, product]))
    for (const item of items) {
      const product = item.productId ? byId.get(item.productId) : null
      if (!product) continue
      if (item.unitName) {
        const unit = product.units.find((row) => row.unitName === item.unitName)
        if (!unit) throw Object.assign(new Error(`Selling unit ${item.unitName} is not configured for ${product.name}.`), { status: 400 })
        item.conversionFactor = Number(unit.conversionFactor)
      }
      item.name = product.name
    }
  }
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.price, 0)
  const lineDiscount = items.reduce((sum, item) => sum + item.discount, 0)
  const discount = money(data.discount ?? 0)
  const tax = money(data.tax ?? 0)
  if (discount === null || tax === null || discount + lineDiscount > subtotal) throw Object.assign(new Error('Enter a valid quote-level discount and tax.'), { status: 400 })
  const customerName = customer?.name || String(data.customerName || '').trim().slice(0, 160)
  if (!customerName) throw Object.assign(new Error('Select a customer or enter the customer name.'), { status: 400 })
  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId || null,
    customerId: customer?.id || null,
    customerName,
    customerEmail: customer?.email || (data.customerEmail ? String(data.customerEmail).trim().slice(0, 254) : null),
    customerPhone: customer?.phone || (data.customerPhone ? String(data.customerPhone).trim().slice(0, 80) : null),
    validUntil,
    useBusinessBranding: data.useBusinessBranding !== false,
    subtotal: Math.round(subtotal * 100) / 100,
    tax,
    discount,
    total: Math.max(0, Math.round((subtotal + tax - discount - lineDiscount) * 100) / 100),
    items,
    notes: data.notes ? String(data.notes).trim().slice(0, 4000) : null,
  }
}

router.use(authenticateToken, requireTenant, requireFeature('sales'), requireFeature('sales.quotes'))

router.get('/', requirePermission('canViewQuotation'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true })
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1)
    const limit = Math.min(250, Math.max(1, Number.parseInt(req.query.limit, 10) || 50))
    const where = scopedWhere(scope, req.query.status ? { status: String(req.query.status) } : {})
    const [quotations, total] = await Promise.all([
      prisma.salesQuotation.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.salesQuotation.count({ where }),
    ])
    res.json({ quotations, pagination: { page, limit, total } })
  } catch (error) {
    console.error('List quotations failed:', error)
    res.status(error.status || 500).json({ error: error.message || 'Could not load quotations.' })
  }
})

router.post('/', requirePermission('canCreateQuotation'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'body', requireBranch: true })
    const payload = await quotePayload(scope, req, req.body)
    const issueDate = req.body.issueDate ? new Date(req.body.issueDate) : new Date()
    if (!Number.isFinite(issueDate.getTime())) return res.status(400).json({ error: 'Enter a valid issue date.' })
    if (payload.validUntil && payload.validUntil < issueDate) return res.status(400).json({ error: 'Validity date cannot be before the issue date.' })
    const quoteNumber = `QT-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
    const quotation = await prisma.salesQuotation.create({ data: { ...payload, issueDate, quoteNumber, createdById: req.user.id } })
    res.status(201).json({ quotation })
  } catch (error) {
    console.error('Create quotation failed:', error)
    res.status(error.status || 500).json({ error: error.message || 'Could not create quotation.' })
  }
})

router.put('/:id', requirePermission('canEditQuotation'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'body', requireBranch: true })
    const current = await prisma.salesQuotation.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!current) return res.status(404).json({ error: 'Quotation not found.' })
    if (!['draft', 'sent'].includes(current.status)) return res.status(409).json({ error: 'Only draft or sent quotations can be edited.' })
    const payload = await quotePayload(scope, req, req.body, current)
    const issueDate = req.body.issueDate ? new Date(req.body.issueDate) : current.issueDate
    if (!Number.isFinite(issueDate.getTime())) return res.status(400).json({ error: 'Enter a valid issue date.' })
    if (payload.validUntil && payload.validUntil < issueDate) return res.status(400).json({ error: 'Validity date cannot be before the issue date.' })
    const quotation = await prisma.salesQuotation.update({ where: { id: current.id }, data: { ...payload, issueDate } })
    res.json({ quotation })
  } catch (error) {
    console.error('Update quotation failed:', error)
    res.status(error.status || 500).json({ error: error.message || 'Could not update quotation.' })
  }
})

router.post('/:id/status', async (req, res) => {
  const nextStatus = String(req.body.status || '')
  const permission = quotePermissions[nextStatus]
  if (!permission) return res.status(400).json({ error: 'Unsupported quotation status.' })
  return requirePermission(permission)(req, res, async () => {
    try {
      const scope = await resolveBranchScope(prisma, req, { source: 'body', allowOwnerAll: true })
      const current = await prisma.salesQuotation.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
      if (!current) return res.status(404).json({ error: 'Quotation not found.' })
      const transitions = { draft: ['sent', 'cancelled'], sent: ['accepted', 'declined', 'cancelled'], accepted: ['cancelled'] }
      if (!transitions[current.status]?.includes(nextStatus)) return res.status(409).json({ error: `A ${current.status} quotation cannot be marked ${nextStatus}.` })
      if (nextStatus === 'accepted' && current.validUntil && current.validUntil < new Date()) return res.status(409).json({ error: 'This quotation has expired and cannot be accepted.' })
      const quotation = await prisma.salesQuotation.update({ where: { id: current.id }, data: { status: nextStatus } })
      res.json({ quotation })
    } catch (error) {
      console.error('Change quotation status failed:', error)
      res.status(error.status || 500).json({ error: error.message || 'Could not update quotation status.' })
    }
  })
})

router.post('/:id/email', requirePermission('canSendQuotation'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'body', allowOwnerAll: true })
    const quotation = await prisma.salesQuotation.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!quotation) return res.status(404).json({ error: 'Quotation not found.' })
    if (!['draft', 'sent'].includes(quotation.status)) return res.status(409).json({ error: 'Only draft or sent quotations can be emailed.' })
    const recipient = String(req.body?.email || quotation.customerEmail || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return res.status(400).json({ error: 'Enter a valid customer email address.' })
    const tenant = quotation.useBusinessBranding ? await prisma.tenant.findUnique({
      where: { id: scope.tenantId },
      select: { name: true, email: true, phone: true, address: true, logo: true, currency: true },
    }) : null
    const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
    const items = Array.isArray(quotation.items) ? quotation.items : []
    const currency = safe(tenant?.currency || '')
    const formatAmount = (value) => `${currency} ${Number(value || 0).toLocaleString()}`.trim()
    const rows = items.map((item, index) => `<tr style="background:${index % 2 ? '#f8fafc' : '#ffffff'}"><td style="padding:12px 10px;border-bottom:1px solid #e2e8f0;color:#17212b;font-weight:600">${safe(item.name)}${item.unitName ? ` (${safe(item.unitName)})` : ''}${item.description ? `<br><span style="color:#64748b;font-size:12px;font-weight:400">${safe(item.description)}</span>` : ''}</td><td style="padding:12px 8px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">${Number(item.quantity) || 0}</td><td style="padding:12px 8px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">${formatAmount(item.price)}</td><td style="padding:12px 8px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">${formatAmount(item.discount)}</td><td style="padding:12px 10px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap;font-weight:700">${formatAmount(Number(item.quantity) * Number(item.price) - Number(item.discount || 0))}</td></tr>`).join('')
    const brandBlock = tenant ? `<header style="border-bottom:1px solid #dbe5e7;padding:0 0 20px;margin:0 0 24px">${tenant.logo && /^https:\/\//i.test(tenant.logo) ? `<img src="${safe(tenant.logo)}" alt="${safe(tenant.name)}" style="display:block;max-width:170px;max-height:64px;object-fit:contain;margin:0 0 12px">` : ''}<strong style="font-size:20px;color:#0f3d3b">${safe(tenant.name)}</strong><div style="color:#64748b;font-size:12px;line-height:1.6;margin-top:6px">${[tenant.address, tenant.phone, tenant.email].filter(Boolean).map(safe).join(' · ')}</div></header>` : ''
    const subject = `Quotation ${quotation.quoteNumber} from ${tenant?.name || 'your supplier'}`
    const html = `<div style="margin:0;background:#f1f5f7;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;color:#17212b"><div style="max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:32px">${brandBlock}<div style="margin:0 0 22px"><div style="font-size:11px;font-weight:700;letter-spacing:1.2px;color:#0f766e">CUSTOMER QUOTATION</div><h1 style="font-size:28px;line-height:1.2;margin:7px 0;color:#102a2a">Quotation</h1><div style="font-size:13px;color:#64748b">${safe(quotation.quoteNumber)} &nbsp;·&nbsp; Issued ${quotation.createdAt ? new Date(quotation.createdAt).toLocaleString('en-GB') : new Date(quotation.issueDate).toLocaleDateString()}${quotation.validUntil ? ` &nbsp;·&nbsp; Valid until ${new Date(quotation.validUntil).toLocaleDateString()}` : ''}</div></div><div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:15px 16px;margin-bottom:22px"><div style="font-size:10px;font-weight:700;letter-spacing:.8px;color:#64748b;margin-bottom:5px">PREPARED FOR</div><strong style="font-size:15px">${safe(quotation.customerName)}</strong>${quotation.customerEmail ? `<div style="font-size:12px;color:#64748b;margin-top:3px">${safe(quotation.customerEmail)}</div>` : ''}</div><p style="font-size:14px;line-height:1.6;margin:0 0 16px">Hello ${safe(quotation.customerName)},<br>Please find your quotation details below.</p><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="background:#0f3d3b;color:#ffffff"><th style="padding:11px 10px;text-align:left">Item / service</th><th style="padding:11px 8px;text-align:right">Qty</th><th style="padding:11px 8px;text-align:right">Unit price</th><th style="padding:11px 8px;text-align:right">Discount</th><th style="padding:11px 10px;text-align:right">Amount</th></tr></thead><tbody>${rows}</tbody></table></div><table role="presentation" style="width:100%;max-width:320px;margin:22px 0 22px auto;border-collapse:collapse;font-size:13px"><tr><td style="padding:5px;color:#64748b">Subtotal</td><td style="padding:5px;text-align:right">${formatAmount(quotation.subtotal)}</td></tr><tr><td style="padding:5px;color:#64748b">Tax</td><td style="padding:5px;text-align:right">${formatAmount(quotation.tax)}</td></tr><tr><td style="padding:5px;color:#64748b">Discount</td><td style="padding:5px;text-align:right">${formatAmount(quotation.discount)}</td></tr><tr><td style="border-top:1px solid #94a3b8;padding:12px 5px 5px;font-size:16px;color:#0f3d3b"><strong>TOTAL</strong></td><td style="border-top:1px solid #94a3b8;padding:12px 5px 5px;text-align:right;font-size:18px;color:#0f3d3b"><strong>${formatAmount(quotation.total)}</strong></td></tr></table>${quotation.notes ? `<div style="background:#f8fafc;border-left:3px solid #0f766e;padding:12px 14px;margin:20px 0;font-size:13px;line-height:1.6"><strong>Notes / terms</strong><br>${safe(quotation.notes).replace(/\n/g, '<br>')}</div>` : ''}<div style="border-top:1px solid #e2e8f0;padding-top:16px;margin-top:24px;color:#64748b;font-size:11px;line-height:1.6">This is a quotation, not an invoice. It does not reserve stock or post accounting entries. The order is confirmed only after acceptance and conversion by the business.</div></div></div>`
    await sendMail(recipient, subject, html, null, { replyTo: tenant?.email || undefined })
    const updated = quotation.status === 'draft'
      ? await prisma.salesQuotation.update({ where: { id: quotation.id }, data: { status: 'sent', customerEmail: recipient } })
      : await prisma.salesQuotation.update({ where: { id: quotation.id }, data: { customerEmail: recipient } })
    res.json({ quotation: updated, sent: true })
  } catch (error) {
    console.error('Email quotation failed:', error)
    res.status(502).json({ error: error.message || 'Quotation email could not be sent.' })
  }
})

router.delete('/:id', requirePermission('canDeleteQuotation'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true })
    const current = await prisma.salesQuotation.findFirst({ where: scopedWhere(scope, { id: req.params.id }) })
    if (!current) return res.status(404).json({ error: 'Quotation not found.' })
    if (current.status !== 'draft' || current.convertedSaleId) return res.status(409).json({ error: 'Only unconverted draft quotations can be deleted.' })
    await prisma.salesQuotation.delete({ where: { id: current.id } })
    res.status(204).end()
  } catch (error) {
    console.error('Delete quotation failed:', error)
    res.status(error.status || 500).json({ error: error.message || 'Could not delete quotation.' })
  }
})

export default router
