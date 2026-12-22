import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js'
import sms from './sms/smsService.js'

const KIND_LABELS = {
  deposit: 'Cash In',
  withdrawal: 'Cash Out',
  bill_payment: 'Bill Payment',
  transfer: 'Transfer',
  income: 'Income',
  expense: 'Expense',
  commission: 'Commission',
}

// Best-effort customer SMS receipt for Financial Services transactions.
// Fires only when the tenant has the communication.sms feature enabled and a
// phone number is available. Never throws — SMS must not break record posting.
export async function notifyFsCustomerBySms({
  tenantId, customerId = null, phone = null, kind, amount, currency,
  reference, walletBalanceAfter = null, branchId = null, createdBy = null, features = null,
}) {
  try {
    if (!phone) return
    const allowed = features
      ? hasFeatureAccess(features, 'communication.sms')
      : hasFeatureAccess(await getTenantFeatures(tenantId), 'communication.sms')
    if (!allowed) return
    const label = KIND_LABELS[kind] || kind
    const amt = Number(amount)
    const formatted = Number.isFinite(amt) ? amt.toLocaleString() : String(amount)
    const bal = walletBalanceAfter != null && Number.isFinite(Number(walletBalanceAfter))
      ? ` Wallet balance: ${currency} ${Number(walletBalanceAfter).toLocaleString()}.` : ''
    await sms.sendSms({
      tenantId, branchId, to: phone, customerId,
      source: 'financial_services', createdBy,
      body: `${label} of ${currency} ${formatted} (ref ${reference}) confirmed.${bal}`,
    })
  } catch (error) {
    console.error('FS customer SMS failed:', error?.message || error)
  }
}
