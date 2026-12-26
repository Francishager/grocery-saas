export type CountryLang = 'en' | 'fr' | 'ar'

export interface CountryStat { value: string; label: string }
export interface CountryPoint { title: string; text: string }
export interface CountryFeature { title: string; text: string }
export interface CountryIndustry { title: string; text: string }
export interface CountryFaq { q: string; a: string }

export interface CountryCopy {
  metaTitle: string
  metaDescription: string
  keywords: string
  ogLocale: string
  heroEyebrow: string
  heroTitle: string
  heroSubtitle: string
  heroBullets: string[]
  primaryCta: string
  secondaryCta: string
  stats: CountryStat[]
  localTitle: string
  localIntro: string
  localPoints: CountryPoint[]
  featureTitle: string
  featureIntro: string
  features: CountryFeature[]
  industriesTitle: string
  industriesIntro: string
  industries: CountryIndustry[]
  faqTitle: string
  faqs: CountryFaq[]
  ctaTitle: string
  ctaText: string
}

export interface CountryContent {
  slug: string
  code: string
  name: string
  nativeName: string
  currency: string
  currencyName: string
  phonePrefix: string
  vatNote: string
  payments: string[]
  paths: Partial<Record<CountryLang, string>>
  languages: { code: CountryLang; label: string; dir: 'ltr' | 'rtl' }[]
  copy: Partial<Record<CountryLang, CountryCopy>>
}

const ghCopy: CountryCopy = {
  metaTitle: 'Business Management Software in Ghana | JibuSales — Sales, Stock & Accounts',
  metaDescription: 'JibuSales is business management software built for Ghanaian businesses. Manage sales, inventory, mobile money, expenses and accounts in Ghana cedis — for shops, pharmacies, restaurants and multi-branch stores.',
  keywords: 'business management software Ghana, business software Ghana, inventory software Ghana, POS software Ghana, accounting software Ghana, mobile money business software Ghana, retail software Ghana, shop management system Ghana cedis, SME software Ghana, provision store software Ghana',
  ogLocale: 'en_GH',
  heroEyebrow: 'Business software for Ghana',
  heroTitle: 'Run your Ghanaian business from one clear dashboard.',
  heroSubtitle: 'JibuSales connects sales, stock, customers and the money side of your business — priced and built for how businesses in Ghana actually work, from Osu to Kumasi to Tamale.',
  heroBullets: ['Prices and reports in Ghana cedis (GH₵)', 'Built for MTN Mobile Money and AirtelTigo Money workflows', 'Works for single shops and multi-branch businesses'],
  primaryCta: 'Start free trial',
  secondaryCta: 'See how it works',
  stats: [
    { value: 'GH₵', label: 'Native cedi pricing and reporting' },
    { value: 'MoMo', label: 'Mobile money friendly workflows' },
    { value: '24/7', label: 'Your business data, always available' },
  ],
  localTitle: 'Built around how Ghanaian businesses operate',
  localIntro: 'We know the realities on the ground — intermittent connectivity, mobile-money-first customers, VAT plus NHIL and GETFund levies, and businesses that grow from one shop to several branches.',
  localPoints: [
    { title: 'Mobile money first', text: 'Record and reconcile MoMo payments alongside cash, so your daily takings always match what hit your account.' },
    { title: 'Ghana cedi everywhere', text: 'Product prices, invoices, receipts and reports are in GH₵ with VAT-aware totals, including NHIL and GETFund where applicable.' },
    { title: 'Grows with your branches', text: 'Start with one provision store or pharmacy and add branches, staff roles and consolidated reports as you expand.' },
    { title: 'Offline-tolerant selling', text: 'Keep serving customers when the internet drops, then sync once you are back online.' },
  ],
  featureTitle: 'Everything your shop needs, in one place',
  featureIntro: 'From the counter to the back office, JibuSales keeps the daily work and the financial picture connected.',
  features: [
    { title: 'Point of sale that keeps up', text: 'Fast checkout, barcode and quick-add selling, held sales, returns and receipts — on phone, tablet or desktop.' },
    { title: 'Stock you can trust', text: 'Track quantities, low-stock alerts, suppliers and purchase orders so you never lose money to empty shelves or dead stock.' },
    { title: 'Customers and credit', text: 'Keep customer records, sale-on-credit balances and payment reminders so your receivables stay visible.' },
    { title: 'Real accounting, not guesswork', text: 'Expenses, cash accounts, receivables, payables and profit reports that your accountant will actually understand.' },
    { title: 'Team permissions', text: 'Give each staff member exactly the access they need — cashiers see sales, managers see reports, owners see everything.' },
    { title: 'Reports that answer questions', text: 'Best sellers, daily takings, stock valuation, debtors and branch comparison — the numbers you check every day.' },
    { title: 'Sales, offers & promotions', text: 'Run discounts, bundles and special offers that apply automatically at the till — no manual price changes.' },
    { title: 'Daily business report', text: 'An end-of-day summary of sales, expenses, cash and MoMo in your pocket — know exactly how today went.' },
    { title: 'Mobile money & bank payments', text: 'Record MoMo, card and bank payments against every sale and reconcile them against your statements.' },
    { title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation.' },
  ],
  industriesTitle: 'Made for Ghanaian businesses',
  industriesIntro: 'Whether you run a provision store in Osu, a pharmacy in Kumasi, a chop bar in Accra or a fashion shop in Tamale, JibuSales adapts to your workflow.',
  industries: [
    { title: 'Provision stores & supermarkets', text: 'Fast checkout, units and measures, expiry-aware stock and supplier purchasing.' },
    { title: 'Pharmacies & chemical shops', text: 'Batch tracking, prescription-linked sales and controlled stock visibility.' },
    { title: 'Restaurants, chop bars & bars', text: 'Menus, orders, tables, staff shifts and daily takings in one flow.' },
    { title: 'Fashion & cosmetics shops', text: 'Variants like sizes and colours, promotions and customer loyalty without the spreadsheet.' },
    { title: 'Hardware & building supplies', text: 'Varied units, bulk and counter pricing, and customer credit balances.' },
    { title: 'Wholesalers & distributors', text: 'Orders, deliveries, branch stock and credit terms tracked properly.' },
    { title: 'Financial services agents', text: 'Float accounts, deposits, withdrawals, bill payments and day-close reconciliation.' },
    { title: 'Schools & training institutes', text: 'Students, courses, fee structures, term billing and balance follow-up.' },
  ],
  faqTitle: 'Questions Ghanaian business owners ask',
  faqs: [
    { q: 'Does JibuSales support Mobile Money payments?', a: 'Yes. You can record MTN Mobile Money and AirtelTigo Money payments against sales alongside cash and bank payments, so your records match your MoMo statements.' },
    { q: 'Can I price everything in Ghana cedis?', a: 'Absolutely — GH₵ is the default currency. Prices, receipts, invoices, expenses and all reports are in cedis, with VAT-aware totals.' },
    { q: 'Will it work if my internet connection is unreliable?', a: 'The point of sale is designed to keep selling when connectivity drops, then sync your data once you are back online.' },
    { q: 'Can I manage more than one branch?', a: 'Yes. JibuSales supports multiple branches with consolidated stock, sales and financial reports for the owner.' },
    { q: 'How do I get started?', a: 'Create your account, add your products and you can be selling the same day. Our team can also walk you through setup on a free demo.' },
  ],
  ctaTitle: 'See JibuSales running your kind of business',
  ctaText: 'Book a short demo and we will show you sales, stock and accounts working together — with your cedi prices and your products.',
}

const zmCopy: CountryCopy = {
  metaTitle: 'Business Management Software in Zambia | JibuSales — Sales, Stock & Accounts',
  metaDescription: 'JibuSales helps Zambian businesses manage sales, inventory, customers and accounts in kwacha. Point of sale, mobile money records, expenses and reports for shops, pharmacies and wholesalers.',
  keywords: 'business management software Zambia, business software Zambia, POS software Zambia, inventory software Zambia, accounting software Zambia Lusaka, retail management software Zambia, mobile money business software Zambia, shop management system Zambia kwacha, SME software Zambia',
  ogLocale: 'en_ZM',
  heroEyebrow: 'Business software for Zambia',
  heroTitle: 'See your whole business clearly — in kwacha.',
  heroSubtitle: 'JibuSales connects sales, stock, customers and money movement for Zambian businesses, from a single shop in Lusaka to a growing chain across the provinces.',
  heroBullets: ['Prices and reports in Zambian kwacha (K)', 'Mobile money friendly: MTN, Airtel and Zamtel Money', 'Built for single shops and multi-branch operations'],
  primaryCta: 'Start free trial',
  secondaryCta: 'See how it works',
  stats: [
    { value: 'K', label: 'Native kwacha pricing and reporting' },
    { value: 'MoMo', label: 'Mobile money reconciled to sales' },
    { value: 'Multi-branch', label: 'Consolidated views for owners' },
  ],
  localTitle: 'Designed for the Zambian market',
  localIntro: 'Mobile money is how customers pay, the kwacha is how you think, and many businesses run more than one location. JibuSales was built around exactly that reality.',
  localPoints: [
    { title: 'Kwacha-native records', text: 'Every price, receipt, invoice and report is in ZMW with VAT-aware totals, so your numbers match your ZRA filings.' },
    { title: 'Mobile money reconciliation', text: 'Log MTN, Airtel and Zamtel Money payments against sales so daily takings reconcile against your statements.' },
    { title: 'Branch-ready structure', text: 'Manage stock and sales per branch with consolidated owner reporting as you expand into new towns.' },
    { title: 'Resilient point of sale', text: 'Keep selling through connectivity gaps — transactions sync automatically when you are back online.' },
  ],
  featureTitle: 'One system for sales, stock and money',
  featureIntro: 'Replace the notebook, the calculator and the spreadsheet with a workspace that keeps every part of the business connected.',
  features: [
    { title: 'Fast point of sale', text: 'Quick checkout with barcode scanning, quick-add items, held sales, returns and printed or digital receipts.' },
    { title: 'Inventory control', text: 'Know what you have, what is running low and what is not moving — with supplier purchase orders built in.' },
    { title: 'Credit and receivables', text: 'Track customer balances, payment promises and reminders so debt does not quietly disappear.' },
    { title: 'Accounting that makes sense', text: 'Expenses, cashbooks, payables, receivables and profit reports your accountant can work with directly.' },
    { title: 'Staff accountability', text: 'Role-based access means cashiers, stock controllers and managers each see only what they need.' },
    { title: 'Owner-level reporting', text: 'Daily takings, best sellers, stock valuation and branch comparisons — in one dashboard.' },
    { title: 'Sales, offers & promotions', text: 'Create discounts, bundles and happy-hour style offers that apply automatically at the till.' },
    { title: 'Daily business report', text: 'End-of-day totals for sales, expenses, cash and mobile money — know exactly how today went.' },
    { title: 'Mobile money payments', text: 'Record MTN, Airtel and Zamtel Money payments per sale and reconcile them to your statements.' },
    { title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation.' },
  ],
  industriesTitle: 'For every kind of Zambian business',
  industriesIntro: 'From shops and pharmacies to hardware stores, restaurants and wholesalers — JibuSales fits the way you trade.',
  industries: [
    { title: 'Retail shops & minimarts', text: 'Fast checkout, units and measures, promotions and low-stock alerts.' },
    { title: 'Pharmacies', text: 'Batch and expiry tracking, prescription sales and controlled stock visibility.' },
    { title: 'Restaurants & bars', text: 'Menus, orders, tables, staff and daily takings coordinated in one place.' },
    { title: 'Hardware & building supplies', text: 'Varied units, bulk pricing, customer credit and supplier purchasing.' },
    { title: 'Fashion & cosmetics', text: 'Size and colour variants, promotions and repeat-customer records.' },
    { title: 'Wholesalers & distributors', text: 'Orders, deliveries, branch stock and credit terms managed properly.' },
    { title: 'Financial services agents', text: 'Float accounts, deposits, withdrawals, bill payments and day-close reconciliation.' },
    { title: 'Schools & training institutes', text: 'Students, courses, fee structures, term billing and balance follow-up.' },
  ],
  faqTitle: 'Common questions from Zambian owners',
  faqs: [
    { q: 'Does it work with Zambian mobile money?', a: 'Yes — you can record MTN, Airtel and Zamtel Money payments against sales alongside cash, and reconcile them against your statements.' },
    { q: 'Is the software priced in kwacha?', a: 'Your business data, prices and reports are all in ZMW. Talk to us about a plan that fits your business size.' },
    { q: 'Can I use it on more than one device?', a: 'Yes. Your team can sell on phones, tablets or computers, and everything stays in sync across devices and branches.' },
    { q: 'What happens when the internet goes down?', a: 'The point of sale keeps working offline and syncs your transactions automatically when connectivity returns.' },
    { q: 'Do I need accounting knowledge to use it?', a: 'No. The reports are built for business owners — clear totals, trends and balances without accounting jargon.' },
  ],
  ctaTitle: 'Book a demo built around your business',
  ctaText: 'See how JibuSales handles sales, stock and accounts for a business like yours — in kwacha, on devices you already own.',
}

const zaCopy: CountryCopy = {
  metaTitle: 'Business Management Software South Africa | JibuSales — POS, Stock & Accounts',
  metaDescription: 'JibuSales is business management software for South African SMEs. Point of sale, inventory, customer credit, expenses and reports in rand — for retail, restaurants, salons and multi-branch businesses.',
  keywords: 'business management software South Africa, POS software South Africa, retail management software South Africa, inventory software South Africa, accounting software for small business South Africa, SME business software South Africa, point of sale system South Africa rand, shop management software Johannesburg Cape Town Durban, business software POPIA compliant',
  ogLocale: 'en_ZA',
  heroEyebrow: 'Business software for South Africa',
  heroTitle: 'A sharper way to run your South African business.',
  heroSubtitle: 'JibuSales brings sales, stock, customers and the numbers behind them into one workspace — built for SA retail conditions, from spaza shops to multi-branch groups.',
  heroBullets: ['Prices and reports in South African rand (R)', 'Card, cash, EFT and instant-payment friendly records', 'Built for single stores and multi-branch groups'],
  primaryCta: 'Start free trial',
  secondaryCta: 'See how it works',
  stats: [
    { value: 'R', label: 'Native rand pricing and reporting' },
    { value: 'POPIA', label: 'Privacy-conscious by design' },
    { value: 'Multi-branch', label: 'One view across all locations' },
  ],
  localTitle: 'Made for South African trading conditions',
  localIntro: 'Card payments, instant transfers, VAT at 15%, load-shedding resilience and customers who expect fast, professional service — JibuSales is designed around all of it.',
  localPoints: [
    { title: 'Rand-native everything', text: 'Prices, receipts, invoices and reports are in ZAR with VAT-aware totals at the current 15% rate.' },
    { title: 'Every payment method', text: 'Record card, cash, EFT and instant payment transactions against sales so reconciliation is straightforward.' },
    { title: 'Load-shedding resilient', text: 'The point of sale keeps trading through power and connectivity gaps, then syncs when you are back up.' },
    { title: 'Privacy matters', text: 'Customer data handling follows privacy best practice, keeping you on the right side of POPIA.' },
  ],
  featureTitle: 'Professional tools, small-business friendly',
  featureIntro: 'Enterprise-grade structure without the enterprise price or complexity — set up in minutes, useful on day one.',
  features: [
    { title: 'Point of sale', text: 'Fast checkout with barcode scanning, quick-add items, held sales, returns, tables for restaurants and clean receipts.' },
    { title: 'Stock control', text: 'Track quantities, variants, low-stock alerts and supplier purchasing so shelves match the system.' },
    { title: 'Customer credit & layby', text: 'Track balances, payment plans and reminders — built for how SA customers actually buy.' },
    { title: 'Expenses & accounting', text: 'Record expenses, manage cash accounts and get profit reports your accountant will thank you for.' },
    { title: 'Team permissions', text: 'Cashiers, managers and owners each get exactly the access their role needs — with an audit trail.' },
    { title: 'Reports & insights', text: 'Daily takings, best sellers, stock valuation, debtors and branch comparisons at a glance.' },
    { title: 'Sales, offers & promotions', text: 'Run discounts, bundles and promotional pricing that apply automatically at checkout.' },
    { title: 'Daily business report', text: 'A clear end-of-day summary of sales, expenses and payments — built for the owner who closes the shop.' },
    { title: 'Every payment method', text: 'Record card, cash, EFT and instant payments per sale so reconciliation stays simple.' },
    { title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation.' },
  ],
  industriesTitle: 'Built for SA industries',
  industriesIntro: 'From retail and hospitality to services and property — JibuSales adapts to how your business earns.',
  industries: [
    { title: 'Retail & supermarkets', text: 'Fast checkout, promotions, units and measures, and multi-branch stock control.' },
    { title: 'Restaurants, cafés & bars', text: 'Tables, orders, menus, staff shifts and daily takings in one connected flow.' },
    { title: 'Salons, barbers & spas', text: 'Appointments, walk-ins, staff commissions and service packages.' },
    { title: 'Pharmacies & clinics', text: 'Dispensing records, patient-linked sales and controlled stock visibility.' },
    { title: 'Hardware & building supplies', text: 'Varied units, bulk pricing, credit accounts and supplier management.' },
    { title: 'Property management', text: 'Units, tenants, rent schedules, collections and arrears reporting.' },
    { title: 'Financial services & agents', text: 'Float accounts, deposits, withdrawals, bill payments and day-close reconciliation.' },
    { title: 'Schools & training', text: 'Students, courses, fee structures, term billing and balance follow-up.' },
    { title: 'Manufacturing & production', text: 'Bills of materials, production orders, wastage tracking and true cost of goods.' },
  ],
  faqTitle: 'What South African business owners ask',
  faqs: [
    { q: 'Does JibuSales handle VAT correctly?', a: 'Yes — prices, receipts and reports are VAT-aware at the current 15% rate, so your records line up with SARS requirements.' },
    { q: 'Can it handle card and EFT payments?', a: 'You can record all payment types against each sale — card, cash, EFT and instant payments — so daily reconciliation is simple.' },
    { q: 'Is my customer data protected under POPIA?', a: 'We follow privacy best practice with secure handling of customer information, role-based access and audit trails.' },
    { q: 'Will it keep working during load-shedding?', a: 'The point of sale is built to keep selling through power and connectivity interruptions, then sync automatically.' },
    { q: 'Can I run multiple branches?', a: 'Yes — manage each branch with consolidated stock, sales and financial reporting for the owner.' },
  ],
  ctaTitle: 'See it working for a business like yours',
  ctaText: 'Book a demo and we will walk you through sales, stock and accounts — configured for the way South African businesses trade.',
}

const mwCopy: CountryCopy = {
  metaTitle: 'Business Management Software in Malawi | JibuSales — Sales, Stock & Accounts',
  metaDescription: 'JibuSales helps Malawian businesses manage sales, inventory, customers and accounts in kwacha. Point of sale, mobile money records, expenses and reports for shops, pharmacies and traders.',
  keywords: 'business management software Malawi, business software Malawi, POS software Malawi, inventory software Malawi, accounting software Malawi Lilongwe Blantyre, retail management software Malawi, mobile money business software Malawi, shop management system Malawi kwacha, SME software Malawi',
  ogLocale: 'en_MW',
  heroEyebrow: 'Business software for Malawi',
  heroTitle: 'Run your business with numbers you can trust.',
  heroSubtitle: 'JibuSales connects sales, stock, customers and money for Malawian businesses — from a single shop in Lilongwe or Blantyre to growing multi-branch operations.',
  heroBullets: ['Prices and reports in Malawian kwacha (MK)', 'Mobile money friendly: Airtel Money and TNM Mpamba', 'Simple enough for any owner, powerful enough to grow'],
  primaryCta: 'Start free trial',
  secondaryCta: 'See how it works',
  stats: [
    { value: 'MK', label: 'Native kwacha pricing and reporting' },
    { value: 'MoMo', label: 'Mobile money reconciled to sales' },
    { value: 'Simple', label: 'No accounting degree needed' },
  ],
  localTitle: 'Built for Malawian business realities',
  localIntro: 'Many businesses run on notebooks and memory. Mobile money is growing fast, connectivity can be unreliable, and every kwacha matters. JibuSales is designed for exactly that.',
  localPoints: [
    { title: 'Kwacha-native records', text: 'Prices, receipts, invoices and reports are in MWK with VAT-aware totals at the current 16.5% rate.' },
    { title: 'Mobile money ready', text: 'Record Airtel Money and TNM Mpamba payments against sales so your books match your mobile money statements.' },
    { title: 'Works through outages', text: 'Keep selling when the internet drops — transactions sync automatically once you are back online.' },
    { title: 'Owner-friendly reports', text: 'Daily takings, best sellers, stock levels and who owes you money — clear enough for any owner to read.' },
  ],
  featureTitle: 'Everything a growing business needs',
  featureIntro: 'One workspace for the daily work and the financial picture — no more notebooks, no more guesswork.',
  features: [
    { title: 'Point of sale', text: 'Fast checkout with barcode scanning, quick-add items, held sales, returns and receipts on any device.' },
    { title: 'Stock control', text: 'Know exactly what you have, what is low and what is not selling — with supplier purchasing included.' },
    { title: 'Credit tracking', text: 'Manage customer balances and payment reminders so credit sales do not become forgotten debts.' },
    { title: 'Expenses & money in/out', text: 'Track expenses, cash and mobile money movements, and see your real profit.' },
    { title: 'Staff roles', text: 'Give each team member the access their job needs — with accountability built in.' },
    { title: 'Reports & insights', text: 'Best sellers, daily takings, stock valuation and customer balances in plain language.' },
    { title: 'Sales, offers & promotions', text: 'Create discounts and bundles that apply automatically at the till — no price mistakes.' },
    { title: 'Daily business report', text: 'End-of-day totals for sales, expenses and mobile money — know exactly how today went.' },
    { title: 'Mobile money payments', text: 'Record Airtel Money and TNM Mpamba payments per sale and reconcile them to your statements.' },
    { title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation.' },
  ],
  industriesTitle: 'For Malawian shops and businesses',
  industriesIntro: 'From retail shops and pharmacies to restaurants and wholesalers — JibuSales fits the way you trade.',
  industries: [
    { title: 'Retail shops & minimarts', text: 'Fast checkout, units and measures, promotions and low-stock alerts.' },
    { title: 'Pharmacies', text: 'Batch and expiry tracking, prescription sales and controlled stock visibility.' },
    { title: 'Restaurants & takeaways', text: 'Menus, orders, staff and daily takings in one place.' },
    { title: 'Hardware & building supplies', text: 'Varied units, bulk pricing, credit accounts and supplier management.' },
    { title: 'Fashion & cosmetics', text: 'Size and colour variants, promotions and customer records.' },
    { title: 'Agro-inputs & produce', text: 'Weigh-based selling, seasonal stock and credit for trusted customers.' },
    { title: 'Financial services agents', text: 'Float accounts, deposits, withdrawals, bill payments and day-close reconciliation.' },
    { title: 'Schools & training institutes', text: 'Students, courses, fee structures, term billing and balance follow-up.' },
  ],
  faqTitle: 'Questions Malawian owners ask',
  faqs: [
    { q: 'Does JibuSales work with Malawian mobile money?', a: 'Yes — record Airtel Money and TNM Mpamba payments against sales alongside cash, and reconcile them against your statements.' },
    { q: 'Is everything in kwacha?', a: 'Yes. Prices, receipts, invoices, expenses and all reports are in Malawian kwacha (MK) with VAT-aware totals.' },
    { q: 'What if the internet goes down?', a: 'The point of sale keeps working offline and syncs all transactions automatically when connectivity returns.' },
    { q: 'Can my staff use it on their phones?', a: 'Yes — the system works on phones, tablets and computers, so your team can sell from wherever they are.' },
    { q: 'Do I need an accountant to use it?', a: 'No. The reports are designed for owners — clear totals, trends and balances without accounting jargon.' },
  ],
  ctaTitle: 'See your business clearly — starting today',
  ctaText: 'Book a demo and we will show you sales, stock and accounts working together, in kwacha, on devices you already own.',
}

const maEnCopy: CountryCopy = {
  metaTitle: 'Business Management Software Morocco | JibuSales — POS, Stock & Accounts',
  metaDescription: 'JibuSales helps Moroccan businesses manage sales, inventory, customers and accounts in dirhams. Point of sale, expenses and reports for shops, restaurants, pharmacies and services — available in English, French and Arabic.',
  keywords: 'business management software Morocco, POS software Morocco, inventory software Morocco, retail management software Morocco, logiciel de gestion commercial Maroc, logiciel de caisse Maroc, gestion des stocks Maroc, software business Casablanca Rabat, SME software Morocco',
  ogLocale: 'en_MA',
  heroEyebrow: 'Business software for Morocco',
  heroTitle: 'Manage your Moroccan business in one workspace.',
  heroSubtitle: 'JibuSales connects sales, stock, customers and finances — with full support for French and Arabic, and reporting in Moroccan dirhams.',
  heroBullets: ['English, French and Arabic support', 'Prices and reports in Moroccan dirhams (MAD)', 'Built for shops, restaurants, pharmacies and services'],
  primaryCta: 'Start free trial',
  secondaryCta: 'See how it works',
  stats: [
    { value: 'MAD', label: 'Native dirham pricing and reporting' },
    { value: 'FR / AR', label: 'Full French and Arabic support' },
    { value: 'TVA', label: 'VAT-aware totals at 20%' },
  ],
  localTitle: 'Designed for Moroccan businesses',
  localIntro: 'Morocco trades in French, Arabic and Darija — and your software should too. JibuSales supports your team in the language they think in, with the numbers in dirhams.',
  localPoints: [
    { title: 'Trilingual by design', text: 'Switch between English, French and Arabic — your whole team works in the language they prefer.' },
    { title: 'Dirham-native records', text: 'Every price, receipt, invoice and report is in MAD with TVA-aware totals at the current 20% rate.' },
    { title: 'Local payment reality', text: 'Record card payments, cash and bank transfers against sales so daily reconciliation stays simple.' },
    { title: 'Grows across branches', text: 'Start with one shop in Casablanca or Marrakech and add branches with consolidated owner reporting.' },
  ],
  featureTitle: 'Complete tools for your business',
  featureIntro: 'From the point of sale to the back office — sales, stock, customers and accounts in one connected workspace.',
  features: [
    { title: 'Point of sale', text: 'Fast checkout with barcode scanning, quick-add items, held sales, returns and clean receipts.' },
    { title: 'Stock control', text: 'Track quantities, variants, low-stock alerts and supplier purchasing so shelves match the system.' },
    { title: 'Customer credit & loyalty', text: 'Track balances, credit terms and repeat customers — built for how Moroccan shops trade.' },
    { title: 'Expenses & accounting', text: 'Record expenses, manage cash accounts and get profit reports that make sense.' },
    { title: 'Team permissions', text: 'Cashiers, managers and owners each get exactly the access their role needs.' },
    { title: 'Reports & insights', text: 'Daily takings, best sellers, stock valuation and branch comparisons at a glance.' },
    { title: 'Sales, offers & promotions', text: 'Run discounts, bundles and promotional offers that apply automatically at the till.' },
    { title: 'Daily business report', text: 'An end-of-day summary of sales, expenses and payments — know exactly how today went.' },
    { title: 'Card & mobile payments', text: 'Record card, cash and bank payments per sale so daily reconciliation stays simple.' },
    { title: 'Financial services & agent banking', text: 'Float accounts, deposits, withdrawals, bill payments and commissions with end-of-day reconciliation.' },
  ],
  industriesTitle: 'For Moroccan businesses',
  industriesIntro: 'From retail and hospitality to services and healthcare — JibuSales adapts to how your business earns.',
  industries: [
    { title: 'Retail shops & supermarkets', text: 'Fast checkout, promotions, units and measures, and multi-branch stock control.' },
    { title: 'Restaurants & cafés', text: 'Tables, orders, menus, staff shifts and daily takings in one flow.' },
    { title: 'Pharmacies', text: 'Batch and expiry tracking, prescription sales and controlled stock visibility.' },
    { title: 'Clothing & cosmetics', text: 'Size and colour variants, promotions and customer loyalty.' },
    { title: 'Hardware & building supplies', text: 'Varied units, bulk pricing, credit accounts and supplier management.' },
    { title: 'Services & clinics', text: 'Appointments, patient or client records and service billing.' },
    { title: 'Financial services & agents', text: 'Float accounts, deposits, withdrawals, bill payments and day-close reconciliation.' },
    { title: 'Schools & training', text: 'Students, courses, fee structures, term billing and balance follow-up.' },
    { title: 'Manufacturing & production', text: 'Bills of materials, production orders, wastage tracking and true cost of goods.' },
  ],
  faqTitle: 'Questions Moroccan owners ask',
  faqs: [
    { q: 'Is JibuSales available in French and Arabic?', a: 'Yes — you can switch the interface between English, French and Arabic, so every member of your team works in their preferred language.' },
    { q: 'Does it handle Moroccan VAT (TVA)?', a: 'Yes — prices, receipts and reports are TVA-aware at the current 20% rate.' },
    { q: 'Can I price in dirhams?', a: 'Absolutely — MAD is the default currency. All prices, invoices, expenses and reports are in Moroccan dirhams.' },
    { q: 'What payment methods can I record?', a: 'You can record card payments, cash and bank transfers against each sale, keeping daily reconciliation simple.' },
    { q: 'Can I manage several branches?', a: 'Yes — manage each branch with consolidated stock, sales and financial reporting for the owner.' },
  ],
  ctaTitle: 'See JibuSales running your business',
  ctaText: 'Book a demo and we will show you sales, stock and accounts working together — in French, Arabic or English, in dirhams.',
}

const maFrCopy: CountryCopy = {
  metaTitle: 'Logiciel de gestion d\'entreprise au Maroc | JibuSales — Ventes, stock & comptabilité',
  metaDescription: 'JibuSales est un logiciel de gestion pour les entreprises marocaines : point de vente, stocks, clients et comptabilité en dirhams. Disponible en français, arabe et anglais pour commerces, restaurants et pharmacies.',
  keywords: 'logiciel de gestion commerciale Maroc, logiciel de caisse Maroc, logiciel de gestion de stock Maroc, logiciel comptabilité petite entreprise Maroc, logiciel POS Maroc, gestion des ventes Maroc, logiciel de gestion Casablanca Rabat Marrakech, logiciel de caisse enregistreuse Maroc, TVA logiciel gestion',
  ogLocale: 'fr_MA',
  heroEyebrow: 'Logiciel de gestion pour le Maroc',
  heroTitle: 'Gérez votre entreprise marocaine dans un seul espace.',
  heroSubtitle: 'JibuSales réunit ventes, stocks, clients et finances — avec un support complet en français et en arabe, et des rapports en dirhams marocains.',
  heroBullets: ['Interface en français, arabe et anglais', 'Prix et rapports en dirhams marocains (MAD)', 'Conçu pour commerces, restaurants, pharmacies et services'],
  primaryCta: 'Essai gratuit',
  secondaryCta: 'Voir la démo',
  stats: [
    { value: 'MAD', label: 'Prix et rapports en dirhams' },
    { value: 'FR / AR', label: 'Support français et arabe complet' },
    { value: 'TVA', label: 'Totaux avec TVA à 20 %' },
  ],
  localTitle: 'Conçu pour les entreprises marocaines',
  localIntro: 'Au Maroc, on travaille en français, en arabe et en darija — votre logiciel doit faire pareil. JibuSales s\'adapte à la langue de votre équipe, avec des chiffres en dirhams.',
  localPoints: [
    { title: 'Trilingue par conception', text: 'Basculez entre français, arabe et anglais — chaque membre de votre équipe travaille dans sa langue.' },
    { title: 'Fiches en dirhams', text: 'Chaque prix, reçu, facture et rapport est en MAD avec des totaux TVA à 20 %.' },
    { title: 'Paiements locaux', text: 'Enregistrez paiements par carte, espèces et virements bancaires pour une réconciliation quotidienne simple.' },
    { title: 'Multi-agences', text: 'Commencez avec une boutique à Casablanca ou Marrakech et ajoutez des branches avec des rapports consolidés.' },
  ],
  featureTitle: 'Des outils complets pour votre entreprise',
  featureIntro: 'Du point de vente au back-office — ventes, stocks, clients et comptabilité dans un espace connecté.',
  features: [
    { title: 'Point de vente', text: 'Caisse rapide avec code-barres, articles rapides, ventes en attente, retours et reçus propres.' },
    { title: 'Gestion des stocks', text: 'Suivez quantités, variantes, alertes de stock bas et achats fournisseurs — les rayons reflètent toujours le système.' },
    { title: 'Crédit & fidélité client', text: 'Suivez soldes, conditions de crédit et clients réguliers — adapté au commerce marocain.' },
    { title: 'Dépenses & comptabilité', text: 'Enregistrez dépenses et mouvements de caisse, et obtenez des rapports de profit clairs.' },
    { title: 'Permissions d\'équipe', text: 'Caissiers, managers et dirigeants ont chacun exactement l\'accès nécessaire à leur rôle.' },
    { title: 'Rapports & analyses', text: 'Chiffre du jour, meilleures ventes, valorisation du stock et comparaison des branches en un coup d\'œil.' },
    { title: 'Ventes, promotions & offres', text: 'Créez remises, lots et offres promotionnelles appliquées automatiquement en caisse.' },
    { title: 'Rapport journalier', text: 'Un bilan de fin de journée : ventes, dépenses et paiements — sachez exactement comment s\'est passé votre journée.' },
    { title: 'Paiements carte & mobile', text: 'Enregistrez paiements par carte, espèces et virements pour chaque vente — la réconciliation reste simple.' },
    { title: 'Services financiers & agents bancaires', text: 'Comptes de float, dépôts, retraits, paiements de factures et commissions avec rapprochement en fin de journée.' },
  ],
  industriesTitle: 'Pour les entreprises marocaines',
  industriesIntro: 'Du commerce au restauration en passant par la santé et les services — JibuSales s\'adapte à votre activité.',
  industries: [
    { title: 'Commerces & supermarchés', text: 'Caisse rapide, promotions, unités et mesures, stock multi-agences.' },
    { title: 'Restaurants & cafés', text: 'Tables, commandes, menus, équipes et chiffre du jour dans un seul flux.' },
    { title: 'Pharmacies', text: 'Suivi des lots et dates de péremption, ventes sur ordonnance, stock contrôlé.' },
    { title: 'Vêtements & cosmétique', text: 'Tailles et couleurs, promotions et fidélisation client.' },
    { title: 'Quincaillerie & BTP', text: 'Unités variées, prix de gros, comptes de crédit et gestion fournisseurs.' },
    { title: 'Services & cliniques', text: 'Rendez-vous, dossiers clients ou patients et facturation de services.' },
    { title: 'Services financiers & agents', text: 'Comptes de float, dépôts, retraits, paiements de factures et rapprochement en fin de journée.' },
    { title: 'Écoles & centres de formation', text: 'Élèves, cours, grilles de frais, facturation par trimestre et suivi des soldes.' },
    { title: 'Fabrication & production', text: 'Nomenclatures, ordres de production, suivi des pertes et coût réel des marchandises.' },
  ],
  faqTitle: 'Questions fréquentes des chefs d\'entreprise',
  faqs: [
    { q: 'JibuSales est-il disponible en français et en arabe ?', a: 'Oui — vous pouvez basculer l\'interface entre français, arabe et anglais. Chaque membre de votre équipe travaille dans sa langue préférée.' },
    { q: 'La TVA marocaine est-elle gérée ?', a: 'Oui — prix, reçus et rapports intègrent la TVA à 20 %, le taux actuel.' },
    { q: 'Puis-je travailler en dirhams ?', a: 'Absolument — le MAD est la devise par défaut. Prix, factures, dépenses et rapports sont en dirhams marocains.' },
    { q: 'Quels moyens de paiement puis-je enregistrer ?', a: 'Carte, espèces et virements bancaires pour chaque vente — la réconciliation quotidienne reste simple.' },
    { q: 'Puis-je gérer plusieurs agences ?', a: 'Oui — gérez chaque agence avec des rapports de stock, ventes et finances consolidés pour le dirigeant.' },
  ],
  ctaTitle: 'Découvrez JibuSales sur votre entreprise',
  ctaText: 'Réservez une démo et nous vous montrerons ventes, stocks et comptabilité réunis — en français, arabe ou anglais, en dirhams.',
}

const maArCopy: CountryCopy = {
  metaTitle: 'برنامج إدارة الأعمال في المغرب | JibuSales — المبيعات والمخزون والمحاسبة',
  metaDescription: 'يساعد JibuSales الشركات المغربية على إدارة المبيعات والمخزون والعملاء والحسابات بالدرهم المغربي. نقطة البيع والمصاريف والتقارير للمحلات والمطاعم والصيدليات والخدمات — متوفر بالعربية والفرنسية والإنجليزية.',
  keywords: 'برنامج إدارة الأعمال المغرب, برنامج نقاط البيع المغرب, برنامج محاسبة المغرب, إدارة المخزون المغرب, برنامج كاشير المغرب, برنامج إدارة المحلات المغرب, software gestion entreprise Maroc, logiciel de caisse Maroc, gestion des stocks Maroc',
  ogLocale: 'ar_MA',
  heroEyebrow: 'برنامج إدارة للأعمال المغربية',
  heroTitle: 'أدِر مقاولتك المغربية من مساحة واحدة.',
  heroSubtitle: 'يجمع JibuSales المبيعات والمخزون والعملاء والمالية في مكان واحد — مع دعم كامل للعربية والفرنسية وتقارير بالدرهم المغربي.',
  heroBullets: ['واجهة بالعربية والفرنسية والإنجليزية', 'الأسعار والتقارير بالدرهم المغربي (MAD)', 'مصمم للمحلات والمطاعم والصيدليات والخدمات'],
  primaryCta: 'ابدأ التجربة المجانية',
  secondaryCta: 'شاهد كيف يعمل',
  stats: [
    { value: 'MAD', label: 'أسعار وتقارير بالدرهم المغربي' },
    { value: 'AR / FR', label: 'دعم كامل بالعربية والفرنسية' },
    { value: 'TVA', label: 'إجماليات مع VAT بنسبة 20%' },
  ],
  localTitle: 'مصمم للشركات المغربية',
  localIntro: 'في المغرب نشتغل بالفرنسية والعربية والدارجة — وبرنامجك يجب أن يفعل الشيء نفسه. يتكيف JibuSales مع لغة فريقك، مع أرقام بالدرهم.',
  localPoints: [
    { title: 'ثلاث لغات منذ التصميم', text: 'بدّل بين العربية والفرنسية والإنجليزية — كل عضو في فريقك يعمل بلغته المفضلة.' },
    { title: 'سجلات بالدرهم', text: 'كل سعر ووصل وفاتورة وتقرير بالدرهم المغربي (MAD) مع إجماليات VAT بنسبة 20%.' },
    { title: 'وسائل الدفع المحلية', text: 'سجّل الدفع بالبطاقة والنقد والتحويل البنكي لكل عملية بيع لتبقى التسوية اليومية بسيطة.' },
    { title: 'نمو عبر الفروع', text: 'ابدأ بمتجر واحد في الدار البيضاء أو مراكش وأضف فروعاً مع تقارير موحدة للمالك.' },
  ],
  featureTitle: 'أدوات كاملة لمقاولتك',
  featureIntro: 'من نقطة البيع إلى المكتب الخلفي — المبيعات والمخزون والعملاء والحسابات في مساحة متصلة واحدة.',
  features: [
    { title: 'نقطة البيع', text: 'كاشير سريع مع مسح الباركود والإضافة السريعة والمبيعات المعلقة والمرتجعات ووصول نظيفة.' },
    { title: 'إدارة المخزون', text: 'تتبّع الكميات والمتغيرات وتنبيهات نقص المخزون ومشتريات الموردين — الرفوف تطابق النظام دائماً.' },
    { title: 'ائتمان العملاء والولاء', text: 'تتبّع الأرصدة وشروط الائتمان والعملاء الدائمين — مصمم للتجارة المغربية.' },
    { title: 'المصاريف والمحاسبة', text: 'سجّل المصاريف وأدر الحسابات النقدية واحصل على تقارير أرباح واضحة.' },
    { title: 'صلاحيات الفريق', text: 'الكاشير والمدير والمالك يحصل كل واحد على صلاحيات دوره بالضبط.' },
    { title: 'التقارير والتحليلات', text: 'مبيعات اليوم والأكثر مبيعاً وتقييم المخزون ومقارنة الفروع في لمحة.' },
    { title: 'المبيعات والعروض والخصومات', text: 'أنشئ خصومات وعروضاً ترويجية تُطبَّق تلقائياً عند الكاشير — بدون أخطاء في الأسعار.' },
    { title: 'التقرير اليومي', text: 'ملخص نهاية اليوم للمبيعات والمصاريف والمدفوعات — اعرف بالضبط كيف كان يومك.' },
    { title: 'الدفع بالبطاقة والمحفظة', text: 'سجّل الدفع بالبطاقة والنقد والتحويل لكل عملية بيع لتبقى التسوية اليومية بسيطة.' },
    { title: 'الخدمات المالية ووكالة البنوك', text: 'حسابات العوم (Float) والإيداعات والسحوبات ودفع الفواتير والعمولات مع تسوية نهاية اليوم.' },
  ],
  industriesTitle: 'للشركات المغربية',
  industriesIntro: 'من التجارة والمطاعم إلى الصحة والخدمات — يتكيف JibuSales مع طريقة أرباحك.',
  industries: [
    { title: 'المحلات والسوبرماركت', text: 'كاشير سريع وعروض ووحدات قياس ومخزون متعدد الفروع.' },
    { title: 'المطاعم والمقاهي', text: 'الطاولات والطلبات والقوائم والورديات ومبيعات اليوم في تدفق واحد.' },
    { title: 'الصيدليات', text: 'تتبع الدفعات وتواريخ الصلاحية والمبيعات بوصفة طبية ومخزون مضبوط.' },
    { title: 'الملابس ومستحضرات التجميل', text: 'مقاسات وألوان وعروض وولاء للعملاء.' },
    { title: 'الحدادة ومواد البناء', text: 'وحدات متنوعة وأسعار الجملة وحسابات الائتمان وإدارة الموردين.' },
    { title: 'الخدمات والعيادات', text: 'المواعيد وملفات العملاء أو المرضى وفوترة الخدمات.' },
    { title: 'الخدمات المالية والوكلاء', text: 'حسابات العوم والإيداعات والسحوبات ودفع الفواتير والتسوية اليومية.' },
    { title: 'المدارس ومراكز التكوين', text: 'التلاميذ والدروس وهياكل الرسوم والفوترة الفصلية ومتابعة الأرصدة.' },
    { title: 'التصنيع والإنتاج', text: 'قوائم المواد وأوامر الإنتاج وتتبع الهدر وتكلفة البضاعة الحقيقية.' },
  ],
  faqTitle: 'أسئلة يسألها أصحاب الشركات',
  faqs: [
    { q: 'هل JibuSales متوفر بالعربية والفرنسية؟', a: 'نعم — يمكنك التبديل بين العربية والفرنسية والإنجليزية، فيعمل كل عضو في فريقك بلغته المفضلة.' },
    { q: 'هل يدعم ضريبة القيمة المضافة (TVA)؟', a: 'نعم — الأسعار والوصولات والتقارير تراعي TVA بنسبة 20% الحالية.' },
    { q: 'هل يمكنني التسعير بالدرهم؟', a: 'بالتأكيد — الدرهم المغربي هو العملة الافتراضية. كل الأسعار والفواتير والمصاريف والتقارير بالدرهم.' },
    { q: 'ما وسائل الدفع التي يمكنني تسجيلها؟', a: 'يمكنك تسجيل الدفع بالبطاقة والنقد والتحويل البنكي لكل عملية بيع، مما يُبقي التسوية اليومية بسيطة.' },
    { q: 'هل يمكنني إدارة عدة فروع؟', a: 'نعم — أدر كل فرع مع تقارير موحدة للمخزون والمبيعات والمالية للمالك.' },
  ],
  ctaTitle: 'شاهد JibuSales وهو يدير مقاولتك',
  ctaText: 'احجز عرضاً توضيحياً وسنريك المبيعات والمخزون والحسابات وهي تعمل معاً — بالعربية أو الفرنسية أو الإنجليزية، بالدرهم.',
}

export const countries: Record<string, CountryContent> = {
  'ghana': {
    slug: 'ghana', code: 'GH', name: 'Ghana', nativeName: 'Ghana',
    currency: 'GHS', currencyName: 'Ghanaian cedi', phonePrefix: '+233',
    vatNote: 'VAT 15% with NHIL and GETFund levies',
    payments: ['MTN Mobile Money', 'AirtelTigo Money', 'Cash', 'Bank transfer'],
    paths: { en: '/ghana' },
    languages: [{ code: 'en', label: 'English', dir: 'ltr' }],
    copy: { en: ghCopy },
  },
  'zambia': {
    slug: 'zambia', code: 'ZM', name: 'Zambia', nativeName: 'Zambia',
    currency: 'ZMW', currencyName: 'Zambian kwacha', phonePrefix: '+260',
    vatNote: 'VAT 16%',
    payments: ['MTN Mobile Money', 'Airtel Money', 'Zamtel Money', 'Cash', 'Bank transfer'],
    paths: { en: '/zambia' },
    languages: [{ code: 'en', label: 'English', dir: 'ltr' }],
    copy: { en: zmCopy },
  },
  'south-africa': {
    slug: 'south-africa', code: 'ZA', name: 'South Africa', nativeName: 'South Africa',
    currency: 'ZAR', currencyName: 'South African rand', phonePrefix: '+27',
    vatNote: 'VAT 15%',
    payments: ['Card payments', 'Cash', 'EFT', 'Instant payments'],
    paths: { en: '/south-africa' },
    languages: [{ code: 'en', label: 'English', dir: 'ltr' }],
    copy: { en: zaCopy },
  },
  'malawi': {
    slug: 'malawi', code: 'MW', name: 'Malawi', nativeName: 'Malawi',
    currency: 'MWK', currencyName: 'Malawian kwacha', phonePrefix: '+265',
    vatNote: 'VAT 16.5%',
    payments: ['Airtel Money', 'TNM Mpamba', 'Cash', 'Bank transfer'],
    paths: { en: '/malawi' },
    languages: [{ code: 'en', label: 'English', dir: 'ltr' }],
    copy: { en: mwCopy },
  },
  'morocco': {
    slug: 'morocco', code: 'MA', name: 'Morocco', nativeName: 'المغرب · Maroc',
    currency: 'MAD', currencyName: 'Moroccan dirham', phonePrefix: '+212',
    vatNote: 'TVA 20%',
    payments: ['Card payments', 'Cash', 'Bank transfer', 'Mobile payment'],
    paths: { en: '/morocco', fr: '/morocco/fr', ar: '/morocco/ar' },
    languages: [
      { code: 'en', label: 'English', dir: 'ltr' },
      { code: 'fr', label: 'Français', dir: 'ltr' },
      { code: 'ar', label: 'العربية', dir: 'rtl' },
    ],
    copy: { en: maEnCopy, fr: maFrCopy, ar: maArCopy },
  },
}

export const countryList = Object.values(countries)

// Markets where JibuSales operates but which don't have dedicated landing pages yet.
// Displayed as static text only — never linked.
export const additionalMarkets = [
  { name: 'Uganda', currency: 'UGX' },
  { name: 'Kenya', currency: 'KES' },
  { name: 'Tanzania', currency: 'TZS' },
  { name: 'Rwanda', currency: 'RWF' },
]
