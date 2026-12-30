// Permission-related constants
import { SERVICE_PERMISSION_DEFINITIONS, SERVICE_PERMISSION_CATEGORIES } from '@/lib/servicePermissions'

export interface Permission {
  id: string
  name: string
  description: string
  category: string
  /** Whether this permission is for platform-level (SaaS Admin) only */
  isPlatformLevel?: boolean
  /** Whether this permission accesses business data */
  accessesBusinessData?: boolean
}

export interface Role {
  id: string
  name: string
  description: string
  permissions: string[]
  isSystem: boolean
  /** Whether this role is a platform-level role (SaaS Admin) */
  isPlatformRole?: boolean
}

// Permission categories
export const permissionCategories = [
  { id: 'platform', name: 'Platform Management', description: 'SaaS platform administration' },
  { id: 'tenants', name: 'Tenant Management', description: 'Business tenant management' },
  { id: 'dashboard', name: 'Dashboard' },
  { id: 'sales', name: 'Sales' },
  { id: 'purchases', name: 'Purchases / Payables' },
  { id: 'inventory', name: 'Inventory' },
  { id: 'expenses', name: 'Expenses' },
  { id: 'customers', name: 'Customers / Receivables' },
  { id: 'suppliers', name: 'Suppliers' },
  { id: 'procurement', name: 'Procurement Network' },
  { id: 'reports', name: 'Reports' },
  { id: 'users', name: 'Staff & Access' },
  { id: 'hr', name: 'HR Management' },
  { id: 'branches', name: 'Branches' },
  { id: 'settings', name: 'Settings' },
  { id: 'receipts', name: 'Receipts' },
  { id: 'tax', name: 'Tax' },
  { id: 'services', name: 'Services' },
  { id: 'rentals', name: 'Rentals' },
  { id: 'planner', name: 'Planner' },
  { id: 'crm', name: 'CRM' },
  { id: 'email_marketing', name: 'Email Marketing' },
  { id: 'property_management', name: 'Property Management' },
  { id: 'restaurant', name: 'Restaurant & Bar' },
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
  { id: 'school_care', name: 'School Care & Transport' },
  { id: 'bar_operations', name: 'Bar Operations' },
  { id: 'fuel_station', name: 'Fuel Station' },
  { id: 'manufacturing', name: 'Manufacturing' },
  { id: 'agriculture', name: 'Agriculture' },
  { id: 'clinic_management', name: 'Clinic Management' },
  ...SERVICE_PERMISSION_CATEGORIES,
  { id: 'communication', name: 'Communication' },
  { id: 'team_messaging', name: 'Team Messaging' },
  { id: 'accounting', name: 'Accounting' },
  { id: 'financial_services', name: 'Financial Services' },
  { id: 'transactions', name: 'Transaction Accounts & Cash Movements' },
  { id: 'billing', name: 'Billing & Subscription' },
]

// All permissions
export const permissions: Permission[] = [
  // Platform Management (SaaS Admin only - no business data access)
  { id: 'platform_admin', name: 'JibuSales Admin', description: 'Full platform administration access', category: 'platform', isPlatformLevel: true },
  { id: 'view_all_tenants', name: 'View All Tenants', description: 'View all business tenants', category: 'tenants', isPlatformLevel: true },
  { id: 'manage_tenants', name: 'Manage Tenants', description: 'Create, edit, delete business tenants', category: 'tenants', isPlatformLevel: true },
  { id: 'suspend_tenants', name: 'Suspend Tenants', description: 'Suspend or activate business tenants', category: 'tenants', isPlatformLevel: true },
  { id: 'view_tenant_billing', name: 'View Tenant Billing', description: 'View tenant subscription and billing', category: 'billing', isPlatformLevel: true },
  { id: 'manage_tenant_billing', name: 'Manage Tenant Billing', description: 'Manage tenant subscriptions and payments', category: 'billing', isPlatformLevel: true },
  { id: 'invite_business_owners', name: 'Invite Business Owners', description: 'Send invitations to create business owner accounts', category: 'tenants', isPlatformLevel: true },
  { id: 'view_platform_analytics', name: 'View Platform Analytics', description: 'View platform-wide analytics and metrics', category: 'platform', isPlatformLevel: true },
  { id: 'manage_plans', name: 'Manage Subscription Plans', description: 'Create and edit subscription plans', category: 'billing', isPlatformLevel: true },
  { id: 'view_platform_users', name: 'View Platform Users', description: 'View all users across platform', category: 'users', isPlatformLevel: true },
  
  // Business Data Permissions (Tenant-level only)
  // Dashboard
  { id: 'canViewDashboard', name: 'View Dashboard', description: 'View dashboard overview', category: 'dashboard', accessesBusinessData: true },
  
  // Sales
  { id: 'canViewSale', name: 'View Sales', description: 'View sales list and details', category: 'sales', accessesBusinessData: true },
  { id: 'canCreateSale', name: 'Create Sales', description: 'Create new sales', category: 'sales', accessesBusinessData: true },
  { id: 'canEditSale', name: 'Edit Sales', description: 'Edit existing sales', category: 'sales', accessesBusinessData: true },
  { id: 'canDeleteSale', name: 'Delete Sales', description: 'Delete sales records', category: 'sales', accessesBusinessData: true },
  { id: 'canRefundSale', name: 'Process Refunds', description: 'Process sales refunds', category: 'sales', accessesBusinessData: true },
  { id: 'canViewQuotation', name: 'View Quotations', description: 'View customer quotations and their status', category: 'sales', accessesBusinessData: true },
  { id: 'canCreateQuotation', name: 'Create Quotations', description: 'Prepare quotations without affecting stock or accounting', category: 'sales', accessesBusinessData: true },
  { id: 'canEditQuotation', name: 'Edit Quotations', description: 'Edit draft or sent quotations', category: 'sales', accessesBusinessData: true },
  { id: 'canDeleteQuotation', name: 'Delete Quotations', description: 'Delete draft quotations before acceptance', category: 'sales', accessesBusinessData: true },
  { id: 'canSendQuotation', name: 'Send/share Quotations', description: 'Email or share quotations with customers and record them as sent', category: 'sales', accessesBusinessData: true },
  { id: 'canAcceptQuotation', name: 'Accept Quotations', description: 'Record customer acceptance', category: 'sales', accessesBusinessData: true },
  { id: 'canDeclineQuotation', name: 'Decline Quotations', description: 'Record customer rejection of a sent quotation', category: 'sales', accessesBusinessData: true },
  { id: 'canCancelQuotation', name: 'Cancel Quotations', description: 'Cancel a quotation before it is converted', category: 'sales', accessesBusinessData: true },
  { id: 'canConvertQuotationToSale', name: 'Convert Quotations to Invoices', description: 'Post an accepted quotation as a customer invoice', category: 'sales', accessesBusinessData: true },
  
  // Purchases / Payables
  { id: 'canViewPurchase', name: 'View Purchases', description: 'View purchases list and details', category: 'purchases', accessesBusinessData: true },
  { id: 'canCreatePurchase', name: 'Create Purchases', description: 'Create new purchases', category: 'purchases', accessesBusinessData: true },
  { id: 'canEditPurchase', name: 'Edit Purchases', description: 'Edit existing purchases', category: 'purchases', accessesBusinessData: true },
  { id: 'canDeletePurchase', name: 'Delete Purchases', description: 'Delete purchase records', category: 'purchases', accessesBusinessData: true },
  
  // Payables
  { id: 'canViewPayable', name: 'View Payables', description: 'View payables list and details', category: 'purchases', accessesBusinessData: true },
  { id: 'canCreatePayable', name: 'Create Payables', description: 'Create new payables', category: 'purchases', accessesBusinessData: true },
  { id: 'canEditPayable', name: 'Edit Payables', description: 'Edit existing payables', category: 'purchases', accessesBusinessData: true },
  { id: 'canDeletePayable', name: 'Delete Payables', description: 'Delete payable records', category: 'purchases', accessesBusinessData: true },
  
  // Inventory
  { id: 'canViewProduct', name: 'View Inventory', description: 'View inventory list and details', category: 'inventory', accessesBusinessData: true },
  { id: 'canCreateProduct', name: 'Create Products', description: 'Add new inventory items', category: 'inventory', accessesBusinessData: true },
  { id: 'canViewPriceHistory', name: 'View Price History', description: 'View historical product selling price and cost price changes', category: 'inventory', accessesBusinessData: true },
  { id: 'canEditProduct', name: 'Edit Products', description: 'Edit inventory items', category: 'inventory', accessesBusinessData: true },
  { id: 'canDeleteProduct', name: 'Delete Products', description: 'Delete inventory items', category: 'inventory', accessesBusinessData: true },
  { id: 'canAdjustStock', name: 'Adjust Stock', description: 'Make stock adjustments', category: 'inventory', accessesBusinessData: true },
  { id: 'canTransferStock', name: 'Transfer Stock', description: 'Transfer stock between branches', category: 'inventory', accessesBusinessData: true },
  { id: 'canCreateStorehouse', name: 'Create Storehouse Locations', description: 'Create internal storehouse locations', category: 'inventory', accessesBusinessData: true },
  { id: 'canEditStorehouse', name: 'Edit Storehouse Locations', description: 'Edit storehouse locations', category: 'inventory', accessesBusinessData: true },
  { id: 'canDeleteStorehouse', name: 'Delete Storehouse Locations', description: 'Deactivate storehouse locations', category: 'inventory', accessesBusinessData: true },
  
  // Expenses
  { id: 'canViewExpense', name: 'View Expense Records', description: 'View expense records and details', category: 'expenses', accessesBusinessData: true },
  { id: 'canCreateExpense', name: 'Create Expense Records', description: 'Create new expense records', category: 'expenses', accessesBusinessData: true },
  { id: 'canEditExpense', name: 'Edit Expense Records', description: 'Edit existing expense records', category: 'expenses', accessesBusinessData: true },
  { id: 'canDeleteExpense', name: 'Delete Expense Records', description: 'Delete expense records', category: 'expenses', accessesBusinessData: true },
  { id: 'canViewStaffTillSheet', name: 'View Staff Till Sheet', description: 'View staff till sheet and cash movement summary', category: 'accounting', accessesBusinessData: true },
  
  // Customers / Receivables
  { id: 'canViewCustomer', name: 'View Customers', description: 'View customers list', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerPhone', name: 'View Customer Phone Numbers', description: 'View full customer phone numbers', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerEmail', name: 'View Customer Email Addresses', description: 'View customer email addresses', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerIdentity', name: 'View Customer Identity Documents', description: 'View customer profile photos and National ID images', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerAddress', name: 'View Customer Addresses', description: 'View customer physical addresses', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerBalance', name: 'View Customer Balances & Credit Limits', description: 'View opening/current balances, limits, and trust scores', category: 'customers', accessesBusinessData: true },
  { id: 'canCreateCustomerCreditLimit', name: 'Create Customer Credit Limits', description: 'Set an initial credit limit when creating a customer', category: 'customers', accessesBusinessData: true },
  { id: 'canEditCustomerCreditLimit', name: 'Edit Customer Credit Limits', description: 'Change an existing customer credit limit or credit account', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerSalesHistory', name: 'View Customer Sales History', description: 'View customer sales, items, amounts, and receipts', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerPaymentsHistory', name: 'View Customer Payment History', description: 'View customer payments, methods, amounts, and receipts', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerReturnsHistory', name: 'View Customer Returns History', description: 'View customer returns, returned items, and refunds', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerCreditNotesHistory', name: 'View Customer Credit Note History', description: 'View customer credit notes and adjustments', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerWithdrawalsHistory', name: 'View Customer Withdrawal History', description: 'View customer withdrawals and receipts', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerBusinessActivity', name: 'View Customer Service & Order Activity', description: 'View customer service and operational activity', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerNotes', name: 'View Customer Notes', description: 'View private notes on customer profiles', category: 'customers', accessesBusinessData: true },
  { id: 'canRecordCustomerPayment', name: 'Record Customer Payments', description: 'Settle customer receivables and invoice balances', category: 'customers', accessesBusinessData: true },
  { id: 'canViewCustomerWallet', name: 'View Customer Wallets', description: 'View wallet balances and transaction history', category: 'customers', accessesBusinessData: true },
  { id: 'canActivateCustomerWallet', name: 'Activate Customer Wallets', description: 'Activate a wallet for a customer', category: 'customers', accessesBusinessData: true },
  { id: 'canDepositCustomerWallet', name: 'Deposit to Customer Wallets', description: 'Record deposits with receipt and accounting entries', category: 'customers', accessesBusinessData: true },
  { id: 'canWithdrawCustomerWallet', name: 'Withdraw from Customer Wallets', description: 'Pay out verified wallet funds with accounting entries', category: 'customers', accessesBusinessData: true },
  { id: 'canPrintCustomerReceipts', name: 'Print & Download Customer Receipts', description: 'Reprint or download customer transaction receipts', category: 'customers', accessesBusinessData: true },
  { id: 'canCreateCustomer', name: 'Create Customers', description: 'Create new customers', category: 'customers', accessesBusinessData: true },
  { id: 'canEditCustomer', name: 'Edit Customers', description: 'Edit existing customers', category: 'customers', accessesBusinessData: true },
  { id: 'canDeleteCustomer', name: 'Delete Customers', description: 'Delete customer records', category: 'customers', accessesBusinessData: true },
  
  // Receivables
  { id: 'canViewReceivable', name: 'View Receivables', description: 'View receivables list and details', category: 'customers', accessesBusinessData: true },
  { id: 'canCreateReceivable', name: 'Create Receivables', description: 'Create new receivables', category: 'customers', accessesBusinessData: true },
  { id: 'canEditReceivable', name: 'Edit Receivables', description: 'Edit existing receivables', category: 'customers', accessesBusinessData: true },
  { id: 'canDeleteReceivable', name: 'Delete Receivables', description: 'Delete receivable records', category: 'customers', accessesBusinessData: true },
  { id: 'canViewReceivableReconciliation', name: 'View Receivable Reconciliation', description: 'View customer receipt mismatches and review history', category: 'customers', accessesBusinessData: true },
  { id: 'canReviewReceivableReconciliation', name: 'Review Receivable Reconciliation', description: 'Record an auditable review decision without changing financial records', category: 'customers', accessesBusinessData: true },
  { id: 'canApplyReceivableReconciliation', name: 'Apply Receivable Reconciliation', description: 'Apply verified receipt allocations without changing customer or cash balances', category: 'customers', accessesBusinessData: true },
  
  // Suppliers
  { id: 'canViewSupplier', name: 'View Suppliers', description: 'View suppliers list', category: 'suppliers', accessesBusinessData: true },
  { id: 'canCreateSupplier', name: 'Create Suppliers', description: 'Create new suppliers', category: 'suppliers', accessesBusinessData: true },
  { id: 'canEditSupplier', name: 'Edit Suppliers', description: 'Edit existing suppliers', category: 'suppliers', accessesBusinessData: true },
  { id: 'canDeleteSupplier', name: 'Delete Suppliers', description: 'Delete supplier records', category: 'suppliers', accessesBusinessData: true },
  { id: 'canViewProcurement', name: 'View Procurement Marketplace', description: 'Discover opted-in suppliers, marketplace offers, and open RFQs', category: 'procurement', accessesBusinessData: true },
  { id: 'canFollowMarketplaceSellers', name: 'Follow Marketplace Sellers', description: 'Follow visible sellers and receive updates when they publish listings, price changes, or campaigns', category: 'procurement', accessesBusinessData: true },
  { id: 'canEditMarketplaceSellerProfile', name: 'Edit Seller Marketplace Profile', description: 'Edit the business profile visible to buyers in the procurement marketplace', category: 'procurement', accessesBusinessData: true },
  { id: 'canRequestSupplierRelationship', name: 'Request Supplier Relationships', description: 'Send requests to connect with suppliers in the procurement network', category: 'procurement', accessesBusinessData: true },
  { id: 'canReviewProcurementRelationship', name: 'Review Supplier Relationships', description: 'Approve, reject, or suspend private supplier relationships', category: 'procurement', accessesBusinessData: true },
  { id: 'canCreateMarketplaceListing', name: 'Publish Marketplace Listings', description: 'Create and publish product or service offers to the selected marketplace audience', category: 'procurement', accessesBusinessData: true },
  { id: 'canChangeMarketplacePrice', name: 'Publish Marketplace Price Changes', description: 'Change offer prices and record the reason in price history', category: 'procurement', accessesBusinessData: true },
  { id: 'canCreateMarketplacePromotion', name: 'Publish Marketplace Promotions', description: 'Create time-limited promotions tied to your marketplace listings', category: 'procurement', accessesBusinessData: true },
  { id: 'canRunMarketplaceAds', name: 'Run Marketplace Sponsored Offers', description: 'Publish a sponsored placement tied to an active listing; does not authorize paid ad spend', category: 'procurement', accessesBusinessData: true },
  { id: 'canPauseMarketplaceCampaign', name: 'Pause Marketplace Campaigns', description: 'Pause active promotions and sponsored offers', category: 'procurement', accessesBusinessData: true },
  { id: 'canResumeMarketplaceCampaign', name: 'Resume Marketplace Campaigns', description: 'Resume paused promotions and sponsored offers', category: 'procurement', accessesBusinessData: true },
  { id: 'canCancelMarketplaceCampaign', name: 'Cancel Marketplace Campaigns', description: 'Cancel promotions and sponsored offers permanently', category: 'procurement', accessesBusinessData: true },
  { id: 'canCreateProcurementRFQ', name: 'Create Procurement RFQs', description: 'Create private or open requests for quotation', category: 'procurement', accessesBusinessData: true },
  { id: 'canRespondToProcurementRFQ', name: 'Respond to Procurement RFQs', description: 'Submit or revise quotes for authorised RFQs', category: 'procurement', accessesBusinessData: true },
  { id: 'canCreateProcurementOrder', name: 'Create Purchase Orders', description: 'Create purchase orders from selected supplier quotes', category: 'procurement', accessesBusinessData: true },
  { id: 'canSelectProcurementQuote', name: 'Select Procurement Quotes', description: 'Select a supplier quote to proceed with a purchase order', category: 'procurement', accessesBusinessData: true },
  { id: 'canApproveProcurementOrder', name: 'Approve Purchase Orders', description: 'Approve purchase orders before sending them to suppliers', category: 'procurement', accessesBusinessData: true },
  { id: 'canAcknowledgeProcurementOrder', name: 'Acknowledge Purchase Orders', description: 'Accept or reject purchase orders addressed to this supplier', category: 'procurement', accessesBusinessData: true },
  { id: 'canReceiveProcurementGoods', name: 'Receive Procurement Goods', description: 'Record partial or complete deliveries into branch stock', category: 'procurement', accessesBusinessData: true },
  { id: 'canSubmitProcurementInvoice', name: 'Submit Supplier Invoices', description: 'Submit invoices against acknowledged procurement orders', category: 'procurement', accessesBusinessData: true },
  { id: 'canReviewProcurementInvoice', name: 'Review Supplier Invoices (Legacy)', description: 'Legacy combined permission for invoice review', category: 'procurement', accessesBusinessData: true },
  { id: 'canApproveProcurementPayment', name: 'Confirm Buyer-Submitted Marketplace Repayments', description: 'Confirm repayments reported by a buyer before they reduce seller receivables', category: 'procurement', accessesBusinessData: true },
  { id: 'canViewProcurementInvoice', name: 'View Supplier Invoices', description: 'View supplier invoices and their details', category: 'procurement', accessesBusinessData: true },
  { id: 'canApproveProcurementInvoice', name: 'Approve Supplier Invoices', description: 'Approve supplier invoices for payment', category: 'procurement', accessesBusinessData: true },
  { id: 'canRejectProcurementInvoice', name: 'Reject Supplier Invoices', description: 'Reject supplier invoices and return them for correction', category: 'procurement', accessesBusinessData: true },
  { id: 'canRecordProcurementPayment', name: 'Record Seller-Received Marketplace Repayments', description: 'Record funds received by the seller into a permitted transaction account', category: 'procurement', accessesBusinessData: true },
  
  // Reports are granted per report from the backend permission schema.
  { id: 'canViewAuditReport', name: 'View Audit Reports', description: 'View audit log reports', category: 'reports', accessesBusinessData: true },
  { id: 'canExportReport', name: 'Export Reports', description: 'Export reports to file', category: 'reports', accessesBusinessData: true },
  
  // Staff (Tenant-level)
  { id: 'canViewStaff', name: 'View Staff', description: 'View staff list', category: 'users', accessesBusinessData: true },
  { id: 'canCreateStaff', name: 'Create Staff', description: 'Add new staff members', category: 'users', accessesBusinessData: true },
  { id: 'canEditStaff', name: 'Edit Staff', description: 'Edit staff details', category: 'users', accessesBusinessData: true },
  { id: 'canEditStaffPermissions', name: 'Assign Staff Permissions', description: 'Assign and update staff permission sets', category: 'users', accessesBusinessData: true },
  { id: 'canEditWorkingHours', name: 'Edit Business Working Hours', description: 'Change business working hours, timezone and locale defaults', category: 'users', accessesBusinessData: true },
  { id: 'canDeleteStaff', name: 'Delete Staff', description: 'Delete staff members', category: 'users', accessesBusinessData: true },

  // HR Management
  { id: 'canViewHR', name: 'View HR Management', description: 'Open HR dashboard and view HR records', category: 'hr', accessesBusinessData: true },
  { id: 'canRecordHRSalary', name: 'Record HR Salary Changes', description: 'Record employee salary history and wage changes', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHREmployeesForAttendance', name: 'View Employees for Attendance', description: 'View employee names and staff numbers only in Check In/Out', category: 'hr', accessesBusinessData: true },
  { id: 'canCreateHREmployee', name: 'Create HR Employees', description: 'Create HR employee profiles', category: 'hr', accessesBusinessData: true },
  { id: 'canEditHREmployee', name: 'Edit HR Employees', description: 'Edit HR employee profiles and status', category: 'hr', accessesBusinessData: true },
  { id: 'canDeleteHREmployee', name: 'Delete HR Employees', description: 'Deactivate HR employee profiles', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRContracts', name: 'View HR Contracts', description: 'View employee contracts', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRDocuments', name: 'View HR Documents', description: 'View employee documents', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRSalaries', name: 'View HR Salaries', description: 'View employee salary records', category: 'hr', accessesBusinessData: true },
  { id: 'canEditHRPayrollSettings', name: 'Edit HR Payroll Setup', description: 'Configure HR payroll account mappings and payroll accounting setup', category: 'hr', accessesBusinessData: true },
  { id: 'canRecordHROpeningBalance', name: 'Record Employee Opening Balances', description: 'Record opening salary and deduction balances for employees', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRAttendance', name: 'View HR Attendance', description: 'View attendance records', category: 'hr', accessesBusinessData: true },
  { id: 'canRecordHRAttendance', name: 'Record Employee Check-In/Out', description: 'Allow a receptionist or supervisor to check employees in and out without payroll access', category: 'hr', accessesBusinessData: true },
  { id: 'canRecordOwnHRAttendance', name: 'Record Own Check-In/Out', description: 'Allow a staff member to check in and out only their linked employee profile', category: 'hr', accessesBusinessData: true },
  { id: 'canEditHRAttendance', name: 'Edit HR Attendance', description: 'Correct attendance records after check-in/check-out', category: 'hr', accessesBusinessData: true },
  { id: 'canDeleteHRAttendance', name: 'Delete HR Attendance', description: 'Delete incorrect attendance records', category: 'hr', accessesBusinessData: true },
  { id: 'canImportHRAttendance', name: 'Import HR Attendance', description: 'Upload attendance records in bulk', category: 'hr', accessesBusinessData: true },
  { id: 'canConfigureHRAttendance', name: 'Configure HR Attendance', description: 'Change QR, biometric, branch, overtime, and attendance rules', category: 'hr', accessesBusinessData: true },
  { id: 'canApproveHRAttendance', name: 'Approve HR Attendance', description: 'Approve attendance records', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRShifts', name: 'View HR Shifts', description: 'View shifts and assignments', category: 'hr', accessesBusinessData: true },
  { id: 'canAssignHRShifts', name: 'Assign HR Shifts', description: 'Assign shifts to employees', category: 'hr', accessesBusinessData: true },
  { id: 'canApproveHRShifts', name: 'Approve HR Shifts', description: 'Approve shift changes and swaps', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRLeave', name: 'View HR Leave', description: 'View leave requests and balances', category: 'hr', accessesBusinessData: true },
  { id: 'canRequestHRLeave', name: 'Request HR Leave', description: 'Create and submit leave requests', category: 'hr', accessesBusinessData: true },
  { id: 'canApproveHRLeave', name: 'Approve HR Leave', description: 'Approve or reject leave requests', category: 'hr', accessesBusinessData: true },
  { id: 'canViewHRPayroll', name: 'View HR Payroll', description: 'View payroll and salary payable information', category: 'hr', accessesBusinessData: true },
  { id: 'canCreateHRPayroll', name: 'Create Payroll Drafts', description: 'Prepare payroll records and calculate earnings, deductions, PAYE, and social security amounts', category: 'hr', accessesBusinessData: true },
  { id: 'canApproveHRPayroll', name: 'Approve Payroll', description: 'Approve payroll drafts before posting', category: 'hr', accessesBusinessData: true },
  { id: 'canPostHRPayroll', name: 'Post Payroll To Accounting', description: 'Create accounting entries for payroll, deductions, payables, and recoveries', category: 'hr', accessesBusinessData: true },
  { id: 'canPayHRPayroll', name: 'Pay Salaries', description: 'Record salary payments from permitted payment accounts', category: 'hr', accessesBusinessData: true },
  
  // Branches
  { id: 'canViewBranch', name: 'View Branches', description: 'View branches list', category: 'branches', accessesBusinessData: true },
  { id: 'canCreateBranch', name: 'Create Branches', description: 'Create new branches', category: 'branches', accessesBusinessData: true },
  { id: 'canEditBranch', name: 'Edit Branches', description: 'Edit existing branches', category: 'branches', accessesBusinessData: true },
  { id: 'canDeleteBranch', name: 'Delete Branches', description: 'Delete branches', category: 'branches', accessesBusinessData: true },
  
  // Settings (Tenant-level)
  { id: 'canViewSettings', name: 'View Settings', description: 'View settings', category: 'settings', accessesBusinessData: true },
  { id: 'canEditSettings', name: 'Edit Settings', description: 'Modify settings', category: 'settings', accessesBusinessData: true },
  
  // Receipts
  { id: 'canViewReceipt', name: 'View Receipts', description: 'View and print receipts', category: 'receipts', accessesBusinessData: true },
  { id: 'canCreateReceipt', name: 'Create Receipts', description: 'Generate receipts', category: 'receipts', accessesBusinessData: true },
  { id: 'canPrintReceipt', name: 'Print Receipts', description: 'Print, reprint, and download receipts', category: 'receipts', accessesBusinessData: true },
  
  // Discounts
  { id: 'canGiveDiscount', name: 'Give Discounts', description: 'Apply discounts to sales', category: 'sales', accessesBusinessData: true },
  
  // Tax
  { id: 'canViewTax', name: 'View Tax', description: 'View tax settings', category: 'tax', accessesBusinessData: true },
  { id: 'canCreateTax', name: 'Create Tax Components', description: 'Create tax components and rates', category: 'tax', accessesBusinessData: true },
  { id: 'canEditTax', name: 'Edit Tax Components', description: 'Edit tax components, rates and e-invoicing configuration', category: 'tax', accessesBusinessData: true },
  { id: 'canDeleteTax', name: 'Delete Tax Components', description: 'Delete tax components', category: 'tax', accessesBusinessData: true },

  // Services
  { id: 'canViewService', name: 'View Services', description: 'View service items', category: 'services', accessesBusinessData: true },
  { id: 'canCreateServiceCategory', name: 'Create Service Categories', description: 'Create service categories', category: 'services', accessesBusinessData: true },
  { id: 'canEditServiceCategory', name: 'Edit Service Categories', description: 'Edit service categories', category: 'services', accessesBusinessData: true },
  { id: 'canDeleteServiceCategory', name: 'Delete Service Categories', description: 'Delete service categories', category: 'services', accessesBusinessData: true },
  { id: 'canCreateService', name: 'Create Services', description: 'Create new service items', category: 'services', accessesBusinessData: true },
  { id: 'canEditService', name: 'Edit Services', description: 'Edit existing service items', category: 'services', accessesBusinessData: true },
  { id: 'canDeleteService', name: 'Delete Services', description: 'Delete service items', category: 'services', accessesBusinessData: true },

  // Rentals / Hire
  { id: 'canViewRental', name: 'View Rentals', description: 'View rental/hire records', category: 'rentals', accessesBusinessData: true },
  { id: 'canCreateRental', name: 'Create Rentals', description: 'Hire out items to customers', category: 'rentals', accessesBusinessData: true },
  { id: 'canEditRental', name: 'Edit Rentals', description: 'Edit existing rental records', category: 'rentals', accessesBusinessData: true },
  { id: 'canDeleteRental', name: 'Cancel Rentals', description: 'Cancel rental bookings', category: 'rentals', accessesBusinessData: true },
  { id: 'canViewRentalCreditNotes', name: 'View Rental Credit Notes', description: 'View booking-linked rental adjustments and outstanding refunds', category: 'rentals', accessesBusinessData: true },
  { id: 'canCreateRentalCreditNote', name: 'Issue Rental Credit Notes', description: 'Issue a booking-linked adjustment and post the accounting impact', category: 'rentals', accessesBusinessData: true },
  { id: 'canEditRentalCreditNote', name: 'Cancel Rental Credit Notes', description: 'Cancel an unrefunded rental credit note and reverse its journal entry', category: 'rentals', accessesBusinessData: true },
  { id: 'canRefundRentalCreditNote', name: 'Refund Rental Credit Notes', description: 'Refund an outstanding rental credit from a permitted transaction account', category: 'rentals', accessesBusinessData: true },
  { id: 'canProcessRentalReturn', name: 'Process Returns', description: 'Process return of hired items', category: 'rentals', accessesBusinessData: true },
  { id: 'canGenerateRentalContract', name: 'Generate rental contract drafts', description: 'Use AI to draft and save rental agreements for review', category: 'rentals', accessesBusinessData: true },
  { id: 'canViewPlanner', name: 'View Planner', description: 'View your planner tasks, appointments, notes, goals, and reminders', category: 'planner', accessesBusinessData: true },
  { id: 'canCreatePlannerEntry', name: 'Create Planner Entries', description: 'Create planner tasks, appointments, notes, goals and habits', category: 'planner', accessesBusinessData: true },
  { id: 'canEditPlannerEntry', name: 'Edit Planner Entries', description: 'Edit and share planner entries', category: 'planner', accessesBusinessData: true },
  { id: 'canDeletePlannerEntry', name: 'Delete Planner Entries', description: 'Delete planner entries', category: 'planner', accessesBusinessData: true },
  { id: 'canViewCRM', name: 'View CRM', description: 'View CRM contacts, prospects, pipeline, activities, support cases, and campaigns', category: 'crm', accessesBusinessData: true },
  { id: 'canCreateCRM', name: 'Create CRM records', description: 'Create prospects, interactions, support cases, and campaign drafts', category: 'crm', accessesBusinessData: true },
  { id: 'canEditCRM', name: 'Edit CRM records', description: 'Edit CRM records and share records you own with selected teammates', category: 'crm', accessesBusinessData: true },
  { id: 'canDeleteCRM', name: 'Delete CRM records', description: 'Delete CRM workspace records', category: 'crm', accessesBusinessData: true },
  { id: 'canViewEmailMarketing', name: 'View Email Marketing', description: 'View email marketing campaigns and templates', category: 'email_marketing', accessesBusinessData: true },
  { id: 'canCreateEmailCampaign', name: 'Create Email Campaigns', description: 'Create and send email marketing campaigns', category: 'email_marketing', accessesBusinessData: true },
  { id: 'canEditEmailCampaign', name: 'Edit Email Campaigns', description: 'Edit existing email marketing campaigns', category: 'email_marketing', accessesBusinessData: true },
  { id: 'canDeleteEmailCampaign', name: 'Delete Email Campaigns', description: 'Delete email marketing campaigns', category: 'email_marketing', accessesBusinessData: true },
  { id: 'canViewPropertyManagement', name: 'Property Management (Legacy)', description: 'Legacy portfolio access; collections and statements require their dedicated permissions', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertyPortfolio', name: 'View Property Portfolio', description: 'View owners, properties, units, tenancy details, occupancy, and portfolio summaries', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertyCollections', name: 'View Property Collections', description: 'View rent/deposit payment history and reprint receipts', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertyStatements', name: 'View Tenancy Statements', description: 'Open and print tenant rent statements', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewTenantPersonalDetails', name: 'View Tenant Household Details', description: 'View optional marital, spouse, children, household size, and origin details', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateTenantPersonalDetails', name: 'Record Tenant Household Details', description: 'Record optional household details on tenancy agreements', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditTenantPersonalDetails', name: 'Edit Tenant Household Details', description: 'Edit optional household details on tenancy agreements', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateTenancies', name: 'Create Tenancies', description: 'Create agreements and assign tenants to vacant units', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditTenancies', name: 'Edit Tenancy Details', description: 'Edit tenant details, tenancy terms, rent schedule, and agreement information', category: 'property_management', accessesBusinessData: true },
  { id: 'canEndTenancies', name: 'End Tenancies', description: 'End active agreements after reviewing outstanding rent', category: 'property_management', accessesBusinessData: true },
  { id: 'canWriteOffRentCharges', name: 'Write Off Rent Arrears', description: 'Forgive outstanding rent balances with a reason; posts a bad-debt or owner-payable reversal and keeps it visible on statements', category: 'property_management', accessesBusinessData: true },
  { id: 'canRecordRentPayment', name: 'Record Rent Payments', description: 'Record rent receipts and allocate to rent periods', category: 'property_management', accessesBusinessData: true },
  { id: 'canRecordTenantDeposit', name: 'Record Tenant Deposits', description: 'Collect security deposits as liabilities', category: 'property_management', accessesBusinessData: true },
  { id: 'canRefundTenantDeposit', name: 'Refund Tenant Deposits', description: 'Refund held deposits with audited cash and ledger reversals', category: 'property_management', accessesBusinessData: true },
  { id: 'canVoidRentPayment', name: 'Void Rent Payments', description: 'Reverse a rent receipt with a reason', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewRentPaymentPlans', name: 'View Rent Payment Plans', description: 'View tenant repayment schedules, balances, installments, and payment history', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateRentPaymentPlans', name: 'Create Rent Payment Plans', description: 'Create tenant arrears repayment plans with balanced accounting reclassification', category: 'property_management', accessesBusinessData: true },
  { id: 'canCancelRentPaymentPlans', name: 'Cancel Rent Payment Plans', description: 'Cancel rent payment plans', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateRentLateFee', name: 'Create Rent Late Fees', description: 'Create per-tenancy late fee rules', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditRentLateFee', name: 'Edit Rent Late Fees', description: 'Edit late fee rules and let the system charge penalties on overdue rent', category: 'property_management', accessesBusinessData: true },
  { id: 'canDeleteRentLateFee', name: 'Delete Rent Late Fees', description: 'Delete late fee rules', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewRentPromises', name: 'View Tenant Payment Promises', description: 'View promises to pay, fulfillment history, and kept, partial, upcoming, or missed counts', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateRentPromise', name: 'Record Tenant Payment Promises', description: 'Record promises against unpaid rent and track outcomes from posted receipts without creating accounting entries', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditRentPromiseNotes', name: 'Edit Promise Notes', description: 'Edit promise context without changing the commitment or its accounting-related allocations', category: 'property_management', accessesBusinessData: true },
  { id: 'canAddRentPromiseFollowUps', name: 'Add Promise Follow-ups', description: 'Append a dated update linked to a specific payment promise', category: 'property_management', accessesBusinessData: true },
  { id: 'canCompleteRentPromiseFollowUps', name: 'Complete Promise Follow-ups', description: 'Mark an open promise follow-up complete with an audit trail', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewTenantNotes', name: 'View Tenant Communication Notes', description: 'View tenant communication history, follow-up priorities, and completion status', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditTenantNotes', name: 'Edit Tenant Communication Notes', description: 'Edit existing tenant communication notes and follow-up details', category: 'property_management', accessesBusinessData: true },
  { id: 'canCompleteTenantNotes', name: 'Complete Tenant Follow-ups', description: 'Mark an open tenant follow-up as completed', category: 'property_management', accessesBusinessData: true },
  { id: 'canAddTenantNoteFollowUps', name: 'Add Tenant Note Follow-ups', description: 'Append dated follow-up entries to an existing tenant communication note', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertyReports', name: 'View Property Reports', description: 'View rent collection, balances, arrears, and statements', category: 'property_management', accessesBusinessData: true },
  { id: 'canRecordOwnerPayout', name: 'Record Landlord Payouts', description: 'Pay collected rent to property owners and record cash and payable movements', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertySales', name: 'View Plot Sales', description: 'View plot contracts, installments, receipts, and outstanding balances', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreatePropertySale', name: 'Create Plot Sales', description: 'Create owned-land or brokered-land sale contracts with full or installment payment terms', category: 'property_management', accessesBusinessData: true },
  { id: 'canRecordPropertySalePayment', name: 'Record Plot Sale Payments', description: 'Receive buyer payments to permitted transaction accounts and issue receipts', category: 'property_management', accessesBusinessData: true },
  { id: 'canVoidPropertySalePayment', name: 'Reverse Plot Sale Payments', description: 'Void a receipt with a balanced cash, receivable, and installment reversal', category: 'property_management', accessesBusinessData: true },
  { id: 'canCancelPropertySale', name: 'Cancel Plot Sales', description: 'Cancel contracts that have no posted payments and reverse their journals', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewPropertyLandPurchases', name: 'View Plot Purchases', description: 'View owned plot acquisition records, supplier balances, payment history, and receipts', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreatePropertyLandInventory', name: 'Record Plot Inventory', description: 'Record owned-plot inventory and opening cost basis', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditPropertyLandInventory', name: 'Edit Plot Inventory Cost', description: 'Edit the cost basis of plots owned by the property business', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreatePropertyLandPurchase', name: 'Record Plot Purchases', description: 'Record an owned plot purchase and post inventory cost, cash, and supplier payable', category: 'property_management', accessesBusinessData: true },
  { id: 'canRecordPropertyLandPurchasePayment', name: 'Pay Plot Suppliers', description: 'Record permitted transaction-account payments against plot purchase balances', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewMaintenanceRequests', name: 'View Maintenance Requests', description: 'View property maintenance requests, their status, priority, and resolution details.', category: 'property_management', accessesBusinessData: true },
  { id: 'canCreateMaintenanceRequests', name: 'Create Maintenance Requests', description: 'Create new maintenance requests for properties and tenancies.', category: 'property_management', accessesBusinessData: true },
  { id: 'canEditMaintenanceRequests', name: 'Edit Maintenance Requests', description: 'Update maintenance request details, assign work, change status, record costs, and add resolution notes.', category: 'property_management', accessesBusinessData: true },
  { id: 'canDeleteMaintenanceRequests', name: 'Delete Maintenance Requests', description: 'Remove maintenance requests from the system.', category: 'property_management', accessesBusinessData: true },
  { id: 'canViewTenancyDocuments', name: 'View Tenancy Documents', description: 'View and download lease agreements, contracts, and documents stored against a tenancy.', category: 'property_management', accessesBusinessData: true },
  { id: 'canUploadTenancyDocuments', name: 'Upload Tenancy Documents', description: 'Upload and store documents such as lease agreements and signed contracts against a tenancy.', category: 'property_management', accessesBusinessData: true },
  { id: 'canDeleteTenancyDocuments', name: 'Delete Tenancy Documents', description: 'Remove tenancy documents from the system.', category: 'property_management', accessesBusinessData: true },

  // Restaurant & Bar
  { id: 'canViewRestaurant', name: 'View Restaurant', description: 'Access restaurant & bar module', category: 'restaurant', accessesBusinessData: true },
  { id: 'canCreateRestaurant', name: 'Create Restaurant Records', description: 'Create restaurant orders and restaurant-specific records. Bar actions use separate Bar permissions.', category: 'restaurant', accessesBusinessData: true },
  { id: 'canEditRestaurant', name: 'Edit Restaurant or Bar Orders', description: 'Edit orders in enabled restaurant or standalone bar workflows.', category: 'restaurant', accessesBusinessData: true },
  { id: 'canDeleteRestaurant', name: 'Cancel Restaurant or Bar Orders', description: 'Cancel orders in enabled restaurant or standalone bar workflows.', category: 'restaurant', accessesBusinessData: true },
  { id: 'canCancelRestaurantOrders', name: 'Cancel Restaurant Orders', description: 'Cancel open restaurant orders without permission to edit orders or delete other restaurant records. Does not allow serving orders.', category: 'restaurant', accessesBusinessData: true },
  { id: 'canAdjustOrderItems', name: 'Adjust Order Items', description: 'Change the items on served, unpaid restaurant or bar orders.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canViewBarQueue', name: 'View Bar Queue and Orders', description: 'View and print bar tickets and orders without Restaurant access.', category: 'bar_operations', accessesBusinessData: true },
  { id: 'canUpdateBarQueue', name: 'Update Bar Ticket Status', description: 'Advance bar-station ticket items through preparation and serving.', category: 'bar_operations', accessesBusinessData: true },
  { id: 'canViewBarMenu', name: 'View Bar Menu', description: 'View bar menu items.', category: 'bar_menu', accessesBusinessData: true },
  { id: 'canCreateBarMenu', name: 'Add Bar Menu Items', description: 'Add items to the bar menu.', category: 'bar_menu', accessesBusinessData: true },
  { id: 'canEditBarMenu', name: 'Edit Bar Menu Items', description: 'Edit bar menu details and availability.', category: 'bar_menu', accessesBusinessData: true },
  { id: 'canDeleteBarMenu', name: 'Remove Bar Menu Items', description: 'Remove bar menu entries without deleting inventory or sales history.', category: 'bar_menu', accessesBusinessData: true },
  { id: 'canViewBarOrders', name: 'View Bar Orders', description: 'View bar orders and ticket details.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canCreateBarOrders', name: 'Create Bar Orders', description: 'Create orders from active bar menu items.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canEditBarOrders', name: 'Edit Bar Orders', description: 'Update bar order status and complete bar-only orders.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canCancelBarOrders', name: 'Cancel Bar Orders', description: 'Cancel open bar orders.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canCollectBarPayments', name: 'Collect Bar Payments', description: 'Collect payment for served, unpaid bar orders using the cashier’s assigned active transaction account. Does not allow order editing or cancellation.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canViewBarTables', name: 'View Bar Tables', description: 'View Bar floor tables and their service status.', category: 'bar_tables', accessesBusinessData: true },
  { id: 'canCreateBarTables', name: 'Create Bar Tables', description: 'Add tables to the Bar floor.', category: 'bar_tables', accessesBusinessData: true },
  { id: 'canEditBarTables', name: 'Edit Bar Tables', description: 'Edit Bar table details and service status.', category: 'bar_tables', accessesBusinessData: true },
  { id: 'canDeleteBarTables', name: 'Delete Bar Tables', description: 'Remove Bar floor tables.', category: 'bar_tables', accessesBusinessData: true },
  { id: 'canMergeBarTables', name: 'Merge Bar Tables', description: 'Merge and separate Bar tables.', category: 'bar_tables', accessesBusinessData: true },
  { id: 'canViewBarServers', name: 'View Bar Servers', description: 'View Bar server profiles and assigned collection accounts.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canCreateBarServers', name: 'Create Bar Servers', description: 'Create Bar server accounts.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canEditBarServers', name: 'Edit Bar Servers', description: 'Edit Bar server profiles and collection-account assignments.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canDeleteBarServers', name: 'Delete Bar Servers', description: 'Deactivate Bar server accounts.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canDeactivateBarServer', name: 'Deactivate Bar Servers', description: 'Deactivate server accounts while preserving their transaction history.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canReactivateBarServer', name: 'Reactivate Bar Servers', description: 'Reactivate deactivated server accounts.', category: 'bar_servers', accessesBusinessData: true },
  { id: 'canViewBarReservations', name: 'View Bar Reservations', description: 'View guest reservations for Bar service.', category: 'bar_reservations', accessesBusinessData: true },
  { id: 'canCreateBarReservations', name: 'Create Bar Reservations', description: 'Create guest reservations for Bar service.', category: 'bar_reservations', accessesBusinessData: true },
  { id: 'canEditBarReservations', name: 'Edit Bar Reservations', description: 'Update reservation details and check-in status.', category: 'bar_reservations', accessesBusinessData: true },
  { id: 'canCancelBarReservations', name: 'Cancel Bar Reservations', description: 'Cancel Bar reservations.', category: 'bar_reservations', accessesBusinessData: true },
  { id: 'canDeleteBarReservations', name: 'Delete Bar Reservations', description: 'Delete Bar reservation records.', category: 'bar_reservations', accessesBusinessData: true },
  { id: 'canViewBarPromotions', name: 'View Bar Promotions', description: 'View Bar promotions and happy-hour rules.', category: 'bar_promotions', accessesBusinessData: true },
  { id: 'canCreateBarPromotions', name: 'Create Bar Promotions', description: 'Create Bar promotions and happy-hour rules.', category: 'bar_promotions', accessesBusinessData: true },
  { id: 'canEditBarPromotions', name: 'Edit Bar Promotions', description: 'Edit Bar promotions and happy-hour rules.', category: 'bar_promotions', accessesBusinessData: true },
  { id: 'canDeleteBarPromotions', name: 'Delete Bar Promotions', description: 'Delete Bar promotions and happy-hour rules.', category: 'bar_promotions', accessesBusinessData: true },
  { id: 'canViewBarRecipes', name: 'View Bar Recipes', description: 'View drink recipes and pour-cost details.', category: 'bar_recipes', accessesBusinessData: true },
  { id: 'canCreateBarRecipes', name: 'Create Bar Recipes', description: 'Create drink recipes.', category: 'bar_recipes', accessesBusinessData: true },
  { id: 'canEditBarRecipes', name: 'Edit Bar Recipes', description: 'Edit drink recipes.', category: 'bar_recipes', accessesBusinessData: true },
  { id: 'canDeleteBarRecipes', name: 'Delete Bar Recipes', description: 'Delete drink recipes.', category: 'bar_recipes', accessesBusinessData: true },
  { id: 'canViewBarCombos', name: 'View Bar Deals & Bundles', description: 'View Bar deals and bundles.', category: 'bar_combos', accessesBusinessData: true },
  { id: 'canCreateBarCombos', name: 'Create Bar Deals & Bundles', description: 'Create Bar deals and bundles.', category: 'bar_combos', accessesBusinessData: true },
  { id: 'canEditBarCombos', name: 'Edit Bar Deals & Bundles', description: 'Edit Bar deals and bundles.', category: 'bar_combos', accessesBusinessData: true },
  { id: 'canDeleteBarCombos', name: 'Delete Bar Deals & Bundles', description: 'Delete Bar deals and bundles.', category: 'bar_combos', accessesBusinessData: true },
  { id: 'canSplitBarBills', name: 'Split Bar Bills', description: 'Split served Bar bills into separately paid checks.', category: 'bar_orders', accessesBusinessData: true },
  { id: 'canViewBarDeliveries', name: 'View Bar Deliveries', description: 'View Bar delivery records.', category: 'bar_deliveries', accessesBusinessData: true },
  { id: 'canCreateBarDeliveries', name: 'Create Bar Deliveries', description: 'Create Bar delivery records.', category: 'bar_deliveries', accessesBusinessData: true },
  { id: 'canEditBarDeliveries', name: 'Edit Bar Deliveries', description: 'Update Bar delivery dispatch and completion status.', category: 'bar_deliveries', accessesBusinessData: true },
  { id: 'canViewBarTips', name: 'View Bar Tips', description: 'View recorded Bar tips.', category: 'bar_tips', accessesBusinessData: true },
  { id: 'canViewClinicPatients', name: 'View Clinic Patients', description: 'View patient profiles and medical record numbers.', category: 'clinic_patients', accessesBusinessData: true },
  { id: 'canCreateClinicPatients', name: 'Register Clinic Patients', description: 'Register new clinic patient profiles.', category: 'clinic_patients', accessesBusinessData: true },
  { id: 'canEditClinicPatients', name: 'Edit Clinic Patients', description: 'Edit existing clinic patient profiles.', category: 'clinic_patients', accessesBusinessData: true },
  { id: 'canViewClinicAppointments', name: 'View Clinic Appointments', description: 'View scheduled clinic appointments.', category: 'clinic_appointments', accessesBusinessData: true },
  { id: 'canCreateClinicAppointments', name: 'Create Clinic Appointments', description: 'Schedule clinic appointments.', category: 'clinic_appointments', accessesBusinessData: true },
  { id: 'canEditClinicAppointments', name: 'Edit Clinic Appointments', description: 'Update appointment details and status.', category: 'clinic_appointments', accessesBusinessData: true },
  { id: 'canViewClinicEncounters', name: 'View Clinical Encounters', description: 'View clinical encounters and notes.', category: 'clinic_encounters', accessesBusinessData: true },
  { id: 'canCreateClinicEncounters', name: 'Record Clinical Encounters', description: 'Record clinical encounters and treatment notes.', category: 'clinic_encounters', accessesBusinessData: true },
  { id: 'canEditClinicEncounters', name: 'Edit Clinical Encounters', description: 'Edit clinical encounters, vitals and follow-up dates.', category: 'clinic_encounters', accessesBusinessData: true },
  { id: 'canViewClinicPrescriptions', name: 'View Clinic Prescriptions', description: 'View prescriptions issued by the clinic.', category: 'clinic_prescriptions', accessesBusinessData: true },
  { id: 'canCreateClinicPrescriptions', name: 'Create Clinic Prescriptions', description: 'Create prescriptions for clinic patients.', category: 'clinic_prescriptions', accessesBusinessData: true },
  { id: 'canViewWards', name: 'View Wards & Beds', description: 'View hospital wards, beds and occupancy.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canCreateWards', name: 'Create Wards', description: 'Create hospital wards.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canEditWards', name: 'Edit Wards & Beds', description: 'Edit wards, beds, and bed status.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canViewAdmissions', name: 'View Admissions', description: 'View inpatient admissions and bed assignments.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canCreateAdmissions', name: 'Admit Patients', description: 'Admit patients to a ward bed.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canEditAdmissions', name: 'Transfer & Discharge', description: 'Transfer admitted patients between beds and discharge them.', category: 'clinic_wards', accessesBusinessData: true },
  { id: 'canViewLabCatalog', name: 'View Lab Catalog', description: 'View the laboratory test catalog and reference ranges.', category: 'lab_catalog', accessesBusinessData: true },
  { id: 'canManageLabCatalog', name: 'Manage Lab Catalog', description: 'Add and edit laboratory tests, specimens and reference ranges.', category: 'lab_catalog', accessesBusinessData: true },
  { id: 'canResultLabOrders', name: 'Result Lab Orders', description: 'Enter structured laboratory results and flag critical values.', category: 'lab_catalog', accessesBusinessData: true },
  { id: 'canViewInsuranceClaims', name: 'View Insurance Claims', description: 'View patient insurance claims and their status.', category: 'clinic_claims', accessesBusinessData: true },
  { id: 'canCreateInsuranceClaims', name: 'Create Insurance Claims', description: 'Create insurance claims for patient encounters.', category: 'clinic_claims', accessesBusinessData: true },
  { id: 'canEditInsuranceClaims', name: 'Update Insurance Claims', description: 'Submit, update and settle insurance claims.', category: 'clinic_claims', accessesBusinessData: true },
  { id: 'canManageClinicalSafety', name: 'Manage Clinical Safety', description: 'Manage patient allergies, problem lists and safety rules.', category: 'clinical_safety', accessesBusinessData: true },
  { id: 'canViewHospitalReports', name: 'View Hospital Reports', description: 'View hospital, ward, laboratory, insurance claim and clinical safety reports.', category: 'clinic_management', accessesBusinessData: true },
  { id: 'canViewHospitalBilling', name: 'View Hospital Billing', description: 'View hospital billing rules and patient charges.', category: 'hospital_billing', accessesBusinessData: true },
  { id: 'canCreateHospitalBilling', name: 'Create Hospital Charges', description: 'Add manual charges to patient bills.', category: 'hospital_billing', accessesBusinessData: true },
  { id: 'canEditHospitalBilling', name: 'Edit Hospital Billing', description: 'Edit billing rules, waive charges and link charges to invoices.', category: 'hospital_billing', accessesBusinessData: true },
  { id: 'canViewPharmacyCatalogue', name: 'View Pharmacy Catalogue', description: 'View medicine catalogue details.', category: 'pharmacy_catalogue', accessesBusinessData: true },
  { id: 'canCreatePharmacyCatalogue', name: 'Add Pharmacy Catalogue Items', description: 'Link shared inventory products as pharmacy medicines.', category: 'pharmacy_catalogue', accessesBusinessData: true },
  { id: 'canEditPharmacyCatalogue', name: 'Edit Pharmacy Catalogue Items', description: 'Edit pharmacy medicine details.', category: 'pharmacy_catalogue', accessesBusinessData: true },
  { id: 'canViewPharmacyBatches', name: 'View Pharmacy Batches', description: 'View medicine batch and expiry details.', category: 'pharmacy_batches', accessesBusinessData: true },
  { id: 'canCreatePharmacyBatches', name: 'Allocate Pharmacy Batches', description: 'Allocate received stock to batches without changing inventory quantities.', category: 'pharmacy_batches', accessesBusinessData: true },
  { id: 'canViewSchool', name: 'View School Dashboard', description: 'View the education institute summary dashboard.', category: 'school_students', accessesBusinessData: true },
  { id: 'canViewSchoolStudents', name: 'View School Students', description: 'View students, guardians and outstanding fee balances.', category: 'school_students', accessesBusinessData: true },
  { id: 'canCreateSchoolStudents', name: 'Register School Students', description: 'Register new students and link guardians.', category: 'school_students', accessesBusinessData: true },
  { id: 'canEditSchoolStudents', name: 'Edit School Students', description: 'Edit student profiles, class placement and guardian links.', category: 'school_students', accessesBusinessData: true },
  { id: 'canViewSchoolAcademics', name: 'View School Academics', description: 'View academic years, terms, classes, subjects and class-teacher assignments.', category: 'school_academics', accessesBusinessData: true },
  { id: 'canCreateSchoolAcademics', name: 'Create School Academics', description: 'Create academic years, terms, classes and subjects', category: 'school_academics', accessesBusinessData: true },
  { id: 'canEditSchoolAcademics', name: 'Edit School Academics', description: 'Edit academic years, terms, classes, subjects and class-teacher assignments', category: 'school_academics', accessesBusinessData: true },
  { id: 'canDeleteSchoolAcademics', name: 'Delete School Academics', description: 'Delete academic structure records', category: 'school_academics', accessesBusinessData: true },
  { id: 'canViewSchoolAttendance', name: 'View School Attendance', description: 'View class attendance registers and per-student summaries.', category: 'school_attendance', accessesBusinessData: true },
  { id: 'canCreateSchoolAttendance', name: 'Mark School Attendance', description: 'Mark daily class attendance registers', category: 'school_attendance', accessesBusinessData: true },
  { id: 'canEditSchoolAttendance', name: 'Correct School Attendance', description: 'Correct previously marked attendance records', category: 'school_attendance', accessesBusinessData: true },
  { id: 'canViewSchoolAssessments', name: 'View School Assessments', description: 'View assessments, grades and generated report cards.', category: 'school_assessments', accessesBusinessData: true },
  { id: 'canCreateSchoolAssessments', name: 'Create School Assessments', description: 'Create exams, quizzes, tests and other assessments', category: 'school_assessments', accessesBusinessData: true },
  { id: 'canEditSchoolAssessments', name: 'Enter School Grades', description: 'Enter and correct student grades and assessment scores', category: 'school_assessments', accessesBusinessData: true },
  { id: 'canDeleteSchoolAssessments', name: 'Delete School Assessments', description: 'Delete assessments and their grades', category: 'school_assessments', accessesBusinessData: true },
  { id: 'canViewSchoolFees', name: 'View School Fees', description: 'View fee structures, charges, payments and student statements.', category: 'school_fees', accessesBusinessData: true },
  { id: 'canCreateSchoolFees', name: 'Create School Fees', description: 'Create fee structures, generate charges, record payments and send reminders', category: 'school_fees', accessesBusinessData: true },
  { id: 'canEditSchoolFees', name: 'Edit School Fees', description: 'Edit fee structures, waive charges and manage fee reminders', category: 'school_fees', accessesBusinessData: true },
  { id: 'canDeleteSchoolFees', name: 'Delete School Fees', description: 'Delete fee structures and charges', category: 'school_fees', accessesBusinessData: true },
  { id: 'canViewSchoolReports', name: 'View School Reports', description: 'View school reports, report cards and notification history.', category: 'school_assessments', accessesBusinessData: true },
  { id: 'canViewSchoolWellness', name: 'View School Wellness', description: 'View sick bay visits and the school health register.', category: 'school_care', accessesBusinessData: true },
  { id: 'canCreateSchoolWellness', name: 'Create Sick Bay Visits', description: 'Check students into the sick bay.', category: 'school_care', accessesBusinessData: true },
  { id: 'canEditSchoolWellness', name: 'Edit Sick Bay Visits', description: 'Update visit status, discharge students and trigger parent notifications.', category: 'school_care', accessesBusinessData: true },
  { id: 'canViewSchoolTransport', name: 'View School Transport', description: 'View transport vehicles, routes, stops, assignments and trip events.', category: 'school_care', accessesBusinessData: true },
  { id: 'canCreateSchoolTransport', name: 'Create Transport Records', description: 'Create vehicles, routes, stops, student assignments and trip events.', category: 'school_care', accessesBusinessData: true },
  { id: 'canEditSchoolTransport', name: 'Edit Transport Records', description: 'Edit vehicles, routes, stops and student assignments.', category: 'school_care', accessesBusinessData: true },
  { id: 'canDeleteSchoolTransport', name: 'Delete Transport Records', description: 'Delete transport stops and student assignments.', category: 'school_care', accessesBusinessData: true },
  { id: 'canViewSchoolPickups', name: 'View School Pick-ups', description: 'View authorized pickup persons and pick-up/drop-off events.', category: 'school_care', accessesBusinessData: true },
  { id: 'canCreateSchoolPickups', name: 'Create Pick-up Records', description: 'Register authorized pickup persons and record pick-up/drop-off events.', category: 'school_care', accessesBusinessData: true },
  { id: 'canEditSchoolPickups', name: 'Edit Pick-up Records', description: 'Edit authorized pickup persons.', category: 'school_care', accessesBusinessData: true },
  { id: 'canDeleteSchoolPickups', name: 'Delete Pick-up Records', description: 'Remove authorized pickup persons.', category: 'school_care', accessesBusinessData: true },
  { id: 'canViewSchoolParentMessages', name: 'View Parent Messages', description: 'View parent message threads from the parent portal.', category: 'school_care', accessesBusinessData: true },
  { id: 'canCreateSchoolParentMessages', name: 'Reply to Parents', description: 'Send replies to parents in the parent portal messaging threads.', category: 'school_care', accessesBusinessData: true },

  // Fuel Station
  { id: 'canViewFuelStation', name: 'View Fuel Station', description: 'Access fuel station module', category: 'fuel_station', accessesBusinessData: true },
  { id: 'canCreateFuelStation', name: 'Create Fuel Station', description: 'Create pumps, tanks, deliveries, shifts', category: 'fuel_station', accessesBusinessData: true },
  { id: 'canEditFuelStation', name: 'Edit Fuel Station', description: 'Edit fuel station records', category: 'fuel_station', accessesBusinessData: true },
  { id: 'canDeleteFuelStation', name: 'Delete Fuel Station', description: 'Delete fuel station records', category: 'fuel_station', accessesBusinessData: true },

  // Manufacturing
  { id: 'canViewManufacturing', name: 'View Manufacturing', description: 'Access manufacturing module', category: 'manufacturing', accessesBusinessData: true },
  { id: 'canCreateManufacturing', name: 'Create Manufacturing', description: 'Create production orders, waste records, BOMs', category: 'manufacturing', accessesBusinessData: true },
  { id: 'canEditManufacturing', name: 'Edit Manufacturing', description: 'Edit manufacturing records', category: 'manufacturing', accessesBusinessData: true },
  { id: 'canDeleteManufacturing', name: 'Delete Manufacturing', description: 'Delete manufacturing records', category: 'manufacturing', accessesBusinessData: true },

  // Agriculture
  { id: 'canViewAgriculture', name: 'View Agriculture', description: 'Access agriculture module', category: 'agriculture', accessesBusinessData: true },
  { id: 'canCreateAgriculture', name: 'Create Agriculture', description: 'Create fields, livestock, harvests, expenses', category: 'agriculture', accessesBusinessData: true },
  { id: 'canEditAgriculture', name: 'Edit Agriculture', description: 'Edit agriculture records', category: 'agriculture', accessesBusinessData: true },
  { id: 'canDeleteAgriculture', name: 'Delete Agriculture', description: 'Delete agriculture records', category: 'agriculture', accessesBusinessData: true },

  // Service Business (appointments, work orders, contracts)
  ...SERVICE_PERMISSION_DEFINITIONS.map(p => ({ ...p, accessesBusinessData: true })),

  // Communication
  { id: 'canViewCommunication', name: 'View Communication Records', description: 'View business communication and notification records', category: 'communication', accessesBusinessData: true },
  { id: 'canCreateCommunication', name: 'Create Communication Records', description: 'Create business communication and notification records', category: 'communication', accessesBusinessData: true },
  { id: 'canViewTeamMessaging', name: 'View Team Messaging', description: 'Open team chats, conversations, and active business-user contacts', category: 'team_messaging', accessesBusinessData: true },
  { id: 'canSendTeamMessages', name: 'Send Team Messages', description: 'Start private team chats and send messages', category: 'team_messaging', accessesBusinessData: true },
  { id: 'canEditCommunication', name: 'Edit Communication', description: 'Edit communication templates and settings', category: 'communication', accessesBusinessData: true },
  { id: 'canDeleteCommunication', name: 'Delete Communication', description: 'Delete communication records', category: 'communication', accessesBusinessData: true },

  // SMS Orchestrator
  { id: 'canViewSMSMessages', name: 'View SMS Messages', description: 'View the SMS message log, delivery status, and message detail', category: 'communication', accessesBusinessData: true },
  { id: 'canViewSMSTemplates', name: 'View SMS Templates', description: 'View and preview SMS templates', category: 'communication', accessesBusinessData: true },
  { id: 'canViewSMSCampaigns', name: 'View SMS Campaigns', description: 'View SMS campaigns and their delivery progress', category: 'communication', accessesBusinessData: true },
  { id: 'canViewSMSReports', name: 'View SMS Reports', description: 'View SMS credit balance, usage reports, and provider adapters', category: 'communication', accessesBusinessData: true },
  { id: 'canSendSMS', name: 'Send SMS', description: 'Send single and bulk SMS messages', category: 'communication', accessesBusinessData: true },
  { id: 'canRetrySMS', name: 'Retry SMS Messages', description: 'Retry failed or cancelled SMS messages', category: 'communication', accessesBusinessData: true },
  { id: 'canLaunchSMSCampaign', name: 'Launch SMS Campaigns', description: 'Launch or schedule SMS campaigns for dispatch', category: 'communication', accessesBusinessData: true },
  { id: 'canCreateSMSTemplate', name: 'Create SMS Templates', description: 'Create new SMS message templates', category: 'communication', accessesBusinessData: true },
  { id: 'canCreateSMSCampaign', name: 'Create SMS Campaigns', description: 'Create SMS campaign drafts', category: 'communication', accessesBusinessData: true },
  { id: 'canEditSMSTemplate', name: 'Edit SMS Templates', description: 'Edit existing SMS templates', category: 'communication', accessesBusinessData: true },
  { id: 'canCancelSMSMessage', name: 'Cancel SMS Messages', description: 'Cancel queued or scheduled SMS messages before dispatch', category: 'communication', accessesBusinessData: true },
  { id: 'canCancelSMSCampaign', name: 'Cancel SMS Campaigns', description: 'Cancel SMS campaigns before or during dispatch', category: 'communication', accessesBusinessData: true },
  { id: 'canDeleteSMSTemplate', name: 'Delete SMS Templates', description: 'Delete SMS templates', category: 'communication', accessesBusinessData: true },

  // Accounting
  { id: 'canViewAccounting', name: 'View Accounting Module', description: 'Open the accounting module, chart of accounts, journals, and ledgers', category: 'accounting', accessesBusinessData: true },
  { id: 'canCreateAccounting', name: 'Create Accounting Entries', description: 'Create journal entries and accounting records', category: 'accounting', accessesBusinessData: true },
  { id: 'canEditAccounting', name: 'Edit Accounting Entries', description: 'Edit accounting records', category: 'accounting', accessesBusinessData: true },
  { id: 'canDeleteAccounting', name: 'Delete Accounting Entries', description: 'Delete accounting records', category: 'accounting', accessesBusinessData: true },
  { id: 'canReverseAccountingEntry', name: 'Reverse Accounting Entries', description: 'Reverse posted expense journal entries with auditable opposite entries', category: 'accounting', accessesBusinessData: true },
  { id: 'canViewFinancialYearClose', name: 'View Financial-Year Close', description: 'View financial-year close status and history', category: 'accounting', accessesBusinessData: true },
  { id: 'canCreateFinancialYearClose', name: 'Prepare Financial-Year Close', description: 'Create financial-year close runs and previews', category: 'accounting', accessesBusinessData: true },
  { id: 'canSignOffFinancialYearClose', name: 'Sign Off Financial Year', description: 'Sign off and close the financial year', category: 'accounting', accessesBusinessData: true },
  { id: 'canReopenFinancialYearClose', name: 'Reopen Financial Year', description: 'Reopen a closed financial year', category: 'accounting', accessesBusinessData: true },
  { id: 'canPostToProtectedAccounts', name: 'Post to Protected System Accounts', description: 'Make exceptional manual corrections to protected accounts with a required reason and reference', category: 'accounting', accessesBusinessData: true },
  { id: 'canViewChartOfAccounts', name: 'View Chart of Accounts', description: 'View account structure, categories, balances, and history', category: 'accounting', accessesBusinessData: true },
  { id: 'canCreateChartOfAccounts', name: 'Create Chart of Accounts', description: 'Create normal ledger accounts and account categories', category: 'accounting', accessesBusinessData: true },
  { id: 'canEditChartOfAccounts', name: 'Edit Chart of Accounts', description: 'Edit or deactivate normal ledger accounts and account categories', category: 'accounting', accessesBusinessData: true },

  // Financial Services (agent banking / mobile money)
  { id: 'canViewFinancialServiceRecords', name: 'View Financial Services Transactions', description: 'View the agent-banking transaction register and record history', category: 'financial_services', accessesBusinessData: true },
  { id: 'canViewFinancialServiceProviders', name: 'View Financial Services Providers', description: 'View banks, mobile money operators, and other financial service providers', category: 'financial_services', accessesBusinessData: true },
  { id: 'canViewFinancialServiceCustomers', name: 'View Financial Services Customers', description: 'View agent-banking customer wallets and their details', category: 'financial_services', accessesBusinessData: true },
  { id: 'canViewFinancialServiceFloatAccounts', name: 'View Financial Services Float Accounts', description: 'View float accounts, balances, live payment links, and float statements', category: 'financial_services', accessesBusinessData: true },
  { id: 'canViewFinancialServiceReports', name: 'View Financial Services Reports', description: 'View Financial Services overview, reports, reconciliations, day-close history, and commissions', category: 'financial_services', accessesBusinessData: true },
  { id: 'canViewFinancialServicesAccounts', name: 'View Financial Services Ledger Accounts', description: 'View the Financial Services ledger account mapping used for auto-posting', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialProvider', name: 'Add Financial Services Providers', description: 'Register banks, mobile money operators, and other providers', category: 'financial_services', accessesBusinessData: true },
  { id: 'canEditFinancialProvider', name: 'Edit Financial Services Providers', description: 'Update provider details, fees, references, and active status', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceDeposit', name: 'Record Financial Services Deposits', description: 'Record customer deposits into agent-banking wallets', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceWithdrawal', name: 'Record Financial Services Withdrawals', description: 'Record withdrawals from agent-banking wallets', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceTransfer', name: 'Record Financial Services Transfers', description: 'Record transfers between agent-banking wallets or float accounts', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceBillPayment', name: 'Record Financial Services Bill Payments', description: 'Record utility and bill payments through financial service providers', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceCommission', name: 'Record Financial Services Commissions', description: 'Record commission earnings from financial service transactions', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceIncome', name: 'Record Financial Services Income', description: 'Record other income received through financial services', category: 'financial_services', accessesBusinessData: true },
  { id: 'canEditFinancialServiceRecord', name: 'Update Financial Services Transactions', description: 'Sync live payment execution status on Financial Services records', category: 'financial_services', accessesBusinessData: true },
  { id: 'canReverseFinancialServiceRecord', name: 'Reverse Financial Services Transactions', description: 'Reverse posted Financial Services records with an auditable opposite entry', category: 'financial_services', accessesBusinessData: true },
  { id: 'canPostFinancialServiceRecords', name: 'Post Financial Services Transactions', description: 'Post unposted Financial Services records to the ledger, individually or in bulk', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCloseFinancialServiceDay', name: 'Close Financial Services Day', description: 'Run end-of-day float counts and close the business day', category: 'financial_services', accessesBusinessData: true },
  { id: 'canSettleFinancialServiceCommissions', name: 'Settle Financial Services Commissions', description: 'Mark pending agent commissions as settled and paid out', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceCustomer', name: 'Add Financial Services Customers', description: 'Register customers and open their agent-banking wallets', category: 'financial_services', accessesBusinessData: true },
  { id: 'canEditFinancialServiceCustomer', name: 'Edit Financial Services Customers', description: 'Update customer contact details and wallet status', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceFloat', name: 'Register Financial Services Float', description: 'Register MoMo wallets, bank accounts, tills, and cash floats with opening balances', category: 'financial_services', accessesBusinessData: true },
  { id: 'canEditFinancialServiceFloat', name: 'Edit Financial Services Float', description: 'Update float account details, links, notes, and active status', category: 'financial_services', accessesBusinessData: true },
  { id: 'canCreateFinancialServiceReconciliation', name: 'Create Financial Services Reconciliations', description: 'Match register activity against provider statements for a period', category: 'financial_services', accessesBusinessData: true },
  { id: 'canEditFinancialServicesAccounts', name: 'Manage Financial Services Ledger Accounts', description: 'Map ledger accounts for auto-posting and update account configuration', category: 'financial_services', accessesBusinessData: true },

  // Transaction Accounts & Cash Movements
  { id: 'canViewTransactionAccount', name: 'View Transaction Accounts', description: 'View cash, safe, bank, mobile money, and card transaction accounts', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseAnyTransactionAccount', name: 'Use Any Transaction Account', description: 'Legacy broad access to transaction accounts. Prefer the separate account-type permissions for tighter control.', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseOtherCashAccount', name: 'Use Other Cash Accounts', description: 'Legacy broad access to other cash accounts. Prefer own till, other staff till, safe, bank, mobile money, and card permissions.', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseOwnCashAccount', name: 'Use Own Assigned Cash Till', description: 'Use only the cash till assigned to this staff member for permitted transactions', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseOtherStaffCashAccount', name: 'Use Other Staff Cash Tills', description: 'Use cash tills assigned to other staff members without granting safe, bank, mobile money, or card access', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseSafeAccount', name: 'Use Safe Accounts', description: 'Use business safe or vault accounts for permitted cash movements and transactions', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseBankAccount', name: 'Use Bank Accounts', description: 'Use bank accounts for permitted payments, collections, and journal movements', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseMobileMoneyAccount', name: 'Use Mobile Money Accounts', description: 'Use mobile money transaction accounts for permitted payments, collections, and journal movements', category: 'transactions', accessesBusinessData: true },
  { id: 'canUseCardAccount', name: 'Use Card Accounts', description: 'Use card or POS clearing accounts for permitted card payments and journal movements', category: 'transactions', accessesBusinessData: true },
  { id: 'canCreateTransactionAccount', name: 'Create Transaction Accounts', description: 'Create cash tills, safe accounts, bank accounts, mobile money accounts, and card accounts', category: 'transactions', accessesBusinessData: true },
  { id: 'canEditTransactionAccount', name: 'Edit Transaction Accounts', description: 'Update transaction account details, assignments, status, and balances', category: 'transactions', accessesBusinessData: true },
  { id: 'canDeleteTransactionAccount', name: 'Deactivate Transaction Accounts', description: 'Deactivate transaction accounts that should no longer be used', category: 'transactions', accessesBusinessData: true },
  { id: 'canCreateWithdrawal', name: 'Record Customer Withdrawals', description: 'Record customer withdrawals and update the linked transaction account', category: 'transactions', accessesBusinessData: true },

  // Payment Methods
  { id: 'canUseCash', name: 'Use Assigned Cash Account', description: 'Use the cash or safe account assigned to this user for permitted cash transactions', category: 'payment_methods', accessesBusinessData: true },
  { id: 'canUseMobileMoney', name: 'Use Mobile Money', description: 'Use mobile money accounts for permitted transactions', category: 'payment_methods', accessesBusinessData: true },
  { id: 'canUseBank', name: 'Use Bank Accounts', description: 'Use bank accounts for permitted transactions', category: 'payment_methods', accessesBusinessData: true },
  { id: 'canUseCard', name: 'Use Card Accounts', description: 'Use card accounts for permitted transactions', category: 'payment_methods', accessesBusinessData: true },

  // JibuSales Pay
  { id: 'canViewPayments', name: 'View JibuSales Pay Transactions', description: 'View payment transactions, statuses and the JibuSales Pay overview', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canCreatePayments', name: 'Collect Payments via JibuSales Pay', description: 'Initiate mobile money, card and QR payment requests for customers', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canCreatePaymentAccount', name: 'Create Payment Provider Accounts', description: 'Connect mobile money, card and QR payment providers', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canEditPaymentAccount', name: 'Edit Payment Provider Accounts', description: 'Configure, validate and sweep payment provider accounts and devices', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canRefundPayments', name: 'Refund JibuSales Pay Payments', description: 'Issue refunds against successful payment transactions where the provider supports them', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canViewPaymentDevices', name: 'View Payment Devices', description: 'View registered payment terminals and SoftPOS devices', category: 'jibusales_pay', accessesBusinessData: true },
  { id: 'canViewPaymentSettlements', name: 'View Settlements & Reconciliation', description: 'View provider settlements, fees and reconciliation status', category: 'jibusales_pay', accessesBusinessData: true },
  
  // Data Import
  { id: 'canImportInventory', name: 'Import Inventory Data', description: 'Bulk import products and inventory via CSV/Excel', category: 'inventory', accessesBusinessData: true },
  
  // Billing (Tenant-level - for business owners)
  { id: 'view_own_billing', name: 'View Own Billing', description: 'View own subscription and billing', category: 'billing' },
  { id: 'manage_own_billing', name: 'Manage Own Billing', description: 'Manage own subscription and payments', category: 'billing' },
]

// Business data permissions (for filtering)
export const businessDataPermissions = permissions
  .filter((p) => p.accessesBusinessData)
  .map((p) => p.id)

// Platform-level permissions (SaaS Admin only)
export const platformPermissions = permissions
  .filter((p) => p.isPlatformLevel)
  .map((p) => p.id)

// Predefined roles
export const roles: Role[] = [
  {
    id: 'saas_admin',
    name: 'JibuSales Admin',
    description: 'JibuSales Admin - manages tenants but cannot access business data',
    isSystem: true,
    isPlatformRole: true,
    permissions: [
      'platform_admin',
      'view_all_tenants',
      'manage_tenants',
      'suspend_tenants',
      'view_tenant_billing',
      'manage_tenant_billing',
      'invite_business_owners',
      'view_platform_analytics',
      'manage_plans',
      'view_platform_users',
    ],
  },
  {
    id: 'owner',
    name: 'Owner',
    description: 'Business owner — permissions must be explicitly assigned',
    isSystem: true,
    permissions: [],
  },
  {
    id: 'accountant',
    name: 'Accountant',
    description: 'Financial management access — permissions must be assigned by business owner',
    isSystem: true,
    permissions: [],
  },
  {
    id: 'attendant',
    name: 'Attendant',
    description: 'Sales and basic inventory access — permissions must be assigned by business owner',
    isSystem: true,
    permissions: [],
  },
  {
    id: 'manager',
    name: 'Manager',
    description: 'Branch manager access — permissions must be assigned by business owner',
    isSystem: false,
    permissions: [],
  },
]

// Permission options for select
export const permissionOptions = permissions.map((p) => ({
  value: p.id,
  label: p.name,
  category: p.category,
}))

// Role options for select
export const roleOptions = roles.map((r) => ({
  value: r.id,
  label: r.name,
}))

// Get permission by ID
export const getPermissionById = (id: string): Permission | undefined => {
  return permissions.find((p) => p.id === id)
}

// Get role by ID
export const getRoleById = (id: string): Role | undefined => {
  return roles.find((r) => r.id === id)
}

// Get permissions by category
export const getPermissionsByCategory = (category: string): Permission[] => {
  return permissions.filter((p) => p.category === category)
}

// Get role permissions
export const getRolePermissions = (roleId: string): string[] => {
  const role = getRoleById(roleId)
  return role?.permissions || []
}

// Check if role has permission
export const hasPermission = (roleId: string, permissionId: string): boolean => {
  const rolePermissions = getRolePermissions(roleId)
  return rolePermissions.includes(permissionId)
}

export default permissions

