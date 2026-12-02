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
]

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

for (const [route, title, description, keywords] of entries) {
  const canonical = `https://jibusales.app${route === '/' ? '/' : route}`
  let html = publicTemplate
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
