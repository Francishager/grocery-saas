import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const profilePage = source('../src/pages/receivables/CustomerProfilePage.tsx');
const walletWithdrawalDialog = source('../src/components/customer/CustomerWalletWithdrawalDialog.tsx');
const paymentDialog = source('../src/components/customer/CustomerPaymentDialog.tsx');
const receivablesPage = source('../src/pages/receivables/ReceivablesPage.tsx');
const authContext = source('../src/contexts/JWTAuthContext.tsx');
const historyDialog = source('../src/components/customer/CustomerTransactionHistoryDialog.tsx');
const transactionReceipt = source('../src/lib/transactionReceipt.ts');
const transactionReceiptButton = source('../src/components/TransactionReceiptButton.tsx');
const receiptViewer = source('../src/components/ReceiptViewer.tsx');
const receiptPdf = source('../src/lib/receiptPdf.ts');
const thermalPrinter = source('../src/lib/thermalPrinter.ts');
const createCustomerModal = source('../src/components/modals/CreateCustomerModal.tsx');
const saasFeatures = source('../src/pages/SaaSAdmin/FeaturesPage.tsx');
const saasPlans = source('../src/pages/SaaSAdmin/PlansPage.tsx');
const receiptSettings = source('../src/pages/ReceiptSettingsPage.tsx');
const browserReceiptPrint = source('../src/lib/receiptPrint.ts');
const backendReceivables = source('../../backend/routes/receivables.js');
const backendCustomerCredit = source('../../backend/src/services/customerCreditApplicationService.js');
const backendReceipts = source('../../backend/src/routes/receipts.js');
const mobileApp = source('../../mobile/src/app/index.tsx');

test('record payment opens over the profile without navigating to the receivables table', () => {
  assert.ok(profilePage.includes('onRecordPayment={(customer) => setPaymentCustomer(customer.id ? { ...customer, id: customer.id } : null)}'));
  assert.match(profilePage, /<CustomerPaymentDialog/);
  assert.doesNotMatch(profilePage, /onRecordPayment=\{\(customer\) => navigate\('\/tenant\/receivables\/customers'/);
});

test('wallet withdrawal from the customer profile keeps the profile open and uses wallet funds', () => {
  assert.ok(profilePage.includes('onWithdraw={(customer) => setWithdrawalCustomer(customer.id ? { ...customer, id: customer.id } : null)}'));
  assert.doesNotMatch(profilePage, /onWithdraw=\{\(customer\) => navigate\('\/tenant\/receivables\/customers'/);
  assert.match(walletWithdrawalDialog, /walletBalance \?\? customer\?\.wallet\?\.balance/);
  assert.match(walletWithdrawalDialog, /\/api\/receivables\/wallet\/withdrawals/);
  assert.match(walletWithdrawalDialog, /onRecorded\(\)/);
  const actionHandler = receivablesPage.match(/else if \(request\.type === 'withdrawal'\) \{([\s\S]*?)\n    \} else if \(request\.type === 'edit'\)/)?.[1] || '';
  assert.match(actionHandler, /Boolean\(customer\.walletWithdrawal\)/);
  assert.match(actionHandler, /setWalletWithdrawalMode\(walletWithdrawal\)/);
  assert.match(actionHandler, /setHistoryCustomer\(customer as CustomerHistoryTarget\)/);
  assert.match(actionHandler, /walletBalance/);
});

test('profile payment posts through the permission-checked receivables endpoint with branch and idempotency', () => {
  assert.match(paymentDialog, /apiFetch\('\/api\/receivables\/payments'/);
  assert.match(paymentDialog, /branchId: customer\.branchId/);
  assert.match(paymentDialog, /'Idempotency-Key': idempotencyKey/);
  assert.match(paymentDialog, /canUseOwnCashAccount|canUseSafeAccount|canUseBankAccount/);
});

test('payment-method and account selectors cannot dismiss the payment dialog through their portals', () => {
  assert.match(paymentDialog, /onInteractOutside=\{\(event\) => \{/);
  assert.match(paymentDialog, /event\.preventDefault\(\)/);
  assert.match(paymentDialog, /className="z-\[110\]/);
  assert.doesNotMatch(paymentDialog, /onEscapeKeyDown=\{\(event\) => event\.preventDefault\(\)\}/);
});

test('mobile-money payments require and submit provider, phone, and transaction reference', () => {
  assert.match(paymentDialog, /mobileProvider: method === 'mobile_money' \? mobileProvider/);
  assert.match(paymentDialog, /phoneNumber: method === 'mobile_money' \? phoneNumber/);
  assert.match(paymentDialog, /transactionId: \['mobile_money', 'card'\]\.includes\(method\)/);
  assert.match(paymentDialog, /provider, phone number, and transaction ID/);
});

test('receivables payment modal scrolls on mobile and saves the entered note', () => {
  assert.match(receivablesPage, /max-h-\[calc\(100dvh-1rem\)\].*overflow-y-auto.*overscroll-contain/);
  assert.match(receivablesPage, /<Textarea[\s\S]*?id="customerPaymentNotes"[\s\S]*?value=\{paymentNotes\}/);
  assert.match(receivablesPage, /notes: paymentNotes\.trim\(\) \|\| \(walletDepositMode \? 'Customer wallet deposit' : 'Payment recorded via dashboard'\)/);
});

test('wallet deposits explain and report credit-sale settlement before wallet remainder', () => {
  assert.match(receivablesPage, /Any outstanding \{nouns\.invoiceLower\} balance is settled first\. Only the remaining amount is added to the \{nouns\.partyLower\} wallet\./);
  assert.match(receivablesPage, /paymentResult\?\.receivableApplied/);
  assert.match(receivablesPage, /paymentResult\?\.walletAmount/);
  assert.match(receivablesPage, /if \(wasWalletDeposit && historyCustomer\) setHistoryRefreshKey\(\(current\) => current \+ 1\)/);
  assert.match(receivablesPage, /if \(!profile\.walletDeposit\) setHistoryCustomer\(null\)/);
  assert.match(backendReceivables, /allocateWalletDeposit\(baseAmount, openSales\)/);
  assert.match(backendReceivables, /targetType: 'customer_wallet',[\s\S]*?amount: walletAmount/);
});

test('wallet withdrawal uses the profile ledger balance, keeps the profile open, and refreshes stale amounts', () => {
  assert.match(historyDialog, /walletBalance: data\.customer\.wallet\.balance \?\? data\.customer\.wallet\.summary\?\.balance \?\? data\.creditHistory\?\.walletBalance/);
  assert.match(receivablesPage, /const customerWalletBalance = \(profile: any\)/);
  assert.match(receivablesPage, /Number\.isFinite\(Number\(error\.availableFunds\)\)/);
  assert.match(receivablesPage, /refreshKey=\{historyRefreshKey\}/);
  assert.match(receivablesPage, /actionPanel=\{showWithdrawalModal && walletWithdrawalMode/);
  assert.doesNotMatch(receivablesPage, /actionPanel=\{showWithdrawalModal && walletWithdrawalMode && selectedCustomer && hasPermission/);
  assert.match(receivablesPage, /if \(!walletWithdrawalMode && !canCreateWithdrawal\)/);
  assert.match(receivablesPage, /id="walletWithdrawalAmount"/);
  assert.match(historyDialog, /\{actionPanel\}[\s\S]*?\{content\}/);
  const withdrawHandler = receivablesPage.match(/onWithdraw=\{\(profile\) => \{([\s\S]*?)\n        \}\}/)?.[1] || '';
  assert.ok(withdrawHandler);
  assert.doesNotMatch(withdrawHandler, /setHistoryCustomer\(null\)/);
  assert.match(backendReceivables, /availableFunds: currentBalance/);
  assert.match(backendReceivables, /Number\.isFinite\(error\.availableFunds\)/);
});

test('withdrawal defaults to the user cash account and owners retain all permissions', () => {
  assert.match(receivablesPage, /const assignedAccount = filteredAccounts\.find/);
  assert.match(receivablesPage, /const userAssignedAccount = filteredAccounts\.find\([\s\S]*?acc\.assignedStaffId[\s\S]*?user\?\.id/);
  assert.match(receivablesPage, /const defaultCashAccount = filteredAccounts\.find\([\s\S]*?=== 'cash'/);
  assert.match(receivablesPage, /const defaultAccount = assignedAccount \|\| userAssignedAccount \|\| defaultCashAccount/);
  assert.match(receivablesPage, /setSelectedCashAccountId\(defaultAccount\?\.id \? String\(defaultAccount\.id\) : null\)/);
  assert.match(authContext, /user\.role === 'owner' \|\| user\.role === 'saas_admin'\) return true/);
  assert.ok(walletWithdrawalDialog.includes('const assigned = accountOptions.find((account) => account.id === assignedCashId)'));
});

test('credit sales apply active wallet funds and tell staff the wallet amount used', () => {
  assert.match(backendReceivables, /useWallet: walletFeatureEnabledForTenant/);
  assert.match(backendReceivables, /CUSTOMER_WALLET_SALE_APPLICATION/);
  assert.match(backendCustomerCredit, /kind: 'sale_application', direction: 'out'/);
  assert.match(backendCustomerCredit, /walletAvailable - amount/);
  assert.match(receivablesPage, /walletCreditApplied/);
  assert.match(receivablesPage, /from the \$\{nouns\.partyLower\} wallet was applied to this \$\{nouns\.invoiceLower\}/);
});

test('customer-profile payment dialog stays above its overlay and records an optional note', () => {
  assert.match(paymentDialog, /className="z-\[110\]/);
  assert.match(paymentDialog, /<Textarea id="profilePaymentNotes"[\s\S]*?value=\{notes\}/);
  assert.match(paymentDialog, /notes: notes\.trim\(\) \|\| 'Payment recorded from customer account'/);
});

test('customer payment notes flow into profile receipt and reprint details', () => {
  assert.match(historyDialog, /notes\?: string \| null/);
  assert.match(historyDialog, /isPayment && row\.notes \? \[\{ label: 'Note', value: row\.notes \}\]/);
  assert.match(historyDialog, /label: isPayment \? 'Cashier' : 'Staff', value: row\.staff/);
  assert.match(backendReceivables, /createdBy: userSelect/);
  assert.match(backendReceivables, /staff: userName\(payment\.createdBy\)/);
  assert.match(backendReceivables, /createdById: req\.user\.id/);
});

test('customer receipts include payment method and any mobile-money details', () => {
  for (const detail of ['Payment method', 'Mobile money provider', 'Mobile money number', 'Transaction ID']) {
    assert.ok(historyDialog.includes(`label: '${detail}'`));
    assert.ok(receivablesPage.includes(`label: '${detail}'`));
  }
  assert.match(historyDialog, /isPayment && row\.mobileProvider/);
  assert.match(historyDialog, /isPayment && row\.phoneNumber/);
});

test('renter profile receipts include mobile-money provider, number, and transaction reference', () => {
  assert.match(historyDialog, /mobileProvider\?: string \| null; phoneNumber\?: string \| null/);
  assert.match(historyDialog, /label: 'Mobile money provider', value: row\.mobileProvider/);
  assert.match(historyDialog, /label: 'Mobile money number', value: row\.phoneNumber/);
});

test('customer and renter reprints use the shared browser receipt print window', () => {
  assert.match(transactionReceiptButton, /<ReceiptViewer receiptNo=\{data\.reference\} transactionData=\{data\} triggerLabel=\{label\} previewOnTrigger/);
  assert.match(receiptViewer, /printReceiptInBrowser\(loadReceiptForPrint, receiptNo\)/);
  assert.match(receiptViewer, /Browser Print \/ Save as PDF/);
});

test('customer and renter reprints open an in-app preview with close, browser print, and direct PDF actions', () => {
  assert.match(receiptViewer, /aria-label="Close receipt"/);
  assert.match(receiptViewer, /const result = await downloadReceiptPreviewPdf\(await loadReceiptForPrint\(\), receiptNo\)/);
  assert.doesNotMatch(receiptViewer, /link\.href = pdfUrl/);
  assert.match(receiptViewer, /type="button"[^>]*onClick=\{event => \{ event\.preventDefault\(\); event\.stopPropagation\(\); void handleDownloadPdf\(\) \}\}/);
  assert.match(receiptPdf, /pdf\.output\('blob'\)/);
  assert.match(receiptPdf, /window\.JibuNativeFile\?\.savePdf/);
  assert.match(receiptPdf, /window\.ReactNativeWebView/);
  assert.match(receiptPdf, /if \(!result\?\.saved\) throw new Error/);
  assert.match(receiptPdf, /link\.download = filename/);
  assert.match(receiptPdf, /receipt\.business\.receiptFooter\?\.trim\(\) \|\| 'Thank you for your purchase!'/);
  assert.match(mobileApp, /Directory\.pickDirectoryAsync\(\)/);
  assert.match(mobileApp, /directory\.createFile\(filename, 'application\/pdf'\)/);
  assert.doesNotMatch(mobileApp, /file\.create\(\{ overwrite: true \}\)/);
  assert.match(mobileApp, /file\.write\(request\.base64, \{ encoding: 'base64' \}\)/);
  assert.match(mobileApp, /if \(!fileInfo\.exists \|\| !fileInfo\.size\)/);
  assert.match(mobileApp, /injectedJavaScriptBeforeContentLoaded=\{NATIVE_BRIDGE_SCRIPT\}/);
  assert.match(mobileApp, /injectedJavaScript=\{NATIVE_BRIDGE_SCRIPT\}/);
  assert.match(mobileApp, /webView\.current\?\.injectJavaScript\(NATIVE_BRIDGE_SCRIPT\)/);
  assert.match(mobileApp, /nativeEvent\.url && getOrigin\(nativeEvent\.url\) !== BRIDGE_ORIGIN/);
  assert.match(receiptViewer, /handleNativePrinterChoice/);
  assert.match(receiptViewer, /previewOnTrigger \? \(\) => setShowPreview\(true\)/);
  assert.match(thermalPrinter, /export function buildEscPosReceiptCommands\(receipt: ReceiptPreview\)/);
});

test('customer credit limits are feature-gated and use separate create/edit permissions', () => {
  assert.match(createCustomerModal, /hasPermission\('canCreateCustomerCreditLimit'\)/);
  assert.match(createCustomerModal, /hasPermission\('canEditCustomerCreditLimit'\)/);
  assert.match(createCustomerModal, /Credit limit <span aria-hidden="true">\*<\/span>/);
  assert.match(createCustomerModal, /md:grid-cols-2/);
  assert.match(receivablesPage, /hasPermission\('canEditCustomerCreditLimit'\)/);
  assert.match(backendReceivables, /requirePermission\('canEditCustomerCreditLimit'\)/);
  assert.match(saasFeatures, /customers\.credit_limits/);
  assert.match(saasPlans, /customers\.credit_limits/);
  assert.match(backendReceivables, /hasFeatureAccess\(features, 'customers\.credit_limits'\)/);
});

test('property-management businesses do not get the trade customer-create action in receivables', () => {
  assert.match(receivablesPage, /propertyManagementBusiness = hasFeature\('property_management\.landlord'\) \|\| hasFeature\('property_management\.agent'\)/);
  assert.match(receivablesPage, /tab === 'customers' && !propertyManagementBusiness/);
});

test('customer tenancy agreements require property-management access, not the separate rentals feature', () => {
  assert.match(historyDialog, /const canLoadRentalProfile = propertyManagementEnabled && hasPermission\('canViewPropertyStatements'\)/);
  assert.match(historyDialog, /const canViewTenancyAgreements = canViewRent/);
  assert.doesNotMatch(historyDialog, /canViewRentalAgreements|hasFeature\('rentals'\)|\/api\/rentals\?customerId=/);
});

test('configured receipt footer replaces the default text in preview, browser and server printouts', () => {
  for (const sourceText of [receiptSettings, receiptViewer, browserReceiptPrint]) {
    assert.match(sourceText, /receiptFooter\?\.trim\(\) \|\| 'Thank you for your purchase!'/);
  }
  assert.equal((backendReceipts.match(/receiptFooter\?\.trim\(\) \|\| "Thank you for your purchase!"/g) || []).length, 2);
});
