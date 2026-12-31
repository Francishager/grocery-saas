import { appConfirm } from '@/lib/appFeedback'
import { useEffect, useState, useRef } from 'react'
import { Shield, Plus, MoreVertical, Edit, Ban, Key, KeyRound, Copy, Loader2, Trash2, CheckCheck, Square, Wallet } from 'lucide-react'
import { staffApi, branchesApi } from '@/lib/api'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/hooks/use-toast'
import { getLocalStaff, getLocalBranches } from '@/db/hybrid'
import WorkingHoursEditor, { type WorkingHours } from '@/components/WorkingHoursEditor'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { SERVICE_PERMISSION_DEFINITIONS, SERVICE_PERMISSION_CATEGORIES, LEGACY_SERVICE_PERMISSION_KEYS } from '@/lib/servicePermissions'
import { GRANULAR_REPORT_PERMISSION_KEYS } from '@/lib/reportPermissions'

type PermissionDefinition = {
  id: string
  name: string
  description?: string
  category: string
  available?: boolean
}

type PermissionCategoryDefinition = {
  id: string
  name: string
  description?: string
}

type PermissionSchema = {
  keys: string[]
  defaults: Record<string, Record<string, boolean>>
  permissions?: PermissionDefinition[]
  categories?: PermissionCategoryDefinition[]
}

const HIDDEN_LEGACY_PERMISSION_KEYS = new Set([
  'canManageCustomerCreditLimit', 'canEditStaff',
  'canManageTenancies',
  'canManageTenantPersonalDetails', 'canManageRentPayment',
  'canUseAnyTransactionAccount', 'canUseOtherCashAccount',
  'canManageClinicPatients', 'canManageClinicAppointments', 'canManageClinicEncounters', 'canManageClinicPrescriptions',
  'canManagePharmacyCatalogue', 'canManagePharmacyBatches',
  'canManageSupplierNetwork', 'canManageMarketplacePromotions', 'canManageProcurementQuotes', 'canReviewProcurementInvoice',
  'canManagePropertyOwners', 'canManageProperties', 'canManagePropertyUnits',
  'canManageStorehouses',
  'canManageMarketplaceCatalogue',
  'canManageSupplierRelationships',
  'canManagePaymentAccounts',
  'canManagePlanner',
  'canManageHRPayrollSettings',
  'canManageHROpeningBalances',
  'canManageHRSalaries',
  'canManageTax',
  'canManageServiceCategory',
  'canManageRentalSourcing',
  'canManageRentLateFees',
  'canManagePropertyLandInventory',
  'canManageTenantNotes',
  'canManageRentPromises',
  'canManageFinancialYearClose',
  'canManageStaffPermissions',
  'canManageWorkingHours',
  'canManageSchoolAcademics',
  'canManageSchoolAttendance',
  'canManageSchoolAssessments',
  'canManageSchoolFees',
  'canManageSchoolStudents',
  'canManageSalonPackages',
])

const PERM_LABELS: Record<string, string> = {
  ...Object.fromEntries(SERVICE_PERMISSION_DEFINITIONS.map(p => [p.id, p.name])),
  canViewDashboard:'Can view dashboard',
  canUseBusinessAI:'Can use AI business advisor',
  canCreateSale:'Can create sales', canViewSale:'Can view sales', canEditSale:'Can edit sales', canDeleteSale:'Can delete sales', canRefundSale:'Can refund sales',
  canCreateProduct:'Can create products', canViewProduct:'Can view products', canEditProduct:'Can edit products', canDeleteProduct:'Can delete products',
  canViewStorehouse:'Can view storehouse stock', canTransferStorehouseStock:'Can transfer storehouse stock',
  canCreatePurchase:'Can create purchases', canViewPurchase:'Can view purchases', canEditPurchase:'Can edit purchases', canDeletePurchase:'Can delete purchases',
  canCreatePayable:'Can create bills', canViewPayable:'Can view bills', canEditPayable:'Can edit bills', canDeletePayable:'Can delete bills',
  canCreateExpense:'Can create expense records', canViewExpense:'Can view expense records', canEditExpense:'Can edit expense records', canDeleteExpense:'Can delete expense records', canViewStaffTillSheet:'Can view staff till sheet',
  canCreateCustomer:'Can create customers', canViewCustomer:'Can view customers', canEditCustomer:'Can edit customers', canDeleteCustomer:'Can delete customers',
  canViewCustomerPhone:'Can view customer phone numbers', canViewCustomerEmail:'Can view customer email addresses', canViewCustomerIdentity:'Can view customer identity documents', canViewCustomerAddress:'Can view customer addresses', canViewCustomerBalance:'Can view customer balances', canViewCustomerCreditLimit:'Can view customer credit limits', canCreateCustomerCreditLimit:'Create customer credit limits', canEditCustomerCreditLimit:'Edit customer credit limits',
  canViewCustomerSalesHistory:'Can view customer sales history', canViewCustomerPaymentsHistory:'Can view customer payment history', canViewCustomerReturnsHistory:'Can view customer returns history', canViewCustomerCreditNotesHistory:'Can view customer credit note history', canViewCustomerWithdrawalsHistory:'Can view customer withdrawal history', canViewCustomerBusinessActivity:'Can view customer service and order activity',
  canViewCustomerNotes:'Can view customer notes', canRecordCustomerPayment:'Can record customer payments', canPrintCustomerReceipts:'Can print and download customer receipts',
  canCreateReceivable:'Can create credit sales', canViewReceivable:'Can view receivables', canEditReceivable:'Can edit receivables', canDeleteReceivable:'Can delete receivables',
  canCreateSupplier:'Can create suppliers', canViewSupplier:'Can view suppliers', canEditSupplier:'Can edit suppliers', canDeleteSupplier:'Can delete suppliers',
  canEditMarketplaceSellerProfile:'Edit seller marketplace profile', canRequestSupplierRelationship:'Request supplier relationships', canPauseMarketplaceCampaign:'Pause campaigns', canResumeMarketplaceCampaign:'Resume campaigns', canCancelMarketplaceCampaign:'Cancel campaigns',
  canSelectProcurementQuote:'Select a supplier quote',
  canViewProcurementInvoice:'View supplier invoices', canApproveProcurementInvoice:'Approve supplier invoices', canRejectProcurementInvoice:'Reject supplier invoices',
  canCreatePropertyOwners:'Create property owners', canEditPropertyOwners:'Edit property owners',
  canCreateProperties:'Create properties', canEditProperties:'Edit properties',
  canCreatePropertyUnits:'Create rental units', canEditPropertyUnits:'Edit rental units',
  canCreateTenancies:'Create tenancy agreements and assign tenants to vacant units', canEditTenancies:'Edit tenancy details', canEndTenancies:'End an active tenancy after reviewing any outstanding rent', canReactivateTenancies:'Reopen a tenancy and resume monthly rent charging when the tenant continues occupying the unit',
  canViewTenantPersonalDetails:'View tenant household details', canCreateTenantPersonalDetails:'Record tenant household details', canEditTenantPersonalDetails:'Edit tenant household details',
  canVoidRentPayment:'Reverse a rent receipt with a required reason and matched cash/ledger reversal', canRefundTenantDeposit:'Refund held security deposits with permission-checked cash movements and a reason',
  canCreateRentPaymentPlans:'Create rent payment plans', canCancelRentPaymentPlans:'Cancel rent payment plans',
  canCreateStaff:'Can create staff', canViewStaff:'Can view staff', canEditStaffDetails:'Edit staff profiles and assignments', canDeleteStaff:'Can delete staff',
  canViewHR:'Can view HR management',
  canViewHREmployeesForAttendance:'Can view employees for attendance only',
  canCreateHREmployee:'Can create HR employees',
  canEditHREmployee:'Can edit HR employees',
  canDeleteHREmployee:'Can delete HR employees',
  canCreateHRStructure:'Create HR departments, positions, units and teams', canEditHRStructure:'Edit HR departments, positions, units and teams', canDeleteHRStructure:'Deactivate HR departments, positions, units and teams',
  canViewHRContracts:'Can view HR contracts',
  canCreateHRContracts:'Create HR contracts', canEditHRContracts:'Edit HR contracts', canTerminateHRContracts:'Terminate HR contracts',
  canViewHRDocuments:'Can view HR documents',
  canUploadHRDocuments:'Upload HR documents', canEditHRDocuments:'Edit or replace HR documents', canDeleteHRDocuments:'Delete HR documents',
  canViewHRSalaries:'Can view HR salaries',
  canViewHRAttendance:'Can view HR attendance',
  canRecordHRAttendance:'Can record employee check-in/check-out',
  canRecordOwnHRAttendance:'Can record own check-in/check-out only',
  canEditHRAttendance:'Can edit HR attendance',
  canDeleteHRAttendance:'Can delete HR attendance',
  canImportHRAttendance:'Can import HR attendance',
  canConfigureHRAttendance:'Can configure HR attendance',
  canApproveHRAttendance:'Can approve HR attendance',
  canViewHRShifts:'Can view HR shifts',
  canCreateHRShifts:'Create HR shifts', canEditHRShifts:'Edit HR shifts', canDeleteHRShifts:'Delete HR shifts',
  canAssignHRShifts:'Can assign HR shifts',
  canApproveHRShifts:'Can approve HR shift changes',
  canViewHRLeave:'Can view HR leave',
  canRequestHRLeave:'Can request HR leave',
  canCreateHRLeaveTypes:'Create HR leave types', canEditHRLeaveTypes:'Edit HR leave types', canDeleteHRLeaveTypes:'Delete HR leave types', canAllocateHRLeave:'Allocate leave balances',
  canApproveHRLeave:'Can approve HR leave',
  canViewHRPayroll:'Can view HR payroll',
  canCreateHRPayroll:'Can create HR payroll drafts',
  canApproveHRPayroll:'Can approve HR payroll',
  canPostHRPayroll:'Can post HR payroll to accounting',
  canPayHRPayroll:'Can pay salaries',
  canCreateBranch:'Can create branches', canViewBranch:'Can view branches', canEditBranch:'Can edit branches', canDeleteBranch:'Can delete branches',
  canViewAuditReport:'Can view audit log', canExportReport:'Can export reports',
  canViewSettings:'Can view settings', canEditSettings:'Can edit settings', canGiveDiscount:'Can give discounts',
  canPaySubscriptionInvoice:'Can pay subscription invoices',
  canViewReceipt:'Can view receipts', canCreateReceipt:'Can create receipts', canPrintReceipt:'Can print receipts', canAdjustOrderItems:'Can adjust order items',
  canViewTax:'Can view tax', canViewService:'Can view services', canCreateService:'Can create services', canEditService:'Can edit services', canDeleteService:'Can delete services', canViewRental:'Can view rentals', canCreateRental:'Can create rentals', canEditRental:'Can edit rentals', canDeleteRental:'Can cancel rentals', canProcessRentalReturn:'Can process returns',
  canViewRestaurant:'Can view restaurant', canCreateRestaurant:'Can create restaurant entries', canEditRestaurant:'Can edit restaurant entries', canDeleteRestaurant:'Can delete restaurant entries',
  canViewBarMenu:'Can view bar menu', canCreateBarMenu:'Can create bar menu items', canEditBarMenu:'Can edit bar menu items', canDeleteBarMenu:'Can delete bar menu items',
  canViewBarOrders:'Can view bar orders', canCreateBarOrders:'Can create bar orders', canEditBarOrders:'Can update bar orders and service status', canCancelBarOrders:'Can cancel bar orders', canCollectBarPayments:'Can collect payment for served unpaid bar orders',
  canViewBarQueue:'Can view bar queue', canUpdateBarQueue:'Can update bar queue status',
  canViewBarTables:'Can view bar tables', canCreateBarTables:'Can create bar tables', canEditBarTables:'Can edit bar tables', canDeleteBarTables:'Can delete bar tables', canMergeBarTables:'Can merge bar tables',
  canViewBarServers:'Can view bar servers', canCreateBarServers:'Can create bar server accounts', canEditBarServers:'Can edit bar servers', canDeleteBarServers:'Can deactivate bar servers', canDeactivateBarServer:'Can deactivate bar servers', canReactivateBarServer:'Can reactivate bar servers',
  canViewBarReservations:'Can view bar reservations', canCreateBarReservations:'Can create bar reservations', canEditBarReservations:'Can edit bar reservations', canCancelBarReservations:'Can cancel bar reservations', canDeleteBarReservations:'Can delete bar reservations',
  canViewBarPromotions:'Can view bar promotions', canCreateBarPromotions:'Can create bar promotions', canEditBarPromotions:'Can edit bar promotions', canDeleteBarPromotions:'Can delete bar promotions',
  canViewBarRecipes:'Can view bar recipes', canCreateBarRecipes:'Can create bar recipes', canEditBarRecipes:'Can edit bar recipes', canDeleteBarRecipes:'Can delete bar recipes',
  canViewBarCombos:'Can view bar combos', canCreateBarCombos:'Can create bar combos', canEditBarCombos:'Can edit bar combos', canDeleteBarCombos:'Can delete bar combos', canSplitBarBills:'Can split bar bills',
  canViewBarDeliveries:'Can view bar deliveries', canCreateBarDeliveries:'Can create bar deliveries', canEditBarDeliveries:'Can edit bar deliveries', canViewBarTips:'Can view bar tips',
  canViewFuelStation:'Can view fuel station', canCreateFuelStation:'Can create fuel station entries', canEditFuelStation:'Can edit fuel station entries', canDeleteFuelStation:'Can delete fuel station entries',
  canViewManufacturing:'Can view manufacturing', canCreateManufacturing:'Can create manufacturing entries', canEditManufacturing:'Can edit manufacturing entries', canDeleteManufacturing:'Can delete manufacturing entries',
  canViewAgriculture:'Can view agriculture', canCreateAgriculture:'Can create agriculture entries', canEditAgriculture:'Can edit agriculture entries', canDeleteAgriculture:'Can delete agriculture entries',
  canViewClinic:'Can view clinic management', canViewClinicPatients:'View clinic patient demographics and medical record numbers', canCreateClinicPatients:'Register new clinic patients', canEditClinicPatients:'Edit clinic patient profiles',
  canViewClinicAppointments:'View clinic appointments', canCreateClinicAppointments:'Schedule clinic appointments', canEditClinicAppointments:'Update appointment status and details',
  canViewClinicEncounters:'View clinical encounters and notes', canCreateClinicEncounters:'Record clinical encounters and treatment notes', canEditClinicEncounters:'Edit clinical encounters, vitals and follow-up dates',
  canViewClinicPrescriptions:'View clinic prescriptions', canCreateClinicPrescriptions:'Create clinic prescriptions',
  canViewPharmacy:'Can view pharmacy management', canViewPharmacyCatalogue:'View medicines in the shared inventory catalogue', canCreatePharmacyCatalogue:'Link an inventory product as a pharmacy medicine', canEditPharmacyCatalogue:'Edit pharmacy medicine details',
  canViewPharmacyBatches:'View medicine batch and expiry details', canCreatePharmacyBatches:'Allocate received inventory to a medicine batch',
  canViewPharmacyPrescriptions:'View prescriptions in the pharmacy queue', canViewPharmacyDispenses:'View completed pharmacy dispensing records', canDispensePharmacyPrescriptions:'Verify and dispense a prescription against a completed sale',
  canViewCommunication:'Can view communication records', canCreateCommunication:'Can create communication records', canEditCommunication:'Can edit communication', canDeleteCommunication:'Can delete communication',
  canViewTeamMessaging:'View Team Messaging', canSendTeamMessages:'Send Team Messages',
  canViewSMSMessages:'Can view SMS messages', canViewSMSTemplates:'Can view SMS templates', canViewSMSCampaigns:'Can view SMS campaigns', canViewSMSReports:'Can view SMS reports', canSendSMS:'Can send SMS messages', canRetrySMS:'Can retry SMS messages', canLaunchSMSCampaign:'Can launch SMS campaigns', canCreateSMSTemplate:'Can create SMS templates', canCreateSMSCampaign:'Can create SMS campaigns', canEditSMSTemplate:'Can edit SMS templates', canCancelSMSMessage:'Can cancel SMS messages', canCancelSMSCampaign:'Can cancel SMS campaigns', canDeleteSMSTemplate:'Can delete SMS templates',
  canViewAccounting:'Can view accounting module', canCreateAccounting:'Can create accounting entries', canEditAccounting:'Can edit accounting entries', canViewFinancialYearClose:'View financial-year close', canSignOffFinancialYearClose:'Sign off and close financial year', canReopenFinancialYearClose:'Reopen financial year', canDeleteAccounting:'Can delete accounting entries', canReverseAccountingEntry:'Can reverse accounting entries', canPostToProtectedAccounts:'Post to protected system accounts', canViewChartOfAccounts:'Can view chart of accounts', canCreateChartOfAccounts:'Can create chart of accounts', canEditChartOfAccounts:'Can edit chart of accounts',
  canViewTransactionAccount:'Can view transaction accounts', canUseOwnCashAccount:'Can use own cash till', canUseOtherStaffCashAccount:'Can use other staff cash tills', canUseSafeAccount:'Can use safe accounts', canUseBankAccount:'Can use bank accounts', canUseMobileMoneyAccount:'Can use mobile money accounts', canUseCardAccount:'Can use card accounts', canCreateTransactionAccount:'Can create transaction accounts', canEditTransactionAccount:'Can edit transaction accounts', canDeleteTransactionAccount:'Can deactivate transaction accounts',
  canCreateWithdrawal:'Can record customer withdrawals',
  canAdjustStock:'Can adjust stock out', canRecordStockIn:'Can record stock received', canTransferStock:'Can transfer stock', canViewPriceHistory:'Can view price history',
  canUseCash:'Can use assigned cash', canUseMobileMoney:'Can use mobile money', canUseBank:'Can use bank transfer', canUseCard:'Can use card',
  canImportInventory:'Can import inventory',
}

const ACCOUNTING_ACCESS_KEYS = [
  'canViewAccounting', 'canCreateAccounting', 'canEditAccounting', 'canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose', 'canDeleteAccounting', 'canReverseAccountingEntry', 'canPostToProtectedAccounts', 'canViewChartOfAccounts', 'canCreateChartOfAccounts', 'canEditChartOfAccounts',
]

const TRANSACTION_PERMISSION_KEYS = [
  'canViewTransactionAccount',
  'canUseOwnCashAccount', 'canUseOtherStaffCashAccount',
  'canUseSafeAccount', 'canUseBankAccount', 'canUseMobileMoneyAccount', 'canUseCardAccount',
  'canCreateTransactionAccount', 'canEditTransactionAccount', 'canDeleteTransactionAccount', 'canCreateWithdrawal',
]

const PAYMENT_METHOD_PERMISSION_KEYS = ['canUseCash', 'canUseMobileMoney', 'canUseBank', 'canUseCard']

const STAFF_PERMISSION_KEYS = ['canCreateStaff', 'canViewStaff', 'canEditStaffDetails', 'canEditStaffPermissions', 'canEditWorkingHours', 'canDeleteStaff']
const HR_PERMISSION_KEYS = [
  'canViewHR', 'canViewHREmployeesForAttendance', 'canCreateHREmployee', 'canEditHREmployee', 'canDeleteHREmployee',
  'canCreateHRStructure', 'canEditHRStructure', 'canDeleteHRStructure', 'canViewHRContracts', 'canCreateHRContracts', 'canEditHRContracts', 'canTerminateHRContracts',
  'canViewHRDocuments', 'canUploadHRDocuments', 'canEditHRDocuments', 'canDeleteHRDocuments', 'canViewHRSalaries', 'canRecordHRSalary',
  'canViewHRAttendance', 'canRecordHRAttendance', 'canRecordOwnHRAttendance',
  'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance',
  'canConfigureHRAttendance', 'canApproveHRAttendance',
  'canViewHRShifts', 'canCreateHRShifts', 'canEditHRShifts', 'canDeleteHRShifts', 'canAssignHRShifts', 'canApproveHRShifts',
  'canViewHRLeave', 'canRequestHRLeave', 'canCreateHRLeaveTypes', 'canEditHRLeaveTypes', 'canDeleteHRLeaveTypes', 'canAllocateHRLeave', 'canApproveHRLeave',
  'canViewHRPayroll', 'canCreateHRPayroll', 'canApproveHRPayroll',
  'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings',
  'canRecordHROpeningBalance',
]
const EXPENSE_PERMISSION_KEYS = ['canCreateExpense', 'canViewExpense', 'canEditExpense', 'canDeleteExpense']

const REPORT_PERMISSION_KEYS = [
  'canViewAuditReport', 'canExportReport', ...GRANULAR_REPORT_PERMISSION_KEYS,
]

const FALLBACK_CATEGORY_IDS: Record<string, string> = {
  'Subscription & Billing': 'subscription_billing',
  Dashboard: 'dashboard',
  Sales: 'sales',
  Products: 'inventory',
  Purchases: 'purchases',
  Payables: 'payables',
  Expenses: 'expenses',
  Customers: 'customers',
  Receivables: 'customers',
  Suppliers: 'suppliers',
  Staff: 'staff',
  'HR Management': 'hr',
  Branches: 'branches',
  Reports: 'reports',
  Settings: 'settings',
  Receipts: 'receipts',
  Discounts: 'sales',
  Tax: 'tax',
  Services: 'services',
  Rentals: 'rentals',
  Restaurant: 'restaurant',
  Bar: 'bar_orders',
  'Fuel Station': 'fuel_station',
  Manufacturing: 'manufacturing',
  Agriculture: 'agriculture',
  'Service Business': 'service_business',
  Communication: 'communication',
  'Team Messaging': 'team_messaging',
  Accounting: 'accounting',
  'Transaction Accounts & Cash Movements': 'transactions',
  Stock: 'inventory',
  'Payment Methods': 'payment_methods',
  'Data Import': 'inventory',
  Other: 'other',
}

const FALLBACK_CATEGORY_NAMES: Record<string, string> = {
  dashboard: 'Dashboard',
  sales: 'Sales',
  inventory: 'Inventory',
  purchases: 'Purchases',
  payables: 'Payables',
  expenses: 'Expenses',
  customers: 'Customers & Receivables',
  suppliers: 'Suppliers',
  staff: 'Staff Access',
  hr: 'HR Management',
  branches: 'Branches',
  reports: 'Reports',
  settings: 'Settings',
  subscription_billing: 'Subscription & Billing',
  receipts: 'Receipts',
  tax: 'Tax',
  services: 'Services',
  rentals: 'Rentals',
  restaurant: 'Restaurant & Bar',
  bar_orders: 'Bar Orders',
  fuel_station: 'Fuel Station',
  manufacturing: 'Manufacturing',
  agriculture: 'Agriculture',
  service_business: 'Service Business',
  communication: 'Communication',
  team_messaging: 'Team Messaging',
  accounting: 'Accounting',
  transactions: 'Transaction Accounts & Cash Movements',
  payment_methods: 'Payment Methods',
  other: 'Other',
}
const PERM_GROUPS = [
  { label: 'Subscription & Billing', matcher: (key: string) => key === 'canPaySubscriptionInvoice' },
  { label: 'Dashboard', prefix: 'Dashboard' },
  { label: 'Sales', prefix: 'Sale' },
  { label: 'Products', matcher: (key: string) => key.includes('Product') || key === 'canViewPriceHistory' },
  { label: 'Purchases', prefix: 'Purchase' },
  { label: 'Payables', prefix: 'Payable' },
  { label: 'Expenses', matcher: (key: string) => EXPENSE_PERMISSION_KEYS.includes(key) },
  { label: 'Customers', prefix: 'Customer' },
  { label: 'Receivables', prefix: 'Receivable' },
  { label: 'Suppliers', prefix: 'Supplier' },
  { label: 'Staff', matcher: (key: string) => STAFF_PERMISSION_KEYS.includes(key) },
  { label: 'HR Management', matcher: (key: string) => HR_PERMISSION_KEYS.includes(key) },
  { label: 'Branches', prefix: 'Branch' },
  { label: 'Reports', matcher: (key: string) => REPORT_PERMISSION_KEYS.includes(key) },
  { label: 'Settings', prefix: 'Settings' },
  { label: 'Receipts', prefix: 'Receipt' },
  { label: 'Discounts', prefix: 'Discount' },
  { label: 'Tax', prefix: 'Tax' },
  { label: 'Services', prefix: 'Service' },
  { label: 'Rentals', prefix: 'Rental' },
  { label: 'Restaurant', prefix: 'Restaurant' },
  { label: 'Bar', matcher: (key: string) => key.includes('Bar') || key === 'canAdjustOrderItems' },
  { label: 'Fuel Station', prefix: 'FuelStation' },
  { label: 'Manufacturing', prefix: 'Manufacturing' },
  { label: 'Agriculture', prefix: 'Agriculture' },
  { label: 'Service Business', prefix: 'ServiceBusiness' },
  { label: 'Communication', prefix: 'Communication' },
  { label: 'Accounting', matcher: (key: string) => ACCOUNTING_ACCESS_KEYS.includes(key) },
  { label: 'Transaction Accounts & Cash Movements', matcher: (key: string) => TRANSACTION_PERMISSION_KEYS.includes(key) },
  { label: 'Stock', prefix: 'Stock' },
  { label: 'Payment Methods', matcher: (key: string) => PAYMENT_METHOD_PERMISSION_KEYS.includes(key) },
  { label: 'Data Import', prefix: 'Import' },
]

function matchesPermissionGroup(group: { prefix?: string; matcher?: (key: string) => boolean }, key: string) {
  if (group.matcher) return group.matcher(key)
  if (group.prefix === 'canUse') return key.startsWith('canUse')
  return key.includes(group.prefix || '')
}

function fallbackPermissionName(key: string) {
  if (PERM_LABELS[key]) return PERM_LABELS[key]
  return key
    .replace(/^can/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim()
}

function fallbackPermissionCategoryId(key: string) {
  const group = PERM_GROUPS.find(g => matchesPermissionGroup(g, key))
  return group ? FALLBACK_CATEGORY_IDS[group.label] || group.label : 'other'
}

function fallbackPermissionCategoryName(categoryId: string) {
  return FALLBACK_CATEGORY_NAMES[categoryId] || categoryId
}

function getPermissionGroups(schema: PermissionSchema | null, search: string) {
  const keys = [...new Set([...(schema?.keys || []), ...Object.keys(PERM_LABELS)])].filter(key => !LEGACY_SERVICE_PERMISSION_KEYS.includes(key) && !HIDDEN_LEGACY_PERMISSION_KEYS.has(key))
  const definitions = new Map([...SERVICE_PERMISSION_DEFINITIONS, ...(schema?.permissions || [])].map(permission => [permission.id, permission]))
  const categories = new Map([...SERVICE_PERMISSION_CATEGORIES, ...(schema?.categories || [])].map(category => [category.id, category]))
  const query = search.trim().toLowerCase()
  const groups = new Map<string, { id: string; name: string; permissions: PermissionDefinition[] }>()

  keys.forEach((key) => {
    const definition = definitions.get(key)
    const fallbackCategory = fallbackPermissionCategoryId(key)
    const categoryId = definition?.category || fallbackCategory
    const categoryName = categories.get(categoryId)?.name || fallbackPermissionCategoryName(categoryId)
    const permission: PermissionDefinition = {
      id: key,
      name: definition?.name || PERM_LABELS[key] || fallbackPermissionName(key),
      description: definition?.description,
      category: categoryId,
      available: (definition as PermissionDefinition | undefined)?.available !== false,
    }

    if (query) {
      const searchable = `${permission.name} ${permission.description || ''} ${permission.id} ${categoryName}`.toLowerCase()
      if (!searchable.includes(query)) return
    }

    if (!groups.has(categoryId)) {
      groups.set(categoryId, { id: categoryId, name: categoryName, permissions: [] })
    }
    groups.get(categoryId)?.permissions.push(permission)
  })

  const backendOrder = (schema?.categories || []).map(category => category.id)
  const fallbackOrder = PERM_GROUPS.map(group => FALLBACK_CATEGORY_IDS[group.label] || group.label)
  const order = [...backendOrder, ...fallbackOrder, 'other']

  return [...groups.values()].sort((a, b) => {
    const aIndex = order.indexOf(a.id)
    const bIndex = order.indexOf(b.id)
    if (aIndex === -1 && bIndex === -1) return a.name.localeCompare(b.name)
    if (aIndex === -1) return 1
    if (bIndex === -1) return -1
    return aIndex - bIndex
  })
}

function PermissionMatrix({
  title,
  description,
  schema,
  values,
  onChange,
  search,
  onSearch,
}: {
  title: string
  description?: string
  schema: PermissionSchema | null
  values: Record<string, boolean>
  onChange: (next: Record<string, boolean>) => void
  search: string
  onSearch: (value: string) => void
}) {
  const allKeys = [...new Set([...(schema?.keys || []), ...Object.keys(PERM_LABELS)])].filter(key => !LEGACY_SERVICE_PERMISSION_KEYS.includes(key) && !HIDDEN_LEGACY_PERMISSION_KEYS.has(key))
  const groups = getPermissionGroups(schema, search)
  const unavailableIds = new Set((schema?.permissions || []).filter(p => p.available === false).map(p => p.id))

  const setAll = (checked: boolean) => {
    const next: Record<string, boolean> = { ...values }
    allKeys.forEach((key) => { if (!unavailableIds.has(key)) next[key] = checked })
    onChange(next)
  }

  const setGroup = (keys: string[], checked: boolean) => {
    const next = { ...values }
    keys.forEach((key) => { if (!unavailableIds.has(key)) next[key] = checked })
    onChange(next)
  }

  const setPermission = (key: string, checked: boolean) => {
    if (unavailableIds.has(key)) return
    onChange({ ...values, [key]: checked })
  }

  return (
    <div className="mt-4 rounded-lg border p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm font-medium">{title}</p>
          {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="h-8 w-full text-xs sm:w-48" placeholder="Search permissions..." value={search} onChange={e => onSearch(e.target.value)} />
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setAll(true)}><CheckCheck className="h-3 w-3 mr-1" /> All</Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setAll(false)}><Square className="h-3 w-3 mr-1" /> None</Button>
        </div>
      </div>
      <div className="mt-4 space-y-4">
        {groups.map((group) => {
          const groupKeys = group.permissions.map(permission => permission.id)
          const selectableKeys = group.permissions.filter(permission => permission.available !== false).map(permission => permission.id)
          const selectedCount = selectableKeys.filter(key => values[key]).length
          const allSelected = selectableKeys.length > 0 && selectedCount === selectableKeys.length
          return (
            <div key={group.id} className="rounded-md border bg-muted/20 p-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-semibold">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={element => { if (element) element.indeterminate = selectedCount > 0 && !allSelected }}
                    onChange={e => setGroup(groupKeys, e.target.checked)}
                    className="rounded"
                  />
                  {group.name}
                </span>
                <span className="text-xs font-normal text-muted-foreground">{selectedCount}/{selectableKeys.length}</span>
              </label>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {group.permissions.map(permission => {
                  const unavailable = permission.available === false
                  return (
                  <label key={permission.id} className={`flex min-h-16 items-start gap-2 rounded-md border px-3 py-2 text-xs ${unavailable ? 'bg-muted/40 opacity-70' : 'cursor-pointer bg-background'}`}>
                    <input
                      type="checkbox"
                      checked={unavailable ? false : !!values[permission.id]}
                      disabled={unavailable}
                      onChange={e => setPermission(permission.id, e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <span className="min-w-0 leading-5">
                      <span className="block font-medium text-foreground">{permission.name}</span>
                      {permission.description && (
                        <span className="mt-0.5 block text-muted-foreground">{permission.description}</span>
                      )}
                      {unavailable && (
                        <span className="mt-0.5 block text-amber-600">Not included in your subscription plan</span>
                      )}
                    </span>
                  </label>
                  )
                })}
              </div>
            </div>
          )
        })}
        {!groups.length && (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No permissions match your search.</p>
        )}
      </div>
    </div>
  )
}

export default function RolesPermissionsPage() {
  const [staff, setStaff] = useState<any[]>([])
  const [branches, setBranches] = useState<any[]>([])
  const [permSchema, setPermSchema] = useState<PermissionSchema | null>(null)
  const [loading, setLoading] = useState(true)
  const [showAddForm, setShowAddForm] = useState(false)
  const [expandedPermId, setExpandedPermId] = useState<string | null>(null)
  const [permissions, setPermissions] = useState<Record<string, boolean>>({})
  const [savingPermissionsFor, setSavingPermissionsFor] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'attendant' as 'attendant' | 'manager' | 'accountant', branchId: '', phone: '', cashAccountId: '' })
  const [formPerms, setFormPerms] = useState<Record<string, boolean>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', email: '', phone: '', role: 'attendant' as 'attendant' | 'manager' | 'accountant', branchId: '', cashAccountId: '' })
  const [cashAccounts, setCashAccounts] = useState<any[]>([])
  const [dropdownId, setDropdownId] = useState<string | null>(null)
  const [createdPassword, setCreatedPassword] = useState<{ name: string; email: string; password: string } | null>(null)
  const [staffPasswordResetResult, setStaffPasswordResetResult] = useState<{ staffId: string; email: string; password: string } | null>(null)
  const [staffPasswordDraft, setStaffPasswordDraft] = useState({ password: '', confirmPassword: '' })
  const [resettingPasswordFor, setResettingPasswordFor] = useState<string | null>(null)
  const [permSearch, setPermSearch] = useState('')
  const dropdownRef = useRef<HTMLDivElement>(null)
  const { toast } = useToast()
  const { user, hasPermission } = useJWTAuth()
  const [hoursByUser, setHoursByUser] = useState<Record<string, WorkingHours | null>>({})
  const [savingHours, setSavingHours] = useState<string | null>(null)
  const [businessTimezone, setBusinessTimezone] = useState('Africa/Kampala')
  const canManageHours = user?.role === 'owner' || user?.role === 'saas_admin' || hasPermission('canEditWorkingHours')
  const staffHours = (member: any) => hoursByUser[member.id] !== undefined ? hoursByUser[member.id] : member.workingHours || null
  const saveHours = async (member: any) => {
    if (savingHours) return
    setSavingHours(member.id)
    try {
      await staffApi.update(member.id, { workingHours: staffHours(member) })
      toast({ title: 'Working hours saved' })
      await loadStaff()
    } catch (error: any) {
      toast({ title: 'Working hours not saved', description: error?.message, variant: 'destructive' })
    } finally { setSavingHours(null) }
  }

  const resetStaffPassword = async (member: any) => {
    if (user?.role !== 'owner') return
    if (staffPasswordDraft.password.length < 12) {
      toast({ title: 'Password too short', description: 'Use at least 12 characters.', variant: 'destructive' })
      return
    }
    if (staffPasswordDraft.password !== staffPasswordDraft.confirmPassword) {
      toast({ title: 'Passwords do not match', description: 'Confirm the new password and try again.', variant: 'destructive' })
      return
    }
    if (!(await appConfirm(`Set the password entered for ${member.name || member.email}? Their current password will stop working for future sign-ins.`))) return
    setResettingPasswordFor(member.id)
    try {
      const response = await apiFetch(`/api/staff/${member.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password: staffPasswordDraft.password }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Could not reset the staff password.')
      setStaffPasswordResetResult({ staffId: member.id, email: payload.email, password: staffPasswordDraft.password })
      setStaffPasswordDraft({ password: '', confirmPassword: '' })
      const emailNote = payload.emailSent === false
        ? ` The email to ${payload.email || member.email || 'the staff member'} could not be sent — share the password manually.`
        : ` A copy was also emailed to ${payload.email || member.email || 'the staff member'}.`
      try {
        await navigator.clipboard.writeText(staffPasswordDraft.password)
        toast({ title: 'Staff password changed and copied', description: emailNote })
      } catch {
        toast({ title: 'Staff password changed', description: `The password is shown below. Copy it securely before closing this form.${emailNote}` })
      }
    } catch (error: any) {
      toast({ title: 'Password not reset', description: error?.message || 'Please try again.', variant: 'destructive' })
    } finally { setResettingPasswordFor(null) }
  }

  useEffect(() => {
    apiFetch('/api/settings/business-profile').then(async (response) => {
      if (response.ok) setBusinessTimezone((await response.json()).timezone || 'Africa/Kampala')
    }).catch(() => {})
  }, [])

  useEffect(() => { loadStaff(); loadBranches(); loadPermSchema(); loadCashAccounts() }, [])
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setDropdownId(null)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const loadStaff = async () => {
    try {
      const data = await staffApi.list()
      setStaff(data)
    } catch (err: any) {
      try { setStaff(await getLocalStaff() as any) } catch {
        toast({ variant: 'destructive', title: 'Failed to load staff', description: err?.message })
      }
    } finally { setLoading(false) }
  }

  const loadBranches = async () => {
    try {
      const data = await branchesApi.active()
      setBranches(data)
    } catch {
      try { setBranches(await getLocalBranches() as any) } catch {}
    }
  }

  const loadPermSchema = async () => {
    try {
      const data = await staffApi.getPermissionsSchema()
      setPermSchema(data)
    } catch {}
  }

  const loadCashAccounts = async () => {
    try {
      const res = await apiFetch('/api/expenses/cash-accounts')
      if (res.ok) {
        const data = await res.json()
        setCashAccounts(data)
      }
    } catch {}
  }

  const handleCreate = async () => {
    if (!form.name.trim()) {
      toast({ variant: 'destructive', title: 'Name is required' })
      return
    }
    if (!form.email.trim()) {
      toast({ variant: 'destructive', title: 'Email is required' })
      return
    }
    if (!form.password || form.password.length < 12) {
      toast({ variant: 'destructive', title: 'Password required', description: 'Use at least 12 characters.' })
      return
    }
    if (!form.branchId) {
      toast({ variant: 'destructive', title: 'Branch is required' })
      return
    }
    try {
      const permissionKeys = [...new Set([...(permSchema?.keys || []), ...Object.keys(PERM_LABELS)])]
      const explicitPermissions = Object.fromEntries(permissionKeys.map(key => [key, Boolean(formPerms[key])]))
      const result = await staffApi.create({ ...form, name: form.name || form.email.split('@')[0], permissions: explicitPermissions })
      toast({ title: 'Staff created successfully' })
      setShowAddForm(false)
      setForm({ name: '', email: '', password: '', role: 'attendant' as 'attendant' | 'manager' | 'accountant', branchId: '', phone: '', cashAccountId: '' })
      setFormPerms({})
      loadStaff()
      if (result?.password) {
        setCreatedPassword({ name: result.staff?.name || form.name || form.email, email: form.email, password: result.password })
      }
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed to create staff', description: err?.message })
    }
  }

  const handleDeactivate = async (id: string) => {
    if (!(await appConfirm('Deactivate this staff member?'))) return
    try {
      await staffApi.deactivate(id)
      toast({ title: 'Staff deactivated' })
      loadStaff()
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed', description: err?.message })
    }
  }

  const startEdit = (s: any) => {
    setStaffPasswordResetResult(null)
    setStaffPasswordDraft({ password: '', confirmPassword: '' })
    setEditingId(s.id)
    setEditForm({ name: s.name || '', email: s.email || '', phone: s.phone || '', role: s.role || 'attendant', branchId: s.branchId || '', cashAccountId: s.cashAccountId || '' })
    setDropdownId(null)
  }

  const handleSaveEdit = async (id: string) => {
    try {
      await staffApi.update(id, editForm)
      toast({ title: 'Staff updated' })
      setStaffPasswordResetResult(null)
      setEditingId(null)
      loadStaff()
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed to update', description: err?.message })
    }
  }

  const handleUpdateRole = async (id: string, role: 'attendant' | 'manager' | 'accountant') => {
    try {
      await staffApi.update(id, { role })
      toast({ title: 'Role updated' })
      loadStaff()
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed', description: err?.message })
    }
  }

  const togglePermissions = async (id: string) => {
    if (expandedPermId === id) {
      setExpandedPermId(null)
      setPermissions({})
      return
    }
    try {
      const perms = await staffApi.getPermissions(id)
      setPermissions(perms)
      setExpandedPermId(id)
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed to load permissions', description: err?.message })
    }
  }

  const handleSavePermissions = async (id: string) => {
    if (savingPermissionsFor) return
    setSavingPermissionsFor(id)
    try {
      const unavailableIds = new Set((permSchema?.permissions || []).filter(p => p.available === false).map(p => p.id))
      const payload = Object.fromEntries(Object.entries(permissions).filter(([key]) => !unavailableIds.has(key)))
      const saved = await staffApi.updatePermissions(id, payload)
      const persisted = await staffApi.getPermissions(id)
      const savedPermissions = saved?.permissions || {}
      const keys = Object.keys(payload)
      const mismatchedKey = keys.find(key =>
        Boolean(permissions[key]) !== Boolean(savedPermissions[key]) ||
        Boolean(permissions[key]) !== Boolean(persisted?.[key]),
      )
      if (mismatchedKey) {
        setPermissions(persisted)
        throw new Error(`Permission ${PERM_LABELS[mismatchedKey] || mismatchedKey} did not persist. The form has been refreshed; try saving again.`)
      }
      setPermissions(persisted)
      toast({ title: 'Permissions updated' })
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Failed', description: err?.message })
    } finally {
      setSavingPermissionsFor(null)
    }
  }

  const roleBadgeColor: Record<string, string> = {
    owner: 'bg-amber-100 text-amber-700',
    manager: 'bg-blue-100 text-blue-700',
    accountant: 'bg-purple-100 text-purple-700',
    attendant: 'bg-gray-100 text-gray-700',
  }

  if (loading) return <div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>

  return (
    <div className="space-y-6 p-4 lg:p-6">
      {createdPassword && (
        <Card className="border-green-500 bg-green-50 dark:bg-green-950/30">
          <CardHeader>
            <CardTitle className="text-green-700 dark:text-green-400">Staff Created — Save These Credentials</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Share these login credentials with <strong>{createdPassword.name}</strong>. They will need them to log in.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Email</p>
                  <p className="font-mono text-sm font-medium">{createdPassword.email}</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">Password</p>
                  <p className="font-mono text-sm font-medium">{createdPassword.password}</p>
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <Button size="sm" variant="outline" onClick={() => {
                  navigator.clipboard?.writeText(`Email: ${createdPassword.email}\nPassword: ${createdPassword.password}`)
                  toast({ title: 'Credentials copied to clipboard' })
                }}>
                  Copy Credentials
                </Button>
                <Button size="sm" onClick={() => setCreatedPassword(null)}>Done</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Staff Access & Permissions</h1>
          <p className="text-muted-foreground">Choose what each staff member can see, create, edit, or manage in the business.</p>
        </div>
        <Button onClick={() => setShowAddForm(!showAddForm)} className="w-full sm:w-auto">
          <Plus className="h-4 w-4 mr-2" />Add Staff
        </Button>
      </div>

      {showAddForm && (
        <Card>
          <CardHeader><CardTitle>Create New Staff</CardTitle></CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>Full Name</Label><Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="John Doe" required /></div>
              <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="john@example.com" required /></div>
              <div className="space-y-2"><Label>Password</Label><Input type="password" autoComplete="new-password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="Min 12 chars" required minLength={12} /></div>
              <div className="space-y-2"><Label>Phone</Label><Input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+256..." /></div>
              <div className="space-y-2">
                <Label>Role</Label>
                <select value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value as 'attendant' | 'manager' | 'accountant' }))}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="manager">Manager</option>
                  <option value="accountant">Accountant</option>
                  <option value="attendant">Attendant</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label>Branch</Label>
                <select value={form.branchId} onChange={e => setForm(f => ({ ...f, branchId: e.target.value }))}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="">Select branch</option>
                  {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Cash Account</Label>
                <select value={form.cashAccountId} onChange={e => setForm(f => ({ ...f, cashAccountId: e.target.value }))}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="">No cash account (cannot transact)</option>
                  {cashAccounts.map((a: any) => <option key={a.id} value={a.id}>{a.name} ({a.type})</option>)}
                </select>
                <p className="text-xs text-muted-foreground">Required for staff who handle cash, record sales, or make payments</p>
              </div>
            </div>
            <PermissionMatrix
              title="Permissions"
              description="Tick a whole module or choose only the actions this staff member should access."
              schema={permSchema}
              values={formPerms}
              onChange={setFormPerms}
              search={permSearch}
              onSearch={setPermSearch}
            />
            <div className="flex gap-2 mt-4">
              <Button onClick={handleCreate}>Create Staff</Button>
              <Button onClick={() => setShowAddForm(false)} variant="outline">Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Staff Members ({staff.length})</CardTitle></CardHeader>
        <CardContent>
          {staff.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No staff members yet</p>
          ) : (
            <div className="space-y-3">
              {staff.map((s: any) => (
                <div key={s.id} className="border rounded-lg p-4 group">
                  {editingId === s.id ? (
                    <div className="space-y-3">
                      <p className="text-sm font-medium">Edit Staff</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div><Label className="text-xs">Name</Label><Input value={editForm.name} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} className="h-8 text-sm" /></div>
                        <div><Label className="text-xs">Email</Label><Input value={editForm.email} onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))} className="h-8 text-sm" /></div>
                        <div><Label className="text-xs">Phone</Label><Input value={editForm.phone} onChange={e => setEditForm(f => ({ ...f, phone: e.target.value }))} className="h-8 text-sm" /></div>
                        <div><Label className="text-xs">Role</Label>
                          <select value={editForm.role} onChange={e => setEditForm(f => ({ ...f, role: e.target.value as 'attendant' | 'manager' | 'accountant' }))} className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm">
                            <option value="manager">Manager</option>
                            <option value="accountant">Accountant</option>
                            <option value="attendant">Attendant</option>
                          </select>
                        </div>
                        <div><Label className="text-xs">Branch</Label>
                          <select value={editForm.branchId} onChange={e => setEditForm(f => ({ ...f, branchId: e.target.value }))} className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm">
                            <option value="">Select branch</option>
                            {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </select>
                        </div>
                        <div><Label className="text-xs">Cash Account</Label>
                          <select value={editForm.cashAccountId} onChange={e => setEditForm(f => ({ ...f, cashAccountId: e.target.value }))} className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm">
                            <option value="">No cash account (cannot transact)</option>
                            {cashAccounts.map((a: any) => <option key={a.id} value={a.id}>{a.name} ({a.type})</option>)}
                          </select>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button onClick={() => handleSaveEdit(s.id)} size="sm">Save</Button>
                        <Button onClick={() => { setStaffPasswordResetResult(null); setStaffPasswordDraft({ password: '', confirmPassword: '' }); setEditingId(null) }} variant="outline" size="sm">Cancel</Button>
                      </div>
                      {user?.role === 'owner' && s.role !== 'owner' && (
                        <div className="space-y-2 rounded-md border p-3">
                          <div>
                            <p className="text-sm font-medium">Reset staff password</p>
                            <p className="text-xs text-muted-foreground">Enter and confirm a new password. The current password will stop working for future sign-ins.</p>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="space-y-1"><Label htmlFor={`staff-new-password-${s.id}`} className="text-xs">New password</Label><Input id={`staff-new-password-${s.id}`} type="password" autoComplete="new-password" minLength={12} value={staffPasswordDraft.password} onChange={event => setStaffPasswordDraft(draft => ({ ...draft, password: event.target.value }))} /></div>
                            <div className="space-y-1"><Label htmlFor={`staff-confirm-password-${s.id}`} className="text-xs">Confirm password</Label><Input id={`staff-confirm-password-${s.id}`} type="password" autoComplete="new-password" minLength={12} value={staffPasswordDraft.confirmPassword} onChange={event => setStaffPasswordDraft(draft => ({ ...draft, confirmPassword: event.target.value }))} /></div>
                          </div>
                          <Button type="button" variant="outline" size="sm" onClick={() => void resetStaffPassword(s)} disabled={resettingPasswordFor === s.id || !staffPasswordDraft.password || !staffPasswordDraft.confirmPassword}>
                            {resettingPasswordFor === s.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
                            Set new password
                          </Button>
                          {staffPasswordResetResult?.staffId === s.id && (
                            <div className="space-y-2 rounded-md bg-muted/40 p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <code className="break-all text-sm font-semibold">{staffPasswordResetResult.password}</code>
                                <Button type="button" variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(staffPasswordResetResult.password).then(() => toast({ title: 'Password copied' })).catch(() => toast({ title: 'Could not access clipboard', description: 'Select and copy the password manually.', variant: 'destructive' })) }}><Copy className="mr-2 h-4 w-4" />Copy password</Button>
                              </div>
                              <p className="text-xs text-muted-foreground">Password updated for {staffPasswordResetResult.email}. Copy and share it securely before closing this form.</p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                          {(s.name || s.email).charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-medium">{s.name || s.email}</p>
                          <p className="text-sm text-muted-foreground">{s.email} {s.branch?.name && `· ${s.branch.name}`}</p>
                          {s.isCrossBusinessOwner ? (
                            <p className="mt-1 text-xs font-medium text-muted-foreground">Business owner · Full access</p>
                          ) : (
                            <div className="flex items-center gap-1.5 mt-1">
                              {s.cashAccount ? (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 inline-flex items-center gap-1">
                                  <Wallet className="h-3 w-3" /> {s.cashAccount.name}
                                </span>
                              ) : (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 inline-flex items-center gap-1">
                                  <Wallet className="h-3 w-3" /> No cash account
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-xs px-2 py-1 rounded-full ${roleBadgeColor[s.role] || 'bg-gray-100 text-gray-700'}`}>{s.role}</span>
                        <span className={`text-xs px-2 py-1 rounded-full ${s.isActive ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{s.isActive ? 'Active' : 'Inactive'}</span>
                        {!s.isCrossBusinessOwner && <div className="relative" ref={dropdownId === s.id ? dropdownRef : undefined}>
                          <button
                            onClick={() => setDropdownId(dropdownId === s.id ? null : s.id)}
                            className="p-1.5 rounded-md hover:bg-muted opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                          >
                            <MoreVertical className="h-4 w-4 text-muted-foreground" />
                          </button>
                          {dropdownId === s.id && (
                            <div className="absolute right-0 top-8 z-50 w-44 rounded-md border bg-popover p-1 shadow-md">
                              <button onClick={() => startEdit(s)} className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-muted">
                                <Edit className="h-3.5 w-3.5" /> Edit
                              </button>
                              <button onClick={() => { togglePermissions(s.id); setDropdownId(null) }} className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-muted">
                                <Key className="h-3.5 w-3.5" /> Permissions
                              </button>
                              <button onClick={() => { handleDeactivate(s.id); setDropdownId(null) }} className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-muted text-orange-600">
                                <Ban className="h-3.5 w-3.5" /> {s.isActive ? 'Suspend' : 'Reactivate'}
                              </button>
                              <button onClick={() => { handleDeactivate(s.id); setDropdownId(null) }} className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-muted text-destructive">
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </button>
                            </div>
                          )}
                        </div>}
                      </div>
                    </div>
                  )}

                  {expandedPermId === s.id && (
                    <div className="mt-4 border-t pt-4">
                      <PermissionMatrix
                        title={`Permissions for ${s.name || s.email}`}
                        description="Tick a whole module or choose only the actions this staff member should access."
                        schema={permSchema}
                        values={permissions}
                        onChange={setPermissions}
                        search={permSearch}
                        onSearch={setPermSearch}
                      />
                      <Button onClick={() => handleSavePermissions(s.id)} size="sm" className="mt-3" disabled={savingPermissionsFor !== null}>
                        {savingPermissionsFor === s.id ? 'Saving...' : 'Save Permissions'}
                      </Button>
                      {s.role !== 'owner' && (
                        <div className="mt-5 space-y-3">
                          <WorkingHoursEditor custom value={staffHours(s)} timezone={businessTimezone}
                            onChange={(workingHours) => setHoursByUser((previous) => ({ ...previous, [s.id]: workingHours }))}
                            disabled={!canManageHours || Boolean(savingHours) || (s.id === user?.id && user?.role !== 'owner' && user?.role !== 'saas_admin')} />
                          <Button size="sm" onClick={() => saveHours(s)} disabled={!canManageHours || Boolean(savingHours) || (s.id === user?.id && user?.role !== 'owner' && user?.role !== 'saas_admin')}>
                            {savingHours === s.id ? 'Saving...' : 'Save Working Hours'}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  )
}

