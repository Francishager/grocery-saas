export const OPERATIONAL_REVENUE_ACCESS = [
  { features: ['reports.financial'], permissions: ['canViewReportFinancialIncome'] },
  { features: ['property_management.landlord', 'property_management.agent'], permissions: ['canViewPropertyReports'] },
  { features: ['reports.rentals'], permissions: ['canViewReportRentalsSummary', 'canViewRentalReport'] },
  { features: ['fuel_station.reports'], permissions: ['canViewReportFuelSalesSummary', 'canViewFuelStationReport'] },
  { features: ['bar', 'restaurant.bar', 'restaurant.orders'], permissions: ['canViewBarOrders', 'canViewRestaurant'] },
  { features: ['restaurant', 'restaurant.orders'], permissions: ['canViewRestaurant', 'canViewRestaurantReport'] },
  { features: ['clinic_management'], permissions: ['canViewClinicReports'] },
  { features: ['pharmacy_management'], permissions: ['canViewPharmacyReports'] },
  { features: ['service.appointments'], permissions: ['canViewServiceAppointmentReport', 'canViewServiceBusinessReport'] },
  { features: ['reports.services'], permissions: ['canViewReportServicesSummary', 'canViewReportServicesSales'] },
];

export const OPERATIONAL_REVENUE_PERMISSION_KEYS = [...new Set(
  OPERATIONAL_REVENUE_ACCESS.flatMap((entry) => entry.permissions),
)];

export function canViewOperationalRevenue(features, permissions, hasFeatureAccess) {
  const grants = new Set(Array.isArray(permissions) ? permissions : []);
  return OPERATIONAL_REVENUE_ACCESS.some(({ features: featureNames, permissions: permissionNames }) =>
    featureNames.some((feature) => hasFeatureAccess(features, feature)) &&
    (grants.has('*') || permissionNames.some((permission) => grants.has(permission))),
  );
}
