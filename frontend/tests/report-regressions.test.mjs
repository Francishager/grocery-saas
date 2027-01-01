import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Exercise the real component and click callbacks with a deterministic hook
// harness. Only presentation wrappers and formatting are replaced, not report logic.
const bundle = await build({
  stdin: { contents: `import Report from './src/components/DailyBusinessReport';
    import {begin, reset} from 'react';
    export {reset}; export function render(data) { begin(); return Report({data}); }`,
    resolveDir: root, loader: 'tsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['react/jsx-runtime', 'lucide-react'],
  plugins: [{ name: 'report-test-presentation', setup(builder) {
    builder.onResolve({ filter: /^(react|@\/components\/ui\/.*|@\/lib\/utils|@\/components\/customer\/CustomerTransactionHistoryDialog)$/ },
      ({ path }) => ({ path, namespace: 'test' }));
    builder.onResolve({ filter: /^recharts$/ }, ({ path }) => ({ path, namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path: name }) => {
      if (name === 'react') return { contents: `let state = []; let cursor = 0;
        export const reset = () => { state = []; cursor = 0; };
        export const begin = () => { cursor = 0; };
        export const useMemo = (fn) => fn();
        export function useState(initial) {
          const index = cursor++;
          if (!(index in state)) state[index] = initial;
          return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
        }` };
      if (name.endsWith('/utils')) return { contents: `export const formatCurrency = n => 'UGX ' + Number(n).toFixed(2);
        export const formatDisplayDate = value => String(value || '');
        export const getTenantFormattingSettings = () => ({ timezone: 'Africa/Kampala' });` };
      if (name.endsWith('/card')) return { contents: `export const Card='section', CardContent='div', CardHeader='header', CardTitle='h2';` };
      if (name.endsWith('/button')) return { contents: `export const Button='button';` };
      if (name.endsWith('/badge')) return { contents: `export const Badge='span';` };
      if (name === 'recharts') return { contents: `export const Bar='div', BarChart='div', CartesianGrid='div', Cell='span', ComposedChart='div', Legend='div', Line='div', ResponsiveContainer='div', Tooltip='div', XAxis='div', YAxis='div';` };
      return { contents: 'export default function CustomerHistory() { return null; }' };
    });
  } }],
});
const module = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, module, module.exports);
const { render, reset } = module.exports;

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...nodes(tree.props?.children)];
}
function textOf(tree) {
  if (Array.isArray(tree)) return tree.map(textOf).join(' ');
  if (tree && typeof tree === 'object') return textOf(tree.props?.children);
  return tree == null ? '' : String(tree);
}
function card(tree, label) {
  const found = nodes(tree).find((node) => node.type === 'button' && node.key === label);
  assert.ok(found, `Missing card: ${label}`);
  return found;
}
function amount(tree, label) {
  const value = textOf(card(tree, label)).match(/UGX (-?\d+\.\d+)/);
  assert.ok(value, `Missing amount: ${label}`);
  return Number(value[1]);
}
function drilldown(data, label) {
  card(render(data), label).props.onClick();
  const dialog = nodes(render(data)).find((node) => node.props?.drilldown?.title === label);
  assert.ok(dialog, `Missing details: ${label}`);
  return dialog.props.drilldown.rows;
}
const total = rows => rows.reduce((sum, row) => sum + row.amount, 0);

test.beforeEach(reset);

test('stale zero summaries are corrected from loaded report rows', () => {
  const tree = render({
    summary: { totalSales: 0, cashSales: 0, creditSales: 0, debtCollections: 0, expenses: 0 },
    cashMovement: { cashAtHand: 0, netCashMovement: 0 },
    profitability: { grossProfit: 0, netProfit: 0 },
    transactions: [
      { id: 'sale', kind: 'sale', paymentMethod: 'cash', amount: 500, debit: 500, cogs: 100 },
      { id: 'payment', kind: 'collection', paymentMethod: 'cash', amount: 100 },
      { id: 'expense', kind: 'expense', paymentMethod: 'cash', amount: 50 },
    ],
  });
  assert.equal(amount(tree, 'Total Sales'), 500);
  assert.equal(amount(tree, 'Cash Sales'), 500);
  assert.equal(amount(tree, 'Credit Sales'), 0);
  assert.equal(amount(tree, 'Debt Collections'), 100);
  assert.equal(amount(tree, 'Operating Expenses'), 50);
  assert.equal(amount(tree, 'Cost of Sales (COGS)'), 100);
  assert.equal(amount(tree, 'Cash at Hand'), 550);
  assert.equal(amount(tree, 'Net Cash Movement'), 550);
  assert.equal(amount(tree, 'Gross Profit'), 400);
  assert.equal(amount(tree, 'Net Profit'), 350);
});

test('real empty zero balances stay zero when there are no detail rows', () => {
  const tree = render({
    summary: { totalSales: 0, cashSales: 0, creditSales: 0, debtCollections: 0, expenses: 0 },
    cashMovement: { cashAtHand: 0, netCashMovement: 0 },
    profitability: { grossProfit: 0, netProfit: 0 },
    transactions: [],
    expenses: [],
  });
  for (const label of ['Total Sales', 'Cash Sales', 'Credit Sales', 'Debt Collections', 'Operating Expenses', 'Cost of Sales (COGS)',
    'Cash at Hand', 'Net Cash Movement', 'Gross Profit', 'Net Profit']) assert.equal(amount(tree, label), 0, label);
});

test('missing business header and an empty response cannot crash the report', () => {
  for (const input of [undefined, null, {}, { summary: {} }]) {
    const tree = render(input);
    assert.match(textOf(tree), /Daily Business Report/);
    assert.equal(amount(tree, 'Cash at Hand'), 0);
  }
});

test('daily product activity safely renders Prisma Decimal-shaped fractional stock', () => {
  const tree = render({ productActivity: [{
    id: 'fractional-stock', name: 'Cooking oil', quantitySold: 0.5, currentStock: { s: 1, e: 1, d: [54, 500000] },
    grossProfit: 100, salesValue: 200,
  }] });
  assert.match(textOf(tree), /Stock\s+54\.05/);
  assert.doesNotMatch(textOf(tree), /\[object Object\]/);
});

test('Cash at Hand details include opening float but Net Cash Movement details do not', () => {
  const data = { header: { date: '2026-09-23' },
    cashMovement: { openingCash: 100, cashAtHand: 400, netCashMovement: 300 },
    cashLedger: [
      { id: 'sale', amount: 500, debit: 500, credit: 0 },
      { id: 'refund', amount: -200, debit: 0, credit: 200 },
    ],
  };
  assert.equal(total(drilldown(data, 'Cash at Hand')), amount(render(data), 'Cash at Hand'));
  assert.equal(total(drilldown(data, 'Net Cash Movement')), amount(render(data), 'Net Cash Movement'));
  assert.equal(data.cashLedger.length, 2, 'opening rows must not mutate the API ledger');
});

test('Cash at Hand can be zero while the drilldown lists gross movements that net to zero', () => {
  const data = { header: { date: '2026-09-29' },
    cashMovement: { openingCash: 0, cashAtHand: 0, netCashMovement: 0 },
    cashLedger: [
      { id: 'cash-sale', amount: 500, debit: 500, credit: 0, type: 'Cash Inflow' },
      { id: 'safe-deposit', amount: 500, debit: 0, credit: 500, type: 'Cash Outflow', description: 'Transferred to safe' },
    ],
  };
  assert.equal(amount(render(data), 'Cash at Hand'), 0);
  const rows = drilldown(data, 'Cash at Hand');
  assert.equal(rows.length, 3, 'opening float and both movements remain visible');
  assert.equal(rows.reduce((sum, row) => sum + row.debit - row.credit, 0), 0);
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 1000, 'the list shows gross movement amounts, not the closing net');
});

test('Cash Status Report amounts wrap inside responsive cards on narrow screens', () => {
  const tree = render({ cashMovement: { cashAtHand: 1234567890123, netCashMovement: 0 } });
  const amountNodes = nodes(tree).filter(node => node.props?.['aria-label']?.startsWith('Cash at Hand:'));
  const amountNode = amountNodes.find(node => String(node.props?.className || '').includes('[overflow-wrap:anywhere]'));
  const grid = nodes(tree).find(node => String(node.props?.className || '').includes('min-[360px]:grid-cols-2'));
  assert.ok(amountNode, 'Cash Status Report amount can wrap while preserving an accessible full-value label');
  assert.match(amountNode.props.className, /\[overflow-wrap:anywhere\]/);
  assert.doesNotMatch(amountNode.props.className, /whitespace-nowrap|overflow-visible/);
  assert.ok(grid, 'cash cards use responsive narrow-screen columns');
});

test('Sales and Collections amounts stay within their cards', () => {
  const tree = render({ summary: { totalSales: 1234567890123 } });
  const amountNode = nodes(tree).find(node => node.props?.['aria-label']?.startsWith('Total Sales:'));
  assert.ok(amountNode);
  assert.match(amountNode.props.className, /\[overflow-wrap:anywhere\]/);
  assert.doesNotMatch(amountNode.props.className, /whitespace-nowrap|overflow-visible/);
});

test('daily report adds a payment-type sales mix beside the activity trend', () => {
  const tree = render({ summary: { cashSales: 500, creditSales: 250, mobileMoneySales: 200, bankSales: 50 } });
  assert.match(textOf(tree), /Sales Activity Trend/);
  assert.match(textOf(tree), /Sales Mix by Payment Type/);
  assert.match(textOf(tree), /Cash/);
  assert.match(textOf(tree), /Credit balance/);
  assert.match(textOf(tree), /Mobile money/);
  assert.match(textOf(tree), /Bank \/ card/);
  assert.match(textOf(tree), /50\.0\s*%/);
});

test('Staff Activity stacks the staff name and lets collection and expense amounts wrap', () => {
  const tree = render({ staffActivity: [{ id: 'staff-1', name: 'A long staff member name', sales: 500, collections: 1234567890123, unpaidSales: 456, expenses: 987654321098 }] });
  const row = nodes(tree).find(node => node.type === 'button' && textOf(node).includes('A long staff member name'));
  assert.ok(row);
  assert.match(row.props.className, /grid-cols-1/);
  assert.doesNotMatch(row.props.className, /sm:grid-cols-\[/);
  assert.match(row.props.children[0].props.className, /border-b/);
  assert.doesNotMatch(row.props.children[1].props.className, /sm:grid-cols-3/);
  assert.equal(row.props.children[1].props.children.length, 4, 'sales, collections, unpaid tabs, and expenses each use their own row');
  assert.match(textOf(row), /Collections\s+UGX 1234567890123\.00/);
  assert.match(textOf(row), /Unpaid Tabs\s+UGX 456\.00/);
  assert.match(textOf(row), /Expenses\s+UGX 987654321098\.00/);
});

test('partially paid credit invoices split cash and credit card details without counting the full invoice twice', () => {
  const data = { summary: { cashSales: 200, creditSales: 800 }, transactions: [
    { id: 'invoice', kind: 'credit-sale', paymentMethod: 'credit', amount: 1000,
      cashAmount: 200, creditAmount: 800, paidByMethod: { cash: 200 } },
  ] };
  assert.equal(total(drilldown(data, 'Cash Sales')), 200);
  assert.equal(total(drilldown(data, 'Credit Sales')), 800);
  assert.equal(amount(render(data), 'Cash Sales'), 200);
  assert.equal(amount(render(data), 'Credit Sales'), 800);
});

test('daily report drilldowns include branch and unrelated transactions do not inherit Walk-in customers', () => {
  const data = { summary: { cashSales: 120 }, transactions: [
    { id: 'sale', kind: 'sale', paymentMethod: 'cash', amount: 120, customer: 'Walk-in', branch: 'Main', staff: 'Amina' },
    { id: 'expense', kind: 'expense', paymentMethod: 'cash', amount: 20, branch: 'Main', staff: 'Amina' },
  ] };
  let tree = render(data);
  card(tree, 'Cash Sales').props.onClick();
  tree = render(data);
  assert.match(textOf(tree), /Branch/);
  assert.match(textOf(tree), /Main/);
  assert.doesNotMatch(textOf(render({ transactions: [{ id: 'payment', kind: 'collection', amount: 50 }] })), /Walk-in/);
});

test('sales returns and credit notes reduce net revenue and reverse returned inventory cost in profit drilldowns', () => {
  const data = { summary: { salesReturns: 300 }, profitability: {
    revenue: 700, salesReturns: 300, cogs: 250, returnedCogs: 350, grossProfit: 450, expenses: 50, netProfit: 400,
  }, transactions: [
    { id: 'sale', kind: 'sale', paymentMethod: 'cash', amount: 1000, revenue: 1000, cogs: 600 },
    { id: 'return', kind: 'sales-adjustment', adjustmentType: 'POS sale return', amount: 300, revenue: -300, cogs: -350 },
    { id: 'expense', kind: 'expense', paymentMethod: 'cash', amount: 50 },
  ] };
  const tree = render(data);
  assert.equal(amount(tree, 'Sales Returns / Credit Notes'), 300);
  assert.equal(amount(tree, 'Gross Profit'), 450);
  assert.equal(amount(tree, 'Net Profit'), 400);
  assert.equal(total(drilldown(data, 'Sales Returns / Credit Notes')), 300);
  assert.equal(total(drilldown(data, 'Gross Profit')), 450);
});

test('gross/net profit drilldowns use revenue minus saved COGS and signed expense reversals', () => {
  const data = { profitability: { grossProfit: 400, netProfit: 320 }, transactions: [
    { id: 'sale', kind: 'sale', paymentMethod: 'cash', amount: 1180, revenue: 1000, cogs: 600 },
    { id: 'expense', kind: 'expense', amount: 100, paymentMethod: 'accrual', cashImpact: false },
    { id: 'reversal', kind: 'expense', amount: -20, paymentMethod: 'accrual', cashImpact: false },
  ] };
  assert.equal(total(drilldown(data, 'Gross Profit')), 400);
  assert.equal(total(drilldown(data, 'Net Profit')), 320);
  assert.equal(amount(render(data), 'Operating Expenses'), 80);
});

test('fallback cash calculation subtracts a transfer once, not its destination breakdown again', () => {
  const tree = render({ cashMovement: { openingCash: 100, cashTransfersOut: 200, cashToBank: 200, cashToSafe: 0 },
    transactions: [{ id: 'sale', kind: 'sale', paymentMethod: 'cash', amount: 500, debit: 500, cashAmount: 500 }],
  });
  assert.equal(amount(tree, 'Cash at Hand'), 400);
  assert.equal(amount(tree, 'Net Cash Movement'), 300);
});

test('negative cash and profit values are displayed, never hidden or clamped to zero', () => {
  const tree = render({ cashMovement: { cashAtHand: -25, netCashMovement: -50 },
    profitability: { grossProfit: -100, netProfit: -150 } });
  for (const [label, expected] of [['Cash at Hand', -25], ['Net Cash Movement', -50], ['Gross Profit', -100], ['Net Profit', -150]]) {
    assert.equal(amount(tree, label), expected);
  }
});
