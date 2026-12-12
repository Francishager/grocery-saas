export function resolveStaffTillAccounts(users, assignments, tenantId) {
  const assignedByUser = new Map((assignments || []).map(item => [item.userId, item.cashAccount]))
  return (users || []).map(user => {
    const assigned = assignedByUser.get(user.id)
    const ownAccount = user.cashAccount?.tenantId === tenantId && user.cashAccount.isActive
      ? user.cashAccount
      : null
    const cashAccount = assigned?.tenantId === tenantId && assigned.isActive ? assigned : ownAccount
    return cashAccount ? { ...user, cashAccountId: cashAccount.id, cashAccount } : null
  }).filter(Boolean)
}
