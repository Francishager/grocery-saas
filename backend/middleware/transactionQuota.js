import { assertTransactionQuota } from '../src/utils/transactionQuota.js';
import { tenantIdFromUser } from '../src/utils/branchAccess.js';

// Blocks creation of new billable transactions once the tenant's rolling
// 30-day quota is exhausted. Platform staff and tenant-less users pass through.
export async function requireTransactionQuota(req, res, next) {
  try {
    const tenantId = tenantIdFromUser(req.user) || req.waiterSession?.tenant?.id || null;
    if (!tenantId) return next();
    await assertTransactionQuota(tenantId);
    next();
  } catch (error) {
    if (error?.code === 'TRANSACTION_LIMIT_REACHED') {
      return res.status(403).json({
        error: error.message,
        code: error.code,
        quota: error.quota,
      });
    }
    next(error);
  }
}
