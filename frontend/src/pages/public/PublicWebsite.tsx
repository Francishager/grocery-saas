import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ArrowDownRight, ArrowRight, BarChart3, Check, CircleDollarSign, ClipboardCheck, Hammer, Menu, ShieldCheck, Sparkles, Store, Users, X } from 'lucide-react'
import PublicSalesAssistant from './PublicSalesAssistant'
import AdvisorMarkdown from '@/components/AdvisorMarkdown'
import PublicAnnouncementPopup from './PublicAnnouncementPopup'
import './public-website.css'

type PublicPage = 'home' | 'features' | 'solutions' | 'industry' | 'pricing' | 'about' | 'contact' | 'demo'
const industries = [
  { slug: 'retail', title: 'Retail, supermarket & wholesale', text: 'Fast checkout, bulk stock, supplier purchasing, customer credit and branch-wide visibility.', icon: Store },
  { slug: 'hardware', title: 'Hardware & building supplies', text: 'Track varied stock, units, purchasing, counter sales and customer balances.', icon: Hammer },
  { slug: 'restaurants-bars', title: 'Restaurants, cafés, bars & fast food', text: 'Menus, orders, tables, tabs, recipes, staff and daily takings in one flow.', icon: ClipboardCheck },
  { slug: 'financial-services', title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments, commissions and end-of-day reconciliation.', icon: CircleDollarSign },
  { slug: 'rental-services', title: 'Rental services', text: 'Manage hire items, bookings, returns, deposits and rental receivables.', icon: CircleDollarSign },
  { slug: 'salons-spas', title: 'Salons, spas & personal care', text: 'Appointments, walk-ins, chairs, stylists and service commissions.', icon: Users },
  { slug: 'clinics-pharmacies', title: 'Clinics, pharmacies & healthcare', text: 'Connect patient workflows and prescriptions with pharmacy fulfilment.', icon: ShieldCheck },
  { slug: 'property-management', title: 'Property management', text: 'Track properties, units, tenants, rent periods, collections and arrears.', icon: BarChart3 },
  { slug: 'education', title: 'Schools & training institutes', text: 'Students, courses, fee structures, term billing and balance follow-up.', icon: Users },
  { slug: 'manufacturing', title: 'Manufacturing & production', text: 'Bills of materials, production orders, wastage tracking and true cost of goods.', icon: Hammer },
  { slug: 'fuel-stations', title: 'Fuel stations', text: 'Pump and nozzle management, meter readings, fuel sales and shift reconciliation.', icon: Store },
  { slug: 'agriculture', title: 'Agriculture & farming', text: 'Harvest records, crop tracking, input costs and seasonal stock.', icon: Store },
  { slug: 'professional-services', title: 'Services, repairs & consultancies', text: 'Appointments, work orders, quotes, service billing and client records.', icon: ClipboardCheck },
]
const moduleGroups = [
  { title: 'Sell at the counter', text: 'A point of sale built for speed — barcode scanning, quick-add items, held sales, returns, split payments and printed or digital receipts on any device.', chips: ['Point of sale', 'Barcode & quick-add', 'Held sales & returns', 'Promotions & discounts', 'Offline selling'] },
  { title: 'Know your stock', text: 'Inventory that stays honest — quantities, units of measure, expiry tracking, low-stock alerts, supplier purchasing and transfers between branches.', chips: ['Stock control', 'Multi-unit selling', 'Suppliers & POs', 'Expiry tracking', 'Stock transfers'] },
  { title: 'Run food & hospitality', text: 'Purpose-built workflows for kitchens and bars — table orders, kitchen flow, recipes that deduct ingredients, tabs for regulars and waiter accounts.', chips: ['Restaurant orders', 'Tables & tabs', 'Recipes & production', 'Waiter portal', 'Combo meals'] },
  { title: 'Move money like an agent', text: 'Agent banking without the guesswork — float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation against physical counts.', chips: ['Float accounts', 'Mobile money rails', 'Bill payments', 'Commissions', 'Day close & statements'] },
  { title: 'Make, rent & fuel', text: 'Beyond the counter — manufacture goods from bills of materials, rent out equipment with deposits, or run fuel pumps with shift reconciliation.', chips: ['Manufacturing', 'Bill of materials', 'Rentals & deposits', 'Fuel pumps', 'Wastage tracking'] },
  { title: 'Bill and collect', text: 'Get paid what you are owed — invoices, quotes, customer credit limits, group pricing, receivables aging and supplier payables.', chips: ['Invoices & quotes', 'Receivables', 'Payables', 'Customer groups', 'Credit limits'] },
  { title: 'Keep the books', text: 'Accounting your accountant will approve — chart of accounts, journals, expenses, tax/VAT reports, trial balance and financial statements.', chips: ['Chart of accounts', 'Journal entries', 'Expenses', 'VAT & tax reports', 'P&L & balance sheet'] },
  { title: 'See everything', text: 'Reports that answer real questions — daily business reports, sales trends, stock valuation, customer and supplier balances, branch comparison.', chips: ['Daily business report', 'Sales analytics', 'Inventory reports', 'Financial reports', 'Branch comparison'] },
  { title: 'Run the team', text: 'Accountable collaboration — role-based permissions, branch-scoped access, activity logs, CRM, planner, messaging and subscription management.', chips: ['Staff & roles', 'Granular permissions', 'Branches', 'CRM & planner', 'Business messaging'] },
]
const industryDetails: Record<string, { intro: string; modules: string[]; steps: string[]; outcomes: { title: string; text: string }[] }> = {
  'retail': {
    intro: 'From a single shop to a multi-branch retail group, JibuSales keeps checkout fast and the back office honest.',
    modules: ['Point of sale', 'Inventory & units', 'Supplier purchasing', 'Customer credit', 'Promotions', 'Daily business report'],
    steps: ['Add products with prices, units and barcodes', 'Sell at the counter with cash, card or mobile money', 'Reorder from suppliers when stock runs low', 'Close the day and see exactly what came in and went out'],
    outcomes: [{ title: 'No more stock-outs or dead stock', text: 'Low-stock alerts and purchasing keep shelves full without over-ordering.' }, { title: 'Every sale accounted for', text: 'Each transaction ties to a receipt, a customer and a report.' }, { title: 'Branch visibility', text: 'The owner sees performance across locations without visiting.' }],
  },
  'hardware': {
    intro: 'Hardware moves in odd units and big tickets — JibuSales tracks it all without slowing the counter.',
    modules: ['Point of sale', 'Multi-unit selling', 'Bulk & counter pricing', 'Customer credit accounts', 'Supplier purchase orders', 'Receivables'],
    steps: ['Set up items in pieces, boxes, lengths or kilos', 'Sell by the unit that fits the customer', 'Record credit sales against the customer account', 'Follow up balances and supplier payments from reports'],
    outcomes: [{ title: 'Complex stock, simple numbers', text: 'Odd units and bulk pricing become clean records at the counter.' }, { title: 'Credit stays collectible', text: 'Customer balances and reminders keep debt from disappearing.' }, { title: 'Purchasing matches demand', text: 'Reorder from real sales data, not guesswork.' }],
  },
  'restaurants-bars': {
    intro: 'Tables, tabs, recipes and staff — the full service flow for kitchens, cafés, bars and fast-food counters.',
    modules: ['Table orders', 'Kitchen workflow', 'Recipes & production', 'Tabs for regulars', 'Waiter portal', 'Daily takings'],
    steps: ['Set up menu items, categories and recipes', 'Take orders by table or counter', 'Kitchen prepares while stock deducts automatically', 'Settle tabs, print receipts and review the day'],
    outcomes: [{ title: 'Faster, cleaner service', text: 'Tables, tabs and kitchen flow cut errors and wait times.' }, { title: 'Ingredients tracked for real', text: 'Recipes deduct stock automatically — usage is measured, not estimated.' }, { title: 'Accountable takings', text: 'Staff sales reconcile at day close.' }],
  },
  'financial-services': {
    intro: 'Run an agent banking or mobile-money service with float accounts you can trust — even on your busiest day.',
    modules: ['Float accounts', 'Deposits & withdrawals', 'Bill payments', 'Commissions', 'Day-close reconciliation', 'Float statements'],
    steps: ['Register each float with its real opening balance', 'Record transactions as they happen — or enter an end-of-day summary', 'Watch the float move automatically per transaction', 'Close the day: counted vs expected, post variance adjustments'],
    outcomes: [{ title: 'Float balance tells the truth', text: 'Every transaction moves the float — expected always equals recorded.' }, { title: 'Busy days stay complete', text: 'End-of-day summaries capture totals without per-transaction entry.' }, { title: 'Shrinkage gets explained', text: 'Day-close variances are recorded, not hidden.' }],
  },
  'rental-services': {
    intro: 'Hire out equipment and spaces with bookings, deposits and returns tracked end to end.',
    modules: ['Rental bookings', 'Deposits', 'Return tracking', 'Rental receivables', 'Service billing', 'Reports'],
    steps: ['List hire items with daily or weekly rates', 'Book customers and collect deposits', 'Track due-back dates and returns', 'Invoice overdue rentals and collect balances'],
    outcomes: [{ title: 'Nothing untracked', text: 'Every item out on hire has a booking, a deposit and a due-back date.' }, { title: 'Overdues stay visible', text: 'Reports surface late returns and unpaid rentals.' }, { title: 'One set of books', text: 'Rental income, deposits and expenses join the same accounts as everything else.' }],
  },
  'salons-spas': {
    intro: 'Appointments, walk-ins and staff commissions for salons, spas, barbers and personal-care businesses.',
    modules: ['Appointments', 'Walk-in queue', 'Staff & chairs', 'Service packages', 'Commissions', 'Customer records'],
    steps: ['Define services, prices and durations', 'Book appointments or serve walk-ins', 'Assign work to stylists and therapists', 'Review commissions and daily takings'],
    outcomes: [{ title: 'No more paper diary', text: 'Appointments and walk-ins are booked, served and billed in one flow.' }, { title: 'Measurable staff performance', text: 'Commissions and daily takings show who delivers.' }, { title: 'Clients remembered', text: 'Visit history and preferences stay on record for repeat business.' }],
  },
  'clinics-pharmacies': {
    intro: 'Connect patient care with dispensing — appointments, prescriptions and pharmacy stock in one place.',
    modules: ['Appointments', 'Patient records', 'Prescriptions', 'Pharmacy stock', 'Dispensing', 'Reports'],
    steps: ['Register patients and book appointments', 'Record prescriptions against the visit', 'Dispense from pharmacy stock at the counter', 'Review daily dispensing and balances'],
    outcomes: [{ title: 'History travels with the patient', text: 'Visits, prescriptions and dispensing link to one record.' }, { title: 'Controlled stock accountable', text: 'Dispensing is recorded against prescriptions — nothing vanishes.' }, { title: 'One system, both sides', text: 'Clinic workflow and pharmacy fulfilment share the same data.' }],
  },
  'property-management': {
    intro: 'Units, tenants, rent schedules and arrears — property portfolios without the spreadsheet.',
    modules: ['Properties & units', 'Tenant records', 'Rent schedules', 'Collections', 'Arrears reports', 'Maintenance'],
    steps: ['Add properties, buildings and units', 'Register tenants and lease terms', 'Generate rent for each period', 'Collect payments and chase arrears from reports'],
    outcomes: [{ title: 'Rent stops slipping', text: 'Schedules, collections and reminders keep payments on time.' }, { title: 'Arrears visible early', text: 'Aging reports flag problem tenants before balances grow.' }, { title: 'Portfolio in one view', text: 'Occupancy, collections and arrears at a glance.' }],
  },
  'education': {
    intro: 'Students, courses, fee structures and term billing for schools and training institutes.',
    modules: ['Student records', 'Courses & classes', 'Fee structures', 'Term billing', 'Balance follow-up', 'Reports'],
    steps: ['Set up courses, classes and fee structures', 'Register students and their enrolments', 'Bill fees per term or month', 'Track balances and send reminders'],
    outcomes: [{ title: 'Systematic fee collection', text: 'Term billing and reminders replace chasing fees manually.' }, { title: 'Balances one click away', text: 'Every student payment status is instantly visible.' }, { title: 'Reports that help', text: 'Collection rates and outstanding balances for owners and bursars.' }],
  },
  'manufacturing': {
    intro: 'Turn raw materials into finished goods with real cost tracking — recipes at industrial scale.',
    modules: ['Bill of materials', 'Production orders', 'Wastage tracking', 'Material issues', 'Finished goods', 'Cost reports'],
    steps: ['Define products and their material recipes', 'Raise production orders for the batch', 'Issue raw materials and record wastage', 'Sell finished goods with true cost known'],
    outcomes: [{ title: 'Real cost per unit', text: 'Bills of materials give true production cost — not estimates.' }, { title: 'Wastage exposed', text: 'Material loss is recorded, not absorbed silently.' }, { title: 'One stock for all', text: 'Raw materials, work-in-progress and finished goods share one inventory.' }],
  },
  'fuel-stations': {
    intro: 'Pump-level control for fuel stations — nozzles, meter readings and shift reconciliation.',
    modules: ['Pump & nozzle setup', 'Meter readings', 'Fuel sales', 'Shift reconciliation', 'Stock per product', 'Daily reports'],
    steps: ['Configure pumps, nozzles and fuel grades', 'Record meter readings each shift', 'Sell fuel through the POS', 'Reconcile expected vs actual per shift'],
    outcomes: [{ title: 'Pump shrinkage visible', text: 'Meter readings vs sales expose losses at the nozzle.' }, { title: 'Clean shift closes', text: 'Expected vs actual reconciles every shift — no surprises.' }, { title: 'Stock and cash agree', text: 'Fuel movements and takings reconcile daily.' }],
  },
  'agriculture': {
    intro: 'From input costs to harvest — track crops, stock and seasonal sales for farms and agro-dealers.',
    modules: ['Crop & harvest records', 'Input costing', 'Seasonal stock', 'Weigh-based selling', 'Customer credit', 'Reports'],
    steps: ['Record crops, seasons and expected yields', 'Track inputs like seed, feed and fertilizer', 'Weigh and sell harvest or produce', 'Review margins per crop and customer'],
    outcomes: [{ title: 'Know what earns', text: 'Input costs vs harvest revenue shows true margin per crop.' }, { title: 'Seasonal stock planned', text: 'Planting and selling decisions use real data.' }, { title: 'Harvest reconciles', text: 'Weighed sales tie back to recorded stock.' }],
  },
  'professional-services': {
    intro: 'Quotes, work orders and service billing for repair shops, consultancies and service businesses.',
    modules: ['Appointments', 'Work orders', 'Quotes & estimates', 'Service billing', 'Client records', 'Staff commissions'],
    steps: ['Define your services and rates', 'Take appointments or walk-in work orders', 'Quote, approve and complete the job', 'Invoice and collect — track every client'],
    outcomes: [{ title: 'Every job billed', text: 'Quote, work order, invoice, payment — nothing dropped.' }, { title: 'Client history compounds', text: 'Records turn one-off jobs into repeat business.' }, { title: 'Service revenue in the books', text: 'Billing joins sales, expenses and reports automatically.' }],
  },
}
const defaultHeroSlides = [
  { slot: 1, eyebrow: 'See the whole business', title: 'Bring everyday business into one clear view.', description: 'Connect sales, stock and money movements so the next decision is easier to make.', imageUrl: 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=1400&q=78' },
  { slot: 2, eyebrow: 'Sales and customers', title: 'Make every customer interaction count.', description: 'Keep sales activity and customer records connected across your team.', imageUrl: 'https://images.unsplash.com/photo-1556740758-90de374c12ad?auto=format&fit=crop&w=1400&q=78' },
  { slot: 3, eyebrow: 'Stock with confidence', title: 'Know what is moving and what needs attention.', description: 'Track inventory, purchasing and product movement with useful detail.', imageUrl: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1400&q=78' },
  { slot: 4, eyebrow: 'One team, clear roles', title: 'Give your people the tools and access they need.', description: 'Coordinate branches and staff with role-based permissions and shared workflows.', imageUrl: 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&w=1400&q=78' },
  { slot: 5, eyebrow: 'Financial visibility', title: 'Turn daily activity into a clearer financial picture.', description: 'Bring accounting, cash, receivables and reporting closer to the work.', imageUrl: 'https://images.unsplash.com/photo-1554224155-8d04cb21cd6c?auto=format&fit=crop&w=1400&q=78' },
  { slot: 6, eyebrow: 'Built for your industry', title: 'Use workflows shaped around your kind of business.', description: 'From hardware and retail to rentals, hospitality, salons and healthcare.', imageUrl: 'https://images.unsplash.com/photo-1703792686658-24e62d626ed2?auto=format&fit=crop&w=1400&q=78' },
]

const publicSeo: Record<PublicPage, { title: string; description: string; keywords: string }> = {
  home: { title: 'JibuSales | Business Management Software for Growing Businesses', description: 'Manage sales, inventory, purchasing, customers, accounting, agent banking and branches in one connected business management platform.', keywords: 'business management software, SME software, sales and inventory software, accounting platform, financial services software, agent banking software, business operations software' },
  features: { title: 'Business Management Features | JibuSales', description: 'Explore JibuSales modules for sales, inventory, purchasing, restaurant service, manufacturing, rentals, financial services, accounting, receivables, reporting and teams.', keywords: 'sales software, inventory management, accounting software, agent banking software, manufacturing software, rental management software, business reporting, team permissions' },
  solutions: { title: 'Industry Business Software Solutions | JibuSales', description: 'Discover connected business management workflows for retail, hardware, hospitality, financial services, manufacturing, education, fuel, agriculture, rentals, salons, healthcare and property management.', keywords: 'industry business software, retail software, hardware business software, agent banking software, manufacturing software, school management software, fuel station software, rental management, salon software, clinic management' },
  industry: { title: 'Industry Business Management Software | JibuSales', description: 'See how JibuSales connects daily workflows and financial visibility for your industry.', keywords: 'industry management software, business operations, accounting and operations platform' },
  pricing: { title: 'Plans and Pricing | JibuSales', description: 'Find a JibuSales plan shaped around your business modules, team size and branch requirements.', keywords: 'business software pricing, SME software plans, business management subscription' },
  about: { title: 'About JibuSales | Business Technology for Growing Teams', description: 'Learn how JibuSales helps businesses connect daily operations, financial records and team accountability.', keywords: 'about JibuSales, African business software, business technology, SME operations' },
  contact: { title: 'Contact JibuSales | Talk About Your Business', description: 'Contact the JibuSales team to ask a question or discuss the right business management setup.', keywords: 'contact JibuSales, business software support, business management demo' },
  demo: { title: 'Book a JibuSales Demo | See Your Business Workflows', description: 'Request a personalized JibuSales walkthrough for your business type, team and operating workflows.', keywords: 'JibuSales demo, business software demonstration, business management platform demo' },
}

function upsertMeta(selector: string, attribute: 'name' | 'property', key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(selector)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.appendChild(element)
  }
  element.content = content
}

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false)
  const links = [['Features', '/features'], ['Solutions', '/solutions'], ['Pricing', '/pricing'], ['About', '/about'], ['Contact', '/contact']] as const
  return <header className="public-header"><div className="public-nav-wrap">
    <Link to="/" className="public-brand" aria-label="JibuSales home"><img src="/jibusales_logo.svg" alt="" /><span>jibuSales</span></Link>
    <button className="public-menu-toggle" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMenuOpen(value => !value)}>{menuOpen ? <X /> : <Menu />}</button>
    <nav className={menuOpen ? 'public-nav public-nav-open' : 'public-nav'} aria-label="Main navigation">
      {links.map(([label, to]) => <Link key={to} to={to} onClick={() => setMenuOpen(false)}>{label}</Link>)}
      <a className="public-nav-login" href="https://core.jibusales.app/login">Log in</a>
      <Link className="public-button public-button-small" to="/book-a-demo" onClick={() => setMenuOpen(false)}>Book a demo <ArrowRight size={16} /></Link>
    </nav>
  </div></header>
}

export function Footer() {
  return <footer className="public-footer"><div className="public-footer-inner">
    <Link to="/" className="public-brand"><img src="/jibusales_logo.svg" alt="" /><span>jibuSales</span></Link><p>Business operations and financial management, connected.</p>
    <div className="public-footer-links"><Link to="/features">Features</Link><Link to="/solutions">Solutions</Link><Link to="/pricing">Pricing</Link><Link to="/about">About</Link><Link to="/contact">Contact</Link><a href="https://core.jibusales.app/login">Log in</a></div>
    <small>© {new Date().getFullYear()} JibuSales</small>
  </div></footer>
}

function DemoForm() {
  const [searchParams] = useSearchParams()
  const [submitted, setSubmitted] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(''); setBusy(true)
    const form = event.currentTarget; const payload = Object.fromEntries(new FormData(form).entries())
    try {
      const response = await fetch('/api/public/demo-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || 'We could not submit your request. Please try again.')
      setSubmitted(true); form.reset()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'We could not submit your request. Please try again.') }
    finally { setBusy(false) }
  }
  if (submitted) return <div className="demo-success" role="status"><span><Check /></span><h2>Thanks for reaching out.</h2><p>Your demo request is with our team. We’ll contact you to arrange a time.</p><Link to="/" className="public-text-link">Back to JibuSales <ArrowRight size={16} /></Link></div>
  return <form className="demo-form" onSubmit={submit}><div className="demo-form-grid">
    <label>Your name<input name="name" autoComplete="name" required maxLength={120} defaultValue={searchParams.get('name') || ''} placeholder="Full name" /></label>
    <label>Work email<input name="email" autoComplete="email" type="email" required maxLength={180} placeholder="you@business.com" /></label>
    <label>Business name<input name="businessName" autoComplete="organization" required maxLength={160} defaultValue={searchParams.get('businessName') || ''} placeholder="Business name" /></label>
    <label>Phone number<input name="phone" autoComplete="tel" type="tel" maxLength={40} placeholder="Country code + number" /></label>
    <label className="demo-form-wide">Business type<select name="businessType" defaultValue={searchParams.get('businessType') || ''}><option value="" disabled>Select the closest fit</option>{industries.map(item => <option key={item.slug} value={item.title}>{item.title}</option>)}<option value="Other">Other</option></select></label>
    <label className="demo-form-wide">What would you like to improve?<textarea name="message" rows={4} maxLength={1500} placeholder="Tell us briefly about your business and what you want to manage better." /></label>
    <label className="demo-honeypot" aria-hidden="true">Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label>
  </div>{error && <p className="demo-error" role="alert">{error}</p>}<div className="demo-form-submit"><button className="public-button" type="submit" disabled={busy}>{busy ? 'Sending request…' : 'Request a demo'} <ArrowRight size={17} /></button><small>We’ll only use these details to respond to your request.</small></div></form>
}

function HomePage() {
  const [slides, setSlides] = useState(defaultHeroSlides)
  const [activeSlide, setActiveSlide] = useState(0)
  const [rotationPaused, setRotationPaused] = useState(false)
  useEffect(() => {
    let active = true
    fetch('/api/public/hero-slides').then(response => response.ok ? response.json() : null).then(data => {
      if (active && Array.isArray(data?.slides) && data.slides.length === 6) setSlides(data.slides)
    }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (rotationPaused) return
    const timer = window.setInterval(() => {
      if (!document.hidden) setActiveSlide(index => (index + 1) % slides.length)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [slides.length, rotationPaused])
  return <>
    <section className="public-hero"><div className="public-hero-visual public-hero-slideshow" aria-live="off" onMouseEnter={() => setRotationPaused(true)} onMouseLeave={() => setRotationPaused(false)} onFocus={() => setRotationPaused(true)} onBlur={() => setRotationPaused(false)}>{[activeSlide, (activeSlide + 1) % slides.length].map((index, visibleIndex) => { const slide = slides[index]; return <img key={slide.slot} className={`hero-slide-image${visibleIndex === 0 ? ' hero-slide-active' : ''}`} src={slide.imageUrl} alt={visibleIndex === 0 ? slide.title : ''} aria-hidden={visibleIndex !== 0} width="1400" height="1050" loading={visibleIndex === 0 ? 'eager' : 'lazy'} fetchPriority={visibleIndex === 0 && activeSlide === 0 ? 'high' : 'auto'} decoding="async" /> })}<div className="hero-slide-copy" key={slides[activeSlide]?.slot}><span>{slides[activeSlide]?.eyebrow}</span><h2>{slides[activeSlide]?.title}</h2><p>{slides[activeSlide]?.description}</p></div></div></section>
    <section className="public-hero-copy-band"><div className="public-hero-copy"><span className="public-eyebrow"><Sparkles size={15} /> One connected business platform</span><h1>Run your business with a clearer view.</h1><p>JibuSales brings daily operations and financial records together, helping your team stay organized as your business grows.</p><div className="public-hero-actions"><Link to="/book-a-demo" className="public-button">Book a demo <ArrowRight size={17} /></Link><Link to="/features" className="public-button-secondary">Explore the platform <ArrowDownRight size={17} /></Link></div><div className="public-proof-line"><span><Check size={15} /> Connected operations</span><span><Check size={15} /> Clear financial visibility</span></div></div></section>
    <section className="public-section public-section-tint"><div className="public-section-heading"><span className="public-eyebrow">A connected way to work</span><h2>From today’s activity to better decisions.</h2><p>Bring the moving parts of your business into a practical, organized workspace.</p></div><div className="public-feature-grid">{moduleGroups.map((item, index) => <article className="public-feature-item" key={item.title}><span className="feature-index">0{index + 1}</span><h3>{item.title}</h3><p>{item.text}</p><Link to="/features" className="public-text-link">Explore features <ArrowRight size={16} /></Link></article>)}</div><div className="section-end-link"><Link to="/features" className="public-button-secondary">See all modules <ArrowRight size={16} /></Link></div></section>
    <section className="public-section"><div className="public-section-heading"><span className="public-eyebrow">Made for different ways of doing business</span><h2>Choose a solution shaped around your industry.</h2><p>Use the modules that fit your operation, with room to add more as your needs change.</p></div><IndustryGrid /><div className="section-end-link"><Link to="/solutions" className="public-button-secondary">See all solutions <ArrowRight size={16} /></Link></div></section>
    <TestimonialsSection />
    <section className="public-proof-band"><div><span className="public-eyebrow">Designed for the day-to-day</span><h2>Useful detail for the team.<br />Clearer oversight for the owner.</h2></div><div className="proof-points"><p><ShieldCheck /> Permissions and accountability across teams</p><p><BarChart3 /> Reports that connect activity to financial outcomes</p><p><Store /> Tools that adapt to the business you run</p></div></section>
    <section className="public-cta"><div><span className="public-eyebrow">See it in your business</span><h2>Let’s find the right setup for you.</h2><p>Tell us what your business does. We’ll walk you through the workflows that fit.</p></div><Link to="/book-a-demo" className="public-button public-button-light">Book a demo <ArrowRight size={17} /></Link></section>
  </>
}

function TestimonialsSection() {
  const [testimonials, setTestimonials] = useState<Array<{ id: string; quote: string; imageUrl: string; personName: string; businessName: string; businessType: string | null }>>([])
  const marqueeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    fetch('/api/public/testimonials').then(response => response.ok ? response.json() : { testimonials: [] }).then(data => { if (active) setTestimonials(data.testimonials || []) }).catch(() => { if (active) setTestimonials([]) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const marquee = marqueeRef.current
    if (!marquee || testimonials.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let frame = 0
    let previousTime = 0
    let direction = 1
    const advance = (time: number) => {
      if (previousTime && !marquee.matches(':hover') && !marquee.contains(document.activeElement)) {
        const maxScroll = marquee.scrollWidth - marquee.clientWidth
        const elapsed = Math.min((time - previousTime) / 1000, 0.05)
        if (maxScroll > 0) {
          if (marquee.scrollLeft >= maxScroll - 1) direction = -1
          else if (marquee.scrollLeft <= 0) direction = 1
          marquee.scrollLeft = Math.max(0, Math.min(maxScroll, marquee.scrollLeft + direction * 22 * elapsed))
        }
      }
      previousTime = time
      frame = window.requestAnimationFrame(advance)
    }
    frame = window.requestAnimationFrame(advance)
    return () => window.cancelAnimationFrame(frame)
  }, [testimonials.length])
  return <section className="public-section public-testimonials"><div className="public-section-heading testimonial-section-heading"><span className="public-eyebrow">Customer voices</span><h2>Experiences from businesses using JibuSales</h2><p>First-hand perspectives from business owners and teams.</p></div>{testimonials.length ? <div ref={marqueeRef} className="testimonial-marquee" aria-label="Customer testimonials" tabIndex={0}><div className="testimonial-track">{testimonials.map(item => <figure className="testimonial-item" key={item.id}><img className="testimonial-photo" src={item.imageUrl} alt={`${item.personName} from ${item.businessName}`} loading="lazy" decoding="async" /><div className="testimonial-copy"><span className="testimonial-mark">“</span><blockquote><AdvisorMarkdown>{item.quote}</AdvisorMarkdown></blockquote><figcaption><strong>{item.personName}</strong><span>{item.businessName}{item.businessType ? ` · ${item.businessType}` : ''}</span></figcaption></div></figure>)}</div></div> : <div className="testimonial-empty"><span>Customer stories</span><p>We’re gathering approved stories from JibuSales customers. Check back soon.</p></div>}</section>
}
function IndustryGrid() { return <div className="industry-grid">{industries.map(item => { const Icon = item.icon; return <Link className="industry-link" to={`/solutions/${item.slug}`} key={item.slug}><span className="industry-icon"><Icon size={20} /></span><span><strong>{item.title}</strong><small>{item.text}</small></span><ArrowRight className="industry-arrow" size={18} /></Link> })}</div> }

function ContentPage({ page }: { page: Exclude<PublicPage, 'home' | 'industry'> }) {
  if (page === 'demo' || page === 'contact') return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">{page === 'demo' ? 'A practical walkthrough' : 'Talk to JibuSales'}</span><h1>{page === 'demo' ? 'Book a JibuSales demo.' : 'Let’s talk about your business.'}</h1><p>{page === 'demo' ? 'Share a little about your business and what you want to improve. Our team will get in touch to arrange a walkthrough.' : 'Ask a question, discuss your setup, or request a product walkthrough. We’ll help you find the right next step.'}</p></div><div className="demo-layout"><div className="demo-aside"><h2>Make the conversation useful.</h2><p>We can focus the walkthrough on your business type, your current process, and the modules that matter to your team.</p><div className="demo-aside-note"><Check /> No obligation. Just a clear look at how JibuSales could fit.</div><a href={`mailto:${page === 'demo' ? 'sales@jibusales.app' : 'info@jibusales.app'}`} className="public-text-link">Email JibuSales <ArrowRight size={16} /></a></div><DemoForm /></div></main>
  if (page === 'features') return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">The platform</span><h1>Every module your business needs, in one workspace.</h1><p>From the counter to agent banking to the back office — sales, stock, money and teams connected in modules matched to the way your business works.</p></div><div className="feature-detail-list">{moduleGroups.map((feature, index) => <article key={feature.title}><span>0{index + 1}</span><div><h2>{feature.title}</h2><p>{feature.text}</p><div className="feature-chips">{feature.chips.map(chip => <span key={chip}>{chip}</span>)}</div></div></article>)}</div><div className="public-cta"><div><span className="public-eyebrow">See it in action</span><h2>Explore the setup that fits your team.</h2></div><Link to="/book-a-demo" className="public-button public-button-light">Book a demo <ArrowRight size={17} /></Link></div></main>
  if (page === 'solutions') return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">Solutions / Industries</span><h1>Built to fit the business you’re building.</h1><p>JibuSales supports distinct industry workflows while keeping teams on one familiar platform.</p></div><IndustryGrid /></main>
  if (page === 'pricing') return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">Plans shaped to your needs</span><h1>Choose the capabilities your business will use.</h1><p>JibuSales plans are built from modules and features. Talk with us to match the right setup to your business and team.</p></div><div className="pricing-panel"><div><span className="public-eyebrow">A plan that fits</span><h2>Start with what you need.<br />Add capabilities as you grow.</h2><p>Module availability, team size and branch needs can differ. We’ll help you understand the options before you choose.</p><Link to="/book-a-demo" className="public-button">Discuss your plan <ArrowRight size={17} /></Link></div><ul><li><Check /> Business-specific module selection</li><li><Check /> Clear feature and user limits</li><li><Check /> Options for multiple business accounts</li><li><Check /> A guided setup conversation</li></ul></div></main>
  return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">About JibuSales</span><h1>Technology for the business behind the counter.</h1><p>JibuSales helps businesses bring operations and financial management into one practical platform, with tools that can grow alongside the way they work.</p></div><div className="about-layout"><img src="/img/Empower-your-team.png" alt="Business team using JibuSales to coordinate daily work" loading="lazy" decoding="async" /><div><h2>Built around clarity, accountability and growth.</h2><p>Businesses deserve a clear picture of what is happening across sales, stock, teams and finances. JibuSales connects those everyday activities so owners and teams can make informed decisions.</p><p>Different industries have different workflows. JibuSales brings them into a shared structure without forcing every business into the same process.</p><Link to="/book-a-demo" className="public-text-link">Meet JibuSales <ArrowRight size={16} /></Link></div></div></main>
}

function IndustryPage() {
  const { industry } = useParams(); const item = industries.find(entry => entry.slug === industry)
  if (!item) return <main className="public-page-wrap"><div className="public-page-intro"><span className="public-eyebrow">Solutions</span><h1>Find the right industry solution.</h1><p>Explore the ways JibuSales can support your business.</p><Link to="/solutions" className="public-button">Browse solutions <ArrowRight size={16} /></Link></div></main>
  const Icon = item.icon
  const details = industryDetails[item.slug]
  return <main className="public-page-wrap"><div className="industry-hero"><span className="industry-icon"><Icon size={22} /></span><span className="public-eyebrow">JibuSales for your industry</span><h1>{item.title}</h1><p>{item.text}</p>{details && <p>{details.intro}</p>}<Link to="/book-a-demo" className="public-button">Discuss your business <ArrowRight size={17} /></Link></div>
  {details && <>
    <div className="public-section-heading"><span className="public-eyebrow">How it works</span><h2>A day in your business, connected.</h2><p>Every workflow below runs on the same records — so stock, sales and money always agree.</p></div>
    <div className="feature-detail-list">{details.steps.map((step, index) => <article key={step}><span>0{index + 1}</span><div><h2>{step}</h2></div></article>)}</div>
    <div className="public-section-heading"><span className="public-eyebrow">Modules included</span><h2>Built for this kind of business.</h2><p>The modules below come switched on for this industry — add the rest of the platform whenever you need it.</p></div>
    <div className="feature-chips" style={{ marginBottom: 56 }}>{details.modules.map(chip => <span key={chip}>{chip}</span>)}</div>
    <div className="industry-detail-grid">{details.outcomes.map(outcome => <article key={outcome.title}><h2>{outcome.title}</h2><p>{outcome.text}</p></article>)}</div>
  </>}
  <Link to="/solutions" className="public-text-link"><ArrowRight className="rotate-180" size={16} /> All solutions</Link></main>
}

export default function PublicWebsite({ page }: { page: PublicPage }) {
  const location = useLocation()
  const lastCountedPath = useRef<string | null>(null)
  useEffect(() => {
    if (lastCountedPath.current === location.pathname) return
    lastCountedPath.current = location.pathname
    fetch('/api/public/analytics/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: location.pathname }), keepalive: true }).catch(() => {})
  }, [location.pathname])
  useEffect(() => {
    const pageRoot = document.querySelector('.public-site')
    if (!pageRoot || !('IntersectionObserver' in window)) return
    pageRoot.classList.add('public-reveal-active')
    const targets = pageRoot.querySelectorAll<HTMLElement>(':scope > section, main > *, main section, main article, main .public-section-heading')
    targets.forEach(target => target.classList.add('public-reveal'))
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return
        entry.target.classList.add('public-revealed')
        observer.unobserve(entry.target)
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -35px 0px' })
    targets.forEach(target => observer.observe(target))
    return () => { observer.disconnect(); pageRoot.classList.remove('public-reveal-active') }
  }, [page])
  const { industry } = useParams<{ industry?: string }>()
  useEffect(() => {
    const industryInfo = page === 'industry' ? industries.find(item => item.slug === industry) : undefined
    const base = publicSeo[page]
    const title = industryInfo ? `JibuSales for ${industryInfo.title} | Business Management Software` : base.title
    const description = industryInfo ? `${industryInfo.text} Connect day-to-day operations, customer activity and financial records with JibuSales.` : base.description
    const canonicalUrl = `https://jibusales.app${location.pathname === '/' ? '/' : location.pathname.replace(/\/$/, '')}`
    document.title = title
    upsertMeta('meta[name="description"]', 'name', 'description', description)
    upsertMeta('meta[name="keywords"]', 'name', 'keywords', industryInfo ? `${industryInfo.title}, ${base.keywords}, business software` : base.keywords)
    upsertMeta('meta[name="robots"]', 'name', 'robots', 'index,follow,max-image-preview:large')
    upsertMeta('meta[property="og:title"]', 'property', 'og:title', title)
    upsertMeta('meta[property="og:description"]', 'property', 'og:description', description)
    upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl)
    upsertMeta('meta[property="og:image"]', 'property', 'og:image', 'https://jibusales.app/img/desktop-mobile.webp')
    upsertMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image')
    upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', title)
    upsertMeta('meta[name="twitter:description"]', 'name', 'twitter:description', description)
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    if (!canonical) { canonical = document.createElement('link'); canonical.rel = 'canonical'; document.head.appendChild(canonical) }
    canonical.href = canonicalUrl
    let schema = document.head.querySelector<HTMLScriptElement>('#jibusales-public-schema')
    if (!schema) { schema = document.createElement('script'); schema.id = 'jibusales-public-schema'; schema.type = 'application/ld+json'; document.head.appendChild(schema) }
    schema.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://jibusales.app/#organization', name: 'JibuSales', url: 'https://jibusales.app/', logo: 'https://jibusales.app/jibusales_logo.svg', email: 'info@jibusales.app' },
        { '@type': 'WebSite', '@id': 'https://jibusales.app/#website', name: 'JibuSales', url: 'https://jibusales.app/', publisher: { '@id': 'https://jibusales.app/#organization' } },
        { '@type': 'SoftwareApplication', name: 'JibuSales', applicationCategory: 'BusinessApplication', operatingSystem: 'Web', description: 'Business operations and financial management software for sales, inventory, accounting, customers and teams.', url: 'https://jibusales.app/', publisher: { '@id': 'https://jibusales.app/#organization' } },
      ],
    })
  }, [page, industry, location.pathname])
  return <div className="public-site"><Header />{page === 'home' ? <HomePage /> : page === 'industry' ? <IndustryPage /> : <ContentPage page={page} />}<Footer /><PublicAnnouncementPopup /><PublicSalesAssistant /></div>
}
