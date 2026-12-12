import { useEffect, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BarChart3, Check, ChevronDown, Globe, Landmark, Receipt, ShieldCheck, Smartphone, Store, Wallet } from 'lucide-react'
import { additionalMarkets, countryList } from './countryContent'
import type { CountryContent, CountryCopy, CountryLang } from './countryContent'
import { Footer, Header } from '../PublicWebsite'
import '../public-website.css'
import './country-landing.css'

const SITE_URL = 'https://jibusales.app'

function upsertMeta(selector: string, attribute: 'name' | 'property', key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(selector)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.appendChild(element)
  }
  element.content = content
}

function upsertCanonical(href: string) {
  let element = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!element) {
    element = document.createElement('link')
    element.rel = 'canonical'
    document.head.appendChild(element)
  }
  element.href = href
}

function removeJsonLd(id: string) {
  document.getElementById(id)?.remove()
}

function injectJsonLd(id: string, data: object) {
  removeJsonLd(id)
  const script = document.createElement('script')
  script.id = id
  script.type = 'application/ld+json'
  script.text = JSON.stringify(data)
  document.head.appendChild(script)
}

type MockStat = { label: string; value: string; delta: string; tone: 'up' | 'warn' | 'flat' }
type MockRow = { icon: 'wallet' | 'receipt' | 'chart'; label: string; value: string }
type MockCard = { tab: string; stats: [MockStat, MockStat, MockStat]; rows: [MockRow, MockRow, MockRow]; bars: number[] }

const MOCK_LABELS: Record<CountryLang, {
  today: string; week: string; stockTab: string; team: string
  sales: string; orders: string; alerts: string; branch: string; stockValue: string; low: string; out: string; staff: string; tasks: string
  momo: string; best: string; profit: string; mobile: string; expenses: string; net: string; seller: string; dead: string; reorder: string; top: string; variance: string; done: string
}> = {
  en: {
    today: 'Today', week: 'This week', stockTab: 'Stock', team: 'Team',
    sales: 'Sales', orders: 'Orders', alerts: 'Stock alerts', branch: 'Best branch', stockValue: 'Stock value', low: 'Low stock', out: 'Out of stock', staff: 'Active staff', tasks: 'Tasks done',
    momo: 'MoMo received', best: 'Best seller', profit: 'Profit today', mobile: 'Mobile money in', expenses: 'Expenses', net: 'Net profit', seller: 'Best seller', dead: 'Slow movers', reorder: 'Reorder list', top: 'Top performer', variance: 'Cash variance', done: 'Tasks done',
  },
  fr: {
    today: "Aujourd'hui", week: 'Cette semaine', stockTab: 'Stock', team: 'Équipe',
    sales: 'Ventes', orders: 'Commandes', alerts: 'Alertes stock', branch: 'Meilleure agence', stockValue: 'Valeur du stock', low: 'Stock bas', out: 'Ruptures', staff: 'Employés actifs', tasks: 'Tâches faites',
    momo: 'Mobile money reçu', best: 'Meilleure vente', profit: 'Profit du jour', mobile: 'Mobile money encaissé', expenses: 'Dépenses', net: 'Bénéfice net', seller: 'Meilleure vente', dead: 'Peu vendus', reorder: 'À recommander', top: 'Meilleur vendeur', variance: 'Écart de caisse', done: 'Tâches accomplies',
  },
  ar: {
    today: 'اليوم', week: 'هذا الأسبوع', stockTab: 'المخزون', team: 'الفريق',
    sales: 'المبيعات', orders: 'الطلبات', alerts: 'تنبيهات المخزون', branch: 'أفضل فرع', stockValue: 'قيمة المخزون', low: 'مخزون منخفض', out: 'نفد المخزون', staff: 'الموظفون النشطون', tasks: 'المهام المنجزة',
    momo: 'المحفظة المستلمة', best: 'الأكثر مبيعاً', profit: 'ربح اليوم', mobile: 'المحفظة المقبوضة', expenses: 'المصاريف', net: 'صافي الربح', seller: 'الأكثر مبيعاً', dead: 'بطيء الحركة', reorder: 'قائمة الطلب', top: 'أفضل موظف', variance: 'فروقات الصندوق', done: 'مهام منجزة',
  },
}

const ROW_ICONS = { wallet: Wallet, receipt: Receipt, chart: BarChart3 } as const

function buildMocks(currency: string, lang: CountryLang): MockCard[] {
  const L = MOCK_LABELS[lang] || MOCK_LABELS.en
  const c = currency
  return [
    {
      tab: L.today,
      stats: [
        { label: L.sales, value: `${c} 84,210`, delta: '▲ 12%', tone: 'up' },
        { label: L.orders, value: '1,284', delta: '▲ 8%', tone: 'up' },
        { label: L.alerts, value: '7', delta: '!', tone: 'warn' },
      ],
      bars: [42, 68, 55, 80, 62, 92, 74],
      rows: [
        { icon: 'wallet', label: L.momo, value: `${c} 31,400` },
        { icon: 'receipt', label: L.best, value: 'Sugar 5kg' },
        { icon: 'chart', label: L.profit, value: `${c} 12,860` },
      ],
    },
    {
      tab: L.week,
      stats: [
        { label: L.sales, value: `${c} 512,900`, delta: '▲ 9%', tone: 'up' },
        { label: L.orders, value: '8,431', delta: '▲ 14%', tone: 'up' },
        { label: L.branch, value: '3', delta: '▲ 1', tone: 'flat' },
      ],
      bars: [55, 40, 72, 48, 88, 60, 95],
      rows: [
        { icon: 'wallet', label: L.mobile, value: `${c} 188,300` },
        { icon: 'receipt', label: L.expenses, value: `${c} 96,120` },
        { icon: 'chart', label: L.net, value: `${c} 74,500` },
      ],
    },
    {
      tab: L.stockTab,
      stats: [
        { label: L.stockValue, value: `${c} 1.2M`, delta: '▲ 4%', tone: 'up' },
        { label: L.low, value: '12', delta: '!', tone: 'warn' },
        { label: L.out, value: '3', delta: '!', tone: 'warn' },
      ],
      bars: [30, 85, 45, 65, 38, 78, 52],
      rows: [
        { icon: 'receipt', label: L.seller, value: 'Rice 25kg' },
        { icon: 'wallet', label: L.dead, value: '18 items' },
        { icon: 'chart', label: L.reorder, value: '9 SKUs' },
      ],
    },
    {
      tab: L.team,
      stats: [
        { label: L.staff, value: '14', delta: '▲ 2', tone: 'flat' },
        { label: L.sales, value: `${c} 84,210`, delta: '▲ 12%', tone: 'up' },
        { label: L.tasks, value: '96%', delta: '▲ 5%', tone: 'up' },
      ],
      bars: [48, 60, 75, 52, 82, 66, 90],
      rows: [
        { icon: 'receipt', label: L.top, value: 'Ama S.' },
        { icon: 'wallet', label: L.variance, value: `${c} 0.00` },
        { icon: 'chart', label: L.done, value: '27/28' },
      ],
    },
  ]
}

function DashboardDeck({ currency, lang }: { currency: string; lang: CountryLang }) {
  const mocks = buildMocks(currency, lang)
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused) return
    const timer = window.setInterval(() => setActive(i => (i + 1) % mocks.length), 4200)
    return () => window.clearInterval(timer)
  }, [paused, mocks.length])
  const n = mocks.length
  return <div className="cl-deck" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
    {mocks.map((m, i) => {
      const offset = (i - active + n) % n
      const behind = offset === 0 ? 0 : Math.min(offset, 3)
      const Icon0 = ROW_ICONS[m.rows[0].icon]; const Icon1 = ROW_ICONS[m.rows[1].icon]; const Icon2 = ROW_ICONS[m.rows[2].icon]
      const rowIcons = [Icon0, Icon1, Icon2]
      return <div key={m.tab} className={`cl-mock${offset === 0 ? ' cl-front' : ''}`} aria-hidden={offset !== 0} style={{
        zIndex: n - behind,
        transform: `translate(${-behind * 16}px, ${-behind * 14}px) rotate(${-behind * 1.6}deg) scale(${1 - behind * 0.045})`,
        opacity: offset === 0 ? 1 : Math.max(0.15, 0.6 - behind * 0.18),
        transitionDelay: `${behind * 40}ms`,
        animationDelay: `${i * 0.9}s`,
        animationDuration: `${6.4 + (i % 3) * 0.8}s`,
      }}>
        <div className="cl-mock-top"><span className="cl-mock-dot" /><span className="cl-mock-dot" /><span className="cl-mock-dot" /><em>{m.tab}</em></div>
        <div className="cl-mock-stats">
          {m.stats.map(s => <div key={s.label} className="cl-mock-stat"><small>{s.label}</small><strong>{s.value}</strong><i className={s.tone === 'up' ? 'cl-up' : s.tone === 'warn' ? 'cl-warn' : 'cl-flat'}>{s.delta}</i></div>)}
        </div>
        <div className="cl-mock-chart">{m.bars.map((h, j) => <span key={j} style={{ height: `${h}%` }} />)}</div>
        <div className="cl-mock-rows">
          {m.rows.map((r, j) => { const Icon = rowIcons[j]; return <div key={r.label}><Icon size={15} /><span>{r.label}</span><strong>{r.value}</strong></div> })}
        </div>
      </div>
    })}
    <div className="cl-deck-dots" />
  </div>
}

function CountryLandingPage({ country, lang }: { country: CountryContent; lang: CountryLang }) {
  const copy: CountryCopy = country.copy[lang] || country.copy.en!
  const path = country.paths[lang] || country.paths.en!
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const dir = country.languages.find(l => l.code === lang)?.dir || 'ltr'

  // Scroll-reveal: only hide pre-reveal when JS is active (keeps no-JS/crawler content visible)
  useEffect(() => {
    const root = document.querySelector('.cl-site')
    if (!root || !('IntersectionObserver' in window)) return
    root.classList.add('cl-motion')
    const targets = Array.from(root.querySelectorAll<HTMLElement>('.cl-reveal'))
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return
        entry.target.classList.add('cl-in')
        observer.unobserve(entry.target)
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' })
    targets.forEach(t => observer.observe(t))
    return () => { observer.disconnect(); root.classList.remove('cl-motion') }
  }, [country.slug, lang])

  useEffect(() => {
    const prevTitle = document.title
    const prevLang = document.documentElement.lang
    document.title = copy.metaTitle
    document.documentElement.lang = lang === 'ar' ? 'ar' : lang === 'fr' ? 'fr' : 'en'

    upsertMeta('meta[name="description"]', 'name', 'description', copy.metaDescription)
    upsertMeta('meta[name="keywords"]', 'name', 'keywords', copy.keywords)
    upsertMeta('meta[name="robots"]', 'name', 'robots', 'index, follow, max-image-preview:large')
    upsertMeta('meta[property="og:type"]', 'property', 'og:type', 'website')
    upsertMeta('meta[property="og:title"]', 'property', 'og:title', copy.metaTitle)
    upsertMeta('meta[property="og:description"]', 'property', 'og:description', copy.metaDescription)
    upsertMeta('meta[property="og:url"]', 'property', 'og:url', `${SITE_URL}${path}`)
    upsertMeta('meta[property="og:locale"]', 'property', 'og:locale', copy.ogLocale)
    upsertMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image')
    upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', copy.metaTitle)
    upsertMeta('meta[name="twitter:description"]', 'name', 'twitter:description', copy.metaDescription)

    upsertCanonical(`${SITE_URL}${path}`)
    // hreflang alternates
    document.head.querySelectorAll('link[data-hreflang]').forEach(el => el.remove())
    country.languages.forEach(l => {
      const p = country.paths[l.code]
      if (!p) return
      const link = document.createElement('link')
      link.rel = 'alternate'
      link.hreflang = l.code
      link.href = `${SITE_URL}${p}`
      link.dataset.hreflang = 'true'
      document.head.appendChild(link)
    })
    const xDefault = document.createElement('link')
    xDefault.rel = 'alternate'
    xDefault.hreflang = 'x-default'
    xDefault.href = `${SITE_URL}${country.paths.en}`
    xDefault.dataset.hreflang = 'true'
    document.head.appendChild(xDefault)

    injectJsonLd('cl-jsonld-app', {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'JibuSales',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, iOS, Android',
      description: copy.metaDescription,
      url: `${SITE_URL}${path}`,
      areaServed: { '@type': 'Country', name: country.name },
      offers: { '@type': 'Offer', priceCurrency: country.currency, availability: 'https://schema.org/InStock' },
      publisher: { '@type': 'Organization', name: 'JibuSales', url: SITE_URL },
    })
    injectJsonLd('cl-jsonld-faq', {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: copy.faqs.map(f => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    })
    injectJsonLd('cl-jsonld-breadcrumb', {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'JibuSales', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: country.name, item: `${SITE_URL}${path}` },
      ],
    })

    return () => {
      document.title = prevTitle
      document.documentElement.lang = prevLang
      removeJsonLd('cl-jsonld-app')
      removeJsonLd('cl-jsonld-faq')
      removeJsonLd('cl-jsonld-breadcrumb')
      document.head.querySelectorAll('link[data-hreflang]').forEach(el => el.remove())
      document.head.querySelector('link[rel="canonical"]')?.remove()
    }
  }, [country, lang, path, copy])

  return <div className="public-site cl-site" dir={dir} lang={lang}>
    <Header />
    <main>
      {/* Hero */}
      <section className="cl-hero">
        <div className="cl-ambient cl-hero-ambient" aria-hidden="true"><i className="cl-blob cl-blob-a" /><i className="cl-blob cl-blob-b" /><i className="cl-blob cl-blob-c" /></div>
        <div className="cl-hero-inner">
          <div className="cl-hero-copy">
            <nav className="cl-breadcrumb" aria-label="Breadcrumb">
              <Link to="/">JibuSales</Link><span>/</span><span>{country.name}</span>
            </nav>
            <span className="public-eyebrow cl-eyebrow"><Globe size={15} /> {copy.heroEyebrow}</span>
            <h1>{copy.heroTitle}</h1>
            <p className="cl-subtitle">{copy.heroSubtitle}</p>
            <ul className="cl-bullets">
              {copy.heroBullets.map((b, i) => <li key={b} className="cl-live-bullet" style={{ '--pulse-delay': `${i * 0.5}s` } as CSSProperties}><Check size={16} /><span>{b}</span></li>)}
            </ul>
            <div className="public-hero-actions">
              <Link to="/book-a-demo" className="public-button">{copy.primaryCta} <ArrowRight size={17} /></Link>
              <Link to="/features" className="public-button-secondary">{copy.secondaryCta} <ArrowRight size={17} /></Link>
            </div>
            <div className="cl-country-meta">
              <span><Landmark size={14} /> {country.currencyName} ({country.currency})</span>
              <span><ShieldCheck size={14} /> {country.vatNote}</span>
              <span><Smartphone size={14} /> {country.phonePrefix}</span>
            </div>
          </div>
          <div className="cl-hero-visual"><DashboardDeck currency={country.currency} lang={lang} /></div>
        </div>
      </section>

      {/* Stats strip */}
      <section className="cl-stats">
        <div className="cl-stats-inner">
          {copy.stats.map(s => <div key={s.label} className="cl-stat"><strong>{s.value}</strong><span>{s.label}</span></div>)}
        </div>
      </section>

      {/* Local context */}
      <section className="public-section cl-section">
        <div className="cl-split">
          <div className="cl-split-copy">
            <span className="public-eyebrow">{country.name}</span>
            <h2>{copy.localTitle}</h2>
            <p>{copy.localIntro}</p>
          </div>
          <div className="cl-points">
            {copy.localPoints.map((p, i) => <article key={p.title} className="cl-point cl-reveal" style={{ transitionDelay: `${i * 90}ms` } as CSSProperties}>
              <span className="cl-point-num">0{i + 1}</span>
              <div><h3>{p.title}</h3><p>{p.text}</p></div>
            </article>)}
          </div>
        </div>
      </section>

      {/* Payments & languages strip */}
      <section className="cl-strip-section">
        <div className="cl-strip-inner">
          <div className="cl-strip-group">
            <span className="cl-strip-label"><Wallet size={15} /> Payments</span>
            <div className="cl-chips">{country.payments.map(p => <span key={p} className="cl-chip">{p}</span>)}</div>
          </div>
          <div className="cl-strip-group">
            <span className="cl-strip-label"><Globe size={15} /> Languages</span>
            <div className="cl-chips">{country.languages.map(l => <span key={l.code} className="cl-chip">{l.label}</span>)}</div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="public-section public-section-tint cl-section cl-ambient-section">
        <div className="cl-ambient" aria-hidden="true"><i className="cl-blob cl-blob-a" /><i className="cl-blob cl-blob-b" /><i className="cl-blob cl-blob-c" /></div>
        <div className="public-section-heading">
          <span className="public-eyebrow">The platform</span>
          <h2>{copy.featureTitle}</h2>
          <p>{copy.featureIntro}</p>
        </div>
        <div className="cl-feature-grid">
          {copy.features.map((f, i) => <article key={f.title} className="cl-feature cl-reveal" style={{
            transitionDelay: `${(i % 9) * 70}ms`,
            '--fd': `${(i * 0.55) % 4.4}s`,
            '--fu': `${5.8 + (i % 4) * 0.9}s`,
            '--fd2': `${((i * 0.55) % 4.4) + 2.2}s`,
          } as CSSProperties}>
            <span className="cl-feature-icon"><Store size={19} /></span>
            <h3>{f.title}</h3>
            <p>{f.text}</p>
            <span className="cl-feature-num">0{i + 1}</span>
          </article>)}
        </div>
      </section>

      {/* Industries */}
      <section className="public-section cl-section">
        <div className="public-section-heading">
          <span className="public-eyebrow">Industries</span>
          <h2>{copy.industriesTitle}</h2>
          <p>{copy.industriesIntro}</p>
        </div>
        <div className="cl-industry-grid">
          {copy.industries.map((ind, i) => <article key={ind.title} className="cl-industry cl-reveal" style={{ transitionDelay: `${(i % 6) * 80}ms` } as CSSProperties}>
            <h3>{ind.title}</h3>
            <p>{ind.text}</p>
          </article>)}
        </div>
      </section>

      {/* FAQ */}
      <section className="public-section public-section-tint cl-section">
        <div className="cl-faq-wrap">
          <div className="cl-faq-head">
            <span className="public-eyebrow">FAQ</span>
            <h2>{copy.faqTitle}</h2>
          </div>
          <div className="cl-faq-list">
            {copy.faqs.map((f, i) => <div key={f.q} className={`cl-faq-item cl-reveal${openFaq === i ? ' open' : ''}`} style={{ transitionDelay: `${i * 60}ms` } as CSSProperties}>
              <button onClick={() => setOpenFaq(openFaq === i ? null : i)} aria-expanded={openFaq === i}>
                <span>{f.q}</span><ChevronDown size={18} />
              </button>
              <div className="cl-faq-answer"><p>{f.a}</p></div>
            </div>)}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="public-cta cl-cta">
        <div>
          <span className="public-eyebrow">{country.name}</span>
          <h2>{copy.ctaTitle}</h2>
          <p>{copy.ctaText}</p>
        </div>
        <div className="cl-cta-actions">
          <Link to="/book-a-demo" className="public-button public-button-light">{copy.primaryCta} <ArrowRight size={17} /></Link>
          {country.languages.length > 1 && (
            <div className="cl-lang-switch">
              {country.languages.map(l => {
                const p = country.paths[l.code]
                if (!p) return null
                return <Link key={l.code} to={p} className={l.code === lang ? 'active' : ''} dir={l.dir}>{l.label}</Link>
              })}
            </div>
          )}
        </div>
      </section>

      {/* Availability — static, non-clickable */}
      <section className="cl-countries">
        <div className="cl-countries-inner">
          <span className="public-eyebrow">{lang === 'fr' ? 'JibuSales en Afrique' : lang === 'ar' ? 'جِيبوسيلز في أفريقيا' : 'JibuSales across Africa'}</span>
          <div className="cl-country-links">
            {countryList.map(c => <div key={c.slug} className="cl-country-link">
              <strong>{c.name}</strong>
              <span>{c.currency} · {c.currencyName}</span>
            </div>)}
            {additionalMarkets.map(m => <div key={m.name} className="cl-country-link">
              <strong>{m.name}</strong>
              <span>{m.currency}</span>
            </div>)}
          </div>
        </div>
      </section>
    </main>
    <Footer />
  </div>
}

export default CountryLandingPage
