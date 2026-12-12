import { useEffect, useState } from 'react'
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

function DashboardMock({ currency }: { currency: string }) {
  const bars = [42, 68, 55, 80, 62, 92, 74]
  return <div className="cl-mock" aria-hidden="true">
    <div className="cl-mock-top"><span className="cl-mock-dot" /><span className="cl-mock-dot" /><span className="cl-mock-dot" /><em>{currency} · Today</em></div>
    <div className="cl-mock-stats">
      <div className="cl-mock-stat"><small>Sales</small><strong>{currency} 84,210</strong><i className="cl-up">▲ 12%</i></div>
      <div className="cl-mock-stat"><small>Orders</small><strong>1,284</strong><i className="cl-up">▲ 8%</i></div>
      <div className="cl-mock-stat"><small>Stock alerts</small><strong>7</strong><i className="cl-warn">!</i></div>
    </div>
    <div className="cl-mock-chart">{bars.map((h, i) => <span key={i} style={{ height: `${h}%` }} />)}</div>
    <div className="cl-mock-rows">
      <div><Wallet size={15} /><span>MoMo received</span><strong>{currency} 31,400</strong></div>
      <div><Receipt size={15} /><span>Best seller</span><strong>Sugar 5kg</strong></div>
      <div><BarChart3 size={15} /><span>Profit today</span><strong>{currency} 12,860</strong></div>
    </div>
  </div>
}

function CountryLandingPage({ country, lang }: { country: CountryContent; lang: CountryLang }) {
  const copy: CountryCopy = country.copy[lang] || country.copy.en!
  const path = country.paths[lang] || country.paths.en!
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const dir = country.languages.find(l => l.code === lang)?.dir || 'ltr'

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
        <div className="cl-hero-inner">
          <div className="cl-hero-copy">
            <nav className="cl-breadcrumb" aria-label="Breadcrumb">
              <Link to="/">JibuSales</Link><span>/</span><span>{country.name}</span>
            </nav>
            <span className="public-eyebrow cl-eyebrow"><Globe size={15} /> {copy.heroEyebrow}</span>
            <h1>{copy.heroTitle}</h1>
            <p className="cl-subtitle">{copy.heroSubtitle}</p>
            <ul className="cl-bullets">
              {copy.heroBullets.map(b => <li key={b}><Check size={16} /><span>{b}</span></li>)}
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
          <div className="cl-hero-visual"><DashboardMock currency={country.currency} /></div>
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
            {copy.localPoints.map((p, i) => <article key={p.title} className="cl-point">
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
      <section className="public-section public-section-tint cl-section">
        <div className="public-section-heading">
          <span className="public-eyebrow">The platform</span>
          <h2>{copy.featureTitle}</h2>
          <p>{copy.featureIntro}</p>
        </div>
        <div className="cl-feature-grid">
          {copy.features.map((f, i) => <article key={f.title} className="cl-feature">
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
          {copy.industries.map(ind => <article key={ind.title} className="cl-industry">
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
            {copy.faqs.map((f, i) => <div key={f.q} className={`cl-faq-item${openFaq === i ? ' open' : ''}`}>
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
