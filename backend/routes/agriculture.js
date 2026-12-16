import { Router } from "express";
import prisma from "../src/db.js";
import { authenticateToken, requirePermission } from "../middleware/auth.js";
import { requireFeature, requireAnyFeature } from "../middleware/featureCheck.js";
import { syncLinkedTransactionAccountBalance } from "../src/utils/accountingSync.js";

const router = Router();
const t = (req) => req.user.tenantId || req.user.tenant_id;

// ===== FIELDS =====
router.get("/fields", authenticateToken, requirePermission("canViewAgriculture"), requireFeature("agriculture.fields"), async (req, res) => {
  try {
    const fields = await prisma.farmField.findMany({ where: { tenantId: t(req) }, include: { harvests: true, fieldExpenses: true }, orderBy: { name: "asc" } });
    res.json(fields);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/fields", authenticateToken, requirePermission("canCreateAgriculture"), requireFeature("agriculture.fields"), async (req, res) => {
  try {
    const { name, areaSize, areaUnit, cropType, branchId, notes } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Field name is required' });
    const field = await prisma.farmField.create({ data: { name, areaSize, areaUnit: areaUnit || "acre", cropType, branchId, notes, tenantId: t(req) } });
    res.status(201).json(field);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put("/fields/:id", authenticateToken, requirePermission("canEditAgriculture"), requireFeature("agriculture.fields"), async (req, res) => {
  try {
    const { name, areaSize, areaUnit, cropType, status, notes } = req.body;
    const field = await prisma.farmField.update({ where: { id: req.params.id }, data: { name, areaSize, areaUnit, cropType, status, notes } });
    res.json(field);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete("/fields/:id", authenticateToken, requirePermission("canDeleteAgriculture"), requireFeature("agriculture.fields"), async (req, res) => {
  try {
    await prisma.farmField.delete({ where: { id: req.params.id } });
    res.json({ message: "Field deleted" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== LIVESTOCK =====
router.get("/livestock", authenticateToken, requirePermission("canViewAgriculture"), requireFeature("agriculture.livestock"), async (req, res) => {
  try {
    const livestock = await prisma.livestock.findMany({ where: { tenantId: t(req) }, include: { harvests: true }, orderBy: { name: "asc" } });
    res.json(livestock);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/livestock", authenticateToken, requirePermission("canCreateAgriculture"), requireFeature("agriculture.livestock"), async (req, res) => {
  try {
    const { name, type, breed, count, branchId, notes } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Livestock name is required' });
    if (count === undefined || count < 1) return res.status(400).json({ error: 'Count must be at least 1' });
    const livestock = await prisma.livestock.create({ data: { name, type, breed, count, branchId, notes, tenantId: t(req) } });
    res.status(201).json(livestock);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put("/livestock/:id", authenticateToken, requirePermission("canEditAgriculture"), requireFeature("agriculture.livestock"), async (req, res) => {
  try {
    const { name, type, breed, count, notes } = req.body;
    const livestock = await prisma.livestock.update({ where: { id: req.params.id }, data: { name, type, breed, count, notes } });
    res.json(livestock);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete("/livestock/:id", authenticateToken, requirePermission("canDeleteAgriculture"), requireFeature("agriculture.livestock"), async (req, res) => {
  try {
    await prisma.livestock.delete({ where: { id: req.params.id } });
    res.json({ message: "Livestock deleted" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== HARVESTS =====
router.get("/harvests", authenticateToken, requirePermission("canViewAgriculture"), requireFeature("agriculture.harvests"), async (req, res) => {
  try {
    const harvests = await prisma.harvest.findMany({ where: { tenantId: t(req) }, include: { field: true, livestock: true, product: true }, orderBy: { harvestDate: "desc" } });
    res.json(harvests);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/harvests", authenticateToken, requirePermission("canCreateAgriculture"), requireFeature("agriculture.harvests"), async (req, res) => {
  try {
    const { fieldId, livestockId, type, productName, productId, quantity, unit, quality, harvestDate, branchId, notes } = req.body;
    if (!productName?.trim()) return res.status(400).json({ error: 'Product name is required' });
    if (!quantity || quantity < 1) return res.status(400).json({ error: 'Quantity must be at least 1' });
    const harvest = await prisma.harvest.create({ data: { fieldId, livestockId, type, productName, productId, quantity, unit: unit || "kg", quality, harvestDate: harvestDate ? new Date(harvestDate) : undefined, branchId, notes, tenantId: t(req) } });
    // If linked to inventory product, increase stock
    if (productId) {
      await prisma.product.update({ where: { id: productId }, data: { quantity: { increment: quantity } } });
    }
    res.status(201).json(harvest);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== FARM EXPENSES =====
router.get("/expenses", authenticateToken, requirePermission("canViewAgriculture"), requireFeature("agriculture.expenses"), async (req, res) => {
  try {
    const expenses = await prisma.farmExpense.findMany({ where: { tenantId: t(req) }, include: { field: true, livestock: true, cashAccount: { select: { id: true, name: true, type: true } } }, orderBy: { date: "desc" } });
    res.json(expenses);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/expenses", authenticateToken, requirePermission("canCreateAgriculture"), requireFeature("agriculture.expenses"), async (req, res) => {
  try {
    const { fieldId, livestockId, category, description, amount, date, branchId, paymentMethod, cashAccountId } = req.body;
    if (!description?.trim()) return res.status(400).json({ error: 'Description is required' });
    if (!amount || amount <= 0) return res.status(400).json({ error: 'Amount must be greater than 0' });
    const tenantId = t(req);
    let resolvedCashAccountId = String(cashAccountId || '').trim() || null;
    if (!resolvedCashAccountId) {
      const userRec = await prisma.user.findUnique({ where: { id: req.user.id }, select: { cashAccountId: true } });
      resolvedCashAccountId = userRec?.cashAccountId || null;
    }
    const expense = await prisma.$transaction(async (tx) => {
      const created = await tx.farmExpense.create({ data: { fieldId, livestockId, category, description, amount, date: date ? new Date(date) : undefined, branchId, paymentMethod: paymentMethod || null, cashAccountId: resolvedCashAccountId, tenantId } });
      if (resolvedCashAccountId) {
        const cashAccount = await tx.cashAccount.findFirst({ where: { id: resolvedCashAccountId, tenantId, isActive: true } });
        if (!cashAccount) throw Object.assign(new Error('Select an active transaction account belonging to this business.'), { statusCode: 400 });
        const updatedAccount = await tx.cashAccount.update({ where: { id: cashAccount.id }, data: { balance: { decrement: Number(amount) } } });
        await tx.cashTransaction.create({
          data: {
            tenantId,
            accountId: updatedAccount.id,
            type: 'expense',
            amount: Number(amount),
            balanceAfter: updatedAccount.balance,
            reference: created.id,
            description: `Farm expense - ${description}`,
            userId: req.user.id,
          },
        });
        await syncLinkedTransactionAccountBalance(tx, tenantId, updatedAccount.id);
      }
      return created;
    });
    res.status(201).json(expense);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== REPORTS =====
router.get("/reports", authenticateToken, requirePermission("canViewAgriculture"), requireAnyFeature(["agriculture.fields", "agriculture.livestock", "agriculture.harvests", "agriculture.expenses"]), async (req, res) => {
  try {
    const tenantId = t(req);
    const [fields, livestock, harvests, expenses] = await Promise.all([
      prisma.farmField.findMany({ where: { tenantId }, select: { name: true, areaSize: true, areaUnit: true, cropType: true, status: true } }),
      prisma.livestock.findMany({ where: { tenantId }, select: { name: true, type: true, breed: true, count: true } }),
      prisma.harvest.findMany({ where: { tenantId }, select: { type: true, productName: true, quantity: true, unit: true, quality: true, harvestDate: true }, orderBy: { harvestDate: "desc" } }),
      prisma.farmExpense.findMany({ where: { tenantId }, select: { category: true, description: true, amount: true, date: true }, orderBy: { date: "desc" } }),
    ]);

    const groupSum = (rows, keyFn, qtyFn = () => 0, amountFn = () => 0) => {
      const map = new Map();
      for (const row of rows) {
        const key = keyFn(row);
        const entry = map.get(key) || { count: 0, quantity: 0, amount: 0 };
        entry.count += 1;
        entry.quantity += qtyFn(row) || 0;
        entry.amount += amountFn(row) || 0;
        map.set(key, entry);
      }
      return [...map.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.amount - a.amount || b.quantity - a.quantity || a.key.localeCompare(b.key));
    };

    const areaByUnit = new Map();
    for (const f of fields) {
      const unit = f.areaUnit || 'acre';
      areaByUnit.set(unit, (areaByUnit.get(unit) || 0) + (Number(f.areaSize) || 0));
    }

    const livestockHeads = livestock.reduce((sum, l) => sum + (Number(l.count) || 0), 0);
    const totalExpenses = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const qtyByUnit = new Map();
    for (const h of harvests) qtyByUnit.set(h.unit || 'kg', (qtyByUnit.get(h.unit || 'kg') || 0) + (Number(h.quantity) || 0));

    res.json({
      summary: {
        activeFields: fields.filter(f => (f.status || 'active') === 'active').length,
        totalFields: fields.length,
        totalArea: [...areaByUnit.entries()].map(([unit, size]) => ({ unit, size })),
        livestockHeads,
        livestockGroups: livestock.length,
        harvestCount: harvests.length,
        harvestQuantity: [...qtyByUnit.entries()].map(([unit, quantity]) => ({ unit, quantity })),
        totalExpenses,
        expenseCount: expenses.length,
      },
      fieldsByCrop: groupSum(fields.filter(f => f.cropType), f => f.cropType),
      livestockByType: groupSum(livestock, l => l.type || 'other', l => Number(l.count) || 0),
      harvestsByType: groupSum(harvests, h => `${h.type || 'crop'}${h.unit ? ` (${h.unit})` : ''}`, h => Number(h.quantity) || 0),
      harvestsByMonth: groupSum(harvests, h => (h.harvestDate ? new Date(h.harvestDate).toISOString().slice(0, 7) : 'unknown'), h => Number(h.quantity) || 0),
      expensesByCategory: groupSum(expenses, e => e.category || 'other', () => 0, e => Number(e.amount) || 0),
      expensesByMonth: groupSum(expenses, e => (e.date ? new Date(e.date).toISOString().slice(0, 7) : 'unknown'), () => 0, e => Number(e.amount) || 0),
      recentHarvests: harvests.slice(0, 15).map(h => ({
        date: h.harvestDate, product: h.productName || '—', type: h.type, quantity: h.quantity, unit: h.unit, quality: h.quality || '—',
      })),
      recentExpenses: expenses.slice(0, 15).map(e => ({
        date: e.date, category: e.category || 'other', description: e.description, amount: Number(e.amount) || 0,
      })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
