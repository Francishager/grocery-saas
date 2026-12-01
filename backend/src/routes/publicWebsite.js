import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import multer from 'multer'
import prisma from '../db.js'
import { authenticateToken, requirePlatformAdmin } from '../../middleware/auth.js'
import { sendMail } from '../../mailer.js'
import { createRateLimiter } from '../middleware/rateLimit.js'
import { requestBusinessAdvice, advisorError } from '../services/businessAdvisor.js'
import { deleteCloudinaryAsset, safeCloudinaryId, uploadBufferToCloudinary } from '../utils/cloudinaryUpload.js'

const router = Router()
const limitDemoRequests = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 5, policyName: 'public-demo-requests' })
const limitPublicAssistant = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30, policyName: 'public-sales-assistant' })
const MAX_PUBLIC_ASSISTANT_MESSAGES = 2000
const MAX_PUBLIC_ASSISTANT_TRANSCRIPT_CHARS = 1_000_000
const MAX_PUBLIC_ASSISTANT_CONTEXT_MESSAGES = 11
const MAX_PUBLIC_ASSISTANT_CONTEXT_CHARS = 100_000
const limitSiteView = createRateLimiter({ windowMs: 60 * 1000, max: 60, policyName: 'public-site-view' })
const limitPublicReads = createRateLimiter({ windowMs: 60 * 1000, max: 180, policyName: 'public-content-reads' })
const testimonialImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } })
const heroImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } })
let schemaReady
let assistantSchemaReady
let testimonialSchemaReady
let announcementSchemaReady
let siteViewSchemaReady
let heroSchemaReady

const defaultHeroSlides = [
  { slot: 1, eyebrow: 'See the whole business', title: 'Bring everyday business into one clear view.', description: 'Connect sales, stock and money movements so the next decision is easier to make.', imageUrl: 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=1400&q=78' },
  { slot: 2, eyebrow: 'Sales and customers', title: 'Make every customer interaction count.', description: 'Keep sales activity and customer records connected across your team.', imageUrl: 'https://images.unsplash.com/photo-1556740758-90de374c12ad?auto=format&fit=crop&w=1400&q=78' },
  { slot: 3, eyebrow: 'Stock with confidence', title: 'Know what is moving and what needs attention.', description: 'Track inventory, purchasing and product movement with useful detail.', imageUrl: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1400&q=78' },
  { slot: 4, eyebrow: 'One team, clear roles', title: 'Give your people the tools and access they need.', description: 'Coordinate branches and staff with role-based permissions and shared workflows.', imageUrl: 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&w=1400&q=78' },
  { slot: 5, eyebrow: 'Financial visibility', title: 'Turn daily activity into a clearer financial picture.', description: 'Bring accounting, cash, receivables and reporting closer to the work.', imageUrl: 'https://images.unsplash.com/photo-1554224155-8d04cb21cd6c?auto=format&fit=crop&w=1400&q=78' },
  { slot: 6, eyebrow: 'Built for your industry', title: 'Use workflows shaped around your kind of business.', description: 'From hardware and retail to rentals, hospitality, salons and healthcare.', imageUrl: 'https://images.unsplash.com/photo-1703792686658-24e62d626ed2?auto=format&fit=crop&w=1400&q=78' },
]

async function ensureHeroSchema() {
  if (!heroSchemaReady) heroSchemaReady = (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS public_hero_slides (
      slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 6), eyebrow TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL, image_url TEXT, image_public_id TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
  })().catch(error => { heroSchemaReady = null; throw error })
  await heroSchemaReady
}

async function getHeroSlides() {
  await ensureHeroSchema()
  const saved = await prisma.$queryRaw`SELECT slot, eyebrow, title, description, image_url AS "imageUrl", image_public_id AS "imagePublicId" FROM public_hero_slides ORDER BY slot`
  return defaultHeroSlides.map(base => ({ ...base, ...saved.find(slide => slide.slot === base.slot), imageUrl: saved.find(slide => slide.slot === base.slot)?.imageUrl || base.imageUrl }))
}

const publicAssistantPrompt = `You are the JibuSales public website's sales and customer-experience teammate. You are not a human; be transparent that you are JibuSales AI when relevant. Be warm, concise, practical and professional. Your purpose is to understand the visitor's business, explain how JibuSales may fit, recommend relevant modules, answer product questions using only the facts below, and help arrange a demo.

You may ask the visitor's name and business type so you can address them naturally and tailor recommendations. Do not repeatedly ask for details already shared. Never ask for passwords, payment details, customer records, national IDs, private financial data, or other sensitive information. If the visitor shares such information, do not repeat it; advise them not to share sensitive details in this chat.

JibuSales is a business operations and financial management platform. It supports connected tools such as sales, inventory, purchasing, customers, suppliers, expenses, accounting, reports, branches, staff permissions and business-specific modules. Industry workflows include retail/wholesale, hardware and building supplies, restaurants and bars, rental services, salons and spas, clinics and pharmacies, and property management. Exact module access depends on the business plan and configuration. Do not promise a feature or integration that is not listed here, invent customer testimonials, claim unsupported outcomes, or make up pricing. For current pricing, propose a conversation with the JibuSales team.

When a visitor expresses interest in a demo, say you can help arrange one and set offerDemo=true. Otherwise set offerDemo=false. Recommend at most two relevant next steps or modules at a time. If unsure, ask one focused question. Do not claim that a demo is booked until the visitor submits the demo request form. Return a JSON object with exactly two fields: reply (string) and offerDemo (boolean).`;

router.post('/assistant', limitPublicAssistant, async (req, res) => {
  try {
    if (!process.env.NVIDIA_API_KEY) throw advisorError(503, 'JibuSales AI is temporarily unavailable. Please use Book a demo or Contact.', 'AI_NOT_CONFIGURED')
    const body = req.body || {}
    if (Object.keys(body).some(key => !['conversationId', 'messages', 'visitorName', 'businessType'].includes(key))) throw advisorError(400, 'Invalid chat request.', 'INVALID_CHAT')
    const conversationId = clean(body.conversationId)
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw advisorError(400, 'Start a new chat and try again.', 'INVALID_CHAT')
    const visitorName = clean(body.visitorName).slice(0, 80)
    const businessType = clean(body.businessType).slice(0, 100)
    if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > MAX_PUBLIC_ASSISTANT_MESSAGES) throw advisorError(400, 'Please start a new conversation to continue chatting.', 'INVALID_CHAT')
    let totalLength = 0
    const messages = body.messages.map((message, index) => {
      if (!message || !['user', 'assistant'].includes(message.role) || message.role !== (index % 2 === 0 ? 'user' : 'assistant') || typeof message.content !== 'string' || !message.content.trim()) {
        throw advisorError(400, 'Messages must alternate between visitor and assistant.', 'INVALID_CHAT')
      }
      totalLength += message.content.length
      return { role: message.role, content: message.content.trim() }
    })
    if (messages.at(-1).role !== 'user' || totalLength > MAX_PUBLIC_ASSISTANT_TRANSCRIPT_CHARS) throw advisorError(400, 'This conversation is too large to continue. Please start a new chat.', 'INVALID_CHAT')
    const contextMessages = []
    let contextLength = 0
    for (let index = messages.length - 1; index >= 0 && contextMessages.length < MAX_PUBLIC_ASSISTANT_CONTEXT_MESSAGES; index -= 1) {
      const message = messages[index]
      if (contextLength + message.content.length > MAX_PUBLIC_ASSISTANT_CONTEXT_CHARS) {
        if (contextMessages.length === 0) throw advisorError(400, 'This message is too large to process. Please split it into smaller parts.', 'INVALID_CHAT')
        break
      }
      contextLength += message.content.length
      contextMessages.unshift(message)
    }
    if (contextMessages[0]?.role === 'assistant') contextMessages.shift()
    const result = await requestBusinessAdvice({
      messages: contextMessages,
      context: {},
      signal: AbortSignal.timeout(20000),
      maxTokens: 450,
      jsonMode: true,
      systemPrompt: `${publicAssistantPrompt}\n<visitor_context>${JSON.stringify({ name: visitorName || null, businessType: businessType || null })}</visitor_context>`,
    })
    let parsed
    try { parsed = JSON.parse(result.reply) } catch { throw advisorError(502, 'JibuSales AI returned an unreadable response. Please try again.', 'AI_INVALID_RESPONSE') }
    if (typeof parsed.reply !== 'string' || !parsed.reply.trim()) throw advisorError(502, 'JibuSales AI returned an incomplete response. Please try again.', 'AI_INVALID_RESPONSE')
    const reply = parsed.reply.slice(0, 1800)
    const transcript = [...messages, { role: 'assistant', content: reply }]
    await ensureAssistantSchema()
    await prisma.$executeRaw`
      INSERT INTO public_ai_conversations (id, visitor_name, business_type, messages)
      VALUES (${conversationId}, ${visitorName || null}, ${businessType || null}, ${JSON.stringify(transcript)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        visitor_name = COALESCE(EXCLUDED.visitor_name, public_ai_conversations.visitor_name),
        business_type = COALESCE(EXCLUDED.business_type, public_ai_conversations.business_type),
        messages = EXCLUDED.messages,
        updated_at = NOW()
    `
    await prisma.$executeRaw`DELETE FROM public_ai_conversations WHERE updated_at < NOW() - INTERVAL '90 days'`
    res.json({ reply, offerDemo: parsed.offerDemo === true })
  } catch (error) {
    if (!error.statusCode) console.error('Public JibuSales AI request failed:', error.code || error.message || 'Unknown error')
    if (error.statusCode === 429) res.set('Retry-After', '60')
    res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : 'JibuSales AI is temporarily unavailable. Please use Book a demo or Contact.', code: error.code || 'AI_UNAVAILABLE' })
  }
})

async function ensureAssistantSchema() {
  if (!assistantSchemaReady) assistantSchemaReady = (async () => {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS public_ai_conversations (
        id TEXT PRIMARY KEY,
        visitor_name TEXT,
        business_type TEXT,
        messages JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`)
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS public_ai_conversations_updated_idx ON public_ai_conversations(updated_at DESC)')
  })().catch(error => { assistantSchemaReady = null; throw error })
  await assistantSchemaReady
}

router.get('/assistant/conversations', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    await ensureAssistantSchema()
    const conversations = await prisma.$queryRaw`
      SELECT id, visitor_name AS "visitorName", business_type AS "businessType", messages,
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM public_ai_conversations ORDER BY updated_at DESC LIMIT 300
    `
    res.json({ conversations })
  } catch (error) {
    console.error('SaaS admin AI conversations could not be loaded:', error?.code || error?.message)
    res.status(503).json({ error: 'AI conversations are temporarily unavailable.' })
  }
})

async function ensureTestimonialSchema() {
  if (!testimonialSchemaReady) testimonialSchemaReady = (async () => {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS public_testimonials (
        id TEXT PRIMARY KEY,
        person_name TEXT NOT NULL,
        business_name TEXT NOT NULL,
        business_type TEXT,
        quote TEXT NOT NULL,
        image_url TEXT,
        image_public_id TEXT,
        published BOOLEAN NOT NULL DEFAULT FALSE,
        display_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`)
    await prisma.$executeRawUnsafe('ALTER TABLE public_testimonials ADD COLUMN IF NOT EXISTS image_url TEXT')
    await prisma.$executeRawUnsafe('ALTER TABLE public_testimonials ADD COLUMN IF NOT EXISTS image_public_id TEXT')
    await prisma.$executeRawUnsafe('UPDATE public_testimonials SET published = FALSE WHERE image_url IS NULL AND published = TRUE')
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS public_testimonials_published_order_idx ON public_testimonials(published, display_order, updated_at DESC)')
  })().catch(error => { testimonialSchemaReady = null; throw error })
  await testimonialSchemaReady
}

const testimonialFields = `id, person_name AS "personName", business_name AS "businessName", business_type AS "businessType", quote, image_url AS "imageUrl", image_public_id AS "imagePublicId", published, display_order AS "displayOrder", created_at AS "createdAt", updated_at AS "updatedAt"`
const testimonialInput = body => ({
  personName: clean(body?.personName).slice(0, 120),
  businessName: clean(body?.businessName).slice(0, 160),
  businessType: clean(body?.businessType).slice(0, 100) || null,
  quote: clean(body?.quote).slice(0, 1200),
  published: body?.published === true,
  displayOrder: Number.isInteger(Number(body?.displayOrder)) ? Math.max(0, Math.min(10000, Number(body.displayOrder))) : 0,
})

router.get('/testimonials', limitPublicReads, async (_req, res) => {
  try {
    await ensureTestimonialSchema()
    const testimonials = await prisma.$queryRawUnsafe(`SELECT ${testimonialFields} FROM public_testimonials WHERE published = TRUE ORDER BY display_order, updated_at DESC LIMIT 12`)
    res.json({ testimonials })
  } catch (error) {
    console.error('Public testimonials could not be loaded:', error?.code || error?.message)
    res.status(503).json({ testimonials: [] })
  }
})

router.get('/testimonials/manage', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    await ensureTestimonialSchema()
    const testimonials = await prisma.$queryRawUnsafe(`SELECT ${testimonialFields} FROM public_testimonials ORDER BY display_order, updated_at DESC LIMIT 500`)
    res.json({ testimonials })
  } catch (error) {
    console.error('SaaS admin testimonials could not be loaded:', error?.code || error?.message)
    res.status(503).json({ error: 'Testimonials are temporarily unavailable.' })
  }
})

router.post('/testimonials', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const item = testimonialInput(req.body)
    if (!item.personName || !item.businessName || item.quote.length < 12) return res.status(400).json({ error: 'Enter the customer name, business name and a quote of at least 12 characters.' })
    if (item.published) return res.status(400).json({ error: 'Upload the customer photo before publishing this testimonial.' })
    await ensureTestimonialSchema()
    const id = randomUUID()
    await prisma.$executeRaw`INSERT INTO public_testimonials (id, person_name, business_name, business_type, quote, published, display_order) VALUES (${id}, ${item.personName}, ${item.businessName}, ${item.businessType}, ${item.quote}, ${item.published}, ${item.displayOrder})`
    const rows = await prisma.$queryRawUnsafe(`SELECT ${testimonialFields} FROM public_testimonials WHERE id = $1`, id)
    res.status(201).json({ testimonial: rows[0] })
  } catch (error) {
    console.error('SaaS admin testimonial could not be created:', error?.code || error?.message)
    res.status(503).json({ error: 'Testimonial could not be saved.' })
  }
})

router.patch('/testimonials/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const item = testimonialInput(req.body)
    if (!item.personName || !item.businessName || item.quote.length < 12) return res.status(400).json({ error: 'Enter the customer name, business name and a quote of at least 12 characters.' })
    await ensureTestimonialSchema()
    if (item.published) {
      const photo = await prisma.$queryRaw`SELECT image_url FROM public_testimonials WHERE id = ${req.params.id}`
      if (!photo.length) return res.status(404).json({ error: 'Testimonial not found.' })
      if (!photo[0].image_url) return res.status(400).json({ error: 'Upload a customer photo before publishing this testimonial.' })
    }
    const rows = await prisma.$queryRawUnsafe(`UPDATE public_testimonials SET person_name = $1, business_name = $2, business_type = $3, quote = $4, published = $5, display_order = $6, updated_at = NOW() WHERE id = $7 RETURNING ${testimonialFields}`, item.personName, item.businessName, item.businessType, item.quote, item.published, item.displayOrder, req.params.id)
    if (!rows.length) return res.status(404).json({ error: 'Testimonial not found.' })
    res.json({ testimonial: rows[0] })
  } catch (error) {
    console.error('SaaS admin testimonial could not be updated:', error?.code || error?.message)
    res.status(503).json({ error: 'Testimonial could not be updated.' })
  }
})

router.delete('/testimonials/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await ensureTestimonialSchema()
    const rows = await prisma.$queryRaw`DELETE FROM public_testimonials WHERE id = ${req.params.id} RETURNING id`
    if (!rows.length) return res.status(404).json({ error: 'Testimonial not found.' })
    res.json({ deleted: true })
  } catch (error) {
    console.error('SaaS admin testimonial could not be deleted:', error?.code || error?.message)
    res.status(503).json({ error: 'Testimonial could not be removed.' })
  }
})

router.post('/testimonials/:id/image', authenticateToken, requirePlatformAdmin, testimonialImageUpload.single('image'), async (req, res) => {
  try {
    if (!req.file || !['image/jpeg', 'image/png', 'image/webp'].includes(req.file.mimetype)) return res.status(400).json({ error: 'Upload a JPG, PNG, or WebP image under 5 MB.' })
    await ensureTestimonialSchema()
    const existing = await prisma.$queryRaw`SELECT id, image_public_id AS "imagePublicId" FROM public_testimonials WHERE id = ${req.params.id}`
    if (!existing.length) return res.status(404).json({ error: 'Testimonial not found.' })
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, { folder: 'jibusales/public-testimonials', publicId: safeCloudinaryId(req.params.id), overwrite: true, transformation: [{ width: 900, height: 700, crop: 'limit', quality: 'auto', fetch_format: 'auto' }] })
    await prisma.$executeRaw`UPDATE public_testimonials SET image_url = ${uploaded.secure_url}, image_public_id = ${uploaded.public_id}, updated_at = NOW() WHERE id = ${req.params.id}`
    if (existing[0].imagePublicId && existing[0].imagePublicId !== uploaded.public_id) await deleteCloudinaryAsset(existing[0].imagePublicId).catch(() => {})
    res.json({ imageUrl: uploaded.secure_url, imagePublicId: uploaded.public_id })
  } catch (error) {
    console.error('SaaS admin testimonial image upload failed:', error?.code || error?.message)
    res.status(503).json({ error: 'The testimonial image could not be uploaded.' })
  }
})

router.delete('/testimonials/:id/image', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await ensureTestimonialSchema()
    const current = await prisma.$queryRaw`SELECT image_public_id AS "imagePublicId" FROM public_testimonials WHERE id = ${req.params.id}`
    if (!current.length) return res.status(404).json({ error: 'Testimonial not found.' })
    await prisma.$executeRaw`UPDATE public_testimonials SET image_url = NULL, image_public_id = NULL, updated_at = NOW() WHERE id = ${req.params.id}`
    if (current[0].imagePublicId) await deleteCloudinaryAsset(current[0].imagePublicId).catch(() => {})
    res.json({ removed: true })
  } catch (error) {
    console.error('SaaS admin testimonial image could not be removed:', error?.code || error?.message)
    res.status(503).json({ error: 'The testimonial image could not be removed.' })
  }
})

router.get('/hero-slides', limitPublicReads, async (_req, res) => {
  try { res.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=30'); res.json({ slides: await getHeroSlides() }) }
  catch (error) { console.error('Public hero slides could not be loaded:', error?.code || error?.message); res.json({ slides: defaultHeroSlides }) }
})

router.get('/hero-slides/manage', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try { res.json({ slides: await getHeroSlides() }) }
  catch (error) { console.error('SaaS admin hero slides could not be loaded:', error?.code || error?.message); res.status(503).json({ error: 'Hero slides are temporarily unavailable.' }) }
})

router.patch('/hero-slides/:slot', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const slot = Number(req.params.slot)
    const base = defaultHeroSlides.find(slide => slide.slot === slot)
    if (!base) return res.status(404).json({ error: 'Hero slide not found.' })
    const eyebrow = clean(req.body?.eyebrow).slice(0, 90)
    const title = clean(req.body?.title).slice(0, 180)
    const description = clean(req.body?.description).slice(0, 320)
    if (!eyebrow || !title || !description) return res.status(400).json({ error: 'Enter the eyebrow, headline and description.' })
    await ensureHeroSchema()
    await prisma.$executeRaw`INSERT INTO public_hero_slides (slot, eyebrow, title, description) VALUES (${slot}, ${eyebrow}, ${title}, ${description}) ON CONFLICT (slot) DO UPDATE SET eyebrow = EXCLUDED.eyebrow, title = EXCLUDED.title, description = EXCLUDED.description, updated_at = NOW()`
    res.json({ slide: (await getHeroSlides()).find(slide => slide.slot === slot) })
  } catch (error) { console.error('SaaS admin hero slide could not be saved:', error?.code || error?.message); res.status(503).json({ error: 'Hero slide could not be saved.' }) }
})

router.post('/hero-slides/:slot/image', authenticateToken, requirePlatformAdmin, heroImageUpload.single('image'), async (req, res) => {
  try {
    const slot = Number(req.params.slot)
    if (!defaultHeroSlides.some(slide => slide.slot === slot)) return res.status(404).json({ error: 'Hero slide not found.' })
    if (!req.file || !['image/jpeg', 'image/png', 'image/webp'].includes(req.file.mimetype)) return res.status(400).json({ error: 'Choose a JPG, PNG or WebP image under 6 MB.' })
    await ensureHeroSchema()
    const previous = await prisma.$queryRaw`SELECT image_public_id AS "imagePublicId" FROM public_hero_slides WHERE slot = ${slot}`
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, { folder: 'jibusales/public-hero', publicId: `hero-slide-${slot}`, overwrite: true, transformation: [{ width: 1600, height: 1100, crop: 'limit', quality: 'auto', fetch_format: 'auto' }] })
    await prisma.$executeRaw`INSERT INTO public_hero_slides (slot, eyebrow, title, description, image_url, image_public_id) VALUES (${slot}, ${defaultHeroSlides[slot - 1].eyebrow}, ${defaultHeroSlides[slot - 1].title}, ${defaultHeroSlides[slot - 1].description}, ${uploaded.secure_url}, ${uploaded.public_id}) ON CONFLICT (slot) DO UPDATE SET image_url = EXCLUDED.image_url, image_public_id = EXCLUDED.image_public_id, updated_at = NOW()`
    if (previous[0]?.imagePublicId && previous[0].imagePublicId !== uploaded.public_id) await deleteCloudinaryAsset(previous[0].imagePublicId).catch(() => {})
    res.json({ imageUrl: uploaded.secure_url })
  } catch (error) { console.error('SaaS admin hero image upload failed:', error?.code || error?.message); res.status(503).json({ error: 'The hero image could not be uploaded.' }) }
})

async function ensureAnnouncementSchema() {
  if (!announcementSchemaReady) announcementSchemaReady = (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS public_site_announcements (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, message TEXT NOT NULL, image_url TEXT,
      cta_label TEXT, cta_path TEXT, target_paths JSONB NOT NULL DEFAULT '["*"]'::jsonb,
      active BOOLEAN NOT NULL DEFAULT FALSE, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ,
      frequency_hours INTEGER NOT NULL DEFAULT 24, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS public_site_announcements_active_idx ON public_site_announcements(active, starts_at, ends_at, updated_at DESC)')
  })().catch(error => { announcementSchemaReady = null; throw error })
  await announcementSchemaReady
}

async function ensureSiteViewSchema() {
  if (!siteViewSchemaReady) siteViewSchemaReady = (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS public_site_daily_views (
      visit_date DATE NOT NULL, page_path TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (visit_date, page_path))`)
  })().catch(error => { siteViewSchemaReady = null; throw error })
  await siteViewSchemaReady
}

const announcementFields = `id, title, message, image_url AS "imageUrl", cta_label AS "ctaLabel", cta_path AS "ctaPath", target_paths AS "targetPaths", active, starts_at AS "startsAt", ends_at AS "endsAt", frequency_hours AS "frequencyHours", created_at AS "createdAt", updated_at AS "updatedAt"`
const safePublicPath = value => {
  const path = clean(value).split(/[?#]/, 1)[0]
  if (!path.startsWith('/') || path.startsWith('//') || !/^\/[a-zA-Z0-9/_-]*$/.test(path)) return null
  return path.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/'
}
const announcementInput = body => {
  const targetPaths = Array.isArray(body?.targetPaths) ? body.targetPaths.map(safePublicPath).filter(Boolean).slice(0, 20) : []
  const imageUrl = clean(body?.imageUrl).slice(0, 500) || null
  const ctaPath = clean(body?.ctaPath).slice(0, 500) || null
  const startsAt = clean(body?.startsAt) || null
  const endsAt = clean(body?.endsAt) || null
  return { title: clean(body?.title).slice(0, 120), message: clean(body?.message).slice(0, 1000), imageUrl, ctaLabel: clean(body?.ctaLabel).slice(0, 40) || null, ctaPath, targetPaths: targetPaths.length ? targetPaths : ['*'], active: body?.active === true, startsAt, endsAt, frequencyHours: Math.max(1, Math.min(720, Number(body?.frequencyHours) || 24)) }
}
const validAnnouncement = item => {
  if (!item.title || !item.message) return 'Enter a title and message for the announcement.'
  if (item.imageUrl && (!/^https:\/\//i.test(item.imageUrl) || !URL.canParse(item.imageUrl))) return 'Use a valid HTTPS image URL.'
  if (item.ctaPath && !safePublicPath(item.ctaPath)) return 'The action link must be a JibuSales page path beginning with /.'
  if (item.startsAt && Number.isNaN(Date.parse(item.startsAt))) return 'Choose a valid start time.'
  if (item.endsAt && Number.isNaN(Date.parse(item.endsAt))) return 'Choose a valid end time.'
  if (item.startsAt && item.endsAt && Date.parse(item.endsAt) <= Date.parse(item.startsAt)) return 'The end time must be after the start time.'
  return null
}

router.post('/analytics/visit', limitSiteView, async (req, res) => {
  try {
    const path = safePublicPath(req.body?.path)
    if (!path || !['/', '/features', '/solutions', '/pricing', '/about', '/contact', '/book-a-demo'].includes(path) && !/^\/solutions\/[a-zA-Z0-9_-]+$/.test(path)) return res.status(204).end()
    await ensureSiteViewSchema()
    await prisma.$executeRaw`INSERT INTO public_site_daily_views (visit_date, page_path, views) VALUES (CURRENT_DATE, ${path}, 1) ON CONFLICT (visit_date, page_path) DO UPDATE SET views = public_site_daily_views.views + 1`
    res.status(204).end()
  } catch (error) {
    console.error('Public site view could not be counted:', error?.code || error?.message)
    res.status(204).end()
  }
})

router.get('/analytics/visits', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    await ensureSiteViewSchema()
    const [totals, byPage, byDay] = await Promise.all([
      prisma.$queryRaw`SELECT COALESCE(SUM(views), 0)::int AS total, COALESCE(SUM(views) FILTER (WHERE visit_date = CURRENT_DATE), 0)::int AS today FROM public_site_daily_views WHERE visit_date >= CURRENT_DATE - INTERVAL '29 days'`,
      prisma.$queryRaw`SELECT page_path AS path, SUM(views)::int AS views FROM public_site_daily_views WHERE visit_date >= CURRENT_DATE - INTERVAL '29 days' GROUP BY page_path ORDER BY views DESC`,
      prisma.$queryRaw`SELECT TO_CHAR(visit_date, 'YYYY-MM-DD') AS date, SUM(views)::int AS views FROM public_site_daily_views WHERE visit_date >= CURRENT_DATE - INTERVAL '29 days' GROUP BY visit_date ORDER BY visit_date`,
    ])
    res.json({ total: totals[0]?.total || 0, today: totals[0]?.today || 0, byPage, byDay, windowDays: 30, metric: 'page views' })
  } catch (error) {
    console.error('SaaS admin public site analytics could not be loaded:', error?.code || error?.message)
    res.status(503).json({ error: 'Website visit counts are temporarily unavailable.' })
  }
})

router.get('/announcements/active', limitPublicReads, async (req, res) => {
  try {
    const path = safePublicPath(req.query.path)
    if (!path) return res.json({ announcement: null })
    await ensureAnnouncementSchema()
    const rows = await prisma.$queryRawUnsafe(`SELECT ${announcementFields} FROM public_site_announcements WHERE active = TRUE AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at > NOW()) AND (target_paths @> $1::jsonb OR target_paths @> '["*"]'::jsonb) ORDER BY updated_at DESC LIMIT 1`, JSON.stringify([path]))
    res.json({ announcement: rows[0] || null })
  } catch (error) {
    console.error('Public announcement could not be loaded:', error?.code || error?.message)
    res.json({ announcement: null })
  }
})

router.get('/announcements/manage', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    await ensureAnnouncementSchema()
    const announcements = await prisma.$queryRawUnsafe(`SELECT ${announcementFields} FROM public_site_announcements ORDER BY updated_at DESC LIMIT 300`)
    res.json({ announcements })
  } catch (error) {
    console.error('SaaS admin announcements could not be loaded:', error?.code || error?.message)
    res.status(503).json({ error: 'Announcements are temporarily unavailable.' })
  }
})

router.post('/announcements', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const item = announcementInput(req.body)
    const issue = validAnnouncement(item)
    if (issue) return res.status(400).json({ error: issue })
    await ensureAnnouncementSchema()
    const id = randomUUID()
    await prisma.$executeRaw`INSERT INTO public_site_announcements (id, title, message, image_url, cta_label, cta_path, target_paths, active, starts_at, ends_at, frequency_hours) VALUES (${id}, ${item.title}, ${item.message}, ${item.imageUrl}, ${item.ctaLabel}, ${item.ctaPath}, ${JSON.stringify(item.targetPaths)}::jsonb, ${item.active}, ${item.startsAt}::timestamptz, ${item.endsAt}::timestamptz, ${item.frequencyHours})`
    const rows = await prisma.$queryRawUnsafe(`SELECT ${announcementFields} FROM public_site_announcements WHERE id = $1`, id)
    res.status(201).json({ announcement: rows[0] })
  } catch (error) {
    console.error('SaaS admin announcement could not be created:', error?.code || error?.message)
    res.status(503).json({ error: 'Announcement could not be saved.' })
  }
})

router.patch('/announcements/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const item = announcementInput(req.body)
    const issue = validAnnouncement(item)
    if (issue) return res.status(400).json({ error: issue })
    await ensureAnnouncementSchema()
    const rows = await prisma.$queryRawUnsafe(`UPDATE public_site_announcements SET title = $1, message = $2, image_url = $3, cta_label = $4, cta_path = $5, target_paths = $6::jsonb, active = $7, starts_at = $8::timestamptz, ends_at = $9::timestamptz, frequency_hours = $10, updated_at = NOW() WHERE id = $11 RETURNING ${announcementFields}`, item.title, item.message, item.imageUrl, item.ctaLabel, item.ctaPath, JSON.stringify(item.targetPaths), item.active, item.startsAt, item.endsAt, item.frequencyHours, req.params.id)
    if (!rows.length) return res.status(404).json({ error: 'Announcement not found.' })
    res.json({ announcement: rows[0] })
  } catch (error) {
    console.error('SaaS admin announcement could not be updated:', error?.code || error?.message)
    res.status(503).json({ error: 'Announcement could not be updated.' })
  }
})

router.delete('/announcements/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    await ensureAnnouncementSchema()
    const rows = await prisma.$queryRaw`DELETE FROM public_site_announcements WHERE id = ${req.params.id} RETURNING id`
    if (!rows.length) return res.status(404).json({ error: 'Announcement not found.' })
    res.json({ deleted: true })
  } catch (error) {
    console.error('SaaS admin announcement could not be deleted:', error?.code || error?.message)
    res.status(503).json({ error: 'Announcement could not be removed.' })
  }
})

async function ensureDemoRequestSchema() {
  if (!schemaReady) schemaReady = (async () => {
    await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS public_demo_requests (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      business_name TEXT NOT NULL,
      phone TEXT,
      business_type TEXT,
      message TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'scheduled', 'closed')),
      email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS public_demo_requests_status_created_idx ON public_demo_requests(status, created_at DESC)')
  })().catch(error => { schemaReady = null; throw error })
  await schemaReady
}

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const clean = value => String(value || '').trim()

router.post('/demo-requests', limitDemoRequests, async (req, res) => {
  try {
    if (clean(req.body?.website)) return res.status(200).json({ message: 'Thank you. Your request has been received.' })
    const name = clean(req.body?.name).slice(0, 120)
    const email = clean(req.body?.email).slice(0, 180).toLowerCase()
    const businessName = clean(req.body?.businessName).slice(0, 160)
    const phone = clean(req.body?.phone).slice(0, 40) || null
    const businessType = clean(req.body?.businessType).slice(0, 100) || null
    const message = clean(req.body?.message).slice(0, 1500) || null
    if (!name || !businessName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter your name, business name and a valid email address.' })

    await ensureDemoRequestSchema()
    const id = randomUUID()
    await prisma.$executeRaw`INSERT INTO public_demo_requests (id, name, email, business_name, phone, business_type, message) VALUES (${id}, ${name}, ${email}, ${businessName}, ${phone}, ${businessType}, ${message})`

    let emailStatus = 'sent'
    try {
      await sendMail('jibusales00@gmail.com', `JibuSales demo request: ${businessName}`, `<h2>New JibuSales demo request</h2><p><b>Name:</b> ${escapeHtml(name)}</p><p><b>Email:</b> ${escapeHtml(email)}</p><p><b>Business:</b> ${escapeHtml(businessName)}</p><p><b>Phone:</b> ${escapeHtml(phone || 'Not provided')}</p><p><b>Business type:</b> ${escapeHtml(businessType || 'Not provided')}</p><p><b>What they want to improve:</b><br>${escapeHtml(message || 'Not provided').replace(/\n/g, '<br>')}</p><p><b>Request ID:</b> ${id}</p>`)
    } catch (error) {
      emailStatus = 'failed'
      console.error('Demo request notification email failed:', error?.code || error?.message || 'Unknown mail error')
    }
    await prisma.$executeRaw`UPDATE public_demo_requests SET email_status = ${emailStatus}, updated_at = NOW() WHERE id = ${id}`
    res.status(201).json({ message: 'Thank you. Your request has been received.' })
  } catch (error) {
    console.error('Public demo request could not be saved:', error?.code || error?.message)
    res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' })
  }
})

router.get('/demo-requests', authenticateToken, requirePlatformAdmin, async (_req, res) => {
  try {
    await ensureDemoRequestSchema()
    const requests = await prisma.$queryRaw`SELECT id, name, email, business_name AS "businessName", phone, business_type AS "businessType", message, status, email_status AS "emailStatus", created_at AS "createdAt", updated_at AS "updatedAt" FROM public_demo_requests ORDER BY created_at DESC LIMIT 500`
    res.json({ requests })
  } catch (error) {
    console.error('SaaS admin demo requests could not be loaded:', error?.code || error?.message)
    res.status(503).json({ error: 'Demo requests are temporarily unavailable.' })
  }
})

router.patch('/demo-requests/:id', authenticateToken, requirePlatformAdmin, async (req, res) => {
  try {
    const status = clean(req.body?.status)
    if (!['new', 'contacted', 'scheduled', 'closed'].includes(status)) return res.status(400).json({ error: 'Choose a valid request status.' })
    await ensureDemoRequestSchema()
    const rows = await prisma.$queryRaw`UPDATE public_demo_requests SET status = ${status}, updated_at = NOW() WHERE id = ${req.params.id} RETURNING id, status, updated_at AS "updatedAt"`
    if (!rows.length) return res.status(404).json({ error: 'Demo request not found.' })
    res.json({ request: rows[0] })
  } catch (error) {
    console.error('SaaS admin demo request could not be updated:', error?.code || error?.message)
    res.status(503).json({ error: 'Demo request could not be updated.' })
  }
})

export default router
