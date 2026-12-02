export function hasTenantOwnerAccess(userId, tenant, membership) {
  if (!userId || !tenant) return false
  if (tenant.ownerId === userId) return true
  return membership?.isActive === true && membership.role === 'owner'
}
