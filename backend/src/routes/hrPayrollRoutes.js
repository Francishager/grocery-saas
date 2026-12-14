/**
 * Payroll Routes
 * Handles payroll processing with accounting integration
 */

import { Router } from "express";
import payrollService from "../services/payrollService.js";
import prisma from "../db.js";
import { linkedCashAccountId } from "../utils/accountingSync.js";
import { authenticateToken, requireAnyPermission, requireTenant, loadUserPermissions, canUseTransactionAccountForPayment, requirePermission, requireFeature } from "../../middleware/auth.js";

const router = Router();
const tenantIdFromRequest = (req) => req.user.tenantId || req.user.tenant_id || req.user.business_id || req.tenantId;
const userIdFromRequest = (req) => req.user.id || req.user.userId;
const optionalNumber = (value) => (value === undefined || value === null || value === "" ? undefined : Number(value || 0));
const viewAnyHRPayroll = requireAnyPermission([
  "canViewHRPayroll",
  "canCreateHRPayroll",
  "canApproveHRPayroll",
  "canPostHRPayroll",
  "canPayHRPayroll",
  'canEditHRPayrollSettings',
  'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance',
]);
const useSalaryCalculator = requireAnyPermission([
  "canViewHR",
  "canViewHRPayroll",
  "canCreateHRPayroll",
  'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance',
]);
const salonCommissionPayrollAccess = (req, res, next) => {
  if (req.body?.includeSalonCommissions !== true) return next();
  return requirePermission('canIncludeSalonCommissionInPayroll')(req, res, () =>
    requireFeature('salon.stylist_commissions')(req, res, next)
  );
};

// Check authentication and tenant
router.use(authenticateToken, requireTenant);

/**
 * POST /api/hr/payroll/calculate
 * Preview Uganda PAYE/NSSF salary calculations without creating payroll.
 */
router.post("/calculate", useSalaryCalculator, salonCommissionPayrollAccess, async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const result = await payrollService.calculateSalaryPreview({
      ...req.body,
      tenantId,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json(result);
  } catch (error) {
    console.error("Error calculating salary:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/hr/payroll
 * Create a new payroll record
 */
router.post("/", requireAnyPermission(["canCreateHRPayroll", 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']), salonCommissionPayrollAccess, async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const userId = userIdFromRequest(req);
    const {
      employeeId,
      period,
      basicSalary,
      allowances,
      bonus,
      overtime,
      otherEarnings,
      paye,
      socialSecurityTax,
      healthInsurance,
      otherDeductions,
      salaryAdvanceRecovery,
      notes,
      includeSalonCommissions = false,
    } = req.body;

    if (!employeeId || !period) {
      return res.status(400).json({
        error: "Missing required fields: employeeId, period (YYYY-MM)",
      });
    }

    const result = await payrollService.createPayroll({
      tenantId,
      employeeId,
      period,
      basicSalary: basicSalary || 0,
      allowances: allowances || 0,
      bonus: bonus || 0,
      overtime: overtime || 0,
      otherEarnings: otherEarnings || 0,
      includeSalonCommissions: includeSalonCommissions === true,
      paye: optionalNumber(paye),
      socialSecurityTax: optionalNumber(socialSecurityTax),
      healthInsurance: healthInsurance || 0,
      otherDeductions: otherDeductions || 0,
      salaryAdvanceRecovery: salaryAdvanceRecovery || 0,
      notes,
      userId,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.status(201).json({
      success: true,
      payroll: result.payroll,
    });
  } catch (error) {
    console.error("Error creating payroll:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/hr/payroll/:id
 * Get payroll details
 */
router.get("/:id", viewAnyHRPayroll, async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const { id } = req.params;

    const payroll = await payrollService.getPayroll(tenantId, id);

    if (!payroll) {
      return res.status(404).json({ error: "Payroll not found" });
    }

    res.json(payroll);
  } catch (error) {
    console.error("Error fetching payroll:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/hr/payroll
 * Get payrolls for a period (with optional branch filter)
 */
router.get("/", viewAnyHRPayroll, async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const { branchId } = req.query;
    const period = req.query.period || new Date().toISOString().slice(0, 7);

    const { summary, payrolls } =
      await payrollService.getPayrollSummary(
        tenantId,
        period,
        branchId
      );

    res.json({
      summary,
      payrolls,
    });
  } catch (error) {
    console.error("Error fetching payroll summary:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/hr/payroll/:id/approve
 * Approve payroll (change status from draft to approved)
 */
router.post("/:id/approve", requireAnyPermission(["canApproveHRPayroll", 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']), async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const userId = userIdFromRequest(req);
    const { id } = req.params;

    const result = await payrollService.approvePayroll({
      tenantId,
      payrollId: id,
      userId,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json({
      success: true,
      payroll: result.payroll,
    });
  } catch (error) {
    console.error("Error approving payroll:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/hr/payroll/:id/post
 * Post payroll to accounting
 * Creates journal entries and processes advance recoveries
 */
router.post("/:id/post", requireAnyPermission(["canPostHRPayroll", 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']), async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const userId = userIdFromRequest(req);
    const { id } = req.params;

    const result = await payrollService.postPayroll({
      tenantId,
      payrollId: id,
      userId,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json({
      success: true,
      payroll: result.payroll,
      journalEntry: result.journalEntry,
    });
  } catch (error) {
    console.error("Error posting payroll:", error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/hr/payroll/:id/pay
 * Record salary payment
 */
router.post("/:id/pay", loadUserPermissions, requireAnyPermission(["canPayHRPayroll", 'canCreateHRPayroll', 'canApproveHRPayroll', 'canPostHRPayroll', 'canPayHRPayroll', 'canEditHRPayrollSettings', 'canRecordHROpeningBalance']), async (req, res) => {
  try {
    const tenantId = tenantIdFromRequest(req);
    const userId = userIdFromRequest(req);
    const { id } = req.params;
    const { amount, paymentAccountId, paymentMethod, referenceNo } = req.body;

    if (!amount || amount <= 0 || !paymentAccountId) {
      return res.status(400).json({
        error:
          "Missing required fields: amount (positive), paymentAccountId",
      });
    }
    const paymentAccount = await prisma.account.findFirst({
      where: { id: paymentAccountId, tenantId, isActive: true },
      select: { id: true, name: true, type: true, subType: true, description: true },
    });
    if (!paymentAccount) {
      return res.status(400).json({ error: "Select an active transaction account for this salary payment." });
    }

    const cashAccountId = linkedCashAccountId(paymentAccount);
    const cashAccount = cashAccountId
      ? await prisma.cashAccount.findFirst({
          where: { id: cashAccountId, tenantId, isActive: true },
          select: { id: true, name: true, type: true },
        })
      : null;
    if (!cashAccount) {
      return res.status(400).json({ error: "Selected salary payment account is not linked to an active transaction account." });
    }

    if (!canUseTransactionAccountForPayment(req, cashAccount, paymentMethod || cashAccount.type || "cash")) {
      return res.status(403).json({ error: "You do not have permission to use this payment account", code: "NO_PAYMENT_METHOD_PERMISSION" });
    }
    const result = await payrollService.paySalary({
      tenantId,
      payrollId: id,
      amount,
      paymentAccountId,
      paymentMethod: paymentMethod || "cash",
      referenceNo,
      userId,
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json({
      success: true,
      payment: result.payment,
      payroll: result.payroll,
      journalEntry: result.journalEntry,
    });
  } catch (error) {
    console.error("Error paying salary:", error);
    res.status(error.statusCode || error.status || 500).json({ error: error.message });
  }
});

export default router;
