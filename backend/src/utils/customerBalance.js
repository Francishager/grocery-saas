import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js'

const toMoney = (value, fallback = 0) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : fallback;
};

const roundMoney = (value) => Math.round(toMoney(value) * 100) / 100;

export function customerReceivablePosition(netBalance) {
  const balance = roundMoney(netBalance)
  return {
    receivableBalance: Math.max(0, balance),
    customerFundsOnAccount: Math.max(0, -balance),
  }
}

let propertySaleSchemaWarningLogged = false
const isMissingPropertySaleSchema = error => {
  const detail = `${error?.message || ''} ${error?.meta?.table || ''} ${error?.meta?.column || ''}`.toLowerCase()
  return ['P2021', 'P2022'].includes(error?.code) && /property_sales|property_sale_payments|property_sale_installments/.test(detail)
    || ['42P01', '42703'].includes(error?.code) && /property_sales|property_sale_payments|property_sale_installments/.test(detail)
}
async function optionalPropertySaleRows(query) {
  try { return await query() }
  catch (error) {
    if (!isMissingPropertySaleSchema(error)) throw error
    if (!propertySaleSchemaWarningLogged) {
      console.warn('Plot-sale tables are not migrated yet; omitting plot-sale amounts from customer balance calculations until migration deployment.')
      propertySaleSchemaWarningLogged = true
    }
    return []
  }
}

async function tenantModuleFeatures(client, tenantId) {
  if (!tenantId || !client?.tenant) return { propertyManagement: false, rentals: false }
  try {
    const features = await getTenantFeatures(tenantId)
    return {
      propertyManagement: hasFeatureAccess(features, 'property_management.landlord') || hasFeatureAccess(features, 'property_management.agent'),
      rentals: hasFeatureAccess(features, 'rentals'),
    }
  } catch (error) {
    console.error('Customer balance feature check failed:', error)
    throw error
  }
}

export async function rentalModuleEnabled(tenantId) {
  return hasFeatureAccess(await getTenantFeatures(tenantId), 'rentals')
}

const hasNumericValue = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

function saleLineNetSubtotal(sale) {
  return (sale?.items || []).reduce((sum, item) => {
    const quantity = toMoney(item?.quantity);
    const price = toMoney(item?.price);
    if (quantity > 0 && price > 0) return roundMoney(sum + price * quantity - toMoney(item?.discount) - toMoney(item?.cashDiscount));
    return roundMoney(sum + toMoney(item?.total));
  }, 0);
}

export function receivableSaleNetTotal(sale) {
  const storedTotal = toMoney(sale?.total);
  const hasAccountingParts = [sale?.subtotal, sale?.discount, sale?.cashDiscount, sale?.tax].some(hasNumericValue);
  const subtotal = hasNumericValue(sale?.subtotal) ? toMoney(sale.subtotal) : saleLineNetSubtotal(sale);
  const computedNetTotal = roundMoney(Math.max(0, subtotal - toMoney(sale?.discount) - toMoney(sale?.cashDiscount) + toMoney(sale?.tax)));
  if (hasAccountingParts && subtotal > 0) return computedNetTotal;
  return storedTotal > 0 ? storedTotal : computedNetTotal;
}

export function receivableSaleOutstandingBeforeCreditNotes(sale) {
  if (!sale || sale.status === "cancelled") return 0;
  return roundMoney(Math.max(0, receivableSaleNetTotal(sale) - toMoney(sale?.amountPaid)));
}

export function effectiveCreditNoteRows(notes = []) {
  const creditedBySale = new Map();
  return (Array.isArray(notes) ? notes : []).map((note) => {
    const recordedAmount = toMoney(note?.amount);
    let effectiveAmount = recordedAmount;
    let saleCreditLimit = null;
    if (note?.saleId) {
      // Payments remain customer funds after a return; only the sale's net value caps credit notes.
      saleCreditLimit = !note.sale || note.sale.status === "cancelled" ? 0 : receivableSaleNetTotal(note.sale);
      const alreadyCredited = toMoney(creditedBySale.get(note.saleId));
      const remainingSaleCredit = roundMoney(Math.max(0, saleCreditLimit - alreadyCredited));
      effectiveAmount = Math.min(recordedAmount, remainingSaleCredit);
      creditedBySale.set(note.saleId, roundMoney(alreadyCredited + effectiveAmount));
    }
    return {
      ...note,
      recordedAmount,
      effectiveAmount: roundMoney(Math.max(0, effectiveAmount)),
      saleCreditLimit,
      saleNetTotal: note?.sale ? receivableSaleNetTotal(note.sale) : null,
    };
  });
}

export function unappliedCreditNoteAmount(note, appliedAmount = 0) {
  return roundMoney(Math.max(0,
    toMoney(note?.effectiveAmount ?? note?.amount)
    - toMoney(note?.refundAmount)
    - toMoney(note?.walletAmount)
    - toMoney(appliedAmount),
  ));
}

export function receivableCreditNoteAmount(note, appliedAmount = 0, refundedCashAmount = 0) {
  const recordedRefund = toMoney(note?.refundAmount)
  const paidRefund = Math.min(recordedRefund, Math.max(0, toMoney(refundedCashAmount)))
  return roundMoney(Math.max(0,
    toMoney(note?.effectiveAmount ?? note?.amount)
    - toMoney(note?.walletAmount)
    - toMoney(appliedAmount)
    - recordedRefund
    + paidRefund,
  ));
}
const groupSumMap = (groups, field) => new Map(
  groups.map((group) => [group.customerId, toMoney(group._sum?.[field])])
);

function summarizeSaleAndCustomerPayments(sales = [], payments = [], allocations = [], creditApplications = []) {
  const saleCustomerById = new Map(sales.map((sale) => [sale.id, sale.customerId]));
  const legacyPaymentsBySale = new Map();
  const explicitPaymentsBySale = new Map();
  const unlinkedPaymentsByCustomer = new Map();
  const allocationsBySale = new Map();
  const allocationsByPayment = new Map();
  const customerAccountAllocationsByCustomer = new Map();
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  const appliedBySale = new Map();
  const appliedByPayment = new Map();

  for (const application of creditApplications) {
    if (application.saleId) appliedBySale.set(application.saleId,
      roundMoney(toMoney(appliedBySale.get(application.saleId)) + toMoney(application.amount)));
    if (application.sourceType === 'payment') appliedByPayment.set(application.sourceId,
      roundMoney(toMoney(appliedByPayment.get(application.sourceId)) + toMoney(application.amount)));
  }

  for (const payment of payments) {
    const amount = toMoney(payment.amount ?? payment._sum?.amount);
    const explicit = payment.allocationMode === 'explicit';
    if (payment.saleId && saleCustomerById.get(payment.saleId) === payment.customerId) {
      const target = explicit ? explicitPaymentsBySale : legacyPaymentsBySale;
      target.set(payment.saleId, roundMoney(toMoney(target.get(payment.saleId)) + amount));
    } else if (!explicit) {
      unlinkedPaymentsByCustomer.set(payment.customerId,
        roundMoney(toMoney(unlinkedPaymentsByCustomer.get(payment.customerId)) + amount));
    }
  }

  for (const allocation of allocations) {
    allocationsByPayment.set(allocation.paymentId,
      roundMoney(toMoney(allocationsByPayment.get(allocation.paymentId)) + toMoney(allocation.amount ?? allocation._sum?.amount)));
    if (allocation.targetType === 'customer_account') {
      customerAccountAllocationsByCustomer.set(allocation.customerId,
        roundMoney(toMoney(customerAccountAllocationsByCustomer.get(allocation.customerId)) + toMoney(allocation.amount ?? allocation._sum?.amount)));
      continue;
    }
    if (!allocation.saleId) continue;
    allocationsBySale.set(allocation.saleId,
      roundMoney(toMoney(allocationsBySale.get(allocation.saleId)) + toMoney(allocation.amount ?? allocation._sum?.amount)));
  }

  for (const [paymentId, amount] of appliedByPayment) {
    const payment = paymentById.get(paymentId);
    if (!payment) continue;
    if (payment.allocationMode === 'explicit') {
      customerAccountAllocationsByCustomer.set(payment.customerId,
        roundMoney(Math.max(0, toMoney(customerAccountAllocationsByCustomer.get(payment.customerId)) - amount)));
    } else if (!payment.saleId) {
      unlinkedPaymentsByCustomer.set(payment.customerId,
        roundMoney(Math.max(0, toMoney(unlinkedPaymentsByCustomer.get(payment.customerId)) - amount)));
    }
  }

  const salesByCustomer = new Map();
  const salePaymentsByCustomer = new Map();
  const unappliedCustomerReceiptsByCustomer = new Map();
  for (const payment of payments) {
    if (payment.allocationMode !== 'explicit' || payment.saleId) continue;
    const amount = Math.max(0, toMoney(payment.amount)
      - toMoney(allocationsByPayment.get(payment.id))
      - toMoney(appliedByPayment.get(payment.id)));
    if (amount > 0) unappliedCustomerReceiptsByCustomer.set(payment.customerId,
      roundMoney(toMoney(unappliedCustomerReceiptsByCustomer.get(payment.customerId)) + amount));
  }
  const paymentReconciliationIssuesByCustomer = new Map();
  for (const sale of sales) {
    const customerId = sale.customerId;
    const net = receivableSaleNetTotal(sale);
    const recordedPaid = Math.max(0, toMoney(sale.amountPaid));
    const linkedLegacyPaid = Math.max(0, toMoney(legacyPaymentsBySale.get(sale.id)));
    const explicitReceiptTotal = Math.max(0, toMoney(explicitPaymentsBySale.get(sale.id)));
    const allocatedPaid = Math.max(0, toMoney(allocationsBySale.get(sale.id)) + toMoney(appliedBySale.get(sale.id)));
    const explicitMode = sale.legacyPaidAmountAtCutover != null || allocatedPaid > 0 || explicitReceiptTotal > 0;
    const trackedPaid = Math.max(0, toMoney(sale.legacyPaidAmountAtCutover) + allocatedPaid);
    const recordedPaidMatchesBalance = hasNumericValue(sale.balance)
      && Math.abs(roundMoney(Math.max(0, net - recordedPaid)) - roundMoney(Math.max(0, toMoney(sale.balance)))) <= 0.02;
    const paidOnce = explicitMode
      ? Math.max(trackedPaid, recordedPaidMatchesBalance ? recordedPaid : 0)
      : Math.max(recordedPaid, linkedLegacyPaid);
    const applicationsFromLinkedReceipts = payments
      .filter((payment) => payment.saleId === sale.id)
      .reduce((sum, payment) => roundMoney(sum + toMoney(appliedByPayment.get(payment.id))), 0)
    const allocationsFromLinkedReceipts = payments
      .filter((payment) => payment.saleId === sale.id)
      .reduce((sum, payment) => roundMoney(sum + toMoney(allocationsByPayment.get(payment.id))), 0)
    const unappliedForSale = explicitMode
      ? Math.max(0, explicitReceiptTotal - allocationsFromLinkedReceipts - applicationsFromLinkedReceipts)
      : 0;

    if (unappliedForSale > 0) {
      unappliedCustomerReceiptsByCustomer.set(customerId,
        roundMoney(toMoney(unappliedCustomerReceiptsByCustomer.get(customerId)) + unappliedForSale));
    }

    if (!explicitMode && Math.abs(recordedPaid - linkedLegacyPaid) > 0.01 && (recordedPaid > 0 || linkedLegacyPaid > 0)) {
      const issues = paymentReconciliationIssuesByCustomer.get(customerId) || [];
      issues.push({
        saleId: sale.id,
        recordedSaleAmountPaid: recordedPaid,
        linkedPaymentTotal: linkedLegacyPaid,
        difference: roundMoney(linkedLegacyPaid - recordedPaid),
        provisionalAmountUsed: paidOnce,
        status: linkedLegacyPaid > 0 ? 'source_mismatch' : 'missing_payment_rows',
        requiresReview: true,
      });
      paymentReconciliationIssuesByCustomer.set(customerId, issues);
    }

    if (explicitMode && recordedPaidMatchesBalance && recordedPaid > trackedPaid + 0.01) {
      const issues = paymentReconciliationIssuesByCustomer.get(customerId) || [];
      issues.push({
        saleId: sale.id,
        recordedSaleAmountPaid: recordedPaid,
        trackedPaidAmount: trackedPaid,
        recoveredAmount: roundMoney(recordedPaid - trackedPaid),
        status: 'missing_explicit_payment_allocation',
        requiresReview: true,
      });
      paymentReconciliationIssuesByCustomer.set(customerId, issues);
    }

    salesByCustomer.set(customerId, roundMoney(toMoney(salesByCustomer.get(customerId)) + net));
    salePaymentsByCustomer.set(customerId,
      roundMoney(toMoney(salePaymentsByCustomer.get(customerId)) + paidOnce));
  }

  return {
    salesByCustomer,
    salePaymentsByCustomer,
    unlinkedPaymentsByCustomer,
    customerAccountAllocationsByCustomer,
    unappliedCustomerReceiptsByCustomer,
    paymentReconciliationIssuesByCustomer,
  };
}

async function getEffectiveCreditNoteTotalMap(client, scope, customerIds = [], creditApplications = []) {
  const ids = [...new Set(customerIds.filter(Boolean))];
  if (!scope?.tenantId || !ids.length) return new Map();

  const [notes, applications] = await Promise.all([
    client.creditNote.findMany({
      where: { tenantId: scope.tenantId, customerId: { in: ids }, status: { not: "cancelled" } },
      select: {
        id: true, customerId: true, saleId: true, amount: true, refundAmount: true, refundWithdrawalId: true, walletAmount: true, createdAt: true,
        sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, status: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    client.customerCreditApplication.findMany({
      where: { tenantId: scope.tenantId, customerId: { in: ids }, sourceType: 'credit_note' },
      select: { sourceId: true, amount: true },
    }),
  ]);

  const totalsByCustomer = new Map();
  const appliedByNote = new Map();
  const refundIds = notes.map((note) => note.refundWithdrawalId).filter(Boolean)
  const refunds = refundIds.length && client.customerWithdrawal?.findMany
    ? await client.customerWithdrawal.findMany({
      where: { tenantId: scope.tenantId, customerId: { in: ids }, id: { in: refundIds }, walletId: null },
      select: { id: true, customerId: true, amount: true },
    })
    : []
  const refundById = new Map(refunds.map((refund) => [refund.id, refund]))
  applications.forEach((application) => {
    appliedByNote.set(application.sourceId, roundMoney(toMoney(appliedByNote.get(application.sourceId)) + toMoney(application.amount)));
  });
  for (const note of effectiveCreditNoteRows(notes)) {
    const refund = refundById.get(note.refundWithdrawalId)
    const paidRefund = refund?.customerId === note.customerId ? refund.amount : 0
    const remaining = receivableCreditNoteAmount(note, appliedByNote.get(note.id), paidRefund)
    if (remaining <= 0) continue;
    totalsByCustomer.set(note.customerId, roundMoney(toMoney(totalsByCustomer.get(note.customerId)) + remaining));
  }

  return totalsByCustomer;
}

export async function getCustomerReceivableBalanceMap(client, scope, customers = []) {
  if (!scope?.tenantId) return new Map();

  const customerList = customers.filter((customer) => customer?.id);
  const customerIds = [...new Set(customerList.map((customer) => customer.id))];
  if (!customerIds.length) return new Map();
  const moduleFeatures = await tenantModuleFeatures(client, scope.tenantId)
  const includePropertySales = moduleFeatures.propertyManagement

  const tenantCustomerWhere = { tenantId: scope.tenantId, customerId: { in: customerIds } };
  const rentalsEnabled = moduleFeatures.rentals
  const [sales, payments, allocations, withdrawals, creditNotes, creditReturns, creditApplications, propertySales, propertySalePayments, rentalReceivables, rentalCreditNotes, cancelledRentalBalances, wallets, walletTransactions, rentCharges, rentPaymentPlans] = await Promise.all([
    client.saleRecord.findMany({
      where: { ...tenantCustomerWhere, status: { not: "cancelled" } },
      select: { id: true, customerId: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, balance: true, legacyPaidAmountAtCutover: true, status: true },
    }),
    client.customerPayment.findMany({
      where: tenantCustomerWhere,
      select: { id: true, customerId: true, saleId: true, allocationMode: true, amount: true },
    }),
    client.customerPaymentAllocation.findMany({
      where: { tenantId: scope.tenantId, customerId: { in: customerIds } },
      select: { id: true, paymentId: true, customerId: true, saleId: true, targetType: true, amount: true },
    }),
    client.customerWithdrawal.groupBy({
      by: ["customerId"],
      where: { ...tenantCustomerWhere, walletId: null },
      _sum: { amount: true },
    }),
    getEffectiveCreditNoteTotalMap(client, scope, customerIds),

    client.saleReturn.findMany({
      where: { ...tenantCustomerWhere, status: "completed", refundMethod: "credit" },
      select: { id: true, customerId: true, total: true },
    }),
    client.customerCreditApplication.findMany({
      where: { tenantId: scope.tenantId, customerId: { in: customerIds } },
      select: { customerId: true, saleId: true, sourceType: true, sourceId: true, amount: true },
    }),
    includePropertySales && client.propertySale?.findMany ? optionalPropertySaleRows(() => client.propertySale.findMany({ where: { tenantId: scope.tenantId, buyerId: { in: customerIds }, status: 'active' }, select: { id: true, buyerId: true, salePrice: true } })) : Promise.resolve([]),
    includePropertySales && client.propertySalePayment?.findMany ? optionalPropertySaleRows(() => client.propertySalePayment.findMany({ where: { tenantId: scope.tenantId, status: 'posted', sale: { buyerId: { in: customerIds }, status: 'active' } }, select: { amount: true, sale: { select: { buyerId: true } } } })) : Promise.resolve([]),
    rentalsEnabled && client.rental?.groupBy ? client.rental.groupBy({ by: ['customerId'], where: { tenantId: scope.tenantId, customerId: { in: customerIds }, balance: { gt: 0 }, OR: [{ status: { not: 'cancelled' }, OR: [{ isHistoricalReceivable: true }, { isHistoricalRecord: false, bookingState: { in: ['checked_out', 'returned'] } }] }, { status: 'cancelled', cancellationChargeAmount: { gt: 0 } }] }, _sum: { balance: true } }) : Promise.resolve([]),
    rentalsEnabled && client.rentalCreditNote?.findMany ? client.rentalCreditNote.findMany({ where: { tenantId: scope.tenantId, status: 'issued', refundDue: { gt: 0 }, rental: { customerId: { in: customerIds } } }, select: { refundDue: true, refundedAmount: true, rental: { select: { customerId: true } } } }) : Promise.resolve([]),
    rentalsEnabled && client.rental?.findMany ? client.rental.findMany({ where: { tenantId: scope.tenantId, customerId: { in: customerIds }, status: 'cancelled', cancellationRefundDue: { gt: 0 } }, select: { customerId: true, cancellationRefundDue: true, cancellationRefundedAmount: true } }) : Promise.resolve([]),
    client.customerWallet?.findMany ? client.customerWallet.findMany({ where: { tenantId: scope.tenantId, customerId: { in: customerIds } }, select: { id: true, customerId: true, migratedLegacyAmount: true } }) : Promise.resolve([]),
    client.customerWalletTransaction?.groupBy ? client.customerWalletTransaction.groupBy({ by: ['walletId', 'direction'], where: { tenantId: scope.tenantId, wallet: { customerId: { in: customerIds } } }, _sum: { amount: true } }) : Promise.resolve([]),
    includePropertySales && client.rentCharge?.findMany ? client.rentCharge.findMany({
      where: { tenantId: scope.tenantId, tenancy: { customerId: { in: customerIds } }, status: { not: 'written_off' }, planAllocations: { none: { plan: { status: 'active' } } } },
      select: { amount: true, amountPaid: true, writtenOffAmount: true, tenancy: { select: { customerId: true } } },
    }) : Promise.resolve([]),
    includePropertySales && client.propertyRentPaymentPlan?.findMany ? client.propertyRentPaymentPlan.findMany({
      where: { tenantId: scope.tenantId, status: 'active', tenancy: { customerId: { in: customerIds } } },
      select: { totalAmount: true, amountPaid: true, tenancy: { select: { customerId: true } } },
    }) : Promise.resolve([]),
  ]);

  const { salesByCustomer, salePaymentsByCustomer, unlinkedPaymentsByCustomer, customerAccountAllocationsByCustomer, unappliedCustomerReceiptsByCustomer, paymentReconciliationIssuesByCustomer } =
    summarizeSaleAndCustomerPayments(sales, payments, allocations, creditApplications);
  const withdrawalsMap = groupSumMap(withdrawals, "amount");
  const creditNotesMap = creditNotes;
  const appliedByReturn = new Map();
  creditApplications.filter((application) => application.sourceType === 'sale_return').forEach((application) => {
    appliedByReturn.set(application.sourceId, roundMoney(toMoney(appliedByReturn.get(application.sourceId)) + toMoney(application.amount)));
  });
  const creditReturnsMap = new Map();
  creditReturns.forEach((row) => creditReturnsMap.set(row.customerId,
    roundMoney(toMoney(creditReturnsMap.get(row.customerId)) + Math.max(0, toMoney(row.total) - toMoney(appliedByReturn.get(row.id))))));
  const propertySaleReceivables = new Map()
  propertySales.forEach((sale) => propertySaleReceivables.set(sale.buyerId, roundMoney(toMoney(propertySaleReceivables.get(sale.buyerId)) + toMoney(sale.salePrice))))
  const propertySaleReceipts = new Map()
  propertySalePayments.forEach((payment) => propertySaleReceipts.set(payment.sale.buyerId, roundMoney(toMoney(propertySaleReceipts.get(payment.sale.buyerId)) + toMoney(payment.amount))))
  const rentalReceivablesMap = groupSumMap(rentalReceivables, 'balance')
  const rentalRefundDueMap = new Map()
  rentalCreditNotes.forEach(note => {
    const customerId = note.rental?.customerId
    if (customerId) rentalRefundDueMap.set(customerId, roundMoney(toMoney(rentalRefundDueMap.get(customerId)) + Math.max(0, toMoney(note.refundDue) - toMoney(note.refundedAmount))))
  })
  cancelledRentalBalances.forEach(rental => {
    if (rental.customerId) rentalRefundDueMap.set(rental.customerId, roundMoney(toMoney(rentalRefundDueMap.get(rental.customerId)) + Math.max(0, toMoney(rental.cancellationRefundDue) - toMoney(rental.cancellationRefundedAmount))))
  })
  const walletByCustomer = new Map(wallets.map(wallet => [wallet.customerId, wallet]))
  const walletBalanceById = new Map()
  for (const row of walletTransactions) walletBalanceById.set(row.walletId,
    roundMoney(toMoney(walletBalanceById.get(row.walletId)) + (row.direction === 'in' ? 1 : -1) * toMoney(row._sum?.amount)))
  const rentReceivablesByCustomer = new Map()
  for (const charge of rentCharges || []) {
    const customerId = charge.tenancy?.customerId
    if (!customerId) continue
    const balance = Math.max(0, toMoney(charge.amount) - toMoney(charge.amountPaid) - toMoney(charge.writtenOffAmount))
    if (balance > 0) rentReceivablesByCustomer.set(customerId, roundMoney(toMoney(rentReceivablesByCustomer.get(customerId)) + balance))
  }
  for (const plan of rentPaymentPlans || []) {
    const customerId = plan.tenancy?.customerId
    if (!customerId) continue
    const balance = Math.max(0, toMoney(plan.totalAmount) - toMoney(plan.amountPaid))
    if (balance > 0) rentReceivablesByCustomer.set(customerId, roundMoney(toMoney(rentReceivablesByCustomer.get(customerId)) + balance))
  }

  return new Map(customerList.map((customer) => {
    const openingBalance = toMoney(customer.openingBalance);
    const receivableSales = salesByCustomer.get(customer.id) || 0;
    const salePayments = salePaymentsByCustomer.get(customer.id) || 0;
    const unappliedCustomerReceipts = unappliedCustomerReceiptsByCustomer.get(customer.id) || 0;
    const customerAccountAllocations = customerAccountAllocationsByCustomer.get(customer.id) || 0;
    const customerPayments = roundMoney((unlinkedPaymentsByCustomer.get(customer.id) || 0)
      + customerAccountAllocations + unappliedCustomerReceipts);
    const customerWithdrawals = withdrawalsMap.get(customer.id) || 0;
    const creditNoteTotal = creditNotesMap.get(customer.id) || 0;
    const creditReturnTotal = creditReturnsMap.get(customer.id) || 0;
    const propertyReceivables = propertySaleReceivables.get(customer.id) || 0
    const propertyReceipts = propertySaleReceipts.get(customer.id) || 0
    const rentalReceivable = rentalReceivablesMap.get(customer.id) || 0
    const rentalRefundDue = rentalRefundDueMap.get(customer.id) || 0
    const rentReceivable = rentReceivablesByCustomer.get(customer.id) || 0
    const wallet = walletByCustomer.get(customer.id)
    const walletBalance = wallet ? Math.max(0, toMoney(walletBalanceById.get(wallet.id))) : 0
    const walletLegacyReclassification = wallet ? toMoney(wallet.migratedLegacyAmount) : 0
    const balance = roundMoney(openingBalance + receivableSales - salePayments + propertyReceivables - propertyReceipts + rentalReceivable - rentalRefundDue + rentReceivable + customerWithdrawals - customerPayments - creditNoteTotal - creditReturnTotal + walletLegacyReclassification);
    return [customer.id, {
      customerId: customer.id,
      balance,
      components: {
        openingBalance,
        receivableSales,
        salePayments,
        propertySaleReceivables: propertyReceivables,
        propertySalePayments: propertyReceipts,
        rentalReceivables: rentalReceivable,
        rentalCreditRefundDue: rentalRefundDue,
        rentReceivables: rentReceivable,
        paymentReconciliationIssues: paymentReconciliationIssuesByCustomer.get(customer.id) || [],
        customerPayments,
        customerAccountAllocations,
        unappliedCustomerReceipts,
        customerWithdrawals,
        customerWalletBalance: walletBalance,
        creditNotes: creditNoteTotal,
        creditReturns: creditReturnTotal,
      },
    }];
  }));
}

export async function attachCustomerReceivableBalances(client, scope, customers = []) {
  const balanceMap = await getCustomerReceivableBalanceMap(client, scope, customers);
  return customers.map((customer) => {
    const reconciled = balanceMap.get(customer.id);
    return reconciled ? { ...customer, balance: reconciled.balance, balanceComponents: reconciled.components } : customer;
  });
}

export async function calculateCustomerReceivableBalance(client, scope, customerId) {
  if (!scope?.tenantId || !customerId) return null;

  const customer = await client.customer.findFirst({
    where: { id: customerId, tenantId: scope.tenantId },
    select: { id: true, openingBalance: true, openingBalanceType: true },
  });
  if (!customer) return null;

  const tenantCustomerWhere = { tenantId: scope.tenantId, customerId };
  const moduleFeatures = await tenantModuleFeatures(client, scope.tenantId)
  const includePropertySales = moduleFeatures.propertyManagement
  const rentalsEnabled = moduleFeatures.rentals
  const [sales, payments, allocations, withdrawals, creditNotes, creditReturns, creditApplications, propertySales, propertySalePayments, rentalReceivables, rentalCreditNotes, cancelledRentalBalances, wallet, walletTransactions, rentCharges, rentPaymentPlans] = await Promise.all([
    client.saleRecord.findMany({
      where: { ...tenantCustomerWhere, status: { not: "cancelled" } },
      select: { id: true, customerId: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, balance: true, legacyPaidAmountAtCutover: true, status: true },
    }),
    client.customerPayment.findMany({
      where: tenantCustomerWhere,
      select: { id: true, customerId: true, saleId: true, allocationMode: true, amount: true },
    }),
    client.customerPaymentAllocation.findMany({
      where: { tenantId: scope.tenantId, customerId },
      select: { id: true, paymentId: true, customerId: true, saleId: true, targetType: true, amount: true },
    }),
    client.customerWithdrawal.aggregate({
      where: { ...tenantCustomerWhere, walletId: null },
      _sum: { amount: true },
    }),
    getEffectiveCreditNoteTotalMap(client, scope, [customerId]),

    client.saleReturn.findMany({
      where: { ...tenantCustomerWhere, status: "completed", refundMethod: "credit" },
      select: { id: true, total: true },
    }),
    client.customerCreditApplication.findMany({
      where: { tenantId: scope.tenantId, customerId },
      select: { customerId: true, saleId: true, sourceType: true, sourceId: true, amount: true },
    }),
    includePropertySales && client.propertySale?.findMany ? optionalPropertySaleRows(() => client.propertySale.findMany({ where: { tenantId: scope.tenantId, buyerId: customerId, status: 'active' }, select: { salePrice: true } })) : Promise.resolve([]),
    includePropertySales && client.propertySalePayment?.findMany ? optionalPropertySaleRows(() => client.propertySalePayment.findMany({ where: { tenantId: scope.tenantId, status: 'posted', sale: { buyerId: customerId, status: 'active' } }, select: { amount: true } })) : Promise.resolve([]),
    rentalsEnabled ? client.rental.aggregate({ where: { tenantId: scope.tenantId, customerId, balance: { gt: 0 }, OR: [{ status: { not: 'cancelled' }, OR: [{ isHistoricalReceivable: true }, { isHistoricalRecord: false, bookingState: { in: ['checked_out', 'returned'] } }] }, { status: 'cancelled', cancellationChargeAmount: { gt: 0 } }] }, _sum: { balance: true } }) : Promise.resolve({ _sum: { balance: 0 } }),
    rentalsEnabled && client.rentalCreditNote?.findMany ? client.rentalCreditNote.findMany({ where: { tenantId: scope.tenantId, status: 'issued', refundDue: { gt: 0 }, rental: { customerId } }, select: { refundDue: true, refundedAmount: true } }) : Promise.resolve([]),
    rentalsEnabled && client.rental?.findMany ? client.rental.findMany({ where: { tenantId: scope.tenantId, customerId, status: 'cancelled', cancellationRefundDue: { gt: 0 } }, select: { cancellationRefundDue: true, cancellationRefundedAmount: true } }) : Promise.resolve([]),
    client.customerWallet?.findFirst ? client.customerWallet.findFirst({ where: { tenantId: scope.tenantId, customerId }, select: { id: true, migratedLegacyAmount: true } }) : Promise.resolve(null),
    client.customerWalletTransaction?.groupBy ? client.customerWalletTransaction.groupBy({ by: ['direction'], where: { tenantId: scope.tenantId, wallet: { customerId } }, _sum: { amount: true } }) : Promise.resolve([]),
    includePropertySales && client.rentCharge?.findMany ? client.rentCharge.findMany({
      where: { tenantId: scope.tenantId, tenancy: { customerId }, status: { not: 'written_off' }, planAllocations: { none: { plan: { status: 'active' } } } },
      select: { amount: true, amountPaid: true, writtenOffAmount: true },
    }) : Promise.resolve([]),
    includePropertySales && client.propertyRentPaymentPlan?.findMany ? client.propertyRentPaymentPlan.findMany({
      where: { tenantId: scope.tenantId, status: 'active', tenancy: { customerId } },
      select: { totalAmount: true, amountPaid: true },
    }) : Promise.resolve([]),
  ]);

  const { salesByCustomer, salePaymentsByCustomer, unlinkedPaymentsByCustomer, customerAccountAllocationsByCustomer, unappliedCustomerReceiptsByCustomer, paymentReconciliationIssuesByCustomer } =
    summarizeSaleAndCustomerPayments(sales, payments, allocations, creditApplications);
  const openingBalance = toMoney(customer.openingBalance);
  const receivableSales = salesByCustomer.get(customerId) || 0;
  const salePayments = salePaymentsByCustomer.get(customerId) || 0;
  const unappliedCustomerReceipts = unappliedCustomerReceiptsByCustomer.get(customerId) || 0;
  const customerAccountAllocations = customerAccountAllocationsByCustomer.get(customerId) || 0;
  const customerPayments = roundMoney((unlinkedPaymentsByCustomer.get(customerId) || 0)
    + customerAccountAllocations + unappliedCustomerReceipts);
  const customerWithdrawals = toMoney(withdrawals._sum.amount);
  const creditNoteTotal = toMoney(creditNotes.get(customerId));
  const appliedByReturn = creditApplications.filter((application) => application.sourceType === 'sale_return')
    .reduce((sum, application) => sum + toMoney(application.amount), 0);
  const creditReturnTotal = roundMoney(creditReturns.reduce((sum, row) => sum + toMoney(row.total), 0) - appliedByReturn);
  const propertySaleReceivables = roundMoney(propertySales.reduce((sum, sale) => sum + toMoney(sale.salePrice), 0))
  const propertySaleReceipts = roundMoney(propertySalePayments.reduce((sum, payment) => sum + toMoney(payment.amount), 0))
  const rentalReceivableTotal = toMoney(rentalReceivables._sum.balance)
  const rentalCreditRefundDue = roundMoney(rentalCreditNotes.reduce((sum, note) => sum + Math.max(0, toMoney(note.refundDue) - toMoney(note.refundedAmount)), 0)
    + cancelledRentalBalances.reduce((sum, rental) => sum + Math.max(0, toMoney(rental.cancellationRefundDue) - toMoney(rental.cancellationRefundedAmount)), 0))
  const walletBalance = wallet ? roundMoney(walletTransactions.reduce((sum, row) => sum + (row.direction === 'in' ? 1 : -1) * toMoney(row._sum?.amount), 0)) : 0
  const walletLegacyReclassification = wallet ? toMoney(wallet.migratedLegacyAmount) : 0
  const rentReceivableTotal = roundMoney(
    (rentCharges || []).reduce((sum, charge) => sum + Math.max(0, toMoney(charge.amount) - toMoney(charge.amountPaid) - toMoney(charge.writtenOffAmount)), 0)
    + (rentPaymentPlans || []).reduce((sum, plan) => sum + Math.max(0, toMoney(plan.totalAmount) - toMoney(plan.amountPaid)), 0),
  )

  return {
    customerId,
    balance: roundMoney(openingBalance + receivableSales - salePayments + propertySaleReceivables - propertySaleReceipts + rentalReceivableTotal - rentalCreditRefundDue + rentReceivableTotal + customerWithdrawals - customerPayments - creditNoteTotal - creditReturnTotal + walletLegacyReclassification),
    components: {
      openingBalance,
      receivableSales,
      salePayments,
      propertySaleReceivables,
      propertySalePayments: propertySaleReceipts,
      rentalReceivables: rentalReceivableTotal,
      rentalCreditRefundDue,
      rentReceivables: rentReceivableTotal,
      paymentReconciliationIssues: paymentReconciliationIssuesByCustomer.get(customerId) || [],
      customerPayments,
      customerAccountAllocations,
      unappliedCustomerReceipts,
      customerWithdrawals,
      customerWalletBalance: walletBalance,
      creditNotes: creditNoteTotal,
      creditReturns: creditReturnTotal,
    },
  };
}

export async function calculateCustomerReceivableBalanceBefore(client, scope, customerId, cutoff) {
  if (!scope?.tenantId || !customerId || !cutoff) return null
  const createdBefore = { createdAt: { lt: cutoff } }
  const tenantCustomerWhere = { tenantId: scope.tenantId, customerId }
  const moduleFeatures = await tenantModuleFeatures(client, scope.tenantId)
  const includePropertySales = moduleFeatures.propertyManagement
  const rentalsEnabled = moduleFeatures.rentals
  const [customer, sales, payments, allocations, withdrawals, notes, returns, applications, propertySales, propertySalePayments, historicalRentals] = await Promise.all([
    client.customer.findFirst({
      where: { id: customerId, tenantId: scope.tenantId },
      select: { id: true, openingBalance: true, openingBalanceType: true, openingBalanceDate: true, createdAt: true },
    }),
    client.saleRecord.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore, status: { not: 'cancelled' } },
      select: { id: true, customerId: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, amountPaid: true, balance: true, legacyPaidAmountAtCutover: true, status: true },
    }),
    client.customerPayment.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore },
      select: { id: true, customerId: true, saleId: true, allocationMode: true, amount: true },
    }),
    client.customerPaymentAllocation.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore },
      select: { id: true, paymentId: true, customerId: true, saleId: true, targetType: true, amount: true },
    }),
    client.customerWithdrawal.aggregate({
      where: { ...tenantCustomerWhere, ...createdBefore, walletId: null },
      _sum: { amount: true },
    }),
    client.creditNote.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore, status: { not: 'cancelled' } },
      select: {
        id: true, customerId: true, saleId: true, amount: true, refundAmount: true, refundWithdrawalId: true, walletAmount: true, createdAt: true,
        sale: { select: { id: true, total: true, subtotal: true, tax: true, discount: true, cashDiscount: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    client.saleReturn.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore, status: 'completed', refundMethod: 'credit' },
      select: { id: true, customerId: true, total: true },
    }),
    client.customerCreditApplication.findMany({
      where: { ...tenantCustomerWhere, ...createdBefore },
      select: { customerId: true, saleId: true, sourceType: true, sourceId: true, amount: true },
    }),
    includePropertySales && client.propertySale?.findMany ? optionalPropertySaleRows(() => client.propertySale.findMany({ where: { tenantId: scope.tenantId, buyerId: customerId, ...createdBefore, status: 'active' }, select: { salePrice: true } })) : Promise.resolve([]),
    includePropertySales && client.propertySalePayment?.findMany ? optionalPropertySaleRows(() => client.propertySalePayment.findMany({ where: { tenantId: scope.tenantId, ...createdBefore, status: 'posted', sale: { buyerId: customerId, status: 'active' } }, select: { amount: true } })) : Promise.resolve([]),
    rentalsEnabled ? client.rental.findMany({ where: { tenantId: scope.tenantId, customerId, isHistoricalReceivable: true, hireDate: { lt: cutoff } }, select: { id: true, historicalReceivableAmount: true } }) : Promise.resolve([]),
  ])
  if (!customer) return null

  const refundIds = notes.map((note) => note.refundWithdrawalId).filter(Boolean)
  const refunds = refundIds.length && client.customerWithdrawal?.findMany
    ? await client.customerWithdrawal.findMany({
      where: { ...tenantCustomerWhere, id: { in: refundIds }, ...createdBefore, walletId: null },
      select: { id: true, amount: true },
    })
    : []
  const refundById = new Map(refunds.map((refund) => [refund.id, refund.amount]))

  const { salesByCustomer, salePaymentsByCustomer, unlinkedPaymentsByCustomer, customerAccountAllocationsByCustomer, unappliedCustomerReceiptsByCustomer } =
    summarizeSaleAndCustomerPayments(sales, payments, allocations, applications)
  const appliedByNote = new Map()
  applications.filter((row) => row.sourceType === 'credit_note').forEach((row) => {
    appliedByNote.set(row.sourceId, roundMoney(toMoney(appliedByNote.get(row.sourceId)) + toMoney(row.amount)))
  })
  const effectiveCreditNotes = effectiveCreditNoteRows(notes).reduce((sum, note) =>
    roundMoney(sum + receivableCreditNoteAmount(note, appliedByNote.get(note.id), refundById.get(note.refundWithdrawalId))), 0)
  const appliedByReturn = applications.filter((row) => row.sourceType === 'sale_return')
    .reduce((sum, row) => roundMoney(sum + toMoney(row.amount)), 0)
  const creditReturns = roundMoney(returns.reduce((sum, row) => sum + toMoney(row.total), 0) - appliedByReturn)
  const openingBalanceDate = customer.openingBalanceDate || customer.createdAt
  const openingBalance = openingBalanceDate && new Date(openingBalanceDate) < cutoff
    ? (customer.openingBalanceType === 'credit' ? 0 : toMoney(customer.openingBalance))
    : 0
  const customerPayments = roundMoney((unlinkedPaymentsByCustomer.get(customerId) || 0)
    + (customerAccountAllocationsByCustomer.get(customerId) || 0)
    + (unappliedCustomerReceiptsByCustomer.get(customerId) || 0))
  const propertySaleReceivables = roundMoney(propertySales.reduce((sum, sale) => sum + toMoney(sale.salePrice), 0))
  const propertySalePaymentsTotal = roundMoney(propertySalePayments.reduce((sum, payment) => sum + toMoney(payment.amount), 0))
  const historicalRentalPayments = historicalRentals.length ? await client.rentalPayment.aggregate({
    where: { tenantId: scope.tenantId, rentalId: { in: historicalRentals.map(row => row.id) }, status: 'posted', kind: 'rental_payment', paymentDate: { lt: cutoff } },
    _sum: { amount: true },
  }) : { _sum: { amount: 0 } }
  const historicalRentalReceivables = roundMoney(Math.max(0,
    historicalRentals.reduce((sum, rental) => sum + toMoney(rental.historicalReceivableAmount), 0) - toMoney(historicalRentalPayments._sum.amount),
  ))

  return {
    customerId,
    balance: roundMoney(
      openingBalance + (salesByCustomer.get(customerId) || 0) - (salePaymentsByCustomer.get(customerId) || 0) + propertySaleReceivables - propertySalePaymentsTotal + historicalRentalReceivables +
      toMoney(withdrawals._sum?.amount) - customerPayments - effectiveCreditNotes - creditReturns,
    ),
  }
}

export async function reconcileCustomerReceivableBalance(client, scope, customerId) {
  const result = await calculateCustomerReceivableBalance(client, scope, customerId);
  if (!result) return null;

  const customer = await client.customer.update({
    where: { id: customerId },
    data: { balance: result.balance },
  });

  return { customer, ...result };
}

export async function outstandingCustomerSummary(client, scope) {
  const customers = await client.customer.findMany({
    where: { tenantId: scope.tenantId, ...(scope.branchId ? { branchId: scope.branchId } : {}) },
    select: { id: true, openingBalance: true, openingBalanceType: true },
  });
  const balances = await getCustomerReceivableBalanceMap(client, scope, customers);
  const outstanding = [...balances.values()].filter((row) => row.balance > 0);
  return { _sum: { balance: roundMoney(outstanding.reduce((sum, row) => sum + row.balance, 0)) }, _count: outstanding.length };
}
