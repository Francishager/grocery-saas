import { Router } from "express";
import multer from 'multer';
import { moveToTrash, assertOutsideTrash } from '../services/trashService.js';
import { createHash, randomInt } from "node:crypto";
import prisma from "../db.js";
import { authenticateToken, requirePermission, requireAnyPermission, requireFeature, blockPlatformStaffFromTenantData } from "../../middleware/auth.js";
import { getTenantFeatures, hasFeatureAccess } from '../../middleware/featureCheck.js';
import { attachProductServiceLinks, saveProductServiceLinks } from '../services/saleServiceJobs.js';
import {
  handleBranchError,
  resolveBranchScope,
  salesUserWhere,
  scopedWhere,
  tenantIdFromUser,
} from "../utils/branchAccess.js";
import { checkUsageLimit } from "../utils/usageLimits.js";
import { ensureTenantCategoryCatalog } from "../utils/categoryDefaults.js";
import { categoryNameKey, categorySlug } from "../utils/categoryCatalog.js";
import { deleteCloudinaryAsset, safeCloudinaryId, uploadBufferToCloudinary } from '../utils/cloudinaryUpload.js';
import { canUploadRentalItemImage } from '../utils/rentalImageAccess.js';
import { isValidStockQuantity } from '../utils/stockQuantity.js';
import { businessDayKey, businessTradingDateRange, normalizeTradingHours } from '../utils/tradingHours.js';

const router = Router();
const rentalImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
    ? callback(null, true)
    : callback(new Error('UNSUPPORTED_RENTAL_IMAGE')),
});

function parseRentalImage(req, res, next) {
  rentalImageUpload.single('image')(req, res, error => {
    if (!error) return next();
    const message = error.code === 'LIMIT_FILE_SIZE' ? 'Rental item images must be 2 MB or smaller.'
      : error.message === 'UNSUPPORTED_RENTAL_IMAGE' ? 'Choose a JPEG, PNG, or WebP image.'
        : 'The rental item image could not be accepted.';
    res.status(400).json({ error: message });
  });
}

function isSupportedRentalImage(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

async function hasRentalFeature(tenantId) {
  return hasFeatureAccess(await getTenantFeatures(tenantId), 'rentals');
}

// Check the correct permission based on itemType in the request body
const ITEM_TYPE_FEATURES = { product: 'inventory.products', service: 'inventory.services', rental: 'rentals' };
function requireItemTypePermission(action) {
  const permMap = {
    create: { product: 'canCreateProduct', service: 'canCreateService', rental: 'canCreateRental' },
    edit:   { product: 'canEditProduct',   service: 'canEditService',   rental: 'canEditRental' },
    delete: { product: 'canDeleteProduct', service: 'canDeleteService', rental: 'canDeleteRental' },
  };
  return (req, res, next) => {
    const itemType = req.body?.itemType || 'product';
    const perm = permMap[action]?.[itemType] || permMap[action]?.product;
    if (!perm) return res.status(403).json({ error: 'Permission denied' });
    // Reuse requirePermission logic
    const userPerms = req.user?.permissions || [];
    if (!userPerms.includes(perm) && !userPerms.includes('*')) {
      return res.status(403).json({ error: `Permission denied: ${perm} required` });
    }
    const feature = ITEM_TYPE_FEATURES[itemType];
    if (feature) return requireFeature(feature)(req, res, next);
    next();
  };
}

// Drop catalog fields whose inventory feature is not enabled for the tenant,
// so toggling a plan feature off also blocks writes through the API.
async function stripDisabledItemFields(tenantId, data) {
  const features = await getTenantFeatures(tenantId);
  const enabled = (name) => hasFeatureAccess(features, name);
  if (!enabled('inventory.size_field')) delete data.size;
  if (!enabled('inventory.brand_field')) delete data.brand;
  if (!enabled('inventory.design_field')) delete data.design;
  if (!(enabled('inventory.batch_numbers') || enabled('inventory.batch_number_field'))) delete data.batchNumber;
  if (!(enabled('inventory.expiry_tracking') || enabled('inventory.expiry_date_field'))) delete data.expiryDate;
}

const slugify = (value = "") =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

const normalizeProductName = (value = "") => String(value).trim().replace(/\s+/g, " ");
const normalizeUnitLabel = (value = "") => String(value).trim().toLocaleLowerCase().replace(/\s+/g, " ").replace(/s$/, "");
const packagedBaseUnits = new Set(["box", "carton", "dose", "packet", "pack", "case", "crate"]);
const hospitalityBusinessTypes = new Set(["restaurant", "bar", "restaurant_bar", "cafe", "coffee_shop", "fast_food", "hotel_restaurant", "bakery"]);
const requiresPackageContents = (value) => packagedBaseUnits.has(normalizeUnitLabel(value));
const normalizeProductAttribute = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return String(value).normalize("NFKC").trim().replace(/\s+/g, " ") || null;
};
async function generateUniqueBarcode(tenantId, branchId, excludeProductId) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const payload = `20${Array.from({ length: 10 }, () => randomInt(10)).join("")}`;
    const weightedSum = [...payload].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
    const barcode = `${payload}${(10 - (weightedSum % 10)) % 10}`;
    const existing = await prisma.product.findFirst({
      where: { tenantId, branchId, barcode, isActive: true, ...(excludeProductId ? { id: { not: excludeProductId } } : {}) },
      select: { id: true },
    });
    if (!existing) return barcode;
  }
  throw new Error("Unable to generate a unique barcode. Please try again.");
}

const movementTypes = {
  stockIn: new Set(["PURCHASE", "SUPPLIER_PURCHASE", "TRANSFER_IN", "STOCK_IN", "ADJUSTMENT_IN", "PRODUCTION_IN"]),
  sold: new Set(["SALE", "RECEIVABLE_SALE"]),
  otherOut: new Set(["TRANSFER_OUT", "STOCK_OUT", "ADJUSTMENT_OUT", "PRODUCTION_OUT", "DAMAGE", "EXPIRY", "RENTAL_OUT"]),
  returns: new Set(["SALE_RETURN", "RENTAL_RETURN"]),
};
const inventorySaleReturnStatuses = ["completed", "stock_adjusted"];

// Resolves the movement-report window in the tenant's timezone and trading
// hours, so "today"/custom dates mean business days (e.g. a 07:00-07:00 bar
// day), not server-local calendar days.
async function inventoryDateRange(req, tenantId) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { timezone: true, tradingHours: true },
  });
  const timeZone = tenant?.timezone || 'Africa/Kampala';
  const tradingHours = normalizeTradingHours(tenant?.tradingHours);
  const key = (value) => (value ? String(value).slice(0, 10) : null);
  const fromKey = key(req.query.from) || key(req.query.date) || businessDayKey(new Date(), tradingHours, timeZone);
  const toKey = key(req.query.to) || fromKey;
  const range = businessTradingDateRange(fromKey, toKey, timeZone, tradingHours);
  const start = range.from || new Date();
  const end = range.toExclusive ? new Date(range.toExclusive.getTime() - 1) : new Date(start);
  return { start, end };
}

function userDisplayName(user) {
  return [user?.fname, user?.lname].filter(Boolean).join(" ").trim() || user?.email || "Unknown";
}

function itemBaseQuantity(item) {
  const quantity = Number(item?.quantity || 0);
  const conversionFactor = Number(item?.conversionFactor || 1);
  return quantity * (Number.isFinite(conversionFactor) && conversionFactor > 0 ? conversionFactor : 1);
}

function createMovementBucket() {
  return {
    period: { stockIn: 0, soldToday: 0, posSold: 0, receivableSold: 0, otherStockOut: 0, returns: 0 },
    afterNet: 0,
    stockInDetails: [],
    soldDetails: [],
    otherStockOutDetails: [],
    returnDetails: [],
  };
}

function addInventoryMovement(buckets, productId, movement) {
  if (!productId || !buckets.has(productId)) return;
  const bucket = buckets.get(productId);
  const qty = Number(movement.quantity || 0);
  if (!Number.isFinite(qty) || qty <= 0) return;
  const direction = movement.direction === "IN" ? 1 : -1;

  if (movement.period === "after") {
    bucket.afterNet += direction * qty;
    return;
  }

  if (movementTypes.sold.has(movement.type)) {
    bucket.period.soldToday += qty;
    if (movement.type === "RECEIVABLE_SALE") bucket.period.receivableSold += qty;
    else bucket.period.posSold += qty;
    bucket.soldDetails.push(movement.detail);
    return;
  }

  if (movementTypes.returns.has(movement.type)) {
    bucket.period.returns += qty;
    bucket.returnDetails.push(movement.detail);
    return;
  }

  if (movementTypes.stockIn.has(movement.type)) {
    bucket.period.stockIn += qty;
    bucket.stockInDetails.push(movement.detail);
    return;
  }

  if (movementTypes.otherOut.has(movement.type)) {
    bucket.period.otherStockOut += qty;
    bucket.otherStockOutDetails.push(movement.detail);
  }
}

function auditLogStockMovement(log) {
  const beforeQty = Number(log.changes?.before?.quantity);
  const afterQty = Number(log.changes?.after?.quantity);
  if (!Number.isFinite(beforeQty) || !Number.isFinite(afterQty) || beforeQty === afterQty) return null;

  const stockMovement = log.changes?.stockMovement || {};
  const movementType = String(stockMovement.type || log.changes?.movementType || "").toLowerCase();
  const qty = Math.abs(afterQty - beforeQty);
  const isIn = afterQty > beforeQty;
  const type = movementType === "stock_in" ? "STOCK_IN" : movementType === "stock_out" ? "STOCK_OUT" : isIn ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT";
  const label = movementType === "stock_in" ? "Stock In" : movementType === "stock_out" ? "Stock Out" : isIn ? "Adjustment In" : "Adjustment Out";

  return {
    type,
    direction: isIn ? "IN" : "OUT",
    quantity: qty,
    detail: {
      time: log.createdAt,
      type: label,
      reference: log.id.slice(-8),
      referenceId: log.id,
      quantity: Number(stockMovement.enteredQuantity ?? qty),
      baseQuantity: qty,
      conversionFactor: Number(stockMovement.conversionFactor || 1),
      unit: stockMovement.unitName || null,
      reason: stockMovement.reason || log.changes?.reason || (movementType === "stock_in" ? "Restock" : "Manual stock adjustment"),
      staff: log.userEmail || "Unknown",
    },
  };
}

async function buildInventoryMovementSummary(scope, products, range, req) {
  const productIds = products.map((product) => product.id).filter(Boolean);
  const buckets = new Map(productIds.map((id) => [id, createMovementBucket()]));
  if (!productIds.length) {
    return {
      byProductId: buckets,
      summary: { productsSold: 0, unitsSold: 0, receivableUnitsSold: 0, stockReceived: 0, otherStockOut: 0, returns: 0, lowStockProducts: 0, outOfStockProducts: 0 },
    };
  }

  const dateWhere = { gte: range.start, lte: range.end };
  const afterWhere = { gt: range.end };
  const productWhere = { productId: { in: productIds } };
  const visibleSaleUserWhere = salesUserWhere(req);
  const productSelect = { id: true, name: true, sku: true };
  const userSelect = { id: true, fname: true, lname: true, email: true };

  const [
    saleItems,
    receivableItems,
    purchaseItems,
    supplierPurchaseItems,
    saleReturnItems,
    transferItems,
    productionOrders,
    productionWaste,
    adjustmentLogs,
    afterSaleItems,
    afterReceivableItems,
    afterPurchaseItems,
    afterSupplierPurchaseItems,
    afterSaleReturnItems,
    afterProductionOrders,
    afterProductionWaste,
    afterAdjustmentLogs,
  ] = await Promise.all([
    prisma.saleItem.findMany({
      where: { ...productWhere, sale: scopedWhere(scope, { createdAt: dateWhere, status: "completed", ...visibleSaleUserWhere }) },
      include: {
        sale: {
          select: {
            id: true,
            receiptNo: true,
            createdAt: true,
            paymentMethod: true,
            customerName: true,
            total: true,
            amountPaid: true,
            changeGiven: true,
            user: { select: userSelect },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.saleRecordItem.findMany({
      where: { ...productWhere, sale: scopedWhere(scope, { createdAt: dateWhere, status: "completed", ...visibleSaleUserWhere }) },
      include: {
        sale: {
          select: {
            id: true,
            receiptNo: true,
            createdAt: true,
            paymentMethod: true,
            paymentStatus: true,
            total: true,
            amountPaid: true,
            balance: true,
            customer: { select: { id: true, name: true, phone: true, balance: true, creditLimit: true } },
            User: { select: userSelect },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.purchaseItem.findMany({
      where: { ...productWhere, purchase: scopedWhere(scope, { createdAt: dateWhere }) },
      include: {
        purchase: {
          select: {
            id: true,
            refNo: true,
            createdAt: true,
            supplier: true,
            paymentMethod: true,
            total: true,
            user: { select: userSelect },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.supplierPurchaseItem.findMany({
      where: { ...productWhere, purchase: scopedWhere(scope, { createdAt: dateWhere }) },
      include: {
        purchase: {
          select: {
            id: true,
            refNo: true,
            createdAt: true,
            total: true,
            amountPaid: true,
            balance: true,
            paymentStatus: true,
            supplier: { select: { id: true, name: true, phone: true, balance: true } },
            User: { select: userSelect },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.saleReturnItem.findMany({
      where: { ...productWhere, return: scopedWhere(scope, { createdAt: dateWhere, status: { in: inventorySaleReturnStatuses } }) },
      include: {
        return: {
          select: {
            id: true,
            returnNo: true,
            createdAt: true,
            reason: true,
            refundMethod: true,
            total: true,
            customer: { select: { id: true, name: true, phone: true, balance: true, creditLimit: true } },
            user: { select: userSelect },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.stockTransferItem.findMany({
      where: { transfer: { tenantId: scope.tenantId, status: { in: ["in_transit", "received", "cancelled"] }, AND: [
        { OR: [{ createdAt: { gte: range.start } }, { updatedAt: { gte: range.start } }] },
        ...(scope.branchId ? [{ OR: [{ fromBranchId: scope.branchId }, { toBranchId: scope.branchId }] }] : []),
      ] } },
      include: {
        product: { select: { ...productSelect, barcode: true } },
        destinationProduct: { select: { id: true } },
        transfer: { select: { id: true, transferNo: true, createdAt: true, updatedAt: true, status: true, fromBranchId: true, toBranchId: true, user: { select: userSelect } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.productionOrder.findMany({
      where: scopedWhere(scope, { productId: { in: productIds }, status: "completed", updatedAt: dateWhere }),
      select: { id: true, orderNo: true, productId: true, actualQuantity: true, quantity: true, updatedAt: true, user: { select: userSelect } },
      orderBy: { updatedAt: "asc" },
    }),
    prisma.productionWaste.findMany({
      where: { productId: { in: productIds }, tenantId: scope.tenantId, createdAt: dateWhere, ...(scope.branchId ? { productionOrder: { branchId: scope.branchId } } : {}) },
      select: { id: true, productId: true, quantity: true, reason: true, createdAt: true, productionOrder: { select: { orderNo: true, user: { select: userSelect } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { tenantId: scope.tenantId, model: "Product", action: "update", recordId: { in: productIds }, createdAt: dateWhere },
      orderBy: { createdAt: "asc" },
    }),
    prisma.saleItem.findMany({ where: { ...productWhere, sale: scopedWhere(scope, { createdAt: afterWhere, status: "completed" }) }, select: { productId: true, quantity: true, conversionFactor: true } }),
    prisma.saleRecordItem.findMany({ where: { ...productWhere, sale: scopedWhere(scope, { createdAt: afterWhere, status: "completed" }) }, select: { productId: true, quantity: true, conversionFactor: true } }),
    prisma.purchaseItem.findMany({ where: { ...productWhere, purchase: scopedWhere(scope, { createdAt: afterWhere }) }, select: { productId: true, quantity: true } }),
    prisma.supplierPurchaseItem.findMany({ where: { ...productWhere, purchase: scopedWhere(scope, { createdAt: afterWhere }) }, select: { productId: true, quantity: true } }),
    prisma.saleReturnItem.findMany({ where: { ...productWhere, return: scopedWhere(scope, { createdAt: afterWhere, status: { in: inventorySaleReturnStatuses } }) }, select: { productId: true, quantity: true } }),
    prisma.productionOrder.findMany({ where: scopedWhere(scope, { productId: { in: productIds }, status: "completed", updatedAt: afterWhere }), select: { productId: true, actualQuantity: true, quantity: true } }),
    prisma.productionWaste.findMany({ where: { productId: { in: productIds }, tenantId: scope.tenantId, createdAt: afterWhere, ...(scope.branchId ? { productionOrder: { branchId: scope.branchId } } : {}) }, select: { productId: true, quantity: true } }),
    prisma.auditLog.findMany({
      where: { tenantId: scope.tenantId, model: "Product", action: "update", recordId: { in: productIds }, createdAt: afterWhere },
    }),
  ]);

  saleItems.forEach((item) => addInventoryMovement(buckets, item.productId, {
    type: "SALE",
    direction: "OUT",
    quantity: itemBaseQuantity(item),
    detail: {
      time: item.sale?.createdAt,
      type: "Sale",
      reference: item.sale?.receiptNo || item.saleId,
      referenceId: item.saleId,
      quantity: itemBaseQuantity(item),
      unit: item.unitName || "Base",
      customerName: item.sale?.customerName || "Walk-in Customer",
      paymentMethod: item.sale?.paymentMethod,
      lineTotal: Number(item.total || 0),
      unitPrice: Number(item.price || 0),
      saleTotal: Number(item.sale?.total || 0),
      amountPaid: Number(item.sale?.amountPaid || 0),
      changeGiven: Number(item.sale?.changeGiven || 0),
      staff: userDisplayName(item.sale?.user),
    },
  }));

  receivableItems.forEach((item) => addInventoryMovement(buckets, item.productId, {
    type: "RECEIVABLE_SALE",
    direction: "OUT",
    quantity: itemBaseQuantity(item),
    detail: {
      time: item.sale?.createdAt,
      type: "Receivable Sale",
      reference: item.sale?.receiptNo || item.saleId,
      referenceId: item.saleId,
      quantity: itemBaseQuantity(item),
      unit: item.unitName || "Base",
      customerId: item.sale?.customer?.id || null,
      customerName: item.sale?.customer?.name || "Customer",
      customerPhone: item.sale?.customer?.phone || "",
      customerBalance: Number(item.sale?.customer?.balance || 0),
      customerCreditLimit: Number(item.sale?.customer?.creditLimit || 0),
      paymentMethod: item.sale?.paymentMethod,
      lineTotal: Number(item.total || 0),
      unitPrice: Number(item.price || 0),
      saleTotal: Number(item.sale?.total || 0),
      amountPaid: Number(item.sale?.amountPaid || 0),
      balance: Number(item.sale?.balance || 0),
      staff: userDisplayName(item.sale?.User),
      status: item.sale?.paymentStatus,
    },
  }));

  purchaseItems.forEach((item) => addInventoryMovement(buckets, item.productId, {
    type: "PURCHASE",
    direction: "IN",
    quantity: item.quantity,
    detail: {
      time: item.purchase?.createdAt,
      type: "Purchase",
      reference: item.purchase?.refNo || item.purchaseId,
      referenceId: item.purchaseId,
      quantity: item.quantity,
      supplierName: item.purchase?.supplier || "",
      paymentMethod: item.purchase?.paymentMethod,
      lineTotal: Number(item.total || 0),
      unitCost: Number(item.cost || 0),
      purchaseTotal: Number(item.purchase?.total || 0),
      staff: userDisplayName(item.purchase?.user),
    },
  }));

  supplierPurchaseItems.forEach((item) => addInventoryMovement(buckets, item.productId, {
    type: "SUPPLIER_PURCHASE",
    direction: "IN",
    quantity: item.quantity,
    detail: {
      time: item.purchase?.createdAt,
      type: "Supplier Purchase",
      reference: item.purchase?.refNo || item.purchaseId,
      referenceId: item.purchaseId,
      quantity: item.quantity,
      supplierId: item.purchase?.supplier?.id || null,
      supplierName: item.purchase?.supplier?.name || "Supplier",
      supplierPhone: item.purchase?.supplier?.phone || "",
      supplierBalance: Number(item.purchase?.supplier?.balance || 0),
      lineTotal: Number(item.total || 0),
      unitCost: Number(item.cost || 0),
      purchaseTotal: Number(item.purchase?.total || 0),
      amountPaid: Number(item.purchase?.amountPaid || 0),
      balance: Number(item.purchase?.balance || 0),
      staff: userDisplayName(item.purchase?.User),
      status: item.purchase?.paymentStatus,
    },
  }));

  saleReturnItems.forEach((item) => addInventoryMovement(buckets, item.productId, {
    type: "SALE_RETURN",
    direction: "IN",
    quantity: item.quantity,
    detail: {
      time: item.return?.createdAt,
      type: "Sale Return",
      reference: item.return?.returnNo || item.returnId,
      referenceId: item.returnId,
      quantity: item.quantity,
      customerId: item.return?.customer?.id || null,
      customerName: item.return?.customer?.name || "",
      customerPhone: item.return?.customer?.phone || "",
      customerBalance: Number(item.return?.customer?.balance || 0),
      refundMethod: item.return?.refundMethod,
      lineTotal: Number(item.total || 0),
      returnTotal: Number(item.return?.total || 0),
      reason: item.reason || item.return?.reason || "",
      staff: userDisplayName(item.return?.user),
    },
  }));

  transferItems.forEach((item) => {
    const transfer = item.transfer;
    const recordTransfer = (productId, direction, time, reason = item.notes || "") => {
      const date = new Date(time);
      if (date < range.start) return;
      addInventoryMovement(buckets, productId, {
        period: date > range.end ? "after" : "period",
        type: direction === "IN" ? "TRANSFER_IN" : "TRANSFER_OUT",
        direction,
        quantity: item.quantity,
        detail: { time, type: direction === "IN" ? "Transfer In" : "Transfer Out", reference: transfer.transferNo || transfer.id, referenceId: transfer.id, quantity: item.quantity, reason, staff: userDisplayName(transfer.user) },
      });
    };
    recordTransfer(item.productId, "OUT", transfer.createdAt);
    if (transfer.status === "cancelled") {
      recordTransfer(item.productId, "IN", transfer.updatedAt, "Transfer cancelled - stock restored");
    } else if (transfer.status === "received") {
      // Legacy transfers store only the source ID; receiving creates a branch-local product.
      if (item.destinationProductId) {
        recordTransfer(item.destinationProductId, "IN", transfer.updatedAt);
      } else {
        const candidates = products.filter((product) => product.branchId === transfer.toBranchId && (
          (item.product?.sku && product.sku === item.product.sku) ||
          (item.product?.barcode && product.barcode === item.product.barcode)
        ));
        if (candidates.length === 1) recordTransfer(candidates[0].id, "IN", transfer.updatedAt);
      }
    }
  });

  productionOrders.forEach((order) => addInventoryMovement(buckets, order.productId, {
    type: "PRODUCTION_IN",
    direction: "IN",
    quantity: Math.ceil(Number(order.actualQuantity || order.quantity || 0)),
    detail: { time: order.updatedAt, type: "Production In", reference: order.orderNo, referenceId: order.id, quantity: Math.ceil(Number(order.actualQuantity || order.quantity || 0)), staff: userDisplayName(order.user) },
  }));

  productionWaste.forEach((waste) => addInventoryMovement(buckets, waste.productId, {
    type: "PRODUCTION_OUT",
    direction: "OUT",
    quantity: waste.quantity,
    detail: { time: waste.createdAt, type: "Production/Waste", reference: waste.productionOrder?.orderNo || waste.id, referenceId: waste.id, quantity: waste.quantity, reason: waste.reason || "", staff: userDisplayName(waste.productionOrder?.user) },
  }));

  adjustmentLogs.forEach((log) => {
    const movement = auditLogStockMovement(log);
    if (movement) addInventoryMovement(buckets, log.recordId, movement);
  });

  afterSaleItems.forEach((item) => addInventoryMovement(buckets, item.productId, { period: "after", type: "SALE", direction: "OUT", quantity: itemBaseQuantity(item) }));
  afterReceivableItems.forEach((item) => addInventoryMovement(buckets, item.productId, { period: "after", type: "RECEIVABLE_SALE", direction: "OUT", quantity: itemBaseQuantity(item) }));
  afterPurchaseItems.forEach((item) => addInventoryMovement(buckets, item.productId, { period: "after", type: "PURCHASE", direction: "IN", quantity: item.quantity }));
  afterSupplierPurchaseItems.forEach((item) => addInventoryMovement(buckets, item.productId, { period: "after", type: "SUPPLIER_PURCHASE", direction: "IN", quantity: item.quantity }));
  afterSaleReturnItems.forEach((item) => addInventoryMovement(buckets, item.productId, { period: "after", type: "SALE_RETURN", direction: "IN", quantity: item.quantity }));
  afterProductionOrders.forEach((order) => addInventoryMovement(buckets, order.productId, { period: "after", type: "PRODUCTION_IN", direction: "IN", quantity: Math.ceil(Number(order.actualQuantity || order.quantity || 0)) }));
  afterProductionWaste.forEach((waste) => addInventoryMovement(buckets, waste.productId, { period: "after", type: "PRODUCTION_OUT", direction: "OUT", quantity: waste.quantity }));
  afterAdjustmentLogs.forEach((log) => {
    const movement = auditLogStockMovement(log);
    if (movement) addInventoryMovement(buckets, log.recordId, { ...movement, period: "after" });
  });

  let productsSold = 0;
  let unitsSold = 0;
  let receivableUnitsSold = 0;
  let stockReceived = 0;
  let otherStockOut = 0;
  let returns = 0;

  products.forEach((product) => {
    const bucket = buckets.get(product.id);
    const period = bucket.period;
    const currentStock = Number(product.quantity || 0);
    const closingStock = currentStock - bucket.afterNet;
    const netPeriod = period.stockIn + period.returns - period.soldToday - period.otherStockOut;
    bucket.openingStock = closingStock - netPeriod;
    bucket.closingStock = closingStock;
    bucket.currentStock = currentStock;
    if (period.soldToday > 0) productsSold += 1;
    unitsSold += period.soldToday;
    receivableUnitsSold += period.receivableSold;
    stockReceived += period.stockIn;
    otherStockOut += period.otherStockOut;
    returns += period.returns;
  });

  return {
    byProductId: buckets,
    summary: {
      productsSold,
      unitsSold,
      receivableUnitsSold,
      stockReceived,
      otherStockOut,
      returns,
      lowStockProducts: products.filter((product) => product.isActive !== false && product.itemType !== "service" && Number(product.quantity || 0) > 0 && Number(product.quantity || 0) <= Number(product.minStock || 0)).length,
      outOfStockProducts: products.filter((product) => product.isActive !== false && product.itemType !== "service" && Number(product.quantity || 0) <= 0).length,
    },
  };
}

function startOfLocalDay(date) {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
}

function endOfLocalDay(date) {
  const value = new Date(date);
  value.setHours(23, 59, 59, 999);
  return value;
}

function resolveMovementRange(query = {}) {
  const period = String(query.period || "today");
  const now = new Date();
  let start = startOfLocalDay(now);
  let end = endOfLocalDay(now);

  if (period === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    start = startOfLocalDay(yesterday);
    end = endOfLocalDay(yesterday);
  } else if (period === "week") {
    const weekStart = new Date(now);
    const day = weekStart.getDay();
    weekStart.setDate(weekStart.getDate() - (day === 0 ? 6 : day - 1));
    start = startOfLocalDay(weekStart);
    end = endOfLocalDay(now);
  } else if (period === "custom" && query.date) {
    const customDate = new Date(query.date);
    if (!Number.isNaN(customDate.getTime())) {
      start = startOfLocalDay(customDate);
      end = endOfLocalDay(customDate);
    }
  }

  return { period, start, end, now };
}

function qtyInBaseUnits(item) {
  return Number(item?.quantity || 0) * Number(item?.conversionFactor || 1);
}

function userName(user) {
  return `${user?.fname || ""} ${user?.lname || ""}`.trim() || user?.name || "System";
}

export function mapImportRouteError(err) {
  if (err?.code === 'LIMIT_REACHED') {
    return { statusCode: 403, message: err.message || 'Product limit reached' };
  }

  if (err?.statusCode) {
    return { statusCode: err.statusCode, message: err.message || 'Import failed' };
  }

  return { statusCode: 500, message: 'Internal server error during import' };
}

export const buildSkuBase = (name = "", category = "") => {
  const categoryValue = typeof category === "string" ? category : category?.name || category?.slug || "";
  const categoryLetters = String(categoryValue)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  const baseCategory = categoryLetters.slice(0, 3).padEnd(3, "X") || "GEN";

  if (categoryValue) {
    return baseCategory;
  }

  const slug = slugify(name) || "item";
  const letters = (slug.match(/[a-z]+/gi) || ["item"]).join("").toUpperCase();
  const firstPart = letters.slice(0, 3).padEnd(3, "X");
  const secondPart = letters.slice(3, 5).padEnd(2, "X");
  return `${firstPart}-${secondPart}`;
};

const getDynamicSkuDateToken = (date = new Date()) => {
  const value = new Date(date);
  return value.toISOString().slice(2, 10).replace(/-/g, "");
};

export async function resolveUniqueSku(prisma, tenantId, branchId, name, itemType = "product", category = "", excludeId = null, reserved = new Set()) {
  const baseSku = buildSkuBase(name, category);
  const dateToken = getDynamicSkuDateToken();
  let counter = 1;

  while (true) {
    const candidate = `${baseSku}-${dateToken}-${String(counter).padStart(4, "0")}`;

    if (reserved.has(candidate)) {
      counter += 1;
      continue;
    }

    const existing = await prisma.product.findFirst({
      where: {
        tenantId,
        branchId,
        sku: candidate,
        isActive: true,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (!existing) {
      reserved.add(candidate);
      return candidate;
    }

    counter += 1;
  }
}

async function ensureUniqueProductName(prisma, tenantId, branchId, name, excludeId = null) {
  const normalizedName = normalizeProductName(name);
  if (!normalizedName) return { ok: false, error: "Product name is required" };

  const existing = await prisma.product.findFirst({
    where: {
      tenantId,
      branchId,
      isActive: true,
      name: { equals: normalizedName, mode: "insensitive" },
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
    select: { id: true, name: true },
  });

  if (existing) {
    return { ok: false, error: `Product name "${normalizedName}" already exists` };
  }

  return { ok: true, name: normalizedName };
}

async function ensureTenantCategories(tenantId) {
  await ensureTenantCategoryCatalog(prisma, tenantId);
}

async function categorySharingScope(tenantId) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } });
  const businessType = String(tenant?.businessType || '').trim().toLowerCase();
  return {
    businessType: businessType || null,
    where: businessType
      ? { OR: [{ tenantId }, { businessType: { equals: businessType, mode: 'insensitive' } }] }
      : { tenantId },
  };
}

// List products
router.get("/", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const tenantId = scope.tenantId;
    const { search, category, page = 1, limit = 100, lowStock, barcode, itemType } = req.query;
    const where = scopedWhere(scope, { isActive: { not: false } });
    const includeDailyMovements = String(req.query.includeDailyMovements || "").toLowerCase() === "true";
    const tenantFeatures = await getTenantFeatures(tenantId);
    const multiUnitEnabled = hasFeatureAccess(tenantFeatures, 'inventory.multi_unit');
    const hideSellingUnits = (rows) => multiUnitEnabled ? rows : rows.map((product) => ({ ...product, units: [] }));
    const buildListResponse = async (products, total, responsePage = Number(page), responseLimit = Number(limit)) => {
      products = hideSellingUnits(products);
      if (hasFeatureAccess(await getTenantFeatures(tenantId), 'service.job_cards')) products = await attachProductServiceLinks(prisma, tenantId, products);
      if (!includeDailyMovements) {
        return { products, total, page: responsePage, limit: responseLimit };
      }

      const range = await inventoryDateRange(req, scope.tenantId);
      // History includes archived products and all matching pages, independently of the active catalogue.
      const { isActive, ...historyWhere } = where;
      if (barcode) historyWhere.barcode = String(barcode);
      const historyProducts = await prisma.product.findMany({
        where: historyWhere,
        include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
        orderBy: { name: "asc" },
      });
      const { byProductId, summary } = await buildInventoryMovementSummary(scope, historyProducts, range, req);
      const withMovement = (product) => {
          const bucket = byProductId.get(product.id) || createMovementBucket();
          return {
            ...product,
            dailyMovement: {
              openingStock: bucket.openingStock ?? Number(product.quantity || 0),
              stockIn: bucket.period.stockIn,
              soldToday: bucket.period.soldToday,
              posSold: bucket.period.posSold,
              receivableSold: bucket.period.receivableSold,
              otherStockOut: bucket.period.otherStockOut,
              returns: bucket.period.returns,
              closingStock: bucket.closingStock ?? Number(product.quantity || 0),
              currentStock: bucket.currentStock ?? Number(product.quantity || 0),
              stockInDetails: bucket.stockInDetails,
              soldDetails: bucket.soldDetails,
              otherStockOutDetails: bucket.otherStockOutDetails,
              returnDetails: bucket.returnDetails,
            },
          };
        };
      return {
        products: products.map(withMovement),
        movementProducts: hideSellingUnits(historyProducts.filter((product) => {
          const period = byProductId.get(product.id)?.period;
          return product.isActive !== false || (period && Object.values(period).some((quantity) => quantity > 0));
        })).map(withMovement),
        total,
        page: responsePage,
        limit: responseLimit,
        movementRange: {
          from: range.start.toISOString(),
          to: range.end.toISOString(),
        },
        movementSummary: summary,
      };
    };

    // Keep item types the tenant's plan/overrides do not include out of the catalog.
    const allowedItemTypes = ['product', 'service'].filter((type) =>
      hasFeatureAccess(tenantFeatures, ITEM_TYPE_FEATURES[type]));
    const rentalsEnabled = await hasRentalFeature(tenantId);
    if (rentalsEnabled) allowedItemTypes.push('rental');
    if (itemType && !allowedItemTypes.includes(String(itemType))) {
      return res.status(403).json({ error: 'This item type is not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    }
    if (allowedItemTypes.length === 0) where.itemType = { in: [] };
    else if (allowedItemTypes.length < 3) where.itemType = { in: allowedItemTypes };
    else if (itemType) where.itemType = String(itemType);
    if (category) where.categoryId = category;
    const hospitalityView = String(req.query.hospitalityView || 'all');
    if (['bar', 'menu', 'ingredients', 'supplies'].includes(hospitalityView)) {
      const entries = await prisma.restaurantMenuEntry.findMany({
        where: {
          tenantId, ...(hospitalityView === 'bar' ? { station: 'bar' } : {}),
          ...(scope.branchId ? { OR: [{ branchId: scope.branchId }, { branchId: null }] } : {}),
        },
        select: { productId: true },
      });
      const menuIds = [...new Set(entries.map(entry => entry.productId))];
      const recipes = ['ingredients', 'supplies'].includes(hospitalityView)
        ? await prisma.recipe.findMany({
          where: { tenantId, isActive: true },
          select: { ingredients: { select: { productId: true } } },
        }) : [];
      const ingredientIds = [...new Set(recipes.flatMap(recipe => recipe.ingredients.map(item => item.productId)))];
      where.id = hospitalityView === 'supplies' ? { notIn: [...new Set([...menuIds, ...ingredientIds])] }
        : { in: hospitalityView === 'ingredients' ? ingredientIds : menuIds };
    }
    if (lowStock === "true") where.quantity = { lte: 10 };

    // Barcode exact lookup (highest priority)
    if (barcode) {
      const product = await prisma.product.findFirst({
        where: scopedWhere(scope, { barcode, isActive: { not: false } }),
    include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
      });
      return res.json(await buildListResponse(product ? [product] : [], product ? 1 : 0, 1, 1));
    }

    if (search) {
      where.OR = [
        { name: { contains: String(search), mode: "insensitive" } },
        { sku: { contains: String(search), mode: "insensitive" } },
        { barcode: { contains: String(search), mode: "insensitive" } },
        { size: { contains: String(search), mode: "insensitive" } },
        { brand: { contains: String(search), mode: "insensitive" } },
        { design: { contains: String(search), mode: "insensitive" } },
        { description: { contains: String(search), mode: "insensitive" } },
      ];
      const products = await prisma.product.findMany({
        where,
        include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
        orderBy: { name: "asc" },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      });
      const total = await prisma.product.count({ where });
      return res.json(await buildListResponse(products, total));
    }

    const products = await prisma.product.findMany({
      where: { ...where, isActive: { not: false } },
      include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
      orderBy: { name: "asc" },
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit),
    });
    const total = await prisma.product.count({ where });
    res.json(await buildListResponse(products, total));
  } catch (err) {
    // Log full error and request context for debugging 500s
    try {
      console.error("List inventory error:", err && (err.stack || err));
      console.error("Request query:", req.query, "user:", req.user?.id || null);
    } catch (logErr) {
      console.error("Failed to log inventory list error context", logErr);
    }
    handleBranchError(res, err);
  }
});

// Existing product attribute values power the selectable fields in the product form.
router.get("/attributes/options", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const where = {
      tenantId: scope.tenantId,
      itemType: "product",
      isActive: { not: false },
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    };
    const [sizes, brands, designs] = await Promise.all([
      prisma.product.findMany({ where, select: { size: true }, distinct: ["size"], orderBy: { size: "asc" } }),
      prisma.product.findMany({ where, select: { brand: true }, distinct: ["brand"], orderBy: { brand: "asc" } }),
      prisma.product.findMany({ where, select: { design: true }, distinct: ["design"], orderBy: { design: "asc" } }),
    ]);
    res.json({
      sizes: sizes.map(row => normalizeProductAttribute(row.size)).filter(Boolean),
      brands: brands.map(row => normalizeProductAttribute(row.brand)).filter(Boolean),
      designs: designs.map(row => normalizeProductAttribute(row.design)).filter(Boolean),
    });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Categories
router.get("/categories", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const { type } = req.query;
    if (type && !['product', 'service', 'rental'].includes(type)) {
      return res.status(400).json({ error: "Invalid category type" });
    }
    if (type === 'rental' && !(await hasRentalFeature(tenantId))) return res.status(403).json({ error: 'Rental categories are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    await ensureTenantCategories(tenantId);
    const sharing = await categorySharingScope(tenantId);
    const where = sharing.where;
    if (type === 'rental') where.categoryType = { in: ['product', 'rental'] };
    else if (type) where.categoryType = String(type);
    else if (!(await hasRentalFeature(tenantId))) where.categoryType = { not: 'rental' };
    const categories = await prisma.category.findMany({ where, orderBy: { name: "asc" } });
    categories.sort((a, b) => Number(b.tenantId === tenantId) - Number(a.tenantId === tenantId));
    const uniqueCategories = [...new Map(categories.map(category => [
      `${category.categoryType}:${categoryNameKey(category.name)}`,
      category,
    ])).values()];
    res.json(uniqueCategories);
  } catch (err) {
    console.error("List categories error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/categories", authenticateToken, blockPlatformStaffFromTenantData, (req, res, next) => {
  const categoryType = req.body?.categoryType || 'product';
  const permissions = { service: 'canCreateService', rental: 'canCreateRental' };
  if (!['product', ...Object.keys(permissions)].includes(categoryType)) return res.status(400).json({ error: "Invalid category type" });
  const permissionGate = categoryType === 'product'
    ? requireAnyPermission(['canCreateProduct', 'canCreateRestaurant', 'canCreateBarMenu'])
    : requirePermission(permissions[categoryType]);
  return permissionGate(req, res, () => {
    const featureGate = categoryType === 'rental' ? requireFeature('rentals') : requireFeature('inventory.categories');
    return featureGate(req, res, next);
  });
}, async (req, res) => {
  try {
    const tenantId = tenantIdFromUser(req.user);
    if (!tenantId) return res.status(403).json({ error: "Tenant access required" });

    const name = String(req.body?.name || "").normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!name) return res.status(400).json({ error: "Category name is required" });
    if (name.length > 160) return res.status(400).json({ error: "Category name must be 160 characters or fewer" });
    const categoryType = ["service", "rental"].includes(req.body?.categoryType) ? req.body.categoryType : "product";
    const nameSlug = categorySlug(name);
    if (!nameSlug) return res.status(400).json({ error: "Category name must contain letters or numbers" });
    const sharing = await categorySharingScope(tenantId);
    const existing = await prisma.category.findMany({ where: { ...sharing.where, categoryType } });
    const match = existing.find(category => categoryNameKey(category.name) === categoryNameKey(name));
    if (match) return res.status(200).json({ message: "Category already available", category: match });
    const nameHash = createHash('sha256').update(categoryNameKey(name)).digest('hex').slice(0, 12);
    const slug = `custom-${categoryType}-${nameSlug}-${nameHash}`;
    const category = await prisma.category.upsert({
      where: { tenantId_slug: { tenantId, slug } },
      create: { name, slug, tenantId, businessType: sharing.businessType, categoryType }, update: {},
    });
    res.status(201).json({ message: "Category created", category });
  } catch (err) {
    if (err?.code === "P2002") return res.status(409).json({ error: "Category already exists" });
    console.error("Create category error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get single product
router.get("/:id", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const product = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id }),
      include: { category: true, branch: true },
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    if (product.itemType === 'rental' && !(await hasRentalFeature(scope.tenantId))) return res.status(403).json({ error: 'Rental Items are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    res.json(product);
  } catch (err) {
    handleBranchError(res, err);
  }
});

router.post('/:id/image', authenticateToken, blockPlatformStaffFromTenantData, requireFeature('rentals'), (req, res, next) => {
  const permissions = req.user?.permissions || [];
  if (permissions.includes('*') || permissions.includes('canEditRental') || permissions.includes('canCreateRental')) return next();
  return res.status(403).json({ error: 'Permission denied: canCreateRental or canEditRental required' });
}, parseRentalImage, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a rental item image to upload.' });
    if (!isSupportedRentalImage(req.file.buffer)) return res.status(400).json({ error: 'The selected file is not a valid JPEG, PNG, or WebP image.' });
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true });
    const product = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id, itemType: 'rental' }),
      select: { id: true, tenantId: true, image: true, imagePublicId: true, createdByUserId: true },
    });
    if (!product) return res.status(404).json({ error: 'Rental item not found.' });
    if (!canUploadRentalItemImage(req.user, product)) {
      return res.status(403).json({ error: 'Only the item creator can upload its first image; edit permission is required to replace an existing image.' });
    }
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
      resourceType: 'image',
      folder: `jibusales/rental-items/${scope.tenantId}`,
      publicId: `${safeCloudinaryId(product.id)}-${Date.now()}`,
      transformation: [{ width: 1200, height: 1200, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
    });
    if (!uploaded?.secure_url || !uploaded?.public_id) return res.status(502).json({ error: 'Image storage did not return a usable image.' });
    const updated = await prisma.product.update({
      where: { id: product.id },
      data: { image: uploaded.secure_url, imagePublicId: uploaded.public_id },
      select: { id: true, image: true },
    });
    if (product.imagePublicId) deleteCloudinaryAsset(product.imagePublicId).catch(error => console.error('Old rental image cleanup failed:', error));
    res.json(updated);
  } catch (error) {
    handleBranchError(res, error);
  }
});

router.delete('/:id/image', authenticateToken, blockPlatformStaffFromTenantData, requirePermission('canEditRental'), requireFeature('rentals'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: 'query', allowOwnerAll: true });
    const product = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id, itemType: 'rental' }),
      select: { id: true, imagePublicId: true },
    });
    if (!product) return res.status(404).json({ error: 'Rental item not found.' });
    await prisma.product.update({ where: { id: product.id }, data: { image: null, imagePublicId: null } });
    if (product.imagePublicId) await deleteCloudinaryAsset(product.imagePublicId).catch(error => console.error('Rental image cleanup failed:', error));
    res.json({ message: 'Rental item image removed.' });
  } catch (error) {
    handleBranchError(res, error);
  }
});

// Product price/cost history
router.get("/:id/price-history", authenticateToken, blockPlatformStaffFromTenantData, requirePermission("canViewPriceHistory"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const product = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id }),
      select: { id: true, itemType: true },
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    if (product.itemType === 'rental' && !(await hasRentalFeature(scope.tenantId))) return res.status(403).json({ error: 'Rental Items are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });

    const history = await prisma.productPriceHistory.findMany({
      where: { tenantId: scope.tenantId, productId: product.id, ...(scope.branchId ? { branchId: scope.branchId } : {}) },
      include: { changedBy: { select: { id: true, fname: true, lname: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: Math.min(Number(req.query.limit || 100), 500),
    });

    res.json({ history });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// Create product
router.post("/", authenticateToken, blockPlatformStaffFromTenantData, requireItemTypePermission('create'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, {
      source: "body",
      requireBranch: true,
      allowOwnerAll: false,
    });
    const { tenantId: _tenantId, branchId: _branchId, id: _id, categoryId, itemType, linkedItemIds, initialStorehouseId, ...body } = req.body;
    let initialStorehouse = null;
    if (initialStorehouseId) {
      const permissions = req.user?.permissions || [];
      if (!permissions.includes('canTransferStorehouseStock') && !permissions.includes('*')) {
        return res.status(403).json({ error: 'Permission denied: canTransferStorehouseStock required' });
      }
      if (!permissions.includes('canViewStorehouse') && !permissions.includes('*')) {
        return res.status(403).json({ error: 'Permission denied: canViewStorehouse required to choose a storehouse destination' });
      }
      const features = await getTenantFeatures(scope.tenantId);
      if (!hasFeatureAccess(features, 'inventory.storehouse')) {
        return res.status(403).json({ error: 'Storehouse is not available on this business subscription', code: 'FEATURE_NOT_ENABLED' });
      }
      if (String(itemType || 'product').toLowerCase() !== 'product') {
        return res.status(400).json({ error: 'Opening stock can only be assigned to a storehouse for inventory products.' });
      }
      initialStorehouse = await prisma.storehouse.findFirst({
        where: { id: String(initialStorehouseId), tenantId: scope.tenantId, branchId: scope.branchId, isActive: true },
        select: { id: true },
      });
      if (!initialStorehouse) return res.status(400).json({ error: 'Choose an active storehouse in the selected branch.' });
    }
    if (linkedItemIds !== undefined && !hasFeatureAccess(await getTenantFeatures(scope.tenantId), 'service.job_cards')) return res.status(403).json({ error: 'Job Cards is not available on this business subscription' });

    for (const field of ["size", "brand", "design"]) body[field] = normalizeProductAttribute(body[field]);

    if (body.batchNumber !== undefined && body.batchNumber !== null) {
      body.batchNumber = String(body.batchNumber).trim() || null;
    }
    if (body.expiryDate !== undefined && body.expiryDate !== null && body.expiryDate !== '') {
      body.expiryDate = new Date(body.expiryDate);
    } else {
      body.expiryDate = null;
    }
    await stripDisabledItemFields(scope.tenantId, body);

    if (!categoryId) {
      return res.status(400).json({ error: "Category is required" });
    }

    const quantityValue = body.quantity;
    if (quantityValue === undefined || quantityValue === null || quantityValue === "") {
      return res.status(400).json({ error: "Stock quantity is required" });
    }
    const parsedQuantity = Number(quantityValue);
    if (!isValidStockQuantity(parsedQuantity, { precision: 6 })) {
      return res.status(400).json({ error: "Stock quantity must be non-negative and use no more than 6 stored decimal places" });
    }
    body.quantity = initialStorehouse ? 0 : parsedQuantity;

    const costValue = body.cost;
    if (costValue === undefined || costValue === null || costValue === "") {
      return res.status(400).json({ error: "Cost price is required" });
    }
    const parsedCost = Number(costValue);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      return res.status(400).json({ error: "Cost price must be a non-negative number" });
    }
    body.cost = parsedCost;

    if (!itemType || !["product", "service", "rental"].includes(String(itemType).toLowerCase())) {
      return res.status(400).json({ error: "Item type is required and must be product, service, or rental" });
    }

    const normalizedItemType = String(itemType).toLowerCase();
    const tenantType = await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { businessType: true } });
    const hospitalityStockProduct = normalizedItemType === "product" && hospitalityBusinessTypes.has(String(tenantType?.businessType || "").trim().toLowerCase());

    const normalizedName = normalizeProductName(body.name);
    if (!normalizedName) {
      return res.status(400).json({ error: "Product name is required" });
    }
    const priceValue = body.price === undefined || body.price === null || body.price === ""
      ? (hospitalityStockProduct ? 0 : Number.NaN)
      : Number(body.price);
    if (!Number.isFinite(priceValue) || priceValue < 0 || (!hospitalityStockProduct && priceValue <= 0)) {
      return res.status(400).json({ error: hospitalityStockProduct ? "Inventory price must be zero or greater" : "Selling price must be greater than 0" });
    }
    body.price = priceValue;

    // Set itemType (default to product, allow rental)
    const itemTypeValue = ["service", "rental"].includes(itemType) ? itemType : "product";
    body.itemType = itemTypeValue;
    const contentsPerBaseUnit = body.contentsPerBaseUnit == null || body.contentsPerBaseUnit === "" ? null : Number(body.contentsPerBaseUnit);
    const contentsUnit = body.contentsUnit == null ? "" : String(body.contentsUnit).trim().replace(/\s+/g, " ");
    if (contentsPerBaseUnit != null && (!Number.isFinite(contentsPerBaseUnit) || contentsPerBaseUnit <= 0)) return res.status(400).json({ error: "Contents per package unit must be greater than zero." });
    if (Boolean(contentsPerBaseUnit) !== Boolean(contentsUnit)) return res.status(400).json({ error: "Enter both the number of inner units and their unit name." });
    if (itemTypeValue === "product" && requiresPackageContents(body.baseUnit) && !contentsPerBaseUnit) return res.status(400).json({ error: `Enter how many inner units are in each ${body.baseUnit}.` });
    body.contentsPerBaseUnit = contentsPerBaseUnit;
    body.contentsUnit = contentsUnit || null;
    body.barcode = typeof body.barcode === "string" ? body.barcode.trim() || null : body.barcode || null;

    const duplicateCheck = await ensureUniqueProductName(prisma, scope.tenantId, scope.branchId, normalizedName);
    if (!duplicateCheck.ok) {
      return res.status(409).json({ error: duplicateCheck.error });
    }

    let categoryForSku = null;
    if (categoryId) {
      const sharing = await categorySharingScope(scope.tenantId);
      categoryForSku = await prisma.category.findFirst({
        where: { id: categoryId, ...sharing.where },
        select: { id: true, name: true, slug: true, categoryType: true },
      });
      if (!categoryForSku) {
        return res.status(400).json({ error: "Category not found" });
      }
      if (categoryForSku.categoryType !== itemTypeValue && !(itemTypeValue === 'rental' && categoryForSku.categoryType === 'product')) {
        return res.status(400).json({ error: `Choose a ${itemTypeValue} category for this item` });
      }
    }

    body.name = duplicateCheck.name;
    body.sku = await resolveUniqueSku(prisma, scope.tenantId, scope.branchId, duplicateCheck.name, itemTypeValue, categoryForSku);

    // For service items, zero out inventory fields
    if (itemTypeValue === "service") {
      body.quantity = 0;
      body.minStock = 0;
      body.cost = null;
      body.barcode = null;
      body.sku = body.sku || null;
      body.baseUnit = "Service";
    }
    // For rental items, keep stock tracking but set defaults
    if (itemTypeValue === "rental") {
      body.rentalPrice = body.rentalPrice || body.price || 0;
      body.rentalPeriod = body.rentalPeriod || "daily";
      body.depositAmount = body.depositAmount || 0;
      body.replacementValue = body.replacementValue || 0;
    }
    if (itemTypeValue === "product" && !body.barcode) {
      body.barcode = await generateUniqueBarcode(scope.tenantId, scope.branchId);
    }

    if (categoryId) {
      const sharing = await categorySharingScope(scope.tenantId);
      const category = await prisma.category.findFirst({
        where: { id: categoryId, ...sharing.where },
        select: { id: true },
      });
      if (!category) return res.status(400).json({ error: "Category not found" });
    }

    await checkUsageLimit(scope.tenantId, 'products');

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: { ...body, categoryId: categoryId || null, tenantId: scope.tenantId, branchId: scope.branchId, createdByUserId: req.user.id },
        include: { category: true, branch: true, units: true },
      });
      await saveProductServiceLinks(tx, created, linkedItemIds);
      if (initialStorehouse && parsedQuantity > 0) {
        const storehouse = await tx.storehouse.findFirst({
          where: { id: initialStorehouse.id, tenantId: scope.tenantId, branchId: scope.branchId, isActive: true },
          select: { id: true },
        });
        if (!storehouse) throw Object.assign(new Error('The selected storehouse is no longer active in this branch.'), { statusCode: 409 });
        await tx.storehouseStock.create({
          data: { tenantId: scope.tenantId, branchId: scope.branchId, storehouseId: storehouse.id, productId: created.id, quantity: parsedQuantity },
        });
        await tx.storehouseMovement.create({
          data: {
            tenantId: scope.tenantId, branchId: scope.branchId, storehouseId: storehouse.id, productId: created.id,
            direction: 'opening_stock', quantity: parsedQuantity, notes: 'Opening stock recorded during inventory item creation', actorId: req.user.id || null,
          },
        });
      }
      if (created.itemType !== "service") {
        await tx.productPriceHistory.create({
          data: {
            productId: created.id,
            tenantId: created.tenantId,
            branchId: created.branchId || null,
            newCost: created.cost,
            newPrice: created.price,
            source: "initial_setup",
            reason: "Initial product price",
            changedByUserId: req.user?.id || null,
          },
        });
      }
      return created;
    });
    res.status(201).json({ message: "Product created", product: { ...product, openingStockLocation: initialStorehouse ? 'storehouse' : 'selling_inventory' } });
  } catch (err) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message });
    if (err?.code === 'LIMIT_REACHED') return res.status(403).json({ error: err.message });
    console.error("Create product failed", { userId: req.user?.id || null, code: err?.code || null });
    if (err?.code === "P2002") return res.status(409).json({ error: "SKU or barcode already exists in this branch" });
    handleBranchError(res, err);
  }
});

// Update product
router.put("/:id", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const existing = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id }),
    });
    if (!existing) return res.status(404).json({ error: "Product not found" });

    // Check permission based on the existing item's type
    await assertOutsideTrash('product', scope.tenantId, existing.id);
    const existingType = existing.itemType || 'product';
    const existingTypeFeature = ITEM_TYPE_FEATURES[existingType];
    if (existingTypeFeature && !(await hasFeatureAccess(await getTenantFeatures(scope.tenantId), existingTypeFeature))) {
      return res.status(403).json({ error: 'This item type is not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    }
    if (existingType === 'rental' && !(await hasRentalFeature(scope.tenantId))) return res.status(403).json({ error: 'Rental Items are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    const editPermMap = { product: 'canEditProduct', service: 'canEditService', rental: 'canEditRental' };
    const requiredPerm = editPermMap[existingType] || 'canEditProduct';
    const userPerms = req.user?.permissions || [];
    if (!userPerms.includes(requiredPerm) && !userPerms.includes('*')) {
      return res.status(403).json({ error: `Permission denied: ${requiredPerm} required` });
    }

    const { tenantId: _tenantId, branchId, id: _id, categoryId, itemType, quantity, linkedItemIds, createdByUserId: _createdByUserId, image: _image, imagePublicId: _imagePublicId, ...body } = req.body;
    if (linkedItemIds !== undefined && !hasFeatureAccess(await getTenantFeatures(scope.tenantId), 'service.job_cards')) return res.status(403).json({ error: 'Job Cards is not available on this business subscription' });
    const data = { ...body };

    for (const field of ["size", "brand", "design"]) {
      if (body[field] !== undefined) data[field] = normalizeProductAttribute(body[field]);
    }

    if (data.batchNumber !== undefined && data.batchNumber !== null) {
      data.batchNumber = String(data.batchNumber).trim() || null;
    }
    if (data.expiryDate !== undefined && data.expiryDate !== null && data.expiryDate !== '') {
      data.expiryDate = new Date(data.expiryDate);
    } else if (data.expiryDate === '') {
      data.expiryDate = null;
    }
    await stripDisabledItemFields(scope.tenantId, data);

    // For updates, allow categoryId to be undefined (don't change it). But if provided, it must be valid.
    if (categoryId !== undefined && (categoryId === null || categoryId === "")) {
      return res.status(400).json({ error: "Category cannot be empty if provided" });
    }
    const quantityWasProvided = quantity !== undefined && quantity !== null && quantity !== "";
    if (quantityWasProvided) {
      const parsedQuantity = Number(quantity);
      if (!isValidStockQuantity(parsedQuantity, { precision: 6 })) {
        return res.status(400).json({ error: "Stock quantity must be non-negative and use no more than 6 stored decimal places" });
      }
      if (parsedQuantity !== Number(existing.quantity || 0) && itemType !== "service") {
        return res.status(400).json({
          error: "Stock quantity cannot be changed from Edit Item. Use Stock In or Adjust Stock so the stock movement is recorded.",
        });
      }
    }

    if (body.cost === undefined || body.cost === null || body.cost === "") {
      return res.status(400).json({ error: "Cost price is required" });
    }
    const parsedCost = Number(body.cost);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      return res.status(400).json({ error: "Cost price must be a non-negative number" });
    }
    data.cost = parsedCost;

    if (!itemType || !["product", "service", "rental"].includes(String(itemType).toLowerCase())) {
      return res.status(400).json({ error: "Item type is required and must be product, service, or rental" });
    }

    if (body.name !== undefined) {
      const normalizedName = normalizeProductName(body.name);
      if (!normalizedName) return res.status(400).json({ error: "Product name is required" });
      const duplicateCheck = await ensureUniqueProductName(prisma, existing.tenantId, existing.branchId || scope.branchId, normalizedName, existing.id);
      if (!duplicateCheck.ok) return res.status(409).json({ error: duplicateCheck.error });
      data.name = duplicateCheck.name;

      let categoryForSku = null;
      if (categoryId) {
        const sharing = await categorySharingScope(existing.tenantId);
        categoryForSku = await prisma.category.findFirst({
          where: { id: categoryId, ...sharing.where },
            select: { id: true, name: true, slug: true },
        });
      } else if (existing.categoryId) {
        categoryForSku = await prisma.category.findFirst({
          where: { id: existing.categoryId, tenantId: existing.tenantId },
          select: { id: true, name: true, slug: true },
        });
      }

      data.sku = await resolveUniqueSku(prisma, existing.tenantId, existing.branchId || scope.branchId, duplicateCheck.name, existing.itemType || 'product', categoryForSku, existing.id);
    }

    // Handle itemType update
    if (itemType === "service") {
      data.itemType = "service";
      data.quantity = 0;
      data.minStock = 0;
      data.cost = null;
      data.baseUnit = "Service";
    } else if (itemType === "product") {
      data.itemType = "product";
    } else if (itemType === "rental") {
      data.itemType = "rental";
    }

    const nextBaseUnit = body.baseUnit === undefined ? existing.baseUnit : body.baseUnit;
    const nextContentsPerBaseUnit = body.contentsPerBaseUnit === undefined
      ? existing.contentsPerBaseUnit
      : body.contentsPerBaseUnit === "" || body.contentsPerBaseUnit == null ? null : Number(body.contentsPerBaseUnit);
    const nextContentsUnit = body.contentsUnit === undefined
      ? existing.contentsUnit
      : String(body.contentsUnit || "").trim().replace(/\s+/g, " ") || null;
    if (nextContentsPerBaseUnit != null && (!Number.isFinite(nextContentsPerBaseUnit) || nextContentsPerBaseUnit <= 0)) return res.status(400).json({ error: "Contents per package unit must be greater than zero." });
    if (Boolean(nextContentsPerBaseUnit) !== Boolean(nextContentsUnit)) return res.status(400).json({ error: "Enter both the number of inner units and their unit name." });
    if (itemType === "product" && requiresPackageContents(nextBaseUnit) && !nextContentsPerBaseUnit) return res.status(400).json({ error: `Enter how many inner units are in each ${nextBaseUnit}.` });
    data.contentsPerBaseUnit = itemType === "service" ? null : nextContentsPerBaseUnit;
    data.contentsUnit = itemType === "service" ? null : nextContentsUnit;

    if (itemType === "product") {
      const requestedBarcode = typeof body.barcode === "string" ? body.barcode.trim() : "";
      data.barcode = requestedBarcode || existing.barcode || await generateUniqueBarcode(
        existing.tenantId,
        existing.branchId || scope.branchId,
        existing.id,
      );
    }

    if (categoryId !== undefined) {
      if (categoryId) {
        const sharing = await categorySharingScope(existing.tenantId);
        const category = await prisma.category.findFirst({
          where: { id: categoryId, ...sharing.where },
          select: { id: true, categoryType: true },
        });
        if (!category) return res.status(400).json({ error: "Category not found" });
        if (category.categoryType !== itemType && !(itemType === 'rental' && category.categoryType === 'product')) {
          return res.status(400).json({ error: `Choose a ${itemType} category for this item` });
        }
      }
      data.categoryId = categoryId || null;
      data.isUncategorized = categoryId ? false : true;
    }

    if (branchId !== undefined) {
      const targetScope = await resolveBranchScope(prisma, { ...req, body: { branchId } }, {
        source: "body",
        requireBranch: true,
        allowOwnerAll: false,
      });
      data.branchId = targetScope.branchId;
    }

    const product = await prisma.$transaction(async (tx) => {
      const updated = await tx.product.update({
        where: { id: existing.id },
        data,
        include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
      });

      const priceChanged = body.price !== undefined && Number(existing.price || 0) !== Number(updated.price || 0);
      await saveProductServiceLinks(tx, updated, linkedItemIds);
      const costChanged = body.cost !== undefined && Number(existing.cost || 0) !== Number(updated.cost || 0);
      if (priceChanged || costChanged) {
        const reason = String(req.body.priceChangeReason || req.body.reason || "Market price update");
        await tx.auditLog.create({
          data: {
            tenantId: existing.tenantId,
            userId: req.user?.id || "system",
            userEmail: req.user?.email || "",
            action: "update",
            model: "Product",
            recordId: existing.id,
            changes: {
              before: {
                ...(priceChanged ? { price: existing.price } : {}),
                ...(costChanged ? { cost: existing.cost } : {}),
              },
              after: {
                ...(priceChanged ? { price: updated.price } : {}),
                ...(costChanged ? { cost: updated.cost } : {}),
              },
              priceMovement: {
                reason,
                productName: updated.name,
              },
            },
            ip: req.ip || req.connection?.remoteAddress || null,
            statusCode: 200,
            severity: "info",
          },
        });
        await tx.productPriceHistory.create({
          data: {
            productId: existing.id,
            tenantId: existing.tenantId,
            branchId: updated.branchId || existing.branchId || null,
            oldCost: costChanged ? existing.cost : null,
            newCost: costChanged ? updated.cost : null,
            oldPrice: priceChanged ? existing.price : null,
            newPrice: priceChanged ? updated.price : null,
            source: "manual_update",
            reason,
            changedByUserId: req.user?.id || null,
          },
        });
      }

      return updated;
    });

    res.json({ message: "Product updated", product });
  } catch (err) {
    console.error("Update product error:", err);
    if (err?.code === "P2002") return res.status(409).json({ error: "SKU or barcode already exists in this branch" });
    handleBranchError(res, err);
  }
});

// Adjust product stock separately from product detail updates
router.post("/:id/stock-adjust", authenticateToken, blockPlatformStaffFromTenantData, requireFeature('inventory.adjustments'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "body", allowOwnerAll: true });
    const product = await prisma.product.findFirst({
      where: scopedWhere(scope, { id: req.params.id }),
      include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    if (product.itemType === 'rental' && !(await hasRentalFeature(scope.tenantId))) return res.status(403).json({ error: 'Rental Items are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    if (product.itemType === "service") {
      return res.status(400).json({ error: "Services do not track stock quantity" });
    }

    const adjustmentType = String(req.body.adjustmentType || req.body.type || "stock_in").toLowerCase();
    if (!["stock_in", "stock_out"].includes(adjustmentType)) {
      return res.status(400).json({ error: "Adjustment type must be stock_in or stock_out" });
    }
    const requiredPermission = adjustmentType === 'stock_in' ? 'canRecordStockIn' : 'canAdjustStock';
    if (!req.user?.permissions?.includes('*') && !req.user?.permissions?.includes(requiredPermission)) {
      return res.status(403).json({ error: `You do not have permission to record ${adjustmentType === 'stock_in' ? 'stock received' : 'stock-out adjustments'}.` });
    }

    let parsedQuantity = Number(req.body.quantity);
    let stockUnit = null;
    const enteredQuantity = req.body.enteredQuantity == null ? parsedQuantity : Number(req.body.enteredQuantity);
    if (req.body.unitId && !(await hasFeatureAccess(await getTenantFeatures(scope.tenantId), 'inventory.multi_unit'))) {
      return res.status(403).json({ error: 'Multi Units of Measure is not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    }
    if (req.body.unitId) {
      if (!isValidStockQuantity(enteredQuantity, { allowZero: false })) {
        return res.status(400).json({ error: "Entered stock quantity must be positive and use no more than 3 decimal places." });
      }
      stockUnit = await prisma.productUnit.findFirst({ where: { id: String(req.body.unitId), productId: product.id } });
      if (!stockUnit) return res.status(400).json({ error: "The selected stock unit is not configured for this product." });
      const contentsPerBaseUnit = Number(product.contentsPerBaseUnit || 0);
      const configuredContentsUnit = normalizeUnitLabel(product.contentsUnit || "");
      const conversionFactor = configuredContentsUnit && normalizeUnitLabel(stockUnit.unitName) === configuredContentsUnit && contentsPerBaseUnit > 0
        ? 1 / contentsPerBaseUnit
        : Number(stockUnit.conversionFactor);
      stockUnit = { ...stockUnit, conversionFactor };
      parsedQuantity = Number((enteredQuantity * conversionFactor).toFixed(6));
      if (Math.abs(parsedQuantity - Number(req.body.quantity)) > 0.000001) {
        return res.status(400).json({ error: "Stock unit conversion changed. Refresh the product and try again." });
      }
    } else if (req.body.stockUnitName) {
      if (!isValidStockQuantity(enteredQuantity, { allowZero: false })) {
        return res.status(400).json({ error: "Entered stock quantity must be positive and use no more than 3 decimal places." });
      }
      const requestedUnit = normalizeUnitLabel(req.body.stockUnitName);
      const configuredUnit = normalizeUnitLabel(product.contentsUnit || "");
      const contentsPerBaseUnit = Number(product.contentsPerBaseUnit || 0);
      if (!configuredUnit || requestedUnit !== configuredUnit || !Number.isFinite(contentsPerBaseUnit) || contentsPerBaseUnit <= 0) {
        return res.status(400).json({ error: "The selected inner stock unit is not configured for this product." });
      }
      const conversionFactor = 1 / contentsPerBaseUnit;
      stockUnit = { unitName: product.contentsUnit, conversionFactor };
      parsedQuantity = Number((enteredQuantity * conversionFactor).toFixed(6));
      if (Math.abs(parsedQuantity - Number(req.body.quantity)) > 0.000001) {
        return res.status(400).json({ error: "Stock unit conversion changed. Refresh the product and try again." });
      }
    }
    if (product.itemType === "rental" && (req.body.unitId || req.body.stockUnitName || !Number.isInteger(parsedQuantity))) {
      return res.status(400).json({ error: "Rental assets must be adjusted as whole items without product unit conversions." });
    }
    if (!isValidStockQuantity(parsedQuantity, { allowZero: false, precision: 6 })) {
      return res.status(400).json({ error: "Converted stock quantity must be positive and use no more than 6 decimal places" });
    }

    const currentQuantity = Number(product.quantity || 0);
    const nextQuantity = adjustmentType === "stock_in"
      ? currentQuantity + parsedQuantity
      : currentQuantity - parsedQuantity;

    if (nextQuantity < 0) {
      return res.status(400).json({ error: "Stock out quantity cannot exceed current stock" });
    }

    const reason = String(req.body.reason || "").trim() || (adjustmentType === "stock_in" ? "Restock" : "Stock adjustment");

    const updated = await prisma.$transaction(async (tx) => {
      const savedProduct = await tx.product.update({
        where: { id: product.id },
        data: { quantity: nextQuantity },
        include: { category: true, branch: true, units: { orderBy: { conversionFactor: "asc" } } },
      });

      await tx.auditLog.create({
        data: {
          tenantId: product.tenantId,
          userId: req.user?.id || "system",
          userEmail: req.user?.email || "",
          action: "update",
          model: "Product",
          recordId: product.id,
          changes: {
            before: { quantity: currentQuantity },
            after: { quantity: nextQuantity },
            stockMovement: {
              type: adjustmentType,
              quantity: parsedQuantity,
              enteredQuantity,
              unitName: stockUnit?.unitName || product.baseUnit || "Piece",
              conversionFactor: stockUnit?.conversionFactor || 1,
              baseQuantity: parsedQuantity,
              baseUnit: product.baseUnit || "Piece",
              reason,
              productName: product.name,
              previousQuantity: currentQuantity,
              newQuantity: nextQuantity,
            },
          },
          ip: req.ip || req.connection?.remoteAddress || null,
          statusCode: 200,
          severity: "info",
        },
      });

      return savedProduct;
    });

    res.json({
      message: adjustmentType === "stock_in" ? "Stock received" : "Stock adjusted",
      product: updated,
      adjustment: {
        type: adjustmentType,
        quantity: parsedQuantity,
        previousQuantity: currentQuantity,
        newQuantity: nextQuantity,
        reason,
      },
    });
  } catch (err) {
    console.error("Adjust stock error:", err);
    handleBranchError(res, err);
  }
});

// Delete product
router.delete("/:id", authenticateToken, blockPlatformStaffFromTenantData, async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: req.params.id }) });
    if (!product) return res.status(404).json({ error: "Product not found" });
    if (product.itemType === 'rental' && !(await hasRentalFeature(scope.tenantId))) return res.status(403).json({ error: 'Rental Items are not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });

    // Check permission based on the item's type
    const itemType = product.itemType || 'product';
    const deleteTypeFeature = ITEM_TYPE_FEATURES[itemType];
    if (deleteTypeFeature && !(await hasFeatureAccess(await getTenantFeatures(scope.tenantId), deleteTypeFeature))) {
      return res.status(403).json({ error: 'This item type is not enabled for this business.', code: 'FEATURE_NOT_ENABLED' });
    }
    const deletePermMap = { product: 'canDeleteProduct', service: 'canDeleteService', rental: 'canDeleteRental' };
    const requiredPerm = deletePermMap[itemType] || 'canDeleteProduct';
    const userPerms = req.user?.permissions || [];
    if (!userPerms.includes(requiredPerm) && !userPerms.includes('*')) {
      return res.status(403).json({ error: `Permission denied: ${requiredPerm} required` });
    }

    await moveToTrash('product', { id: product.id, tenantId: scope.tenantId }, req.user);
    res.json({ message: "Item moved to Trash for 30 days" });
  } catch (err) {
    handleBranchError(res, err);
  }
});

// ==================== PRODUCT UNITS (Multi-UOM) ====================

// Get units for a product
router.get("/:productId/units", authenticateToken, blockPlatformStaffFromTenantData, requireFeature('inventory.multi_unit'), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: req.params.productId }) });
    if (!product) return res.status(404).json({ error: "Product not found" });
    const units = await prisma.productUnit.findMany({ where: { productId: product.id }, orderBy: { conversionFactor: "asc" } });
    res.json({ units, baseUnit: product.baseUnit });
  } catch (err) { handleBranchError(res, err); }
});

// Add a selling unit to a product
router.post("/:productId/units", authenticateToken, blockPlatformStaffFromTenantData, requireFeature('inventory.multi_unit'), requirePermission("canCreateProduct"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const product = await prisma.product.findFirst({ where: scopedWhere(scope, { id: req.params.productId }) });
    if (!product) return res.status(404).json({ error: "Product not found" });
    const { unitName, conversionFactor, sellingPrice, isDefault } = req.body;
    const normalizedUnitName = String(unitName || '').trim().replace(/\s+/g, ' ');
    if (!normalizedUnitName || conversionFactor == null || sellingPrice == null) return res.status(400).json({ error: "A unit name, conversion factor, and selling price are required" });
    const factor = Number(conversionFactor);
    const price = Number(sellingPrice);
    if (!Number.isFinite(factor) || factor <= 0 || !Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Conversion factor must be positive and selling price must be zero or greater." });
    const unit = await prisma.productUnit.create({ data: { productId: product.id, unitName: normalizedUnitName, conversionFactor: factor, sellingPrice: price, isDefault: isDefault || false } });
    res.status(201).json(unit);
  } catch (err) {
    if (err?.code === 'P2002') return res.status(409).json({ error: 'This selling unit already exists for the product.' });
    handleBranchError(res, err);
  }
});

// Update a selling unit
router.put("/:productId/units/:unitId", authenticateToken, blockPlatformStaffFromTenantData, requireFeature('inventory.multi_unit'), requirePermission("canEditProduct"), async (req, res) => {
  try {
    const { unitName, conversionFactor, sellingPrice, isDefault } = req.body;
    const normalizedUnitName = unitName == null ? undefined : String(unitName).trim().replace(/\s+/g, ' ');
    if (unitName != null && !normalizedUnitName) return res.status(400).json({ error: 'Selling unit name cannot be empty.' });
    const scope = await resolveBranchScope(prisma, req, { source: "query", allowOwnerAll: true });
    const unit = await prisma.productUnit.findFirst({
      where: {
        id: req.params.unitId,
        productId: req.params.productId,
        product: scopedWhere(scope, { id: req.params.productId }),
      },
      include: { product: true },
    });
    if (!unit) return res.status(404).json({ error: "Unit not found" });
    const oldSellingPrice = Number(unit.sellingPrice || 0);
    const parsedSellingPrice = sellingPrice != null ? parseFloat(sellingPrice) : null;
    const parsedConversionFactor = conversionFactor != null ? Number(conversionFactor) : null;
    if ((parsedConversionFactor != null && (!Number.isFinite(parsedConversionFactor) || parsedConversionFactor <= 0)) || (parsedSellingPrice != null && (!Number.isFinite(parsedSellingPrice) || parsedSellingPrice < 0))) {
      return res.status(400).json({ error: "Conversion factor must be positive and selling price must be zero or greater." });
    }
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.productUnit.update({ where: { id: unit.id }, data: { ...(normalizedUnitName !== undefined && { unitName: normalizedUnitName }), ...(parsedConversionFactor != null && { conversionFactor: parsedConversionFactor }), ...(sellingPrice != null && { sellingPrice: parsedSellingPrice }), ...(isDefault != null && { isDefault }) } });
      if (parsedSellingPrice != null && Number.isFinite(parsedSellingPrice) && parsedSellingPrice !== oldSellingPrice) {
        await tx.productPriceHistory.create({
          data: {
            productId: unit.productId,
            tenantId: unit.product.tenantId,
            branchId: unit.product.branchId || null,
            oldPrice: oldSellingPrice,
            newPrice: parsedSellingPrice,
            source: "unit_price_update",
            reference: saved.unitName,
            reason: String(req.body.priceChangeReason || req.body.reason || `Selling unit price update: ${saved.unitName}`),
            changedByUserId: req.user?.id || null,
          },
        });
      }
      return saved;
    });
    res.json(updated);
  } catch (err) {
    if (err?.code === 'P2002') return res.status(409).json({ error: 'Another selling unit already uses this name for the product.' });
    handleBranchError(res, err);
  }
});

// Delete a selling unit
router.delete("/:productId/units/:unitId", authenticateToken, blockPlatformStaffFromTenantData, requireFeature('inventory.multi_unit'), requirePermission("canEditProduct"), async (req, res) => {
  try {
    const unit = await prisma.productUnit.findUnique({ where: { id: req.params.unitId } });
    if (!unit) return res.status(404).json({ error: "Unit not found" });
    await prisma.productUnit.delete({ where: { id: unit.id } });
    res.json({ message: "Unit deleted" });
  } catch (err) { handleBranchError(res, err); }
});

// =====================================================
// Bulk Import Inventory from Excel data
// Frontend parses the Excel file and sends JSON rows.
// Backend validates each row and returns detailed errors.
// =====================================================
router.post("/import", authenticateToken, blockPlatformStaffFromTenantData, requirePermission("canImportInventory"), async (req, res) => {
  try {
    const scope = await resolveBranchScope(prisma, req, {
      source: "body",
      requireBranch: true,
      allowOwnerAll: false,
    });

    const { rows, branchId } = req.body;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: "No data rows provided" });
    }

    await ensureTenantCategories(scope.tenantId);
    // Category names may exist independently for products and services.
    const sharing = await categorySharingScope(scope.tenantId);
    const existingCategories = await prisma.category.findMany({
      where: sharing.where,
      select: { id: true, name: true, categoryType: true },
    });
    const categoryMap = new Map(existingCategories.map(c => [`${c.categoryType}:${categoryNameKey(c.name)}`, c.id]));
    const importFeatures = await getTenantFeatures(scope.tenantId);
    const importAllowedTypes = ['product', 'service', 'rental'].filter((t) => hasFeatureAccess(importFeatures, ITEM_TYPE_FEATURES[t]));
    const importTenant = await prisma.tenant.findUnique({ where: { id: scope.tenantId }, select: { businessType: true } });
    const hospitalityStockBusiness = hospitalityBusinessTypes.has(String(importTenant?.businessType || "").trim().toLowerCase());

    // Fetch existing names and barcodes for duplicate check
    const existingProducts = await prisma.product.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { name: true, barcode: true },
    });
    const existingNames = new Set(existingProducts.map(p => normalizeProductName(p.name).toLowerCase()).filter(Boolean));
    const existingBarcodes = new Set(existingProducts.map(p => p.barcode).filter(Boolean));

    const errors = [];
    const validRows = [];
    const seenNames = new Set();
    const seenBarcodes = new Set();
    const reservedSkus = new Set();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = i + 2; // +2 because row 1 is the header in Excel
      const rowErrors = [];
      const itemType = String(row.itemType || row["Item Type"] || "").trim().toLowerCase();

      // Required: name
      const name = normalizeProductName(String(row.name || row["Product Name"] || ""));
      if (!name) rowErrors.push("Product Name is required");

      // Restaurant and Bar stock can be ingredients/supplies; their menu price is set separately.
      const rawPrice = row.price ?? row["Selling Price"];
      const hospitalityStockProduct = itemType === 'product' && hospitalityStockBusiness;
      const hasPrice = rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== '';
      const price = hasPrice ? Number(rawPrice) : hospitalityStockProduct ? 0 : Number.NaN;
      if (!Number.isFinite(price) || price < 0 || (!hospitalityStockProduct && price <= 0)) {
        rowErrors.push(hospitalityStockProduct ? "Inventory price must be zero or greater" : "Selling Price must be a number greater than 0");
      }

      // Required: cost price
      const costValue = row.cost ?? row["Cost Price"];
      let cost = null;
      if (costValue === undefined || costValue === null || String(costValue).trim() === "") {
        rowErrors.push("Cost Price is required");
      } else {
        cost = parseFloat(costValue);
        if (isNaN(cost) || cost < 0) rowErrors.push("Cost Price must be a non-negative number");
      }

      // Required: quantity
      const quantityRaw = row.quantity ?? row["Stock Quantity"];
      let quantity = null;
      if (quantityRaw === undefined || quantityRaw === null || String(quantityRaw).trim() === "") {
        rowErrors.push("Stock Quantity is required");
      } else {
        quantity = Number(quantityRaw);
        if (!isValidStockQuantity(quantity)) rowErrors.push("Stock Quantity must be non-negative and use no more than 3 decimal places");
      }

      // Optional: minStock
      const minStock = parseInt(row.minStock ?? row["Reorder Level"] ?? 10, 10);
      if (isNaN(minStock) || minStock < 0) rowErrors.push("Reorder Level must be a non-negative integer");

      if (name) {
        const normalizedNameKey = name.toLowerCase();
        if (existingNames.has(normalizedNameKey) || seenNames.has(normalizedNameKey)) {
          rowErrors.push(`Product name "${name}" already exists in this branch`);
        } else {
          seenNames.add(normalizedNameKey);
        }
      }

      // Optional: barcode
      const barcode = String(row.barcode || row["Barcode"] || "").trim() || null;
      if (barcode) {
        if (existingBarcodes.has(barcode) || seenBarcodes.has(barcode)) {
          rowErrors.push(`Barcode "${barcode}" already exists in this branch`);
        } else {
          seenBarcodes.add(barcode);
        }
      }

      // Optional: category (match by name) — if category doesn't exist, mark as uncategorized
      const categoryName = String(row.category || row["Category"] || "").trim();
      let categoryId = null;
      let isUncategorized = false;
      if (categoryName) {
        categoryId = categoryMap.get(`${itemType}:${categoryNameKey(categoryName)}`);
        if (!categoryId) {
          // Category name provided but not found — mark as uncategorized for user to fix
          isUncategorized = true;
        }
      } else {
        // No category provided — mark as uncategorized
        isUncategorized = true;
      }

      // Optional: baseUnit
      const baseUnit = String(row.baseUnit || row["Base Unit"] || "Piece").trim() || "Piece";

      // Optional: description
      const description = String(row.description || row["Description"] || "").trim() || null;

      // Required: itemType
      if (!itemType) {
        rowErrors.push("Item Type is required");
      } else if (!["product", "service", "rental"].includes(itemType)) {
        rowErrors.push(`Item Type must be "product", "service", or "rental" (got "${itemType}")`);
      } else if (!importAllowedTypes.includes(itemType)) {
        rowErrors.push(`Item Type "${itemType}" is not enabled for this business`);
      }

      if (rowErrors.length > 0) {
        errors.push({ row: rowNum, name: name || "(unnamed)", errors: rowErrors });
      } else {
        const generatedSku = await resolveUniqueSku(prisma, scope.tenantId, scope.branchId, name, itemType, categoryName, null, reservedSkus);
        validRows.push({
          name,
          price,
          cost: cost != null ? cost : null,
          quantity: itemType === "service" ? 0 : quantity,
          minStock: itemType === "service" ? 0 : minStock,
          sku: generatedSku,
          barcode,
          categoryId,
          baseUnit: itemType === "service" ? "Service" : baseUnit,
          description,
          itemType,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          isActive: true,
          isUncategorized,
        });
      }
    }

    // Check usage limit
    await checkUsageLimit(scope.tenantId, 'products');

    // Bulk create — skip rows with errors, import the rest
    let created = [];
    if (validRows.length > 0) {
      created = await prisma.$transaction(async (tx) => {
        const products = [];
        for (const data of validRows) {
          const product = await tx.product.create({ data });
          products.push(product);
          if (product.itemType !== "service") {
            await tx.productPriceHistory.create({
              data: {
                productId: product.id,
                tenantId: product.tenantId,
                branchId: product.branchId || null,
                newCost: product.cost,
                newPrice: product.price,
                source: "import",
                reason: "Initial imported product price",
                changedByUserId: req.user?.id || null,
              },
            });
          }
        }
        return products;
      });
    }

    res.status(201).json({
      message: `Successfully imported ${created.length} product${created.length !== 1 ? 's' : ''}${errors.length > 0 ? `, skipped ${errors.length} duplicate/error row${errors.length !== 1 ? 's' : ''}` : ''}`,
      imported: created.length,
      skipped: errors.length,
      skippedRows: errors,
    });
  } catch (err) {
    const mappedError = mapImportRouteError(err);
    if (mappedError.statusCode >= 400 && mappedError.statusCode < 500) {
      console.warn("Import inventory request failed:", mappedError);
      return res.status(mappedError.statusCode).json({ error: mappedError.message });
    }

    console.error("Import inventory error:", err);
    return res.status(mappedError.statusCode).json({ error: mappedError.message });
  }
});

export default router;
