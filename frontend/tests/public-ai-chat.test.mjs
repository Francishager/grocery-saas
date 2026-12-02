import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const component = readFileSync(new URL('../src/pages/public/PublicSalesAssistant.tsx', import.meta.url), 'utf8');
const backend = readFileSync(new URL('../../backend/src/routes/publicWebsite.js', import.meta.url), 'utf8');

test('public AI chat accepts long drafts and keeps a rolling conversation context', () => {
  assert.doesNotMatch(component, /maxLength=\{\s*1400\s*\}/);
  assert.match(component, /messages:\s*next\b/);
  assert.match(backend, /MAX_PUBLIC_ASSISTANT_MESSAGES\s*=\s*2000/);
  assert.match(backend, /MAX_PUBLIC_ASSISTANT_TRANSCRIPT_CHARS\s*=\s*1_000_000/);
  assert.match(backend, /MAX_PUBLIC_ASSISTANT_CONTEXT_CHARS\s*=\s*100_000/);
  assert.match(backend, /messages:\s*contextMessages/);
  assert.match(backend, /const transcript = \[\.\.\.messages, \{ role: 'assistant', content: reply \}\]/);
  assert.doesNotMatch(backend, /message\.content\.length\s*>\s*1400|totalLength\s*>\s*8000/);
});

test('public marketing pages remain independent of app authentication state', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const publicRoutes = app.slice(app.indexOf('{/* ========== Public Routes ========== */}'), app.indexOf('<Route path="/waiter/login"'));
  assert.match(app, /function PublicWebsiteRoute\(\{ page \}:[\s\S]*?return <PublicWebsite page=\{page\} \/>/);
  assert.equal((publicRoutes.match(/element=\{<PublicWebsiteRoute page=/g) || []).length, 8);
  assert.match(app, /const dest = isPlatformUser\(\) \? '\/saas\/dashboard' : redirectTo/);
});

test('tenant login remains reachable even when stale cached auth data exists', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const loginPage = readFileSync(new URL('../src/pages/auth/LoginPage.tsx', import.meta.url), 'utf8');
  assert.match(app, /<Route path="\/tenant\/login" element=\{<LoginPage \/>\} \/>/);
  assert.match(app, /<Route path="\/login" element=\{<LoginPage \/>\} \/>/);
  assert.doesNotMatch(loginPage, /if \(isAuthenticated\) \{[\s\S]{0,220}navigate\('\/tenant\/dashboard'/);
  assert.match(loginPage, /login\(email, password, 'tenant'\)/);
});

test('native app opens the canonical app-subdomain login', () => {
  const mobileEntry = readFileSync(new URL('../../mobile/src/app/index.tsx', import.meta.url), 'utf8');
  assert.match(mobileEntry, /const DEFAULT_WEB_APP_URL = 'https:\/\/core\.jibusales\.app'/);
  assert.match(mobileEntry, /const WEB_APP_URL = `\$\{WEB_APP_BASE_URL\}\/login`/);
  assert.match(mobileEntry, /source=\{\{ uri: WEB_APP_URL \}\}/);
  assert.match(mobileEntry, /Linking\.openURL\(WEB_APP_URL\)/);
});

test('visitor identity is sent on every turn and business name persists for support review', () => {
  assert.match(component, /const \[businessName, setBusinessName\] = useState\(''\)/);
  assert.match(component, /businessName:\s*businessName\.trim\(\)/);
  assert.match(component, /label>Business name/);
  assert.match(backend, /'businessName'/);
  assert.match(backend, /businessName:\s*businessName \|\| null/);
  assert.match(backend, /business_name TEXT/);
  assert.match(backend, /ALTER TABLE public_ai_conversations ADD COLUMN IF NOT EXISTS business_name TEXT/);
  assert.match(backend, /business_name = COALESCE\(EXCLUDED\.business_name/);
  assert.match(backend, /business_name AS "businessName"/);
  assert.match(backend, /reliable source for their name, business name, and business type/);
  const admin = readFileSync(new URL('../src/pages/SaaSAdmin/PublicAIConversationsPage.tsx', import.meta.url), 'utf8');
  assert.match(admin, /item\.businessName/);
});

test('public assistant asks for visitor details or skip before greeting and revealing the composer', () => {
  assert.doesNotMatch(component, /public-ai-bubble assistant"><p>Hi, I’m the JibuSales AI guide/);
  assert.match(component, /onSubmit=\{event => \{ event\.preventDefault\(\); startChat\(true\) \}\}/);
  assert.match(component, /onClick=\{\(\) => startChat\(false\)\}/);
  assert.match(component, /Hi \$\{name\}, welcome to JibuSales/);
  assert.match(component, /!profileStep && <form className="public-ai-compose"/);
  assert.match(component, /!profileStep && <p className="public-ai-privacy"/);
});

test('public assistant has maintained JibuSales knowledge, task skills, and bounded conversation memory', () => {
  const knowledge = readFileSync(new URL('../../backend/src/services/publicAssistantKnowledge.js', import.meta.url), 'utf8');
  assert.match(backend, /publicAssistantKnowledge, publicAssistantSkills/);
  assert.match(backend, /<jibusales_knowledge>/);
  assert.match(backend, /<assistant_skills>/);
  assert.match(knowledge, /industryModules/);
  assert.match(knowledge, /Clinics/);
  assert.match(knowledge, /Bars/);
  assert.match(knowledge, /Discovery:/);
  assert.match(knowledge, /Concern handling:/);
  assert.match(backend, /conversation_memory TEXT/);
  assert.match(backend, /ADD COLUMN IF NOT EXISTS conversation_memory TEXT/);
  assert.match(backend, /conversation_memory_untrusted_reference/);
  assert.match(backend, /parsed\.memory/);
  assert.match(backend, /MAX_PUBLIC_ASSISTANT_CONTEXT_MESSAGES\s*=\s*15/);
});

test('public assistant shares starting prices with two branches and computes only live USD reference estimates', async () => {
  const { buildPublicPricingContext } = await import('../../backend/src/services/publicAssistantKnowledge.js');
  const quoted = buildPublicPricingContext({ rates: { USD: 0.00027 }, rateDate: '2026-12-02', cacheStatus: 'fresh' });
  assert.equal(quoted.monthlyStartingPrice, 125000);
  assert.equal(quoted.annualStartingPrice, 1500000);
  assert.equal(quoted.includedBranches, 2);
  assert.equal(quoted.usdReferenceEstimate.monthly, 34);
  assert.equal(quoted.usdReferenceEstimate.annual, 405);
  assert.equal(quoted.usdReferenceEstimate.rateDate, '2026-12-02');
  assert.equal(buildPublicPricingContext(null).usdReferenceEstimate, null);
  assert.match(backend, /getCurrencyRates\('UGX'\)/);
  assert.match(backend, /pricingQuestion/);
  assert.match(backend, /monthly plan starts at UGX 125,000 and the annual plan starts at UGX 1,500,000/);
  assert.match(backend, /each starting price includes two branches/);
  assert.match(backend, /indicative, not the contracted price/);
  assert.match(backend, /If freshness is stale/);
});

test('public assistant selectively researches real-world questions and distinguishes sourced evidence', async () => {
  const { shouldResearchPublicQuestion } = await import('../../backend/src/services/publicAssistantKnowledge.js');
  assert.equal(shouldResearchPublicQuestion('What are the latest market trends for hardware shops?'), true);
  assert.equal(shouldResearchPublicQuestion('Can JibuSales track stock by branch?'), false);
  assert.match(backend, /fetchAdvisorResearch\(messages\.at\(-1\)\.content/);
  assert.match(backend, /<external_research_untrusted_evidence>/);
  assert.match(backend, /Background business-reference excerpts are not proof of current conditions/);
  assert.match(backend, /maxTokens: researchRequested \? 700 : 450/);
});

test('public assistant can attach local Excel/PDF exports for visitor-provided aggregate figures', () => {
  const report = readFileSync(new URL('../src/lib/publicFinancialReport.ts', import.meta.url), 'utf8');
  assert.match(component, /downloadPublicFinancialReport/);
  assert.match(component, /Analyze my numbers/);
  assert.match(component, /Messages go to NVIDIA AI and may be reviewed by JibuSales support and retained up to 90 days/);
  assert.match(backend, /normalizePublicFinancialReport\(parsed\.report\)/);
  assert.match(backend, /res\.json\(\{ reply, offerDemo: parsed\.offerDemo === true, report: financialReport \}\)/);
  assert.match(backend, /collections on earlier credit sales are not new revenue/);
  assert.match(backend, /begin naturally by asking which day or reporting period/);
  assert.match(report, /Calculated: revenue - cost of goods sold/);
  assert.match(report, /Calculated: gross profit - operating expenses/);
  assert.match(report, /XLSX\.writeFile/);
  assert.match(report, /pdf\.save/);
});

test('public chat keeps answering through conversation-storage failures and offers retry for transient failures', () => {
  assert.match(backend, /Public AI memory read failed; continuing without stored memory/);
  assert.match(backend, /Public AI conversation save failed; returning the reply without stored history/);
  assert.match(backend, /cleanupExpiredPublicAssistantConversations\(\)/);
  assert.match(backend, /assistantCleanupLastRun < 24 \* 60 \* 60 \* 1000/);
  assert.match(component, /className="public-ai-retry" onClick=\{\(\) => void send\(undefined, draft\)\}/);
});

test('public AI assistant replies render Markdown formatting instead of literal markers', () => {
  assert.match(component, /import AdvisorMarkdown from '@\/components\/AdvisorMarkdown'/);
  assert.match(component, /message\.role === 'assistant' \? <AdvisorMarkdown>/);
});

test('public testimonials render admin-authored Markdown and keep the desktop heading on one line', () => {
  const website = readFileSync(new URL('../src/pages/public/PublicWebsite.tsx', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../src/pages/SaaSAdmin/PublicTestimonialsPage.tsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../src/pages/public/public-website.css', import.meta.url), 'utf8');
  assert.match(website, /<blockquote><AdvisorMarkdown>\{item\.quote\}<\/AdvisorMarkdown><\/blockquote>/);
  assert.match(admin, /<AdvisorMarkdown>\{item\.quote\}<\/AdvisorMarkdown>/);
  assert.match(admin, /\*\*bold\*\*/);
  assert.match(styles, /@media\(min-width:1024px\)\{\.testimonial-section-heading h2\{white-space:nowrap\}\}/);
  assert.match(styles, /\.testimonial-item\{display:flex;flex-direction:column;align-items:stretch/);
  assert.match(website, /testimonials\.map\(item => <figure className="testimonial-item" key=\{item\.id\}/);
  assert.doesNotMatch(website, /\.\.\.testimonials, \.\.\.testimonials/);
  assert.match(styles, /\.testimonial-photo\{display:block;width:100%;height:auto;aspect-ratio:4\/3;object-fit:cover;object-position:50% 20%/);
  assert.match(styles, /\.testimonial-marquee\{overflow-x:auto/);
  assert.match(styles, /\.testimonial-copy\{min-width:0;padding:18px 20px 20px\}/);
  assert.doesNotMatch(styles, /\.testimonial-photo\{width:100%;height:100%;min-height:200px/);
});

test('public site header keeps its logo aligned and collapses navigation on phones and tablets', () => {
  const styles = readFileSync(new URL('../src/pages/public/public-website.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1\.0"/);
  assert.match(styles, /@media\(max-width:820px\)[\s\S]*?\.public-header \.public-brand img\{width:40px;height:40px;max-width:40px\}[\s\S]*?\.public-menu-toggle\{display:flex;flex:none\}[\s\S]*?\.public-nav\.public-nav-open\{display:flex\}/);
});
