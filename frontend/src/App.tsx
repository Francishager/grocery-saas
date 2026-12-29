import { lazy, Suspense, useEffect, useState, ReactNode } from 'react'
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { AppFeedback } from '@/lib/appFeedback'
import { useJWTAuth } from '@/contexts/JWTAuthContext'
import { RoleRoute } from '@/guard/RoleRoute'
import { FeatureGuard } from '@/components/FeatureGuard'
import { servicePagePermissions } from '@/lib/servicePermissions'
import { PwaRefreshControl } from '@/components/PwaRefreshControl'
import { getApiAuthEndpoint } from '@/lib/apiConfig'
import { SECURITY_SETUP_REQUIRED_EVENT } from '@/lib/api'
import { BUSINESS_SWITCH_SECURITY_ENABLED } from '@/lib/businessSwitchSecurity'
 

const LoginPage = lazy(() => import('@/pages/auth/LoginPage'))
const WaiterPortalPage = lazy(() => import('@/pages/auth/WaiterPortalPage'))
const SecurityEnrollmentPage = lazy(() => import('@/pages/auth/SecurityEnrollmentPage'))
const SaaSAdminLoginPage = lazy(() => import('@/pages/auth/SaaSAdminLoginPage'))
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage'))
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage'))
const AcceptInvitation = lazy(() => import('@/pages/auth/AcceptInvitation'))
const EmailVerifyPage = lazy(() => import('@/pages/EmailVerifyPage'))
const UnauthorizedPage = lazy(() => import('@/pages/auth/UnauthorizedPage'))
const DashboardPage = lazy(() => import('@/pages/DashboardPage'))
const ClinicManagementPage = lazy(() => import('@/pages/ClinicManagementPage'))
const WardManagementPage = lazy(() => import('@/pages/WardManagementPage'))
const InsuranceClaimsPage = lazy(() => import('@/pages/InsuranceClaimsPage'))
const ClinicalSafetyPage = lazy(() => import('@/pages/ClinicalSafetyPage'))
const HospitalBillingPage = lazy(() => import('@/pages/HospitalBillingPage'))
const PharmacyManagementPage = lazy(() => import('@/pages/PharmacyManagementPage'))
const SchoolManagementPage = lazy(() => import('@/pages/SchoolManagementPage'))
const SchoolSickBayPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolSickBayPage })))
const SchoolTransportFleetPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolTransportFleetPage })))
const SchoolTransportStaffPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolTransportStaffPage })))
const SchoolTransportAssignmentsPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolTransportAssignmentsPage })))
const SchoolTransportEventsPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolTransportEventsPage })))
const SchoolPickupsPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolPickupsPage })))
const SchoolParentMessagesPage = lazy(() => import('@/pages/SchoolCarePage').then(m => ({ default: m.SchoolParentMessagesPage })))
const ParentPortalPage = lazy(() => import('@/pages/ParentPortalPage'))
const StudentAdmissionPage = lazy(() => import('@/pages/StudentAdmissionPage'))
const ReportsPage = lazy(() => import('@/pages/ReportsPage'))
const SalesPage = lazy(() => import('@/pages/SalesPage'))
const QuotationsPage = lazy(() => import('@/pages/QuotationsPage'))
const InventoryPage = lazy(() => import('@/pages/InventoryPage'))
const StorehousePage = lazy(() => import('@/pages/StorehousePage'))
const BusinessAdvisorPage = lazy(() => import('@/pages/BusinessAdvisorPage'))
const AuditLogPage = lazy(() => import('@/pages/AuditLogPage'))
const BranchesPage = lazy(() => import('@/pages/BranchesPage'))
const TrashPage = lazy(() => import('@/pages/TrashPage'))
const StaffPage = lazy(() => import('@/pages/StaffPage'))
const BusinessSettingsPage = lazy(() => import('@/pages/BusinessSettingsPage'))
const RolesPermissionsPage = lazy(() => import('@/pages/RolesPermissionsPage'))
const TaxManagementPage = lazy(() => import('@/pages/TaxManagementPage'))
const PromotionsPage = lazy(() => import('@/pages/PromotionsPage'))
const ReceiptSettingsPage = lazy(() => import('@/pages/ReceiptSettingsPage'))
const ReceivablesPage = lazy(() => import('@/pages/receivables/ReceivablesPage'))
const CustomerProfilePage = lazy(() => import('@/pages/receivables/CustomerProfilePage'))
const ReceivableReconciliationPage = lazy(() => import('@/pages/receivables/ReceivableReconciliationPage'))
const PayablesPage = lazy(() => import('@/pages/receivables/PayablesPage'))
const RentalsPage = lazy(() => import('@/pages/RentalsPage'))
const FinancialServicesPage = lazy(() => import('@/pages/FinancialServicesPage'))
const RentalItemsPage = lazy(() => import('@/pages/RentalItemsPage'))
const RentalPaymentsPage = lazy(() => import('@/pages/RentalPaymentsPage'))
const RentalCRMPage = lazy(() => import('@/pages/CRMPage'))
const EmailCampaignPage = lazy(() => import('@/pages/EmailCampaignPage'))
const RentalPlannerPage = lazy(() => import('@/pages/RentalPlannerPage'))
const PropertyManagementPage = lazy(() => import('@/pages/PropertyManagementPage'))
const ReturnsPage = lazy(() => import('@/pages/ReturnsPage'))
const AccountingPage = lazy(() => import('@/pages/accounting/AccountingPage'))
const FinancialYearClosePage = lazy(() => import('@/pages/accounting/FinancialYearClosePage'))
const TransactionAccountsPage = lazy(() => import('@/pages/accounting/TransactionAccountsPage'))
const StaffTillSheetPage = lazy(() => import('@/pages/accounting/StaffTillSheetPage'))
const DataImporterPage = lazy(() => import('@/pages/inventory/DataImporterPage'))
const HRPage = lazy(() => import('@/pages/HRPage'))
const HRAccountingConfigPage = lazy(() => import('@/pages/HRAccountingConfigPage'))
const DepartmentManagementPage = lazy(() => import('@/pages/hr/DepartmentManagementPage'))
const PositionManagementPage = lazy(() => import('@/pages/hr/PositionManagementPage'))
const EmployeeManagementPage = lazy(() => import('@/pages/hr/EmployeeManagementPage'))
const ContractManagementPage = lazy(() => import('@/pages/hr/ContractManagementPage'))
const DocumentManagementPage = lazy(() => import('@/pages/hr/DocumentManagementPage'))
const UnitTeamManagementPage = lazy(() => import('@/pages/hr/UnitTeamManagementPage'))
const AttendanceListPage = lazy(() => import('@/pages/hr/AttendanceListPage'))
const AttendanceCheckPage = lazy(() => import('@/pages/hr/AttendanceCheckPage'))
const ShiftManagementPage = lazy(() => import('@/pages/hr/ShiftManagementPage'))
const LeaveRequestPage = lazy(() => import('@/pages/hr/LeaveRequestPage'))
const LeaveApprovalPage = lazy(() => import('@/pages/hr/LeaveApprovalPage'))
const TransfersPage = lazy(() => import('@/pages/TransfersPage'))
const CommunicationPage = lazy(() => import('@/pages/CommunicationPage'))
const SmsPage = lazy(() => import('@/pages/SmsPage'))
const IntegrationsPage = lazy(() => import('@/pages/IntegrationsPage'))
const PaymentsPage = lazy(() => import('@/pages/PaymentsPage'))
const RestaurantPage = lazy(() => import('@/pages/RestaurantPage'))
const FuelStationPage = lazy(() => import('@/pages/FuelStationPage'))
const ManufacturingPage = lazy(() => import('@/pages/ManufacturingPage'))
const AgriculturePage = lazy(() => import('@/pages/AgriculturePage'))
const ServiceBusinessPage = lazy(() => import('@/pages/ServiceBusinessPage'))
const SalonPage = lazy(() => import('@/pages/SalonPage'))
const SalonAdvancedPage = lazy(() => import('@/pages/SalonAdvancedPage'))
const SalonStylistsPage = lazy(() => import('@/pages/SalonStylistsPage'))
const PublicServiceFeedbackPage = lazy(() => import('@/pages/PublicServiceFeedbackPage'))
const PublicSalonBookingPage = lazy(() => import('@/pages/PublicSalonBookingPage'))
const PublicWebsite = lazy(() => import('@/pages/public/PublicWebsite'))
const CountryLandingPage = lazy(() => import('@/pages/public/country/CountryLandingPage'))
import { countries as countryContents } from '@/pages/public/country/countryContent'
import type { CountryLang } from '@/pages/public/country/countryContent'
const DemoRequestsPage = lazy(() => import('@/pages/SaaSAdmin/DemoRequestsPage'))
const PublicAIConversationsPage = lazy(() => import('@/pages/SaaSAdmin/PublicAIConversationsPage'))
const PublicTestimonialsPage = lazy(() => import('@/pages/SaaSAdmin/PublicTestimonialsPage'))
const PublicWebsiteToolsPage = lazy(() => import('@/pages/SaaSAdmin/PublicWebsiteToolsPage'))
const UserProfilePage = lazy(() => import('@/pages/UserProfilePage'))
const ReferralPage = lazy(() => import('@/pages/ReferralPage'))
const ExpensesPage = lazy(() => import('@/pages/expenses/ExpensesPage'))
const CreditDebitNotesPage = lazy(() => import('@/pages/CreditDebitNotesPage'))
const PaymentPage = lazy(() => import('@/pages/PaymentPage'))
const ProcurementNetworkPage = lazy(() => import('@/pages/ProcurementNetworkPage'))
const SaaSAdminDashboard = lazy(() => import('@/pages/SaaSAdmin/Dashboard'))
const BusinessesPage = lazy(() => import('@/pages/SaaSAdmin/BusinessesPage'))
const ProvisionPage = lazy(() => import('@/pages/SaaSAdmin/ProvisionPage'))
const PlansPage = lazy(() => import('@/pages/SaaSAdmin/PlansPage'))
const FeaturesPage = lazy(() => import('@/pages/SaaSAdmin/FeaturesPage'))
const HRModuleSettingsPage = lazy(() => import('@/pages/SaaSAdmin/HRModuleSettingsPage'))
const OwnersPage = lazy(() => import('@/pages/SaaSAdmin/OwnersPage'))
const SubscriptionsPage = lazy(() => import('@/pages/SaaSAdmin/SubscriptionsPage'))
const PayoutsPage = lazy(() => import('@/pages/SaaSAdmin/PayoutsPage'))
const PlatformPaymentsPage = lazy(() => import('@/pages/SaaSAdmin/PlatformPaymentsPage'))
const InvitationsList = lazy(() => import('@/pages/SaaSAdmin/InvitationsList'))
const TenantDetailPage = lazy(() => import('@/pages/SaaSAdmin/TenantDetailPage'))
const PlatformAuditPage = lazy(() => import('@/pages/SaaSAdmin/PlatformAuditPage'))
const ReferralDashboard = lazy(() => import('@/pages/SaaSAdmin/ReferralDashboard'))
const UserGuidePage = lazy(() => import('@/pages/SaaSAdmin/UserGuidePage'))
const ManufacturingGuidePage = lazy(() => import('@/pages/SaaSAdmin/ManufacturingGuidePage'))
const ProcurementGuidePage = lazy(() => import('@/pages/SaaSAdmin/ProcurementGuidePage'))
const FuelStationGuidePage = lazy(() => import('@/pages/SaaSAdmin/FuelStationGuidePage'))
const PlatformStaffPage = lazy(() => import('@/pages/SaaSAdmin/PlatformStaffPage'))
const SaaSAdminLayout = lazy(() => import('@/components/layout/SaaSAdminLayout').then(module => ({ default: module.SaaSAdminLayout })))
const TenantLayout = lazy(() => import('@/components/layout/TenantLayout').then(module => ({ default: module.TenantLayout })))
 
// Public Route — redirects logged-in users to their dashboard
function PublicRoute({ children, redirectTo = '/tenant/dashboard' }: { children: React.ReactNode; redirectTo?: string }) {
  const { isAuthenticated, isPlatformUser } = useJWTAuth()
 
  if (isAuthenticated) {
    const dest = isPlatformUser() ? '/saas/dashboard' : redirectTo
    return <Navigate to={dest} replace />
  }
 
  return <>{children}</>
}

const APP_HOSTNAMES = new Set(['core.jibusales.app', 'app.jibusales.app'])
const PUBLIC_HOSTNAMES = new Set(['jibusales.app', 'www.jibusales.app'])
const PUBLIC_SITE_ORIGIN = 'https://jibusales.app'
const APP_ORIGIN = 'https://core.jibusales.app'
// Paths that belong to the business app and must live on core.jibusales.app.
const APP_ROUTE_PREFIXES = ['/tenant', '/saas', '/login', '/register', '/forgot-password', '/waiter', '/parent', '/unauthorized', '/accept-invitation', '/settings/email-verify']

function isAppPath(pathname: string) {
  return APP_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

// Marketing/website pages only live on the public domain. When the SPA is
// opened on an app hostname, send visitors to jibusales.app instead.
function usePublicSiteOnly() {
  useEffect(() => {
    if (APP_HOSTNAMES.has(window.location.hostname)) {
      window.location.replace(`${PUBLIC_SITE_ORIGIN}${window.location.pathname}${window.location.search}${window.location.hash}`)
    }
  }, [])
}

// Business app pages only live on core.jibusales.app. If they are opened on
// the public domain, send the user to the app subdomain instead.
function useAppHostOnly(pathname: string, search: string, hash: string) {
  const shouldRedirect = PUBLIC_HOSTNAMES.has(window.location.hostname) && isAppPath(pathname)
  useEffect(() => {
    if (shouldRedirect) {
      window.location.replace(`${APP_ORIGIN}${pathname}${search}${hash}`)
    }
  }, [shouldRedirect, pathname, search, hash])
  return shouldRedirect
}

function PublicWebsiteRoute({ page }: { page: 'home' | 'features' | 'solutions' | 'industry' | 'pricing' | 'about' | 'contact' | 'demo' }) {
  usePublicSiteOnly()
  if (APP_HOSTNAMES.has(window.location.hostname)) return null
  return <PublicWebsite page={page} />
}

function CountryRoute({ slug, lang = 'en' }: { slug: string; lang?: CountryLang }) {
  usePublicSiteOnly()
  const country = countryContents[slug]
  if (APP_HOSTNAMES.has(window.location.hostname)) return null
  if (!country) return <Navigate to="/" replace />
  return <CountryLandingPage country={country} lang={lang} />
}

function SecurityEnrollmentGate({ children }: { children: ReactNode }) {
  const location = useLocation()
  const { isAuthenticated, isPlatformUser, tokens, updateUser, user } = useJWTAuth()
  const [state, setState] = useState<'checking' | 'required' | 'ready' | 'error'>('checking')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const shouldCheckSecurity = BUSINESS_SWITCH_SECURITY_ENABLED && (user?.role === 'owner' || Boolean(user?.securitySetupRequired))
    if (!isAuthenticated || !tokens?.accessToken || !shouldCheckSecurity || isPlatformUser()) { setState('ready'); return }
    if (user.securityScopeVersion === 2) {
      setState(user.securitySetupRequired ? 'required' : 'ready')
      return
    }
    let cancelled = false
    setState('checking')
    setError('')
    fetch(`${getApiAuthEndpoint()}/security/status`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } })
      .then(async response => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || data.message || 'Could not verify account security.')
        if (cancelled) return
        updateUser({ securitySetupRequired: Boolean(data.setupRequired), businessSwitchSecurityMethod: data.method || null, securityScopeVersion: 2 })
        setState(data.setupRequired ? 'required' : 'ready')
      })
      .catch(cause => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : 'Account security could not be checked. Reconnect and retry.')
        setState('error')
      })
    return () => { cancelled = true }
  }, [isAuthenticated, isPlatformUser, tokens?.accessToken, user?.role, user?.securityScopeVersion, user?.securitySetupRequired, attempt])

  useEffect(() => {
    const handleRequired = () => {
      if (user?.role !== 'owner') return
      updateUser({ securitySetupRequired: true, securityScopeVersion: 2 })
      setState('required')
    }
    window.addEventListener(SECURITY_SETUP_REQUIRED_EVENT, handleRequired)
    return () => window.removeEventListener(SECURITY_SETUP_REQUIRED_EVENT, handleRequired)
  }, [updateUser, user?.role])

  if (location.pathname.startsWith('/waiter/') || location.pathname.startsWith('/parent')) return <>{children}</>

  const shouldCheckSecurity = BUSINESS_SWITCH_SECURITY_ENABLED && (user?.role === 'owner' || Boolean(user?.securitySetupRequired))
  if (!isAuthenticated || !shouldCheckSecurity || isPlatformUser()) return <>{children}</>
  if (user.securityScopeVersion === 2) {
    if (!user.securitySetupRequired) return <>{children}</>
    return <SecurityEnrollmentPage onCompleted={() => setState('ready')} />
  }
  if (state === 'ready') return <>{children}</>
  if (state === 'required') return <SecurityEnrollmentPage onCompleted={() => setState('ready')} />
  if (state === 'error') return <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"><section role="alert" className="max-w-md rounded-lg border bg-card p-6 text-center"><h1 className="text-lg font-semibold">Security check unavailable</h1><p className="mt-2 text-sm text-muted-foreground">{error}</p><button onClick={() => setAttempt(value => value + 1)} className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Retry security check</button></section></main>
  return <main className="flex min-h-screen items-center justify-center bg-background text-foreground"><span className="animate-pulse text-sm text-muted-foreground" role="status">Verifying account security…</span></main>
}

function App() {
  const location = useLocation()
  const isWaiterRoute = location.pathname.startsWith('/waiter/') || location.pathname.startsWith('/parent')
  const { isAuthenticated, isPlatformUser, user } = useJWTAuth()
  const redirectToApp = useAppHostOnly(location.pathname, location.search, location.hash)
  useEffect(() => {
    if (isWaiterRoute || !isAuthenticated || (BUSINESS_SWITCH_SECURITY_ENABLED && user?.securitySetupRequired !== false) || isPlatformUser()) return
    let cancelled = false
    void import('@/db/sync').then(({ initSync }) => {
      if (!cancelled) return initSync()
    }).catch((error) => console.error('Offline data sync could not start:', error))
    return () => { cancelled = true }
  }, [isAuthenticated, isPlatformUser, user?.securitySetupRequired, isWaiterRoute])

  if (redirectToApp) return null

  return (
    <SecurityEnrollmentGate>
      <Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center px-4 text-sm text-muted-foreground" role="status">Loading page...</div>}>
      <Routes key={user?.tenantId || 'public'}>
        {/* ========== Public Routes ========== */}
        <Route path="/" element={<PublicWebsiteRoute page="home" />} />
        <Route path="/features" element={<PublicWebsiteRoute page="features" />} />
        <Route path="/solutions" element={<PublicWebsiteRoute page="solutions" />} />
        <Route path="/solutions/:industry" element={<PublicWebsiteRoute page="industry" />} />
        <Route path="/pricing" element={<PublicWebsiteRoute page="pricing" />} />
        <Route path="/about" element={<PublicWebsiteRoute page="about" />} />
        <Route path="/contact" element={<PublicWebsiteRoute page="contact" />} />
        <Route path="/book-a-demo" element={<PublicWebsiteRoute page="demo" />} />
        <Route path="/ghana" element={<CountryRoute slug="ghana" />} />
        <Route path="/zambia" element={<CountryRoute slug="zambia" />} />
        <Route path="/south-africa" element={<CountryRoute slug="south-africa" />} />
        <Route path="/malawi" element={<CountryRoute slug="malawi" />} />
        <Route path="/morocco" element={<CountryRoute slug="morocco" />} />
        <Route path="/morocco/fr" element={<CountryRoute slug="morocco" lang="fr" />} />
        <Route path="/morocco/ar" element={<CountryRoute slug="morocco" lang="ar" />} />
        <Route path="/waiter/login" element={<WaiterPortalPage />} />
        <Route path="/waiter/orders" element={<WaiterPortalPage />} />
        <Route path="/waiter/*" element={<Navigate to="/waiter/login" replace />} />
        <Route path="/parent" element={<ParentPortalPage />} />
        <Route path="/parent/*" element={<ParentPortalPage />} />
        <Route path="/tenant/login" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/saas/login" element={
          <PublicRoute redirectTo="/saas/dashboard">
            <SaaSAdminLoginPage />
          </PublicRoute>
        } />
        <Route path="/register" element={
          <PublicRoute>
            <RegisterPage />
          </PublicRoute>
        } />
        <Route path="/forgot-password" element={
          <ForgotPasswordPage />
        } />
        <Route path="/unauthorized" element={<UnauthorizedPage />} />
        <Route path="/accept-invitation/:token" element={<AcceptInvitation />} />
        <Route path="/settings/email-verify" element={<EmailVerifyPage />} />
        <Route path="/service-feedback/:token" element={<PublicServiceFeedbackPage />} />
        <Route path="/book/:slug" element={<PublicSalonBookingPage />} />
 
        {/* ========== SaaS Admin Routes — /saas/* ========== */}
        <Route
          path="/saas"
          element={
            <RoleRoute roles={['saas_admin']} loginPath="/saas/login">
              <SaaSAdminLayout />
            </RoleRoute>
          }
        >
          <Route index element={<Navigate to="/saas/dashboard" replace />} />
          <Route path="dashboard" element={<SaaSAdminDashboard />} />
          <Route path="demo-requests" element={<DemoRequestsPage />} />
          <Route path="ai-conversations" element={<PublicAIConversationsPage />} />
          <Route path="testimonials" element={<PublicTestimonialsPage />} />
          <Route path="website-tools" element={<PublicWebsiteToolsPage />} />
          <Route path="businesses" element={<BusinessesPage />} />
          <Route path="provision" element={<ProvisionPage />} />
          <Route path="plans" element={<PlansPage />} />
          <Route path="features" element={<FeaturesPage />} />
          <Route path="hr-settings" element={<HRModuleSettingsPage />} />
          <Route path="invitations" element={<InvitationsList />} />
          <Route path="owners" element={<OwnersPage />} />
          <Route path="staff" element={<PlatformStaffPage />} />
          <Route path="subscriptions" element={<SubscriptionsPage />} />
          <Route path="payouts" element={<PayoutsPage />} />
          <Route path="payments" element={<PlatformPaymentsPage />} />
          <Route path="businesses/:tenantId" element={<TenantDetailPage />} />
          <Route path="audit" element={<PlatformAuditPage />} />
          <Route path="referrals" element={<ReferralDashboard />} />
          <Route path="user-guide" element={<UserGuidePage />} />
          <Route path="manufacturing-guide" element={<ManufacturingGuidePage />} />
          <Route path="crm" element={<Navigate to="/saas/dashboard" replace />} />
          <Route path="procurement-guide" element={<ProcurementGuidePage />} />
          <Route path="fuel-station-guide" element={<FuelStationGuidePage />} />
          <Route path="payment" element={<PaymentPage />} />
        </Route>
 
        {/* ========== Tenant (Business) Routes — /tenant/* ========== */}
        <Route
          path="/tenant"
          element={
            <RoleRoute roles={['owner', 'manager', 'accountant', 'attendant']} loginPath="/login">
              <TenantLayout />
            </RoleRoute>
          }
        >
          <Route index element={<Navigate to="/tenant/dashboard" replace />} />
          <Route path="dashboard" element={<FeatureGuard feature="dashboard"><DashboardPage /></FeatureGuard>} />
          <Route path="ai-advisor" element={<FeatureGuard feature="dashboard" permission="canUseBusinessAI"><BusinessAdvisorPage /></FeatureGuard>} />
          <Route path="sales" element={<FeatureGuard feature="sales"><SalesPage /></FeatureGuard>} />
          <Route path="quotations" element={<FeatureGuard feature="sales.quotes" permission={['canViewQuotation', 'canCreateQuotation', 'canEditQuotation', 'canDeleteQuotation', 'canSendQuotation', 'canAcceptQuotation', 'canDeclineQuotation', 'canCancelQuotation', 'canConvertQuotationToSale']}><QuotationsPage /></FeatureGuard>} />
          <Route path="inventory" element={<Navigate to="/tenant/inventory/products" replace />} />
          <Route path="inventory/rentals" element={<FeatureGuard feature="rentals" permission="canViewRental"><RentalItemsPage /></FeatureGuard>} />
          <Route path="inventory/storehouse" element={<FeatureGuard feature="inventory.storehouse" permission="canViewStorehouse"><StorehousePage /></FeatureGuard>} />
          <Route path="inventory/:tab" element={<FeatureGuard feature="inventory"><InventoryPage /></FeatureGuard>} />
          <Route path="purchases" element={<Navigate to="/tenant/payables" replace />} />
          <Route path="receivables" element={<Navigate to="/tenant/receivables/customers" replace />} />
          <Route path="financial-services/:section" element={<FeatureGuard feature="financial_services" permission={['canViewFinancialServiceRecords', 'canViewFinancialServiceProviders', 'canViewFinancialServiceCustomers', 'canViewFinancialServiceFloatAccounts', 'canViewFinancialServiceReports', 'canViewFinancialServicesAccounts']}><FinancialServicesPage /></FeatureGuard>} />
          <Route path="receivables/rentals" element={<FeatureGuard feature="rentals" permission="canViewRental"><RentalsPage section="receivables" /></FeatureGuard>} />
          <Route path="receivables/reconciliation" element={<FeatureGuard feature="receivables" permission="canViewReceivableReconciliation"><ReceivableReconciliationPage /></FeatureGuard>} />
          <Route path="receivables/customers/:customerId" element={<FeatureGuard feature="receivables"><CustomerProfilePage /></FeatureGuard>} />
          <Route path="receivables/:tab" element={<FeatureGuard feature="receivables"><ReceivablesPage /></FeatureGuard>} />
          <Route path="payables" element={<FeatureGuard feature="payables"><PayablesPage /></FeatureGuard>} />
          <Route path="procurement" element={<Navigate to="/tenant/procurement/buying/marketplace" replace />} />
          <Route path="procurement/buying" element={<Navigate to="/tenant/procurement/buying/marketplace" replace />} />
          <Route path="procurement/buying/marketplace" element={<FeatureGuard feature="procurement.buyer" permission="canViewProcurement"><ProcurementNetworkPage mode="buyer" section="marketplace" /></FeatureGuard>} />
          <Route path="procurement/buying/rfqs" element={<FeatureGuard feature="procurement.buyer" permission="canViewProcurement"><ProcurementNetworkPage mode="buyer" section="rfqs" /></FeatureGuard>} />
          <Route path="procurement/buying/purchases" element={<FeatureGuard feature="procurement.buyer" permission="canViewProcurement"><ProcurementNetworkPage mode="buyer" section="orders" /></FeatureGuard>} />
          <Route path="procurement/buying/suppliers" element={<FeatureGuard feature="procurement.buyer" permission="canViewProcurement"><ProcurementNetworkPage mode="buyer" section="relationships" /></FeatureGuard>} />
          <Route path="procurement/buying/sellers/:sellerTenantId" element={<FeatureGuard feature="procurement.buyer" permission="canViewProcurement"><ProcurementNetworkPage mode="buyer" section="seller-profile" /></FeatureGuard>} />
          <Route path="procurement/selling" element={<Navigate to="/tenant/procurement/selling/studio" replace />} />
          <Route path="procurement/selling/studio" element={<FeatureGuard feature="procurement.seller" permission="canViewProcurement"><ProcurementNetworkPage mode="seller" section="marketplace" /></FeatureGuard>} />
          <Route path="procurement/selling/rfqs" element={<FeatureGuard feature="procurement.seller" permission="canViewProcurement"><ProcurementNetworkPage mode="seller" section="rfqs" /></FeatureGuard>} />
          <Route path="procurement/selling/fulfilment" element={<FeatureGuard feature="procurement.seller" permission="canViewProcurement"><ProcurementNetworkPage mode="seller" section="orders" /></FeatureGuard>} />
          <Route path="procurement/selling/buyers" element={<FeatureGuard feature="procurement.seller" permission="canViewProcurement"><ProcurementNetworkPage mode="seller" section="relationships" /></FeatureGuard>} />
          <Route path="procurement/selling/profile" element={<FeatureGuard feature="procurement.seller" permission="canViewProcurement"><ProcurementNetworkPage mode="seller" section="profile" /></FeatureGuard>} />
          <Route path="credit-debit-notes" element={<FeatureGuard feature="accounting" permission={['canViewReceivable', 'canViewPayable', 'canViewAccounting']}><CreditDebitNotesPage /></FeatureGuard>} />
          <Route path="credit-debit-notes/:tab" element={<FeatureGuard feature="accounting" permission={['canViewReceivable', 'canViewPayable', 'canViewAccounting']}><CreditDebitNotesPage /></FeatureGuard>} />
          <Route path="rentals" element={<Navigate to="/tenant/rentals/bookings" replace />} />
          <Route path="rentals/bookings" element={<FeatureGuard feature="rentals" permission="canViewRental"><RentalsPage section="bookings" /></FeatureGuard>} />
          <Route path="rentals/planner" element={<FeatureGuard feature={['rentals', 'planner']} permission={['canViewRental', 'canViewPlanner', 'canCreatePlannerEntry', 'canEditPlannerEntry', 'canDeletePlannerEntry']}><RentalPlannerPage /></FeatureGuard>} />
          <Route path="rentals/crm" element={<FeatureGuard feature={['rentals', 'crm']} permission={['canViewRental', 'canViewCRM']}><RentalCRMPage /></FeatureGuard>} />
          <Route path="email-marketing" element={<Navigate to="/tenant/rentals/crm?tab=marketing" replace />} />
          <Route path="email-marketing/campaigns/:id" element={<LegacyEmailCampaignRedirect />} />
          <Route path="email-marketing/campaigns/new" element={<Navigate to="/tenant/rentals/crm/marketing/campaigns/new" replace />} />
          <Route path="rentals/crm/marketing/campaigns/:id" element={<FeatureGuard feature={['crm', 'customers.email_marketing']} permission="canViewEmailMarketing"><EmailCampaignPage /></FeatureGuard>} />
          <Route path="rentals/crm/marketing/campaigns/new" element={<FeatureGuard feature={['crm', 'customers.email_marketing']} permission="canCreateEmailCampaign"><EmailCampaignPage /></FeatureGuard>} />
          <Route path="rentals/returns" element={<FeatureGuard feature="rentals" permission="canViewRental"><RentalsPage section="returns" /></FeatureGuard>} />
          <Route path="rentals/items" element={<Navigate to="/tenant/inventory/rentals" replace />} />
          <Route path="rentals/payments" element={<FeatureGuard feature="rentals" permission="canViewRental"><RentalPaymentsPage /></FeatureGuard>} />
          <Route path="property-management" element={<Navigate replace to="/tenant/property-management/portfolio" />} />
          <Route path="property-management/:tab" element={<FeatureGuard feature={['property_management.landlord', 'property_management.agent']} permission={['canViewPropertyPortfolio', 'canViewPropertyManagement', 'canViewPropertyCollections', 'canViewPropertyReports', 'canViewPropertyStatements', 'canCreatePropertyOwners', 'canEditPropertyOwners', 'canCreateProperties', 'canEditProperties', 'canCreatePropertyUnits', 'canEditPropertyUnits', 'canCreateTenancies', 'canEditTenancies', 'canEndTenancies', 'canReactivateTenancies', 'canEditRentPeriods', 'canViewPropertySales', 'canViewPropertyLandPurchases', 'canCreatePropertyLandPurchase', 'canRecordPropertyLandPurchasePayment', 'canViewMaintenanceRequests', 'canCreateMaintenanceRequests', 'canEditMaintenanceRequests', 'canDeleteMaintenanceRequests', 'canViewTenancyDocuments', 'canUploadTenancyDocuments', 'canDeleteTenancyDocuments', 'canCreateRentLateFee', 'canEditRentLateFee', 'canDeleteRentLateFee']}><PropertyManagementPage /></FeatureGuard>} />
          <Route path="returns" element={<FeatureGuard feature="sales.returns"><ReturnsPage /></FeatureGuard>} />
          <Route path="accounting" element={<FeatureGuard feature="accounting" permission={['canViewAccounting', 'canCreateAccounting', 'canEditAccounting', 'canDeleteAccounting', 'canReverseAccountingEntry', 'canViewChartOfAccounts', 'canCreateChartOfAccounts', 'canEditChartOfAccounts']}><AccountingPage /></FeatureGuard>} />
          <Route path="accounting/financial-year-close" element={<FeatureGuard feature="accounting" permission={['canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose']}><FinancialYearClosePage /></FeatureGuard>} />
          <Route path="accounting/expenses" element={<FeatureGuard feature="expenses" permission={['canViewAccounting', 'canViewExpense', 'canCreateExpense']}><ExpensesPage /></FeatureGuard>} />
          <Route path="accounting/transactions" element={<FeatureGuard feature={['accounting', 'expenses']} permission="canViewTransactionAccount"><TransactionAccountsPage /></FeatureGuard>} />
          <Route path="accounting/staff-till" element={<FeatureGuard feature="accounting" permission="canViewStaffTillSheet"><StaffTillSheetPage /></FeatureGuard>} />
          <Route path="data-importer" element={<FeatureGuard feature="developer.data_importer"><DataImporterPage /></FeatureGuard>} />
          <Route path="hr" element={<Navigate to="/tenant/dashboard" replace />} />
          {/* Phase 1 HR Core Routes */}
          <Route path="hr/departments" element={<FeatureGuard feature="hr" permission={['canViewHR', 'canCreateHRStructure', 'canEditHRStructure', 'canDeleteHRStructure']}><DepartmentManagementPage /></FeatureGuard>} />
          <Route path="hr/positions" element={<FeatureGuard feature="hr" permission={['canViewHR', 'canCreateHRStructure', 'canEditHRStructure', 'canDeleteHRStructure']}><PositionManagementPage /></FeatureGuard>} />
          <Route path="hr/employees" element={<FeatureGuard feature="hr" permission={['canViewHR', 'canCreateHREmployee', 'canEditHREmployee', 'canDeleteHREmployee']}><EmployeeManagementPage /></FeatureGuard>} />
          <Route path="hr/contracts" element={<FeatureGuard feature="hr" permission={['canViewHRContracts', 'canCreateHRContracts', 'canEditHRContracts', 'canTerminateHRContracts']}><ContractManagementPage /></FeatureGuard>} />
          <Route path="hr/documents" element={<FeatureGuard feature="hr" permission={['canViewHRDocuments', 'canUploadHRDocuments', 'canEditHRDocuments', 'canDeleteHRDocuments']}><DocumentManagementPage /></FeatureGuard>} />
          <Route path="hr/units-teams" element={<FeatureGuard feature="hr" permission={['canViewHR', 'canCreateHRStructure', 'canEditHRStructure', 'canDeleteHRStructure']}><UnitTeamManagementPage /></FeatureGuard>} />
          <Route path="hr/accounting" element={<FeatureGuard feature="hr" permission={['canViewHRPayroll', 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']}><HRAccountingConfigPage /></FeatureGuard>} />
          <Route path="hr/accounting/calculator" element={<FeatureGuard feature="hr" permission={['canViewHR', 'canViewHRPayroll', 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']}><HRAccountingConfigPage view="calculator" /></FeatureGuard>} />
          <Route path="hr/accounting/:tab" element={<FeatureGuard feature="hr" permission={['canViewHRPayroll', 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']}><HRAccountingConfigPage /></FeatureGuard>} />
          <Route path="hr/settings" element={<Navigate to="/tenant/roles" replace />} />
          <Route path="hr/legacy" element={<FeatureGuard feature="hr" permission="canViewHR"><HRPage /></FeatureGuard>} />
          {/* Phase 2 HR Attendance, Shift, Leave Routes */}
          <Route path="hr/attendance" element={<FeatureGuard feature="hr" permission={['canViewHRAttendance', 'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance', 'canApproveHRAttendance', 'canRecordHRAttendance', 'canConfigureHRAttendance']}><AttendanceListPage /></FeatureGuard>} />
          <Route path="hr/attendance/check" element={<FeatureGuard feature="hr" permission={['canRecordHRAttendance', 'canRecordOwnHRAttendance', 'canEditHRAttendance', 'canDeleteHRAttendance', 'canImportHRAttendance', 'canConfigureHRAttendance', 'canApproveHRAttendance']}><AttendanceCheckPage /></FeatureGuard>} />
          <Route path="hr/shifts" element={<FeatureGuard feature="hr" permission="canViewHRShifts"><ShiftManagementPage /></FeatureGuard>} />
          <Route path="hr/leaves" element={<FeatureGuard feature="hr" permission={['canViewHRLeave', 'canRequestHRLeave']}><LeaveRequestPage /></FeatureGuard>} />
          <Route path="hr/leaves/approval" element={<FeatureGuard feature="hr" permission="canApproveHRLeave"><LeaveApprovalPage /></FeatureGuard>} />
          <Route path="transfers" element={<FeatureGuard feature="inventory.transfers"><TransfersPage /></FeatureGuard>} />
          <Route path="communication" element={<FeatureGuard feature="communication"><CommunicationPage /></FeatureGuard>} />
          <Route path="communication/sms" element={<FeatureGuard feature="communication.sms" permission={['canViewSMSMessages', 'canViewSMSTemplates', 'canViewSMSCampaigns', 'canViewSMSReports', 'canSendSMS']}><SmsPage /></FeatureGuard>} />
          <Route path="network" element={<Navigate to="/tenant/communication" replace />} />
          <Route path="integrations" element={<FeatureGuard feature="integrations"><IntegrationsPage /></FeatureGuard>} />
          <Route path="payments" element={<FeatureGuard feature="jibusales_pay" permission="canViewPayments"><PaymentsPage /></FeatureGuard>} />
          <Route path="restaurant" element={<Navigate to="/tenant/dashboard" replace />} />
          <Route path="restaurant/dashboard" element={<Navigate to="/tenant/dashboard" replace />} />
          <Route path="restaurant/bar" element={<FeatureGuard feature="restaurant.bar" permission={['canViewRestaurant', 'canViewBarOrders', 'canViewBarQueue']}><RestaurantPage /></FeatureGuard>} />
          <Route path="restaurant/:tab" element={<FeatureGuard feature="restaurant" permission="canViewRestaurant"><RestaurantPage /></FeatureGuard>} />
          <Route path="bar" element={<Navigate to="/tenant/bar/dashboard" replace />} />
          <Route path="bar/:tab" element={<FeatureGuard feature="bar" permission={['canViewBarMenu', 'canCreateBarMenu', 'canEditBarMenu', 'canDeleteBarMenu', 'canViewBarOrders', 'canCreateBarOrders', 'canEditBarOrders', 'canCancelBarOrders', 'canViewBarQueue', 'canUpdateBarQueue', 'canCollectBarPayments', 'canViewBarTables', 'canCreateBarTables', 'canEditBarTables', 'canDeleteBarTables', 'canMergeBarTables', 'canViewBarServers', 'canCreateBarServers', 'canEditBarServers', 'canDeactivateBarServer', 'canReactivateBarServer', 'canViewBarReservations', 'canCreateBarReservations', 'canEditBarReservations', 'canCancelBarReservations', 'canDeleteBarReservations', 'canViewBarPromotions', 'canCreateBarPromotions', 'canEditBarPromotions', 'canDeleteBarPromotions', 'canViewBarRecipes', 'canCreateBarRecipes', 'canEditBarRecipes', 'canDeleteBarRecipes', 'canViewBarCombos', 'canCreateBarCombos', 'canEditBarCombos', 'canDeleteBarCombos', 'canSplitBarBills', 'canViewBarDeliveries', 'canCreateBarDeliveries', 'canEditBarDeliveries', 'canViewBarTips']}><RestaurantPage /></FeatureGuard>} />
          <Route path="fuel-station" element={<Navigate to="/tenant/fuel-station/tanks" replace />} />
          <Route path="fuel-station/:tab" element={<FeatureGuard feature="fuel_station" permission="canViewFuelStation"><FuelStationPage /></FeatureGuard>} />
          <Route path="manufacturing" element={<FeatureGuard feature="manufacturing"><ManufacturingPage /></FeatureGuard>} />
          <Route path="agriculture" element={<FeatureGuard feature="agriculture"><AgriculturePage /></FeatureGuard>} />
          <Route path="service" element={<FeatureGuard feature="service"><ServiceBusinessPage /></FeatureGuard>} />
          <Route path="service/:tab" element={<FeatureGuard feature="service"><ServiceBusinessPage /></FeatureGuard>} />
          <Route path="clinic" element={<Navigate to="/tenant/clinic/patients" replace />} />
          <Route path="clinic/patients" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicPatients', 'canCreateClinicPatients', 'canEditClinicPatients']}><ClinicManagementPage section="patients" /></FeatureGuard>} />
          <Route path="clinic/appointments" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicAppointments', 'canCreateClinicAppointments', 'canEditClinicAppointments']}><ClinicManagementPage section="appointments" /></FeatureGuard>} />
          <Route path="clinic/encounters" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicEncounters', 'canCreateClinicEncounters', 'canEditClinicEncounters']}><ClinicManagementPage section="encounters" /></FeatureGuard>} />
          <Route path="clinic/prescriptions" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicPrescriptions', 'canCreateClinicPrescriptions']}><ClinicManagementPage section="prescriptions" /></FeatureGuard>} />
          <Route path="clinic/labs" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicEncounters', 'canCreateClinicEncounters', 'canEditClinicEncounters', 'canResultLabOrders']}><ClinicManagementPage section="labs" /></FeatureGuard>} />
          <Route path="clinic/lab-catalog" element={<FeatureGuard feature="clinic_management" permission={['canViewLabCatalog', 'canManageLabCatalog']}><ClinicManagementPage section="labCatalog" /></FeatureGuard>} />
          <Route path="clinic/immunizations" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicPatients', 'canViewClinicEncounters', 'canCreateClinicPatients', 'canEditClinicPatients']}><ClinicManagementPage section="immunizations" /></FeatureGuard>} />
          <Route path="clinic/wards" element={<FeatureGuard feature="clinic_management" permission={['canViewWards', 'canCreateWards', 'canEditWards']}><WardManagementPage section="wards" /></FeatureGuard>} />
          <Route path="clinic/admissions" element={<FeatureGuard feature="clinic_management" permission={['canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions']}><WardManagementPage section="admissions" /></FeatureGuard>} />
          <Route path="clinic/claims" element={<FeatureGuard feature="clinic_management" permission={['canViewInsuranceClaims', 'canCreateInsuranceClaims', 'canEditInsuranceClaims']}><InsuranceClaimsPage /></FeatureGuard>} />
          <Route path="clinic/safety" element={<FeatureGuard feature="clinic_management" permission={['canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicPrescriptions']}><ClinicalSafetyPage section="patient" /></FeatureGuard>} />
          <Route path="clinic/safety-rules" element={<FeatureGuard feature="clinic_management" permission="canManageClinicalSafety"><ClinicalSafetyPage section="rules" /></FeatureGuard>} />
          <Route path="clinic/billing" element={<FeatureGuard feature="clinic_management" permission={['canViewWards', 'canViewAdmissions', 'canViewClinicEncounters', 'canResultLabOrders', 'canViewLabCatalog', 'canViewHospitalBilling', 'canCreateHospitalBilling', 'canEditHospitalBilling', 'canCreateReceivable', 'canViewReceivable']}><HospitalBillingPage section="bills" /></FeatureGuard>} />
          <Route path="clinic/billing-rules" element={<FeatureGuard feature="clinic_management" permission="canEditHospitalBilling"><HospitalBillingPage section="rules" /></FeatureGuard>} />
          <Route path="pharmacy" element={<Navigate to="/tenant/pharmacy/catalogue" replace />} />
          <Route path="pharmacy/queue" element={<FeatureGuard feature="pharmacy_management"><FeatureGuard feature="clinic_management" permission={['canViewPharmacyPrescriptions', 'canDispensePharmacyPrescriptions']}><PharmacyManagementPage section="queue" /></FeatureGuard></FeatureGuard>} />
          <Route path="pharmacy/catalogue" element={<FeatureGuard feature="pharmacy_management" permission={['canViewPharmacyCatalogue', 'canCreatePharmacyCatalogue', 'canEditPharmacyCatalogue']}><PharmacyManagementPage section="catalogue" /></FeatureGuard>} />
          <Route path="pharmacy/batches" element={<FeatureGuard feature="pharmacy_management" permission={['canViewPharmacyBatches', 'canCreatePharmacyBatches']}><PharmacyManagementPage section="batches" /></FeatureGuard>} />
          <Route path="pharmacy/history" element={<FeatureGuard feature="pharmacy_management"><FeatureGuard feature="clinic_management" permission="canViewPharmacyDispenses"><PharmacyManagementPage section="history" /></FeatureGuard></FeatureGuard>} />
          <Route path="school" element={<Navigate to="/tenant/school/overview" replace />} />
          <Route path="school/overview" element={<FeatureGuard feature={['school.students', 'school.attendance', 'school.academics', 'school.assessments', 'school.fees', 'school.wellness', 'school.transport', 'school.pickups', 'school.messages']} permission={['canViewSchool', 'canViewSchoolStudents', 'canViewSchoolFees']}><SchoolManagementPage section="overview" /></FeatureGuard>} />
          <Route path="school/students" element={<FeatureGuard feature="school.students" permission={['canViewSchoolStudents', 'canCreateSchoolStudents', 'canEditSchoolStudents']}><SchoolManagementPage section="students" /></FeatureGuard>} />
          <Route path="school/students/new" element={<FeatureGuard feature="school.students" permission={['canCreateSchoolStudents']}><StudentAdmissionPage /></FeatureGuard>} />
          <Route path="school/attendance" element={<FeatureGuard feature="school.attendance" permission={['canViewSchoolAttendance', 'canCreateSchoolAttendance', 'canEditSchoolAttendance']}><SchoolManagementPage section="attendance" /></FeatureGuard>} />
          <Route path="school/care" element={<Navigate to="/tenant/school/sick-bay" replace />} />
          <Route path="school/sick-bay" element={<FeatureGuard feature="school.wellness" permission={['canViewSchoolWellness', 'canCreateSchoolWellness', 'canEditSchoolWellness']}><SchoolSickBayPage /></FeatureGuard>} />
          <Route path="school/transport" element={<Navigate to="/tenant/school/transport/fleet" replace />} />
          <Route path="school/transport/fleet" element={<FeatureGuard feature="school.transport" permission={['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']}><SchoolTransportFleetPage /></FeatureGuard>} />
          <Route path="school/transport/staff" element={<FeatureGuard feature="school.transport" permission={['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']}><SchoolTransportStaffPage /></FeatureGuard>} />
          <Route path="school/transport/assignments" element={<FeatureGuard feature="school.transport" permission={['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']}><SchoolTransportAssignmentsPage /></FeatureGuard>} />
          <Route path="school/transport/events" element={<FeatureGuard feature="school.transport" permission={['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']}><SchoolTransportEventsPage /></FeatureGuard>} />
          <Route path="school/transport/pickups" element={<FeatureGuard feature="school.pickups" permission={['canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups']}><SchoolPickupsPage /></FeatureGuard>} />
          <Route path="school/messages" element={<FeatureGuard feature="school.messages" permission={['canViewSchoolParentMessages', 'canCreateSchoolParentMessages']}><SchoolParentMessagesPage /></FeatureGuard>} />
          <Route path="school/academics" element={<FeatureGuard feature="school.academics" permission={['canViewSchoolAcademics', 'canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canDeleteSchoolAcademics']}><SchoolManagementPage section="academics" /></FeatureGuard>} />
          <Route path="school/assessments" element={<FeatureGuard feature="school.assessments" permission={['canViewSchoolAssessments', 'canCreateSchoolAssessments', 'canEditSchoolAssessments', 'canDeleteSchoolAssessments', 'canViewSchoolReports']}><SchoolManagementPage section="assessments" /></FeatureGuard>} />
          <Route path="school/fees" element={<FeatureGuard feature="school.fees" permission={['canViewSchoolFees', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']}><SchoolManagementPage section="fees" /></FeatureGuard>} />
          <Route path="salon/appointments" element={<FeatureGuard feature="salon_spa" permission={servicePagePermissions('appointments')}><ServiceBusinessPage initialTab="appointments" /></FeatureGuard>} />
          <Route path="salon/stylists" element={<FeatureGuard feature="salon_spa" permission={['canViewSalonStylist', 'canViewSalonAssistant', 'canCreateSalonStylist', 'canCreateSalonAssistant', 'canEditSalonStylist', 'canEditSalonAssistant', 'canDeactivateSalonStylist', 'canDeactivateSalonAssistant']}><SalonStylistsPage /></FeatureGuard>} />
          <Route path="salon/chairs" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.chair_scheduling" permission="canViewSalonChair"><SalonPage section="chairs" /></FeatureGuard></FeatureGuard>} />
          <Route path="salon/commissions" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.stylist_commissions" permission="canViewSalonCommission"><SalonPage section="commissions" /></FeatureGuard></FeatureGuard>} />
          <Route path="salon/schedule" element={<FeatureGuard feature="salon_spa" permission={['canViewSalonStylist', 'canViewSalonAssistant']}><SalonAdvancedPage section="schedule" /></FeatureGuard>} />
          <Route path="salon/booking" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.online_booking" permission="canViewSalonStylist"><SalonAdvancedPage section="booking" /></FeatureGuard></FeatureGuard>} />
          <Route path="salon/reminders" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.booking_reminders" permission={servicePagePermissions('appointments')}><SalonAdvancedPage section="reminders" /></FeatureGuard></FeatureGuard>} />
          <Route path="salon/packages" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.packages" permission="canViewSalonPackages"><SalonAdvancedPage section="packages" /></FeatureGuard></FeatureGuard>} />
          <Route path="salon/reports" element={<FeatureGuard feature="salon_spa"><FeatureGuard feature="salon.analytics" permission="canViewSalonReports"><SalonAdvancedPage section="reports" /></FeatureGuard></FeatureGuard>} />
          <Route path="reports" element={<FeatureGuard feature={['reports', 'restaurant.reports', 'bar.reports', 'property_management.landlord', 'property_management.agent']}><ReportsPage /></FeatureGuard>} />
          <Route path="audit" element={<FeatureGuard feature="audit"><AuditLogPage /></FeatureGuard>} />
          <Route path="branches" element={<FeatureGuard feature="multi_branch"><BranchesPage /></FeatureGuard>} />
          <Route path="trash" element={<TrashPage />} />
          <Route path="staff" element={<FeatureGuard feature="settings.users"><StaffPage /></FeatureGuard>} />
          <Route path="profile" element={<UserProfilePage />} />
          <Route path="profile/security" element={user?.role === 'owner' ? <SecurityEnrollmentPage /> : <Navigate to="/tenant/profile" replace />} />
          <Route path="referrals" element={<FeatureGuard feature="referrals"><ReferralPage /></FeatureGuard>} />
          <Route path="settings" element={<FeatureGuard feature="settings" permission="canViewSettings"><BusinessSettingsPage /></FeatureGuard>} />
          <Route path="tax" element={<FeatureGuard feature="settings.taxes"><TaxManagementPage /></FeatureGuard>} />
          <Route path="promotions" element={<FeatureGuard feature="settings" permission="canViewSettings"><PromotionsPage /></FeatureGuard>} />
          <Route path="receipt-settings" element={<FeatureGuard feature="settings"><ReceiptSettingsPage /></FeatureGuard>} />
          <Route path="roles" element={<FeatureGuard feature="settings.roles"><RolesPermissionsPage /></FeatureGuard>} />
          <Route path="admin" element={<Navigate to="/tenant/roles" replace />} />
          <Route path="payment" element={<PaymentPage />} />
        </Route>

        {/* ========== Catch-all ========== */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </Suspense>
      <PwaRefreshControl />
      <Toaster />
      <AppFeedback />
    </SecurityEnrollmentGate>
  )
}

function LegacyEmailCampaignRedirect() {
  const { id = '' } = useParams()
  return <Navigate to={`/tenant/rentals/crm/marketing/campaigns/${encodeURIComponent(id)}`} replace />
}

export default App
