import { randomUUID } from 'node:crypto';
import { autoPostFinancialServiceRecord } from './financialServicesAccountingService.js';

// Provider commissions configured on a provider (percent or fixed) are booked
// automatically as their own 'commission' register row linked to the parent
// transaction via "commissionOfId". The row moves float and posts Dr float /
// Cr commission income through the normal journal path — the same way a real
// agent network settles earned commission — so agents never key it in by hand.
// Idempotent per parent record; returns null when a commission already exists.
export async function insertAutoCommissionRecord(tx, {
  tenantId, branchId = null, userId, parentId, providerId = null, floatAccountId = null,
  businessDate, reportCurrency, commissionAmount, parentReference, parentKind = null, description = null,
}) {
  const amountNum = Number(commissionAmount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) return null;
  const existing = await tx.$queryRaw`SELECT id FROM financial_service_records WHERE "tenantId" = ${tenantId} AND "commissionOfId" = ${parentId} AND kind = 'commission' AND "reversalOfId" IS NULL`;
  if (existing.length) return null;

  const id = randomUUID();
  const baseRef = `${parentReference}-COMM`.slice(0, 80);
  const dup = await tx.$queryRaw`SELECT id FROM financial_service_records WHERE "tenantId" = ${tenantId} AND reference = ${baseRef}`;
  const reference = dup.length ? `${baseRef}-${id.slice(0, 8)}`.slice(0, 80) : baseRef;
  const text = description || `Commission earned on ${parentKind ? `${parentKind} ` : ''}${parentReference}`;

  await tx.$executeRaw`INSERT INTO financial_service_records (id,"tenantId","branchId","providerId","userId",reference,kind,"businessDate",currency,amount,"reportCurrency","exchangeRate","rateDate","reportAmount",description,"sourceReference","counterpartyRef","customerId","customerName","commissionAmount","chargeAmount","floatAccountId","executionMode","executionStatus","entryMode","commissionOfId") VALUES (${id},${tenantId},${branchId},${providerId},${userId},${reference},'commission',${businessDate}::date,${reportCurrency},${amountNum.toFixed(6)}::numeric,${reportCurrency},1::numeric,${businessDate}::date,${amountNum.toFixed(6)}::numeric,${text},${null},${null},${null},${null},${null},${null},${floatAccountId},'manual',NULL,'single',${parentId})`;

  const record = { id, kind: 'commission', businessDate, reportCurrency, reportAmount: amountNum, reference, description: text };
  const posting = await autoPostFinancialServiceRecord(tx, { tenantId, branchId, userId, record });
  if (posting.journalId || posting.postingStatus !== 'unposted') {
    await tx.$executeRaw`UPDATE financial_service_records SET "postingStatus" = ${posting.postingStatus}, "journalId" = ${posting.journalId}, "postedAt" = ${posting.postingStatus === 'posted' ? new Date() : null}, "postedBy" = ${posting.postingStatus === 'posted' ? userId : null} WHERE id = ${id}`;
  }
  return { id, reference, postingStatus: posting.postingStatus };
}
