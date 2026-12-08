const legacyPropertyGrants = {
  canViewPropertyPortfolio: ['canViewPropertyManagement'],
  canCreatePropertyOwners: ['canManagePropertyOwners'],
  canEditPropertyOwners: ['canManagePropertyOwners'],
  canCreateProperties: ['canManageProperties'],
  canEditProperties: ['canManageProperties'],
  canCreatePropertyUnits: ['canManagePropertyUnits'],
  canEditPropertyUnits: ['canManagePropertyUnits'],
  canCreateTenancies: ['canManageTenancies'],
  canEditTenancies: ['canManageTenancies'],
  canEndTenancies: ['canManageTenancies'],
  canReactivateTenancies: ['canManageTenancies'],
}

export function hasPropertyPermission(user, permission) {
  if (user?.role === 'owner' || user?.role === 'saas_admin') return true
  const permissions = Array.isArray(user?.permissions) ? user.permissions : []
  if (permissions.includes('*') || permissions.includes(permission)) return true
  return (legacyPropertyGrants[permission] || []).some(grant => permissions.includes(grant))
}
