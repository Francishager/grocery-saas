import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const output = path.resolve('dist')
const template = await readFile(path.join(output, 'index.html'), 'utf8')
const publicTemplate = template.replace(/\s*<link rel="manifest" href="[^"]+">/i, '')
const entries = [
  ['/', 'JibuSales | Business Management Software for Growing Businesses', 'Manage sales, inventory, purchasing, customers, accounting and branches in one connected business management platform.', 'business management software, SME software, sales and inventory software, accounting platform'],
  ['/features', 'Business Management Features | JibuSales', 'Explore JibuSales tools for sales, inventory, purchasing, accounting, receivables, reporting, teams and business operations.', 'sales software, inventory management, accounting software, receivables, business reporting'],
  ['/solutions', 'Industry Business Software Solutions | JibuSales', 'Discover connected business management workflows for retail, hardware, hospitality, rentals, salons, healthcare and property management.', 'industry business software, retail software, hardware business software, rental management, salon software'],
  ['/solutions/retail', 'JibuSales for Retail & Wholesale | Business Management Software', 'Connect products, purchasing, sales, customers and branch activity for retail and wholesale businesses.', 'retail software, wholesale management, inventory and sales software'],
  ['/solutions/hardware', 'JibuSales for Hardware & Building Supplies | Business Software', 'Track varied stock, units, purchasing, counter sales and customer balances for hardware businesses.', 'hardware store software, building supplies inventory, stock and sales management'],
  ['/solutions/restaurants-bars', 'JibuSales for Restaurants & Bars | Business Software', 'Coordinate menus, orders, service teams, stock and daily takings with JibuSales.', 'restaurant software, bar management, hospitality operations'],
  ['/solutions/rental-services', 'JibuSales for Rental Services | Booking & Rental Management', 'Manage hire items, bookings, returns, deposits and rental receivables in one workflow.', 'rental business software, booking management, rental inventory'],
  ['/solutions/salons-spas', 'JibuSales for Salons & Spas | Salon Business Software', 'Organize appointments, walk-ins, chairs, stylists and service commissions.', 'salon software, spa management, barber appointment system'],
  ['/solutions/clinics-pharmacies', 'JibuSales for Clinics & Pharmacies | Healthcare Operations Software', 'Connect clinic workflows and prescriptions with pharmacy fulfilment.', 'clinic management software, pharmacy inventory, prescription workflow'],
  ['/solutions/property-management', 'JibuSales for Property Management | Rental & Tenant Management', 'Track properties, units, tenants, rent periods, collections and arrears.', 'property management software, tenant management, rent collection software'],
  ['/pricing', 'Plans and Pricing | JibuSales', 'Find a JibuSales plan shaped around your business modules, team size and branch requirements.', 'business software pricing, SME software plans, business management subscription'],
  ['/about', 'About JibuSales | Business Technology for Growing Teams', 'Learn how JibuSales helps businesses connect daily operations, financial records and team accountability.', 'about JibuSales, business technology, SME operations'],
  ['/contact', 'Contact JibuSales | Talk About Your Business', 'Contact JibuSales to ask a question or discuss the right business management setup.', 'contact JibuSales, business software support'],
  ['/book-a-demo', 'Book a JibuSales Demo | See Your Business Workflows', 'Request a personalized JibuSales walkthrough for your business type, team and workflows.', 'JibuSales demo, business software demonstration'],
  ['/ghana', 'Business Management Software in Ghana | JibuSales — Sales, Stock & Accounts', 'JibuSales is business management software built for Ghanaian businesses. Manage sales, inventory, mobile money, expenses and accounts in Ghana cedis — for shops, pharmacies, restaurants and multi-branch stores.', 'business management software Ghana, business software Ghana, inventory software Ghana, POS software Ghana, accounting software Ghana, mobile money business software Ghana, retail software Ghana, shop management system Ghana cedis, SME software Ghana'],
  ['/zambia', 'Business Management Software in Zambia | JibuSales — Sales, Stock & Accounts', 'JibuSales helps Zambian businesses manage sales, inventory, customers and accounts in kwacha. Point of sale, mobile money records, expenses and reports for shops, pharmacies and wholesalers.', 'business management software Zambia, business software Zambia, POS software Zambia, inventory software Zambia, accounting software Zambia Lusaka, retail management software Zambia, mobile money business software Zambia, shop management system Zambia kwacha, SME software Zambia'],
  ['/south-africa', 'Business Management Software South Africa | JibuSales — POS, Stock & Accounts', 'JibuSales is business management software for South African SMEs. Point of sale, inventory, customer credit, expenses and reports in rand — for retail, restaurants, salons and multi-branch businesses.', 'business management software South Africa, POS software South Africa, retail management software South Africa, inventory software South Africa, accounting software for small business South Africa, SME business software South Africa, point of sale system South Africa rand, shop management software Johannesburg Cape Town Durban, business software POPIA compliant'],
  ['/malawi', 'Business Management Software in Malawi | JibuSales — Sales, Stock & Accounts', 'JibuSales helps Malawian businesses manage sales, inventory, customers and accounts in kwacha. Point of sale, mobile money records, expenses and reports for shops, pharmacies and traders.', 'business management software Malawi, business software Malawi, POS software Malawi, inventory software Malawi, accounting software Malawi Lilongwe Blantyre, retail management software Malawi, mobile money business software Malawi, shop management system Malawi kwacha, SME software Malawi'],
  ['/morocco', 'Business Management Software Morocco | JibuSales — POS, Stock & Accounts', 'JibuSales helps Moroccan businesses manage sales, inventory, customers and accounts in dirhams. Point of sale, expenses and reports for shops, restaurants, pharmacies and services — available in English, French and Arabic.', 'business management software Morocco, POS software Morocco, inventory software Morocco, retail management software Morocco, logiciel de gestion commercial Maroc, logiciel de caisse Maroc, gestion des stocks Maroc, software business Casablanca Rabat, SME software Morocco', { lang: 'en' }],
  ['/morocco/fr', 'Logiciel de gestion d\'entreprise au Maroc | JibuSales — Ventes, stock & comptabilité', 'JibuSales est un logiciel de gestion pour les entreprises marocaines : point de vente, stocks, clients et comptabilité en dirhams. Disponible en français, arabe et anglais pour commerces, restaurants et pharmacies.', 'logiciel de gestion commerciale Maroc, logiciel de caisse Maroc, logiciel de gestion de stock Maroc, logiciel comptabilité petite entreprise Maroc, logiciel POS Maroc, gestion des ventes Maroc, logiciel de gestion Casablanca Rabat Marrakech, logiciel de caisse enregistreuse Maroc, TVA logiciel gestion', { lang: 'fr' }],
  ['/morocco/ar', 'برنامج إدارة الأعمال في المغرب | JibuSales — المبيعات والمخزون والمحاسبة', 'يساعد JibuSales الشركات المغربية على إدارة المبيعات والمخزون والعملاء والحسابات بالدرهم المغربي. نقطة البيع والمصاريف والتقارير للمحلات والمطاعم والصيدليات والخدمات — متوفر بالعربية والفرنسية والإنجليزية.', 'برنامج إدارة الأعمال المغرب, برنامج نقاط البيع المغرب, برنامج محاسبة المغرب, إدارة المخزون المغرب, برنامج كاشير المغرب, برنامج إدارة المحلات المغرب, software gestion entreprise Maroc, logiciel de caisse Maroc, gestion des stocks Maroc', { lang: 'ar', dir: 'rtl' }],
]

const countryHreflang = [
  { hreflang: 'en', href: 'https://jibusales.app/morocco' },
  { hreflang: 'fr', href: 'https://jibusales.app/morocco/fr' },
  { hreflang: 'ar', href: 'https://jibusales.app/morocco/ar' },
  { hreflang: 'x-default', href: 'https://jibusales.app/morocco' },
]

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

for (const [route, title, description, keywords, options = {}] of entries) {
  const canonical = `https://jibusales.app${route === '/' ? '/' : route}`
  let html = publicTemplate
    .replace(/<html([^>]*)>/, (match, attrs) => `<html${attrs.replace(/\s*lang="[^"]*"/, '')} lang="${options.lang || 'en'}"${options.dir ? ` dir="${options.dir}"` : ''}>`)
    .replace(/<title>.*?<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${escapeHtml(description)}" />`)
    .replace(/<meta name="keywords" content="[^"]*"\s*\/>/, `<meta name="keywords" content="${escapeHtml(keywords)}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${escapeHtml(description)}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${escapeHtml(title)}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/>/, `<meta name="twitter:description" content="${escapeHtml(description)}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonical}" />`)
  const structuredData = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': 'https://jibusales.app/#organization', name: 'JibuSales', url: 'https://jibusales.app/', logo: 'https://jibusales.app/jibusales_logo.svg', email: 'jibusales00@gmail.com' },
      { '@type': 'WebSite', '@id': 'https://jibusales.app/#website', name: 'JibuSales', url: 'https://jibusales.app/', publisher: { '@id': 'https://jibusales.app/#organization' } },
      { '@type': 'SoftwareApplication', name: 'JibuSales', applicationCategory: 'BusinessApplication', operatingSystem: 'Web', description: 'Business operations and financial management software for sales, inventory, accounting, customers and teams.', url: 'https://jibusales.app/', publisher: { '@id': 'https://jibusales.app/#organization' } },
    ],
  })}</script>`
  html = html.replace('</head>', `${structuredData}</head>`)
  if (route.startsWith('/morocco')) {
    const alternates = countryHreflang.map(({ hreflang, href }) => `<link rel="alternate" hreflang="${hreflang}" href="${href}" />`).join('')
    html = html.replace('</head>', `${alternates}</head>`)
  }
  if (route !== '/') html = html.replace('<meta name="robots" content="index,follow,max-image-preview:large" />', '')
  const target = route === '/' ? path.join(output, 'index.html') : path.join(output, route.slice(1), 'index.html')
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, html)
}

const appShell = template
  .replace(/<title>.*?<\/title>/, '<title>JibuSales Business Workspace</title>')
  .replace(/<meta name="description" content="[^"]*"\s*\/>/, '<meta name="description" content="Sign in to the JibuSales business workspace." />')
  .replace(/<link rel="canonical" href="[^"]*"\s*\/>/, '')
  .replace(/<meta name="robots" content="[^"]*"\s*\/>/, '<meta name="robots" content="noindex,nofollow" />')
await mkdir(path.join(output, 'tenant'), { recursive: true })
await writeFile(path.join(output, 'tenant', 'index.html'), appShell)
