import { Router } from "express";
import prisma from "../db.js";
import { authenticateToken, requirePermission } from "../../middleware/auth.js";
import { tenantIdFromUser } from "../utils/branchAccess.js";
import { loadActivePromotions } from "../utils/promotionEngine.js";

const router = Router();

const PROMO_TYPES = new Set(["percent_off", "price_override", "bulk_price"]);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function tenantId(req, res) {
  const id = tenantIdFromUser(req.user);
  if (!id) { res.status(403).json({ error: "Tenant access required" }); return null; }
  return id;
}

function parsePromoBody(body) {
  const errors = [];
  const data = {};

  if (body.name !== undefined) {
    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) errors.push("Promotion name is required");
    data.name = name;
  }
  if (body.description !== undefined) data.description = String(body.description || "").trim().slice(0, 500) || null;
  if (body.productId !== undefined) data.productId = body.productId || null;
  if (body.promoUnit !== undefined) data.promoUnit = String(body.promoUnit || "").trim().slice(0, 60) || null;
  if (body.promoType !== undefined) {
    const type = String(body.promoType || "");
    if (!PROMO_TYPES.has(type)) errors.push("promoType must be percent_off, price_override or bulk_price");
    data.promoType = type;
  }
  if (body.discountPercent !== undefined) {
    const v = Number(body.discountPercent);
    if (!Number.isFinite(v) || v <= 0 || v > 100) errors.push("discountPercent must be between 0 and 100");
    data.discountPercent = v;
  }
  if (body.promoPrice !== undefined) {
    const v = Number(body.promoPrice);
    if (!Number.isFinite(v) || v < 0) errors.push("promoPrice must be zero or more");
    data.promoPrice = v;
  }
  if (body.bundleSize !== undefined) {
    const v = Number(body.bundleSize);
    if (!Number.isInteger(v) || v < 1) errors.push("bundleSize must be a whole number of at least 1");
    data.bundleSize = v;
  }
  if (body.bundlePrice !== undefined) {
    const v = Number(body.bundlePrice);
    if (!Number.isFinite(v) || v < 0) errors.push("bundlePrice must be zero or more");
    data.bundlePrice = v;
  }
  if (body.minQuantity !== undefined) {
    const v = Number(body.minQuantity);
    if (!Number.isInteger(v) || v < 1) errors.push("minQuantity must be a whole number of at least 1");
    data.minQuantity = v;
  }
  if (body.startTime !== undefined) {
    const v = String(body.startTime || "").trim();
    if (v && !TIME_RE.test(v)) errors.push("startTime must be HH:MM");
    data.startTime = v || null;
  }
  if (body.endTime !== undefined) {
    const v = String(body.endTime || "").trim();
    if (v && !TIME_RE.test(v)) errors.push("endTime must be HH:MM");
    data.endTime = v || null;
  }
  if (body.daysOfWeek !== undefined) {
    const v = String(body.daysOfWeek || "").trim();
    if (v) {
      const days = v.split(",").map((d) => d.trim());
      if (days.some((d) => !/^\d$/.test(d) || Number(d) > 6)) errors.push("daysOfWeek must be comma-separated digits 0-6");
    }
    data.daysOfWeek = v || null;
  }
  if (body.startDate !== undefined) data.startDate = body.startDate ? new Date(body.startDate) : null;
  if (body.endDate !== undefined) data.endDate = body.endDate ? new Date(body.endDate) : null;
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);

  return { data, errors };
}

function validateForType(data, isCreate) {
  const errors = [];
  const type = data.promoType;
  if (isCreate && !type) errors.push("promoType is required");
  if (type === "percent_off" && !(Number(data.discountPercent) > 0)) errors.push("percent_off needs a discountPercent above 0");
  if (type === "price_override" && data.promoPrice === undefined && isCreate) errors.push("price_override needs a promoPrice");
  if (type === "bulk_price") {
    if (isCreate && !(Number(data.bundleSize) >= 1)) errors.push("bulk_price needs a bundleSize of at least 1");
    if (isCreate && data.bundlePrice === undefined) errors.push("bulk_price needs a bundlePrice");
  }
  if ((data.startTime && !data.endTime) || (!data.startTime && data.endTime)) errors.push("Provide both startTime and endTime, or neither");
  return errors;
}

const includeProduct = { product: { select: { id: true, name: true, price: true } } };

const normUnit = (v) => String(v || '').trim().toLowerCase();

async function promoUnitError(tenantIdValue, productId, promoUnit) {
  if (!promoUnit || !productId) return null;
  const product = await prisma.product.findFirst({
    where: { id: productId, tenantId: tenantIdValue },
    select: { baseUnit: true, contentsUnit: true, units: { select: { unitName: true } } },
  });
  if (!product) return "Product not found for this business";
  const known = [product.baseUnit, product.contentsUnit, ...(product.units || []).map((u) => u.unitName)]
    .filter(Boolean).map(normUnit);
  if (!known.includes(normUnit(promoUnit))) {
    return `"${promoUnit}" is not a unit of this product. Use one of: ${[...new Set([product.baseUnit, product.contentsUnit, ...(product.units || []).map((u) => u.unitName)].filter(Boolean))].join(', ')}`;
  }
  return null;
}

// Management list — settings permission, any business type.
router.get("/", authenticateToken, requirePermission("canViewSettings"), async (req, res) => {
  try {
    const id = tenantId(req, res); if (!id) return;
    const promotions = await prisma.promotion.findMany({
      where: { tenantId: id },
      include: includeProduct,
      orderBy: { createdAt: "desc" },
    });
    res.json({ promotions });
  } catch (err) {
    console.error("List promotions error:", err);
    res.status(500).json({ error: "Failed to load promotions" });
  }
});

// Active promotions for POS preview — any signed-in staff member.
router.get("/active", authenticateToken, async (req, res) => {
  try {
    const id = tenantId(req, res); if (!id) return;
    const tenant = await prisma.tenant.findUnique({ where: { id }, select: { timezone: true } });
    const promotions = await loadActivePromotions(prisma, id, req.user?.branchId || null, tenant?.timezone);
    res.json({ promotions });
  } catch (err) {
    console.error("Active promotions error:", err);
    res.status(500).json({ error: "Failed to load promotions" });
  }
});

router.post("/", authenticateToken, requirePermission("canEditSettings"), async (req, res) => {
  try {
    const id = tenantId(req, res); if (!id) return;
    const { data, errors } = parsePromoBody(req.body);
    errors.push(...validateForType(data, true));
    if (errors.length) return res.status(400).json({ error: errors[0] });

    if (data.productId) {
      const product = await prisma.product.findFirst({ where: { id: data.productId, tenantId: id }, select: { id: true } });
      if (!product) return res.status(400).json({ error: "Product not found for this business" });
    }
    const unitError = await promoUnitError(id, data.productId, data.promoUnit);
    if (unitError) return res.status(400).json({ error: unitError });

    const promotion = await prisma.promotion.create({
      data: { tenantId: id, ...data, name: data.name },
      include: includeProduct,
    });
    res.status(201).json({ promotion });
  } catch (err) {
    console.error("Create promotion error:", err);
    res.status(500).json({ error: "Failed to create promotion" });
  }
});

router.put("/:id", authenticateToken, requirePermission("canEditSettings"), async (req, res) => {
  try {
    const id = tenantId(req, res); if (!id) return;
    const existing = await prisma.promotion.findFirst({ where: { id: req.params.id, tenantId: id } });
    if (!existing) return res.status(404).json({ error: "Promotion not found" });

    const { data, errors } = parsePromoBody(req.body);
    errors.push(...validateForType({ ...existing, ...data }, false));
    if (errors.length) return res.status(400).json({ error: errors[0] });

    if (data.productId) {
      const product = await prisma.product.findFirst({ where: { id: data.productId, tenantId: id }, select: { id: true } });
      if (!product) return res.status(400).json({ error: "Product not found for this business" });
    }
    const effectiveProductId = data.productId !== undefined ? data.productId : existing.productId;
    const effectivePromoUnit = data.promoUnit !== undefined ? data.promoUnit : existing.promoUnit;
    const unitError = await promoUnitError(id, effectiveProductId, effectivePromoUnit);
    if (unitError) return res.status(400).json({ error: unitError });

    const promotion = await prisma.promotion.update({
      where: { id: existing.id },
      data,
      include: includeProduct,
    });
    res.json({ promotion });
  } catch (err) {
    console.error("Update promotion error:", err);
    res.status(500).json({ error: "Failed to update promotion" });
  }
});

router.delete("/:id", authenticateToken, requirePermission("canEditSettings"), async (req, res) => {
  try {
    const id = tenantId(req, res); if (!id) return;
    const existing = await prisma.promotion.findFirst({ where: { id: req.params.id, tenantId: id } });
    if (!existing) return res.status(404).json({ error: "Promotion not found" });
    await prisma.promotion.delete({ where: { id: existing.id } });
    res.json({ message: "Promotion deleted" });
  } catch (err) {
    console.error("Delete promotion error:", err);
    res.status(500).json({ error: "Failed to delete promotion" });
  }
});

export default router;
