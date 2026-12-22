export function buildStaffDirectoryWhere(tenantId, excludedUserIds, staffRoles) {
  return {
    id: { notIn: excludedUserIds },
    isSystemUser: false,
    OR: [
      { tenantId, role: { in: staffRoles } },
      { role: "owner", ownedTenants: { some: { id: tenantId } } },
      {
        role: "owner",
        tenantMemberships: {
          some: { tenantId, isActive: true, role: "owner" },
        },
      },
    ],
  };
}

export function isCrossBusinessOwner(user, tenantId) {
  return user?.role === "owner" && user?.tenantId !== tenantId;
}
