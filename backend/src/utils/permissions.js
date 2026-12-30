// =====================================================
// SINGLE SOURCE OF TRUTH for all permission keys
// =====================================================
import { SERVICE_PERMISSION_DEFINITIONS, SERVICE_PERMISSION_KEYS, SERVICE_PERMISSION_CATEGORIES, LEGACY_SERVICE_PERMISSION_KEYS } from './servicePermissions.js';
import { sanitizePlatformPermissions } from './platformPermissions.js';
export const SALES_REPORT_PERMISSION_ITEMS = [
  ['salesSummary', 'Sales Summary'],
  ['salesDaily', 'Daily Sales Report'],
  ['salesWeekly', 'Weekly Sales Report'],
  ['salesMonthly', 'Monthly Sales Report'],
  ['salesByProduct', 'Sales by Product'],
  ['salesByCategory', 'Sales by Category'],
  ['salesByCustomer', 'Sales by Customer'],
  ['salesByUser', 'Sales by User/Cashier'],
  ['salesServiceJobs', 'Product & Service Jobs'],
  ['salesByBranch', 'Sales by Branch'],
  ['salesDiscounts', 'Discount Report'],
  ['salesReturns', 'Returns & Refunds Report'],
];
export const SALES_REPORT_PERMISSION_KEYS = SALES_REPORT_PERMISSION_ITEMS.map(([id]) =>
  `canViewReport${id[0].toUpperCase()}${id.slice(1)}`
);
export const LEGACY_REPORT_GROUP_PERMISSION_KEYS = [
  'canViewSalesReport', 'canViewInventoryReport', 'canViewFinancialReport', 'canViewCustomerReport',
  'canViewSupplierReport', 'canViewReceivablesReport', 'canViewPayablesReport', 'canViewPerformanceReport',
  'canViewServiceReport', 'canViewRentalReport', 'canViewFuelStationReport', 'canViewManufacturingReport',
  'canViewAgricultureReport', 'canViewRestaurantReport', 'canViewServiceBusinessReport',
];
const REPORT_GROUPS = [
  ['reports_inventory', 'reports.inventory', [['inventoryStock','Current Stock Report'],['inventoryValuation','Stock Valuation Report'],['inventoryLowStock','Low Stock Report'],['inventoryOutOfStock','Out of Stock Report'],['inventoryStockMovement','Stock Movement Report'],['inventoryStockIn','Stock In Report'],['inventoryAdjustments','Inventory Adjustment Report'],['inventoryExpiry','Expiry Report'],['inventoryDamaged','Damaged/Lost Stock Report'],['inventoryFastMoving','Fast Moving Products'],['inventorySlowMoving','Slow Selling Products'],['inventoryProductLedger','Product Ledger']]],
  ['reports_financial', 'reports.financial', [['financialProfitLoss','Profit & Loss Report'],['financialIncome','Income Report'],['financialExpense','Expense Report'],['financialCashFlow','Cash Flow Report'],['financialTrialBalance','Trial Balance'],['financialBalanceSheet','Balance Sheet'],['financialGeneralLedger','General Ledger'],['financialBankTransactions','Bank Transactions Report'],['financialTax','Tax Report']]],
  ['reports_customers', 'reports.customers', [['customersList','Customer List Report'],['customersSales','Customer Sales Report'],['customersBalance','Customer Balance Report'],['customersReceivables','Customer Receivables Report'],['customersTop','Top Customers Report'],['customersLedger','Customer Ledger'],['customersStatement','Customer Statement'],['customersCreditNotes','Customer Credit Notes Report']]],
  ['reports_suppliers', 'reports.suppliers', [['suppliersList','Supplier List Report'],['suppliersPurchases','Supplier Purchases Report'],['suppliersPayables','Supplier Payables Report'],['suppliersBalance','Supplier Balance Report'],['suppliersStatement','Supplier Statement'],['suppliersDebitNotes','Supplier Debit Notes Report'],['suppliersLedger','Supplier Ledger']]],
  ['reports_receivables', 'reports.customers', [['receivablesOutstanding','Outstanding Invoices'],['receivablesAging','Customer Aging Report'],['receivablesCollection','Collection Report'],['receivablesOverdue','Overdue Accounts Report'],['receivablesCreditNotes','Receivables Credit Notes Report']]],
  ['reports_payables', 'reports.financial', [['payablesOutstanding','Outstanding Bills Report'],['payablesAging','Supplier Aging Report'],['payablesPaymentHistory','Payment History Report'],['payablesOverdue','Overdue Supplier Balances'],['payablesDebitNotes','Payables Debit Notes Report']]],
  ['reports_performance', 'reports.performance', [['performanceBranch','Branch Performance Report'],['performanceProduct','Product Performance Report'],['performanceCategory','Category Performance Report'],['performanceUserActivity','User Activity Report'],['performanceTopProducts','Top Selling Products'],['performanceLeastProducts','Least Selling Products']]],
  ['reports_services', 'reports.services', [['servicesSummary','Service Summary'],['servicesList','Service List'],['servicesSales','Service Sales Report'],['servicesByCategory','Service Sales by Category'],['servicesByBranch','Service Sales by Branch'],['servicesTop','Top Services']]],
  ['reports_rentals', 'reports.rentals', [['rentalsSummary','Rental Summary'],['rentalsList','Rental List Report'],['rentalsByItem','Rental by Item'],['rentalsByCustomer','Rental by Customer'],['rentalsByBranch','Rental by Branch'],['rentalsActive','Active Rentals'],['rentalsOverdue','Overdue Rentals'],['rentalsReturns','Rental Returns Report'],['rentalsDaily','Daily Rental Report'],['rentalsMonthly','Monthly Rental Report']]],
  ['reports_fuel', 'fuel_station.reports', [['fuelSalesSummary','Fuel Sales Summary'],['fuelByPump','Sales by Pump'],['fuelByTank','Tank Stock Report'],['fuelDeliveries','Fuel Deliveries Report'],['fuelShiftSummary','Shift Summary Report'],['fuelLubricantSales','Lubricant Sales Report'],['fuelCarWash','Car Wash Income Report'],['fuelMeterReadings','Meter Readings Report']]],
  ['reports_manufacturing', 'manufacturing.reports', [['mfgProductionSummary','Production Summary'],['mfgByProduct','Production by Product'],['mfgWasteReport','Waste Report'],['mfgCostAnalysis','Production Cost Analysis'],['mfgBOMReport','BOM / Recipe Report']]],
  ['reports_analysis', 'reports', [['executiveSummary','Executive Summary & Insights']]],
  ['reports_hospital', 'clinic_management', [['hospitalSummary','Hospital Operations Summary'],['bedOccupancyByWard','Bed Occupancy by Ward'],['admissionsRegister','Admissions Register'],['wardMovements','Ward Movements & Discharges'],['labOrdersByStatus','Lab Orders by Status'],['labTopTests','Top Laboratory Tests'],['labCriticalResults','Critical Laboratory Results'],['claimsByStatus','Insurance Claims by Status'],['claimsByInsurer','Claims by Insurer'],['allergiesBySeverity','Allergies by Severity'],['topClinicalProblems','Most Common Active Problems']]],
  ['reports_hospitality', ['restaurant.reports', 'bar.reports'], [['hospitalitySalesSummary','Hospitality Sales Summary'],['hospitalityByOrderType','Hospitality Sales by Order Type'],['hospitalityPaymentMethods','Hospitality Payment Methods'],['hospitalityTopItems','Hospitality Top Items'],['hospitalityOrdersByWaiter','Hospitality Orders by Waiter'],['hospitalityWaiterSummary','Hospitality Waiter Summary']]],
];
export const OTHER_REPORT_PERMISSION_ITEMS = REPORT_GROUPS.flatMap(([category, feature, items]) => {
  const features = Array.isArray(feature) ? feature : [feature];
  return items.map(([id, name]) => [id, name, category, features]);
});
export const REPORT_PERMISSION_ITEMS = [
  ...SALES_REPORT_PERMISSION_ITEMS.map(([id, name]) => [id, name, 'reports_sales', 'reports.sales']),
  ...OTHER_REPORT_PERMISSION_ITEMS,
];
export const REPORT_PERMISSION_KEYS = REPORT_PERMISSION_ITEMS.map(([id]) => `canViewReport${id[0].toUpperCase()}${id.slice(1)}`);
export const reportPermissionKey = (id) => `canViewReport${id[0].toUpperCase()}${id.slice(1)}`;
export function userHasReportAccess(id, permissions = [], record = null) {
  const key = reportPermissionKey(id);
  const grants = Array.isArray(permissions) ? permissions : [];
  return grants.includes('*') || grants.includes(key) || record?.[key] === true;
}
export const salesReportPermissionKey = (id) => `canViewReport${id[0].toUpperCase()}${id.slice(1)}`;
export function userHasSalesReportAccess(id, userPermissions = [], permissionRecord = null) {
  const permissions = Array.isArray(userPermissions) ? userPermissions : [];
  if (permissions.includes('*')) return true;
  const granularKey = salesReportPermissionKey(id);
  return permissions.includes(granularKey) || permissionRecord?.[granularKey] === true;
}
const reportPermissionMetadata = Object.fromEntries(REPORT_PERMISSION_ITEMS.map(([id, name]) => [reportPermissionKey(id), {
  name: `View ${name}`, description: `Open only the ${name.toLowerCase()} report.`,
}]));
const PERMISSION_TO_FEATURES = {
  ...Object.fromEntries(REPORT_PERMISSION_ITEMS.map(([id, , , feature]) => [reportPermissionKey(id), Array.isArray(feature) ? feature : [feature]])),
  ...Object.fromEntries(SERVICE_PERMISSION_DEFINITIONS.map(p => [p.id, [p.feature, 'service']])),
  canViewDashboard: [],
  canUseBusinessAI: ['dashboard'],
  canCreateSale: ['sales', 'sales.pos', 'sales.orders'],
  canViewSale: ['sales', 'sales.pos', 'sales.orders'],
  canEditSale: ['sales', 'sales.pos', 'sales.orders'],
  canDeleteSale: ['sales', 'sales.pos', 'sales.orders'],
  canViewQuotation: ['sales.quotes'],
  canCreateQuotation: ['sales.quotes'],
  canEditQuotation: ['sales.quotes'],
  canDeleteQuotation: ['sales.quotes'],
  canSendQuotation: ['sales.quotes'],
  canAcceptQuotation: ['sales.quotes'],
  canDeclineQuotation: ['sales.quotes'],
  canCancelQuotation: ['sales.quotes'],
  canConvertQuotationToSale: ['sales.quotes'],
  canRefundSale: ['sales.returns', 'sales'],
  canGiveDiscount: ['sales.discounts', 'sales'],
  canViewReceipt: ['receipts', 'sales.receipts', 'sales.pos', 'sales'],
  canCreateReceipt: ['receipts', 'sales.receipts', 'sales.pos', 'sales'],
  canPrintReceipt: ['receipts', 'sales.receipts', 'sales.pos', 'sales'],
  canCreateProduct: ['inventory.products', 'inventory'],
  canViewProduct: ['inventory.products', 'inventory'],
  canViewPriceHistory: ['inventory.products', 'inventory'],
  canEditProduct: ['inventory.products', 'inventory'],
  canDeleteProduct: ['inventory.products', 'inventory'],
  canAdjustStock: ['inventory.stock', 'inventory.adjustments', 'inventory'],
  canRecordStockIn: ['inventory.stock', 'inventory'],
  canTransferStock: ['inventory.transfers', 'multi_branch.transfers', 'inventory'],
  canViewStorehouse: ['inventory.storehouse'],
  canManageStorehouses: ['inventory.storehouse'],
  canTransferStorehouseStock: ['inventory.storehouse'],
  canImportInventory: ['inventory.import', 'developer.data_importer', 'inventory'],
  canCreatePurchase: ['purchases', 'suppliers.purchase_orders', 'suppliers'],
  canViewPurchase: ['purchases', 'suppliers.purchase_orders', 'suppliers'],
  canEditPurchase: ['purchases', 'suppliers.purchase_orders', 'suppliers'],
  canDeletePurchase: ['purchases', 'suppliers.purchase_orders', 'suppliers'],
  canCreatePayable: ['payables', 'payables.payments'],
  canViewPayable: ['payables', 'payables.aging', 'payables.payments'],
  canEditPayable: ['payables', 'payables.payments'],
  canDeletePayable: ['payables', 'payables.payments'],
  canCreateExpense: ['expenses'],
  canViewExpense: ['expenses'],
  canEditExpense: ['expenses'],
  canDeleteExpense: ['expenses'],
  canViewStaffTillSheet: ['accounting', 'expenses'],
  canCreateCustomer: ['customers', 'crm'],
  canViewCustomer: ['customers', 'crm'],
  canViewCustomerPhone: ['customers', 'crm'],
  canViewCustomerEmail: ['customers', 'crm'],
  canViewCustomerIdentity: ['customers', 'crm'],
  canViewCustomerAddress: ['customers', 'crm'],
  canViewCustomerBalance: ['customers', 'crm'],
  canViewCustomerCreditLimit: ['customers', 'crm'],
  canManageCustomerCreditLimit: ['customers', 'crm'],
  canCreateCustomerCreditLimit: ['customers', 'crm'],
  canEditCustomerCreditLimit: ['customers', 'crm'],
  canViewCustomerSalesHistory: ['customers', 'crm'],
  canViewCustomerPaymentsHistory: ['customers', 'crm'],
  canViewCustomerReturnsHistory: ['customers', 'crm'],
  canViewCustomerCreditNotesHistory: ['customers', 'crm'],
  canViewCustomerWithdrawalsHistory: ['customers', 'crm'],
  canViewCustomerBusinessActivity: ['customers', 'crm'],
  canViewCustomerNotes: ['customers', 'crm'],
  canViewCustomerWallet: ['customers'],
  canActivateCustomerWallet: ['customers'],
  canDepositCustomerWallet: ['customers'],
  canWithdrawCustomerWallet: ['customers'],
  canRecordCustomerPayment: ['customers', 'crm', 'receivables.payments'],
  canPrintCustomerReceipts: ['customers', 'crm'],
  canEditCustomer: ['customers', 'crm'],
  canDeleteCustomer: ['customers', 'crm'],
  canCreateReceivable: ['receivables', 'receivables.payments'],
  canViewReceivable: ['receivables', 'receivables.aging', 'receivables.payments', 'customers', 'crm'],
  canEditReceivable: ['receivables', 'receivables.payments', 'customers', 'crm'],
  canDeleteReceivable: ['receivables', 'receivables.payments', 'customers', 'crm'],
  canViewReceivableReconciliation: ['receivables'],
  canReviewReceivableReconciliation: ['receivables'],
  canApplyReceivableReconciliation: ['receivables'],
  canCreateSupplier: ['suppliers'],
  canViewSupplier: ['suppliers'],
  canEditSupplier: ['suppliers'],
  canDeleteSupplier: ['suppliers'],
  canViewProcurement: ['procurement.buyer', 'procurement.seller'],
  canFollowMarketplaceSellers: ['procurement.buyer'],
  canManageSupplierNetwork: ['procurement.buyer', 'procurement.seller'],
  canManageMarketplaceCatalogue: ['procurement.seller'],
  canCreateMarketplaceListing: ['procurement.seller'],
  canChangeMarketplacePrice: ['procurement.seller'],
  canCreateMarketplacePromotion: ['procurement.seller'],
  canRunMarketplaceAds: ['procurement.seller'],
  canManageMarketplacePromotions: ['procurement.seller'],
  canCreateProcurementRFQ: ['procurement.buyer'],
  canRespondToProcurementRFQ: ['procurement.seller'],
  canManageProcurementQuotes: ['procurement.buyer', 'procurement.seller'],
  canCreateProcurementOrder: ['procurement.buyer'],
  canApproveProcurementOrder: ['procurement.buyer'],
  canAcknowledgeProcurementOrder: ['procurement.seller'],
  canReceiveProcurementGoods: ['procurement.buyer'],
  canSubmitProcurementInvoice: ['procurement.seller'],
  canReviewProcurementInvoice: ['procurement.buyer'],
  canApproveProcurementPayment: ['procurement.seller'],
  canRecordProcurementPayment: ['procurement.seller'],
  canCreateStaff: [],
  canViewStaff: [],
  canEditStaff: [],
  canDeleteStaff: [],
  canViewHR: ['hr'],
  canViewHREmployeesForAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canCreateHREmployee: ['hr'],
  canEditHREmployee: ['hr'],
  canDeleteHREmployee: ['hr'],
  canManageHRStructure: ['hr'],
  canViewHRContracts: ['hr'],
  canManageHRContracts: ['hr'],
  canViewHRDocuments: ['hr'],
  canManageHRDocuments: ['hr'],
  canViewHRSalaries: ['hr'],
  canManageHRSalaries: ['hr'],
  canViewHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canRecordHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canRecordOwnHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canManageHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canEditHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canDeleteHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canImportHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canConfigureHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canApproveHRAttendance: ['hr', 'hr.attendance', 'attendance_tracking'],
  canViewHRShifts: ['hr', 'hr.attendance', 'shift_management'],
  canManageHRShifts: ['hr', 'hr.attendance', 'shift_management'],
  canAssignHRShifts: ['hr', 'hr.attendance', 'shift_management'],
  canApproveHRShifts: ['hr', 'hr.attendance', 'shift_management'],
  canViewHRLeave: ['hr', 'hr.leave', 'leave_management'],
  canRequestHRLeave: ['hr', 'hr.leave', 'leave_management'],
  canManageHRLeaveTypes: ['hr', 'hr.leave', 'leave_management'],
  canApproveHRLeave: ['hr', 'hr.leave', 'leave_management'],
  canViewHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canCreateHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canApproveHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canPostHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canPayHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canManageHRPayrollSettings: ['hr', 'hr.payroll', 'payroll_processing'],
  canManageHRPayroll: ['hr', 'hr.payroll', 'payroll_processing'],
  canCreateBranch: [],
  canViewBranch: [],
  canEditBranch: [],
  canDeleteBranch: [],
  canViewAuditReport: ['reports', 'reports.audit', 'audit'],
  canExportReport: ['reports'],
  canViewSettings: [],
  canEditSettings: [],
  canPaySubscriptionInvoice: [],
  canViewTax: ['tax', 'settings.taxes', 'settings'],
  canManageTax: ['tax', 'settings.taxes', 'settings'],
  canViewService: ['services', 'inventory.services'],
  canCreateService: ['services', 'inventory.services'],
  canEditService: ['services', 'inventory.services'],
  canDeleteService: ['services', 'inventory.services'],
  canManageServiceCategory: ['services', 'inventory.services', 'inventory.categories'],
  canViewRental: ['rentals', 'inventory.rentals'],
  canCreateRental: ['rentals', 'inventory.rentals'],
  canEditRental: ['rentals', 'inventory.rentals'],
  canDeleteRental: ['rentals', 'inventory.rentals'],
  canProcessRentalReturn: ['rentals', 'inventory.rentals'],
  canCancelRental: ['rentals', 'inventory.rentals'],
  canRecordRentalPayment: ['rentals', 'inventory.rentals'],
  canRefundRentalDeposit: ['rentals', 'inventory.rentals'],
  canRefundRentalAdvance: ['rentals', 'inventory.rentals'],
  canViewRentalCreditNotes: ['rentals', 'inventory.rentals'],
  canCreateRentalCreditNote: ['rentals', 'inventory.rentals'],
  canEditRentalCreditNote: ['rentals', 'inventory.rentals'],
  canRefundRentalCreditNote: ['rentals', 'inventory.rentals'],
  canForfeitRentalDeposit: ['rentals', 'inventory.rentals'],
  canGenerateRentalContract: ['rentals', 'inventory.rentals'],
  canManageRentalSourcing: ['rentals'],
  canRecordRentalSupplierPayment: ['rentals'],
  canViewPlanner: ['planner', 'rentals'],
  canManagePlanner: ['planner', 'rentals'],
  canViewCRM: ['crm', 'rentals'],
  canCreateCRM: ['crm', 'rentals'],
  canEditCRM: ['crm', 'rentals'],
  canDeleteCRM: ['crm', 'rentals'],
  canViewEmailMarketing: ['crm', 'customers.email_marketing'],
  canCreateEmailCampaign: ['crm', 'customers.email_marketing'],
  canEditEmailCampaign: ['crm', 'customers.email_marketing'],
  canDeleteEmailCampaign: ['crm', 'customers.email_marketing'],
  canViewPropertyManagement: ['property_management.landlord', 'property_management.agent'],
  canViewPropertyPortfolio: ['property_management.landlord', 'property_management.agent'],
  canViewPropertyCollections: ['property_management.landlord', 'property_management.agent'],
  canViewPropertyStatements: ['property_management.landlord', 'property_management.agent'],
  canViewTenantPersonalDetails: ['property_management.landlord', 'property_management.agent'],
  canManageTenantPersonalDetails: ['property_management.landlord', 'property_management.agent'],
  canManagePropertyOwners: ['property_management.landlord', 'property_management.agent'],
  canManageProperties: ['property_management.landlord', 'property_management.agent'],
  canManagePropertyUnits: ['property_management.landlord', 'property_management.agent'],
  canCreateTenancies: ['property_management.landlord', 'property_management.agent'],
  canEditTenancies: ['property_management.landlord', 'property_management.agent'],
  canEndTenancies: ['property_management.landlord', 'property_management.agent'],
  canWriteOffRentCharges: ['property_management.landlord', 'property_management.agent'],
  canReactivateTenancies: ['property_management.landlord', 'property_management.agent'],
  canManageTenancies: ['property_management.landlord', 'property_management.agent'],
  canEditRentPeriods: ['property_management.landlord', 'property_management.agent'],
  canRecordRentPayment: ['property_management.landlord', 'property_management.agent'],
  canRecordTenantDeposit: ['property_management.landlord', 'property_management.agent'],
  canRefundTenantDeposit: ['property_management.landlord', 'property_management.agent'],
  canApplyTenantDepositToRent: ['property_management.landlord', 'property_management.agent'],
  canVoidRentPayment: ['property_management.landlord', 'property_management.agent'],
  canManageRentPayment: ['property_management.landlord', 'property_management.agent'],
  canViewRentPaymentPlans: ['property_management.landlord', 'property_management.agent'],
  canManageRentPaymentPlans: ['property_management.landlord', 'property_management.agent'],
  canViewRentPromises: ['property_management.landlord', 'property_management.agent'],
  canManageRentPromises: ['property_management.landlord', 'property_management.agent'],
  canEditRentPromiseNotes: ['property_management.landlord', 'property_management.agent'],
  canAddRentPromiseFollowUps: ['property_management.landlord', 'property_management.agent'],
  canCompleteRentPromiseFollowUps: ['property_management.landlord', 'property_management.agent'],
  canViewTenantNotes: ['property_management.landlord', 'property_management.agent'],
  canManageTenantNotes: ['property_management.landlord', 'property_management.agent'],
  canEditTenantNotes: ['property_management.landlord', 'property_management.agent'],
  canCompleteTenantNotes: ['property_management.landlord', 'property_management.agent'],
  canAddTenantNoteFollowUps: ['property_management.landlord', 'property_management.agent'],
  canViewMaintenanceRequests: ['property_management.landlord', 'property_management.agent'],
  canCreateMaintenanceRequests: ['property_management.landlord', 'property_management.agent'],
  canEditMaintenanceRequests: ['property_management.landlord', 'property_management.agent'],
  canDeleteMaintenanceRequests: ['property_management.landlord', 'property_management.agent'],
  canViewTenancyDocuments: ['property_management.landlord', 'property_management.agent'],
  canUploadTenancyDocuments: ['property_management.landlord', 'property_management.agent'],
  canDeleteTenancyDocuments: ['property_management.landlord', 'property_management.agent'],
  canManageRentLateFees: ['property_management.landlord', 'property_management.agent'],
  canViewPropertyReports: ['property_management.landlord', 'property_management.agent'],
  canRecordOwnerPayout: ['property_management.landlord', 'property_management.agent'],
  canViewPropertySales: ['property_management.agent'],
  canCreatePropertySale: ['property_management.agent'],
  canRecordPropertySalePayment: ['property_management.agent'],
  canVoidPropertySalePayment: ['property_management.agent'],
  canCancelPropertySale: ['property_management.agent'],
  canManagePropertyLandInventory: ['property_management.agent'],
  canViewPropertyLandPurchases: ['property_management.agent'],
  canCreatePropertyLandPurchase: ['property_management.agent'],
  canRecordPropertyLandPurchasePayment: ['property_management.agent'],
  canViewRestaurant: ['restaurant', 'restaurant.orders'],
  canViewClinic: ['clinic_management'],
  canViewClinicPatients: ['clinic_management'],
  canCreateClinicPatients: ['clinic_management'],
  canEditClinicPatients: ['clinic_management'],
  canViewClinicAppointments: ['clinic_management'],
  canCreateClinicAppointments: ['clinic_management'],
  canEditClinicAppointments: ['clinic_management'],
  canViewClinicEncounters: ['clinic_management'],
  canCreateClinicEncounters: ['clinic_management'],
  canEditClinicEncounters: ['clinic_management'],
  canViewClinicPrescriptions: ['clinic_management'],
  canCreateClinicPrescriptions: ['clinic_management'],
  canManageClinicPatients: ['clinic_management'],
  canManageClinicAppointments: ['clinic_management'],
  canManageClinicEncounters: ['clinic_management'],
  canManageClinicPrescriptions: ['clinic_management'],
  canViewClinicReports: ['clinic_management'],
  canViewPharmacy: ['pharmacy_management'],
  canViewPharmacyCatalogue: ['pharmacy_management'],
  canCreatePharmacyCatalogue: ['pharmacy_management'],
  canEditPharmacyCatalogue: ['pharmacy_management'],
  canViewPharmacyBatches: ['pharmacy_management'],
  canCreatePharmacyBatches: ['pharmacy_management'],
  canViewPharmacyPrescriptions: ['pharmacy_management'],
  canViewPharmacyDispenses: ['pharmacy_management'],
  canManagePharmacyCatalogue: ['pharmacy_management'],
  canManagePharmacyBatches: ['pharmacy_management'],
  canDispensePharmacyPrescriptions: ['pharmacy_management'],
  canViewPharmacyReports: ['pharmacy_management'],
  canViewWards: ['clinic_management'],
  canCreateWards: ['clinic_management'],
  canEditWards: ['clinic_management'],
  canViewAdmissions: ['clinic_management'],
  canCreateAdmissions: ['clinic_management'],
  canEditAdmissions: ['clinic_management'],
  canViewLabCatalog: ['clinic_management'],
  canManageLabCatalog: ['clinic_management'],
  canResultLabOrders: ['clinic_management'],
  canViewInsuranceClaims: ['clinic_management'],
  canCreateInsuranceClaims: ['clinic_management'],
  canEditInsuranceClaims: ['clinic_management'],
  canManageClinicalSafety: ['clinic_management'],
  canViewHospitalReports: ['clinic_management'],
  canViewHospitalBilling: ['clinic_management'],
  canCreateHospitalBilling: ['clinic_management'],
  canEditHospitalBilling: ['clinic_management'],
  canViewSchool: ['education_management'],
  canViewSchoolStudents: ['education_management'],
  canCreateSchoolStudents: ['education_management'],
  canEditSchoolStudents: ['education_management'],
  canManageSchoolStudents: ['education_management'],
  canViewSchoolAcademics: ['education_management'],
  canManageSchoolAcademics: ['education_management'],
  canViewSchoolAttendance: ['education_management'],
  canManageSchoolAttendance: ['education_management'],
  canViewSchoolAssessments: ['education_management'],
  canManageSchoolAssessments: ['education_management'],
  canViewSchoolFees: ['education_management'],
  canManageSchoolFees: ['education_management'],
  canViewSchoolReports: ['education_management'],
  canViewSchoolWellness: ['education_management'],
  canCreateSchoolWellness: ['education_management'],
  canEditSchoolWellness: ['education_management'],
  canViewSchoolTransport: ['education_management'],
  canCreateSchoolTransport: ['education_management'],
  canEditSchoolTransport: ['education_management'],
  canDeleteSchoolTransport: ['education_management'],
  canViewSchoolPickups: ['education_management'],
  canCreateSchoolPickups: ['education_management'],
  canEditSchoolPickups: ['education_management'],
  canDeleteSchoolPickups: ['education_management'],
  canViewSchoolParentMessages: ['education_management'],
  canCreateSchoolParentMessages: ['education_management'],
  canViewBarMenu: ['bar', 'restaurant.bar'],
  canCreateBarMenu: ['bar', 'restaurant.bar'],
  canEditBarMenu: ['bar', 'restaurant.bar'],
  canDeleteBarMenu: ['bar', 'restaurant.bar'],
  canViewBarOrders: ['bar', 'restaurant.orders'],
  canCreateBarOrders: ['bar', 'restaurant.orders'],
  canEditBarOrders: ['bar', 'restaurant.orders'],
  canCancelBarOrders: ['bar', 'restaurant.orders'],
  canCollectBarPayments: ['bar', 'restaurant.orders'],
  canViewBarTables: ['bar.tables'],
  canCreateBarTables: ['bar.tables'],
  canEditBarTables: ['bar.tables'],
  canDeleteBarTables: ['bar.tables'],
  canMergeBarTables: ['bar.tables'],
  canViewBarServers: ['bar.waiters'],
  canCreateBarServers: ['bar.waiters'],
  canEditBarServers: ['bar.waiters'],
  canDeleteBarServers: ['bar.waiters'],
  canDeactivateBarServer: ['bar.waiters', 'restaurant.waiters'],
  canReactivateBarServer: ['bar.waiters', 'restaurant.waiters'],
  canViewBarReservations: ['bar.reservations'],
  canCreateBarReservations: ['bar.reservations'],
  canEditBarReservations: ['bar.reservations'],
  canCancelBarReservations: ['bar.reservations'],
  canDeleteBarReservations: ['bar.reservations'],
  canViewBarPromotions: ['bar.happy_hour'],
  canCreateBarPromotions: ['bar.happy_hour'],
  canEditBarPromotions: ['bar.happy_hour'],
  canDeleteBarPromotions: ['bar.happy_hour'],
  canViewBarRecipes: ['bar.recipes'],
  canCreateBarRecipes: ['bar.recipes'],
  canEditBarRecipes: ['bar.recipes'],
  canDeleteBarRecipes: ['bar.recipes'],
  canViewBarCombos: ['bar.combos'],
  canCreateBarCombos: ['bar.combos'],
  canEditBarCombos: ['bar.combos'],
  canDeleteBarCombos: ['bar.combos'],
  canSplitBarBills: ['bar.split_bills'],
  canViewBarDeliveries: ['bar.delivery'],
  canCreateBarDeliveries: ['bar.delivery'],
  canEditBarDeliveries: ['bar.delivery'],
  canViewBarTips: ['bar.tips'],
  canCreateRestaurant: ['restaurant', 'restaurant.orders'],
  canEditRestaurant: ['restaurant', 'restaurant.orders'],
  canDeleteRestaurant: ['restaurant', 'restaurant.orders'],
  canCancelRestaurantOrders: ['restaurant', 'restaurant.orders'],
  canAdjustOrderItems: ['restaurant', 'restaurant.orders', 'bar'],
  canViewBarQueue: ['bar', 'restaurant.bar'],
  canUpdateBarQueue: ['bar', 'restaurant.bar'],
  canViewManufacturing: ['manufacturing', 'manufacturing.production_orders'],
  canCreateManufacturing: ['manufacturing', 'manufacturing.production_orders'],
  canEditManufacturing: ['manufacturing', 'manufacturing.production_orders'],
  canDeleteManufacturing: ['manufacturing', 'manufacturing.production_orders'],
  canViewAgriculture: ['agriculture', 'agriculture.fields'],
  canCreateAgriculture: ['agriculture', 'agriculture.fields'],
  canEditAgriculture: ['agriculture', 'agriculture.fields'],
  canDeleteAgriculture: ['agriculture', 'agriculture.fields'],
  canViewFuelStation: ['fuel_station', 'fuel_station.pumps'],
  canCreateFuelStation: ['fuel_station', 'fuel_station.pumps'],
  canEditFuelStation: ['fuel_station', 'fuel_station.pumps'],
  canDeleteFuelStation: ['fuel_station', 'fuel_station.pumps'],
  canViewServiceBusiness: ['service_business', 'service', 'service.appointments'],
  canCreateServiceBusiness: ['service_business', 'service', 'service.appointments'],
  canEditServiceBusiness: ['service_business', 'service', 'service.appointments'],
  canDeleteServiceBusiness: ['service_business', 'service', 'service.appointments'],
  canViewTeamMessaging: ['communication.team_messaging'],
  canSendTeamMessages: ['communication.team_messaging'],
  canEditCommunication: ['communication'],
  canDeleteCommunication: ['communication'],
  canViewSMS: ['communication.sms'],
  canCreateSMS: ['communication.sms'],
  canEditSMS: ['communication.sms'],
  canCancelSMS: ['communication.sms'],
  canDeleteSMS: ['communication.sms'],
  canSendSMS: ['communication.sms'],
  canViewSMSMessages: ['communication.sms'],
  canViewSMSTemplates: ['communication.sms'],
  canViewSMSCampaigns: ['communication.sms'],
  canViewSMSReports: ['communication.sms'],
  canRetrySMS: ['communication.sms'],
  canLaunchSMSCampaign: ['communication.sms'],
  canCreateSMSTemplate: ['communication.sms'],
  canCreateSMSCampaign: ['communication.sms'],
  canEditSMSTemplate: ['communication.sms'],
  canCancelSMSMessage: ['communication.sms'],
  canCancelSMSCampaign: ['communication.sms'],
  canDeleteSMSTemplate: ['communication.sms'],
  canViewAccounting: ['accounting'],
  canCreateAccounting: ['accounting'],
  canEditAccounting: ['accounting'],
  canViewFinancialServices: ['financial_services'],
  canCreateFinancialProvider: ['financial_services', 'financial_services.providers'],
  canEditFinancialProvider: ['financial_services', 'financial_services.providers'],
  canCreateFinancialServiceRecord: ['financial_services', 'financial_services.transactions'],
  canEditFinancialServiceRecord: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceCustomer: ['financial_services', 'financial_services.customers'],
  canEditFinancialServiceCustomer: ['financial_services', 'financial_services.customers'],
  canCreateFinancialServiceFloat: ['financial_services', 'financial_services.float_accounts'],
  canEditFinancialServiceFloat: ['financial_services', 'financial_services.float_accounts'],
  canCreateFinancialServiceReconciliation: ['financial_services', 'financial_services.reconciliation'],
  canEditFinancialServicesAccounts: ['financial_services', 'financial_services.reports'],
  canViewFinancialServiceRecords: ['financial_services', 'financial_services.transactions'],
  canViewFinancialServiceProviders: ['financial_services', 'financial_services.providers'],
  canViewFinancialServiceCustomers: ['financial_services', 'financial_services.customers'],
  canViewFinancialServiceFloatAccounts: ['financial_services', 'financial_services.float_accounts'],
  canViewFinancialServiceReports: ['financial_services', 'financial_services.reports', 'financial_services.reconciliation', 'financial_services.day_close', 'financial_services.commissions', 'financial_services.statements'],
  canViewFinancialServicesAccounts: ['financial_services', 'financial_services.reports'],
  canCreateFinancialServiceDeposit: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceWithdrawal: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceTransfer: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceBillPayment: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceCommission: ['financial_services', 'financial_services.transactions'],
  canCreateFinancialServiceIncome: ['financial_services', 'financial_services.transactions'],
  canReverseFinancialServiceRecord: ['financial_services', 'financial_services.transactions', 'financial_services.reversals'],
  canPostFinancialServiceRecords: ['financial_services', 'financial_services.reports', 'financial_services.transactions'],
  canCloseFinancialServiceDay: ['financial_services', 'financial_services.day_close'],
  canSettleFinancialServiceCommissions: ['financial_services', 'financial_services.commissions', 'financial_services.settlements'],
  canManageFinancialYearClose: ['accounting'],
  canSignOffFinancialYearClose: ['accounting'],
  canReopenFinancialYearClose: ['accounting'],
  canViewFinancialYearClose: ['accounting'],
  canDeleteAccounting: ['accounting'],
  canReverseAccountingEntry: ['accounting'],
  canPostToProtectedAccounts: ['accounting'],
  canViewChartOfAccounts: ['accounting'],
  canCreateChartOfAccounts: ['accounting'],
  canEditChartOfAccounts: ['accounting'],
  canViewTransactionAccount: ['accounting', 'expenses'],
  canUseAnyTransactionAccount: ['accounting', 'expenses'],
  canUseOtherCashAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments'],
  canUseOwnCashAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canUseOtherStaffCashAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments'],
  canUseSafeAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments'],
  canUseBankAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canUseMobileMoneyAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canUseCardAccount: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canCreateTransactionAccount: ['accounting', 'expenses'],
  canEditTransactionAccount: ['accounting', 'expenses'],
  canDeleteTransactionAccount: ['accounting', 'expenses'],
  canCreateWithdrawal: ['receivables', 'receivables.payments'],
  canUseCash: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canViewPayments: ['jibusales_pay'],
  canCreatePayments: ['jibusales_pay', 'payments.mobile_money', 'payments.cards', 'payments.qr'],
  canRefundPayments: ['jibusales_pay'],
  canManagePaymentAccounts: ['jibusales_pay'],
  canViewPaymentDevices: ['jibusales_pay', 'payments.terminals'],
  canViewPaymentSettlements: ['jibusales_pay', 'payments.settlements'],
  canUseMobileMoney: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canUseBank: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canUseCard: ['sales', 'sales.pos', 'receivables', 'receivables.payments', 'accounting', 'expenses', 'payables', 'payables.payments', 'hr'],
  canCreateStorehouse: ['inventory.storehouse'],
  canEditStorehouse: ['inventory.storehouse'],
  canDeleteStorehouse: ['inventory.storehouse'],
  canReviewProcurementRelationship: ['procurement.buyer', 'procurement.seller'],
  canCreatePaymentAccount: ['jibusales_pay'],
  canEditPaymentAccount: ['jibusales_pay'],
  canCreatePlannerEntry: ['planner', 'rentals'],
  canEditPlannerEntry: ['planner', 'rentals'],
  canDeletePlannerEntry: ['planner', 'rentals'],
  canEditHRPayrollSettings: ['hr', 'hr.payroll', 'payroll_processing'],
  canRecordHROpeningBalance: ['hr', 'hr.payroll', 'payroll_processing'],
  canRecordHRSalary: ['hr'],
  canCreateTax: ['tax', 'settings.taxes', 'settings'],
  canEditTax: ['tax', 'settings.taxes', 'settings'],
  canDeleteTax: ['tax', 'settings.taxes', 'settings'],
  canCreateServiceCategory: ['services', 'inventory.services', 'inventory.categories'],
  canEditServiceCategory: ['services', 'inventory.services', 'inventory.categories'],
  canDeleteServiceCategory: ['services', 'inventory.services', 'inventory.categories'],
  canSourceRentalItems: ['rentals'],
  canCreateRentLateFee: ['property_management.landlord', 'property_management.agent'],
  canEditRentLateFee: ['property_management.landlord', 'property_management.agent'],
  canDeleteRentLateFee: ['property_management.landlord', 'property_management.agent'],
  canCreatePropertyLandInventory: ['property_management.agent'],
  canEditPropertyLandInventory: ['property_management.agent'],
  canCreateRentPromise: ['property_management.landlord', 'property_management.agent'],
  canCreateSchoolAcademics: ['education_management'],
  canEditSchoolAcademics: ['education_management'],
  canDeleteSchoolAcademics: ['education_management'],
  canCreateSchoolAttendance: ['education_management'],
  canEditSchoolAttendance: ['education_management'],
  canCreateSchoolAssessments: ['education_management'],
  canEditSchoolAssessments: ['education_management'],
  canDeleteSchoolAssessments: ['education_management'],
  canCreateSchoolFees: ['education_management'],
  canEditSchoolFees: ['education_management'],
  canDeleteSchoolFees: ['education_management'],
  canCreateFinancialYearClose: ['accounting'],
  canEditStaffPermissions: [],
  canEditWorkingHours: [],
};

const OWNER_CORE_PERMISSIONS = new Set([
  'canViewDashboard',
  'canViewBranch',
  'canCreateBranch',
  'canEditBranch',
  'canDeleteBranch',
  'canViewStaff',
  'canCreateStaff',
  'canEditStaff',
  'canDeleteStaff',
  'canViewSettings',
  'canEditSettings',
]);

// Old grants remain stored for upgrade compatibility, but expand to granular
// actions and are hidden from the permission editor.
export const LEGACY_COMBINED_PERMISSION_GRANTS = {
  canManageClinicPatients: ['canCreateClinicPatients', 'canEditClinicPatients'],
  canManageClinicAppointments: ['canCreateClinicAppointments', 'canEditClinicAppointments'],
  canManageClinicEncounters: ['canCreateClinicEncounters', 'canEditClinicEncounters'],
  canManageClinicPrescriptions: ['canCreateClinicPrescriptions'],
  canManagePharmacyCatalogue: ['canCreatePharmacyCatalogue', 'canEditPharmacyCatalogue'],
  canManagePharmacyBatches: ['canCreatePharmacyBatches'],
  canManageSchoolStudents: ['canCreateSchoolStudents', 'canEditSchoolStudents'],
  canManageSchoolAcademics: ['canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canDeleteSchoolAcademics'],
  canManageSchoolAttendance: ['canCreateSchoolAttendance', 'canEditSchoolAttendance'],
  canManageSchoolAssessments: ['canCreateSchoolAssessments', 'canEditSchoolAssessments', 'canDeleteSchoolAssessments'],
  canManageSchoolFees: ['canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees'],
  canManageStorehouses: ['canCreateStorehouse', 'canEditStorehouse', 'canDeleteStorehouse'],
  canManageMarketplaceCatalogue: ['canCreateMarketplaceListing', 'canChangeMarketplacePrice'],
  canManageSupplierRelationships: ['canReviewProcurementRelationship'],
  canManagePaymentAccounts: ['canCreatePaymentAccount', 'canEditPaymentAccount'],
  canManagePlanner: ['canCreatePlannerEntry', 'canEditPlannerEntry', 'canDeletePlannerEntry'],
  canManageHRPayrollSettings: ['canEditHRPayrollSettings'],
  canManageHROpeningBalances: ['canRecordHROpeningBalance'],
  canManageHRSalaries: ['canRecordHRSalary'],
  canManageTax: ['canCreateTax', 'canEditTax', 'canDeleteTax'],
  canManageServiceCategory: ['canCreateServiceCategory', 'canEditServiceCategory', 'canDeleteServiceCategory'],
  canManageRentalSourcing: ['canSourceRentalItems'],
  canManageRentLateFees: ['canCreateRentLateFee', 'canEditRentLateFee', 'canDeleteRentLateFee'],
  canManagePropertyLandInventory: ['canCreatePropertyLandInventory', 'canEditPropertyLandInventory'],
  canManageTenantNotes: ['canEditTenantNotes', 'canCompleteTenantNotes', 'canAddTenantNoteFollowUps'],
  canManageRentPromises: ['canCreateRentPromise', 'canEditRentPromiseNotes', 'canAddRentPromiseFollowUps', 'canCompleteRentPromiseFollowUps'],
  canManageFinancialYearClose: ['canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose'],
  canViewHospitalReports: ['canViewReportHospitalSummary', 'canViewReportBedOccupancyByWard', 'canViewReportAdmissionsRegister', 'canViewReportWardMovements', 'canViewReportLabOrdersByStatus', 'canViewReportLabTopTests', 'canViewReportLabCriticalResults', 'canViewReportClaimsByStatus', 'canViewReportClaimsByInsurer', 'canViewReportAllergiesBySeverity', 'canViewReportTopClinicalProblems'],
  canManageStaffPermissions: ['canEditStaffPermissions'],
  canManageWorkingHours: ['canEditWorkingHours'],
  canManageCustomerCreditLimit: ['canCreateCustomerCreditLimit', 'canEditCustomerCreditLimit'],
  canEditStaff: ['canEditStaffDetails', 'canEditStaffPermissions', 'canEditWorkingHours'],
  canManageHRStructure: ['canCreateHRStructure', 'canEditHRStructure', 'canDeleteHRStructure'],
  canManageHRContracts: ['canCreateHRContracts', 'canEditHRContracts', 'canTerminateHRContracts'],
  canManageHRDocuments: ['canUploadHRDocuments', 'canEditHRDocuments', 'canDeleteHRDocuments'],
  canManageHRAttendance: ['canRecordHRAttendance', 'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance', 'canConfigureHRAttendance', 'canApproveHRAttendance'],
  canManageHRShifts: ['canCreateHRShifts', 'canEditHRShifts', 'canDeleteHRShifts', 'canAssignHRShifts', 'canApproveHRShifts'],
  canManageHRLeaveTypes: ['canCreateHRLeaveTypes', 'canEditHRLeaveTypes', 'canDeleteHRLeaveTypes', 'canAllocateHRLeave'],
  canManageHRPayroll: ['canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance'],
  canManagePropertyOwners: ['canCreatePropertyOwners', 'canEditPropertyOwners'],
  canManageProperties: ['canCreateProperties', 'canEditProperties'],
  canManagePropertyUnits: ['canCreatePropertyUnits', 'canEditPropertyUnits'],
  canManageTenancies: ['canCreateTenancies', 'canEditTenancies', 'canEndTenancies', 'canReactivateTenancies', 'canWriteOffRentCharges'],
  canManageTenantPersonalDetails: ['canViewTenantPersonalDetails', 'canCreateTenantPersonalDetails', 'canEditTenantPersonalDetails'],
  canManageRentPayment: ['canVoidRentPayment', 'canRefundTenantDeposit'],
  canManageRentPaymentPlans: ['canCreateRentPaymentPlans', 'canCancelRentPaymentPlans'],
  canManageSupplierNetwork: ['canEditMarketplaceSellerProfile', 'canRequestSupplierRelationship', 'canReviewProcurementRelationship'],
  canManageMarketplacePromotions: ['canPauseMarketplaceCampaign', 'canResumeMarketplaceCampaign', 'canCancelMarketplaceCampaign'],
  canManageProcurementQuotes: ['canSelectProcurementQuote'],
  canReviewProcurementInvoice: ['canViewProcurementInvoice', 'canApproveProcurementInvoice', 'canRejectProcurementInvoice'],
  canUseAnyTransactionAccount: ['canUseOwnCashAccount', 'canUseSafeAccount', 'canUseBankAccount', 'canUseMobileMoneyAccount', 'canUseCardAccount'],
  canUseOtherCashAccount: ['canUseOtherStaffCashAccount'],
  canManageSalonPackages: ['canViewSalonPackages', 'canCreateSalonPackages', 'canEditSalonPackages', 'canRecordSalonPackagePurchase', 'canCancelSalonPackagePurchase'],
  // SMS orchestrator — legacy combined grants expand to granular keys
  canViewSMS: ['canViewSMSMessages', 'canViewSMSTemplates', 'canViewSMSCampaigns', 'canViewSMSReports'],
  canCreateSMS: ['canCreateSMSTemplate', 'canCreateSMSCampaign'],
  canEditSMS: ['canEditSMSTemplate'],
  canCancelSMS: ['canCancelSMSMessage', 'canCancelSMSCampaign'],
  canDeleteSMS: ['canDeleteSMSTemplate'],
  // Server lifecycle — "delete" was replaced by deactivate/reactivate; old
  // delete grants expand so existing staff keep the ability.
  canDeleteBarServers: ['canDeactivateBarServer'],
  // Financial Services — legacy combined grants expand to granular keys
  canViewFinancialServices: ['canViewFinancialServiceRecords', 'canViewFinancialServiceProviders', 'canViewFinancialServiceCustomers', 'canViewFinancialServiceFloatAccounts', 'canViewFinancialServiceReports', 'canViewFinancialServicesAccounts'],
  canCreateFinancialServiceRecord: ['canCreateFinancialServiceDeposit', 'canCreateFinancialServiceWithdrawal', 'canCreateFinancialServiceTransfer', 'canCreateFinancialServiceBillPayment', 'canCreateFinancialServiceCommission', 'canCreateFinancialServiceIncome'],
};
export const LEGACY_COMBINED_PERMISSION_KEYS = Object.keys(LEGACY_COMBINED_PERMISSION_GRANTS);
for (const [legacyKey, granularKeys] of Object.entries(LEGACY_COMBINED_PERMISSION_GRANTS)) {
  const features = PERMISSION_TO_FEATURES[legacyKey];
  if (features) for (const key of granularKeys) PERMISSION_TO_FEATURES[key] ||= features;
}

export const ALL_PERMISSION_KEYS = [
  "canViewDashboard",
  "canUseBusinessAI",
  // Sales
  "canCreateSale", "canViewSale", "canEditSale", "canDeleteSale", "canRefundSale",
  "canViewQuotation", "canCreateQuotation", "canEditQuotation", "canDeleteQuotation", "canSendQuotation", "canAcceptQuotation", "canDeclineQuotation", "canCancelQuotation", "canConvertQuotationToSale",
  // Inventory
  "canCreateProduct", "canViewProduct", "canViewPriceHistory", "canEditProduct", "canDeleteProduct", "canAdjustStock", "canRecordStockIn", "canTransferStock", "canViewStorehouse", "canManageStorehouses", "canCreateStorehouse", "canEditStorehouse", "canDeleteStorehouse", "canTransferStorehouseStock",
  // Purchases / Payables
  "canCreatePurchase", "canViewPurchase", "canEditPurchase", "canDeletePurchase",
  "canCreatePayable", "canViewPayable", "canEditPayable", "canDeletePayable",
  // Expenses
  "canCreateExpense", "canViewExpense", "canEditExpense", "canDeleteExpense", "canViewStaffTillSheet",
  // Customers / Receivables
  "canCreateCustomer", "canViewCustomer", "canEditCustomer", "canDeleteCustomer",
  "canViewCustomerPhone", "canViewCustomerEmail", "canViewCustomerIdentity", "canViewCustomerAddress", "canViewCustomerBalance",
  "canViewCustomerCreditLimit", "canManageCustomerCreditLimit", "canCreateCustomerCreditLimit", "canEditCustomerCreditLimit",
  "canViewCustomerSalesHistory", "canViewCustomerPaymentsHistory", "canViewCustomerReturnsHistory",
  "canViewCustomerCreditNotesHistory", "canViewCustomerWithdrawalsHistory", "canViewCustomerBusinessActivity",
  "canViewCustomerNotes", "canRecordCustomerPayment", "canPrintCustomerReceipts",
  "canViewCustomerWallet", "canActivateCustomerWallet", "canDepositCustomerWallet", "canWithdrawCustomerWallet",
  "canCreateReceivable", "canViewReceivable", "canEditReceivable", "canDeleteReceivable",
  "canViewReceivableReconciliation", "canReviewReceivableReconciliation", "canApplyReceivableReconciliation",
  // Suppliers
  "canCreateSupplier", "canViewSupplier", "canEditSupplier", "canDeleteSupplier",
  "canViewProcurement", "canFollowMarketplaceSellers", "canManageSupplierNetwork", "canEditMarketplaceSellerProfile", "canRequestSupplierRelationship", "canManageSupplierRelationships", "canReviewProcurementRelationship", "canManageMarketplaceCatalogue",
  "canCreateMarketplaceListing", "canChangeMarketplacePrice",
  "canCreateMarketplacePromotion", "canRunMarketplaceAds", "canManageMarketplacePromotions", "canPauseMarketplaceCampaign", "canResumeMarketplaceCampaign", "canCancelMarketplaceCampaign",
  "canCreateProcurementRFQ", "canRespondToProcurementRFQ", "canManageProcurementQuotes", "canSelectProcurementQuote",
  "canCreateProcurementOrder", "canApproveProcurementOrder", "canAcknowledgeProcurementOrder",
  "canReceiveProcurementGoods", "canSubmitProcurementInvoice", "canReviewProcurementInvoice", "canViewProcurementInvoice", "canApproveProcurementInvoice", "canRejectProcurementInvoice", "canApproveProcurementPayment", "canRecordProcurementPayment",
  // Staff
  "canCreateStaff", "canViewStaff", "canEditStaff", "canDeleteStaff", "canEditStaffDetails", "canManageStaffPermissions", "canEditStaffPermissions", "canManageWorkingHours", "canEditWorkingHours",
  // HR Management
  "canViewHR", "canViewHREmployeesForAttendance", "canCreateHREmployee", "canEditHREmployee", "canDeleteHREmployee",
  "canManageHRStructure", "canCreateHRStructure", "canEditHRStructure", "canDeleteHRStructure", "canViewHRContracts", "canManageHRContracts", "canCreateHRContracts", "canEditHRContracts", "canTerminateHRContracts",
  "canViewHRDocuments", "canManageHRDocuments", "canUploadHRDocuments", "canEditHRDocuments", "canDeleteHRDocuments", "canViewHRSalaries", "canManageHRSalaries", "canRecordHRSalary",
  "canViewHRAttendance", "canRecordHRAttendance", "canRecordOwnHRAttendance", "canManageHRAttendance",
  "canEditHRAttendance", "canDeleteHRAttendance", "canImportHRAttendance",
  "canConfigureHRAttendance", "canApproveHRAttendance",
  "canViewHRShifts", "canManageHRShifts", "canCreateHRShifts", "canEditHRShifts", "canDeleteHRShifts", "canAssignHRShifts", "canApproveHRShifts",
  "canViewHRLeave", "canRequestHRLeave", "canManageHRLeaveTypes", "canCreateHRLeaveTypes", "canEditHRLeaveTypes", "canDeleteHRLeaveTypes", "canAllocateHRLeave", "canApproveHRLeave",
  "canViewHRPayroll", "canCreateHRPayroll", "canApproveHRPayroll",
  "canPostHRPayroll", "canPayHRPayroll", "canManageHRPayrollSettings", "canEditHRPayrollSettings",
  "canManageHRPayroll", "canManageHROpeningBalances", "canRecordHROpeningBalance",
  // Branches
  "canCreateBranch", "canViewBranch", "canEditBranch", "canDeleteBranch",
  // Reports
  "canViewAuditReport", "canExportReport",
  ...REPORT_PERMISSION_KEYS,
  // Settings
  "canViewSettings", "canEditSettings",
  "canPaySubscriptionInvoice",
  // Receipts
  "canViewReceipt", "canCreateReceipt", "canPrintReceipt",
  // Discounts
  "canGiveDiscount",
  // Tax
  "canViewTax", "canManageTax", "canCreateTax", "canEditTax", "canDeleteTax",
  // Services (inventory service items)
  "canViewService", "canCreateService", "canEditService", "canDeleteService",
  "canManageServiceCategory", "canCreateServiceCategory", "canEditServiceCategory", "canDeleteServiceCategory",
  // Rentals
  "canViewRental", "canCreateRental", "canEditRental", "canDeleteRental",
  "canProcessRentalReturn", "canCancelRental", "canRecordRentalPayment", "canRefundRentalDeposit", "canRefundRentalAdvance", "canViewRentalCreditNotes", "canCreateRentalCreditNote", "canEditRentalCreditNote", "canRefundRentalCreditNote", "canForfeitRentalDeposit", "canGenerateRentalContract", "canManageRentalSourcing", "canSourceRentalItems", "canRecordRentalSupplierPayment",
  "canViewPlanner", "canManagePlanner", "canCreatePlannerEntry", "canEditPlannerEntry", "canDeletePlannerEntry", "canViewCRM", "canCreateCRM", "canEditCRM", "canDeleteCRM",
  "canViewEmailMarketing", "canCreateEmailCampaign", "canEditEmailCampaign", "canDeleteEmailCampaign",
  "canViewPropertyManagement", "canViewPropertyPortfolio", "canViewPropertyCollections", "canViewPropertyStatements", "canViewTenantPersonalDetails", "canManageTenantPersonalDetails", "canCreateTenantPersonalDetails", "canEditTenantPersonalDetails",
  "canManagePropertyOwners", "canManageProperties", "canManagePropertyUnits", "canCreatePropertyOwners", "canEditPropertyOwners", "canCreateProperties", "canEditProperties", "canCreatePropertyUnits", "canEditPropertyUnits",
  "canCreateTenancies", "canEditTenancies", "canEndTenancies", "canReactivateTenancies", "canManageTenancies", "canEditRentPeriods", "canWriteOffRentCharges", "canRecordRentPayment", "canRecordTenantDeposit",
  "canRefundTenantDeposit", "canApplyTenantDepositToRent", "canVoidRentPayment", "canManageRentPayment", "canViewRentPaymentPlans", "canManageRentPaymentPlans", "canCreateRentPaymentPlans", "canCancelRentPaymentPlans", "canViewRentPromises", "canManageRentPromises", "canCreateRentPromise", "canEditRentPromiseNotes", "canAddRentPromiseFollowUps", "canCompleteRentPromiseFollowUps", "canViewTenantNotes", "canManageTenantNotes", "canEditTenantNotes", "canCompleteTenantNotes", "canAddTenantNoteFollowUps", "canViewMaintenanceRequests", "canCreateMaintenanceRequests", "canEditMaintenanceRequests", "canDeleteMaintenanceRequests", "canViewTenancyDocuments", "canUploadTenancyDocuments", "canDeleteTenancyDocuments", "canManageRentLateFees", "canCreateRentLateFee", "canEditRentLateFee", "canDeleteRentLateFee",
  "canViewPropertyReports", "canRecordOwnerPayout", "canViewPropertySales", "canCreatePropertySale",
  "canRecordPropertySalePayment", "canVoidPropertySalePayment", "canCancelPropertySale", "canManagePropertyLandInventory", "canCreatePropertyLandInventory", "canEditPropertyLandInventory",
  "canViewPropertyLandPurchases", "canCreatePropertyLandPurchase", "canRecordPropertyLandPurchasePayment",
  // Restaurant & Bar
  "canViewRestaurant", "canCreateRestaurant", "canEditRestaurant", "canDeleteRestaurant", "canCancelRestaurantOrders", "canAdjustOrderItems", "canViewBarMenu", "canCreateBarMenu", "canEditBarMenu", "canDeleteBarMenu", "canViewBarOrders", "canCreateBarOrders", "canEditBarOrders", "canCancelBarOrders", "canCollectBarPayments", "canViewBarQueue", "canUpdateBarQueue",
  "canViewBarTables", "canCreateBarTables", "canEditBarTables", "canDeleteBarTables", "canMergeBarTables",
  "canViewBarServers", "canCreateBarServers", "canEditBarServers", "canDeleteBarServers",
  "canDeactivateBarServer", "canReactivateBarServer",
  "canViewBarReservations", "canCreateBarReservations", "canEditBarReservations", "canCancelBarReservations", "canDeleteBarReservations",
  "canViewBarPromotions", "canCreateBarPromotions", "canEditBarPromotions", "canDeleteBarPromotions",
  "canViewBarRecipes", "canCreateBarRecipes", "canEditBarRecipes", "canDeleteBarRecipes",
  "canViewBarCombos", "canCreateBarCombos", "canEditBarCombos", "canDeleteBarCombos", "canSplitBarBills",
  "canViewBarDeliveries", "canCreateBarDeliveries", "canEditBarDeliveries", "canViewBarTips",
  // Clinic Management
  "canViewClinic", "canViewClinicPatients", "canCreateClinicPatients", "canEditClinicPatients", "canViewClinicAppointments", "canCreateClinicAppointments", "canEditClinicAppointments", "canViewClinicEncounters", "canCreateClinicEncounters", "canEditClinicEncounters", "canViewClinicPrescriptions", "canCreateClinicPrescriptions", "canManageClinicPatients", "canManageClinicAppointments", "canManageClinicEncounters", "canManageClinicPrescriptions", "canViewClinicReports",
  // Pharmacy Management
  "canViewPharmacy", "canViewPharmacyCatalogue", "canCreatePharmacyCatalogue", "canEditPharmacyCatalogue", "canViewPharmacyBatches", "canCreatePharmacyBatches", "canViewPharmacyPrescriptions", "canViewPharmacyDispenses", "canManagePharmacyCatalogue", "canManagePharmacyBatches", "canDispensePharmacyPrescriptions", "canViewPharmacyReports",
  // Hospital — wards, structured lab, insurance claims, clinical safety
  "canViewWards", "canCreateWards", "canEditWards", "canViewAdmissions", "canCreateAdmissions", "canEditAdmissions",
  "canViewLabCatalog", "canManageLabCatalog", "canResultLabOrders",
  "canViewInsuranceClaims", "canCreateInsuranceClaims", "canEditInsuranceClaims",
  "canManageClinicalSafety", "canViewHospitalReports",
  "canViewHospitalBilling", "canCreateHospitalBilling", "canEditHospitalBilling",
  // Education Institute (School)
  "canViewSchool", "canViewSchoolStudents", "canCreateSchoolStudents", "canEditSchoolStudents", "canManageSchoolStudents", "canViewSchoolAcademics", "canManageSchoolAcademics", "canCreateSchoolAcademics", "canEditSchoolAcademics", "canDeleteSchoolAcademics", "canViewSchoolAttendance", "canManageSchoolAttendance", "canCreateSchoolAttendance", "canEditSchoolAttendance", "canViewSchoolAssessments", "canManageSchoolAssessments", "canCreateSchoolAssessments", "canEditSchoolAssessments", "canDeleteSchoolAssessments", "canViewSchoolFees", "canManageSchoolFees", "canCreateSchoolFees", "canEditSchoolFees", "canDeleteSchoolFees", "canViewSchoolReports",
  "canViewSchoolWellness", "canCreateSchoolWellness", "canEditSchoolWellness", "canViewSchoolTransport", "canCreateSchoolTransport", "canEditSchoolTransport", "canDeleteSchoolTransport", "canViewSchoolPickups", "canCreateSchoolPickups", "canEditSchoolPickups", "canDeleteSchoolPickups", "canViewSchoolParentMessages", "canCreateSchoolParentMessages",
  // Fuel Station
  "canViewFuelStation", "canCreateFuelStation", "canEditFuelStation", "canDeleteFuelStation",
  // Manufacturing
  "canViewManufacturing", "canCreateManufacturing", "canEditManufacturing", "canDeleteManufacturing",
  // Agriculture
  "canViewAgriculture", "canCreateAgriculture", "canEditAgriculture", "canDeleteAgriculture",
  // Service Business (appointments, work orders, contracts)
  ...SERVICE_PERMISSION_KEYS,
  // Communication and team messaging
  "canViewCommunication", "canCreateCommunication", "canEditCommunication", "canDeleteCommunication",
  "canViewTeamMessaging", "canSendTeamMessages",
  // SMS orchestrator
  "canViewSMS", "canSendSMS", "canCreateSMS", "canEditSMS", "canCancelSMS", "canDeleteSMS",
  "canViewSMSMessages", "canViewSMSTemplates", "canViewSMSCampaigns", "canViewSMSReports", "canRetrySMS", "canLaunchSMSCampaign", "canCreateSMSTemplate", "canCreateSMSCampaign", "canEditSMSTemplate", "canCancelSMSMessage", "canCancelSMSCampaign", "canDeleteSMSTemplate",
  // Accounting
  "canViewAccounting", "canCreateAccounting", "canEditAccounting", "canViewFinancialYearClose", "canManageFinancialYearClose", "canCreateFinancialYearClose", "canSignOffFinancialYearClose", "canReopenFinancialYearClose", "canDeleteAccounting", "canReverseAccountingEntry", "canPostToProtectedAccounts", "canViewChartOfAccounts", "canCreateChartOfAccounts", "canEditChartOfAccounts",
  // Financial Services (agent banking / mobile money)
  "canViewFinancialServices", "canCreateFinancialProvider", "canEditFinancialProvider", "canCreateFinancialServiceRecord", "canEditFinancialServiceRecord", "canCreateFinancialServiceCustomer", "canEditFinancialServiceCustomer", "canCreateFinancialServiceFloat", "canEditFinancialServiceFloat", "canCreateFinancialServiceReconciliation", "canEditFinancialServicesAccounts",
  "canViewFinancialServiceRecords", "canViewFinancialServiceProviders", "canViewFinancialServiceCustomers", "canViewFinancialServiceFloatAccounts", "canViewFinancialServiceReports", "canViewFinancialServicesAccounts", "canCreateFinancialServiceDeposit", "canCreateFinancialServiceWithdrawal", "canCreateFinancialServiceTransfer", "canCreateFinancialServiceBillPayment", "canCreateFinancialServiceCommission", "canCreateFinancialServiceIncome", "canReverseFinancialServiceRecord", "canPostFinancialServiceRecords", "canCloseFinancialServiceDay", "canSettleFinancialServiceCommissions",
  // Transaction Accounts & Cash Movements
  "canViewTransactionAccount", "canUseAnyTransactionAccount", "canUseOtherCashAccount", "canUseOwnCashAccount", "canUseOtherStaffCashAccount",
  "canUseSafeAccount", "canUseBankAccount", "canUseMobileMoneyAccount", "canUseCardAccount",
  "canCreateTransactionAccount", "canEditTransactionAccount", "canDeleteTransactionAccount", "canCreateWithdrawal",
  // Payment Methods (for spending — expenses, payables)
  "canUseCash", "canUseMobileMoney", "canUseBank", "canUseCard",
  // JibuSales Pay — customer payment acceptance
  "canViewPayments", "canCreatePayments", "canRefundPayments",
  "canManagePaymentAccounts", "canCreatePaymentAccount", "canEditPaymentAccount", "canViewPaymentDevices", "canViewPaymentSettlements",
  // Data Import
  "canImportInventory",
].filter((key) => !LEGACY_REPORT_GROUP_PERMISSION_KEYS.includes(key));

export const PERMISSION_CATEGORIES = [
  { id: 'dashboard', name: 'Dashboard' },
  { id: 'sales', name: 'Sales' },
  { id: 'inventory', name: 'Inventory' },
  { id: 'purchases', name: 'Purchases' },
  { id: 'payables', name: 'Payables' },
  { id: 'expenses', name: 'Expenses' },
  { id: 'customers', name: 'Customers & Receivables' },
  { id: 'suppliers', name: 'Suppliers' },
  { id: 'procurement', name: 'Procurement Network' },
  { id: 'staff', name: 'Staff Access' },
  { id: 'hr', name: 'HR Dashboard' },
  { id: 'hr_employees', name: 'HR Employees' },
  { id: 'hr_structure', name: 'HR Departments & Positions' },
  { id: 'hr_contracts', name: 'HR Contracts' },
  { id: 'hr_documents', name: 'HR Documents' },
  { id: 'hr_salaries', name: 'HR Salaries & Wages' },
  { id: 'hr_attendance', name: 'HR Attendance' },
  { id: 'hr_shifts', name: 'HR Shifts' },
  { id: 'hr_leave', name: 'HR Leave' },
  { id: 'hr_payroll', name: 'HR Payroll & Accounting' },
  { id: 'branches', name: 'Branches' },
  { id: 'reports', name: 'Reports' },
  { id: 'reports_sales', name: 'Sales Report Access' },
  { id: 'bar_menu', name: 'Bar Menu' },
  { id: 'bar_orders', name: 'Bar Orders' },
  { id: 'bar_tables', name: 'Bar Tables' },
  { id: 'bar_servers', name: 'Bar Servers' },
  { id: 'bar_reservations', name: 'Bar Reservations' },
  { id: 'bar_promotions', name: 'Bar Promotions' },
  { id: 'bar_recipes', name: 'Bar Recipes' },
  { id: 'bar_combos', name: 'Bar Deals & Bundles' },
  { id: 'bar_deliveries', name: 'Bar Deliveries' },
  { id: 'bar_tips', name: 'Bar Tips' },
  { id: 'clinic_patients', name: 'Clinic Patients' },
  { id: 'clinic_appointments', name: 'Clinic Appointments' },
  { id: 'clinic_encounters', name: 'Clinic Encounters' },
  { id: 'clinic_prescriptions', name: 'Clinic Prescriptions' },
  { id: 'clinic_wards', name: 'Clinic Wards & Admissions' },
  { id: 'lab_catalog', name: 'Laboratory Catalog' },
  { id: 'clinic_claims', name: 'Insurance Claims' },
  { id: 'clinical_safety', name: 'Clinical Safety' },
  { id: 'hospital_billing', name: 'Hospital Billing' },
  { id: 'pharmacy_catalogue', name: 'Pharmacy Catalogue' },
  { id: 'pharmacy_batches', name: 'Pharmacy Batches & Expiry' },
  { id: 'school_students', name: 'School Students & Guardians' },
  { id: 'school_attendance', name: 'School Attendance' },
  { id: 'school_academics', name: 'School Academic Structure' },
  { id: 'school_assessments', name: 'School Assessments & Grades' },
  { id: 'school_fees', name: 'School Fees' },
  ...REPORT_GROUPS.map(([id]) => ({ id, name: id.replace('reports_', '').replace(/^./, c => c.toUpperCase()) + ' Report Access' })),
  { id: 'settings', name: 'Settings' },
  { id: 'subscription_billing', name: 'Subscription & Billing' },
  { id: 'receipts', name: 'Receipts' },
  { id: 'tax', name: 'Tax' },
  { id: 'services', name: 'Services' },
  { id: 'rentals', name: 'Rentals' },
  { id: 'email_marketing', name: 'Email Marketing' },
  { id: 'restaurant', name: 'Restaurant & Bar' },
  { id: 'clinic_management', name: 'Clinic Management' },
  { id: 'pharmacy_management', name: 'Pharmacy Management' },
  { id: 'education_management', name: 'Education Institute' },
  { id: 'bar_operations', name: 'Bar Operations' },
  { id: 'fuel_station', name: 'Fuel Station' },
  { id: 'manufacturing', name: 'Manufacturing' },
  { id: 'agriculture', name: 'Agriculture' },
  ...SERVICE_PERMISSION_CATEGORIES,
  { id: 'communication', name: 'Communication' },
  { id: 'team_messaging', name: 'Team Messaging' },
  { id: 'accounting', name: 'Accounting' },
  { id: 'financial_services', name: 'Financial Services' },
  { id: 'transactions', name: 'Transaction Accounts & Cash Movements' },
  { id: 'payment_methods', name: 'Payment Methods' },
  { id: 'jibusales_pay', name: 'JibuSales Pay' },
];

const PERMISSION_DETAIL_OVERRIDES = {
  ...reportPermissionMetadata,
  ...Object.fromEntries(SERVICE_PERMISSION_DEFINITIONS.map(p => [p.id, p])),
  ...Object.fromEntries(Object.entries({
    canEditStaffDetails: 'Edit staff profiles and assignments', canManageStaffPermissions: 'Assign staff permissions (legacy permission)', canEditStaffPermissions: 'Assign staff permissions', canManageWorkingHours: 'Manage business working hours (legacy permission)', canEditWorkingHours: 'Edit business working hours',
    canCreateHRStructure: 'Create HR departments, positions, units, and teams', canEditHRStructure: 'Edit HR departments, positions, units, and teams', canDeleteHRStructure: 'Deactivate HR departments, positions, units, and teams',
    canCreateHRContracts: 'Create employee contracts', canEditHRContracts: 'Edit employee contracts', canTerminateHRContracts: 'Terminate employee contracts',
    canUploadHRDocuments: 'Upload employee documents', canEditHRDocuments: 'Replace or edit employee documents', canDeleteHRDocuments: 'Delete employee documents',
    canCreateHRShifts: 'Create shift templates', canEditHRShifts: 'Edit shift templates', canDeleteHRShifts: 'Delete shift templates', canAllocateHRLeave: 'Allocate employee leave balances', canManageHROpeningBalances: 'Record employee opening balances (legacy permission)', canRecordHROpeningBalance: 'Record employee opening balances', canRecordHRSalary: 'Record employee salary changes', canEditHRPayrollSettings: 'Edit HR payroll accounting setup', canRecordStockIn: 'Record stock received into inventory',
    canCreatePropertyOwners: 'Create property owners', canEditPropertyOwners: 'Edit property owners', canCreateProperties: 'Create properties', canEditProperties: 'Edit properties', canCreatePropertyUnits: 'Create rental units', canEditPropertyUnits: 'Edit rental units',
    canCreateTenantPersonalDetails: 'Record tenant household details', canEditTenantPersonalDetails: 'Edit tenant household details', canCreateRentPaymentPlans: 'Create rent payment plans', canCancelRentPaymentPlans: 'Cancel rent payment plans',
    canEditMarketplaceSellerProfile: 'Edit marketplace seller profile', canRequestSupplierRelationship: 'Request supplier relationships', canManageSupplierRelationships: 'Approve, reject, and suspend supplier relationships (legacy permission)', canReviewProcurementRelationship: 'Approve, reject, and suspend supplier relationships',
    canPauseMarketplaceCampaign: 'Pause marketplace campaigns', canResumeMarketplaceCampaign: 'Resume marketplace campaigns', canCancelMarketplaceCampaign: 'Cancel marketplace campaigns', canSelectProcurementQuote: 'Select a supplier quote',
    canViewProcurementInvoice: 'View supplier invoices for matching', canApproveProcurementInvoice: 'Approve supplier invoices and create payables', canRejectProcurementInvoice: 'Reject supplier invoices',
    canViewClinicPatients: 'View clinic patient demographics and medical record numbers', canCreateClinicPatients: 'Register new clinic patients', canEditClinicPatients: 'Edit clinic patient profiles',
    canViewClinicAppointments: 'View clinic appointments', canCreateClinicAppointments: 'Schedule clinic appointments', canEditClinicAppointments: 'Update appointment status and details',
    canViewClinicEncounters: 'View clinical encounters and notes', canCreateClinicEncounters: 'Record clinical encounters and treatment notes', canEditClinicEncounters: 'Edit clinical encounters, vitals and follow-up dates',
    canViewClinicPrescriptions: 'View clinic prescriptions', canCreateClinicPrescriptions: 'Create clinic prescriptions',
    canManageClinicPatients: 'Register and update clinic patient profiles (legacy permission)', canManageClinicAppointments: 'Schedule and update clinic appointments (legacy permission)',
    canManageClinicEncounters: 'Create clinical encounters and treatment notes (legacy permission)', canManageClinicPrescriptions: 'Create clinic prescriptions (legacy permission)',
    canViewClinicReports: 'View clinic operational reports',
    canViewHospitalReports: 'View hospital, ward, laboratory, insurance claim and clinical safety reports',
    canViewPharmacyCatalogue: 'View medicines in the shared inventory catalogue', canCreatePharmacyCatalogue: 'Link an inventory product as a pharmacy medicine', canEditPharmacyCatalogue: 'Edit pharmacy medicine details', canManagePharmacyCatalogue: 'Maintain pharmacy catalogue links to inventory products (legacy permission)',
    canViewPharmacyBatches: 'View medicine batch and expiry details', canCreatePharmacyBatches: 'Allocate received inventory to a medicine batch', canManagePharmacyBatches: 'Allocate existing inventory quantities to medicine batches (legacy permission)',
    canViewPharmacyPrescriptions: 'View prescriptions in the pharmacy queue', canViewPharmacyDispenses: 'View completed pharmacy dispensing records',
    canDispensePharmacyPrescriptions: 'Verify and dispense a prescription against a completed sale', canViewPharmacyReports: 'View pharmacy operational reports',
    canViewWards: 'View hospital wards, beds and occupancy', canCreateWards: 'Create hospital wards', canEditWards: 'Edit wards, beds and bed status',
    canViewAdmissions: 'View inpatient admissions and bed assignments', canCreateAdmissions: 'Admit patients to a ward bed', canEditAdmissions: 'Transfer admitted patients between beds and discharge them',
    canViewLabCatalog: 'View the laboratory test catalog and reference ranges', canManageLabCatalog: 'Add and edit laboratory tests, specimens and reference ranges', canResultLabOrders: 'Enter structured laboratory results and flag critical values',
    canViewInsuranceClaims: 'View patient insurance claims and their status', canCreateInsuranceClaims: 'Create insurance claims for patient encounters', canEditInsuranceClaims: 'Submit, update and settle insurance claims',
    canManageClinicalSafety: 'Manage patient allergies, problem lists, vitals and safety rules',
    canViewHospitalBilling: 'View hospital billing rules and patient charges', canCreateHospitalBilling: 'Add manual charges to patient bills', canEditHospitalBilling: 'Edit billing rules, waive charges and link invoices',
    canViewSchool: 'View the education institute dashboard',
    canViewSchoolStudents: 'View students, guardians and fee balances', canCreateSchoolStudents: 'Register new students and link guardians', canEditSchoolStudents: 'Edit student profiles and guardian links', canManageSchoolStudents: 'Manage student records (legacy permission)',
    canViewSchoolAcademics: 'View academic years, terms, classes and subjects', canManageSchoolAcademics: 'Manage academic structure (legacy permission)', canCreateSchoolAcademics: 'Create academic years, terms, classes and subjects', canEditSchoolAcademics: 'Edit academic years, terms, classes and subjects', canDeleteSchoolAcademics: 'Delete academic years, terms, classes and subjects',
    canViewSchoolAttendance: 'View class attendance registers and summaries', canManageSchoolAttendance: 'Manage class attendance (legacy permission)', canCreateSchoolAttendance: 'Mark class attendance', canEditSchoolAttendance: 'Correct class attendance records',
    canViewSchoolAssessments: 'View assessments, grades and report cards', canManageSchoolAssessments: 'Manage assessments and grades (legacy permission)', canCreateSchoolAssessments: 'Create assessments and exams', canEditSchoolAssessments: 'Enter and correct student grades', canDeleteSchoolAssessments: 'Delete assessments',
    canViewSchoolFees: 'View fee structures, charges and statements', canManageSchoolFees: 'Manage school fees (legacy permission)', canCreateSchoolFees: 'Create fee structures, charges and payments', canEditSchoolFees: 'Edit fee structures, waive fees and send reminders', canDeleteSchoolFees: 'Delete fee structures and charges',
    canViewSchoolReports: 'View school reports and report cards',
    canViewSchoolWellness: 'View sick bay visits and the school health register', canCreateSchoolWellness: 'Check students into the sick bay', canEditSchoolWellness: 'Update sick bay visits, discharge students and notify parents',
    canViewSchoolTransport: 'View school transport vehicles, routes, stops and trip events', canCreateSchoolTransport: 'Create transport vehicles, routes, stops, assignments and trip events', canEditSchoolTransport: 'Edit transport vehicles, routes, stops and assignments', canDeleteSchoolTransport: 'Delete transport stops and student assignments',
    canViewSchoolPickups: 'View authorized pickup persons and pick-up/drop-off events', canCreateSchoolPickups: 'Register authorized pickup persons and record pick-up/drop-off events', canEditSchoolPickups: 'Edit authorized pickup persons', canDeleteSchoolPickups: 'Remove authorized pickup persons',
    canViewSchoolParentMessages: 'View parent message threads', canCreateSchoolParentMessages: 'Reply to parents in the parent portal',
    canViewBarMenu: 'View bar menu items', canCreateBarMenu: 'Add items to the bar menu', canEditBarMenu: 'Edit bar menu items and availability', canDeleteBarMenu: 'Remove items from the bar menu',
    canViewBarOrders: 'View bar orders and order details', canCreateBarOrders: 'Create bar orders', canEditBarOrders: 'Update bar orders and service status', canCancelBarOrders: 'Cancel open bar orders',
    canCollectBarPayments: 'Collect payment for served, unpaid bar orders using the cashier’s assigned transaction account',
    canViewBarTables: 'View Bar floor tables', canCreateBarTables: 'Create Bar floor tables', canEditBarTables: 'Edit Bar floor tables and service status', canDeleteBarTables: 'Delete Bar floor tables', canMergeBarTables: 'Merge and separate Bar floor tables',
    canViewBarServers: 'View Bar server profiles', canCreateBarServers: 'Create Bar server accounts', canEditBarServers: 'Edit Bar server profiles and collection-account assignments', canDeleteBarServers: 'Deactivate Bar server accounts', canDeactivateBarServer: 'Deactivate Bar server accounts', canReactivateBarServer: 'Reactivate deactivated Bar server accounts',
    canViewBarReservations: 'View Bar reservations', canCreateBarReservations: 'Create Bar reservations', canEditBarReservations: 'Update Bar reservation details and check-in status', canCancelBarReservations: 'Cancel Bar reservations', canDeleteBarReservations: 'Delete Bar reservations',
    canViewBarPromotions: 'View Bar promotions and happy-hour rules', canCreateBarPromotions: 'Create Bar promotions and happy-hour rules', canEditBarPromotions: 'Edit Bar promotions and happy-hour rules', canDeleteBarPromotions: 'Delete Bar promotions and happy-hour rules',
    canViewBarRecipes: 'View Bar recipes and pour-cost details', canCreateBarRecipes: 'Create Bar recipes', canEditBarRecipes: 'Edit Bar recipes', canDeleteBarRecipes: 'Delete Bar recipes',
    canViewBarCombos: 'View Bar deals and bundles', canCreateBarCombos: 'Create Bar deals and bundles', canEditBarCombos: 'Edit Bar deals and bundles', canDeleteBarCombos: 'Delete Bar deals and bundles', canSplitBarBills: 'Split served Bar bills into separately paid checks',
    canViewBarDeliveries: 'View Bar deliveries', canCreateBarDeliveries: 'Create Bar deliveries', canEditBarDeliveries: 'Update Bar delivery dispatch and completion status', canViewBarTips: 'View recorded Bar tips',
  }).map(([key, name]) => [key, { name, description: `Allow the user to ${String(name).toLowerCase()}.` }])),
  canUseBusinessAI: {
    name: 'Use AI business advisor',
    description: 'Chat about marketing and sales growth using only business data this user is already permitted to view.',
  },
  canViewDashboard: {
    name: 'View business dashboard',
    description: 'Open the main dashboard and see business summary cards, charts, and alerts.',
  },
  canCreateSale: {
    name: 'Record sales',
    description: 'Create cash, mobile money, card, bank, or credit sales from the sales page.',
  },
  canViewSale: {
    name: 'View sales',
    description: 'Open sales lists, recent sales, receipts, and sale details.',
  },
  canEditSale: {
    name: 'Edit sales',
    description: 'Correct sale details where the system allows edits.',
  },
  canDeleteSale: {
    name: 'Delete or cancel sales',
    description: 'Remove or cancel sale records. Use carefully because it affects stock, cash, and reports.',
  },
  canRefundSale: {
    name: 'Process returns and refunds',
    description: 'Record returned goods and customer refunds.',
  },
  canViewQuotation: { name: 'View quotations', description: 'View customer quotations and their statuses.' },
  canCreateQuotation: { name: 'Create quotations', description: 'Prepare a customer quotation without changing inventory or accounting.' },
  canEditQuotation: { name: 'Edit quotations', description: 'Edit draft or sent quotations before customer acceptance.' },
  canDeleteQuotation: { name: 'Delete quotations', description: 'Delete draft quotations that have not been accepted or converted.' },
  canSendQuotation: { name: 'Send/share quotations', description: 'Email or share quotations with customers and record them as sent.' },
  canAcceptQuotation: { name: 'Accept quotations', description: 'Record customer acceptance of a sent quotation.' },
  canDeclineQuotation: { name: 'Decline quotations', description: 'Record that a customer declined a sent quotation.' },
  canCancelQuotation: { name: 'Cancel quotations', description: 'Cancel a quotation that has not been converted to a sale.' },
  canConvertQuotationToSale: { name: 'Convert quotations to invoices', description: 'Post an accepted quotation as a customer invoice through the sales and accounting workflow.' },
  canGiveDiscount: {
    name: 'Apply discounts',
    description: 'Give item or invoice discounts during sales.',
  },
  canViewReceipt: {
    name: 'View and print receipts',
    description: 'Open, preview, print, and reprint sales receipts.',
  },
  canCreateReceipt: {
    name: 'Create receipts',
    description: 'Generate receipts for eligible sales and payment transactions.',
  },
  canPrintReceipt: {
    name: 'Print receipts',
    description: 'Print, reprint, and download sales and transaction receipts.',
  },
  canCreateProduct: {
    name: 'Create products and services',
    description: 'Add new inventory products or service items.',
  },
  canViewProduct: {
    name: 'View inventory',
    description: 'See products, services, prices, cost, stock quantities, and inventory history.',
  },
  canViewPriceHistory: {
    name: 'View price history',
    description: 'See historical product price and cost changes.',
  },
  canEditProduct: {
    name: 'Edit product details',
    description: 'Change product names, categories, units, and other non-stock details.',
  },
  canDeleteProduct: {
    name: 'Delete products',
    description: 'Remove products or services that should no longer be used.',
  },
  canAdjustStock: {
    name: 'Adjust or restock inventory',
    description: 'Record stock increases, reductions, corrections, and restocking entries.',
  },
  canTransferStock: {
    name: 'Transfer stock',
    description: 'Move inventory between branches or stock locations.',
  },
  canViewStorehouse: { name: 'View storehouse stock', description: 'View storehouse locations, quantities, and movement history.' },
  canManageStorehouses: { name: 'Manage storehouse locations', description: 'Create, edit, or deactivate internal storehouse locations.' },
  canTransferStorehouseStock: { name: 'Transfer storehouse stock', description: 'Move stock between a storehouse and the selling inventory in the same branch.' },
  canImportInventory: {
    name: 'Import inventory',
    description: 'Upload product, service, or stock data in bulk.',
  },
  canCreatePurchase: {
    name: 'Record purchases',
    description: 'Create supplier purchase entries and received goods records.',
  },
  canViewPurchase: {
    name: 'View purchases',
    description: 'See purchase lists, purchase details, and supplier purchase history.',
  },
  canEditPurchase: {
    name: 'Edit purchases',
    description: 'Correct purchase entries where editing is allowed.',
  },
  canDeletePurchase: {
    name: 'Delete purchases',
    description: 'Remove purchase entries. Use carefully because it can affect stock and payables.',
  },
  canCreatePayable: {
    name: 'Record supplier bills',
    description: 'Create bills or payable balances owed to suppliers.',
  },
  canViewPayable: {
    name: 'View supplier payables',
    description: 'See unpaid supplier balances, bills, and payment history.',
  },
  canEditPayable: {
    name: 'Edit supplier payables',
    description: 'Correct supplier payable records before settlement.',
  },
  canDeletePayable: {
    name: 'Delete supplier payables',
    description: 'Remove supplier payable records where allowed.',
  },
  canCreateExpense: {
    name: 'Record expenses',
    description: 'Create business expense transactions using permitted payment methods.',
  },
  canViewExpense: {
    name: 'View expenses',
    description: 'See expense lists, details, categories, and payment status.',
  },
  canEditExpense: {
    name: 'Edit expenses',
    description: 'Correct expense records where editing is allowed.',
  },
  canDeleteExpense: {
    name: 'Delete expenses',
    description: 'Remove expense records where allowed.',
  },
  canViewStaffTillSheet: {
    name: 'View staff till sheet',
    description: 'See staff cash movements, debit/credit activity, and till balancing details.',
  },
  canCreateCustomer: {
    name: 'Create customers',
    description: 'Add new customers and customer contact details.',
  },
  canViewCustomer: {
    name: 'View customers',
    description: 'See customer names and open profiles. Contact, balance, and history access are controlled separately.',
  },
  canViewCustomerPhone: {
    name: 'View customer phone numbers',
    description: 'See full customer phone numbers in customer lists and profiles.',
  },
  canViewCustomerEmail: {
    name: 'View customer email addresses',
    description: 'See customer email addresses in customer lists and profiles.',
  },
  canViewCustomerIdentity: {
    name: 'View customer identity documents',
    description: 'View customer profile photos and National ID images on authorized profiles.',
  },
  canViewCustomerAddress: {
    name: 'View customer addresses',
    description: 'See customer physical addresses in profiles.',
  },
  canViewCustomerBalance: {
    name: 'View customer balances',
    description: 'See customer opening/current balances, trust scores, and balance summaries. Credit limits have separate access.',
  },
  canViewCustomerCreditLimit: {
    name: 'View customer credit limits',
    description: 'See a customer’s authorized credit limit and remaining limit.',
  },
  canManageCustomerCreditLimit: {
    name: 'Legacy customer credit-limit management',
    description: 'Compatibility permission from older assignments; replaced by separate create and edit permissions.',
  },
  canCreateCustomerCreditLimit: {
    name: 'Create customer credit limits',
    description: 'Set the initial credit limit when creating a customer. This also grants access to view the limit.',
  },
  canEditCustomerCreditLimit: {
    name: 'Edit customer credit limits',
    description: 'Change an existing customer credit limit or credit account. This also grants access to view the limit.',
  },
  canViewCustomerSalesHistory: {
    name: 'View customer sales history',
    description: 'See cash and credit sales, sale items, amounts, and sale receipts in customer profiles.',
  },
  canViewCustomerPaymentsHistory: {
    name: 'View customer payment history',
    description: 'See customer payment transactions, methods, amounts, and payment receipts.',
  },
  canViewCustomerReturnsHistory: {
    name: 'View customer returns history',
    description: 'See returned sales, returned items, and refund details.',
  },
  canViewCustomerCreditNotesHistory: {
    name: 'View customer credit note history',
    description: 'See credit notes and related customer balance adjustments.',
  },
  canViewCustomerWithdrawalsHistory: {
    name: 'View customer withdrawal history',
    description: 'See customer withdrawals, amounts, payment methods, and receipts.',
  },
  canViewCustomerBusinessActivity: {
    name: 'View customer service and order activity',
    description: 'See customer rentals, restaurant orders, reservations, deliveries, appointments, work orders, and service contracts.',
  },
  canViewCustomerNotes: {
    name: 'View customer notes',
    description: 'See private customer profile notes.',
  },
  canRecordCustomerPayment: {
    name: 'Record customer payments',
    description: 'Settle customer receivables and invoice balances.',
  },
  canViewCustomerWallet: {
    name: 'View customer wallets',
    description: 'View wallet balances and wallet transaction history.',
  },
  canActivateCustomerWallet: {
    name: 'Activate customer wallets',
    description: 'Activate a wallet for a customer when the Customer Wallet feature is enabled.',
  },
  canDepositCustomerWallet: {
    name: 'Deposit to customer wallets',
    description: 'Record customer wallet deposits with receipt and accounting entries.',
  },
  canWithdrawCustomerWallet: {
    name: 'Withdraw from customer wallets',
    description: 'Pay out verified customer wallet funds with receipt and accounting entries.',
  },
  canPrintCustomerReceipts: {
    name: 'Print and download customer receipts',
    description: 'Reprint or download receipts from customer transaction history.',
  },
  canEditCustomer: {
    name: 'Edit customers',
    description: 'Update customer profile details and credit settings.',
  },
  canDeleteCustomer: {
    name: 'Delete customers',
    description: 'Remove customers where the system allows it.',
  },
  canCreateReceivable: {
    name: 'Record credit sales and receivables',
    description: 'Create customer credit balances and customer receivable records.',
  },
  canViewReceivable: {
    name: 'View receivables',
    description: 'See customer credit balances, aging, statements, and payment status.',
  },
  canEditReceivable: {
    name: 'Edit receivables',
    description: 'Correct receivable records where editing is allowed.',
  },
  canDeleteReceivable: {
    name: 'Delete receivables',
    description: 'Remove receivable records where allowed.',
  },
  canCreateSupplier: {
    name: 'Create suppliers',
    description: 'Add new suppliers and supplier contact details.',
  },
  canViewSupplier: {
    name: 'View suppliers',
    description: 'See supplier profiles, balances, and purchase history.',
  },
  canEditSupplier: {
    name: 'Edit suppliers',
    description: 'Update supplier profile and account details.',
  },
  canDeleteSupplier: {
    name: 'Delete suppliers',
    description: 'Remove suppliers where the system allows it.',
  },
  canViewProcurement: { name: 'View procurement marketplace', description: 'Discover opted-in suppliers, public product offers, and open RFQs.' },
  canFollowMarketplaceSellers: { name: 'Follow marketplace sellers', description: 'Follow visible sellers and receive marketplace notifications for their new listings, price changes, and campaigns.' },
  canManageSupplierNetwork: { name: 'Manage supplier relationships', description: 'Request, approve, suspend, and manage private supplier relationships.' },
  canManageMarketplaceCatalogue: { name: 'Manage marketplace catalogue', description: 'Publish and update product offers and prices visible to permitted buyers.' },
  canCreateMarketplaceListing: { name: 'Publish marketplace listings', description: 'Create and publish product or service offers to the selected marketplace audience.' },
  canChangeMarketplacePrice: { name: 'Publish marketplace price changes', description: 'Change an offer price and record the reason in its price history.' },
  canCreateMarketplacePromotion: { name: 'Publish marketplace promotions', description: 'Create time-limited promotions tied to the business’s marketplace listings.' },
  canRunMarketplaceAds: { name: 'Run marketplace sponsored offers', description: 'Publish a sponsored marketplace placement tied to an active listing. This does not authorize paid advertising spend.' },
  canManageMarketplacePromotions: { name: 'Manage marketplace campaigns', description: 'Pause, resume, or cancel promotions and sponsored offers published by this business.' },
  canCreateProcurementRFQ: { name: 'Create procurement RFQs', description: 'Create private or open requests for quotation.' },
  canRespondToProcurementRFQ: { name: 'Respond to procurement RFQs', description: 'Submit and revise offers for RFQs the business is authorised to access.' },
  canManageProcurementQuotes: { name: 'Review procurement quotes', description: 'Review, compare, negotiate, and select quotes addressed to this business.' },
  canCreateProcurementOrder: { name: 'Create purchase orders', description: 'Create purchase orders from selected supplier quotes.' },
  canApproveProcurementOrder: { name: 'Approve purchase orders', description: 'Approve purchase orders before they are sent to suppliers.' },
  canAcknowledgeProcurementOrder: { name: 'Acknowledge purchase orders', description: 'Accept or reject purchase orders addressed to this supplier business.' },
  canReceiveProcurementGoods: { name: 'Receive procurement goods', description: 'Record verified partial or complete deliveries into the selected branch inventory.' },
  canSubmitProcurementInvoice: { name: 'Submit supplier invoices', description: 'Submit invoices against goods or services covered by acknowledged procurement orders.' },
  canReviewProcurementInvoice: { name: 'Review supplier invoices', description: 'Match, approve, or reject invoices against purchase orders and accepted receipts.' },
  canApproveProcurementPayment: { name: 'Confirm buyer-submitted marketplace repayments', description: 'Confirm repayments reported by a buyer before they reduce seller receivables.' },
  canRecordProcurementPayment: { name: 'Record seller-received marketplace repayments', description: 'Record funds received by the seller into a permitted transaction account and post the linked marketplace settlement.' },
  canCreateStaff: {
    name: 'Create staff users',
    description: 'Invite or create staff logins for this business.',
  },
  canViewStaff: {
    name: 'View staff and roles',
    description: 'Open staff lists and the Roles & Permissions page.',
  },
  canEditStaff: {
    name: 'Edit staff users and permissions',
    description: 'Update staff profiles, assign branches, assign cash accounts, and change permissions.',
  },
  canDeleteStaff: {
    name: 'Suspend or deactivate staff',
    description: 'Deactivate staff access to the business tenant.',
  },
  canViewHR: {
    name: 'View HR dashboard',
    description: 'Open HR and see workforce, attendance, leave, and payroll summaries.',
  },
  canCreateHREmployee: {
    name: 'Create employee profiles',
    description: 'Add employees, identity details, contacts, and employment information.',
  },
  canEditHREmployee: {
    name: 'Edit employee profiles',
    description: 'Update employee details, status, branch, supervisor, department, or position.',
  },
  canDeleteHREmployee: {
    name: 'Deactivate employee profiles',
    description: 'Archive or deactivate employees who should no longer appear as active staff.',
  },  canViewHREmployeesForAttendance: {
    name: 'View employees for attendance',
    description: 'See only employee names and staff numbers in Check In/Out; does not grant Employee Management access.',
  },
  canManageHRStructure: {
    name: 'Manage departments, positions, units, and teams',
    description: 'Create and update HR organization structure used by employee forms.',
  },
  canViewHRContracts: {
    name: 'View employee contracts',
    description: 'Open employee contracts and contract history.',
  },
  canManageHRContracts: {
    name: 'Create and update employee contracts',
    description: 'Add, amend, terminate, or renew employee contracts.',
  },
  canViewHRDocuments: {
    name: 'View employee documents',
    description: 'Open employee uploaded documents such as CVs, IDs, agreements, and certificates.',
  },
  canManageHRDocuments: {
    name: 'Upload and manage employee documents',
    description: 'Upload, replace, categorize, and remove employee documents.',
  },
  canViewHRSalaries: {
    name: 'View salary records',
    description: 'See employee salary history, wages, advances, and loan balances.',
  },
  canManageHRSalaries: {
    name: 'Record salary changes',
    description: 'Create or update employee salary and wage records before payroll processing.',
  },
  canViewHRAttendance: {
    name: 'View attendance records',
    description: 'See employee attendance, check-in/check-out times, status, summaries, and audit history.',
  },
  canRecordHRAttendance: {
    name: 'Record employee check-in/check-out',
    description: 'Allow a receptionist or supervisor to check employees in and out without payroll access.',
  },
  canRecordOwnHRAttendance: {
    name: 'Record own check-in/check-out',
    description: 'Allow a staff member to record attendance only for their linked employee profile.',
  },
  canManageHRAttendance: {
    name: 'Full attendance management',
    description: 'Legacy broad attendance access. Prefer the separate check-in, edit, import, approve, and config permissions.',
  },
  canEditHRAttendance: {
    name: 'Edit attendance records',
    description: 'Correct attendance dates, times, method, or status after check-in/check-out.',
  },
  canDeleteHRAttendance: {
    name: 'Delete attendance records',
    description: 'Remove incorrect attendance records where deletion is allowed.',
  },
  canImportHRAttendance: {
    name: 'Import attendance records',
    description: 'Upload attendance records in bulk from manual sheets or devices.',
  },
  canConfigureHRAttendance: {
    name: 'Configure attendance rules',
    description: 'Change attendance settings such as QR, biometric, branch rules, grace periods, and overtime rules.',
  },
  canApproveHRAttendance: {
    name: 'Approve attendance',
    description: 'Approve attendance records before payroll or management reporting.',
  },
  canViewHRShifts: {
    name: 'View shifts',
    description: 'See shift templates, assignments, swaps, and schedules.',
  },
  canManageHRShifts: {
    name: 'Create and edit shift templates',
    description: 'Manage shift definitions, hours, and shift rules.',
  },
  canAssignHRShifts: {
    name: 'Assign shifts',
    description: 'Assign employees to shifts and remove assignments.',
  },
  canApproveHRShifts: {
    name: 'Approve shift changes',
    description: 'Approve shift swaps, changes, and shift execution actions.',
  },
  canViewHRLeave: {
    name: 'View leave requests',
    description: 'See employee leave requests, balances, and leave history.',
  },
  canRequestHRLeave: {
    name: 'Request leave',
    description: 'Submit leave requests for self or assigned employees where allowed.',
  },
  canManageHRLeaveTypes: {
    name: 'Manage leave types and allocations',
    description: 'Create leave types, allocate leave balances, and carry over balances.',
  },
  canApproveHRLeave: {
    name: 'Approve leave',
    description: 'Approve or reject employee leave requests.',
  },
  canViewHRPayroll: {
    name: 'View payroll',
    description: 'See payroll records, payroll summaries, salary payable amounts, and payroll history.',
  },
  canCreateHRPayroll: {
    name: 'Create payroll drafts',
    description: 'Prepare payroll records and calculate earnings, deductions, PAYE, and social security amounts.',
  },
  canApproveHRPayroll: {
    name: 'Approve payroll',
    description: 'Approve payroll drafts before posting to accounting.',
  },
  canPostHRPayroll: {
    name: 'Post payroll to accounting',
    description: 'Create accounting journal entries for payroll, deductions, payables, and advance recoveries.',
  },
  canPayHRPayroll: {
    name: 'Pay salaries',
    description: 'Record salary payments from permitted cash, bank, or mobile money accounts.',
  },
  canManageHRPayrollSettings: {
    name: 'Manage HR accounting setup',
    description: 'Configure HR payroll account mappings, salary payable accounts, PAYE accounts, and social security accounts.',
  },
  canManageHRPayroll: {
    name: 'Full payroll management',
    description: 'Legacy broad payroll access. Prefer create, approve, post, pay, and setup permissions for tighter control.',
  },
  canCreateBranch: {
    name: 'Create branches',
    description: 'Add business branches, shops, warehouses, or operating locations.',
  },
  canViewBranch: {
    name: 'View branches',
    description: 'See branch lists, branch details, and branch assignment options.',
  },
  canEditBranch: {
    name: 'Edit branches',
    description: 'Update branch names, contact details, status, and operating settings.',
  },
  canDeleteBranch: {
    name: 'Delete or deactivate branches',
    description: 'Remove or deactivate branch records where the system allows it.',
  },
  canViewReceivableReconciliation: {
    name: 'View receivable reconciliation',
    description: 'View customer receipt allocation mismatches and reconciliation history without changing financial records.',
  },
  canReviewReceivableReconciliation: {
    name: 'Review receivable reconciliation',
    description: 'Record an auditable review decision and note for a customer receipt mismatch. This does not post or change balances.',
  },
  canApplyReceivableReconciliation: {
    name: 'Apply receivable reconciliation',
    description: 'Convert verified legacy customer receipts into explicit invoice allocations while preserving customer and cash balances.',
  },
  canViewAuditReport: {
    name: 'View audit log',
    description: 'Review system activity, user actions, permission changes, and sensitive transaction history.',
  },
  canExportReport: {
    name: 'Export and download reports',
    description: 'Print, download, or export reports and statements from permitted report pages.',
  },
  canViewSettings: {
    name: 'View business settings',
    description: 'Open business configuration, receipt settings, currency, dates, and setup pages.',
  },
  canEditSettings: {
    name: 'Edit business settings',
    description: 'Change business profile, receipt settings, currency, dates, tax setup, and system configuration.',
  },
  canPaySubscriptionInvoice: {
    name: 'Pay subscription invoices',
    description: 'Open secure checkout and pay the business subscription invoice, including service fees and future billing periods.',
  },
  canViewTax: {
    name: 'View tax settings',
    description: 'See configured taxes, tax rates, and tax reporting setup.',
  },
  canManageTax: {
    name: 'Manage tax settings',
    description: 'Create, edit, activate, or deactivate taxes and tax rates used by transactions.',
  },
  canViewService: {
    name: 'View service items',
    description: 'See service catalog items, prices, categories, and service history.',
  },
  canCreateService: {
    name: 'Create service items',
    description: 'Add new services that can be sold or invoiced.',
  },
  canEditService: {
    name: 'Edit service items',
    description: 'Update service names, categories, prices, and active status.',
  },
  canDeleteService: {
    name: 'Delete service items',
    description: 'Remove service items that should no longer be sold.',
  },
  canManageServiceCategory: {
    name: 'Manage service categories',
    description: 'Create and organize categories used for service items.',
  },
  canViewRental: {
    name: 'View rentals',
    description: 'See rental items, rental orders, availability, and rental history.',
  },
  canCreateRental: {
    name: 'Create rental orders',
    description: 'Record new rental transactions and reserve rental items.',
  },
  canEditRental: {
    name: 'Edit rental orders',
    description: 'Update rental dates, items, customer details, and rental status.',
  },
  canDeleteRental: {
    name: 'Cancel rental orders',
    description: 'Cancel or remove rental records where allowed.',
  },
  canProcessRentalReturn: {
    name: 'Process rental returns',
    description: 'Receive returned rental items, update availability, and record charges or balances.',
  },
  canCancelRental: {
    name: 'Cancel rental reservations',
    description: 'Cancel an eligible reservation after any collected advances or deposits have been refunded with an auditable receipt.',
  },
  canRecordRentalPayment: {
    name: 'Record rental payments',
    description: 'Collect rental balances and post the cash movement, receipt, and general-ledger settlement.',
  },
  canRefundRentalDeposit: {
    name: 'Refund rental security deposits',
    description: 'Refund only security deposits actually collected and still held, through a permitted transaction account.',
  },
  canRefundRentalAdvance: {
    name: 'Refund rental reservation advances',
    description: 'Refund an unearned reservation advance with a cash movement, receipt, and ledger reversal.',
  },
  canViewRentalCreditNotes: {
    name: 'View rental credit notes',
    description: 'View booking-linked rental credit notes and refund balances.',
  },
  canCreateRentalCreditNote: {
    name: 'Issue rental credit notes',
    description: 'Issue a booking-linked adjustment that reduces rental charges and posts the accounting impact.',
  },
  canEditRentalCreditNote: {
    name: 'Cancel rental credit notes',
    description: 'Cancel an unrefunded rental credit note and reverse its accounting entry.',
  },
  canRefundRentalCreditNote: {
    name: 'Refund rental credit notes',
    description: 'Pay an outstanding rental credit refund from a permitted transaction account.',
  },
  canForfeitRentalDeposit: {
    name: 'Forfeit rental security deposits',
    description: 'Forfeit a held deposit after return with a required reason and balanced journal entry.',
  },
  canGenerateRentalContract: {
    name: 'Generate rental contract drafts',
    description: 'Create and save AI-assisted rental contract drafts for human review.',
  },
  canManageRentalSourcing: {
    name: 'Manage outsourced rental sourcing',
    description: 'Record rental items sourced from third-party suppliers and confirm agreed supplier costs and settlement routes.',
  },
  canRecordRentalSupplierPayment: {
    name: 'Pay rental suppliers',
    description: 'Record Rental-side payments against outsourced rental supplier bills with cash movement, receipt, and ledger posting.',
  },
  canViewPlanner: { name: 'View Planner', description: 'View your tasks, appointments, notes, goals, and reminders.' },
  canManagePlanner: { name: 'Manage Planner', description: 'Create and manage your planner entries, share them with teammates, and edit items shared with you.' },
  canViewCRM: { name: 'View CRM', description: 'View CRM contacts and customer relationship records.' },
  canCreateCRM: { name: 'Create CRM records', description: 'Create prospects, interactions, support cases, and campaign drafts.' },
  canEditCRM: { name: 'Edit CRM records', description: 'Update CRM records and share records you own with selected teammates.' },
  canDeleteCRM: { name: 'Delete CRM records', description: 'Delete CRM workspace records.' },
  canViewEmailMarketing: { name: 'View email marketing', description: 'View email campaigns, templates, images, and send quotas.' },
  canCreateEmailCampaign: { name: 'Create email campaigns', description: 'Create email campaigns, upload images, and save email templates.' },
  canEditEmailCampaign: { name: 'Edit and send email campaigns', description: 'Update draft campaigns, schedule them, and send campaigns to recipients.' },
  canDeleteEmailCampaign: { name: 'Delete email campaigns', description: 'Delete email campaigns, templates, and uploaded images.' },
  canViewPropertyManagement: { name: 'Property Management (Legacy)', description: 'Legacy access to property portfolio pages. Payment collections and tenancy statements require their dedicated permissions.' },
  canViewPropertyPortfolio: { name: 'View property portfolio', description: 'View landlords, properties, units, tenancy details, occupancy, and portfolio summaries.' },
  canViewPropertyCollections: { name: 'View property collections', description: 'View rent and deposit payment history and reprint payment receipts.' },
  canViewPropertyStatements: { name: 'View tenancy statements', description: 'Open and print tenant rent statements.' },
  canViewTenantPersonalDetails: { name: 'View tenant household details', description: 'View tenant marital status, spouse names, children, household size, and place of origin.' },
  canManageTenantPersonalDetails: { name: 'Manage tenant household details', description: 'Record and update optional tenant household details on a tenancy.' },
  canManagePropertyOwners: { name: 'Manage property owners', description: 'Create and update landlord or portfolio-owner records.' },
  canManageProperties: { name: 'Manage properties', description: 'Create and update property records and addresses.' },
  canManagePropertyUnits: { name: 'Manage rental units', description: 'Create and update units, rent terms, and availability.' },
  canCreateTenancies: { name: 'Create tenancies', description: 'Create tenancy agreements and assign tenants to vacant units.' },
  canEditTenancies: { name: 'Edit tenancy details', description: 'Edit tenant contact and identity details, tenancy terms, rent schedule, and agreement information.' },
  canEndTenancies: { name: 'End tenancies', description: 'End an active tenancy after reviewing any outstanding rent.' },
  canReactivateTenancies: { name: 'Reactivate tenancies', description: 'Reopen a tenancy and resume monthly rent charging when the tenant continues occupying the unit.' },
  canManageTenancies: { name: 'Manage tenancies (legacy)', description: 'Legacy combined permission for creating and ending tenancy agreements.' },
  canEditRentPeriods: { name: 'Correct rent periods', description: 'Correct an existing rent charge period and its accounting date while preserving receipts and payment allocations.' },
  canWriteOffRentCharges: { name: 'Write off rent arrears', description: 'Forgive outstanding rent balances with a required reason; posts a bad-debt or owner-payable reversal journal and keeps the write-off visible on statements.' },
  canRecordRentPayment: { name: 'Record rent payments', description: 'Record tenant rent receipts and allocate them against outstanding rent periods.' },
  canRecordTenantDeposit: { name: 'Record tenant deposits', description: 'Collect security deposits and post them to the tenant-deposit liability account.' },
  canRefundTenantDeposit: { name: 'Refund tenant deposits', description: 'Refund held security deposits with permission-checked cash movements and a reason.' },
  canApplyTenantDepositToRent: { name: 'Apply tenant deposit to rent arrears', description: 'Apply a held security deposit to at least two distinct unpaid prior rent months, oldest first, with no cash movement and a balanced ledger entry.' },
  canVoidRentPayment: { name: 'Void rent payments', description: 'Reverse a rent receipt with a required reason and matched cash/ledger reversal.' },
  canManageRentPayment: { name: 'Manage rent payments (legacy)', description: 'Legacy combined permission for voiding rent receipts and refunding tenant deposits.' },
  canViewRentPaymentPlans: { name: 'View rent payment plans', description: 'View tenant arrears repayment schedules, balances, installment status, and payment history.' },
  canManageRentPaymentPlans: { name: 'Manage rent payment plans', description: 'Create and cancel arrears repayment plans and reclassify open rent receivables using the system-managed plan receivable account.' },
  canViewRentPromises: { name: 'View tenant payment promises', description: 'View a tenant’s promises to pay, fulfillment history, and kept, partial, upcoming, or missed counts.' },
  canManageRentPromises: { name: 'Record tenant payment promises', description: 'Record promises against unpaid rent and follow their outcomes from posted rent receipts; promises do not create accounting entries.' },
  canEditRentPromiseNotes: { name: 'Edit promise notes', description: 'Edit the explanatory note on a promise without changing its amount, due date, or rent allocations.' },
  canAddRentPromiseFollowUps: { name: 'Add promise follow-ups', description: 'Append dated follow-up updates linked to a specific rent promise.' },
  canCompleteRentPromiseFollowUps: { name: 'Complete promise follow-ups', description: 'Mark an open promise follow-up as completed with an audit trail.' },
  canViewTenantNotes: { name: 'View tenant communication notes', description: 'View tenant communication history and follow-up status in the tenant profile.' },
  canManageTenantNotes: { name: 'Record tenant communication notes', description: 'Add new tenant communication notes.' },
  canEditTenantNotes: { name: 'Edit tenant communication notes', description: 'Correct the interaction details, note text, related tenancy, priority, and follow-up date of an existing tenant note.' },
  canCompleteTenantNotes: { name: 'Complete tenant follow-ups', description: 'Mark an open tenant follow-up as completed.' },
  canAddTenantNoteFollowUps: { name: 'Add tenant note follow-ups', description: 'Append a dated follow-up entry to an existing tenant communication note.' },
  canViewMaintenanceRequests: { name: 'View maintenance requests', description: 'View property maintenance requests, their status, priority, and resolution details.' },
  canCreateMaintenanceRequests: { name: 'Create maintenance requests', description: 'Create new maintenance requests for properties and tenancies.' },
  canEditMaintenanceRequests: { name: 'Edit maintenance requests', description: 'Update maintenance request details, assign work, change status, record costs, and add resolution notes.' },
  canDeleteMaintenanceRequests: { name: 'Delete maintenance requests', description: 'Remove maintenance requests from the system.' },
  canViewTenancyDocuments: { name: 'View tenancy documents', description: 'View and download lease agreements, contracts, and documents stored against a tenancy.' },
  canUploadTenancyDocuments: { name: 'Upload tenancy documents', description: 'Upload and store documents such as lease agreements and signed contracts against a tenancy.' },
  canDeleteTenancyDocuments: { name: 'Delete tenancy documents', description: 'Remove tenancy documents from the system.' },
  canManageRentLateFees: { name: 'Manage rent late fees', description: 'Configure per-tenancy late fee rules and let the system charge penalties on overdue rent.' },
  canViewPropertyReports: { name: 'View property reports', description: 'View collections, outstanding rent, arrears aging, statements, and persistent arrears.' },
  canViewPropertySales: { name: 'View plot sales', description: 'View plot sale contracts, installment schedules, receipts, and balances.' },
  canCreatePropertySale: { name: 'Create plot sale', description: 'Create a full-payment or installment sale for an owned or landlord-owned plot.' },
  canRecordPropertySalePayment: { name: 'Record plot sale payment', description: 'Record and print receipts for buyer installment payments.' },
  canVoidPropertySalePayment: { name: 'Reverse plot sale payment', description: 'Void a plot payment, reverse its cash and receivable posting, and restore the installment balance.' },
  canCancelPropertySale: { name: 'Cancel plot sale', description: 'Cancel a plot sale with a balanced accounting reversal when no conflicting settlement exists.' },
  canManagePropertyLandInventory: { name: 'Manage plot inventory cost', description: 'Record the cost basis of plots owned by the property business.' },
  canViewPropertyLandPurchases: { name: 'View plot purchases', description: 'View land acquisition invoices, supplier balances, payment history, and receipts.' },
  canCreatePropertyLandPurchase: { name: 'Record plot purchases', description: 'Record an owned plot bought from a supplier and post its inventory cost and payable.' },
  canRecordPropertyLandPurchasePayment: { name: 'Pay plot suppliers', description: 'Record and receipt payments against outstanding plot acquisition invoices.' },
  canRecordOwnerPayout: { name: 'Record landlord payouts', description: 'Pay collected rent to property owners and record the corresponding payable and cash movement.' },
  canViewRestaurant: {
    name: 'View restaurant operations',
    description: 'Open restaurant orders, tables, kitchen activity, and restaurant summaries.',
  },
  canViewBarQueue: { name: 'View bar queue', description: 'View and print bar-station tickets without access to restaurant management pages.' },
  canUpdateBarQueue: { name: 'Serve bar orders', description: 'Mark bar orders or bar items served directly; bar service does not require restaurant kitchen preparation stages.' },
  canManageClinicPatients: { name: 'Manage clinic patient profiles (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use separate register and edit permissions.' },
  canManageClinicAppointments: { name: 'Manage clinic appointments (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use separate schedule and update permissions.' },
  canManageClinicEncounters: { name: 'Manage clinic encounters (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use the record-encounter permission.' },
  canManageClinicPrescriptions: { name: 'Manage clinic prescriptions (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use the create-prescription permission.' },
  canManagePharmacyCatalogue: { name: 'Manage pharmacy catalogue (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use separate add and edit permissions.' },
  canManagePharmacyBatches: { name: 'Manage pharmacy batches (legacy)', description: 'Legacy grant retained for existing assignments; new roles should use the allocate-batch permission.' },
  canCreateRestaurant: {
    name: 'Create restaurant or bar orders',
    description: 'Create orders in enabled restaurant or standalone bar workflows.',
  },
  canEditRestaurant: {
    name: 'Edit restaurant or bar orders',
    description: 'Update orders in enabled restaurant or standalone bar workflows.',
  },
  canDeleteRestaurant: {
    name: 'Cancel restaurant or bar orders',
    description: 'Cancel orders in enabled restaurant or standalone bar workflows.',
  },
  canCancelRestaurantOrders: {
    name: 'Cancel restaurant orders',
    description: 'Cancel open restaurant orders without permission to edit orders or delete other restaurant records. Does not allow serving orders.',
  },
  canAdjustOrderItems: {
    name: 'Adjust order items',
    description: 'Change the items on served, unpaid restaurant or bar orders. Does not allow editing orders before serving or touching paid orders.',
  },
  canViewFuelStation: {
    name: 'View fuel station operations',
    description: 'Open fuel station pumps, fuel sales, meter readings, and fuel inventory summaries.',
  },
  canCreateFuelStation: {
    name: 'Record fuel station transactions',
    description: 'Create fuel sales, meter readings, deliveries, or pump transactions.',
  },
  canEditFuelStation: {
    name: 'Edit fuel station transactions',
    description: 'Correct fuel station records, readings, and transaction details where allowed.',
  },
  canDeleteFuelStation: {
    name: 'Delete fuel station transactions',
    description: 'Remove fuel station records where allowed.',
  },
  canViewManufacturing: {
    name: 'View manufacturing',
    description: 'Open production orders, raw materials, finished goods, and manufacturing summaries.',
  },
  canCreateManufacturing: {
    name: 'Create manufacturing records',
    description: 'Create production orders, material usage records, and finished goods entries.',
  },
  canEditManufacturing: {
    name: 'Edit manufacturing records',
    description: 'Update production orders, batches, quantities, and material usage where allowed.',
  },
  canDeleteManufacturing: {
    name: 'Delete manufacturing records',
    description: 'Remove production or manufacturing records where allowed.',
  },
  canViewAgriculture: {
    name: 'View agriculture operations',
    description: 'Open farm activities, fields, produce, inputs, and agriculture summaries.',
  },
  canCreateAgriculture: {
    name: 'Create agriculture records',
    description: 'Record farm activities, input usage, harvests, produce, or field operations.',
  },
  canEditAgriculture: {
    name: 'Edit agriculture records',
    description: 'Update agriculture records, field activity, produce details, and input usage where allowed.',
  },
  canDeleteAgriculture: {
    name: 'Delete agriculture records',
    description: 'Remove agriculture records where allowed.',
  },
  canViewServiceBusiness: {
    name: 'View service business operations',
    description: 'Open appointments, work orders, contracts, service customers, and service delivery summaries.',
  },
  canCreateServiceBusiness: {
    name: 'Create service business records',
    description: 'Create appointments, work orders, contracts, or service delivery records.',
  },
  canEditServiceBusiness: {
    name: 'Edit service business records',
    description: 'Update appointments, work orders, contract status, and service details where allowed.',
  },
  canDeleteServiceBusiness: {
    name: 'Delete service business records',
    description: 'Remove service business records where allowed.',
  },
  canViewCommunication: {
    name: 'View communication records',
    description: 'View business communication and notification records.',
  },
  canCreateCommunication: {
    name: 'Create communication records',
    description: 'Create business communication and notification records.',
  },
  canEditCommunication: {
    name: 'Edit communication',
    description: 'Update communication records, templates, or message details where allowed.',
  },
  canDeleteCommunication: {
    name: 'Delete communication',
    description: 'Remove communication records where allowed.',
  },
  canViewSMS: {
    name: 'View SMS (legacy combined grant)',
    description: 'Legacy combined grant — expands to view messages, templates, campaigns and reports.',
  },
  canViewSMSMessages: {
    name: 'View SMS messages',
    description: 'View the SMS message log, delivery status, and message detail.',
  },
  canViewSMSTemplates: {
    name: 'View SMS templates',
    description: 'View and preview SMS templates.',
  },
  canViewSMSCampaigns: {
    name: 'View SMS campaigns',
    description: 'View SMS campaigns and their delivery progress.',
  },
  canViewSMSReports: {
    name: 'View SMS reports',
    description: 'View SMS credit balance, usage reports, and provider adapters.',
  },
  canSendSMS: {
    name: 'Send SMS',
    description: 'Send single and bulk SMS messages.',
  },
  canRetrySMS: {
    name: 'Retry SMS messages',
    description: 'Retry failed or cancelled SMS messages.',
  },
  canLaunchSMSCampaign: {
    name: 'Launch SMS campaigns',
    description: 'Launch or schedule SMS campaigns for dispatch.',
  },
  canCreateSMS: {
    name: 'Create SMS content (legacy combined grant)',
    description: 'Legacy combined grant — expands to create templates and campaigns.',
  },
  canCreateSMSTemplate: {
    name: 'Create SMS templates',
    description: 'Create new SMS message templates.',
  },
  canCreateSMSCampaign: {
    name: 'Create SMS campaigns',
    description: 'Create SMS campaign drafts.',
  },
  canEditSMS: {
    name: 'Edit SMS (legacy combined grant)',
    description: 'Legacy combined grant — expands to edit SMS templates.',
  },
  canEditSMSTemplate: {
    name: 'Edit SMS templates',
    description: 'Edit existing SMS templates.',
  },
  canCancelSMS: {
    name: 'Cancel SMS (legacy combined grant)',
    description: 'Legacy combined grant — expands to cancel messages and campaigns.',
  },
  canCancelSMSMessage: {
    name: 'Cancel SMS messages',
    description: 'Cancel queued or scheduled SMS messages before dispatch.',
  },
  canCancelSMSCampaign: {
    name: 'Cancel SMS campaigns',
    description: 'Cancel SMS campaigns before or during dispatch.',
  },
  canDeleteSMS: {
    name: 'Delete SMS templates (legacy combined grant)',
    description: 'Legacy combined grant — expands to delete SMS templates.',
  },
  canDeleteSMSTemplate: {
    name: 'Delete SMS templates',
    description: 'Delete SMS templates.',
  },
  canViewTeamMessaging: {
    name: 'View Team Messaging',
    description: 'Open team chats, view conversations, and see active business-user contacts.',
  },
  canSendTeamMessages: {
    name: 'Send Team Messages',
    description: 'Start a private chat with an active user in this business and send messages.',
  },
  canViewAccounting: {
    name: 'View accounting',
    description: 'Open accounting pages, ledgers, chart of accounts, and accounting summaries.',
  },
  canCreateAccounting: {
    name: 'Create accounting entries',
    description: 'Create manual journal entries and accounting transactions.',
  },
  canEditAccounting: {
    name: 'Edit accounting entries',
    description: 'Correct accounting records where editing is allowed.',
  },
  canManageFinancialYearClose: {
    name: 'Prepare financial-year close',
    description: 'Review close checks, prepare the year-end statement snapshot, and maintain draft close packs.',
  },
  canViewFinancialYearClose: {
    name: 'View financial-year close',
    description: 'View financial-year close packs, checks, and history without preparing, signing off, or reopening a period.',
  },
  canSignOffFinancialYearClose: {
    name: 'Sign off and close financial year',
    description: 'Approve the reviewed close pack and lock its dates against new or changed ledger postings.',
  },
  canReopenFinancialYearClose: {
    name: 'Reopen financial year',
    description: 'Reopen a closed period with a documented reason when an authorized correction is required.',
  },
  canViewFinancialServices: {
    name: 'View Financial Services (legacy combined grant)',
    description: 'Legacy combined grant — expands to view records, providers, customers, float accounts, reports, and ledger accounts.',
  },
  canViewFinancialServiceRecords: {
    name: 'View Financial Services transactions',
    description: 'View the agent-banking transaction register, record detail, customer and float transaction history.',
  },
  canViewFinancialServiceProviders: {
    name: 'View Financial Services providers',
    description: 'View banks, mobile money operators, and other financial service providers.',
  },
  canViewFinancialServiceCustomers: {
    name: 'View Financial Services customers',
    description: 'View agent-banking customer wallets and their details.',
  },
  canViewFinancialServiceFloatAccounts: {
    name: 'View Financial Services float accounts',
    description: 'View float accounts, balances, live payment links, and float statements.',
  },
  canViewFinancialServiceReports: {
    name: 'View Financial Services reports',
    description: 'View Financial Services overview, reports, reconciliations, day-close history, and commissions.',
  },
  canViewFinancialServicesAccounts: {
    name: 'View Financial Services ledger accounts',
    description: 'View the Financial Services ledger account mapping used for auto-posting.',
  },
  canCreateFinancialProvider: {
    name: 'Add Financial Services providers',
    description: 'Register banks, mobile money operators, and other financial service providers.',
  },
  canEditFinancialProvider: {
    name: 'Edit Financial Services providers',
    description: 'Update provider details, fees, references, and active status.',
  },
  canCreateFinancialServiceRecord: {
    name: 'Record Financial Services transactions (legacy combined grant)',
    description: 'Legacy combined grant — expands to create deposits, withdrawals, transfers, bill payments, commissions, and income.',
  },
  canCreateFinancialServiceDeposit: {
    name: 'Record Financial Services deposits',
    description: 'Record customer deposits into agent-banking wallets.',
  },
  canCreateFinancialServiceWithdrawal: {
    name: 'Record Financial Services withdrawals',
    description: 'Record withdrawals from agent-banking wallets.',
  },
  canCreateFinancialServiceTransfer: {
    name: 'Record Financial Services transfers',
    description: 'Record transfers between agent-banking wallets or float accounts.',
  },
  canCreateFinancialServiceBillPayment: {
    name: 'Record Financial Services bill payments',
    description: 'Record utility and bill payments through financial service providers.',
  },
  canCreateFinancialServiceCommission: {
    name: 'Record Financial Services commissions',
    description: 'Record commission earnings from financial service transactions.',
  },
  canCreateFinancialServiceIncome: {
    name: 'Record Financial Services income',
    description: 'Record other income received through financial services.',
  },
  canEditFinancialServiceRecord: {
    name: 'Update Financial Services transactions',
    description: 'Sync live payment execution status on Financial Services records.',
  },
  canReverseFinancialServiceRecord: {
    name: 'Reverse Financial Services transactions',
    description: 'Reverse posted Financial Services records with an auditable opposite entry.',
  },
  canPostFinancialServiceRecords: {
    name: 'Post Financial Services transactions',
    description: 'Post unposted Financial Services records to the ledger, individually or in bulk.',
  },
  canCloseFinancialServiceDay: {
    name: 'Close Financial Services day',
    description: 'Run end-of-day float counts and close the business day.',
  },
  canSettleFinancialServiceCommissions: {
    name: 'Settle Financial Services commissions',
    description: 'Mark pending agent commissions as settled and paid out.',
  },
  canCreateFinancialServiceCustomer: {
    name: 'Add Financial Services customers',
    description: 'Register customers and open their agent-banking wallets.',
  },
  canEditFinancialServiceCustomer: {
    name: 'Edit Financial Services customers',
    description: 'Update customer contact details and wallet status.',
  },
  canCreateFinancialServiceFloat: {
    name: 'Register Financial Services float',
    description: 'Register MoMo wallets, bank accounts, tills, and cash floats with opening balances.',
  },
  canEditFinancialServiceFloat: {
    name: 'Edit Financial Services float',
    description: 'Update float account details, links, notes, and active status.',
  },
  canCreateFinancialServiceReconciliation: {
    name: 'Create Financial Services reconciliations',
    description: 'Match register activity against provider statements for a period.',
  },
  canEditFinancialServicesAccounts: {
    name: 'Manage Financial Services ledger accounts',
    description: 'Map ledger accounts for auto-posting and update Financial Services account configuration.',
  },
  canDeleteAccounting: {
    name: 'Delete accounting entries',
    description: 'Remove accounting records where allowed.',
  },
  canReverseAccountingEntry: {
    name: 'Reverse accounting entries',
    description: 'Reverse posted expense journal entries using auditable opposite entries.',
  },
  canPostToProtectedAccounts: {
    name: 'Post to protected system accounts',
    description: 'Post an exceptional manual correction to a system-managed or HR-controlled account. A reason and reference are required and recorded in the journal.',
  },
  canViewChartOfAccounts: {
    name: 'View chart of accounts',
    description: 'View account categories, ledger accounts, balances, and account history.',
  },
  canCreateChartOfAccounts: {
    name: 'Create chart of accounts',
    description: 'Create ledger accounts and account categories.',
  },
  canEditChartOfAccounts: {
    name: 'Edit chart of accounts',
    description: 'Edit or deactivate ledger accounts and account categories.',
  },
  canViewTransactionAccount: {
    name: 'View transaction accounts',
    description: 'Open cash, safe, bank, mobile money, and card transaction account balances.',
  },
  canUseOwnCashAccount: {
    name: 'Use own assigned cash till',
    description: 'Use only the cash till assigned to this staff member for cash collections, expenses, payables, withdrawals, and cash journal movements.',
  },
  canUseOtherStaffCashAccount: {
    name: 'Use other staff cash tills',
    description: 'Use a cash till assigned to another staff member. This does not allow safe, bank, mobile money, or card accounts.',
  },
  canUseSafeAccount: {
    name: 'Use safe accounts',
    description: 'Use safe or vault transaction accounts for payments, collections, withdrawals, and journal movements.',
  },
  canUseBankAccount: {
    name: 'Use bank accounts',
    description: 'Use bank transaction accounts for bank or cheque payments, collections, and journal movements.',
  },
  canUseMobileMoneyAccount: {
    name: 'Use mobile money accounts',
    description: 'Use mobile money transaction accounts for mobile money collections, payments, and journal movements.',
  },
  canUseCardAccount: {
    name: 'Use card accounts',
    description: 'Use card or POS clearing transaction accounts for card payments and journal movements.',
  },
  canCreateTransactionAccount: {
    name: 'Create transaction accounts',
    description: 'Create cash tills, safe accounts, bank accounts, mobile money accounts, and card accounts.',
  },
  canEditTransactionAccount: {
    name: 'Edit transaction accounts',
    description: 'Update transaction account details, status, assignment, and balances where allowed.',
  },
  canDeleteTransactionAccount: {
    name: 'Deactivate transaction accounts',
    description: 'Deactivate transaction accounts that should no longer be used.',
  },
  canCreateWithdrawal: {
    name: 'Record customer withdrawals',
    description: 'Record money withdrawn by customers from receivables and update the linked transaction account.',
  },
  canUseCash: {
    name: 'Use own cash payment method',
    description: 'Select cash when recording sales, expenses, payables, receivables, or salary payments through the user assigned cash till.',
  },
  canUseMobileMoney: {
    name: 'Use mobile money payment method',
    description: 'Select mobile money when recording sales, expenses, payables, receivables, or salary payments.',
  },
  canUseBank: {
    name: 'Use bank payment method',
    description: 'Select bank or bank transfer when recording sales, expenses, payables, receivables, or salary payments.',
  },
  canUseCard: {
    name: 'Use card payment method',
    description: 'Select card payments in supported payment screens.',
  },
  canViewPayments: {
    name: 'View JibuSales Pay transactions',
    description: 'View payment transactions, statuses and the JibuSales Pay overview.',
  },
  canCreatePayments: {
    name: 'Collect payments via JibuSales Pay',
    description: 'Initiate mobile money, card and QR payment requests for customers.',
  },
  canRefundPayments: {
    name: 'Refund JibuSales Pay payments',
    description: 'Issue refunds against successful payment transactions where the provider supports them.',
  },
  canManagePaymentAccounts: {
    name: 'Manage payment provider accounts',
    description: 'Connect and configure mobile money, card and QR provider accounts for the business.',
  },
  canViewPaymentDevices: {
    name: 'View payment devices',
    description: 'View registered payment terminals and SoftPOS devices.',
  },
  canViewPaymentSettlements: {
    name: 'View settlements & reconciliation',
    description: 'View provider settlements, fees and reconciliation status.',
  },
};

const JIBUSALES_PAY_PERMISSION_KEYS = new Set([
  'canViewPayments', 'canCreatePayments', 'canRefundPayments',
  'canManagePaymentAccounts', 'canCreatePaymentAccount', 'canEditPaymentAccount',
  'canViewPaymentDevices', 'canViewPaymentSettlements',
]);

const PERMISSION_CATEGORY_OVERRIDES = {
  canViewWards: 'clinic_wards', canCreateWards: 'clinic_wards', canEditWards: 'clinic_wards',
  canViewAdmissions: 'clinic_wards', canCreateAdmissions: 'clinic_wards', canEditAdmissions: 'clinic_wards',
  canViewLabCatalog: 'lab_catalog', canManageLabCatalog: 'lab_catalog', canResultLabOrders: 'lab_catalog',
  canViewInsuranceClaims: 'clinic_claims', canCreateInsuranceClaims: 'clinic_claims', canEditInsuranceClaims: 'clinic_claims',
  canManageClinicalSafety: 'clinical_safety',
  canViewHospitalBilling: 'hospital_billing', canCreateHospitalBilling: 'hospital_billing', canEditHospitalBilling: 'hospital_billing',
  canViewHospitalReports: 'clinic_management',
  canCollectBarPayments: 'bar_orders',
  canAdjustOrderItems: 'bar_orders',
  canViewBarTables: 'bar_tables', canCreateBarTables: 'bar_tables', canEditBarTables: 'bar_tables', canDeleteBarTables: 'bar_tables', canMergeBarTables: 'bar_tables',
  canViewBarServers: 'bar_servers', canCreateBarServers: 'bar_servers', canEditBarServers: 'bar_servers', canDeleteBarServers: 'bar_servers', canDeactivateBarServer: 'bar_servers', canReactivateBarServer: 'bar_servers',
  canViewBarReservations: 'bar_reservations', canCreateBarReservations: 'bar_reservations', canEditBarReservations: 'bar_reservations', canCancelBarReservations: 'bar_reservations', canDeleteBarReservations: 'bar_reservations',
  canViewBarPromotions: 'bar_promotions', canCreateBarPromotions: 'bar_promotions', canEditBarPromotions: 'bar_promotions', canDeleteBarPromotions: 'bar_promotions',
  canViewBarRecipes: 'bar_recipes', canCreateBarRecipes: 'bar_recipes', canEditBarRecipes: 'bar_recipes', canDeleteBarRecipes: 'bar_recipes',
  canViewBarCombos: 'bar_combos', canCreateBarCombos: 'bar_combos', canEditBarCombos: 'bar_combos', canDeleteBarCombos: 'bar_combos', canSplitBarBills: 'bar_orders',
  canViewBarDeliveries: 'bar_deliveries', canCreateBarDeliveries: 'bar_deliveries', canEditBarDeliveries: 'bar_deliveries', canViewBarTips: 'bar_tips',
  canRecordHRSalary: 'hr_salaries',
  canRecordHROpeningBalance: 'hr_payroll',
  canCreateRentLateFee: 'property_management',
  canEditRentLateFee: 'property_management',
  canDeleteRentLateFee: 'property_management',
  canViewFinancialServices: 'financial_services',
  canCreateFinancialProvider: 'financial_services',
  canEditFinancialProvider: 'financial_services',
  canCreateFinancialServiceRecord: 'financial_services',
  canEditFinancialServiceRecord: 'financial_services',
  canCreateFinancialServiceCustomer: 'financial_services',
  canEditFinancialServiceCustomer: 'financial_services',
  canCreateFinancialServiceFloat: 'financial_services',
  canEditFinancialServiceFloat: 'financial_services',
  canCreateFinancialServiceReconciliation: 'financial_services',
  canEditFinancialServicesAccounts: 'financial_services',
  canViewFinancialServiceRecords: 'financial_services',
  canViewFinancialServiceProviders: 'financial_services',
  canViewFinancialServiceCustomers: 'financial_services',
  canViewFinancialServiceFloatAccounts: 'financial_services',
  canViewFinancialServiceReports: 'financial_services',
  canViewFinancialServicesAccounts: 'financial_services',
  canCreateFinancialServiceDeposit: 'financial_services',
  canCreateFinancialServiceWithdrawal: 'financial_services',
  canCreateFinancialServiceTransfer: 'financial_services',
  canCreateFinancialServiceBillPayment: 'financial_services',
  canCreateFinancialServiceCommission: 'financial_services',
  canCreateFinancialServiceIncome: 'financial_services',
  canReverseFinancialServiceRecord: 'financial_services',
  canPostFinancialServiceRecords: 'financial_services',
  canCloseFinancialServiceDay: 'financial_services',
  canSettleFinancialServiceCommissions: 'financial_services',
  canViewSMS: 'communication', canSendSMS: 'communication', canCreateSMS: 'communication', canEditSMS: 'communication', canCancelSMS: 'communication', canDeleteSMS: 'communication',
  canViewSMSMessages: 'communication', canViewSMSTemplates: 'communication', canViewSMSCampaigns: 'communication', canViewSMSReports: 'communication',
  canRetrySMS: 'communication', canLaunchSMSCampaign: 'communication', canCreateSMSTemplate: 'communication', canCreateSMSCampaign: 'communication',
  canEditSMSTemplate: 'communication', canCancelSMSMessage: 'communication', canCancelSMSCampaign: 'communication', canDeleteSMSTemplate: 'communication',
};

function permissionCategoryForKey(key) {
  if (PERMISSION_CATEGORY_OVERRIDES[key]) return PERMISSION_CATEGORY_OVERRIDES[key];
  if (JIBUSALES_PAY_PERMISSION_KEYS.has(key)) return 'jibusales_pay';
  const report = REPORT_PERMISSION_ITEMS.find(([id]) => reportPermissionKey(id) === key);
  if (report) return report[2];
  if (key === 'canPaySubscriptionInvoice') return 'subscription_billing';
  if (key === 'canViewTeamMessaging' || key === 'canSendTeamMessages') return 'team_messaging';
  if (key.includes('Procurement') || key.includes('SupplierNetwork') || key.includes('Marketplace')) return 'procurement';
  if (key.startsWith('canViewBar') || key.startsWith('canCreateBar') || key.startsWith('canEditBar') || key.startsWith('canDeleteBar') || key.startsWith('canCancelBar')) {
    if (key.includes('Queue')) return 'bar_operations';
    return key.includes('Menu') ? 'bar_menu' : 'bar_orders';
  }
  if (key.includes('Clinic')) {
    if (key.includes('Patient')) return 'clinic_patients';
    if (key.includes('Appointment')) return 'clinic_appointments';
    if (key.includes('Encounter')) return 'clinic_encounters';
    if (key.includes('Prescription')) return 'clinic_prescriptions';
    return 'clinic_management';
  }
  if (key.includes('Pharmacy')) {
    if (key.includes('Catalogue')) return 'pharmacy_catalogue';
    if (key.includes('Batch')) return 'pharmacy_batches';
    return 'pharmacy_management';
  }
  if (key.includes('School')) {
    if (key.includes('Student')) return 'school_students';
    if (key.includes('Attendance')) return 'school_attendance';
    if (key.includes('Academic')) return 'school_academics';
    if (key.includes('Assessment')) return 'school_assessments';
    if (key.includes('Fee')) return 'school_fees';
    return 'education_management';
  }
  const servicePermission = SERVICE_PERMISSION_DEFINITIONS.find(p => p.id === key);
  if (servicePermission) return servicePermission.category;
  if (key === 'canViewDashboard' || key === 'canUseBusinessAI') return 'dashboard';
  if (key.includes('TransactionAccount') || [
    'canUseOwnCashAccount',
    'canUseOtherStaffCashAccount',
    'canUseSafeAccount',
    'canUseBankAccount',
    'canUseMobileMoneyAccount',
    'canUseCardAccount',
    'canUseOtherCashAccount',
    'canCreateWithdrawal',
  ].includes(key)) return 'transactions';
  if (key.startsWith('canUse')) return 'payment_methods';
  if (key.includes('Property') || key.includes('Properties') || key.includes('Tenanc') || key.includes('TenantPersonalDetails') || key.includes('TenantNotes') || key.includes('TenantNote') || key.includes('RentPayment') || key.includes('RentPromise') || key.includes('RentPeriod') || key.includes('TenantDeposit') || key.includes('OwnerPayout')) return 'property_management';
  if (key.includes('Report') || key === 'canExportReport') return 'reports';
  if (key.includes('Receipt')) return 'receipts';
  if (key.includes('Sale') || key.includes('Quotation') || key === 'canGiveDiscount') return 'sales';
  if (key.includes('Product') || key.includes('Stock') || key.includes('Storehouse') || key.includes('PriceHistory') || key === 'canImportInventory') return 'inventory';
  if (key.includes('Purchase')) return 'purchases';
  if (key.includes('Payable')) return 'payables';
  if (key.includes('Expense') || key === 'canViewStaffTillSheet') return 'expenses';
  if (key.includes('Customer') || key.includes('Receivable')) return 'customers';
  if (key.includes('Supplier')) return 'suppliers';
  if (key.includes('Staff')) return 'staff';
  if (key === 'canViewHR') return 'hr';
  if (key.includes('HREmployee')) return 'hr_employees';
  if (key.includes('HRStructure')) return 'hr_structure';
  if (key.includes('HRContracts')) return 'hr_contracts';
  if (key.includes('HRDocuments')) return 'hr_documents';
  if (key.includes('HRSalaries')) return 'hr_salaries';
  if (key.includes('HRAttendance')) return 'hr_attendance';
  if (key.includes('HRShifts')) return 'hr_shifts';
  if (key.includes('HRLeave')) return 'hr_leave';
  if (key.includes('HRPayroll')) return 'hr_payroll';
  if (key.includes('HR')) return 'hr';
  if (key.includes('Branch')) return 'branches';
  if (key.includes('Settings')) return 'settings';
  if (key.includes('Tax')) return 'tax';
  if (key.includes('ServiceBusiness')) return 'service_business';
  if (key.includes('Service')) return 'services';
  if (key.includes('Rental')) return 'rentals';
  if (key.includes('Planner')) return 'planner';
  if (key.includes('CRM')) return 'crm';
  if (key.includes('EmailMarketing') || key.includes('EmailCampaign')) return 'email_marketing';
  if (key.includes('Property') || key.includes('Properties') || key.includes('Tenanc') || key.includes('RentPayment') || key.includes('RentPromise') || key.includes('RentPeriod') || key.includes('TenantDeposit') || key.includes('OwnerPayout')) return 'property_management';
  if (key.includes('BarQueue')) return 'bar_operations';
  if (key.includes('SalonStylist')) return 'salon_stylists';
  if (key.includes('SalonChair')) return 'salon_chairs';
  if (key.includes('SalonCommission')) return 'salon_commissions';
  if (key.includes('Restaurant')) return 'restaurant';
  if (key.includes('FuelStation')) return 'fuel_station';
  if (key.includes('Manufacturing')) return 'manufacturing';
  if (key.includes('Agriculture')) return 'agriculture';
  if (key.includes('Communication') || key.includes('SMS')) return 'communication';
  if (key.includes('TransactionAccount') || key === 'canUseOtherCashAccount') return 'transactions';
  if (key.includes('FinancialYearClose')) return 'accounting';
  if (key.includes('Accounting') || key.includes('ChartOfAccounts') || key === 'canPostToProtectedAccounts') return 'accounting';
  return 'settings';
}

function permissionNameForKey(key) {
  if (PERMISSION_DETAIL_OVERRIDES[key]?.name) return PERMISSION_DETAIL_OVERRIDES[key].name;
  return String(key)
    .replace(/^can/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .replace(/\bH R\b/g, 'HR')
    .replace(/\bI D\b/g, 'ID')
    .replace(/\bC O G S\b/g, 'COGS');
}

export const PERMISSION_METADATA = Object.fromEntries(
  ALL_PERMISSION_KEYS.map((key) => [
    key,
    {
      id: key,
      name: permissionNameForKey(key),
      description: PERMISSION_DETAIL_OVERRIDES[key]?.description || `Allow this user to ${permissionNameForKey(key).toLowerCase()}.`,
      category: permissionCategoryForKey(key),
    },
  ])
);

// =====================================================
// Role defaults — ALL false for every role.
// No role gets auto-permissions. The business owner must
// explicitly assign permissions to every user including
// themselves via the Roles & Permissions page.
// Only saas_admin bypasses all checks (platform-level).
// =====================================================
export const ROLE_DEFAULTS = {
  owner: Object.fromEntries(ALL_PERMISSION_KEYS.map(k => [k, true])),
  manager: Object.fromEntries(ALL_PERMISSION_KEYS.map(k => [k, false])),
  accountant: Object.fromEntries(ALL_PERMISSION_KEYS.map(k => [k, false])),
  attendant: Object.fromEntries(ALL_PERMISSION_KEYS.map(k => [k, false])),
};

// =====================================================
// Normalize a permission record to the canonical permission-key shape.
// =====================================================
export function normalizePermissionRecord(permissionRecord = {}) {
  const normalized = {};
  for (const key of ALL_PERMISSION_KEYS) {
    normalized[key] = Boolean(permissionRecord?.[key] ?? false);
  }
  for (const [legacyKey, granularKeys] of Object.entries(LEGACY_COMBINED_PERMISSION_GRANTS)) {
    if (!normalized[legacyKey]) continue;
    for (const key of granularKeys) normalized[key] = true;
  }
  return normalized;
}

function hasFeatureAccessForTenant(tenantFeatures, featureNames = []) {
  if (!tenantFeatures || !Array.isArray(featureNames) || featureNames.length === 0) {
    return true;
  }

  const features = tenantFeatures instanceof Set ? tenantFeatures : new Set(tenantFeatures || []);
  const names = featureNames.filter(Boolean);

  const aliasesFor = (featureName) => {
    const value = String(featureName);
    const aliases = new Set([
      value,
      value.replace(/_/g, '-'),
      value.replace(/-/g, '_'),
    ]);

    const equivalentFeatures = {
      'fuel_station.tanks': ['fuel_station.pumps'],
      'fuel_station.pumps': ['fuel_station.tanks'],
      'service.car_wash': ['fuel_station.car_wash'],
      'fuel_station.car_wash': ['service.car_wash'],
      'service.garage': ['fuel_station.garage'],
      'fuel_station.garage': ['service.garage'],
      'service': ['service_business'],
      'service_business': ['service'],
    };

    for (const equivalent of equivalentFeatures[value] || []) {
      aliases.add(equivalent);
      aliases.add(equivalent.replace(/_/g, '-'));
      aliases.add(equivalent.replace(/-/g, '_'));
    }

    return aliases;
  };

  return names.some((featureName) => {
    if (!featureName) return true;
    return [...aliasesFor(featureName)].some((alias) => features.has(alias));
  });
}

export function permissionAllowedForTenant(permissionKey, tenantFeatures) {
  if (OWNER_CORE_PERMISSIONS.has(permissionKey)) return true;
  const mappedFeatures = PERMISSION_TO_FEATURES[permissionKey];
  return hasFeatureAccessForTenant(tenantFeatures, mappedFeatures);
}

// =====================================================
// Resolve the effective permissions for a user.
// The effective set is the union of any inherited/base permissions
// (for example from a plan template or a future override layer) plus
// the explicit user-permission record.
// =====================================================
export function resolveEffectivePermissions(user, permissionRecord = null, inheritedPermissions = [], tenantFeatures = null) {
  if (!user) return [];
  if (user.role === "saas_admin") {
    // SaaS admins get full access
    return ['*'];
  }
  if (user.role === "platform_staff") {
    // Platform staff get CRM permissions only if they have the platform permission
    const platformPerms = sanitizePlatformPermissions(permissionRecord?.platformPermissions);
    const hasCRMPermission = platformPerms.includes('manage_crm_marketing');
    if (hasCRMPermission) {
      return ["canViewCRM", "canCreateCRM", "canEditCRM", "canDeleteCRM"];
    }
    return [];
  }
  if (user.role === "owner") {
    const granted = new Set();
    for (const permissionKey of ALL_PERMISSION_KEYS) {
      if (OWNER_CORE_PERMISSIONS.has(permissionKey)) {
        granted.add(permissionKey);
        continue;
      }

      if (permissionAllowedForTenant(permissionKey, tenantFeatures)) {
        granted.add(permissionKey);
      }
    }
    return [...granted];
  }

  const granted = new Set();

  if (Array.isArray(inheritedPermissions)) {
    inheritedPermissions
      .filter((permission) => permission && !LEGACY_COMBINED_PERMISSION_KEYS.includes(permission) && !LEGACY_SERVICE_PERMISSION_KEYS.includes(permission) && !LEGACY_REPORT_GROUP_PERMISSION_KEYS.includes(permission) && permissionAllowedForTenant(permission, tenantFeatures))
      .forEach((permission) => granted.add(permission));
    for (const permission of inheritedPermissions) {
      if (!LEGACY_COMBINED_PERMISSION_GRANTS[permission]) continue;
      for (const key of LEGACY_COMBINED_PERMISSION_GRANTS[permission]) {
        if (permissionAllowedForTenant(key, tenantFeatures)) granted.add(key);
      }
    }
  }

  const normalized = normalizePermissionRecord(permissionRecord || {});
  for (const [key, enabled] of Object.entries(normalized)) {
    if (enabled && key.startsWith("can") && !LEGACY_COMBINED_PERMISSION_KEYS.includes(key) && !LEGACY_REPORT_GROUP_PERMISSION_KEYS.includes(key) && permissionAllowedForTenant(key, tenantFeatures)) {
      granted.add(key);
    }
  }

  // Preserve the old module-view grant as portfolio access; it does not imply
  // the newer collections, statement, or financial-action permissions.
  if (normalized.canViewPropertyManagement) granted.add('canViewPropertyPortfolio');

  for (const [legacyKey, granularKeys] of Object.entries(LEGACY_COMBINED_PERMISSION_GRANTS)) {
    const legacyGranted = normalized[legacyKey] || (Array.isArray(inheritedPermissions) && inheritedPermissions.includes(legacyKey));
    if (legacyGranted) for (const key of granularKeys) if (permissionAllowedForTenant(key, tenantFeatures)) granted.add(key);
  }
  if (normalized.canManageCustomerCreditLimit || normalized.canCreateCustomerCreditLimit || normalized.canEditCustomerCreditLimit) {
    granted.add('canViewCustomerCreditLimit');
  }

  // Sending requires access to the chat list and conversation history. Keep
  // the send grant independently assignable, but make its prerequisite explicit.
  if (granted.has('canSendTeamMessages')) granted.add('canViewTeamMessaging');

  return [...granted];
}

// =====================================================
// Resolve permissions for a user.
// - saas_admin: ALL permissions (platform-level full access)
// - owner: ALL permissions (business owner has full access)
// - Other roles: permissions come ONLY from the UserPermission table
// =====================================================
export function permissionsForUser(user, tenantFeatures = null) {
  if (user.role === "saas_admin") {
    // SaaS admins get full access
    return ['*'];
  }
  if (user.role === "owner") return resolveEffectivePermissions(user, null, [], tenantFeatures);
  // No role gets hardcoded permissions — must be explicitly assigned
  return [];
}
