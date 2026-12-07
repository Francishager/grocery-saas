# Receivables and Payables Workflow Audit

## Objective

Keep the shared customer, supplier, cash-account, and general-ledger foundation while letting each enabled business module create and settle the documents that belong to its operations. Module activity must not be counted twice, and historical subledgers must not be silently migrated or re-posted.

## Current workflow coverage

| Business workflow | Current source record and settlement | Accounting path | Assessment |
| --- | --- | --- | --- |
| Trade sales and customer credit | Sales / credit-sale records and customer payments | Shared receivables journals and customer allocations | Established; preserve as-is. |
| Supplier goods and service purchases | Supplier purchases and supplier payments | Shared payables journals; stock/service lines are distinguished | Established; preserve as-is. |
| Rental bookings | Rental booking, payment, credit note, and outsourced supplier records | Rental-specific AR/AP control accounts; Payables settlement is an explicit alternative | Established module-specific subledger. |
| Property management | Rent charges/payments, plot sales, land purchases, and owner payouts | Property-specific control accounts and posting services | Established module-specific subledger. |
| Fuel station | Fuel credit invoice and supplier delivery | Shared customer receivables and payables mappings plus fuel-specific stock/sales journals | Established specialized workflow; validate supplier invoice links. |
| Procurement network | Matched supplier invoice and buyer payment | Buyer payables and seller receivable/sale posting | Established source-linked workflow. |
| Pharmacy dispensing | Prescription fulfillment creates/links to a sale | Uses the existing sales and receivables workflow | Preserve the sale as the financial source; prescription records are clinical fulfillment, not a second invoice. |
| Restaurant and bar orders | Cash completion/split-bill or a separately selected on-account invoice from a served order | Cash settlement posts to the assigned collector account; on-account invoices use shared customer AR, wallet/credit rules, source-linked sale recognition, and recipe-aware stock deduction | Cash collection still requires the cashier/waiter's assigned active account. On-account invoice is a distinct action and creates no cash movement; the served order is locked, server-priced, and invoiced once. |
| Service businesses and contracts | Completed appointments/work orders or a due contract billing period can create one source-linked invoice | Shared Receivables creates the sale lines, AR balance, wallet/credit applications, and GL posting; customer payments are collected from the customer profile | Contract billing is user-triggered on/after the due date, uses a configured service item with value/discount from the contract, locks and advances its billing period atomically, and prevents duplicate invoice periods. It does not run unattended or auto-charge customers. |
| Clinic encounters | A clinical encounter can create one source-linked invoice using a saved service item | Shared Receivables creates the customer balance and revenue journal; medicine remains billed by Pharmacy/Sales | Available when Clinic Management and Receivables are enabled. Clinical notes/diagnoses are not copied to invoices. Existing encounters are not backfilled into balances. |

## Safe implementation rules

1. A module may create a billable source document, but each source must map to exactly one receivable or payable document and one accounting journal source key.
2. Collecting or paying a document settles its control balance; it must not recognize revenue or expense a second time.
3. Rental, property, and fuel-specific control accounts remain separate where their existing workflows require them. Shared financial statements aggregate journal activity; customer and supplier statements retain document-level source details.
4. Existing records are read-only inputs to this work. Do not backfill, reclassify, or re-post them without a separately previewed and approved migration.
5. New module workflows must be permission-checked on the server, branch-scoped, idempotent, and committed with their source record, cash movement, and journal posting in one database transaction.
6. New businesses can receive automatic account setup. Existing businesses with module activity require review/cutover rather than being treated as blank businesses.

## Implementation sequence

1. Keep the accounting-history safeguard in `tenantAccountingSetupService.js` so module-only businesses are not misclassified as new.
2. Completed appointments, completed service work orders, due service-contract periods, and clinic encounters use the existing receivables endpoint, control account, customer credit/wallet application rules, and shared customer-payment collection flow. No separate module balance or cash receipt is created.
3. Restaurant/bar cash settlement remains wired to the assigned transaction account. A served order can also be invoiced on account through the shared receivables path; source pricing, branch, order state, stock consumption, customer identity, credit exposure, and duplicate submission are checked server-side.
4. Review module-specific payables that are not ordinary supplier purchases (for example, salon commissions and rental supplier obligations) and retain their established expense/accrual distinctions.
5. Production rollout still requires deployment and tenant-level reconciliation; this code change does not run a live migration or change historic orders/contracts.

This audit describes the repository implementation; it does not assert that any production tenant has been reconciled or migrated.
