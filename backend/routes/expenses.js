import express from 'express'
import { moveToTrash, assertOutsideTrash } from '../src/services/trashService.js';
import prisma from '../src/db.js'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { authenticateToken, requirePermission, requireTenant, getPaymentMethodPermissions, canUsePaymentMethodOrAssignedCash, canUseTransactionAccountForPayment, loadUserPermissions } from '../middleware/auth.js'
import { requireAnyFeature, requireFeature } from '../middleware/featureCheck.js'
import { handleBranchError, resolveBranchScope, scopedWhere } from '../src/utils/branchAccess.js'
import { syncLinkedTransactionAccountBalance } from '../src/utils/accountingSync.js'
import { resolveTenantTransactionCurrency, toBaseCurrency } from '../src/services/currencyRates.js'
import { outstandingCustomerSummary } from '../src/utils/customerBalance.js'
import { assignCashAccount, resolveCashAccountAssignee } from '../src/services/cashAccountAssignments.js'
import { checkUsageLimit } from '../src/utils/usageLimits.js'
import { resolveStaffTillAccounts } from '../src/utils/staffTill.js'
import { buildServerTillRows } from '../src/utils/serverTill.js'

const router = express.Router()

const CASH_ACCOUNTS_BY_PAYMENT_METHOD = {
  cash: { type: 'cash' },
  safe: { type: 'safe' },
  mobile_money: { type: 'mobile_money' },
  bank_transfer: { type: 'bank' },
  bank: { type: 'bank' },
  cheque: { type: 'bank' },
  card: { type: 'card' }
}

const toMoney = (value, fallback = 0) => {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

const normalizePaymentMethod = (paymentMethod) =>
  String(paymentMethod || '').trim().toLowerCase()

const normalizeCurrency = (currency) => {
  const normalized = String(currency || 'UGX').trim().toUpperCase()
  return /^[A-Z]{3}$/.test(normalized) ? normalized : 'UGX'
}

async function tenantCurrency(tenantId, client = prisma) {
  if (!tenantId) return 'UGX'
  const tenant = await client.tenant.findUnique({
    where: { id: tenantId },
    select: { currency: true }
  })
  return normalizeCurrency(tenant?.currency)
}

const paymentMethodAccountTypes = (paymentMethod) => {
  const method = normalizePaymentMethod(paymentMethod)
  if (method === 'cash' || method === 'safe') return ['cash', 'safe']
  if (method === 'bank_transfer' || method === 'bank' || method === 'cheque') return ['bank']
  if (method === 'mobile_money') return ['mobile_money']
  if (method === 'card') return ['card']
  return []
}

const paymentMethodAccountLabel = (paymentMethod) => {
  const method = normalizePaymentMethod(paymentMethod)
  if (method === 'cash' || method === 'safe') return 'cash or safe'
  if (method === 'bank_transfer' || method === 'bank' || method === 'cheque') return 'bank'
  if (method === 'mobile_money') return 'mobile money'
  if (method === 'card') return 'card'
  return 'matching'
}

const userSelect = { select: { id: true, fname: true, lname: true } }

const requireAnyPermission = (permissions) => (req, res, next) => {
  const granted = Array.isArray(req.user?.permissions) ? req.user.permissions : []
  if (granted.includes('*') || permissions.some((permission) => granted.includes(permission))) {
    return next()
  }

  return res.status(403).json({
    message: 'Permission denied',
    required: permissions,
  })
}

const withUser = (record) => {
  if (!record) return record
  const { User, ...rest } = record
  return { ...rest, user: User || record.user || null }
}

function queryDateRange(query) {
  const from = query.startDate || query.from
  const to = query.endDate || query.to
  const range = {}

  if (from) range.gte = new Date(from)
  if (to) {
    const end = new Date(to)
    if (!Number.isNaN(end.getTime()) && String(to).length <= 10) {
      end.setHours(23, 59, 59, 999)
    }
    range.lte = end
  }

  return Object.keys(range).length ? range : null
}

function expenseDateWhere(dateRange) {
  if (!dateRange) return null
  return { OR: [{ date: dateRange }, { createdAt: dateRange }] }
}

function scopedExpenseWhere(scope, filters = []) {
  const clauses = [...filters.filter(Boolean)]
  if (scope.branchId) {
    clauses.push({ OR: [{ branchId: scope.branchId }, { branchId: null }] })
  }

  return {
    tenantId: scope.tenantId,
    ...(clauses.length ? { AND: clauses } : {})
  }
}

// === EXPENSES ===

// Get all expenses for tenant
router.get('/expenses', authenticateToken, requirePermission('canViewExpense'), requireFeature('expenses'), requireTenant, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true })
    const { page = 1, limit = 50, category, search } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    const dateRange = queryDateRange(req.query)
    const filters = [
      category ? { category } : null,
      expenseDateWhere(dateRange),
      search ? {
        OR: [
          { description: { contains: String(search), mode: 'insensitive' } },
          { category: { contains: String(search), mode: 'insensitive' } },
          { reference: { contains: String(search), mode: 'insensitive' } },
          { notes: { contains: String(search), mode: 'insensitive' } }
        ]
      } : null
    ]

    const where = scopedExpenseWhere(scope, filters)

    const [expenses, total] = await Promise.all([
      prisma.expense.findMany({
        where,
        skip,
        take: Number(limit),
        include: {
          branch: { select: { id: true, name: true } },
          User: userSelect,
          cashAccount: { select: { id: true, name: true, type: true } }
        },
        orderBy: { date: 'desc' }
      }),
      prisma.expense.count({ where })
    ])

    res.json({
      expenses: expenses.map(withUser),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    })
  } catch (error) {
    console.error('Get expenses error:', error)
    handleBranchError(res, error, 'Failed to fetch expenses')
  }
})

// Create new expense
router.post('/expenses', authenticateToken, loadUserPermissions, requirePermission('canCreateExpense'), requireFeature('expenses'), requireTenant, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, {
      source: 'body',
      requireBranch: true,
      allowOwnerAll: false
    })
    const { 
      category, 
      description, 
      amount, 
      paymentMethod, 
      cashAccountId,
      reference, 
      notes,
      date,
      mobileProvider,
      phoneNumber,
      transactionId,
      currency,
      unitsPerBase,
    } = req.body

    const fx = await resolveTenantTransactionCurrency(prisma, scope.tenantId, currency, unitsPerBase)
    const foreignAmount = toMoney(amount)
    const amountValue = toBaseCurrency(foreignAmount, fx.rateToBase)
    const resolvedPaymentMethod = normalizePaymentMethod(paymentMethod || 'mobile_money')

    if (!category?.trim()) return res.status(400).json({ error: 'Expense category is required' })
    if (!description?.trim()) return res.status(400).json({ error: 'Expense description is required' })
    if (amountValue <= 0) return res.status(400).json({ error: 'Expense amount must be greater than zero' })

    const allowedAccountTypes = paymentMethodAccountTypes(resolvedPaymentMethod)
    if (!allowedAccountTypes.length) {
      return res.status(400).json({
        error: `Unsupported payment method: ${resolvedPaymentMethod}`,
        code: 'INVALID_PAYMENT_METHOD'
      })
    }

    // Determine cash account: prefer explicitly selected, then user's assigned matching account.
    // Never auto-create payment accounts; users should create intentional transaction accounts.
    let resolvedCashAccountId = null
    if (cashAccountId) {
      // Verify the selected account belongs to tenant and is active
      const account = await prisma.cashAccount.findFirst({
        where: { id: cashAccountId, tenantId: req.tenant.id, isActive: true }
      })
      if (!account) return res.status(400).json({ error: 'Invalid or inactive cash account' })
      if (!allowedAccountTypes.includes(account.type)) {
        return res.status(400).json({
          error: `Selected account must be a ${paymentMethodAccountLabel(resolvedPaymentMethod)} account for ${resolvedPaymentMethod} payments.`,
          code: 'PAYMENT_ACCOUNT_MISMATCH'
        })
      }
      if (!canUseTransactionAccountForPayment(req, account, resolvedPaymentMethod)) {
        return res.status(403).json({
          error: `You do not have permission to use ${account.name} for ${resolvedPaymentMethod} payments. Please contact your administrator.`,
          code: 'NO_TRANSACTION_ACCOUNT_PERMISSION'
        })
      }
      resolvedCashAccountId = account.id
    } else {
      // Try to use the user's assigned account only when it matches the selected method.
      const userRec = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: {
          cashAccount: { select: { id: true, type: true, isActive: true, tenantId: true } }
        }
      })
      if (
        userRec?.cashAccount?.tenantId === req.tenant.id &&
        userRec.cashAccount.isActive &&
        allowedAccountTypes.includes(userRec.cashAccount.type)
      ) {
        resolvedCashAccountId = userRec.cashAccount.id
      }
    }

    if (!resolvedCashAccountId) {
      return res.status(400).json({
        error: `Select an existing ${paymentMethodAccountLabel(resolvedPaymentMethod)} account for ${resolvedPaymentMethod} payments. Create it first in Transaction Accounts if it does not exist.`,
        code: 'PAYMENT_ACCOUNT_REQUIRED'
      })
    }

    if (!canUsePaymentMethodOrAssignedCash(req, resolvedPaymentMethod, resolvedCashAccountId)) {
      return res.status(403).json({
        error: `You do not have permission to use ${resolvedPaymentMethod} as a payment method. Please contact your administrator.`,
        code: 'NO_PAYMENT_METHOD_PERMISSION'
      })
    }

    // Validate sufficient balance
    const spendingAccount = await prisma.cashAccount.findUnique({
      where: { id: resolvedCashAccountId }
    })
    if (!spendingAccount) {
      return res.status(400).json({ error: 'Cash account not found' })
    }
    if (String(spendingAccount.currency || fx.baseCurrency).toUpperCase() !== fx.baseCurrency) {
      return res.status(409).json({ error: `This transaction posts to the business ledger in ${fx.baseCurrency}. Select a ${fx.baseCurrency} transaction account.` })
    }
    if (!canUseTransactionAccountForPayment(req, spendingAccount, resolvedPaymentMethod)) {
      return res.status(403).json({
        error: `You do not have permission to use ${spendingAccount.name} for ${resolvedPaymentMethod} payments. Please contact your administrator.`,
        code: 'NO_TRANSACTION_ACCOUNT_PERMISSION'
      })
    }
    if (spendingAccount.balance < amountValue) {
      return res.status(400).json({
        error: `Insufficient funds in ${spendingAccount.name}. Available: ${spendingAccount.balance.toFixed(2)} ${spendingAccount.currency}, Required: ${amountValue.toFixed(2)}`,
        code: 'INSUFFICIENT_FUNDS'
      })
    }

    const expense = await prisma.$transaction(async (tx) => {
      const createdExpense = await tx.expense.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          category: category.trim(),
          description: description.trim(),
          amount: amountValue,
          currency: fx.currency,
          foreignAmount,
          exchangeRateToBase: fx.rateToBase,
          exchangeRateAsOf: fx.rateDate,
          exchangeRateSource: fx.provider,
          paymentMethod: resolvedPaymentMethod,
          cashAccountId: resolvedCashAccountId,
          mobileProvider: resolvedPaymentMethod === 'mobile_money' ? mobileProvider : null,
          phoneNumber: resolvedPaymentMethod === 'mobile_money' ? phoneNumber : null,
          transactionId: ['mobile_money', 'card'].includes(resolvedPaymentMethod) ? transactionId : null,
          reference,
          notes,
          userId: req.user.id,
          date: date ? new Date(date) : new Date()
        },
        include: {
          User: userSelect,
          cashAccount: { select: { id: true, name: true, type: true } }
        }
      })

      // Use the resolved cash account (user's assigned or explicitly selected)
      const account = await tx.cashAccount.findUnique({ where: { id: resolvedCashAccountId } })

      const updatedAccount = await tx.cashAccount.update({
        where: { id: account.id },
        data: {
          balance: {
            decrement: amountValue
          }
        }
      })

      await tx.cashTransaction.create({
        data: {
          tenantId: req.tenant.id,
          accountId: account.id,
          type: 'expense',
          amount: amountValue,
          balanceAfter: updatedAccount.balance,
          currency: fx.currency,
          foreignAmount,
          exchangeRateToBase: fx.rateToBase,
          exchangeRateAsOf: fx.rateDate,
          exchangeRateSource: fx.provider,
          reference: reference || createdExpense.id,
          description: createdExpense.description,
          userId: req.user.id
        }
      })

      await syncLinkedTransactionAccountBalance(tx, scope.tenantId, account.id)

      return createdExpense
    })

    res.status(201).json(withUser(expense))
  } catch (error) {
    console.error('Create expense error:', error)
    handleBranchError(res, error, 'Failed to create expense')
  }
})

// Update expense
router.put('/expenses/:id', authenticateToken, loadUserPermissions, requirePermission('canEditExpense'), requireFeature('expenses'), requireTenant, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true })
    const { id } = req.params
    const { category, description, amount, paymentMethod, cashAccountId, reference, notes, date, branchId, mobileProvider, phoneNumber, transactionId } = req.body

    // Check if expense belongs to tenant
    const existingExpense = await prisma.expense.findFirst({
      where: scopedWhere(scope, { id })
    })

    if (!existingExpense) {
      return res.status(404).json({ error: 'Expense not found' })
    }

    // Validate cash account if provided
    let resolvedCashAccountId = existingExpense.cashAccountId
    if (cashAccountId !== undefined) {
      if (cashAccountId) {
        const account = await prisma.cashAccount.findFirst({
          where: { id: cashAccountId, tenantId: req.tenant.id, isActive: true }
        })
        if (!account) return res.status(400).json({ error: 'Invalid or inactive cash account' })
        if (!canUseTransactionAccountForPayment(req, account, normalizePaymentMethod(paymentMethod || existingExpense.paymentMethod))) {
          return res.status(403).json({ error: 'You do not have permission to use this payment account', code: 'NO_TRANSACTION_ACCOUNT_PERMISSION' })
        }
        resolvedCashAccountId = account.id
      } else {
        resolvedCashAccountId = null
      }
    }

    if (paymentMethod && !canUsePaymentMethodOrAssignedCash(req, normalizePaymentMethod(paymentMethod), resolvedCashAccountId)) {
      return res.status(403).json({ error: 'You do not have permission to use this payment method', code: 'NO_PAYMENT_METHOD_PERMISSION' })
    }

    const data = {
      category,
      description,
      amount,
      paymentMethod,
      cashAccountId: resolvedCashAccountId,
      mobileProvider: paymentMethod === 'mobile_money' ? mobileProvider : null,
      phoneNumber: paymentMethod === 'mobile_money' ? phoneNumber : null,
      transactionId: ['mobile_money', 'card'].includes(paymentMethod) ? transactionId : null,
      reference,
      notes,
      date: date ? new Date(date) : undefined
    }

    if (branchId !== undefined) {
      const targetScope = await resolveBranchScope(prisma, { ...req, body: { branchId } }, {
        source: 'body',
        requireBranch: true,
        allowOwnerAll: false
      })
      data.branchId = targetScope.branchId
    }

    const expense = await prisma.expense.update({ where: { id }, data })

    res.json(expense)
  } catch (error) {
    console.error('Update expense error:', error)
    handleBranchError(res, error, 'Failed to update expense')
  }
})

// === CASH ACCOUNTS ===

// Get current user's assigned cash account and payment method permissions
router.get('/my-cash-account', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        permissions: {
          select: { canUseCash: true, canUseMobileMoney: true, canUseBank: true, canUseCard: true }
        }
      }
    })

    if (!user) return res.status(404).json({ error: 'User not found' })

    const cashAccount = req.user.cashAccountId
      ? await prisma.cashAccount.findFirst({
        where: { id: req.user.cashAccountId, tenantId: req.user.tenantId, isActive: true },
        select: { id: true, name: true, type: true, balance: true, currency: true, accountNumber: true, bankName: true, accountHolder: true, branchName: true },
      })
      : null

    res.json({
      cashAccountId: cashAccount?.id || null,
      cashAccount,
      paymentMethodPermissions: getPaymentMethodPermissions(req, user.permissions)
    })
  } catch (error) {
    console.error('Get my cash account error:', error)
    res.status(500).json({ error: 'Failed to fetch cash account info' })
  }
})

// Get all cash accounts
router.get('/cash-accounts', authenticateToken, loadUserPermissions, requireAnyPermission(['canViewTransactionAccount', 'canUseOwnCashAccount', 'canUseOtherStaffCashAccount', 'canUseSafeAccount', 'canUseBankAccount', 'canUseMobileMoneyAccount', 'canUseCardAccount', 'canUseAnyTransactionAccount', 'canUseOtherCashAccount', 'canCreateTransactionAccount', 'canEditTransactionAccount', 'canDeleteTransactionAccount', 'canViewAccounting', 'canViewExpense', 'canCreateExpense', 'canCreateReceivable', 'canCreatePayable', 'canCreateWithdrawal']), requireAnyFeature(['accounting', 'expenses', 'receivables', 'payables']), requireTenant, async (req, res) => {
  try {
    // Include assigned users so we can surface staff + branch on the API response
    const rawAccounts = await prisma.cashAccount.findMany({
      where: {
        tenantId: req.tenant.id,
        isActive: true
      },
      orderBy: { name: 'asc' },
      include: {
        branch: { select: { id: true, name: true } },
        AssignedUsers: {
          where: { isActive: true },
          select: {
            id: true,
            fname: true,
            lname: true,
            email: true,
            role: true,
            branches: {
              include: { branch: { select: { id: true, name: true } } },
            },
          },
        },
        TenantUserAssignments: {
          where: { tenantId: req.tenant.id },
          include: { user: { select: { id: true, fname: true, lname: true, email: true } } },
        },
      },
    })

    const requestPermissions = Array.isArray(req.user?.permissions) ? req.user.permissions : []
    const canSeeAllTransactionAccounts = requestPermissions.includes('*') || [
      'canViewTransactionAccount',
      'canCreateTransactionAccount',
      'canEditTransactionAccount',
      'canDeleteTransactionAccount',
    ].some((permission) => requestPermissions.includes(permission))
    const assignedCashAccountId = req.userCashAccountId || req.user?.cashAccountId
    const visibleAccounts = rawAccounts.filter((account) => {
      if (canSeeAllTransactionAccounts) return true
      return canUseTransactionAccountForPayment(req, account, account.type)
    })

    const accounts = visibleAccounts.map((account) => {
      const tenantAssignee = account.TenantUserAssignments?.[0]?.user || null
      const staff = tenantAssignee || account.AssignedUsers?.[0] || null
      const primaryBranch = staff?.branches?.find((b) => b.isPrimary)?.branch || staff?.branches?.[0]?.branch || null

      return {
        id: account.id,
        tenantId: account.tenantId,
        name: account.name,
        type: account.type,
        accountNumber: account.accountNumber,
        bankName: account.bankName,
        accountHolder: account.accountHolder,
        branchName: account.branchName,
        balance: account.balance,
        currency: account.currency,
        isActive: account.isActive,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,

        // Derived fields for UI
        branchId: account.branchId || primaryBranch?.id || null,
        branch: account.branch || primaryBranch,
        assignedStaffId: staff?.id || null,
        assignedStaff: staff
          ? {
              id: staff.id,
              name: `${staff.fname || ''} ${staff.lname || ''}`.trim() || staff.email,
            }
          : null,

        // Mobile money helpers (reuse existing columns)
        phoneNumber: account.type === 'mobile_money' ? account.accountNumber : null,
        mobileMoneyName: account.type === 'mobile_money' ? account.accountHolder : null,
        network: account.type === 'mobile_money' ? account.branchName : null,
      }
    })

    res.json(accounts)
  } catch (error) {
    console.error('Get cash accounts error:', error)
    res.status(500).json({ error: 'Failed to fetch cash accounts' })
  }
})

// Create transaction account
router.post('/cash-accounts', authenticateToken, requirePermission('canCreateTransactionAccount'), requireAnyFeature(['accounting', 'expenses']), requireTenant, async (req, res) => {
  try {
    const { name, type, currency, accountNumber, bankName, accountHolder, branchName, balance, assignedStaffId, phoneNumber, mobileMoneyName, network, branchId } = req.body
    const resolvedCurrency = normalizeCurrency(currency || await tenantCurrency(req.tenant.id))

    // Map frontend mobile money fields to schema columns
    const resolvedAccountNumber = accountNumber || phoneNumber || null
    const resolvedAccountHolder = accountHolder || mobileMoneyName || null

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Account name is required' })
    }
    if (!type || !['cash', 'mobile_money', 'bank', 'card', 'safe'].includes(type)) {
      return res.status(400).json({ error: 'Valid account type is required (cash, mobile_money, bank, safe, card)' })
    }
    // Bank accounts require bank name and account number
    if (type === 'bank') {
      if (!bankName || !String(bankName).trim()) {
        return res.status(400).json({ error: 'Bank name is required for bank accounts' })
      }
      if (!resolvedAccountNumber || !String(resolvedAccountNumber).trim()) {
        return res.status(400).json({ error: 'Account number is required for bank accounts' })
      }
    }
    // Mobile money requires phone number (accountNumber)
    if (type === 'mobile_money') {
      if (!resolvedAccountNumber || !String(resolvedAccountNumber).trim()) {
        return res.status(400).json({ error: 'Phone number is required for mobile money accounts' })
      }
    }

    const normalizedName = String(name).trim()
    const scope = await resolveBranchScope(prisma, req, { source: 'body', requireBranch: true, allowOwnerAll: false })

    // Archived accounts remain for historical ledger references, but their names can be reused.
    const existingAccount = await prisma.cashAccount.findFirst({
      where: {
        tenantId: req.tenant.id,
        name: normalizedName,
        isActive: true,
      }
    })

    if (existingAccount) {
      return res.status(409).json({ error: 'An active account with this name already exists in this business.' })
    }

    await checkUsageLimit(req.tenant.id, 'transactionAccounts')

    const assignee = assignedStaffId
      ? await resolveCashAccountAssignee(prisma, assignedStaffId, req.tenant.id, scope.branchId)
      : null
    if (assignedStaffId && !assignee) {
      return res.status(400).json({ error: 'Invalid staff selected for this cash account' })
    }
    const balanceValue = toMoney(balance, 0)

    const account = await prisma.$transaction(async (tx) => {
      const created = await tx.cashAccount.create({
        data: {
          tenantId: req.tenant.id,
          branchId: scope.branchId,
          name: normalizedName,
          type,
          currency: resolvedCurrency,
          accountNumber: resolvedAccountNumber,
          bankName: type === 'bank' ? bankName : null,
          accountHolder: resolvedAccountHolder,
          branchName: type === 'bank' ? (branchName || null) : (type === 'mobile_money' ? (network || null) : null),
          balance: balanceValue,
        }
      })
      await assignCashAccount(tx, req.tenant.id, created.id, assignee)
      return created
    })

    res.status(201).json(account)
  } catch (error) {
    console.error('Create cash account error:', error)
    if (error?.code === 'P2002') return res.status(409).json({ error: 'An active account with this name already exists in this business.' })
    handleBranchError(res, error, 'Failed to create cash account')
  }
})

// Update transaction account
router.put('/cash-accounts/:id', authenticateToken, requirePermission('canEditTransactionAccount'), requireAnyFeature(['accounting', 'expenses']), requireTenant, async (req, res) => {
  try {
    const { id } = req.params
    await assertOutsideTrash('cashAccount', req.tenant.id, id);
    const { name, type, currency, accountNumber, bankName, accountHolder, branchName, balance, assignedStaffId, isActive, phoneNumber, mobileMoneyName, network, branchId, depletionAlertThreshold } = req.body

    // Map frontend mobile money fields to schema columns
    const resolvedAccountNumber = accountNumber || phoneNumber || null
    const resolvedAccountHolder = accountHolder || mobileMoneyName || null

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Account name is required' })
    }
    if (!type || !['cash', 'mobile_money', 'bank', 'card', 'safe'].includes(type)) {
      return res.status(400).json({ error: 'Valid account type is required (cash, mobile_money, bank, safe, card)' })
    }
    if (type === 'bank') {
      if (!bankName || !String(bankName).trim()) {
        return res.status(400).json({ error: 'Bank name is required for bank accounts' })
      }
      if (!resolvedAccountNumber || !String(resolvedAccountNumber).trim()) {
        return res.status(400).json({ error: 'Account number is required for bank accounts' })
      }
    }
    if (type === 'mobile_money') {
      if (!resolvedAccountNumber || !String(resolvedAccountNumber).trim()) {
        return res.status(400).json({ error: 'Phone number is required for mobile money accounts' })
      }
    }

    const existing = await prisma.cashAccount.findFirst({
      where: { id, tenantId: req.tenant.id }
    })

    if (!existing) {
      return res.status(404).json({ error: 'Cash account not found' })
    }

    const normalizedName = String(name).trim()
    const nameConflict = await prisma.cashAccount.findFirst({
      where: {
        tenantId: req.tenant.id,
        name: normalizedName,
        id: { not: id },
        isActive: true,
      }
    })

    if (nameConflict) {
      return res.status(409).json({ error: 'An active account with this name already exists in this business.' })
    }

    const scope = await resolveBranchScope(prisma, { ...req, body: { ...req.body, branchId: branchId || existing.branchId } }, { source: 'body', requireBranch: true, allowOwnerAll: false })
    const assignee = assignedStaffId
      ? await resolveCashAccountAssignee(prisma, assignedStaffId, req.tenant.id, scope.branchId)
      : null
    if (assignedStaffId && !assignee) {
      return res.status(400).json({ error: 'Invalid staff selected for this cash account' })
    }
    const balanceValue = balance !== undefined ? toMoney(balance, existing.balance) : existing.balance
    const resolvedCurrency = normalizeCurrency(currency || existing.currency || await tenantCurrency(req.tenant.id))

    const account = await prisma.$transaction(async (tx) => {
      const updated = await tx.cashAccount.update({
        where: { id },
        data: {
          branchId: scope.branchId,
          name: normalizedName,
          type,
          currency: resolvedCurrency,
          accountNumber: resolvedAccountNumber,
          bankName: type === 'bank' ? bankName : null,
          accountHolder: resolvedAccountHolder,
          branchName: type === 'bank' ? (branchName || null) : (type === 'mobile_money' ? (network || null) : null),
          balance: balanceValue,
          ...(typeof isActive === 'boolean' ? { isActive } : {}),
        }
      })
      if (assignedStaffId) await assignCashAccount(tx, req.tenant.id, id, assignee)
      return updated
    })

    res.json(account)
  } catch (error) {
    console.error('Update cash account error:', error)
    if (error?.code === 'P2002') return res.status(409).json({ error: 'An active account with this name already exists in this business.' })
    handleBranchError(res, error, 'Failed to update cash account')
  }
})

// Deactivate transaction account
router.delete('/cash-accounts/:id', authenticateToken, requirePermission('canDeleteTransactionAccount'), requireAnyFeature(['accounting', 'expenses']), requireTenant, async (req, res) => {
  try {
    const { id } = req.params
    const existing = await prisma.cashAccount.findFirst({
      where: { id, tenantId: req.tenant.id }
    })

    if (!existing) {
      return res.status(404).json({ error: 'Cash account not found' })
    }

    const account = await moveToTrash('cashAccount', { id, tenantId: req.tenant.id }, req.user)

    await syncLinkedTransactionAccountBalance(prisma, req.tenant.id, id).catch(() => null)
    res.json({ message: 'Transaction account moved to Trash for 30 days', account })
  } catch (error) {
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message })
    console.error('Deactivate cash account error:', error)
    res.status(500).json({ error: 'Failed to deactivate cash account' })
  }
})

// === CASH TRANSACTIONS ===

// Get cash transactions
router.get('/cash-transactions', authenticateToken, requireAnyPermission(['canViewAccounting', 'canViewExpense']), requireAnyFeature(['accounting', 'expenses']), requireTenant, async (req, res) => {
  try {
    const { page = 1, limit = 50, accountId, type, search } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    const dateRange = queryDateRange(req.query)

    const where = {
      tenantId: req.tenant.id,
      ...(accountId && { accountId }),
      ...(type && { type }),
      ...(dateRange && { createdAt: dateRange }),
      ...(search && {
        OR: [
          { description: { contains: String(search), mode: 'insensitive' } },
          { reference: { contains: String(search), mode: 'insensitive' } },
          { type: { contains: String(search), mode: 'insensitive' } }
        ]
      })
    }

    const [transactions, total] = await Promise.all([
      prisma.cashTransaction.findMany({
        where,
        skip,
        take: Number(limit),
        include: {
          account: { select: { id: true, name: true, type: true } },
          User: userSelect
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.cashTransaction.count({ where })
    ])

    res.json({
      transactions: transactions.map(withUser),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    })
  } catch (error) {
    console.error('Get cash transactions error:', error)
    res.status(500).json({ error: 'Failed to fetch cash transactions' })
  }
})

// === CASH FLOW SUMMARY ===

// Get cash flow overview
router.get('/cash-flow/summary', authenticateToken, requirePermission('canViewExpense'), requireFeature('expenses'), requireTenant, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true })
    const dateRange = queryDateRange(req.query)

    const createdAtFilter = dateRange ? { createdAt: dateRange } : {}

    const [
      totalIncome,
      creditSalesIncome,
      totalExpenses,
      cashAccounts,
      receivablesSummary,
      payablesSummary
    ] = await Promise.all([
      // Total income
      prisma.sale.aggregate({
        where: scopedWhere(scope, createdAtFilter),
        _sum: { total: true }
      }),

      prisma.saleRecord.aggregate({
        where: scopedWhere(scope, createdAtFilter),
        _sum: { total: true }
      }),

      // Total expenses
      prisma.expense.aggregate({
        where: scopedExpenseWhere(scope, [expenseDateWhere(dateRange)]),
        _sum: { amount: true }
      }),

      // Cash accounts balance
      prisma.cashAccount.findMany({
        where: {
          tenantId: req.tenant.id,
          isActive: true
        },
        select: {
          id: true,
          name: true,
          type: true,
          balance: true,
          currency: true
        }
      }),

      // Receivables
      outstandingCustomerSummary(prisma, scope),

      // Payables
      prisma.supplier.aggregate({
        where: scopedWhere(scope),
        _sum: { balance: true }
      })
    ])

    const incomeAmount = (totalIncome._sum.total || 0) + (creditSalesIncome._sum.total || 0)
    const expenseAmount = totalExpenses._sum.amount || 0
    const netCashFlow = incomeAmount - expenseAmount

    res.json({
      cashAccounts,
      totalIncome: incomeAmount,
      totalExpenses: expenseAmount,
      netCashFlow,
      totalReceivables: receivablesSummary._sum.balance || 0,
      totalPayables: payablesSummary._sum.balance || 0,
      cashPosition: {
        totalCash: cashAccounts.reduce((sum, acc) => sum + acc.balance, 0),
        workingCapital: cashAccounts.reduce((sum, acc) => sum + acc.balance, 0) + (receivablesSummary._sum.balance || 0) - (payablesSummary._sum.balance || 0)
      }
    })
  } catch (error) {
    console.error('Cash flow summary error:', error)
    handleBranchError(res, error, 'Failed to fetch cash flow summary')
  }
})

// === EXPENSE CATEGORIES ===

// === STAFF TILL SHEET ===

const STAFF_TILL_CREDIT_TYPES = new Set(['sale', 'receipt', 'income', 'journal_in', 'transfer_in'])
const STAFF_TILL_DEBIT_TYPES = new Set(['expense', 'payment', 'transfer', 'journal_out', 'transfer_out'])

// Get staff till sheet data — aggregates all cash transactions per staff member
router.get('/staff-till-sheets', authenticateToken, requirePermission('canViewStaffTillSheet'), requireFeature('accounting'), requireTenant, async (req, res) => {
  try {
    const { startDate, endDate, staffId, branchId } = req.query
    const tenantId = req.tenant.id

    const dateFilter = startDate && endDate ? {
      createdAt: {
        gte: new Date(startDate),
        lte: new Date(endDate)
      }
    } : {}

    // Shared owners may have access through a tenant membership and a
    // tenant-specific cash-account assignment rather than User.tenantId.
    const [tenant, ownerMemberships] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { ownerId: true } }),
      prisma.tenantMembership.findMany({
        where: { tenantId, role: 'owner', isActive: true },
        select: { userId: true },
      }),
    ])
    const ownerIds = [...new Set([tenant?.ownerId, ...ownerMemberships.map(row => row.userId)].filter(Boolean))]

    // Get business staff and owners with a collection account for this business.
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        isSystemUser: false,
        OR: [
          { tenantId, cashAccountId: { not: null } },
          ...(ownerIds.length ? [{ id: { in: ownerIds } }] : []),
        ],
        ...(staffId && { id: staffId })
      },
      select: {
        id: true,
        fname: true,
        lname: true,
        email: true,
        role: true,
        cashAccountId: true,
        cashAccount: {
          select: { id: true, tenantId: true, branchId: true, isActive: true, name: true, type: true, balance: true, currency: true, accountNumber: true, branch: { select: { id: true, name: true } } }
        },
        branches: {
          where: { branch: { tenantId } },
          include: { branch: { select: { id: true, name: true } } }
        }
      }
    })

    const tenantAssignments = users.length
      ? await prisma.userCashAccountAssignment.findMany({
        where: { tenantId, userId: { in: users.map(user => user.id) } },
        include: { cashAccount: { select: { id: true, tenantId: true, branchId: true, isActive: true, name: true, type: true, balance: true, currency: true, accountNumber: true, branch: { select: { id: true, name: true } } } } },
      })
      : []
    const tillUsers = resolveStaffTillAccounts(users, tenantAssignments, tenantId)

    const waiters = await prisma.waiter.findMany({
      where: {
        tenantId,
        isActive: true,
        cashAccountId: { not: null },
        ...(branchId ? { branchId: String(branchId) } : {}),
      },
      select: {
        id: true,
        name: true,
        branchId: true,
        cashAccountId: true,
        cashAccount: {
          select: { id: true, tenantId: true, branchId: true, isActive: true, name: true, type: true, balance: true, currency: true, accountNumber: true, branch: { select: { id: true, name: true } } },
        },
      },
    })
    const waiterBranches = waiters.length
      ? await prisma.branch.findMany({
        where: { tenantId, id: { in: waiters.map(waiter => waiter.branchId).filter(Boolean) } },
        select: { id: true, name: true },
      })
      : []
    const waiterBranchById = new Map(waiterBranches.map(branch => [branch.id, branch]))
    const tillWaiters = waiters
      .filter(waiter => waiter.cashAccount?.tenantId === tenantId && waiter.cashAccount.isActive)
      .map(waiter => ({ ...waiter, branch: waiterBranchById.get(waiter.branchId) || null }))

    const assignedCashAccountIds = [...new Set(tillUsers.map(u => u.cashAccountId).filter(Boolean))]
    const waiterCashAccountIds = [...new Set(tillWaiters.map(waiter => waiter.cashAccountId).filter(Boolean))]
    const userIds = tillUsers.map(u => u.id)
    const waiterIds = tillWaiters.map(waiter => waiter.id)

    // Get cash transactions made by these users or affecting their assigned cash accounts.
    const transactions = await prisma.cashTransaction.findMany({
      where: {
        tenantId,
        OR: [
          { userId: { in: userIds } },
          { accountId: { in: [...new Set([...assignedCashAccountIds, ...waiterCashAccountIds])] } },
          { waiterId: { in: waiterIds } },
        ],
        ...dateFilter
      },
      include: {
        account: { select: { id: true, name: true, type: true } }
      },
      orderBy: { createdAt: 'desc' }
    })

    // Group transactions by user
    const tillSheets = tillUsers.map(user => {
      const userTxns = transactions.filter(t => !t.waiterId && (t.accountId === user.cashAccountId || t.userId === user.id))
      const primaryBranch = user.branches?.find(b => b.isPrimary)?.branch || user.branches?.[0]?.branch || user.cashAccount?.branch || null

      // Credited (money in): sales, receipts, income, journal increases
      const credited = userTxns.filter(t => STAFF_TILL_CREDIT_TYPES.has(t.type))
      const totalCredited = credited.reduce((sum, t) => sum + t.amount, 0)

      // Debited (money out): expenses, payments, transfers, journal decreases
      const debited = userTxns.filter(t => STAFF_TILL_DEBIT_TYPES.has(t.type))
      const totalDebited = debited.reduce((sum, t) => sum + t.amount, 0)

      // Group by type for breakdown
      const byType = userTxns.reduce((acc, t) => {
        if (!acc[t.type]) acc[t.type] = { count: 0, total: 0 }
        acc[t.type].count++
        acc[t.type].total += t.amount
        return acc
      }, {})

      return {
        staffId: user.id,
        staff: {
          id: user.id,
          fname: user.fname,
          lname: user.lname,
          email: user.email,
          role: user.role
        },
        branch: primaryBranch,
        cashAccount: user.cashAccount,
        currentBalance: user.cashAccount?.balance || 0,
        totalCredited,
        totalDebited,
        netMovement: totalCredited - totalDebited,
        transactionCount: userTxns.length,
        transactions: userTxns.map(t => ({
          id: t.id,
          type: t.type,
          amount: t.amount,
          balanceAfter: t.balanceAfter,
          reference: t.reference,
          description: t.description,
          account: t.account,
          createdAt: t.createdAt
        })),
        breakdown: byType
      }
    })
    const serverTillSheets = buildServerTillRows(tillWaiters, transactions, new Set(assignedCashAccountIds))
    const allTillSheets = [...tillSheets, ...serverTillSheets]

    // Filter by branch if specified
    const filtered = branchId
      ? allTillSheets.filter(ts => ts.branch?.id === branchId)
      : allTillSheets

    res.json({
      tillSheets: filtered,
      summary: {
        totalStaff: filtered.length,
        totalCredited: filtered.reduce((s, t) => s + t.totalCredited, 0),
        totalDebited: filtered.reduce((s, t) => s + t.totalDebited, 0),
        totalBalance: [...new Map(filtered.filter(t => t.cashAccount?.id).map(t => [t.cashAccount.id, t.cashAccount.balance])).values()].reduce((sum, balance) => sum + balance, 0)
      }
    })
  } catch (error) {
    console.error('Staff till sheets error:', error)
    res.status(500).json({ error: 'Failed to fetch staff till sheets' })
  }
})

// Get expense categories
router.get('/expense-categories', authenticateToken, requirePermission('canViewExpense'), requireFeature('expenses'), requireTenant, async (req, res) => {
  try {
    const categories = [
      // Operating Expenses
      { name: 'rent', displayName: 'Rent', icon: '🏢', group: 'Operating' },
      { name: 'utilities', displayName: 'Utilities (Electricity, Water, Gas)', icon: '💡', group: 'Operating' },
      { name: 'maintenance', displayName: 'Maintenance & Repairs', icon: '🔧', group: 'Operating' },
      { name: 'cleaning', displayName: 'Cleaning & Sanitation', icon: '🧹', group: 'Operating' },
      { name: 'security', displayName: 'Security Services', icon: '👮', group: 'Operating' },
      { name: 'waste_disposal', displayName: 'Waste Disposal', icon: '🗑️', group: 'Operating' },
      { name: 'supplies', displayName: 'Office Supplies', icon: '📎', group: 'Operating' },
      // Cost of Goods Sold
      { name: 'purchases', displayName: 'Inventory Purchases', icon: '📦', group: 'COGS' },
      { name: 'raw_materials', displayName: 'Raw Materials', icon: '🏭', group: 'COGS' },
      { name: 'packaging', displayName: 'Packaging Materials', icon: '🎁', group: 'COGS' },
      { name: 'freight_in', displayName: 'Freight & Inward Transport', icon: '�', group: 'COGS' },
      // Staff & Personnel
      { name: 'salaries', displayName: 'Salaries & Wages', icon: '💰', group: 'Personnel' },
      { name: 'staff_meals', displayName: 'Staff Meals & Welfare', icon: '🍽️', group: 'Personnel' },
      { name: 'staff_training', displayName: 'Staff Training', icon: '🎓', group: 'Personnel' },
      { name: 'medical', displayName: 'Medical & Health', icon: '🏥', group: 'Personnel' },
      { name: 'pensions', displayName: 'Pensions & NSSF', icon: '🏦', group: 'Personnel' },
      // Transport & Travel
      { name: 'transport', displayName: 'Transport (Local)', icon: '�', group: 'Travel' },
      { name: 'travel', displayName: 'Travel (Upcountry/International)', icon: '✈️', group: 'Travel' },
      { name: 'accommodation', displayName: 'Accommodation', icon: '🏨', group: 'Travel' },
      { name: 'meals', displayName: 'Meals & Entertainment', icon: '🍴', group: 'Travel' },
      { name: 'fuel', displayName: 'Fuel & Vehicle Expenses', icon: '⛽', group: 'Travel' },
      // Marketing & Sales
      { name: 'marketing', displayName: 'Marketing & Advertising', icon: '📢', group: 'Marketing' },
      { name: 'promotions', displayName: 'Promotions & Discounts', icon: '🏷️', group: 'Marketing' },
      { name: 'samples', displayName: 'Samples & Giveaways', icon: '🎁', group: 'Marketing' },
      // Professional Services
      { name: 'legal', displayName: 'Legal Fees', icon: '⚖️', group: 'Professional' },
      { name: 'accounting', displayName: 'Accounting & Audit', icon: '📊', group: 'Professional' },
      { name: 'consulting', displayName: 'Consulting Fees', icon: '🧠', group: 'Professional' },
      // IT & Technology
      { name: 'software_licenses', displayName: 'Software & Subscriptions', icon: '💻', group: 'IT' },
      { name: 'internet', displayName: 'Internet & Data', icon: '🌐', group: 'IT' },
      { name: 'airtime', displayName: 'Airtime & Communications', icon: '�', group: 'IT' },
      { name: 'hosting', displayName: 'Hosting & Cloud Services', icon: '☁️', group: 'IT' },
      // Banking & Finance
      { name: 'bank_charges', displayName: 'Bank Charges & Fees', icon: '🏦', group: 'Finance' },
      { name: 'loan_interest', displayName: 'Loan Interest', icon: '📉', group: 'Finance' },
      { name: 'fx_losses', displayName: 'Foreign Exchange Losses', icon: '💱', group: 'Finance' },
      { name: 'fines', displayName: 'Fines & Penalties', icon: '⚠️', group: 'Finance' },
      // Compliance & Regulatory
      { name: 'taxes', displayName: 'Taxes (VAT, PAYE, Income Tax)', icon: '📋', group: 'Compliance' },
      { name: 'licenses', displayName: 'Business Licenses & Permits', icon: '📜', group: 'Compliance' },
      { name: 'inspection_fees', displayName: 'Inspection & Certification Fees', icon: '�', group: 'Compliance' },
      { name: 'insurance', displayName: 'Insurance Premiums', icon: '🛡️', group: 'Compliance' },
      // Equipment & Assets
      { name: 'equipment_purchase', displayName: 'Equipment Purchase', icon: '🛠️', group: 'Assets' },
      { name: 'equipment_rental', displayName: 'Equipment Rental/Lease', icon: '🔁', group: 'Assets' },
      { name: 'depreciation', displayName: 'Depreciation', icon: '📉', group: 'Assets' },
      // Other
      { name: 'donations', displayName: 'Donations & Sponsorships', icon: '🤝', group: 'Other' },
      { name: 'refunds', displayName: 'Customer Refunds', icon: '↩️', group: 'Other' },
      { name: 'write_offs', displayName: 'Bad Debts & Write-offs', icon: '❌', group: 'Other' },
      { name: 'miscellaneous', displayName: 'Miscellaneous', icon: '�', group: 'Other' },
      { name: 'other', displayName: 'Other (Specify in Description)', icon: '📝', group: 'Other' }
    ]

    res.json(categories)
  } catch (error) {
    console.error('Get expense categories error:', error)
    res.status(500).json({ error: 'Failed to fetch expense categories' })
  }
})

export default router
