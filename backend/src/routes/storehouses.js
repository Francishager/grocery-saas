import { Prisma } from '@prisma/client';
import { Router } from 'express';
import prisma from '../db.js';
import { authenticateToken, requirePermission, requireAnyPermission } from '../../middleware/auth.js';
import { requireFeature } from '../../middleware/featureCheck.js';
import { resolveBranchScope } from '../utils/branchAccess.js';
import { normalizeStorehouseQuantity } from '../utils/storehouseInventory.js';

const router = Router();
const featureGate = requireFeature('inventory.storehouse');
const branchFor = (req, source) => resolveBranchScope(prisma, req, { source, requireBranch: true, allowOwnerAll: false });
router.get('/', authenticateToken, featureGate, requirePermission('canViewStorehouse'), async (req, res) => {
  try {
    const scope = await branchFor(req, 'query');
    const rows = await prisma.storehouse.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      include: { branch: { select: { id: true, name: true } }, _count: { select: { stocks: true } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    res.json(rows);
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to load storehouses' });
  }
});

router.post('/', authenticateToken, featureGate, requireAnyPermission(['canCreateStorehouse', 'canEditStorehouse', 'canDeleteStorehouse']), async (req, res) => {
  try {
    const scope = await branchFor(req, 'body');
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Storehouse name is required' });
    const duplicate = await prisma.storehouse.findFirst({ where: { tenantId: scope.tenantId, branchId: scope.branchId, name: { equals: name, mode: 'insensitive' } } });
    if (duplicate) return res.status(409).json({ error: 'A storehouse with this name already exists in this branch' });
    const row = await prisma.storehouse.create({ data: { tenantId: scope.tenantId, branchId: scope.branchId, name, address: String(req.body?.address || '').trim() || null, createdBy: req.user.id } });
    res.status(201).json(row);
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to create storehouse' });
  }
});

router.get('/products', authenticateToken, featureGate, requirePermission('canViewStorehouse'), async (req, res) => {
  try {
    const scope = await branchFor(req, 'query');
    const products = await prisma.product.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, isActive: true, itemType: { not: 'service' } },
      select: { id: true, name: true, sku: true, barcode: true, baseUnit: true, quantity: true },
      orderBy: { name: 'asc' },
    });
    res.json(products);
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to load branch products' });
  }
});

router.put('/:id', authenticateToken, featureGate, requireAnyPermission(['canCreateStorehouse', 'canEditStorehouse', 'canDeleteStorehouse']), async (req, res) => {
  try {
    const scope = await branchFor(req, 'body');
    const existing = await prisma.storehouse.findFirst({ where: { id: req.params.id, tenantId: scope.tenantId, branchId: scope.branchId } });
    if (!existing) return res.status(404).json({ error: 'Storehouse not found in this branch' });
    const name = req.body?.name === undefined ? existing.name : String(req.body.name).trim();
    if (!name) return res.status(400).json({ error: 'Storehouse name is required' });
    if (req.body?.isActive === false) {
      const stock = await prisma.storehouseStock.aggregate({ where: { storehouseId: existing.id }, _sum: { quantity: true } });
      if (Number(stock._sum.quantity || 0) > 0) return res.status(409).json({ error: 'Move all stock back to selling inventory before deactivating this storehouse' });
    }
    const duplicate = await prisma.storehouse.findFirst({ where: { id: { not: existing.id }, tenantId: scope.tenantId, branchId: scope.branchId, name: { equals: name, mode: 'insensitive' } } });
    if (duplicate) return res.status(409).json({ error: 'A storehouse with this name already exists in this branch' });
    const row = await prisma.storehouse.update({ where: { id: existing.id }, data: { name, address: req.body?.address === undefined ? existing.address : String(req.body.address || '').trim() || null, ...(typeof req.body?.isActive === 'boolean' ? { isActive: req.body.isActive } : {}) } });
    res.json(row);
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to update storehouse' });
  }
});

router.get('/:id/stock', authenticateToken, featureGate, requirePermission('canViewStorehouse'), async (req, res) => {
  try {
    const scope = await branchFor(req, 'query');
    const storehouse = await prisma.storehouse.findFirst({ where: { id: req.params.id, tenantId: scope.tenantId, branchId: scope.branchId } });
    if (!storehouse) return res.status(404).json({ error: 'Storehouse not found in this branch' });
    const [stocks, movements] = await Promise.all([
      prisma.storehouseStock.findMany({ where: { storehouseId: storehouse.id, tenantId: scope.tenantId, branchId: scope.branchId, quantity: { gt: 0 } }, include: { product: { select: { id: true, name: true, sku: true, barcode: true, baseUnit: true, quantity: true, isActive: true } } }, orderBy: { product: { name: 'asc' } } }),
      prisma.storehouseMovement.findMany({ where: { storehouseId: storehouse.id, tenantId: scope.tenantId, branchId: scope.branchId }, include: { product: { select: { id: true, name: true, baseUnit: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    res.json({ stocks, movements });
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to load storehouse stock' });
  }
});

router.post('/:id/transfer', authenticateToken, featureGate, requirePermission('canTransferStorehouseStock'), async (req, res) => {
  try {
    const scope = await branchFor(req, 'body');
    const { productId, direction } = req.body || {};
    const normalizedQuantity = normalizeStorehouseQuantity(req.body?.quantity);
    if (!productId || !normalizedQuantity || !['to_storehouse', 'to_selling_stock'].includes(direction)) return res.status(400).json({ error: 'Choose a product, a valid direction, and a positive quantity (up to 6 decimal places)' });
    const quantity = new Prisma.Decimal(normalizedQuantity);

    const result = await prisma.$transaction(async (tx) => {
      const storehouse = await tx.storehouse.findFirst({ where: { id: req.params.id, tenantId: scope.tenantId, branchId: scope.branchId, isActive: true } });
      if (!storehouse) return { status: 404, error: 'Active storehouse not found in this branch' };
      const product = await tx.product.findFirst({ where: { id: productId, tenantId: scope.tenantId, branchId: scope.branchId, isActive: true } });
      if (!product || product.itemType === 'service') return { status: 404, error: 'Active inventory product not found in this branch' };

      if (direction === 'to_storehouse') {
        const deducted = await tx.product.updateMany({ where: { id: product.id, tenantId: scope.tenantId, branchId: scope.branchId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
        if (deducted.count !== 1) return { status: 409, error: `Insufficient selling stock for ${product.name}` };
        await tx.storehouseStock.upsert({
          where: { storehouseId_productId: { storehouseId: storehouse.id, productId: product.id } },
          create: { tenantId: scope.tenantId, branchId: scope.branchId, storehouseId: storehouse.id, productId: product.id, quantity },
          update: { quantity: { increment: quantity } },
        });
      } else {
        const deducted = await tx.storehouseStock.updateMany({ where: { storehouseId: storehouse.id, productId: product.id, tenantId: scope.tenantId, branchId: scope.branchId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
        if (deducted.count !== 1) return { status: 409, error: `Insufficient storehouse stock for ${product.name}` };
        await tx.product.update({ where: { id: product.id }, data: { quantity: { increment: quantity } } });
      }

      const movement = await tx.storehouseMovement.create({ data: {
        tenantId: scope.tenantId, branchId: scope.branchId, storehouseId: storehouse.id, productId: product.id,
        direction, quantity, reference: String(req.body?.reference || '').trim() || null,
        notes: String(req.body?.notes || '').trim() || null, actorId: req.user.id || null,
      }, include: { product: { select: { id: true, name: true, baseUnit: true } }, storehouse: { select: { id: true, name: true } } } });
      return { movement };
    }, { isolationLevel: 'Serializable', timeout: 30000 });

    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result.movement);
  } catch (error) {
    const status = error.code === 'P2034' ? 409 : error.statusCode || 500;
    res.status(status).json({ error: status === 409 ? 'Stock changed during this transfer. Refresh the stock and try again.' : error.message || 'Unable to transfer storehouse stock' });
  }
});

export default router;
