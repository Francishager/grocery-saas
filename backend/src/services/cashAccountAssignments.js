export async function resolveCashAccountAssignee(client, userId, tenantId, branchId) {
  if (!userId) return null
  const user = await client.user.findFirst({
    where: { id: userId, isActive: true },
    select: { id: true, tenantId: true, role: true },
  })
  if (!user) return null
  if (user.tenantId === tenantId) {
    if (user.role !== 'owner') {
      const branchAssignment = await client.userBranch.findFirst({
        where: { userId, branchId, branch: { tenantId, isActive: true } },
        select: { id: true },
      })
      if (!branchAssignment) return null
    }
    return { user, crossTenantOwner: false }
  }
  if (user.role !== 'owner') return null
  const tenant = await client.tenant.findFirst({
    where: {
      id: tenantId,
      OR: [
        { ownerId: userId },
        { memberships: { some: { userId, role: 'owner', isActive: true } } },
      ],
    },
    select: { id: true },
  })
  return tenant ? { user, crossTenantOwner: true } : null
}

export async function assignCashAccount(tx, tenantId, accountId, assignee) {
  if (!assignee) return
  await tx.userCashAccountAssignment.deleteMany({
    where: { tenantId, OR: [{ cashAccountId: accountId }, { userId: assignee.user.id }] },
  })
  await tx.user.updateMany({ where: { cashAccountId: accountId }, data: { cashAccountId: null } })
  if (assignee.crossTenantOwner) {
    await tx.userCashAccountAssignment.upsert({
      where: { tenantId_userId: { tenantId, userId: assignee.user.id } },
      create: { tenantId, userId: assignee.user.id, cashAccountId: accountId },
      update: { cashAccountId: accountId },
    })
  } else {
    await tx.user.update({ where: { id: assignee.user.id }, data: { cashAccountId: accountId } })
  }
}
