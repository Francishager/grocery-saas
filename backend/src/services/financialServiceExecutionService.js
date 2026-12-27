import { randomUUID } from 'node:crypto'
import prisma from '../db.js'
import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js'
import {
  getFinancialServicesAccountingConfig,
  ensureFinancialServicesLedgerSetup,
  financialServiceRecordLines,
  postFinancialServiceJournal,
  autoPostFinancialServiceRecord,
} from './financialServicesAccountingService.js'
import { insertAutoCommissionRecord } from './financialServiceAutoCommission.js'
import { notifyFsCustomerBySms } from './financialServiceSms.js'

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode })

// Shared posting core used by the manual post endpoints and by live
// execution sync. scope may be derived from the record itself.
export async function postFinancialServiceRecordCore(recordId, scope, userId) {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw`SELECT * FROM financial_service_records WHERE id = ${recordId} AND "tenantId" = ${scope.tenantId} FOR UPDATE`
    const record = rows[0]
    if (!record) throw fail('Record not found.', 404)
    if (record.postingStatus === 'posted') return { postingStatus: 'posted', journalId: record.journalId, duplicate: true }
    if (record.postingStatus === 'not_applicable') throw fail('Internal transfers are not posted to the ledger.', 409)
    const config = await ensureFinancialServicesLedgerSetup(tx, scope.tenantId, userId)
    if (!config?.isEnabled) throw fail('Financial Services posting is disabled.', 409)
    const lines = financialServiceRecordLines(config, record)
    if (!lines) {
      await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = 'not_applicable' WHERE id = ${recordId}`
      return { postingStatus: 'not_applicable' }
    }
    const recordDate = record.businessDate instanceof Date ? record.businessDate : new Date(`${String(record.businessDate).slice(0, 10)}T00:00:00.000Z`)
    const result = await postFinancialServiceJournal(tx, {
      tenantId: scope.tenantId, branchId: scope.branchId ?? record.branchId, userId,
      record, config, date: recordDate,
    })
    if (!result.posted) throw fail(result.duplicate ? 'This record is already posted.' : 'Record could not be posted.', 409)
    await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = 'posted', "journalId" = ${result.entry.id}, "postedAt" = ${new Date()}, "postedBy" = ${userId} WHERE id = ${recordId}`
    return { postingStatus: 'posted', journalId: result.entry.id }
  })
}

const EXECUTION_STATUS_MAP = {
  CREATED: 'initiating',
  PENDING: 'pending',
  CUSTOMER_ACTION_REQUIRED: 'pending',
  PROCESSING: 'pending',
  AUTHORIZED: 'pending',
  SUCCESSFUL: 'successful',
  SETTLED: 'successful',
  FAILED: 'failed',
  EXPIRED: 'failed',
  CANCELLED: 'failed',
  REVERSED: 'failed',
  REFUNDED: 'failed',
  PARTIALLY_REFUNDED: 'failed',
  DISPUTED: 'pending',
}

// Called by the payments orchestrator whenever a provider confirms a status
// change (webhook or poll). Keeps the FS register in step and posts the
// journal only once the provider confirms success.
export async function syncFinancialServiceRecordExecution(payment, { userId = null } = {}) {
  const fsRecordId = payment?.metadata?.financialServiceRecordId
  if (!fsRecordId) return null
  const mapped = EXECUTION_STATUS_MAP[payment.status] || 'pending'
  const succeeded = ['SUCCESSFUL', 'SETTLED'].includes(payment.status)
  const failed = ['FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(payment.status)

  const record = await prisma.$queryRaw`SELECT id, "tenantId", "branchId", "userId", "postingStatus", "customerId", "counterpartyRef", kind, amount, "reportAmount", "reportCurrency", currency, reference, "walletBalanceAfter", "providerId", "floatAccountId", "commissionAmount", "businessDate", description FROM financial_service_records WHERE id = ${fsRecordId}`
  if (!record.length) return null
  const rec = record[0]

  await prisma.$executeRaw`UPDATE financial_service_records SET "executionStatus" = ${mapped}, "executedAt" = COALESCE("executedAt", ${succeeded || failed ? new Date() : null}) WHERE id = ${fsRecordId}`

  if (failed) {
    try {
      const features = await getTenantFeatures(rec.tenantId)
      if (hasFeatureAccess(features, 'financial_services.notifications') && rec.userId) {
        await prisma.notification.create({ data: {
          tenantId: rec.tenantId, userId: rec.userId, channel: 'in_app',
          title: 'Live transaction failed', type: 'error',
          message: `A live Financial Services payment was declined or expired. Sync or reverse the record if needed.`,
          metadata: { financialServiceRecordId: fsRecordId, paymentId: payment.id },
        } })
      }
    } catch { /* notifications are best-effort */ }
  }

  // Live parents earn their provider commission only on confirmation — book it
  // as an auto 'commission' register row like manual records do. Runs on every
  // successful sync (idempotent) so a record posted early via Post Pending
  // still earns its commission once the provider confirms.
  if (succeeded && Number(rec.commissionAmount) > 0) {
    try {
      const commissionUserId = userId || payment.createdByUserId || rec.userId
      const day = rec.businessDate instanceof Date ? rec.businessDate.toISOString().slice(0, 10) : String(rec.businessDate).slice(0, 10)
      await prisma.$transaction(async (tx) => insertAutoCommissionRecord(tx, {
        tenantId: rec.tenantId, branchId: rec.branchId, userId: commissionUserId,
        parentId: fsRecordId, providerId: rec.providerId, floatAccountId: rec.floatAccountId,
        businessDate: day, reportCurrency: rec.reportCurrency, commissionAmount: rec.commissionAmount,
        parentReference: rec.reference, parentKind: rec.kind,
      }))
    } catch (commissionError) {
      console.error('FS auto commission booking failed', fsRecordId, commissionError?.message || commissionError)
    }
  }

  if (succeeded && rec.postingStatus !== 'posted' && rec.postingStatus !== 'not_applicable') {
    try {
      await postFinancialServiceRecordCore(fsRecordId, { tenantId: rec.tenantId, branchId: rec.branchId }, userId || payment.createdByUserId || rec.userId)
      const features = await getTenantFeatures(rec.tenantId)
      if (hasFeatureAccess(features, 'financial_services.notifications') && (userId || payment.createdByUserId || rec.userId)) {
        await prisma.notification.create({ data: {
          tenantId: rec.tenantId, userId: userId || payment.createdByUserId || rec.userId, channel: 'in_app',
          title: 'Live transaction confirmed', type: 'success',
          message: `A live Financial Services payment was confirmed by the provider and posted to the ledger.`,
          metadata: { financialServiceRecordId: fsRecordId, paymentId: payment.id },
        } })
      }
    } catch (error) {
      console.error('FS live record journal posting failed', fsRecordId, error?.message || error)
    }
  }

  // Customer SMS receipt once the provider confirms — covers both the
  // synchronous collect/disburse response and async webhook confirmations.
  if (succeeded) {
    try {
      const custRows = rec.customerId
        ? await prisma.$queryRaw`SELECT phone FROM customers WHERE id = ${rec.customerId} AND "tenantId" = ${rec.tenantId}`
        : []
      const features = await getTenantFeatures(rec.tenantId)
      await notifyFsCustomerBySms({
        tenantId: rec.tenantId, customerId: rec.customerId, phone: custRows[0]?.phone || rec.counterpartyRef || null,
        kind: rec.kind, amount: rec.reportAmount ?? rec.amount, currency: rec.reportCurrency || rec.currency,
        reference: rec.reference, walletBalanceAfter: rec.walletBalanceAfter, branchId: rec.branchId,
        createdBy: userId || payment.createdByUserId || rec.userId, features,
      })
    } catch { /* SMS is best-effort */ }
  }
  return { recordId: fsRecordId, executionStatus: mapped }
}
