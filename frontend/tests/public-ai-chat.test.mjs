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
});

test('public site header keeps its logo aligned and collapses navigation on phones and tablets', () => {
  const styles = readFileSync(new URL('../src/pages/public/public-website.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1\.0"/);
  assert.match(styles, /@media\(max-width:820px\)[\s\S]*?\.public-header \.public-brand img\{width:40px;height:40px;max-width:40px\}[\s\S]*?\.public-menu-toggle\{display:flex;flex:none\}[\s\S]*?\.public-nav\.public-nav-open\{display:flex\}/);
});
