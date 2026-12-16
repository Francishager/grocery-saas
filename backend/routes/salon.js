import { Router } from 'express';
import prisma from '../src/db.js';
import { authenticateToken, requirePermission, requireAnyPermission, requireTenant, loadUserPermissions, canUseTransactionAccountForPayment } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { timeToMinutes, minutesToTime, technicianAvailableSlots } from '../src/utils/salonAvailability.js';
import hrAccountingService from '../src/services/hrAccountingService.js';
import { cashAccountMarker, linkedCashAccountId } from '../src/utils/accountingSync.js';

const router = Router();
const tenantId = req => req.user.tenantId || req.user.tenant_id || req.user.business_id;
const isSalonAssistantRole = role => /(assistant|shampoo|wash|washer|massage)/i.test(String(role || ''));
const hasSalonPermission = (req, permission) => req.user?.isPlatformUser || ['saas_admin', 'platform_admin', 'super_admin', 'owner'].includes(req.user?.role) || req.user?.permissions?.includes('*') || req.user?.permissions?.includes(permission) || req.userPermissions?.[permission] === true;
const salonRolePermission = (role, action) => `can${action}Salon${isSalonAssistantRole(role) ? 'Assistant' : 'Stylist'}`;

router.use(authenticateToken, requireTenant, requireFeature('salon_spa'));

router.get('/stylists', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist', 'canEditSalonStylist', 'canDeactivateSalonStylist', 'canViewSalonAssistant', 'canAssignSalonAssistant', 'canEditSalonAssistant', 'canDeactivateSalonAssistant', 'canCreateSalonStylist', 'canCreateSalonAssistant']), async (req, res) => {
  try {
    const showStylists = ['View', 'Assign', 'Edit', 'Deactivate'].some(action => hasSalonPermission(req, `can${action}SalonStylist`));
    const showAssistants = ['View', 'Assign', 'Edit', 'Deactivate'].some(action => hasSalonPermission(req, `can${action}SalonAssistant`));
    if (!showStylists && !showAssistants) return res.json([]);
    const stylists = await prisma.serviceTechnician.findMany({
      where: { tenantId: tenantId(req) },
      select: { id: true, name: true, employeeId: true, userId: true, email: true, phone: true, role: true, skills: true, specializations: true, branchId: true, isActive: true, commissionType: true, commissionValue: true },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    res.json(stylists.filter(person => showAssistants || !isSalonAssistantRole(person.role)).filter(person => showStylists || isSalonAssistantRole(person.role)));
  } catch { res.status(500).json({ error: 'Could not load salon stylists.' }); }
});

router.post('/stylists', requireAnyPermission(['canCreateSalonStylist', 'canCreateSalonAssistant']), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Stylist name is required.' });
    const role = String(req.body.role || 'stylist').trim();
    if (!hasSalonPermission(req, salonRolePermission(role, 'Create'))) return res.status(403).json({ error: `You do not have permission to create this Salon ${isSalonAssistantRole(role) ? 'Assistant' : 'team role'}.` });
    const employeeId = String(req.body.employeeId || '').trim() || null;
    const userId = String(req.body.userId || '').trim() || null;
    const employee = employeeId ? await prisma.employee.findFirst({ where: { id: employeeId, tenantId: tenantId(req), status: { not: 'terminated' } } }) : null;
    if (employeeId && !employee) return res.status(400).json({ error: 'Choose an active employee belonging to this business.' });
    if (employeeId && await prisma.serviceTechnician.findFirst({ where: { tenantId: tenantId(req), employeeId } })) return res.status(409).json({ error: 'That employee is already linked to a stylist profile.' });
    if (userId && !await prisma.user.findFirst({ where: { id: userId, tenantId: tenantId(req), isActive: true }, select: { id: true } })) return res.status(400).json({ error: 'Choose an active business user, or leave the login link empty.' });
    if (userId && await prisma.serviceTechnician.findFirst({ where: { tenantId: tenantId(req), userId } })) return res.status(409).json({ error: 'That login is already linked to a service or stylist profile.' });
    const branchId = String(req.body.branchId || employee?.branchId || '').trim() || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    const stylist = await prisma.serviceTechnician.create({ data: {
      tenantId: tenantId(req), employeeId, userId, branchId,
      name: employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : name,
      email: String(req.body.email || employee?.email || '').trim() || null,
      phone: String(req.body.phone || employee?.phone || '').trim() || null,
      role,
      skills: Array.isArray(req.body.skills) ? req.body.skills : [],
      specializations: Array.isArray(req.body.specializations) ? req.body.specializations : [],
      hireDate: employee?.hireDate || undefined,
    } });
    res.status(201).json(stylist);
  } catch { res.status(500).json({ error: 'Could not create stylist.' }); }
});

router.put('/stylists/:id', requireAnyPermission(['canEditSalonStylist', 'canEditSalonAssistant']), async (req, res) => {
  try {
    const existing = await prisma.serviceTechnician.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) } });
    if (!existing) return res.status(404).json({ error: 'Stylist not found.' });
    const nextRole = req.body.role === undefined ? existing.role : String(req.body.role || 'stylist').trim();
    if (!hasSalonPermission(req, salonRolePermission(existing.role, 'Edit')) || !hasSalonPermission(req, salonRolePermission(nextRole, 'Edit'))) return res.status(403).json({ error: 'You do not have permission to edit this Salon team role.' });
    const employeeId = req.body.employeeId === undefined ? existing.employeeId : String(req.body.employeeId || '').trim() || null;
    const userId = req.body.userId === undefined ? existing.userId : String(req.body.userId || '').trim() || null;
    const employee = employeeId ? await prisma.employee.findFirst({ where: { id: employeeId, tenantId: tenantId(req), status: { not: 'terminated' } } }) : null;
    if (employeeId && !employee) return res.status(400).json({ error: 'Choose an active employee belonging to this business.' });
    if (employeeId && employeeId !== existing.employeeId && await prisma.serviceTechnician.findFirst({ where: { tenantId: tenantId(req), employeeId, id: { not: existing.id } } })) return res.status(409).json({ error: 'That employee is already linked to another stylist profile.' });
    if (userId && !await prisma.user.findFirst({ where: { id: userId, tenantId: tenantId(req), isActive: true }, select: { id: true } })) return res.status(400).json({ error: 'Choose an active business user, or leave the login link empty.' });
    if (userId && userId !== existing.userId && await prisma.serviceTechnician.findFirst({ where: { tenantId: tenantId(req), userId, id: { not: existing.id } } })) return res.status(409).json({ error: 'That login is already linked to another service or stylist profile.' });
    const branchId = req.body.branchId === undefined ? existing.branchId : String(req.body.branchId || '').trim() || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    const stylist = await prisma.serviceTechnician.update({ where: { id: existing.id }, data: {
      ...(req.body.name !== undefined && { name: String(req.body.name).trim() }),
      ...(req.body.email !== undefined && { email: String(req.body.email || '').trim() || null }),
      ...(req.body.phone !== undefined && { phone: String(req.body.phone || '').trim() || null }),
      ...(req.body.role !== undefined && { role: nextRole }),
      ...(req.body.skills !== undefined && { skills: Array.isArray(req.body.skills) ? req.body.skills : [] }),
      ...(req.body.specializations !== undefined && { specializations: Array.isArray(req.body.specializations) ? req.body.specializations : [] }),
      employeeId, userId, branchId,
    } });
    res.json(stylist);
  } catch { res.status(500).json({ error: 'Could not update stylist.' }); }
});

router.post('/stylists/:id/deactivate', requireAnyPermission(['canDeactivateSalonStylist', 'canDeactivateSalonAssistant']), async (req, res) => {
  try {
    const person = await prisma.serviceTechnician.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) }, select: { id: true, role: true } });
    if (!person) return res.status(404).json({ error: 'Salon team member not found.' });
    if (!hasSalonPermission(req, salonRolePermission(person.role, 'Deactivate'))) return res.status(403).json({ error: 'You do not have permission to deactivate this Salon team role.' });
    const result = await prisma.serviceTechnician.updateMany({ where: { id: req.params.id, tenantId: tenantId(req) }, data: { isActive: false } });
    if (!result.count) return res.status(404).json({ error: 'Stylist not found.' });
    res.json({ message: 'Stylist deactivated. Appointment history is preserved.' });
  } catch { res.status(500).json({ error: 'Could not deactivate stylist.' }); }
});

router.get('/chairs', requireAnyPermission(['canViewSalonChair', 'canAssignSalonChair']), requireFeature('salon.chair_scheduling'), async (req, res) => {
  try {
    const chairs = await prisma.salonChair.findMany({
      where: { tenantId: tenantId(req) },
      include: { branch: { select: { id: true, name: true } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    res.json(chairs);
  } catch (error) {
    res.status(500).json({ error: 'Could not load salon chairs.' });
  }
});

router.post('/chairs', requirePermission('canCreateSalonChair'), requireFeature('salon.chair_scheduling'), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const code = String(req.body.code || '').trim() || null;
    const branchId = String(req.body.branchId || '').trim() || null;
    if (!name) return res.status(400).json({ error: 'Chair or station name is required.' });
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) {
      return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    }
    const chair = await prisma.salonChair.create({ data: {
      tenantId: tenantId(req), name, code, branchId,
      location: String(req.body.location || '').trim() || null,
      notes: String(req.body.notes || '').trim() || null,
    } });
    res.status(201).json(chair);
  } catch (error) {
    res.status(error.code === 'P2002' ? 409 : 500).json({ error: error.code === 'P2002' ? 'That chair code is already in use.' : 'Could not create chair.' });
  }
});

router.put('/chairs/:id', requirePermission('canEditSalonChair'), requireFeature('salon.chair_scheduling'), async (req, res) => {
  try {
    const existing = await prisma.salonChair.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) } });
    if (!existing) return res.status(404).json({ error: 'Chair not found.' });
    const branchId = req.body.branchId === undefined ? existing.branchId : String(req.body.branchId || '').trim() || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) {
      return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    }
    const chair = await prisma.salonChair.update({ where: { id: existing.id }, data: {
      ...(req.body.name !== undefined && { name: String(req.body.name).trim() }),
      ...(req.body.code !== undefined && { code: String(req.body.code || '').trim() || null }),
      ...(req.body.location !== undefined && { location: String(req.body.location || '').trim() || null }),
      ...(req.body.notes !== undefined && { notes: String(req.body.notes || '').trim() || null }),
      branchId,
    } });
    res.json(chair);
  } catch (error) {
    res.status(error.code === 'P2002' ? 409 : 500).json({ error: error.code === 'P2002' ? 'That chair code is already in use.' : 'Could not update chair.' });
  }
});

router.post('/chairs/:id/deactivate', requirePermission('canDeactivateSalonChair'), requireFeature('salon.chair_scheduling'), async (req, res) => {
  try {
    const updated = await prisma.salonChair.updateMany({ where: { id: req.params.id, tenantId: tenantId(req) }, data: { isActive: false } });
    if (!updated.count) return res.status(404).json({ error: 'Chair not found.' });
    res.json({ message: 'Chair deactivated. Existing appointments are preserved.' });
  } catch {
    res.status(500).json({ error: 'Could not deactivate chair.' });
  }
});

router.put('/technicians/:id/commission', requirePermission('canConfigureSalonCommission'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const commissionType = req.body.commissionType === 'fixed' ? 'fixed' : 'percent';
    const commissionValue = Number(req.body.commissionValue);
    if (!Number.isFinite(commissionValue) || commissionValue < 0 || (commissionType === 'percent' && commissionValue > 100)) {
      return res.status(400).json({ error: 'Enter a valid commission rate. Percentage must be between 0 and 100.' });
    }
    const updated = await prisma.serviceTechnician.updateMany({
      where: { id: req.params.id, tenantId: tenantId(req), isActive: true },
      data: { commissionType, commissionValue },
    });
    if (!updated.count) return res.status(404).json({ error: 'Active stylist not found.' });
    res.json({ id: req.params.id, commissionType, commissionValue });
  } catch {
    res.status(500).json({ error: 'Could not save commission rule.' });
  }
});

router.get('/commissions', requirePermission('canViewSalonCommission'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const where = { tenantId: tenantId(req) };
    if (req.query.status && ['pending', 'approved', 'voided', 'included_in_payroll'].includes(String(req.query.status))) where.status = String(req.query.status);
    const [commissions, technicians] = await Promise.all([
      prisma.salonCommission.findMany({ where, include: { appointment: { select: { customerName: true, scheduledDate: true, scheduledTime: true, status: true, branch: { select: { name: true } } } } }, orderBy: { completedAt: 'desc' } }),
      prisma.serviceTechnician.findMany({ where: { tenantId: tenantId(req), isActive: true }, select: { id: true, name: true, employeeId: true, commissionType: true, commissionValue: true }, orderBy: { name: 'asc' } }),
    ]);
    res.json({ commissions, technicians });
  } catch {
    res.status(500).json({ error: 'Could not load commission records.' });
  }
});

router.get('/payment-accounts', loadUserPermissions, requirePermission('canPaySalonCommission'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const accounts = await prisma.cashAccount.findMany({ where: { tenantId: tenantId(req), isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, type: true, balance: true, branchId: true } });
    res.json(accounts.filter(account => canUseTransactionAccountForPayment(req, account, account.type)));
  } catch { res.status(500).json({ error: 'Could not load authorized payout accounts.' }); }
});

router.get('/commissions/eligible', requirePermission('canIncludeSalonCommissionInPayroll'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const employeeId = String(req.query.employeeId || '').trim();
    const period = String(req.query.period || '').trim();
    if (!employeeId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return res.status(400).json({ error: 'Choose an employee and payroll month.' });
    const periodStart = new Date(`${period}-01T00:00:00.000Z`);
    const periodEnd = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + 1, 1));
    const commissions = await prisma.salonCommission.findMany({
      where: { tenantId: tenantId(req), status: 'approved', completedAt: { gte: periodStart, lt: periodEnd }, stylist: { employeeId } },
      select: { id: true, commissionAmount: true, serviceName: true, stylistName: true, workerRole: true, completedAt: true },
      orderBy: { completedAt: 'asc' },
    });
    res.json({ commissions, total: commissions.reduce((sum, item) => sum + Number(item.commissionAmount || 0), 0) });
  } catch {
    res.status(500).json({ error: 'Could not load approved commissions for payroll.' });
  }
});

router.post('/commissions/:id/approve', requirePermission('canApproveSalonCommission'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const changed = await prisma.salonCommission.updateMany({ where: { id: req.params.id, tenantId: tenantId(req), status: 'pending' }, data: { status: 'approved' } });
    if (!changed.count) return res.status(409).json({ error: 'This commission is no longer pending approval.' });
    res.json(await prisma.salonCommission.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) } }));
  } catch {
    res.status(500).json({ error: 'Could not approve commission.' });
  }
});

async function ensureSalonCommissionExpenseAccount(tx, tenantId) {
  const marker = 'JibuSales system accounting role: salonCommissionExpenseAccountId';
  const existing = await tx.account.findFirst({ where: { tenantId, description: { contains: marker } }, include: { _count: { select: { children: true } } } });
  if (existing) {
    if (!existing.isActive || !['expense', 'expenses'].includes(String(existing.type).toLowerCase()) || existing.parentId || existing._count.children || linkedCashAccountId(existing)) {
      throw Object.assign(new Error('The Salon commission expense account is not an active postable expense account. Ask an accounting administrator to review it.'), { statusCode: 409 });
    }
    return existing;
  }
  const rows = await tx.account.findMany({ where: { tenantId }, select: { code: true } });
  const used = new Set(rows.map(row => row.code));
  const base = 'SYS-SALON-COMMISSION-EXP';
  let code = base, suffix = 1;
  while (used.has(code)) code = `${base}-${suffix++}`;
  return tx.account.create({ data: { tenantId, code, name: 'Stylist Commission Expense (JibuSales)', type: 'expense', subType: 'operating_expense', isActive: true, isSystemManaged: true, description: marker } });
}

async function ensureSalonCashLedgerAccount(tx, tenantId, cashAccount) {
  const marker = cashAccountMarker(cashAccount.id);
  let account = await tx.account.findFirst({ where: { tenantId, description: { contains: marker } } });
  if (account && (account.type !== 'asset' || linkedCashAccountId(account) !== cashAccount.id)) {
    throw Object.assign(new Error('The selected transaction account has an invalid accounting link.'), { statusCode: 409 });
  }
  if (!account) {
    const base = `TX-${cashAccount.id.slice(-8).toUpperCase()}`;
    let code = base, suffix = 1;
    while (await tx.account.findFirst({ where: { tenantId, code }, select: { id: true } })) code = `${base}-${suffix++}`;
    account = await tx.account.create({ data: { tenantId, code, name: cashAccount.name, type: 'asset', subType: `transaction_${cashAccount.type}`, balance: cashAccount.balance, branchId: cashAccount.branchId, isSystemManaged: true, description: `Linked transaction account ${marker}` } });
  }
  return account;
}

router.post('/commissions/:id/pay', loadUserPermissions, requirePermission('canPaySalonCommission'), requireFeature('salon.stylist_commissions'), async (req, res) => {
  try {
    const id = req.params.id;
    const cashAccountId = String(req.body.cashAccountId || '').trim();
    const paymentReference = String(req.body.reference || '').trim().slice(0, 120) || `SALON-COM-${id}`;
    if (!cashAccountId) return res.status(400).json({ error: 'Select a transaction account for this commission payment.' });

    const result = await prisma.$transaction(async tx => {
      const commission = await tx.salonCommission.findFirst({ where: { id, tenantId: tenantId(req) }, include: { appointment: { select: { branchId: true } } } });
      if (!commission) throw Object.assign(new Error('Commission record not found.'), { statusCode: 404 });
      if (commission.status !== 'approved' || commission.paymentJournalEntryId) throw Object.assign(new Error('Only approved, unpaid commissions can be paid directly.'), { statusCode: 409 });
      const cashAccount = await tx.cashAccount.findFirst({ where: { id: cashAccountId, tenantId: tenantId(req), isActive: true } });
      if (!cashAccount) throw Object.assign(new Error('Select an active transaction account belonging to this business.'), { statusCode: 400 });
      if (!canUseTransactionAccountForPayment(req, cashAccount, cashAccount.type)) throw Object.assign(new Error('You do not have permission to pay from this transaction account.'), { statusCode: 403 });
      const cashLedgerAccount = await ensureSalonCashLedgerAccount(tx, tenantId(req), cashAccount);
      await hrAccountingService.requirePaymentAccountForMethod(tx, tenantId(req), cashLedgerAccount.id, cashAccount.type, 'stylist commission payment', req.user.id);
      const expenseAccount = await ensureSalonCommissionExpenseAccount(tx, tenantId(req));
      const journal = await hrAccountingService.createJournal({
        tx,
        tenantId: tenantId(req),
        branchId: commission.appointment?.branchId || cashAccount.branchId || null,
        description: `Salon team commission paid to ${commission.stylistName}`,
        reference: paymentReference,
        sourceType: 'SALON_COMMISSION_DIRECT_PAYOUT',
        sourceId: commission.id,
        userId: req.user.id,
        lines: [
          { accountId: expenseAccount.id, debit: commission.commissionAmount, credit: 0, description: `Commission for ${commission.serviceName} - ${commission.stylistName}` },
          { accountId: cashLedgerAccount.id, debit: 0, credit: commission.commissionAmount, description: `Commission payout from ${cashAccount.name}` },
        ],
      });
      const journalEntry = journal?.journalEntry;
      if (!journalEntry?.id) throw Object.assign(new Error('The commission payment could not be posted to the general ledger.'), { statusCode: 409 });
      const updated = await tx.salonCommission.updateMany({
        where: { id: commission.id, tenantId: tenantId(req), status: 'approved', paymentJournalEntryId: null },
        data: { status: 'paid_directly', paymentJournalEntryId: journalEntry.id, paidAt: new Date(), paidByUserId: req.user.id, paymentAccountId: cashAccount.id, paymentMethod: cashAccount.type, paymentReference },
      });
      if (!updated.count) throw Object.assign(new Error('This commission was paid or changed by another user. Refresh and review its status.'), { statusCode: 409 });
      return { commission: await tx.salonCommission.findUnique({ where: { id: commission.id } }), journalEntry };
    }, { isolationLevel: 'Serializable', timeout: 30000 });
    res.json(result);
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message || 'Could not pay salon team commission.' });
  }
});

// =====================================================
// ONLINE BOOKING SETTINGS
// =====================================================
const BOOKING_DEFAULTS = { onlineBookingEnabled: false, bookingWindowDays: 30, slotIntervalMinutes: 30, minAdvanceMinutes: 120, allowStylistChoice: true, autoAssignChair: false, bookingInstructions: null };

router.get('/booking-settings', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist', 'canViewSalonAssistant', 'canAssignSalonAssistant']), requireFeature('salon.online_booking'), async (req, res) => {
  try {
    const [settings, tenant] = await Promise.all([
      prisma.salonBookingSettings.findUnique({ where: { tenantId: tenantId(req) } }),
      prisma.tenant.findUnique({ where: { id: tenantId(req) }, select: { slug: true, name: true } }),
    ]);
    res.json({ ...(settings || BOOKING_DEFAULTS), bookingUrl: tenant?.slug ? `/book/${tenant.slug}` : null });
  } catch { res.status(500).json({ error: 'Could not load booking settings.' }); }
});

router.put('/booking-settings', requirePermission('canEditSalonStylist'), requireFeature('salon.online_booking'), async (req, res) => {
  try {
    const body = req.body || {};
    const data = {};
    if (body.onlineBookingEnabled !== undefined) data.onlineBookingEnabled = Boolean(body.onlineBookingEnabled);
    if (body.bookingWindowDays !== undefined) {
      const days = Number(body.bookingWindowDays);
      if (!Number.isInteger(days) || days < 1 || days > 365) return res.status(400).json({ error: 'Booking window must be between 1 and 365 days.' });
      data.bookingWindowDays = days;
    }
    if (body.slotIntervalMinutes !== undefined) {
      const interval = Number(body.slotIntervalMinutes);
      if (!Number.isInteger(interval) || interval < 5 || interval > 240 || interval % 5 !== 0) return res.status(400).json({ error: 'Slot interval must be a multiple of 5 between 5 and 240 minutes.' });
      data.slotIntervalMinutes = interval;
    }
    if (body.minAdvanceMinutes !== undefined) {
      const advance = Number(body.minAdvanceMinutes);
      if (!Number.isInteger(advance) || advance < 0 || advance > 10080) return res.status(400).json({ error: 'Minimum advance must be between 0 and 10080 minutes.' });
      data.minAdvanceMinutes = advance;
    }
    if (body.allowStylistChoice !== undefined) data.allowStylistChoice = Boolean(body.allowStylistChoice);
    if (body.autoAssignChair !== undefined) data.autoAssignChair = Boolean(body.autoAssignChair);
    if (body.bookingInstructions !== undefined) data.bookingInstructions = String(body.bookingInstructions || '').trim().slice(0, 1000) || null;
    const settings = await prisma.salonBookingSettings.upsert({
      where: { tenantId: tenantId(req) },
      create: { tenantId: tenantId(req), ...BOOKING_DEFAULTS, ...data },
      update: data,
    });
    res.json(settings);
  } catch { res.status(500).json({ error: 'Could not save booking settings.' }); }
});

// =====================================================
// TEAM SCHEDULES (working hours + time off)
// =====================================================
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

async function findTenantTechnician(req, id) {
  return prisma.serviceTechnician.findFirst({ where: { id, tenantId: tenantId(req), isActive: true }, select: { id: true, name: true, role: true } });
}

router.get('/technicians/:id/schedule', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist', 'canViewSalonAssistant', 'canAssignSalonAssistant']), async (req, res) => {
  try {
    const technician = await findTenantTechnician(req, req.params.id);
    if (!technician) return res.status(404).json({ error: 'Team member not found.' });
    if (!hasSalonPermission(req, salonRolePermission(technician.role, 'View')) && !hasSalonPermission(req, salonRolePermission(technician.role, 'Assign'))) return res.status(403).json({ error: 'You do not have permission to view this team schedule.' });
    const [workingHours, timeOffs] = await Promise.all([
      prisma.salonWorkingHours.findMany({ where: { tenantId: tenantId(req), technicianId: technician.id }, orderBy: { dayOfWeek: 'asc' } }),
      prisma.salonTimeOff.findMany({ where: { tenantId: tenantId(req), technicianId: technician.id, isActive: true, endDate: { gte: new Date() } }, orderBy: { startDate: 'asc' } }),
    ]);
    res.json({ technician, workingHours, timeOffs });
  } catch { res.status(500).json({ error: 'Could not load team schedule.' }); }
});

router.put('/technicians/:id/working-hours', requireAnyPermission(['canEditSalonStylist', 'canEditSalonAssistant']), async (req, res) => {
  try {
    const technician = await findTenantTechnician(req, req.params.id);
    if (!technician) return res.status(404).json({ error: 'Team member not found.' });
    if (!hasSalonPermission(req, salonRolePermission(technician.role, 'Edit'))) return res.status(403).json({ error: 'You do not have permission to edit this team schedule.' });
    const days = Array.isArray(req.body?.days) ? req.body.days : null;
    if (!days) return res.status(400).json({ error: 'Send a days array with startTime and endTime per weekday.' });
    const cleaned = [];
    for (const row of days) {
      const dayOfWeek = Number(row.dayOfWeek);
      const startTime = String(row.startTime || '').trim();
      const endTime = String(row.endTime || '').trim();
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return res.status(400).json({ error: 'Weekday must be between 0 (Sunday) and 6 (Saturday).' });
      if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) return res.status(400).json({ error: 'Working hours must use HH:MM 24-hour time.' });
      if (timeToMinutes(endTime) <= timeToMinutes(startTime)) return res.status(400).json({ error: 'End time must be after start time.' });
      const breakStart = row.breakStart ? String(row.breakStart).trim() : null;
      const breakEnd = row.breakEnd ? String(row.breakEnd).trim() : null;
      if ((breakStart && !TIME_RE.test(breakStart)) || (breakEnd && !TIME_RE.test(breakEnd))) return res.status(400).json({ error: 'Break times must use HH:MM 24-hour time.' });
      if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) return res.status(400).json({ error: 'Provide both break start and break end, or neither.' });
      cleaned.push({ tenantId: tenantId(req), technicianId: technician.id, dayOfWeek, startTime, endTime, breakStart, breakEnd });
    }
    const uniqueDays = new Set(cleaned.map(row => row.dayOfWeek));
    if (uniqueDays.size !== cleaned.length) return res.status(400).json({ error: 'Each weekday can only appear once.' });
    await prisma.$transaction(async tx => {
      await tx.salonWorkingHours.deleteMany({ where: { tenantId: tenantId(req), technicianId: technician.id } });
      if (cleaned.length) await tx.salonWorkingHours.createMany({ data: cleaned });
    });
    const workingHours = await prisma.salonWorkingHours.findMany({ where: { tenantId: tenantId(req), technicianId: technician.id }, orderBy: { dayOfWeek: 'asc' } });
    res.json({ workingHours });
  } catch { res.status(500).json({ error: 'Could not save working hours.' }); }
});

router.get('/time-off', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist', 'canViewSalonAssistant', 'canAssignSalonAssistant']), async (req, res) => {
  try {
    const technicianId = String(req.query.technicianId || '').trim() || undefined;
    const showStylists = ['View', 'Assign', 'Edit', 'Deactivate'].some(action => hasSalonPermission(req, `can${action}SalonStylist`));
    const showAssistants = ['View', 'Assign', 'Edit', 'Deactivate'].some(action => hasSalonPermission(req, `can${action}SalonAssistant`));
    const team = await prisma.serviceTechnician.findMany({
      where: { tenantId: tenantId(req), ...(technicianId ? { id: technicianId } : {}) },
      select: { id: true, role: true },
    });
    const visibleTechnicianIds = team
      .filter(person => (showAssistants && isSalonAssistantRole(person.role)) || (showStylists && !isSalonAssistantRole(person.role)))
      .map(person => person.id);
    if (technicianId && !visibleTechnicianIds.includes(technicianId)) return res.status(403).json({ error: 'You do not have permission to view this team member’s time off.' });
    if (!visibleTechnicianIds.length) return res.json([]);
    const timeOffs = await prisma.salonTimeOff.findMany({
      where: { tenantId: tenantId(req), isActive: true, technicianId: { in: visibleTechnicianIds } },
      include: { technician: { select: { id: true, name: true } } },
      orderBy: { startDate: 'asc' },
      take: 200,
    });
    res.json(timeOffs);
  } catch { res.status(500).json({ error: 'Could not load time off records.' }); }
});

router.post('/time-off', requireAnyPermission(['canEditSalonStylist', 'canEditSalonAssistant']), async (req, res) => {
  try {
    const technician = await findTenantTechnician(req, req.body?.technicianId);
    if (!technician) return res.status(400).json({ error: 'Choose an active team member belonging to this business.' });
    if (!hasSalonPermission(req, salonRolePermission(technician.role, 'Edit'))) return res.status(403).json({ error: 'You do not have permission to edit this team member’s time off.' });
    const startDate = new Date(req.body?.startDate);
    const endDate = new Date(req.body?.endDate || req.body?.startDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return res.status(400).json({ error: 'Enter valid start and end dates.' });
    if (endDate < startDate) return res.status(400).json({ error: 'End date cannot be before the start date.' });
    const timeOff = await prisma.salonTimeOff.create({ data: {
      tenantId: tenantId(req), technicianId: technician.id, startDate, endDate,
      reason: String(req.body?.reason || '').trim().slice(0, 300) || null,
      createdByUserId: req.user?.id || null,
    } });
    res.status(201).json(timeOff);
  } catch { res.status(500).json({ error: 'Could not save time off.' }); }
});

router.delete('/time-off/:id', requireAnyPermission(['canEditSalonStylist', 'canEditSalonAssistant']), async (req, res) => {
  try {
    const timeOff = await prisma.salonTimeOff.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) }, include: { technician: { select: { role: true } } } });
    if (!timeOff) return res.status(404).json({ error: 'Time off record not found.' });
    if (!hasSalonPermission(req, salonRolePermission(timeOff.technician.role, 'Edit'))) return res.status(403).json({ error: 'You do not have permission to edit this team member’s time off.' });
    const result = await prisma.salonTimeOff.updateMany({ where: { id: req.params.id, tenantId: tenantId(req) }, data: { isActive: false } });
    if (!result.count) return res.status(404).json({ error: 'Time off record not found.' });
    res.json({ message: 'Time off removed.' });
  } catch { res.status(500).json({ error: 'Could not remove time off.' }); }
});

// =====================================================
// AVAILABILITY PREVIEW (staff)
// =====================================================
router.get('/availability', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist']), requireFeature('salon.online_booking'), async (req, res) => {
  try {
    const date = String(req.query.date || '').slice(0, 10);
    const productId = String(req.query.productId || '').trim() || null;
    const technicianId = String(req.query.technicianId || '').trim() || null;
    const day = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(day.getTime())) return res.status(400).json({ error: 'Enter a valid date.' });
    const [settings, product, technicians, workingHours] = await Promise.all([
      prisma.salonBookingSettings.findUnique({ where: { tenantId: tenantId(req) } }),
      productId ? prisma.product.findFirst({ where: { id: productId, tenantId: tenantId(req), isActive: true, itemType: 'service' }, select: { id: true, estimatedHours: true } }) : null,
      prisma.serviceTechnician.findMany({ where: { tenantId: tenantId(req), isActive: true, ...(technicianId ? { id: technicianId } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.salonWorkingHours.findMany({ where: { tenantId: tenantId(req) } }),
    ]);
    if (productId && !product) return res.status(404).json({ error: 'Service not found.' });
    const durationMinutes = product ? Math.max(15, Math.round((product.estimatedHours || 1) * 60)) : 60;
    const interval = settings?.slotIntervalMinutes || BOOKING_DEFAULTS.slotIntervalMinutes;
    const minAdvance = settings?.minAdvanceMinutes ?? BOOKING_DEFAULTS.minAdvanceMinutes;
    const windowDays = settings?.bookingWindowDays ?? BOOKING_DEFAULTS.bookingWindowDays;
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    if (day < today || day.getTime() - today.getTime() > windowDays * 86400000) return res.status(400).json({ error: 'Choose a date inside the booking window.' });

    const earliest = new Date(Date.now() + minAdvance * 60000);
    const sameDay = earliest.toISOString().slice(0, 10) === date;
    const minStartMinute = sameDay ? earliest.getUTCHours() * 60 + earliest.getUTCMinutes() : null;

    const perTech = await Promise.all(technicians.map(async tech => ({
      id: tech.id,
      name: tech.name,
      slots: await technicianAvailableSlots(prisma, { tenantId: tenantId(req), technicianId: tech.id, day, durationMinutes, intervalMinutes: interval, minStartMinute, workingHours: workingHours.filter(row => row.technicianId === tech.id) }),
    })));
    const byTime = new Map();
    for (const tech of perTech) {
      for (const slot of tech.slots) {
        if (!byTime.has(slot)) byTime.set(slot, []);
        byTime.get(slot).push({ id: tech.id, name: tech.name });
      }
    }
    const slots = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([minutes, techs]) => ({ time: minutesToTime(minutes), technicians: techs }));
    res.json({ date, durationMinutes, intervalMinutes: interval, slots });
  } catch (error) { res.status(error.statusCode || 500).json({ error: error.message || 'Could not load availability.' }); }
});

// =====================================================
// WAITLIST
// =====================================================
router.get('/waitlist', requireAnyPermission(['canViewSalonStylist', 'canAssignSalonStylist']), async (req, res) => {
  try {
    const status = String(req.query.status || 'waiting');
    const entries = await prisma.salonWaitlistEntry.findMany({
      where: { tenantId: tenantId(req), ...(status !== 'all' ? { status } : {}) },
      include: { product: { select: { id: true, name: true } }, customer: { select: { id: true, name: true, phone: true } } },
      orderBy: [{ preferredDate: 'asc' }, { createdAt: 'asc' }],
      take: 300,
    });
    res.json(entries);
  } catch { res.status(500).json({ error: 'Could not load the waitlist.' }); }
});

router.post('/waitlist', requireAnyPermission(['canCreateSalonStylist', 'canAssignSalonStylist']), async (req, res) => {
  try {
    const customerName = String(req.body?.customerName || '').trim();
    if (!customerName) return res.status(400).json({ error: 'Customer name is required.' });
    const productId = String(req.body?.productId || '').trim() || null;
    if (productId && !await prisma.product.findFirst({ where: { id: productId, tenantId: tenantId(req), isActive: true }, select: { id: true } })) return res.status(400).json({ error: 'Choose a service belonging to this business.' });
    const preferredDate = req.body?.preferredDate ? new Date(req.body.preferredDate) : null;
    if (preferredDate && Number.isNaN(preferredDate.getTime())) return res.status(400).json({ error: 'Enter a valid preferred date.' });
    const entry = await prisma.salonWaitlistEntry.create({ data: {
      tenantId: tenantId(req),
      customerName: customerName.slice(0, 160),
      customerPhone: String(req.body?.customerPhone || '').trim().slice(0, 60) || null,
      customerEmail: String(req.body?.customerEmail || '').trim().slice(0, 160) || null,
      productId,
      preferredDate,
      preferredTime: String(req.body?.preferredTime || '').trim().slice(0, 10) || null,
      notes: String(req.body?.notes || '').trim().slice(0, 500) || null,
      source: 'staff',
    } });
    res.status(201).json(entry);
  } catch { res.status(500).json({ error: 'Could not add to the waitlist.' }); }
});

router.put('/waitlist/:id', requireAnyPermission(['canEditSalonStylist', 'canAssignSalonStylist']), async (req, res) => {
  try {
    const existing = await prisma.salonWaitlistEntry.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) } });
    if (!existing) return res.status(404).json({ error: 'Waitlist entry not found.' });
    const status = req.body?.status;
    if (status !== undefined && !['waiting', 'offered', 'booked', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid waitlist status.' });
    const entry = await prisma.salonWaitlistEntry.update({ where: { id: existing.id }, data: {
      ...(status !== undefined && { status }),
      ...(req.body?.staffNotes !== undefined && { staffNotes: String(req.body.staffNotes || '').trim().slice(0, 500) || null }),
    } });
    res.json(entry);
  } catch { res.status(500).json({ error: 'Could not update the waitlist entry.' }); }
});

// =====================================================
// SERVICE PACKAGES
// =====================================================
router.get('/packages', requirePermission('canViewSalonPackages'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const [packages, purchases] = await Promise.all([
      prisma.salonServicePackage.findMany({
        where: { tenantId: tenantId(req) },
        include: { product: { select: { id: true, name: true, price: true } }, branch: { select: { id: true, name: true } }, _count: { select: { purchases: true } } },
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      }),
      prisma.salonPackagePurchase.findMany({
        where: { tenantId: tenantId(req) },
        include: { package: { select: { id: true, name: true, product: { select: { name: true } } } }, customer: { select: { id: true, name: true, phone: true } } },
        orderBy: { purchasedAt: 'desc' },
        take: 200,
      }),
    ]);
    res.json({ packages, purchases });
  } catch { res.status(500).json({ error: 'Could not load service packages.' }); }
});

router.post('/packages', requirePermission('canCreateSalonPackages'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const productId = String(req.body?.productId || '').trim();
    const sessionsTotal = Number(req.body?.sessionsTotal);
    const price = Number(req.body?.price);
    if (!name) return res.status(400).json({ error: 'Package name is required.' });
    if (!productId) return res.status(400).json({ error: 'Choose the service each session covers.' });
    const product = await prisma.product.findFirst({ where: { id: productId, tenantId: tenantId(req), isActive: true, itemType: 'service' }, select: { id: true } });
    if (!product) return res.status(400).json({ error: 'Choose an active service belonging to this business.' });
    if (!Number.isInteger(sessionsTotal) || sessionsTotal < 1 || sessionsTotal > 500) return res.status(400).json({ error: 'Sessions must be a whole number between 1 and 500.' });
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Enter a valid package price.' });
    const validityDays = req.body?.validityDays === null || req.body?.validityDays === undefined || req.body?.validityDays === '' ? null : Number(req.body.validityDays);
    if (validityDays !== null && (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650)) return res.status(400).json({ error: 'Validity must be a whole number of days, or empty for no expiry.' });
    const branchId = String(req.body?.branchId || '').trim() || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    const pkg = await prisma.salonServicePackage.create({ data: {
      tenantId: tenantId(req), branchId, productId, name: name.slice(0, 160),
      description: String(req.body?.description || '').trim().slice(0, 1000) || null,
      sessionsTotal, price, validityDays,
    } });
    res.status(201).json(pkg);
  } catch { res.status(500).json({ error: 'Could not create the package.' }); }
});

router.put('/packages/:id', requirePermission('canEditSalonPackages'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const existing = await prisma.salonServicePackage.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) } });
    if (!existing) return res.status(404).json({ error: 'Package not found.' });
    const data = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Package name is required.' });
      data.name = name.slice(0, 160);
    }
    if (req.body?.description !== undefined) data.description = String(req.body.description || '').trim().slice(0, 1000) || null;
    if (req.body?.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Enter a valid package price.' });
      data.price = price;
    }
    if (req.body?.validityDays !== undefined) {
      const validityDays = req.body.validityDays === null || req.body.validityDays === '' ? null : Number(req.body.validityDays);
      if (validityDays !== null && (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650)) return res.status(400).json({ error: 'Validity must be a whole number of days, or empty for no expiry.' });
      data.validityDays = validityDays;
    }
    if (req.body?.isActive !== undefined) data.isActive = Boolean(req.body.isActive);
    const pkg = await prisma.salonServicePackage.update({ where: { id: existing.id }, data });
    res.json(pkg);
  } catch { res.status(500).json({ error: 'Could not update the package.' }); }
});

router.post('/packages/:id/deactivate', requirePermission('canEditSalonPackages'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const result = await prisma.salonServicePackage.updateMany({ where: { id: req.params.id, tenantId: tenantId(req) }, data: { isActive: false } });
    if (!result.count) return res.status(404).json({ error: 'Package not found.' });
    res.json({ message: 'Package deactivated. Existing purchases are preserved.' });
  } catch { res.status(500).json({ error: 'Could not deactivate the package.' }); }
});

router.post('/package-purchases', requirePermission('canRecordSalonPackagePurchase'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const pkg = await prisma.salonServicePackage.findFirst({ where: { id: req.body?.packageId, tenantId: tenantId(req), isActive: true }, include: { product: { select: { id: true, name: true } } } });
    if (!pkg) return res.status(400).json({ error: 'Choose an active package belonging to this business.' });
    const customerName = String(req.body?.customerName || '').trim();
    if (!customerName) return res.status(400).json({ error: 'Customer name is required.' });
    const customerPhone = String(req.body?.customerPhone || '').trim() || null;
    const customerEmail = String(req.body?.customerEmail || '').trim() || null;
    let customerId = String(req.body?.customerId || '').trim() || null;
    if (customerId) {
      const customer = await prisma.customer.findFirst({ where: { id: customerId, tenantId: tenantId(req) }, select: { id: true } });
      if (!customer) return res.status(400).json({ error: 'Choose a customer belonging to this business.' });
    } else if (customerPhone || customerEmail) {
      const existing = await prisma.customer.findFirst({
        where: { tenantId: tenantId(req), OR: [...(customerPhone ? [{ phone: customerPhone }] : []), ...(customerEmail ? [{ email: customerEmail }] : [])] },
        select: { id: true },
      });
      customerId = existing?.id || null;
    }
    const paymentMethod = String(req.body?.paymentMethod || 'cash').trim().slice(0, 40) || 'cash';
    const paymentStatus = req.body?.paymentStatus === 'credit' ? 'credit' : 'paid';
    const expiresAt = pkg.validityDays ? new Date(Date.now() + pkg.validityDays * 86400000) : null;
    const purchase = await prisma.salonPackagePurchase.create({ data: {
      tenantId: tenantId(req), packageId: pkg.id, customerId,
      customerName: customerName.slice(0, 160), customerPhone, customerEmail,
      sessionsTotal: pkg.sessionsTotal, sessionsRemaining: pkg.sessionsTotal,
      price: Number.isFinite(Number(req.body?.price)) ? Number(req.body.price) : pkg.price,
      paymentMethod, paymentStatus, expiresAt,
      notes: String(req.body?.notes || '').trim().slice(0, 500) || null,
    } });
    res.status(201).json({ ...purchase, package: { id: pkg.id, name: pkg.name, productName: pkg.product.name } });
  } catch { res.status(500).json({ error: 'Could not record the package purchase.' }); }
});

router.post('/package-purchases/:id/cancel', requirePermission('canCancelSalonPackagePurchase'), requireFeature('salon.packages'), async (req, res) => {
  try {
    const purchase = await prisma.salonPackagePurchase.findFirst({ where: { id: req.params.id, tenantId: tenantId(req) }, include: { redemptions: { select: { id: true } } } });
    if (!purchase) return res.status(404).json({ error: 'Package purchase not found.' });
    if (purchase.status !== 'active') return res.status(409).json({ error: 'Only active packages can be cancelled.' });
    if (purchase.redemptions.length) return res.status(409).json({ error: 'This package already has redeemed sessions and cannot be cancelled.' });
    await prisma.salonPackagePurchase.update({ where: { id: purchase.id }, data: { status: 'cancelled' } });
    res.json({ message: 'Package purchase cancelled.' });
  } catch { res.status(500).json({ error: 'Could not cancel the package purchase.' }); }
});

// Active package sessions a customer can redeem, used when booking/completing.
router.get('/package-purchases/eligible', requireAnyPermission(['canViewSalonPackages', 'canAssignSalonStylist']), requireFeature('salon.packages'), async (req, res) => {
  try {
    const customerId = String(req.query.customerId || '').trim();
    const productId = String(req.query.productId || '').trim();
    if (!customerId) return res.status(400).json({ error: 'Choose a customer.' });
    const now = new Date();
    const purchases = await prisma.salonPackagePurchase.findMany({
      where: {
        tenantId: tenantId(req), customerId, status: 'active', sessionsRemaining: { gt: 0 },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        ...(productId ? { package: { productId } } : {}),
      },
      include: { package: { select: { id: true, name: true, productId: true, product: { select: { name: true } } } } },
      orderBy: { purchasedAt: 'asc' },
    });
    res.json(purchases);
  } catch { res.status(500).json({ error: 'Could not load eligible package sessions.' }); }
});

// =====================================================
// SALON ANALYTICS
// =====================================================
function parseReportRange(req) {
  const from = req.query.from ? new Date(`${String(req.query.from).slice(0, 10)}T00:00:00.000Z`) : new Date(Date.now() - 30 * 86400000);
  const to = req.query.to ? new Date(`${String(req.query.to).slice(0, 10)}T23:59:59.999Z`) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) return null;
  return { from, to };
}

router.get('/reports/performance', requirePermission('canViewSalonReports'), requireFeature('salon.analytics'), async (req, res) => {
  try {
    const range = parseReportRange(req);
    if (!range) return res.status(400).json({ error: 'Enter a valid date range.' });
    const appointments = await prisma.appointment.findMany({
      where: { tenantId: tenantId(req), status: { in: ['completed', 'in_progress', 'served'] }, scheduledDate: { gte: range.from, lte: range.to } },
      select: { salonStylistId: true, salonAssistantId: true, actualPrice: true, price: true, tipAmount: true, status: true },
    });
    const stylistIds = [...new Set(appointments.flatMap(a => [a.salonStylistId, a.salonAssistantId]).filter(Boolean))];
    const [stylists, commissions] = await Promise.all([
      prisma.serviceTechnician.findMany({ where: { tenantId: tenantId(req), id: { in: stylistIds } }, select: { id: true, name: true, role: true } }),
      prisma.salonCommission.findMany({ where: { tenantId: tenantId(req), status: { not: 'voided' }, completedAt: { gte: range.from, lte: range.to } }, select: { stylistId: true, workerRole: true, commissionAmount: true } }),
    ]);
    const nameById = new Map(stylists.map(s => [s.id, s]));
    const rows = new Map();
    const bucket = id => {
      if (!rows.has(id)) rows.set(id, { technicianId: id, name: nameById.get(id)?.name || 'Unassigned', role: nameById.get(id)?.role || null, appointments: 0, revenue: 0, tips: 0, completed: 0 });
      return rows.get(id);
    };
    for (const appt of appointments) {
      const revenue = Number(appt.actualPrice || appt.price || 0);
      if (appt.salonStylistId) { const row = bucket(appt.salonStylistId); row.appointments += 1; row.revenue += revenue; row.tips += Number(appt.tipAmount || 0); if (appt.status === 'completed') row.completed += 1; }
      if (appt.salonAssistantId) { const row = bucket(appt.salonAssistantId); row.appointments += 1; }
    }
    const commissionByTech = new Map();
    for (const c of commissions) {
      const id = c.stylistId || 'unknown';
      commissionByTech.set(id, (commissionByTech.get(id) || 0) + Number(c.commissionAmount || 0));
      if (!rows.has(id) && c.stylistId) bucket(c.stylistId);
    }
    const performance = [...rows.values()].map(row => ({
      ...row,
      revenue: Math.round(row.revenue * 100) / 100,
      tips: Math.round(row.tips * 100) / 100,
      averageTicket: row.appointments ? Math.round((row.revenue / row.appointments) * 100) / 100 : 0,
      commissions: Math.round((commissionByTech.get(row.technicianId) || 0) * 100) / 100,
    })).sort((a, b) => b.revenue - a.revenue);
    res.json({ from: range.from, to: range.to, performance });
  } catch { res.status(500).json({ error: 'Could not load salon performance.' }); }
});

router.get('/reports/chairs', requirePermission('canViewSalonReports'), requireFeature('salon.analytics'), async (req, res) => {
  try {
    const range = parseReportRange(req);
    if (!range) return res.status(400).json({ error: 'Enter a valid date range.' });
    const appointments = await prisma.appointment.findMany({
      where: { tenantId: tenantId(req), salonChairId: { not: null }, status: { notIn: ['cancelled', 'no_show'] }, scheduledDate: { gte: range.from, lte: range.to } },
      select: { salonChairId: true, scheduledTime: true, endTime: true, duration: true, status: true },
    });
    const chairIds = [...new Set(appointments.map(a => a.salonChairId))];
    const chairs = await prisma.salonChair.findMany({ where: { tenantId: tenantId(req), id: { in: chairIds } }, select: { id: true, name: true, code: true, branch: { select: { name: true } } } });
    const nameById = new Map(chairs.map(c => [c.id, c]));
    const endMinutes = appt => {
      const start = timeToMinutes(appt.scheduledTime);
      if (start === null) return null;
      const explicit = timeToMinutes(appt.endTime);
      if (explicit !== null) return explicit > start ? explicit : explicit + 1440;
      const match = String(appt.duration || '').match(/(\d+(?:\.\d+)?)\s*(h|hr|hour|hours|min|minute|minutes)/i);
      if (!match) return start + 60;
      const amount = Number(match[1]);
      return start + Math.round(/^(h|hr|hour|hours)$/i.test(match[2]) ? amount * 60 : amount);
    };
    const rows = new Map();
    for (const appt of appointments) {
      const start = timeToMinutes(appt.scheduledTime);
      const end = endMinutes(appt);
      if (!rows.has(appt.salonChairId)) rows.set(appt.salonChairId, { chairId: appt.salonChairId, appointments: 0, bookedMinutes: 0, completed: 0 });
      const row = rows.get(appt.salonChairId);
      row.appointments += 1;
      if (start !== null && end !== null) row.bookedMinutes += Math.max(0, end - start);
      if (appt.status === 'completed') row.completed += 1;
    }
    const days = Math.max(1, Math.round((range.to - range.from) / 86400000) + 1);
    const report = [...rows.values()].map(row => {
      const chair = nameById.get(row.chairId);
      return {
        chairId: row.chairId,
        name: chair?.name || 'Unknown chair',
        code: chair?.code || null,
        branch: chair?.branch?.name || null,
        appointments: row.appointments,
        completed: row.completed,
        bookedMinutes: row.bookedMinutes,
        bookedHours: Math.round((row.bookedMinutes / 60) * 10) / 10,
        averageMinutesPerDay: Math.round(row.bookedMinutes / days),
      };
    }).sort((a, b) => b.bookedMinutes - a.bookedMinutes);
    res.json({ from: range.from, to: range.to, days, chairs: report });
  } catch { res.status(500).json({ error: 'Could not load chair utilization.' }); }
});

router.get('/reports/overview', requirePermission('canViewSalonReports'), requireFeature('salon.analytics'), async (req, res) => {
  try {
    const range = parseReportRange(req);
    if (!range) return res.status(400).json({ error: 'Enter a valid date range.' });
    const where = { tenantId: tenantId(req), scheduledDate: { gte: range.from, lte: range.to } };
    const [byStatus, completedAppointments, tips, waitlist, packages] = await Promise.all([
      prisma.appointment.groupBy({ by: ['status'], where, _count: { _all: true } }),
      prisma.appointment.findMany({ where: { ...where, status: { in: ['completed', 'in_progress', 'served'] } }, select: { actualPrice: true, price: true } }),
      prisma.appointment.aggregate({ where, _sum: { tipAmount: true } }),
      prisma.salonWaitlistEntry.count({ where: { tenantId: tenantId(req), status: 'waiting' } }),
      prisma.salonPackagePurchase.aggregate({ where: { tenantId: tenantId(req), status: 'active' }, _sum: { sessionsRemaining: true }, _count: { _all: true } }),
    ]);
    const statusCounts = Object.fromEntries(byStatus.map(row => [row.status, row._count._all]));
    const revenue = completedAppointments.reduce((sum, appt) => sum + Number(appt.actualPrice || appt.price || 0), 0);
    res.json({
      from: range.from, to: range.to,
      appointments: byStatus.reduce((sum, row) => sum + row._count._all, 0),
      statusCounts,
      revenue: Math.round(revenue * 100) / 100,
      tips: Math.round(Number(tips._sum.tipAmount || 0) * 100) / 100,
      waitlistWaiting: waitlist,
      activePackages: packages._count._all,
      sessionsRemaining: packages._sum.sessionsRemaining || 0,
    });
  } catch { res.status(500).json({ error: 'Could not load salon overview.' }); }
});

export default router;
