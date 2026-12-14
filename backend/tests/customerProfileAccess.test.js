import test from 'node:test'
import assert from 'node:assert/strict'
import { customerAmountPaid, customerProfileAccess, customerProfilePayload, filterCustomerHistoryRows, maskCustomerEmail, maskCustomerPhone } from '../src/utils/customerProfileAccess.js'

test('customer profile strips contact and financial fields unless explicitly permitted', () => {
  const access = customerProfileAccess(['canViewCustomer'])
  const customer = customerProfilePayload({
    id: 'customer-1', name: 'A Customer', phone: '+256700123456', email: 'a@example.com', address: 'Kampala',
    balance: 120000, creditLimit: 200000, openingBalance: 50000, trustScore: 82, status: 'active',
  }, access)

  assert.deepEqual(customer, {
    id: 'customer-1', name: 'A Customer', maskedPhone: '+2567xxxxxxxx',
    maskedEmail: 'x******@*****', maskedAddress: '******', status: 'active',
  })
})

test('customer profile exposes only specifically granted contact and balance fields', () => {
  const access = customerProfileAccess(['canViewCustomerPhone', 'canViewCustomerBalance'])
  const customer = customerProfilePayload({
    id: 'customer-1', name: 'A Customer', phone: '+256700123456', email: 'a@example.com', address: 'Kampala',
    balance: 120000.129, creditLimit: 200000, openingBalance: 50000, trustScore: 82, status: 'active',
  }, access)

  assert.equal(customer.phone, '+256700123456')
  assert.equal(customer.balance, 120000.13)
  assert.equal(customer.trustScore, 82)
  assert.equal('creditLimit' in customer, false)
  assert.equal('email' in customer, false)
  assert.equal('address' in customer, false)
  assert.equal(customer.maskedEmail, 'x******@*****')
})

test('customer credit limits require their dedicated view or manage permission', () => {
  const customer = { id: 'customer-1', name: 'A Customer', status: 'active', creditLimit: 200000, balance: 120000 }
  const balanceOnly = customerProfilePayload(customer, customerProfileAccess(['canViewCustomerBalance']))
  const limitViewer = customerProfilePayload(customer, customerProfileAccess(['canViewCustomerCreditLimit']))
  const limitManager = customerProfilePayload(customer, customerProfileAccess(['canCreateCustomerCreditLimit', 'canEditCustomerCreditLimit']))

  assert.equal('creditLimit' in balanceOnly, false)
  assert.equal(limitViewer.creditLimit, 200000)
  assert.equal(limitManager.creditLimit, 200000)
  assert.equal('balance' in limitViewer, false)
})

test('rental balance is omitted unless the feature-aware caller provides it', () => {
  const access = customerProfileAccess(['canViewCustomerBalance'])
  const ordinaryCustomer = customerProfilePayload({ id: 'customer-1', name: 'A Customer', status: 'active' }, access)
  const renter = customerProfilePayload({ id: 'customer-2', name: 'A Tenant', status: 'active', rentalBalance: 90000 }, access)

  assert.equal('rentalBalance' in ordinaryCustomer, false)
  assert.equal(renter.rentalBalance, 90000)
})

test('masked contact formats retain only the requested phone prefix and no email address characters', () => {
  assert.equal(maskCustomerPhone('0754938901'), '07xxxxxxxx')
  assert.equal(maskCustomerPhone('+256 770 123 456'), '+256 7xx xxx xxx')
  assert.equal(maskCustomerEmail('person@example.com'), 'x******@*****')
})

test('customer operational permissions are independent of profile viewing', () => {
  const access = customerProfileAccess(['canRecordCustomerPayment', 'canPrintCustomerReceipts', 'canCreateWithdrawal'])
  assert.equal(access.recordPayment, true)
  assert.equal(access.printReceipts, true)
  assert.equal(access.withdraw, true)
  assert.equal(access.balance, false)
  assert.equal(access.sales, false)
})

test('wallet permissions expose only the balance or history granted to each action', () => {
  const source = {
    id: 'customer-1', name: 'A Customer', status: 'active',
    wallet: { active: true, balance: 125000, migratedLegacyAmount: 25000, transactions: [{ id: 'wallet-tx-1' }] },
  }
  const depositor = customerProfilePayload(source, customerProfileAccess(['canDepositCustomerWallet']))
  assert.deepEqual(depositor.wallet, { active: true })

  const withdrawer = customerProfilePayload(source, customerProfileAccess(['canWithdrawCustomerWallet']))
  assert.deepEqual(withdrawer.wallet, { active: true, balance: 125000 })

  const viewer = customerProfilePayload(source, customerProfileAccess(['canViewCustomerWallet']))
  assert.equal(viewer.wallet.balance, 125000)
  assert.equal(viewer.wallet.migratedLegacyAmount, 25000)
  assert.deepEqual(viewer.wallet.transactions, [{ id: 'wallet-tx-1' }])
})

test('record-payment profiles carry the customer branch needed to post in the correct scope', () => {
  const access = customerProfileAccess(['canViewCustomer', 'canRecordCustomerPayment'])
  const customer = customerProfilePayload({ id: 'customer-1', name: 'A Customer', status: 'active', branchId: 'branch-b' }, access)
  assert.equal(customer.branchId, 'branch-b')
})

test('customer history permission groups do not expose other transaction categories', () => {
  const rows = [
    { source: 'receivable_sale' },
    { source: 'customer_payment' },
    { source: 'sale_return' },
    { source: 'credit_note' },
    { source: 'customer_withdrawal' },
    { source: 'customer_activity' },
    { source: 'opening_balance' },
    { source: 'customer_wallet_reclassification' },
  ]
  const access = customerProfileAccess(['canViewCustomerPaymentsHistory', 'canViewCustomerReturnsHistory'])
  assert.deepEqual(filterCustomerHistoryRows(rows, access).map((row) => row.source), ['customer_payment', 'sale_return'])
  const balanceAccess = customerProfileAccess(['canViewCustomerBalance'])
  assert.deepEqual(filterCustomerHistoryRows(rows, balanceAccess).map((row) => row.source), ['opening_balance', 'customer_wallet_reclassification'])
  const walletAccess = customerProfileAccess(['canViewCustomerWallet'])
  assert.deepEqual(filterCustomerHistoryRows([{ source: 'customer_wallet' }], walletAccess), [])
})

test('historical rental receivables and collections follow customer sales/payment or business-activity permissions', () => {
  const rows = [
    { source: 'historical_rental_receivable' },
    { source: 'rental_payment' },
  ]
  const denied = customerProfileAccess([])
  assert.deepEqual(filterCustomerHistoryRows(rows, denied), [])
  const activity = customerProfileAccess(['canViewCustomerBusinessActivity'])
  assert.deepEqual(filterCustomerHistoryRows(rows, activity), rows)
  const finance = customerProfileAccess(['canViewCustomerSalesHistory', 'canViewCustomerPaymentsHistory'])
  assert.deepEqual(filterCustomerHistoryRows(rows, finance), rows)
})

test('customer Amount Paid totals settlements once and excludes wallet-only deposits and withdrawals', () => {
  const rows = [
    { source: 'sale_payment_adjustment', balanceImpact: -100000 },
    { source: 'customer_payment', balanceImpact: -250000 },
    { source: 'customer_credit_application', balanceImpact: -50000 },
    { source: 'customer_payment', balanceImpact: 0 },
    { source: 'customer_wallet', balanceImpact: 0 },
    { source: 'customer_withdrawal', balanceImpact: 75000 },
    { source: 'sale_return', balanceImpact: -20000 },
  ]

  assert.equal(customerAmountPaid(rows), 400000)
})

test('credit history requires balance visibility and a permitted credit activity domain', () => {
  assert.equal(customerProfileAccess(['canViewCustomerSalesHistory']).creditHistory, false)
  assert.equal(customerProfileAccess(['canViewCustomerBalance']).creditHistory, false)
  assert.equal(customerProfileAccess(['canViewCustomerBalance', 'canViewCustomerPaymentsHistory']).creditHistory, true)
})
