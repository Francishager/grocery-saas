import { Router } from "express";
import prisma from "../src/db.js";
import { isCostOfSalesAccount, loadLedgerBalances, ledgerBalanceSheet } from "../src/utils/reportAccounting.js";
import { authenticateToken, requireTenant, requirePermission, requireAnyPermission, getPaymentMethodPermissions, canUseTransactionAccountForPayment } from "../middleware/auth.js";
import { requireFeature } from "../middleware/featureCheck.js";
import { canViewPropertyNotification, stripPropertySystemAccounts, tenantHasPropertyManagement } from "../src/utils/propertyFeatureAccess.js";
import { resolveBranchScope, scopedWhere, handleBranchError } from "../src/utils/branchAccess.js";
import { syncLinkedTransactionAccountBalance } from "../src/utils/accountingSync.js";
import { setupTenantAccountingSystem } from "../src/services/tenantAccountingSetupService.js";
import { applyTenantAccountingCutover, previewTenantAccountingCutover, resolveTenantAccountingException } from "../src/services/tenantAccountingCutoverService.js";
import { resolveTenantTransactionCurrency, toBaseCurrency } from "../src/services/currencyRates.js";
import { buildFinancialYearCloseSnapshot } from "../src/services/financialYearClosingService.js";
import { validateProtectedManualJournalPosting } from "../src/utils/manualJournalPolicy.js";

const router = Router();
const LINKED_CASH_ACCOUNT_MARKER = "cashAccount:";
const BALANCE_EPSILON = 0.01;
const DEBIT_NORMAL_ACCOUNT_TYPES = new Set(["asset", "expense", "expenses"]);
const EXPENSE_ACCOUNT_TYPES = new Set(["expense", "expenses"]);
const AUTO_DEFAULT_CASH_ACCOUNT_NAMES = new Set(["Cash Box", "Mobile Money", "Bank Account", "Card Payments"]);
const TRANSACTION_ACCOUNT_PERMISSION_KEYS = {
  cash: "canUseCash",
  safe: "canUseCash",
  mobile_money: "canUseMobileMoney",
  bank: "canUseBank",
  bank_transfer: "canUseBank",
  cheque: "canUseBank",
  card: "canUseCard",
};
const PAYMENT_METHOD_PERMISSION_SELECT = {
  canUseCash: true,
  canUseMobileMoney: true,
  canUseBank: true,
  canUseCard: true,
};
const JOURNAL_ACTION_ACCOUNT_TYPES = {
  register_income: ["income", "revenue"],
  register_expense: ["expense", "expenses"],
  register_capital: ["equity"],
  register_liability: ["liability"],
  register_asset: ["asset"],
  clear_payable: ["liability"],
  collect_receivable: ["asset"],
};
const STANDARD_HR_ACCOUNT_NAMES = new Set([
  "staff salaries & wages",
  "salaries payable",
  "employee advances/loans",
  "employee advances / loans",
  "paye tax payable",
  "social security payable",
]);

const financialYearPermissions = requireFeature("accounting");
router.get("/financial-year-closes", authenticateToken, requireAnyPermission(["canViewFinancialYearClose", 'canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose', "canSignOffFinancialYearClose", "canReopenFinancialYearClose"]), financialYearPermissions, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const closes = await prisma.financialYearClose.findMany({ where: { tenantId }, orderBy: { startDate: "desc" } });
    const actorIds = [...new Set(closes.flatMap(close => [close.createdById, close.signedOffById, close.reopenedById, ...(Array.isArray(close.lifecycleEvents) ? close.lifecycleEvents.map(event => event?.userId) : [])]).filter(Boolean))];
    const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds }, tenantId }, select: { id: true, fname: true, lname: true } }) : [];
    const actorNames = new Map(actors.map(actor => [actor.id, [actor.fname, actor.lname].filter(Boolean).join(" ") || "Business user"]));
    res.json({ closes: closes.map(close => ({
      ...close,
      createdByName: actorNames.get(close.createdById) || "Business user",
      signedOffByName: close.signedOffById ? actorNames.get(close.signedOffById) || "Business user" : null,
      reopenedByName: close.reopenedById ? actorNames.get(close.reopenedById) || "Business user" : null,
      lifecycleEvents: (Array.isArray(close.lifecycleEvents) ? close.lifecycleEvents : []).map(event => ({ ...event, actorName: actorNames.get(event.userId) || "Business user" })),
    })) });
  } catch (error) {
    console.error("Financial year close list failed:", error);
    res.status(500).json({ error: "Could not load financial-year close history." });
  }
});

router.post("/financial-year-closes/preview", authenticateToken, requireAnyPermission(["canViewAccounting", 'canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose']), financialYearPermissions, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const snapshot = await buildFinancialYearCloseSnapshot(prisma, tenantId, req.body?.startDate, req.body?.endDate);
    res.json(snapshot);
  } catch (error) {
    res.status(error.statusCode || 400).json({ error: error.message || "Could not prepare the financial-year close." });
  }
});

router.post("/financial-year-closes", authenticateToken, requireAnyPermission(['canViewFinancialYearClose', 'canCreateFinancialYearClose', 'canSignOffFinancialYearClose', 'canReopenFinancialYearClose']), financialYearPermissions, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const snapshot = await buildFinancialYearCloseSnapshot(prisma, tenantId, req.body?.startDate, req.body?.endDate);
    const startDate = new Date(`${snapshot.period.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${snapshot.period.endDate}T00:00:00.000Z`);
    const existing = await prisma.financialYearClose.findUnique({ where: { tenantId_startDate_endDate: { tenantId, startDate, endDate } } });
    if (existing?.status === "closed") return res.status(409).json({ error: "This financial year is closed. Reopen it before changing its draft pack." });
    const event = { action: existing ? "draft_refreshed" : "draft_created", userId: req.user.id, at: new Date().toISOString() };
    const saved = existing
      ? await prisma.financialYearClose.update({ where: { id: existing.id }, data: { snapshot, status: "draft", lifecycleEvents: [...(Array.isArray(existing.lifecycleEvents) ? existing.lifecycleEvents : []), event] } })
      : await prisma.financialYearClose.create({ data: { tenantId, startDate, endDate, snapshot, createdById: req.user.id, lifecycleEvents: [event] } });
    res.status(existing ? 200 : 201).json(saved);
  } catch (error) {
    console.error("Financial year close draft failed:", error);
    res.status(error.statusCode || 400).json({ error: error.message || "Could not save the close draft." });
  }
});

router.post("/financial-year-closes/:id/sign-off", authenticateToken, requirePermission("canSignOffFinancialYearClose"), financialYearPermissions, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (req.body?.confirmed !== true) return res.status(400).json({ error: "Explicit sign-off confirmation is required." });
    const updated = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(981273, hashtext(${tenantId}))`;
      const close = await tx.financialYearClose.findFirst({ where: { id: req.params.id, tenantId } });
      if (!close) throw Object.assign(new Error("Financial-year close draft not found."), { statusCode: 404 });
      if (close.status === "closed") throw Object.assign(new Error("This financial year is already closed."), { statusCode: 409 });
      const snapshot = await buildFinancialYearCloseSnapshot(tx, tenantId, close.startDate, close.endDate);
      const blockers = snapshot.checks.filter(check => check.severity === "blocking" && !check.passed);
      if (blockers.length) throw Object.assign(new Error("Resolve all blocking close checks before signing off."), { statusCode: 409, checks: blockers });
      const overlap = await tx.financialYearClose.findFirst({ where: { tenantId, status: "closed", id: { not: close.id }, startDate: { lte: close.endDate }, endDate: { gte: close.startDate } } });
      if (overlap) throw Object.assign(new Error("This period overlaps an already-closed financial year."), { statusCode: 409 });
      const at = new Date();
      return tx.financialYearClose.update({ where: { id: close.id }, data: {
        status: "closed", snapshot,
        signedOffById: req.user.id, signedOffAt: at, closedAt: at,
        lifecycleEvents: [...(Array.isArray(close.lifecycleEvents) ? close.lifecycleEvents : []), { action: "signed_off_and_closed", userId: req.user.id, at: at.toISOString(), snapshotHash: snapshot.snapshotHash }],
      } });
    }, { isolationLevel: "Serializable" });
    res.json(updated);
  } catch (error) {
    console.error("Financial year sign-off failed:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Could not close this financial year.", ...(error.checks ? { checks: error.checks } : {}) });
  }
});

router.post("/financial-year-closes/:id/reopen", authenticateToken, requirePermission("canReopenFinancialYearClose"), financialYearPermissions, async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 10) return res.status(400).json({ error: "Provide a reason of at least 10 characters to reopen a financial year." });
    const close = await prisma.financialYearClose.findFirst({ where: { id: req.params.id, tenantId } });
    if (!close) return res.status(404).json({ error: "Financial-year close not found." });
    if (close.status !== "closed") return res.status(409).json({ error: "Only a closed financial year can be reopened." });
    const at = new Date();
    const updated = await prisma.financialYearClose.update({ where: { id: close.id }, data: {
      status: "reopened", reopenedById: req.user.id, reopenedAt: at, reopenReason: reason,
      lifecycleEvents: [...(Array.isArray(close.lifecycleEvents) ? close.lifecycleEvents : []), { action: "reopened", userId: req.user.id, at: at.toISOString(), reason }],
    } });
    res.json(updated);
  } catch (error) {
    console.error("Financial year reopen failed:", error);
    res.status(500).json({ error: "Could not reopen this financial year." });
  }
});

const cashAccountMarker = (cashAccountId) => `${LINKED_CASH_ACCOUNT_MARKER}${cashAccountId}`;

router.post("/system-setup", authenticateToken, requireTenant, requirePermission("canEditAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    let setup = await setupTenantAccountingSystem(prisma, { tenantId, userId: req.user.id });
    let cutover = await prisma.tenantAccountingCutover.findUnique({ where: { tenantId } });
    if (!cutover && (!setup.receivables?.isEnabled || !setup.payables?.isEnabled)) {
      const preview = await previewTenantAccountingCutover(prisma, tenantId);
      const result = await applyTenantAccountingCutover(prisma, { tenantId, userId: req.user.id, confirmedFingerprint: preview.sourceFingerprint });
      cutover = result.cutover;
      setup = { ...setup, receivables: await prisma.receivablesAccountingConfig.findUnique({ where: { tenantId } }), payables: await prisma.payablesAccountingConfig.findUnique({ where: { tenantId } }) };
    }
    res.json({
      automatic: setup.automatic,
      historicalActivityCount: setup.historicalActivityCount,
      historicalReviewRequired: false,
      receivablesEnabled: Boolean(setup.receivables?.isEnabled),
      payablesEnabled: Boolean(setup.payables?.isEnabled),
      receivablesConfig: setup.receivables,
      payablesConfig: setup.payables,
      cutover: cutover ? { cutoverAt: cutover.cutoverAt, exceptions: cutover.exceptions, exceptionCount: cutover.exceptionCount, status: cutover.status } : null,
    });
  } catch (error) {
    console.error("Automatic accounting setup failed:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Automatic accounting setup failed." });
  }
});

router.get("/cutover/preview", authenticateToken, requirePermission("canEditAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const existing = await prisma.tenantAccountingCutover.findUnique({ where: { tenantId } });
    if (existing) return res.json({ alreadyApplied: true, cutover: existing });
    await setupTenantAccountingSystem(prisma, { tenantId, userId: req.user.id });
    const preview = await previewTenantAccountingCutover(prisma, tenantId);
    res.json({ alreadyApplied: false, preview });
  } catch (error) {
    console.error("Accounting cutover preview failed:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Could not prepare accounting cutover preview." });
  }
});

router.get("/cutover/status", authenticateToken, requireAnyPermission(["canViewAccounting", "canEditAccounting"]), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const cutover = await prisma.tenantAccountingCutover.findUnique({ where: { tenantId } });
    res.json({ cutover });
  } catch (error) {
    console.error("Accounting cutover status failed:", error);
    res.status(500).json({ error: "Could not load accounting cutover status." });
  }
});

router.post("/cutover", authenticateToken, requirePermission("canEditAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const result = await applyTenantAccountingCutover(prisma, { tenantId, userId: req.user.id, confirmedFingerprint: req.body?.sourceFingerprint });
    res.json(result);
  } catch (error) {
    console.error("Accounting cutover failed:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Accounting cutover failed without applying changes." });
  }
});

router.post("/cutover/exceptions/:exceptionKey/resolve", authenticateToken, requirePermission("canEditAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    if (!tenantId) return res.status(400).json({ error: "Business account is required." });
    const result = await resolveTenantAccountingException(prisma, {
      tenantId,
      userId: req.user.id,
      exceptionKey: req.params.exceptionKey,
      note: req.body?.note,
    });
    res.json(result);
  } catch (error) {
    console.error("Accounting cutover exception resolution failed:", error);
    res.status(error.statusCode || 500).json({ error: error.message || "Could not resolve this accounting imbalance." });
  }
});

const linkedCashAccountId = (account) => {
  const match = String(account?.description || "").match(/cashAccount:([^\s]+)/);
  return match?.[1] || null;
};

const normalizeValue = (value) => String(value || "").trim().toLowerCase();

const isDebitNormalAccount = (account) => DEBIT_NORMAL_ACCOUNT_TYPES.has(normalizeValue(account?.type));

const journalLineBalanceDelta = (account, debit, credit) => {
  return isDebitNormalAccount(account) ? debit - credit : credit - debit;
};

const isExpenseAccount = (account) => EXPENSE_ACCOUNT_TYPES.has(normalizeValue(account?.type));

async function hrProtectedAccountIds(tenantId, client = prisma) {
  const config = await client.hRAccountingConfig.findUnique({
    where: { tenantId },
    select: {
      salaryExpenseAccountId: true,
      salaryPayableAccountId: true,
      salaryAdvanceAccountId: true,
      payeTaxAccountId: true,
      socialSecurityAccountId: true,
    },
  }).catch(() => null);
  return new Set(Object.values(config || {}).filter(Boolean));
}

function isHrProtectedAccount(account, protectedIds = new Set()) {
  if (!account) return false;
  if (protectedIds.has(account.id)) return true;
  const name = normalizeValue(account.name);
  if (STANDARD_HR_ACCOUNT_NAMES.has(name)) return true;
  const description = normalizeValue(account.description);
  return description.includes("payroll") || description.includes("salary") || description.includes("employee social security") || description.includes("social security deductions");
}

function markHrProtectedAccounts(accounts, protectedIds) {
  return (accounts || []).map((account) => {
    const children = markHrProtectedAccounts(account.children || [], protectedIds);
    return { ...account, children, isHrProtected: isHrProtectedAccount(account, protectedIds) };
  });
}

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const formatAmount = (value) => Number(value || 0).toFixed(2);

const normalizeCurrency = (currency) => {
  const normalized = String(currency || "UGX").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(normalized) ? normalized : "UGX";
};

async function tenantCurrency(tenantId, client = prisma) {
  if (!tenantId) return "UGX";
  const tenant = await client.tenant.findUnique({
    where: { id: tenantId },
    select: { currency: true },
  });
  return normalizeCurrency(tenant?.currency);
}

const transactionAccountPermissionKey = (cashAccountType) => {
  return TRANSACTION_ACCOUNT_PERMISSION_KEYS[normalizeValue(cashAccountType)];
};

const transactionAccountMatchesPaymentMethod = (cashAccountType, paymentMethod) => {
  const type = normalizeValue(cashAccountType);
  const method = normalizeValue(paymentMethod);
  if (!method) return true;
  if (method === "cash") return type === "cash";
  if (method === "safe") return type === "safe" || type === "cash";
  if (["bank", "bank_transfer", "cheque"].includes(method)) return type === "bank";
  if (method === "mobile_money") return type === "mobile_money";
  if (method === "card") return type === "card";
  return type === method;
};

const hasBroadTransactionAccountAccess = (req) => {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  return permissions.includes("*") ||
    permissions.includes("canUseAnyTransactionAccount");
};

const hasRequestPermission = (req, permission) => {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  return permissions.includes("*") || permissions.includes(permission);
};

const canSwitchAccountingBranch = (req) => req.user?.role === "owner" || hasRequestPermission(req, "canViewBranch");

const accountingBranchRequest = (req, source = "query") => {
  if (canSwitchAccountingBranch(req)) return req;
  if (source === "body") return { ...req, body: { ...req.body, branchId: null, branch_id: null } };
  if (source === "params") return { ...req, params: { ...req.params, branchId: null, branch_id: null } };
  return { ...req, query: { ...req.query, branchId: null, branch_id: null } };
};

async function requestUserCashAccountId(req) {
  if (req.userCashAccountId) return req.userCashAccountId;
  if (req.user?.cashAccountId) return req.user.cashAccountId;
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { cashAccountId: true },
  });
  return user?.cashAccountId || null;
}

async function paymentMethodPermissionsForRequest(req) {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (permissions.includes("*")) return getPaymentMethodPermissions(req);

  const permissionKeys = Object.values(TRANSACTION_ACCOUNT_PERMISSION_KEYS);
  if (permissionKeys.some((key) => permissions.includes(key))) {
    return getPaymentMethodPermissions(req);
  }

  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      permissions: {
        select: PAYMENT_METHOD_PERMISSION_SELECT,
      },
    },
  });

  return getPaymentMethodPermissions(req, user?.permissions);
}

const canUseTransactionAccount = async (req, cashAccount) => {
  if (!req.userCashAccountId) req.userCashAccountId = await requestUserCashAccountId(req);
  return canUseTransactionAccountForPayment(req, cashAccount, normalizeValue(cashAccount?.type));
};

const normalizeJournalLines = (lines) => {
  if (!Array.isArray(lines) || !lines.length) {
    throw httpError(400, "Journal lines required");
  }

  return lines.map((line, index) => {
    const debit = Number(line.debit || 0);
    const credit = Number(line.credit || 0);
    const lineNo = index + 1;

    if (!line.accountId) {
      throw httpError(400, `Select an account for journal line ${lineNo}`);
    }
    if (!Number.isFinite(debit) || !Number.isFinite(credit)) {
      throw httpError(400, `Enter valid debit and credit amounts for journal line ${lineNo}`);
    }
    if (debit < 0 || credit < 0) {
      throw httpError(400, `Negative debit or credit amounts are not allowed on journal line ${lineNo}`);
    }
    if (debit <= 0 && credit <= 0) {
      throw httpError(400, `Enter either a debit or a credit amount on journal line ${lineNo}`);
    }
    if (debit > 0 && credit > 0) {
      throw httpError(400, `Journal line ${lineNo} cannot have both debit and credit amounts`);
    }

    return {
      accountId: line.accountId,
      debit,
      credit,
      description: line.description || null,
    };
  });
};

async function ensureTransactionAccounts(tenantId, client = prisma) {
  const cashAccounts = await client.cashAccount.findMany({
    where: { tenantId, isActive: true },
    include: {
      _count: {
        select: {
          AssignedUsers: true,
          CashTransaction: true,
          Expense: true,
        },
      },
    },
    orderBy: { name: "asc" },
  });

  for (const cashAccount of cashAccounts) {
    const marker = cashAccountMarker(cashAccount.id);
    const description = `Linked transaction account ${marker}`;
    const subType = `transaction_${cashAccount.type}`;
    const existing = await client.account.findFirst({
      where: { tenantId, description: { contains: marker } },
      include: { _count: { select: { journalLines: true, children: true } } },
    });
    const isUnusedAutoDefault =
      AUTO_DEFAULT_CASH_ACCOUNT_NAMES.has(cashAccount.name) &&
      Number(cashAccount.balance || 0) === 0 &&
      Number(cashAccount._count?.AssignedUsers || 0) === 0 &&
      Number(cashAccount._count?.CashTransaction || 0) === 0 &&
      Number(cashAccount._count?.Expense || 0) === 0;

    if (isUnusedAutoDefault) {
      if (existing && Number(existing._count?.journalLines || 0) === 0 && Number(existing._count?.children || 0) === 0) {
        await client.account.delete({ where: { id: existing.id } });
      }
      continue;
    }

    if (existing) {
      await client.account.update({
        where: { id: existing.id },
        data: {
          name: cashAccount.name,
          branchId: cashAccount.branchId || existing.branchId || null,
          type: "asset",
          subType,
          balance: cashAccount.balance,
          isActive: cashAccount.isActive,
          description,
        },
      });
      continue;
    }

    let code = `TX-${cashAccount.id.slice(-8).toUpperCase()}`;
    let suffix = 1;
    while (await client.account.findFirst({ where: { tenantId, code } })) {
      code = `TX-${cashAccount.id.slice(-6).toUpperCase()}-${suffix++}`;
    }

    await client.account.create({
      data: {
        tenantId,
        code,
        name: cashAccount.name,
        branchId: cashAccount.branchId || null,
        type: "asset",
        subType,
        balance: cashAccount.balance,
        description,
      },
    });
  }
}

// List accounts (chart of accounts)
router.get("/accounts", authenticateToken, requireAnyPermission(["canViewAccounting", "canCreateAccounting", "canViewChartOfAccounts", "canCreateChartOfAccounts", "canEditChartOfAccounts"]), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    await ensureTransactionAccounts(tenantId);
    const protectedIds = await hrProtectedAccountIds(tenantId);
    const branchSelect = { id: true, name: true };
    const accounts = await prisma.account.findMany({
      where: { tenantId },
      include: {
        parent: true,
        branch: { select: branchSelect },
        children: { include: { branch: { select: branchSelect } } },
      },
      orderBy: { code: "asc" },
    });
    const propertyAccountsVisible = await tenantHasPropertyManagement(tenantId) &&
      canViewPropertyNotification(req.user, req.userPermissions);
    const visibleAccounts = propertyAccountsVisible
      ? accounts
      : stripPropertySystemAccounts(accounts);
    res.json(markHrProtectedAccounts(visibleAccounts, protectedIds));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch accounts" });
  }
});

// Create account
router.post("/accounts", authenticateToken, requirePermission("canCreateChartOfAccounts"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { code, name, type, subType, parentId, parentCode, parentName, description, branchId } = req.body;
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "body"), { source: "body", allowOwnerAll: true });
    if (!code || !name || !type) return res.status(400).json({ error: "code, name, type required" });

    let resolvedParentId = parentId || null;
    if (!resolvedParentId && parentCode) {
      let parentAccount = await prisma.account.findFirst({
        where: { tenantId, code: parentCode },
      });
      if (!parentAccount) {
        parentAccount = await prisma.account.create({
          data: {
            tenantId,
            code: parentCode,
            name: parentName || parentCode,
            type,
            subType: 'category',
            description: `Category ${parentName || parentCode}`,
            branchId: scope.branchId || null,
          },
        });
      }
      resolvedParentId = parentAccount.id;
    }

    const account = await prisma.account.create({
      data: { tenantId, code, name, type, subType, parentId: resolvedParentId, description, branchId: scope.branchId || null },
    });
    res.status(201).json(account);
  } catch (err) {
    if (err.code === "P2002") return res.status(409).json({ error: "Account code already exists" });
    handleBranchError(res, err, "Failed to create account");
  }
});

// Update account
router.put("/accounts/:id", authenticateToken, requirePermission("canEditChartOfAccounts"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { name, type, subType, parentId, description, isActive, branchId } = req.body;
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "body"), { source: "body", allowOwnerAll: true });
    const existing = await prisma.account.findFirst({
      where: { id: req.params.id, tenantId },
      select: { id: true, isSystemManaged: true },
    });
    if (!existing) return res.status(404).json({ error: "Account not found" });
    if (existing.isSystemManaged) return res.status(409).json({ error: "This account is maintained by the system to keep automatic accounting entries consistent." });

    const account = await prisma.account.update({
      where: { id: existing.id },
      data: { name, type, subType, parentId, description, isActive, branchId: scope.branchId || (branchId === undefined ? undefined : null) },
    });
    res.json(account);
  } catch (err) {
    handleBranchError(res, err, "Failed to update account");
  }
});

// Chart of Accounts records are part of the accounting audit structure and must be retained.
router.delete("/accounts/:id", authenticateToken, requirePermission("canEditChartOfAccounts"), requireFeature("accounting"), async (req, res) => {
  return res.status(400).json({
    error: "Chart of Accounts records cannot be deleted. Deactivate the account if it should no longer be used.",
  });
});

// List journal entries
router.get("/journal", authenticateToken, requirePermission("canViewAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const entries = await prisma.journalEntry.findMany({
      where: scopedWhere(scope, {}),
      include: {
        lines: { include: { account: { select: { id: true, code: true, name: true, type: true, subType: true, description: true } } } },
        user: { select: { id: true, fname: true, lname: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { date: "desc" },
    });
    res.json(entries);
  } catch (err) {
    handleBranchError(res, err, "Failed to fetch journal entries");
  }
});

// Reverse an expense journal entry without deleting the original audit trail.
router.post("/journal/:id/reverse", authenticateToken, requirePermission("canReverseAccountingEntry"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const reversalReason = String(req.body?.reason || "Expense reversal").trim() || "Expense reversal";

    await ensureTransactionAccounts(tenantId);

    const original = await prisma.journalEntry.findFirst({
      where: scopedWhere(scope, { id: req.params.id }),
      include: { lines: { include: { account: true } } },
    });

    if (!original) return res.status(404).json({ error: "Journal entry not found" });
    if (original.reversalOfId) return res.status(400).json({ error: "A reversal entry cannot be reversed from this action" });
    if (original.status === "reversed" || original.reversalJournalId) return res.status(400).json({ error: "This journal entry has already been reversed" });
    if (!(original.lines || []).some((line) => isExpenseAccount(line.account))) {
      return res.status(400).json({ error: "Only expense journal entries can be reversed from this action" });
    }

    const reversalLines = original.lines.map((line) => ({
      accountId: line.accountId,
      debit: Number(line.credit || 0),
      credit: Number(line.debit || 0),
      description: "Reversal of " + original.entryNo + ": " + (line.description || original.description || reversalReason),
    }));

    const totalDebit = reversalLines.reduce((sum, line) => sum + line.debit, 0);
    const totalCredit = reversalLines.reduce((sum, line) => sum + line.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      return res.status(400).json({ error: "Original journal entry is not balanced and cannot be reversed safely" });
    }

    const linkedCashAccountIds = [...new Set(original.lines.map((line) => linkedCashAccountId(line.account)).filter(Boolean))];
    const cashAccounts = linkedCashAccountIds.length
      ? await prisma.cashAccount.findMany({ where: { tenantId, id: { in: linkedCashAccountIds }, isActive: true } })
      : [];
    const cashAccountsById = new Map(cashAccounts.map((account) => [account.id, account]));

    for (const line of original.lines) {
      const cashAccountId = linkedCashAccountId(line.account);
      if (!cashAccountId) continue;
      const cashAccount = cashAccountsById.get(cashAccountId);
      if (!cashAccount) return res.status(400).json({ error: "Linked transaction account for " + line.account.name + " was not found or is inactive" });
      if (!(await canUseTransactionAccount(req, cashAccount))) {
        return res.status(403).json({ error: "You do not have permission to reverse entries affecting " + cashAccount.name });
      }
    }

    const reversal = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const entryNo = "REV-" + Date.now();
      const createdReversal = await tx.journalEntry.create({
        data: {
          entryNo,
          tenantId,
          branchId: original.branchId || null,
          date: now,
          description: "Reversal of " + original.entryNo + ": " + (original.description || "Expense journal entry"),
          reference: original.reference || original.entryNo,
          status: "posted",
          userId: req.user.id,
          sourceType: "JOURNAL_REVERSAL",
          sourceId: original.id,
          reversalOfId: original.id,
          reversalReason,
          lines: { create: reversalLines },
        },
        include: {
          lines: { include: { account: { select: { id: true, code: true, name: true, type: true, subType: true, description: true } } } },
          user: { select: { id: true, fname: true, lname: true } },
          branch: { select: { id: true, name: true } },
        },
      });

      await tx.journalEntry.update({
        where: { id: original.id },
        data: { status: "reversed", reversalJournalId: createdReversal.id, reversalReason, reversedBy: req.user.id, reversedAt: now },
      });

      for (const line of reversalLines) {
        const originalLine = original.lines.find((item) => item.accountId === line.accountId);
        const account = originalLine?.account;
        const delta = journalLineBalanceDelta(account, line.debit, line.credit);
        await tx.account.update({ where: { id: line.accountId }, data: { balance: { increment: delta } } });

        const cashAccountId = linkedCashAccountId(account);
        if (cashAccountId && Math.abs(delta) > 0) {
          const updatedCashAccount = await tx.cashAccount.update({ where: { id: cashAccountId }, data: { balance: { increment: delta } } });
          await tx.cashTransaction.create({
            data: {
              tenantId,
              accountId: cashAccountId,
              type: delta >= 0 ? "journal_reversal_in" : "journal_reversal_out",
              amount: Math.abs(delta),
              balanceAfter: updatedCashAccount.balance,
              reference: entryNo,
              description: "Reversal of " + original.entryNo,
              userId: req.user.id,
            },
          });
        }
      }

      for (const cashAccountId of linkedCashAccountIds) {
        await syncLinkedTransactionAccountBalance(tx, tenantId, cashAccountId).catch(() => null);
      }

      return createdReversal;
    });

    res.status(201).json({ entry: reversal, message: "Expense journal entry reversed" });
  } catch (err) {
    console.error("Reverse journal entry error:", err);
    if (err.code === "P2002") return res.status(409).json({ error: "This journal entry has already been reversed" });
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    handleBranchError(res, err, "Failed to reverse journal entry");
  }
});

// Create journal entry
router.post("/journal", authenticateToken, requirePermission("canCreateAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { date, description, reference, lines = [], branchId, action, paymentMethod, paymentAccountId, currency, unitsPerBase } = req.body;
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "body"), { source: "body", allowOwnerAll: true });
    const normalizedAction = normalizeValue(action);
    const requestedPaymentMethod = normalizeValue(paymentMethod);

    const fx = await resolveTenantTransactionCurrency(prisma, tenantId, currency, unitsPerBase);
    const foreignLines = normalizeJournalLines(lines);
    const foreignTotal = foreignLines.reduce((sum, line) => sum + line.debit, 0);
    const normalizedLines = foreignLines.map((line) => ({
      ...line,
      debit: toBaseCurrency(line.debit, fx.rateToBase),
      credit: toBaseCurrency(line.credit, fx.rateToBase),
    }));
    const uniqueLineAccountIds = new Set(normalizedLines.map((line) => line.accountId));
    if (uniqueLineAccountIds.size !== normalizedLines.length) {
      return res.status(400).json({ error: "Each account can only be selected once in the same journal entry" });
    }

    await ensureTransactionAccounts(tenantId);

    const totalDebit = normalizedLines.reduce((sum, l) => sum + l.debit, 0);
    const totalCredit = normalizedLines.reduce((sum, l) => sum + l.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      return res.status(400).json({ error: "Debits and credits must balance" });
    }

    const entryNo = `JE-${Date.now()}`;

    const accountIds = [...uniqueLineAccountIds];
    const accounts = await prisma.account.findMany({
      where: { tenantId, id: { in: accountIds } },
      include: { _count: { select: { children: true } } },
    });
    if (accounts.length !== accountIds.length) {
      return res.status(400).json({ error: "One or more accounts were not found" });
    }
    const parentPostingAccount = accounts.find((account) => Number(account._count?.children || 0) > 0 || normalizeValue(account.subType) === "category");
    if (parentPostingAccount) {
      return res.status(400).json({ error: `${parentPostingAccount.name} is a parent account. Select a sub-account for posting.` });
    }
    const hrProtectedIds = await hrProtectedAccountIds(tenantId);
    const protectedIds = new Set(accounts.filter((account) => isHrProtectedAccount(account, hrProtectedIds)).map((account) => account.id));
    const paymentAccount = accounts.find((account) => account.id === paymentAccountId);
    const protectedPosting = validateProtectedManualJournalPosting({
      accounts,
      protectedAccountIds: protectedIds,
      exemptAccountIds: paymentAccount && linkedCashAccountId(paymentAccount) ? new Set([paymentAccount.id]) : new Set(),
      canPostToProtectedAccounts: req.user?.permissions?.includes('*') || req.user?.permissions?.includes('canPostToProtectedAccounts'),
      reason: description,
      reference,
    });
    if (!protectedPosting.ok) {
      return res.status(protectedPosting.status).json({
        error: protectedPosting.error,
        required: protectedPosting.status === 403 ? 'canPostToProtectedAccounts' : undefined,
      });
    }
    const accountsById = new Map(accounts.map((account) => [account.id, account]));
    const linkedCashAccountIds = [...new Set(accounts.map(linkedCashAccountId).filter(Boolean))];
    const cashAccounts = linkedCashAccountIds.length
      ? await prisma.cashAccount.findMany({ where: { tenantId, id: { in: linkedCashAccountIds }, isActive: true } })
      : [];
    const cashAccountsById = new Map(cashAccounts.map((account) => [account.id, account]));

    if (normalizedAction) {
      const allowedTypes = JOURNAL_ACTION_ACCOUNT_TYPES[normalizedAction];
      if (!allowedTypes) {
        return res.status(400).json({ error: "Select a valid journal action" });
      }
      if (!paymentAccountId || !uniqueLineAccountIds.has(paymentAccountId)) {
        return res.status(400).json({ error: "Select the transaction account used for this journal action" });
      }

      const paymentAccount = accountsById.get(paymentAccountId);
      const paymentCashAccountId = linkedCashAccountId(paymentAccount);
      const paymentCashAccount = paymentCashAccountId ? cashAccountsById.get(paymentCashAccountId) : null;
      if (!paymentCashAccount) {
        return res.status(400).json({ error: "The selected transaction account was not found or is inactive" });
      }
      if (requestedPaymentMethod && !transactionAccountMatchesPaymentMethod(paymentCashAccount.type, requestedPaymentMethod)) {
        return res.status(400).json({ error: `The selected transaction account does not match ${paymentMethod} payments` });
      }

      for (const account of accounts) {
        if (account.id === paymentAccountId) continue;
        if (linkedCashAccountId(account)) {
          return res.status(400).json({ error: "Choose a normal chart account for the selected action. Cash, safe, bank, and mobile money accounts belong in the transaction account field." });
        }
        if (!allowedTypes.includes(normalizeValue(account.type))) {
          return res.status(400).json({ error: `${account.name} does not match the selected journal action` });
        }
      }
    }

    const accountDeltas = new Map();

    for (const line of normalizedLines) {
      const account = accountsById.get(line.accountId);
      const delta = journalLineBalanceDelta(account, line.debit, line.credit);
      accountDeltas.set(line.accountId, (accountDeltas.get(line.accountId) || 0) + delta);
    }

    for (const [accountId, delta] of accountDeltas) {
      const account = accountsById.get(accountId);
      const projectedBalance = Number(account.balance || 0) + delta;
      if (delta < 0 && projectedBalance < -BALANCE_EPSILON) {
        return res.status(400).json({
          error: `Insufficient balance in ${account.name}. Available: ${formatAmount(account.balance)}, required: ${formatAmount(Math.abs(delta))}`,
        });
      }

      const cashAccountId = linkedCashAccountId(account);
      if (!cashAccountId) continue;

      const cashAccount = cashAccountsById.get(cashAccountId);
      if (!cashAccount) {
        return res.status(400).json({ error: `Linked transaction account for ${account.name} was not found or is inactive` });
      }
      if (!(await canUseTransactionAccount(req, cashAccount))) {
        return res.status(403).json({
          error: `You do not have permission to use ${cashAccount.name} as a transaction account. Please contact your administrator.`,
        });
      }

      const projectedCashBalance = Number(cashAccount.balance || 0) + delta;
      if (delta < 0 && projectedCashBalance < -BALANCE_EPSILON) {
        return res.status(400).json({
          error: `Insufficient balance in ${cashAccount.name}. Available: ${formatAmount(cashAccount.balance)}, required: ${formatAmount(Math.abs(delta))}`,
        });
      }
    }

    const entry = await prisma.$transaction(async (tx) => {
      const createdEntry = await tx.journalEntry.create({
        data: {
          entryNo,
          tenantId,
          branchId: scope.branchId || null,
          date: date ? new Date(date) : new Date(),
          description,
          currency: fx.currency,
          foreignTotal,
          exchangeRateToBase: fx.rateToBase,
          exchangeRateAsOf: fx.rateDate,
          exchangeRateSource: fx.provider,
          reference,
          status: "posted",
          userId: req.user.id,
          sourceType: protectedPosting.protectedAccounts.length ? "MANUAL_PROTECTED_ACCOUNT_CORRECTION" : null,
          sourceId: protectedPosting.protectedAccounts.length ? entryNo : null,
          lines: {
            create: normalizedLines.map((l) => ({
              accountId: l.accountId,
              debit: l.debit,
              credit: l.credit,
              description: l.description,
            })),
          },
        },
        include: {
          lines: { include: { account: { select: { id: true, code: true, name: true, type: true } } } },
          user: { select: { id: true, fname: true, lname: true } },
        },
      });

      for (const cashAccountId of linkedCashAccountIds) {
        await syncLinkedTransactionAccountBalance(tx, tenantId, cashAccountId).catch(() => null);
      }

      for (const line of normalizedLines) {
        const account = accountsById.get(line.accountId);
        const delta = journalLineBalanceDelta(account, line.debit, line.credit);
        await tx.account.update({
          where: { id: line.accountId },
          data: { balance: { increment: delta } },
        });

        const cashAccountId = linkedCashAccountId(account);
        if (cashAccountId && Math.abs(delta) > 0) {
          const updatedCashAccount = await tx.cashAccount.update({
            where: { id: cashAccountId },
            data: { balance: { increment: delta } },
          });

          await tx.cashTransaction.create({
            data: {
              tenantId,
              accountId: cashAccountId,
              type: delta >= 0 ? "journal_in" : "journal_out",
              amount: Math.abs(delta),
              balanceAfter: updatedCashAccount.balance,
              currency: fx.currency,
              foreignAmount: Math.round((Math.abs(delta) / fx.rateToBase) * 100) / 100,
              exchangeRateToBase: fx.rateToBase,
              exchangeRateAsOf: fx.rateDate,
              exchangeRateSource: fx.provider,
              reference: reference || entryNo,
              description: description || line.description || "Journal entry",
              userId: req.user.id,
            },
          });
        }
      }

      return createdEntry;
    });

    res.status(201).json({ ...entry, baseCurrency: fx.baseCurrency });
  } catch (err) {
    console.error("Create journal entry error:", err);
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    res.status(500).json({ error: "Failed to create journal entry" });
  }
});

// Financial statements share the same account balances as the Reports page.
router.get("/reports/trial-balance", authenticateToken, requirePermission("canViewReportFinancialTrialBalance"), requireFeature("accounting"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const accounts = await loadLedgerBalances(prisma, scope, reportEndDate(req.query.to));
    const totalDebit = accounts.reduce((sum, account) => sum + account.debit, 0);
    const totalCredit = accounts.reduce((sum, account) => sum + account.credit, 0);
    const difference = Math.round((totalDebit - totalCredit) * 100) / 100;
    res.json({ accounts, totalDebit, totalCredit, difference, isBalanced: Math.abs(difference) < 0.01 });
  } catch (err) { handleBranchError(res, err, "Failed to generate trial balance"); }
});

router.get("/reports/profit-loss", authenticateToken, requirePermission("canViewReportFinancialProfitLoss"), requireFeature("accounting"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const accounts = await loadLedgerBalances(prisma, scope, reportEndDate(req.query.to));
    const from = req.query.from ? new Date(req.query.from) : null;
    const periodBalance = (account) => !from ? account.balance : account.details
      .filter((row) => new Date(row.date) >= from)
      .reduce((sum, row) => sum + (["revenue", "income"].includes(account.type) ? row.credit - row.debit : row.debit - row.credit), 0);
    const revenues = accounts.filter((account) => ["revenue", "income"].includes(account.type)).map((account) => ({ ...account, balance: periodBalance(account) }));
    const expenseAccounts = accounts.filter((account) => ["expense", "expenses"].includes(account.type)).map((account) => ({ ...account, balance: periodBalance(account) }));
    const cogsAccounts = expenseAccounts.filter(isCostOfSalesAccount);
    const expenses = expenseAccounts.filter((account) => !isCostOfSalesAccount(account));
    const totalRevenue = revenues.reduce((sum, account) => sum + account.balance, 0);
    const costOfSales = cogsAccounts.reduce((sum, account) => sum + account.balance, 0);
    const totalOperatingExpenses = expenses.reduce((sum, account) => sum + account.balance, 0);
    const totalCosts = costOfSales + totalOperatingExpenses;
    const grossProfit = totalRevenue - costOfSales;
    res.json({ revenues, cogsAccounts, expenses, totalRevenue, costOfSales, cogs: costOfSales, grossProfit, totalOperatingExpenses, operatingExpenses: totalOperatingExpenses, totalExpenses: totalOperatingExpenses, totalCosts, netProfit: grossProfit - totalOperatingExpenses });
  } catch (err) { handleBranchError(res, err, "Failed to generate P&L report"); }
});

router.get("/reports/balance-sheet", authenticateToken, requirePermission("canViewReportFinancialBalanceSheet"), requireFeature("accounting"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const accounts = await loadLedgerBalances(prisma, scope, reportEndDate(req.query.to));
    const sheet = ledgerBalanceSheet(accounts);
    res.json({ ...sheet, equity: [...sheet.equity, { code: "", name: "Unclosed Earnings", balance: sheet.retainedEarnings }] });
  } catch (err) { handleBranchError(res, err, "Failed to generate balance sheet"); }
});

function reportEndDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (String(value).length <= 10) date.setHours(23, 59, 59, 999);
  return date;
}

// List tax payments
router.get("/tax-payments", authenticateToken, requirePermission("canViewAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, accountingBranchRequest(req, "query"), { source: "query", allowOwnerAll: true });
    const payments = await prisma.taxPayment.findMany({
      where: scopedWhere(scope, {}),
      include: { branch: { select: { id: true, name: true } } },
      orderBy: { dateOfPayment: "desc" },
    });
    res.json(payments);
  } catch (err) {
    handleBranchError(res, err, "Failed to fetch tax payments");
  }
});

// Create tax payment
router.post("/tax-payments", authenticateToken, requirePermission("canCreateAccounting"), requireFeature("accounting"), async (req, res) => {
  try {
    const tenantId = req.user.tenantId || req.user.tenant_id;
    const { branch, amount, currency, from, to, prn, paymentMethod, dateOfPayment } = req.body;
    if (!amount) return res.status(400).json({ error: "Amount required" });
    const resolvedCurrency = normalizeCurrency(currency || await tenantCurrency(tenantId));

    const payment = await prisma.taxPayment.create({
      data: {
        tenantId,
        branchId: branch || null,
        amount: Number(amount),
        currency: resolvedCurrency,
        periodFrom: from ? new Date(from) : null,
        periodTo: to ? new Date(to) : null,
        prn: prn || null,
        paymentMethod: paymentMethod || "cash",
        dateOfPayment: dateOfPayment ? new Date(dateOfPayment) : new Date(),
      },
      include: { branch: { select: { id: true, name: true } } },
    });
    res.status(201).json(payment);
  } catch (err) {
    console.error("Create tax payment error:", err);
    res.status(500).json({ error: "Failed to create tax payment" });
  }
});

export default router;
