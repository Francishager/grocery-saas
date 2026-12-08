const money = (value) => {
  const amount = Number(value || 0)
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0
}

export function maskCustomerPhone(value) {
  const phone = String(value || '').trim()
  if (!phone) return ''
  let revealedDigits = 2
  if (/^\+?256/.test(phone.replace(/[\s()-]/g, ''))) revealedDigits = 4
  let digitIndex = 0
  return phone.replace(/\d/g, (digit) => digitIndex++ < revealedDigits ? digit : 'x')
}

export function maskCustomerEmail(value) {
  if (!String(value || '').trim()) return ''
  return 'x******@*****'
}

const maskText = (value) => String(value || '').trim() ? '******' : ''

export function customerProfileAccess(permissions = []) {
  const granted = new Set(Array.isArray(permissions) ? permissions : [])
  const has = (permission) => granted.has('*') || granted.has(permission)
  const balance = has('canViewCustomerBalance')
  const creditLimit = has('canViewCustomerCreditLimit') || has('canManageCustomerCreditLimit') || has('canCreateCustomerCreditLimit') || has('canEditCustomerCreditLimit')
  const sales = has('canViewCustomerSalesHistory')
  const payments = has('canViewCustomerPaymentsHistory')
  const returns = has('canViewCustomerReturnsHistory')
  const creditNotes = has('canViewCustomerCreditNotesHistory')
  return {
    phone: has('canViewCustomerPhone'),
    email: has('canViewCustomerEmail'),
    address: has('canViewCustomerAddress'),
    balance,
    creditLimit,
    sales,
    payments,
    returns,
    creditNotes,
    creditHistory: balance && (sales || payments || returns || creditNotes),
    withdrawals: has('canViewCustomerWithdrawalsHistory'),
    businessActivity: has('canViewCustomerBusinessActivity'),
    notes: has('canViewCustomerNotes'),
    recordPayment: has('canRecordCustomerPayment'),
    printReceipts: has('canPrintCustomerReceipts'),
    edit: has('canEditCustomer') || has('canEditReceivable'),
    delete: has('canDeleteCustomer'),
    withdraw: has('canCreateWithdrawal'),
    viewWallet: has('canViewCustomerWallet'),
    activateWallet: has('canActivateCustomerWallet'),
    depositWallet: has('canDepositCustomerWallet'),
    withdrawWallet: has('canWithdrawCustomerWallet'),
  }
}

export function customerProfilePayload(customer, access) {
  return {
    id: customer.id,
    ...(access.recordPayment && { branchId: customer.branchId || null }),
    name: customer.name,
    ...(access.phone && { phone: customer.phone }),
    ...(access.phone && { alternatePhone: customer.alternatePhone }),
    ...(!access.phone && { maskedPhone: maskCustomerPhone(customer.phone) }),
    ...(access.email && { email: customer.email, emailConsent: customer.emailConsent ?? null, emailConsentAt: customer.emailConsentAt || null }),
    ...(!access.email && { maskedEmail: maskCustomerEmail(customer.email) }),
    ...(access.address && { address: customer.address }),
    ...(!access.address && { maskedAddress: maskText(customer.address) }),
    ...(access.notes && { notes: customer.notes }),
    ...(!access.notes && customer.notes && { maskedNotes: maskText(customer.notes) }),
    status: customer.status,
    ...(access.creditLimit && { creditLimit: money(customer.creditLimit) }),
    ...(access.balance && {
      balance: money(customer.balance),
      openingBalance: money(customer.openingBalance),
      openingBalanceType: customer.openingBalanceType || (Number(customer.openingBalance) < 0 ? 'credit' : 'debit'),
      openingBalanceDate: customer.openingBalanceDate,
      openingBalanceNote: customer.openingBalanceNote,
      trustScore: customer.trustScore,
      ...(customer.rentalBalance !== undefined && customer.rentalBalance !== null
        ? { rentalBalance: money(customer.rentalBalance) }
        : {}),
    }),
    ...(access.withdraw && { availableForWithdrawal: Math.max(0, money(-Number(customer.balance || 0))) }),
    ...((access.viewWallet || access.activateWallet || access.depositWallet || access.withdrawWallet) && customer.wallet && {
      wallet: {
        active: Boolean(customer.wallet.active),
        ...((access.viewWallet || access.withdrawWallet) && { balance: money(customer.wallet.balance) }),
        ...(access.viewWallet && {
          migratedLegacyAmount: money(customer.wallet.migratedLegacyAmount),
          transactions: customer.wallet.transactions || [],
        }),
      },
    }),
  }
}

export function filterCustomerHistoryRows(rows, access) {
  return rows.filter((row) => {
    if (['receivable_sale', 'sale_payment_adjustment', 'customer_credit_application', 'pos_sale', 'customer_invoice', 'property_sale', 'historical_rental_receivable'].includes(row.source)) return access.sales || (row.source === 'historical_rental_receivable' && access.businessActivity)
    if (['property_sale_payment', 'rental_payment'].includes(row.source)) return access.payments || (row.source === 'rental_payment' && access.businessActivity)
    if (row.source === 'customer_payment') return access.payments
    if (row.source === 'customer_wallet') return false
    if (row.source === 'customer_withdrawal') return access.withdrawals
    if (row.source === 'credit_note') return access.creditNotes
    if (row.source === 'sale_return') return access.returns
    if (['opening_balance', 'customer_wallet_reclassification'].includes(row.source)) return access.balance
    if (row.source === 'customer_activity') return access.businessActivity
    return false
  })
}

const customerSettlementSources = new Set([
  'customer_payment',
  'property_sale_payment',
  'sale_payment_adjustment',
  'customer_credit_application',
])

export function customerAmountPaid(rows) {
  const total = rows.reduce((sum, row) => {
    if (!customerSettlementSources.has(row.source)) return sum
    return sum + Math.max(0, -Number(row.balanceImpact || 0))
  }, 0)
  return Math.round((total + Number.EPSILON) * 100) / 100
}
