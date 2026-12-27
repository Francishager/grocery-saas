import prisma from '../db.js';

// Seeds the user-guide system (user_guide_steps) with:
//  1. A step-by-step "first week" walkthrough per business type (audience='tenant',
//     businessType=<slug>, category=<slug>) so each tenant only sees their own type.
//  2. An admin trainee guide (audience='admin') teaching the SaaS admin how to
//     onboard, demo, and support each business type.
// Idempotent: existing steps (matched by audience+category+businessType+stepNumber)
// are never overwritten, so admin edits via /saas/user-guide are preserved.
// Run: node src/scripts/seed-user-guide-content.js

const t = (slug, label) => ({ slug, label });

const TYPES = [
  t('retail', 'Retail Store'),
  t('pharmacy', 'Pharmacy'),
  t('hardware', 'Hardware Store'),
  t('supermarket', 'Supermarket'),
  t('wholesale', 'Wholesale'),
  t('restaurant', 'Restaurant'),
  t('bar', 'Bar'),
  t('restaurant_bar', 'Restaurant & Bar'),
  t('cafe', 'Cafe'),
  t('coffee_shop', 'Coffee Shop'),
  t('fast_food', 'Fast Food'),
  t('hotel_restaurant', 'Hotel Restaurant'),
  t('bakery', 'Bakery'),
  t('service', 'Service Business'),
  t('financial_services', 'Financial Services'),
  t('salon_spa', 'Salon & Spa'),
  t('repair_shop', 'Repair Shop'),
  t('manufacturing', 'Manufacturing'),
  t('property_management', 'Property Management'),
  t('education', 'Education Institute'),
  t('other', 'Other Business'),
];

// What each business type sells/tracks — used to phrase the item-setup step.
const ITEM_NOUN = {
  retail: 'products', pharmacy: 'medicines and supplies', hardware: 'products',
  supermarket: 'products', wholesale: 'products', restaurant: 'menu items and ingredients',
  bar: 'drinks and bar supplies', restaurant_bar: 'menu items, drinks, and ingredients',
  cafe: 'menu items and ingredients', coffee_shop: 'menu items and ingredients',
  fast_food: 'menu items and ingredients', hotel_restaurant: 'menu items, rooms, and supplies',
  bakery: 'products, ingredients, and recipes', service: 'services',
  financial_services: 'services and charge types', salon_spa: 'services and packages',
  repair_shop: 'services and spare parts', manufacturing: 'raw materials and finished goods',
  property_management: 'rental units and properties', education: 'courses and fee items',
  other: 'products or services',
};

// Type-specific middle steps: [title, description]
const TYPE_STEPS = {
  retail: [
    ['Set up barcodes and categories', 'Assign a barcode or SKU to each product so the POS can scan quickly, and group items into categories (e.g. Beverages, Snacks) for faster selling and cleaner reports.'],
    ['Learn the POS sale flow', 'Open Sales, scan or tap items, choose the payment method (cash, card, mobile money), and tender change. Receipts print or send automatically.'],
    ['Handle returns and stock alerts', 'Use Sales Returns for refunds — stock adjusts automatically. Watch Inventory for low-stock alerts and reorder before you run out.'],
  ],
  pharmacy: [
    ['Track expiry-sensitive stock', 'Pharmacy sales depend on stock accuracy. Record batch/expiry details where your workflow needs them, run the expiry reports regularly, and never sell expired stock.'],
    ['Price and dispense carefully', 'Enter the correct strength, pack size, and price for each medicine. Use categories like Pain Relief, Antibiotics, and First Aid so staff find items fast.'],
    ['Control sensitive sales', 'Use staff permissions to limit who can discount, refund, or edit prices — these actions are logged in Activity Logs.'],
  ],
  hardware: [
    ['Sell by unit of measure', 'Hardware sells in mixed units — pieces, metres, bags, boxes. Set up the right unit for each product so quantities and totals stay correct.'],
    ['Quote and sell', 'For larger jobs, create an invoice/quote first, then convert it to a sale or collect payment when work is done. Track customer balances under Receivables.'],
    ['Watch fast/slow movers', 'Check the fast and slow moving products report monthly to reorder winners and discount dead stock.'],
  ],
  supermarket: [
    ['Organize a large catalogue', 'Use categories, sub-categories, and bulk Excel import (Inventory → Import) to load hundreds of products quickly. Set minStock for automatic low-stock alerts.'],
    ['Run promotions', 'Create discounts and promotions for slow-moving lines or seasonal stock. Check the Promotions section under Sales to keep offers organized.'],
    ['Handle peak-hour volume', 'Train cashiers on the fastest POS flow — scan, tender, receipt. Split payments (cash + mobile money) are supported for customers paying both ways.'],
  ],
  wholesale: [
    ['Set customer-group pricing', 'Create customer groups (Retail, VIP, Reseller) with their own price lists so each buyer sees the right prices automatically.'],
    ['Sell on credit', 'Wholesale buyers often pay later. Record credit sales — the customer balance builds under Receivables and you can invoice or collect payment later.'],
    ['Reconcile deliveries and payments', 'Match each delivery or invoice to payments received. Use Receivables aging to chase overdue accounts before they grow.'],
  ],
  restaurant: [
    ['Set up your menu', 'Add menu items in Inventory, then build recipes that link dishes to ingredients so stock deducts automatically when orders complete.'],
    ['Take and serve orders', 'Open the Restaurant module to create orders for tables or takeaways. Orders move through kitchen → served → paid, and completing payment creates the sale.'],
    ['Control food cost', 'Check production orders and waste tracking to see true food cost. Use the Daily Business Report at close to reconcile cash and sales for the day.'],
  ],
  bar: [
    ['Set up your drinks list', 'Add beverages and bar supplies as products. Keep prices current — a price edit takes seconds and affects all future sales.'],
    ['Run tabs and quick sales', 'For regulars, open a tab and settle it later. For walk-in sales, use the POS for the fastest checkout. Split payments are supported.'],
    ['Reconcile every shift', 'Use shift/day reports to match recorded sales against the cash in the till. Investigate variances before closing the day.'],
  ],
  restaurant_bar: [
    ['Set up food and drinks together', 'Add both kitchen menu items and bar drinks. Build recipes for food so ingredients deduct automatically; bar items can sell directly.'],
    ['Handle tables, tabs, and takeaway', 'Use the Restaurant module for table orders and the POS for quick bar sales. Tabs let customers run a bill and pay at the end.'],
    ['Watch both margins', 'Food cost and pour cost both matter. Review production/waste reports for kitchen items and the daily sales mix for bar vs food revenue.'],
  ],
  cafe: [
    ['Build a simple menu', 'Add drinks, snacks, and light meals. Use recipes for anything made in-house so ingredient stock deducts when sold.'],
    ['Serve quickly at the counter', 'Most cafe sales are immediate — use the POS for speed. For regulars, customer accounts keep purchase history and enable loyalty later.'],
    ['Track daily rhythm', 'Cafes peak at specific hours. The daily sales report shows hourly trends so you can staff and prep to match demand.'],
  ],
  coffee_shop: [
    ['Set up drinks and beans', 'Add brewed drinks, beans, and retail items (cups, beans to go). Recipes deduct milk/syrup stock automatically on each sale.'],
    ['Sell dine-in and retail', 'Use the POS for counter sales of both drinks and beans/merchandise. Customer accounts help you spot regulars and top spenders.'],
    ['Watch ingredient costs', 'Coffee and milk are your biggest costs. Check inventory valuation and the daily report to keep margins healthy.'],
  ],
  fast_food: [
    ['Create combo-friendly items', 'Set up mains, sides, and drinks as separate items so staff can ring up combos quickly, or create set-price combo items.'],
    ['Move fast at the counter', 'Train staff on the POS quick-sale flow. Most transactions are cash or mobile money — both are one-tap payment methods.'],
    ['Control waste and portions', 'Record wastage and production in the restaurant tools so you see true food cost, not just theoretical.'],
  ],
  hotel_restaurant: [
    ['Set up rooms and F&B together', 'Manage room bookings or restaurant orders depending on your operation — both feed into the same sales and inventory reports.'],
    ['Track guest charges', 'When guests charge meals or extras to their room, record them against the guest account so the folio stays accurate.'],
    ['Reconcile daily', 'Use the Daily Business Report to reconcile restaurant sales, bar sales, and any room charges before closing each day.'],
  ],
  bakery: [
    ['Model recipes and production', 'Define recipes for cakes, bread, and pastries so ingredient stock deducts when you produce or sell. Track production orders for daily bakes.'],
    ['Handle pre-orders and expiry', 'Baked goods expire fast — use expiry tracking and the expiry report to mark down or discard old stock before it becomes waste.'],
    ['Sell at the counter', 'Ring up counter sales on the POS. For custom cake orders, create an invoice first and collect payment on pickup or delivery.'],
  ],
  service: [
    ['Create your service catalogue', 'Add each service (consultation, repair visit, cleaning) with its price and estimated duration. Services don\'t track stock — just price and time.'],
    ['Schedule appointments and work orders', 'Use the service tools to book appointments and track work orders from intake to completion, so nothing falls through the cracks.'],
    ['Invoice and collect', 'Bill customers when work is done. Track unpaid invoices under Receivables and follow up with aging reports.'],
  ],
  financial_services: [
    ['Register your float accounts', 'Float Accounts are your source of truth until live provider rails are connected. Register each MoMo/bank float with its REAL current balance as the opening balance — transactions adjust it automatically and overdraws are blocked.'],
    ['Record customer transactions', 'Deposits, withdrawals, bill payments, and commissions all move through Financial Services → Transactions. Each one adjusts the linked float and posts to the books. Record same-day where possible and backdate (business date) when entry happens later — never skip a transaction entirely.'],
    ['Run day close daily', 'Day Close compares expected float balances against what you physically count. If you used the day summary, the expected figures already include the day\'s totals. Tick "Post variance adjustments" to bring each float\'s books in line with the physical count — surplus posts as income, shortage as expense, and the variance stays on record for investigation.'],
  ],
  salon_spa: [
    ['List your services and packages', 'Add services (cut, colour, massage) with prices and durations. Packages bundle multiple sessions at a set price for regulars.'],
    ['Book and track appointments', 'Schedule client appointments and assign them to staff. Completed services can be billed immediately or added to a client account.'],
    ['Track staff performance', 'Use staff activity and sales reports to see who is serving clients and generating revenue — useful for commissions.'],
  ],
  repair_shop: [
    ['Intake devices properly', 'Record each repair job as a work order with the device, reported fault, agreed price, and customer contact. Status tracking shows where each job sits.'],
    ['Track spare parts', 'Add commonly used parts to inventory so they deduct from stock as repairs consume them. Set reorder levels for fast-moving parts.'],
    ['Bill on completion', 'When a repair is done, invoice the customer and collect payment. Unpaid repairs stay visible under Receivables until settled.'],
  ],
  manufacturing: [
    ['Define your bill of materials', 'For each finished product, list the raw materials and quantities it consumes. The BOM drives automatic stock deduction when you produce.'],
    ['Run production orders', 'Create a production order to convert raw materials into finished goods. Wastage is recorded so you see true cost of manufacture.'],
    ['Watch material costs', 'Material price changes hit your margins directly. Review inventory valuation and production reports to keep costs visible.'],
  ],
  property_management: [
    ['Set up owners, properties, and units', 'Add each landlord/owner first, then the property and its units or plots. For owner-managed properties you can set a management fee — a percent of rent or a fixed amount per period — on the property before tenants move in.'],
    ['Onboard tenants and charge rent', 'Create the tenancy on the unit, set rent, deposit, advance months, and late-fee rules. JibuSales creates monthly rent charges automatically; on managed properties each charge can split into your management fee and the amount due to the owner.'],
    ['Collect, plan, and settle arrears', 'Record rent payments against periods, use payment plans for agreed arrears, apply held deposits only when policy allows, and write off truly uncollectible balances with a reason — write-offs post the right journals and stay visible on statements.'],
  ],
  education: [
    ['Set up courses and fee structures', 'Add courses, terms, and fee items (tuition, registration, materials) so invoices match your real fee structure.'],
    ['Manage students and billing', 'Keep student records linked to their fee accounts. Generate invoices per term and track who has paid and who owes.'],
    ['Follow up on balances', 'Use receivables aging to chase outstanding fees before terms end. Payment reminders keep collections moving without awkward calls.'],
  ],
  other: [
    ['Adapt the basics to your business', 'The core flow is the same for every business: add your items, record sales, track customers, and close the day. Tailor categories and items to how you actually work.'],
    ['Explore modules you need', 'Enable only the modules your plan includes — inventory, sales, accounting, and reports cover most businesses. Add modules later as you grow.'],
    ['Ask us to customise', 'If your business needs something specific, contact support — many workflows can be configured without custom development.'],
  ],
};

// Extra walkthrough steps appended AFTER the standard closing steps, so they get
// fresh stepNumbers and never renumber (and duplicate) existing seeded steps.
const EXTRA_TENANT_STEPS = {
  financial_services: [
    ['Busy day? Record an end-of-day summary', 'When it is too crazy to key in every transaction, open Transactions → "Day summary" at close: enter the transaction COUNT and TOTAL per type for the float. The system posts one aggregated entry per type, so float balances, reports and the ledger stay accurate — without 50 fake customer rows. One summary per type per float per day; reverse it first if you need to correct it.'],
    ['Fix a mistaken summary', 'Summary entries cannot be edited — that is deliberate, so the audit trail stays clean. In the Transaction Register, use Reverse on the summary row (it posts a mirror entry), then record a corrected summary or the individual transactions.'],
    ['When the float does not match the provider statement', 'Work the checklist: unposted records waiting in the register? a summary AND single entries covering the same transactions (double-count)? wrong opening balance? then run Provider Reconciliation with the provider\'s statement totals to quantify the gap.'],
    ['Understand what "Cash at Hand" means here', 'Each float\'s balance = opening balance + every recorded movement. Deposits/withdrawals flip direction automatically depending on the network (digital vs cash) and execution mode — check the Float Accounts list for the live expected balance before you count physically at day close.'],
  ],
  property_management: [
    ['Set a management fee on owner-managed properties', 'Management fees apply only when the property has an owner selected. Choose "Percent of rent" or "Fixed amount per unit per period" on the property (add or edit). The fee is capped at the charge amount, posts as management-fee income, and reduces what is owed to the owner. Changing the fee affects new rent charges — existing charges keep the fee they were created with.'],
    ['Write off uncollectible rent safely', 'Use Tenancies → "Write off arrears" only for balances that will genuinely not be collected. A reason and date are required, charges locked in an active payment plan are skipped, and the write-off posts a bad-debt journal for your own portfolio or reduces owner payable/fee income for managed properties. Written-off amounts leave collectible arrears but remain visible on the tenant statement and reports.'],
    ['Use deposits, payment plans, and promises', 'Security deposits stay a liability until refunded or applied to eligible arrears. Payment plans reclassify agreed arrears into scheduled installments, and rent promises track follow-up dates so collections stay organised.'],
    ['Pay owners and review the money flow', 'Owner payouts are limited to collected, unpaid owner funds net of management fees — check Payables before remitting. Reports show rent charged, collections, write-offs, arrears aging, and owner payable balances; statements give each tenant the full debit/credit history.'],
  ],
};

function tenantSteps(type) {
  const noun = ITEM_NOUN[type.slug] || 'products or services';
  const steps = [
    [`Welcome to JibuSales — ${type.label} setup`, `This guide walks you through setting up ${type.label.toLowerCase()} in JibuSales, step by step. By the end you will have your items loaded, a first sale recorded, and your first day closed. Follow the steps in order — each builds on the last.`],
    ['Complete your business profile', 'Go to Settings and confirm your business name, logo, address, phone, currency, timezone, and trading hours. Trading hours define your business day — sales after midnight count toward the day that is still open (e.g. 7am–7am for a bar).'],
    [`Add your ${noun}`, `Open Inventory and add your ${noun} one by one — or use Inventory → Import to upload an Excel file with columns: name, price, cost, quantity, category. Set a category and a minimum stock level for each item so low-stock alerts work.`],
    ...TYPE_STEPS[type.slug].map(([title, description], i) => [title, description]),
    ['Add your customers and suppliers', 'Open Customers and Suppliers to record the people you buy from and sell to. Customer records unlock credit sales, invoices, and purchase history; supplier records track what you owe them.'],
    ['Close your day and read the reports', 'At close of business, open the Daily Business Report: check sales by payment method, cash at hand, expenses, and any variance against what is physically in the till. Then explore Reports for trends — sales, stock, and profit over time.'],
    ['Invite your team with the right permissions', 'Go to Staff to add team members. Assign each a role and fine-tune permissions — cashiers need sales access, managers need reports, and only owners should see accounting. Staff get login credentials by email.'],
    ...(EXTRA_TENANT_STEPS[type.slug] || []).map(([title, description]) => [title, description]),
  ];
  return steps.map(([title, description], i) => ({
    category: type.slug,
    stepNumber: i + 1,
    title,
    description,
    businessType: type.slug,
    audience: 'tenant',
  }));
}

const ADMIN_STEPS = [
  // --- Client onboarding ---
  { category: 'admin_onboarding', stepNumber: 1, audience: 'admin', businessType: null,
    title: 'Welcome the client and pick the right business type',
    description: 'When a new client signs up, confirm their business type during onboarding — it controls which modules, dashboard, nouns, and guide they see. Choosing "Restaurant" vs "Retail" changes the whole UI, so get this right at provisioning time.' },
  { category: 'admin_onboarding', stepNumber: 2, audience: 'admin', businessType: null,
    title: 'Provision the account and set the plan',
    description: 'Use SaaS Admin → Businesses/Provision to create the tenant, assign the subscription plan, and enable the features that plan includes. Verify the tenant can log in before the handover call.' },
  { category: 'admin_onboarding', stepNumber: 3, audience: 'admin', businessType: null,
    title: 'Enable the modules for their type',
    description: 'Check Features for the tenant: restaurant/bar types need the restaurant module, financial services need financial_services + sub-features (transactions, float_accounts, reports, day_close). Enable per-type features BEFORE the training session.' },
  { category: 'admin_onboarding', stepNumber: 4, audience: 'admin', businessType: null,
    title: 'Walk them through first login',
    description: 'New owners set their password via the emailed OTP on first login (the setup link works even after 24 hours — they just request a fresh code). Staff accounts are created by the owner under Staff & Roles and receive a temporary password by email.' },
  { category: 'admin_onboarding', stepNumber: 5, audience: 'admin', businessType: null,
    title: 'Run the first-week check-in',
    description: 'A week after onboarding, check: did they load inventory? Record sales? Close a day? The Daily Business Report and activity logs show real usage. Fix blockers early — most churn comes from setup friction, not features.' },
  // --- Plans & features ---
  { category: 'admin_plans_features', stepNumber: 1, audience: 'admin', businessType: null,
    title: 'Plans control limits; features control modules',
    description: 'Plans (Freemium→Enterprise) set usage limits like products, staff, and branches. Features are the module toggles (inventory, accounting, restaurant, financial_services…). A tenant needs BOTH the plan limit headroom AND the feature enabled.' },
  { category: 'admin_plans_features', stepNumber: 2, audience: 'admin', businessType: null,
    title: 'Match features to business type',
    description: 'Retail/wholesale/supermarket: core POS + inventory + reports. Restaurant/bar/cafe: add restaurant module. Pharmacy/hardware: inventory + reports suffice. Financial services: financial_services + float_accounts + transactions + day_close. Property/education: their dedicated modules.' },
  { category: 'admin_plans_features', stepNumber: 3, audience: 'admin', businessType: null,
    title: 'Remember granular permissions are separate',
    description: 'Plan features gate modules, but individual staff permissions (canViewReport*, can*FinancialService*) are granted per user inside the tenant. If a report "doesn\'t appear", check BOTH the plan feature AND the user\'s report permissions.' },
  { category: 'admin_plans_features', stepNumber: 4, audience: 'admin', businessType: null,
    title: 'Financial services demo path',
    description: 'For FS clients: register a float account with the REAL current balance as opening balance (no live provider rails yet — the register is the source of truth), record a deposit and a withdrawal, show the float balance move, then run Day Close to compare expected vs counted.' },
  { category: 'admin_plans_features', stepNumber: 5, audience: 'admin', businessType: null,
    title: 'Property management demo path',
    description: 'For PM clients demo the money flow end to end: owner → property → unit → tenancy → automatic monthly rent charge → tenant payment → statement. On an owner-managed property show the management-fee split, then a payment plan or deposit application for arrears, a permissioned rent write-off, and the owner payable/payout so they see tenant, manager, and landlord positions clearly.' },
  // --- Support ---
  { category: 'admin_support', stepNumber: 1, audience: 'admin', businessType: null,
    title: 'Password and login issues',
    description: 'Owner first-login is OTP-based and enforced until the password is set — even if the 24h code expired, they can request a fresh one. Staff reset passwords via Staff → reset (now emails the temp password). Waiters use PIN login, not email.' },
  { category: 'admin_support', stepNumber: 2, audience: 'admin', businessType: null,
    title: '"My report is missing/empty"',
    description: 'Check in order: plan feature enabled? user permission granted? date range vs trading hours (bars on 7am–7am business days see post-midnight sales on the previous business day)? refunded sales still count toward cash movements even though they don\'t appear as sale rows.' },
  { category: 'admin_support', stepNumber: 3, audience: 'admin', businessType: null,
    title: 'Negative or wrong cash figures',
    description: 'Cash at Hand now derives from actual cash movements (the till ledger), so it should always match the physical till after day close. If a client reports a mismatch, check for unrecorded expenses, refunds, or transfers between tills and safe.' },
  { category: 'admin_support', stepNumber: 4, audience: 'admin', businessType: null,
    title: 'When to escalate vs fix',
    description: 'Config issues (features, permissions, trading hours, tax) you can fix directly. Data corruption, failed migrations, or billing disputes escalate to engineering/finance with the tenant ID, user email, and exact steps to reproduce.' },
  { category: 'admin_support', stepNumber: 5, audience: 'admin', businessType: null,
    title: 'Agent says "I didn\'t record today\'s transactions"',
    description: 'FS fix: have them open Transactions → "Day summary" and enter the count + total per type for the float — one aggregated entry per kind keeps balances and reports truthful. If they only know the physical closing balance, they can instead count at Day Close and tick "Post variance adjustments" — books align to reality and the unexplained variance stays visible for investigation. Train agents to prefer summary over skipping.' },
  { category: 'admin_support', stepNumber: 6, audience: 'admin', businessType: null,
    title: 'Float balance doesn\'t match the provider statement',
    description: 'FS checklist in order: (1) unposted records still sitting in the register, (2) a summary entry AND single entries covering the same transactions — double-count, reverse the summary, (3) wrong openingBalance on the float (re-register or post an adjustment), (4) records in a different currency than the float — they are ignored by design. Then run Provider Reconciliation with the provider\'s statement totals to quantify the remaining gap.' },
  { category: 'admin_support', stepNumber: 7, audience: 'admin', businessType: null,
    title: 'Summary or adjustment needs correcting',
    description: 'FS records are never edited — use Reverse in the Transaction Register, which posts a mirror entry and keeps the audit trail. A reversed day-close adjustment leaves the day closed; if the count was wrong, the correction is a new record dated the day it is discovered, not a rewrite of history.' },
  { category: 'admin_support', stepNumber: 8, audience: 'admin', businessType: null,
    title: 'Agent can\'t see the Day summary button or a float',
    description: 'FS permissions: the summary button needs the same per-kind create permissions as single records (canCreateFinancialServiceDeposit etc.) and an active float account. Missing floats usually means financial_services.float_accounts is off on their plan, or the float belongs to another branch — check Features and branch assignment first.' },
  { category: 'admin_support', stepNumber: 9, audience: 'admin', businessType: null,
    title: 'PM: management fee missing or looks wrong',
    description: 'Check in order: the property must have an owner selected (business-owned properties never earn a fee), the fee type/value must be set on the property, and the fee only applies to NEW rent charges — existing charges keep the fee they were created with. Percent is capped at 100 and the fee can never exceed the charge amount.' },
  { category: 'admin_support', stepNumber: 10, audience: 'admin', businessType: null,
    title: 'PM: write-off button missing or rejected',
    description: 'The user needs canWriteOffRentCharges plus the property_management landlord/agent feature. A reason is required, and periods locked in an active rent payment plan are skipped until the plan is updated or cancelled. If a receipt that paid written-off rent needs voiding, the write-off has to be reversed first — the system blocks the void to protect the ledger.' },
  { category: 'admin_support', stepNumber: 11, audience: 'admin', businessType: null,
    title: 'PM: owner payable looks high or low after write-offs',
    description: 'Owner accrued rent is net of the management fee. A written-off charge keeps only the owner share of amounts actually paid — the forgiven portion reduces owner payable (and reverses fee income) instead of becoming bad debt. Compare Payables → owner balance against collections before approving a payout.' },
];

// Content revisions for steps that were already seeded — applied as updates so
// existing deployments pick up improved wording without duplicating steps.
const UPDATES = [
  {
    match: { audience: 'tenant', category: 'financial_services', businessType: 'financial_services', stepNumber: 5 },
    set: {
      description: 'Deposits, withdrawals, bill payments, and commissions all move through Financial Services → Transactions. Each one adjusts the linked float and posts to the books. Record same-day where possible and backdate (business date) when entry happens later — never skip a transaction entirely.',
    },
  },
  {
    match: { audience: 'tenant', category: 'financial_services', businessType: 'financial_services', stepNumber: 6 },
    set: {
      description: 'Day Close compares expected float balances against what you physically count. If you used the day summary, the expected figures already include the day\'s totals. Tick "Post variance adjustments" to bring each float\'s books in line with the physical count — surplus posts as income, shortage as expense, and the variance stays on record for investigation.',
    },
  },
  {
    match: { audience: 'admin', category: 'admin_plans_features', businessType: null, stepNumber: 4 },
    set: {
      title: 'Financial services demo path',
      description: 'For FS clients demo in this order: register a float account with the REAL current balance as opening balance (no live provider rails yet — the register is the source of truth), record a deposit and a withdrawal, show the float balance move, then show Transactions → "Day summary" for busy days and Day Close with "Post variance adjustments" for end-of-day reconciliation. This is the money module — be precise about expected vs counted.',
    },
  },
  {
    match: { audience: 'admin', category: 'admin_type_walkthrough', businessType: 'financial_services', stepNumber: TYPES.findIndex(t => t.slug === 'financial_services') + 1 },
    set: {
      title: 'Demoing Financial Services: what to show',
      description: 'Demo float accounts FIRST with a real opening balance, then deposits/withdrawals moving the float, then the "Day summary" option for agents too busy to record every transaction, and finish with Day Close — expected vs counted plus optional variance adjustments. Emphasize the register is the source of truth until live rails connect.',
    },
  },
  {
    match: { audience: 'tenant', category: 'property_management', businessType: 'property_management', stepNumber: 4 },
    set: {
      title: 'Set up owners, properties, and units',
      description: 'Add each landlord/owner first, then the property and its units or plots. For owner-managed properties you can set a management fee — a percent of rent or a fixed amount per period — on the property before tenants move in.',
    },
  },
  {
    match: { audience: 'tenant', category: 'property_management', businessType: 'property_management', stepNumber: 5 },
    set: {
      title: 'Onboard tenants and charge rent',
      description: 'Create the tenancy on the unit, set rent, deposit, advance months, and late-fee rules. JibuSales creates monthly rent charges automatically; on managed properties each charge can split into your management fee and the amount due to the owner.',
    },
  },
  {
    match: { audience: 'tenant', category: 'property_management', businessType: 'property_management', stepNumber: 6 },
    set: {
      title: 'Collect, plan, and settle arrears',
      description: 'Record rent payments against periods, use payment plans for agreed arrears, apply held deposits only when policy allows, and write off truly uncollectible balances with a reason — write-offs post the right journals and stay visible on statements.',
    },
  },
  {
    match: { audience: 'admin', category: 'admin_type_walkthrough', businessType: 'property_management', stepNumber: TYPES.findIndex(t => t.slug === 'property_management') + 1 },
    set: {
      title: 'Demoing Property Management: what to show',
      description: 'Demo owner → property → unit → tenancy → automatic rent charge → payment → statement first, then show the management-fee split on an owner-managed property, a payment plan or deposit application for arrears, a permissioned rent write-off, and owner payable/payouts so the tenant, manager, and landlord money flow is clear.',
    },
  },
];

// Per-type trainee steps: how the admin should demo/train each business type.
const ADMIN_TYPE_STEPS = {
  retail: 'Demo the POS scan→pay→receipt flow, then show inventory import and low-stock alerts. Emphasize speed — retail lives on checkout time.',
  pharmacy: 'Demo stock accuracy and expiry reports first — pharmacies trust the system with stock they cannot afford to lose. Show permission controls for discounts/refunds.',
  hardware: 'Show mixed units of measure and quote→invoice→payment flow. Hardware buyers ask about credit terms — show customer balances.',
  supermarket: 'Lead with bulk Excel import and categories, then peak-hour POS speed and promotions. Volume is their pain point.',
  wholesale: 'Demo customer-group pricing and credit sales — these are the features that win wholesale clients. Show receivables aging for collections.',
  restaurant: 'Demo the full order cycle: order → kitchen → served → paid, with recipes deducting stock automatically. Show tabs for regulars.',
  bar: 'Demo quick POS sales plus open tabs, then the shift/day reconciliation report. Bars care about cash variance above all.',
  restaurant_bar: 'Show both flows: table orders with recipes AND quick bar sales on POS. Emphasize one system for food cost + bar sales.',
  cafe: 'Demo counter-speed POS and recipe-based ingredient deduction. Show the hourly sales trend — cafe owners staff to the rush.',
  coffee_shop: 'Same as cafe, plus retail beans/merchandise on the same POS. Show customer accounts for regulars.',
  fast_food: 'Demo combo ringing and counter speed. Keep it short — fast food owners want to see it work, not hear theory.',
  hotel_restaurant: 'Demo F&B ordering plus guest charging. If they run rooms too, show how both feed one set of reports.',
  bakery: 'Demo recipes, production orders, and expiry tracking — waste control is the bakery pain point. Show counter sales last.',
  service: 'Demo service catalogue, appointments/work orders, and invoicing on completion. Service clients live on scheduling, not stock.',
  financial_services: 'Demo float accounts FIRST with a real opening balance, then deposits/withdrawals moving the float, then Day Close. This is the money module — be precise.',
  salon_spa: 'Demo service packages and appointment booking, then staff performance reports for commissions.',
  repair_shop: 'Demo work-order intake→status→invoice flow and spare-parts stock deduction. Show how nothing gets lost.',
  manufacturing: 'Demo BOM → production order → finished goods with wastage tracking. Show material cost visibility.',
  property_management: 'Demo owner → property → unit → tenancy → automatic rent charge → payment → statement first, then show the management-fee split on an owner-managed property, a payment plan or deposit application for arrears, a permissioned rent write-off, and owner payable/payouts so the tenant, manager, and landlord money flow is clear.',
  education: 'Demo fee structures, student billing per term, and balance follow-up. Schools think in terms and terms-end deadlines.',
  other: 'Ask what they sell first, then demo the core POS→inventory→reports loop and offer to enable relevant modules.',
};

function buildSteps() {
  const steps = [];
  for (const type of TYPES) {
    steps.push(...tenantSteps(type));
    if (ADMIN_TYPE_STEPS[type.slug]) {
      steps.push({
        category: 'admin_type_walkthrough',
        stepNumber: TYPES.indexOf(type) + 1,
        title: `Demoing ${type.label}: what to show`,
        description: ADMIN_TYPE_STEPS[type.slug],
        businessType: type.slug,
        audience: 'admin',
      });
    }
  }
  steps.push(...ADMIN_STEPS);
  return steps;
}

async function main() {
  const steps = buildSteps();
  const existing = await prisma.userGuideStep.findMany({
    select: { category: true, stepNumber: true, businessType: true, audience: true },
  });
  const seen = new Set(existing.map(s => `${s.audience}|${s.category}|${s.businessType || ''}|${s.stepNumber}`));

  let created = 0, skipped = 0;
  for (const s of steps) {
    const key = `${s.audience}|${s.category}|${s.businessType || ''}|${s.stepNumber}`;
    if (seen.has(key)) { skipped++; continue; }
    await prisma.userGuideStep.create({ data: s });
    seen.add(key);
    created++;
  }
  let updated = 0;
  for (const u of UPDATES) {
    const { match, set } = u;
    const res = await prisma.userGuideStep.updateMany({
      where: {
        audience: match.audience,
        category: match.category,
        businessType: match.businessType ?? null,
        stepNumber: match.stepNumber,
      },
      data: set,
    });
    updated += res.count;
  }
  console.log(`User guide seed complete: ${created} created, ${skipped} already existed, ${updated} updated (${steps.length} total).`);
}

main()
  .catch((err) => { console.error('Seed failed:', err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
