export function buildServerTillRows(waiters, transactions, staffAccountIds = new Set()) {
  const accountCounts = new Map()
  for (const waiter of waiters || []) {
    if (waiter.cashAccountId) accountCounts.set(waiter.cashAccountId, (accountCounts.get(waiter.cashAccountId) || 0) + 1)
  }

  return (waiters || []).map(waiter => {
    const waiterTransactions = (transactions || []).filter(transaction => (
      transaction.waiterId === waiter.id || (
        !transaction.waiterId &&
        transaction.accountId === waiter.cashAccountId &&
        accountCounts.get(waiter.cashAccountId) === 1 &&
        !staffAccountIds.has(waiter.cashAccountId)
      )
    ))
    const breakdown = waiterTransactions.reduce((result, transaction) => {
      if (!result[transaction.type]) result[transaction.type] = { count: 0, total: 0 }
      result[transaction.type].count += 1
      result[transaction.type].total += transaction.amount
      return result
    }, {})
    const totalCredited = waiterTransactions
      .filter(transaction => ['sale', 'receipt', 'income', 'journal_in', 'transfer_in'].includes(transaction.type))
      .reduce((total, transaction) => total + transaction.amount, 0)
    const totalDebited = waiterTransactions
      .filter(transaction => ['expense', 'payment', 'transfer', 'journal_out', 'transfer_out'].includes(transaction.type))
      .reduce((total, transaction) => total + transaction.amount, 0)
    const branch = waiter.branch || waiter.cashAccount?.branch || null

    return {
      staffId: `waiter:${waiter.id}`,
      staff: { id: waiter.id, fname: waiter.name, lname: '', email: '', role: 'Server' },
      branch,
      cashAccount: waiter.cashAccount ? { ...waiter.cashAccount, shared: accountCounts.get(waiter.cashAccountId) > 1 } : null,
      currentBalance: waiter.cashAccount?.balance || 0,
      totalCredited,
      totalDebited,
      netMovement: totalCredited - totalDebited,
      transactionCount: waiterTransactions.length,
      transactions: waiterTransactions.map(transaction => ({
        id: transaction.id,
        type: transaction.type,
        amount: transaction.amount,
        balanceAfter: transaction.balanceAfter,
        reference: transaction.reference,
        description: transaction.description,
        account: transaction.account,
        createdAt: transaction.createdAt,
      })),
      breakdown,
    }
  })
}
