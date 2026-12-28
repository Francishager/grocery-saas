import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import prisma from '../src/db.js';
import { authenticateToken, requireAnyPermission, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { requireTransactionQuota } from '../middleware/transactionQuota.js';
import { addHospitalCharge, getBillingRules } from '../src/utils/hospitalCharges.js';

const router = Router();
const tenantId = req => req.user.tenantId || req.user.tenant_id || req.user.business_id;
const id = () => randomUUID();
const text = value => String(value ?? '').trim();
const fail = (res, error, fallback) => {
  console.error(fallback, error?.code || error?.message || error);
  return res.status(error?.statusCode || 500).json({ error: error?.statusCode ? error.message : fallback });
};
const vitalInt = value => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const vitalNum = value => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const encounterVitals = body => ({
  bpSystolic: vitalInt(body.bpSystolic),
  bpDiastolic: vitalInt(body.bpDiastolic),
  temperature: vitalNum(body.temperature),
  pulse: vitalInt(body.pulse),
  respiratoryRate: vitalInt(body.respiratoryRate),
  spo2: vitalInt(body.spo2),
  weightKg: vitalNum(body.weightKg),
  heightCm: vitalNum(body.heightCm),
  followUpDate: body.followUpDate ? (new Date(body.followUpDate).toISOString().slice(0, 10)) : null,
});

// Medical record numbers look like "TH-20241228-0007": a short facility code
// derived from the tenant name, the registration date, and a per-tenant
// sequence. The (tenantId, medicalRecordNo) unique constraint guarantees
// uniqueness; retries absorb concurrent registrations.
const nextMedicalRecordNo = async tenant => {
  const tenantRow = await prisma.tenant.findUnique({ where: { id: tenant }, select: { name: true } });
  const words = String(tenantRow?.name || 'CLINIC').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const code = (words.length > 1 ? words.slice(0, 2).map(word => word[0]).join('') : (words[0] || 'CLINIC').slice(0, 4)) || 'CLINIC';
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `${code}-${datePart}`;
  for (let attempt = 1; attempt <= 8; attempt++) {
    const rows = await prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_patient_profiles WHERE "tenantId" = ${tenant}`;
    const candidate = `${prefix}-${String(Number(rows[0]?.count || 0) + attempt).padStart(4, '0')}`;
    const existing = await prisma.$queryRaw`SELECT 1 FROM clinic_patient_profiles WHERE "tenantId" = ${tenant} AND "medicalRecordNo" = ${candidate} LIMIT 1`;
    if (!existing.length) return candidate;
  }
  return `${prefix}-${Date.now().toString(36).toUpperCase()}`;
};

router.use(authenticateToken, requireTenant, requireFeature('clinic_management'));

router.get('/dashboard', requirePermission('canViewClinic'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [patients, appointments, encounters, prescriptions, followUps, labOrders] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_patient_profiles WHERE "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_appointments WHERE "tenantId" = ${tenant} AND status = 'scheduled' AND "startsAt" >= CURRENT_DATE AND "startsAt" < CURRENT_DATE + INTERVAL '1 day'`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_encounters WHERE "tenantId" = ${tenant} AND "createdAt" >= CURRENT_DATE`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_prescriptions WHERE "tenantId" = ${tenant} AND status IN ('open', 'partially_dispensed')`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_encounters WHERE "tenantId" = ${tenant} AND "followUpDate" IS NOT NULL AND "followUpDate" <= CURRENT_DATE + 7`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_lab_orders WHERE "tenantId" = ${tenant} AND status IN ('ordered', 'sample_collected')`,
    ]);
    res.json({ patients: patients[0]?.count || 0, appointmentsToday: appointments[0]?.count || 0, encountersToday: encounters[0]?.count || 0, openPrescriptions: prescriptions[0]?.count || 0, followUpsDue: followUps[0]?.count || 0, pendingLabOrders: labOrders[0]?.count || 0 });
  } catch (error) { fail(res, error, 'Could not load clinic summary.'); }
});

router.get('/reports', requirePermission('canViewClinicReports'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? new Date(`${req.query.from}T00:00:00.000Z`) : new Date('1970-01-01T00:00:00.000Z');
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? new Date(`${req.query.to}T00:00:00.000Z`) : new Date('2100-01-01T00:00:00.000Z');
    to.setUTCDate(to.getUTCDate() + 1);
    const [patients, appointmentStatus, encounterCount, prescriptionStatus] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_patient_profiles WHERE "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM clinic_appointments WHERE "tenantId" = ${tenant} AND "startsAt" >= ${from} AND "startsAt" < ${to} GROUP BY status ORDER BY status`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM clinic_encounters WHERE "tenantId" = ${tenant} AND "createdAt" >= ${from} AND "createdAt" < ${to}`,
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM clinic_prescriptions WHERE "tenantId" = ${tenant} AND "createdAt" >= ${from} AND "createdAt" < ${to} GROUP BY status ORDER BY status`,
    ]);
    res.json({ summary: { patients: patients[0]?.count || 0, appointments: appointmentStatus.reduce((sum, row) => sum + Number(row.count || 0), 0), encounters: encounterCount[0]?.count || 0, prescriptions: prescriptionStatus.reduce((sum, row) => sum + Number(row.count || 0), 0) }, appointmentsByStatus: appointmentStatus, prescriptionsByStatus: prescriptionStatus, period: { from: req.query.from || null, to: req.query.to || null } });
  } catch (error) { fail(res, error, 'Could not load clinic reports.'); }
});

router.get('/patients', requireAnyPermission(['canViewClinicPatients', 'canEditClinicPatients', 'canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions']), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT p.id, p."customerId", p."medicalRecordNo", p."dateOfBirth", p.gender, p."bloodGroup", p.allergies, p."emergencyContact", p."emergencyPhone", p."nationalId", p."insuranceProvider", p."insuranceNumber", p."chronicConditions", p."createdAt", c.name, c.phone, c.email, c.address FROM clinic_patient_profiles p JOIN customers c ON c.id = p."customerId" WHERE p."tenantId" = ${tenantId(req)} ORDER BY c.name ASC LIMIT 1000`;
    res.json({ patients: rows });
  } catch (error) { fail(res, error, 'Could not load clinic patients.'); }
});

router.get('/patients/:customerId/medication-history', requirePermission('canViewClinicPrescriptions'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await prisma.$queryRaw`SELECT c.id, c.name, p."medicalRecordNo" FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${req.params.customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const prescriptions = await prisma.$queryRaw`SELECT id, reference, status, "prescriberName", notes, "createdAt" FROM clinic_prescriptions WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY "createdAt" DESC`;
    const items = await prisma.$queryRaw`SELECT i.id, i."prescriptionId", i."productId", i.quantity, i.dosage, i.frequency, i."durationDays", i.instructions, p.name AS "productName", p."baseUnit" FROM clinic_prescription_items i JOIN clinic_prescriptions r ON r.id = i."prescriptionId" JOIN products p ON p.id = i."productId" WHERE r."tenantId" = ${tenant} AND r."customerId" = ${req.params.customerId} ORDER BY i.id`;
    const events = await prisma.$queryRaw`SELECT f.id, f."prescriptionId", f."prescriptionItemId", f."quantityDispensed", f.outcome, f.reason, f."createdAt", CONCAT_WS(' ', u.fname, u.lname) AS "pharmacistName" FROM clinic_prescription_fulfillments f LEFT JOIN users u ON u.id = f."dispensedByUserId" WHERE f."tenantId" = ${tenant} AND f."prescriptionId" IN (SELECT id FROM clinic_prescriptions WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId}) ORDER BY f."createdAt"`;
    const legacy = await prisma.$queryRaw`SELECT d.id, d."prescriptionId", l."productId", SUM(l.quantity)::numeric AS quantity, d."dispensedAt" AS "createdAt", CONCAT_WS(' ', u.fname, u.lname) AS "pharmacistName" FROM pharmacy_dispenses d JOIN pharmacy_dispense_lines l ON l."dispenseId" = d.id LEFT JOIN users u ON u.id = d."dispensedByUserId" WHERE d."tenantId" = ${tenant} AND d."customerId" = ${req.params.customerId} AND NOT EXISTS (SELECT 1 FROM clinic_prescription_fulfillments f WHERE f."prescriptionId" = d."prescriptionId") GROUP BY d.id, d."prescriptionId", l."productId", d."dispensedAt", u.fname, u.lname`;
    const result = prescriptions.map(prescription => ({
      ...prescription,
      items: items.filter(item => item.prescriptionId === prescription.id).map(item => {
        const fulfillmentHistory = events.filter(event => event.prescriptionItemId === item.id);
        const legacyForItem = legacy.filter(event => event.prescriptionId === prescription.id && event.productId === item.productId);
        const dispensedQuantity = fulfillmentHistory.reduce((sum, event) => sum + Number(event.quantityDispensed), 0) + legacyForItem.reduce((sum, event) => sum + Number(event.quantity), 0);
        return { ...item, dispensedQuantity, remainingQuantity: Math.max(Number(item.quantity) - dispensedQuantity, 0), fulfillmentHistory, legacyDispenses: legacyForItem };
      }),
    }));
    res.json({ patient: patient[0], prescriptions: result });
  } catch (error) { fail(res, error, 'Could not load patient medication history.'); }
});

router.get('/catalogue', requireAnyPermission(['canCreateClinicPrescriptions', 'canViewClinicPrescriptions']), async (req, res) => {
  try {
    const medicines = await prisma.product.findMany({ where: { tenantId: tenantId(req), isActive: true, itemType: 'product' }, select: { id: true, name: true, sku: true, quantity: true, price: true, baseUnit: true, category: { select: { name: true } } }, orderBy: { name: 'asc' }, take: 2000 });
    res.json({ medicines });
  } catch (error) { fail(res, error, 'Could not load inventory items for prescriptions.'); }
});

router.get('/billing-services', requirePermission('canCreateReceivable'), requireFeature('receivables'), async (req, res) => {
  try {
    const services = await prisma.product.findMany({
      where: { tenantId: tenantId(req), isActive: true, itemType: 'service' },
      select: { id: true, name: true, price: true, category: { select: { name: true } } },
      orderBy: { name: 'asc' },
      take: 1000,
    });
    res.json({ services });
  } catch (error) { fail(res, error, 'Could not load clinic billing services.'); }
});

router.patch('/patients/:customerId', requirePermission('canEditClinicPatients'), async (req, res) => {
  const name = req.body.name === undefined ? undefined : text(req.body.name);
  if (name !== undefined && !name) return res.status(400).json({ error: 'Patient name cannot be empty.' });
  if (req.body.nationalId !== undefined && text(req.body.nationalId).length > 30) return res.status(400).json({ error: 'National ID / NHIF number is too long (30 characters max).' });
  try {
    const profile = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${req.params.customerId}`;
    if (!profile.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    await prisma.$transaction(async tx => {
      await tx.customer.updateMany({ where: { id: req.params.customerId, tenantId: tenantId(req) }, data: {
        ...(name !== undefined && { name }),
        ...(req.body.phone !== undefined && { phone: text(req.body.phone) || null }),
        ...(req.body.email !== undefined && { email: text(req.body.email) || null }),
        ...(req.body.address !== undefined && { address: text(req.body.address) || null }),
      } });
      await tx.$executeRaw`UPDATE clinic_patient_profiles SET "medicalRecordNo" = COALESCE(${req.body.medicalRecordNo === undefined ? null : text(req.body.medicalRecordNo)}, "medicalRecordNo"), "dateOfBirth" = COALESCE(${req.body.dateOfBirth === undefined ? null : req.body.dateOfBirth ? new Date(req.body.dateOfBirth) : null}, "dateOfBirth"), gender = COALESCE(${req.body.gender === undefined ? null : text(req.body.gender)}, gender), "bloodGroup" = COALESCE(${req.body.bloodGroup === undefined ? null : text(req.body.bloodGroup)}, "bloodGroup"), allergies = COALESCE(${req.body.allergies === undefined ? null : text(req.body.allergies)}, allergies), "emergencyContact" = COALESCE(${req.body.emergencyContact === undefined ? null : text(req.body.emergencyContact)}, "emergencyContact"), "emergencyPhone" = COALESCE(${req.body.emergencyPhone === undefined ? null : text(req.body.emergencyPhone)}, "emergencyPhone"), "nationalId" = COALESCE(${req.body.nationalId === undefined ? null : text(req.body.nationalId)}, "nationalId"), "insuranceProvider" = COALESCE(${req.body.insuranceProvider === undefined ? null : text(req.body.insuranceProvider)}, "insuranceProvider"), "insuranceNumber" = COALESCE(${req.body.insuranceNumber === undefined ? null : text(req.body.insuranceNumber)}, "insuranceNumber"), "chronicConditions" = COALESCE(${req.body.chronicConditions === undefined ? null : text(req.body.chronicConditions)}, "chronicConditions"), "updatedAt" = NOW() WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${req.params.customerId}`;
    });
    res.json({ message: 'Clinic patient updated.' });
  } catch (error) { fail(res, error, 'Could not update clinic patient.'); }
});

router.post('/patients', requirePermission('canCreateClinicPatients'), async (req, res) => {
  const name = text(req.body.name);
  const nationalId = text(req.body.nationalId);
  if (!name) return res.status(400).json({ error: 'Patient name is required.' });
  if (nationalId && nationalId.length > 30) return res.status(400).json({ error: 'National ID / NHIF number is too long (30 characters max).' });
  try {
    const tenant = tenantId(req);
    const medicalRecordNo = text(req.body.medicalRecordNo) || await nextMedicalRecordNo(tenant);
    let branchId = text(req.body.branchId) || req.user.branchId || req.user.branch_id || null;
    if (!branchId) {
      const assignment = await prisma.userBranch.findFirst({
        where: { userId: req.user.id, branch: { tenantId: tenant, isActive: true } },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { branchId: true },
      });
      branchId = assignment?.branchId || (await prisma.branch.findFirst({
        where: { tenantId: tenant, isActive: true },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      }))?.id || null;
    }
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenant }, select: { id: true } })) {
      return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    }
    const created = await prisma.$transaction(async tx => {
      const customer = await tx.customer.create({ data: {
        id: id(), tenantId: tenant, branchId, name, phone: text(req.body.phone) || null,
        email: text(req.body.email) || null, address: text(req.body.address) || null,
        notes: 'Clinic patient record',
      } });
      await tx.$executeRaw`INSERT INTO clinic_patient_profiles (id, "tenantId", "customerId", "medicalRecordNo", "dateOfBirth", gender, "bloodGroup", allergies, "emergencyContact", "emergencyPhone", "nationalId", "insuranceProvider", "insuranceNumber", "chronicConditions")
        VALUES (${id()}, ${tenantId(req)}, ${customer.id}, ${medicalRecordNo}, ${req.body.dateOfBirth ? new Date(req.body.dateOfBirth) : null}, ${text(req.body.gender) || null}, ${text(req.body.bloodGroup) || null}, ${text(req.body.allergies) || null}, ${text(req.body.emergencyContact) || null}, ${text(req.body.emergencyPhone) || null}, ${text(req.body.nationalId) || null}, ${text(req.body.insuranceProvider) || null}, ${text(req.body.insuranceNumber) || null}, ${text(req.body.chronicConditions) || null})`;
      return customer;
    });
    res.status(201).json({ patient: created });
  } catch (error) { fail(res, error, 'Could not create clinic patient. Check that the record number and contact details are not duplicates.'); }
});

router.get('/appointments', requirePermission('canViewClinicAppointments'), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT a.*, c.name AS "patientName", c.phone AS "patientPhone", b.name AS "branchName" FROM clinic_appointments a JOIN customers c ON c.id = a."customerId" LEFT JOIN branches b ON b.id = a."branchId" WHERE a."tenantId" = ${tenantId(req)} ORDER BY a."startsAt" DESC LIMIT 500`;
    res.json({ appointments: rows });
  } catch (error) { fail(res, error, 'Could not load clinic appointments.'); }
});

router.post('/appointments', requirePermission('canCreateClinicAppointments'), requireTransactionQuota, async (req, res) => {
  const customerId = text(req.body.customerId);
  const reason = text(req.body.reason);
  const startsAt = new Date(req.body.startsAt);
  if (!customerId || !reason || Number.isNaN(startsAt.getTime())) return res.status(400).json({ error: 'Select a patient, appointment reason, and valid start time.' });
  try {
    const patient = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const branchId = text(req.body.branchId) || req.user.branchId || req.user.branch_id || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    const appointmentId = id();
    await prisma.$executeRaw`INSERT INTO clinic_appointments (id, "tenantId", "customerId", "branchId", "providerName", "startsAt", reason, notes, "createdByUserId") VALUES (${appointmentId}, ${tenantId(req)}, ${customerId}, ${branchId}, ${text(req.body.providerName) || null}, ${startsAt}, ${reason}, ${text(req.body.notes) || null}, ${req.user.id})`;
    res.status(201).json({ id: appointmentId, message: 'Appointment scheduled.' });
  } catch (error) { fail(res, error, 'Could not schedule clinic appointment.'); }
});

router.patch('/appointments/:id/status', requirePermission('canEditClinicAppointments'), async (req, res) => {
  const status = text(req.body.status);
  if (!['scheduled', 'arrived', 'completed', 'cancelled', 'no_show'].includes(status)) return res.status(400).json({ error: 'Choose a valid appointment status.' });
  try {
    const result = await prisma.$executeRaw`UPDATE clinic_appointments SET status = ${status}, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Appointment not found.' });
    res.json({ message: 'Appointment updated.' });
  } catch (error) { fail(res, error, 'Could not update appointment.'); }
});

router.get('/encounters', requirePermission('canViewClinicEncounters'), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT e.*, c.name AS "patientName", p."medicalRecordNo", (SELECT ch.status FROM hospital_charges ch WHERE ch."encounterId" = e.id AND ch."chargeType" = 'consultation' ORDER BY ch."createdAt" DESC LIMIT 1) AS "consultationChargeStatus" FROM clinic_encounters e JOIN customers c ON c.id = e."customerId" JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE e."tenantId" = ${tenantId(req)} ORDER BY e."createdAt" DESC LIMIT 500`;
    res.json({ encounters: rows });
  } catch (error) { fail(res, error, 'Could not load clinical encounters.'); }
});

router.post('/encounters', requirePermission('canCreateClinicEncounters'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const chiefComplaint = text(req.body.chiefComplaint);
  if (!customerId || !chiefComplaint) return res.status(400).json({ error: 'Select a patient and enter the chief complaint.' });
  try {
    const patient = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const encounterId = id();
    const appointmentId = text(req.body.appointmentId) || null;
    if (appointmentId) {
      const appointment = await prisma.$queryRaw`SELECT id FROM clinic_appointments WHERE id = ${appointmentId} AND "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
      if (!appointment.length) return res.status(400).json({ error: 'Appointment does not belong to this patient and business.' });
    }
    const vitals = encounterVitals(req.body);
    await prisma.$executeRaw`INSERT INTO clinic_encounters (id, "tenantId", "customerId", "appointmentId", "clinicianName", "chiefComplaint", assessment, diagnosis, "treatmentPlan", notes, "bpSystolic", "bpDiastolic", temperature, pulse, "respiratoryRate", spo2, "weightKg", "heightCm", "followUpDate", "createdByUserId") VALUES (${encounterId}, ${tenantId(req)}, ${customerId}, ${appointmentId}, ${text(req.body.clinicianName) || null}, ${chiefComplaint}, ${text(req.body.assessment) || null}, ${text(req.body.diagnosis) || null}, ${text(req.body.treatmentPlan) || null}, ${text(req.body.notes) || null}, ${vitals.bpSystolic}, ${vitals.bpDiastolic}, ${vitals.temperature}, ${vitals.pulse}, ${vitals.respiratoryRate}, ${vitals.spo2}, ${vitals.weightKg}, ${vitals.heightCm}, ${vitals.followUpDate}, ${req.user.id})`;
    const rules = await getBillingRules(tenantId(req));
    if (rules.chargeConsultationOnEncounter && rules.consultationFee !== null && Number(rules.consultationFee) > 0) {
      await addHospitalCharge({ tenantId: tenantId(req), customerId, encounterId, chargeType: 'consultation', description: 'Consultation fee', unitPrice: rules.consultationFee, createdByUserId: req.user.id }).catch(error => console.error('Consultation charge failed:', error?.message || error));
    }
    res.status(201).json({ id: encounterId, message: 'Clinical encounter saved.' });
  } catch (error) { fail(res, error, 'Could not save clinical encounter.'); }
});

router.patch('/encounters/:id', requirePermission('canEditClinicEncounters'), async (req, res) => {
  try {
    const existing = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!existing.length) return res.status(404).json({ error: 'Clinical encounter not found.' });
    const vitals = encounterVitals(req.body);
    const result = await prisma.$executeRaw`UPDATE clinic_encounters SET "clinicianName" = COALESCE(${req.body.clinicianName === undefined ? null : text(req.body.clinicianName) || null}, "clinicianName"), assessment = COALESCE(${req.body.assessment === undefined ? null : text(req.body.assessment) || null}, assessment), diagnosis = COALESCE(${req.body.diagnosis === undefined ? null : text(req.body.diagnosis) || null}, diagnosis), "treatmentPlan" = COALESCE(${req.body.treatmentPlan === undefined ? null : text(req.body.treatmentPlan) || null}, "treatmentPlan"), notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes) || null}, notes), "bpSystolic" = COALESCE(${vitals.bpSystolic}, "bpSystolic"), "bpDiastolic" = COALESCE(${vitals.bpDiastolic}, "bpDiastolic"), temperature = COALESCE(${vitals.temperature}, temperature), pulse = COALESCE(${vitals.pulse}, pulse), "respiratoryRate" = COALESCE(${vitals.respiratoryRate}, "respiratoryRate"), spo2 = COALESCE(${vitals.spo2}, spo2), "weightKg" = COALESCE(${vitals.weightKg}, "weightKg"), "heightCm" = COALESCE(${vitals.heightCm}, "heightCm"), "followUpDate" = CASE WHEN ${req.body.followUpDate === undefined} THEN "followUpDate" ELSE ${vitals.followUpDate} END, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Clinical encounter not found.' });
    res.json({ message: 'Clinical encounter updated.' });
  } catch (error) { fail(res, error, 'Could not update clinical encounter.'); }
});

// Printable visit summary — the clinical documentation snapshot for a visit.
router.get('/encounters/:id/summary.pdf', requirePermission('canViewClinicEncounters'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const rows = await prisma.$queryRaw`
      SELECT e.*, c.name AS "patientName", c.phone AS "patientPhone", c.email AS "patientEmail",
        p."medicalRecordNo", p."dateOfBirth", p.gender, p."bloodGroup", p.allergies,
        p."insuranceProvider", p."insuranceNumber", p."chronicConditions",
        t.name AS "tenantName", t.phone AS "tenantPhone", t.email AS "tenantEmail", t.address AS "tenantAddress"
      FROM clinic_encounters e
      JOIN customers c ON c.id = e."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = e."tenantId"
      JOIN tenants t ON t.id = e."tenantId"
      WHERE e.id = ${req.params.id} AND e."tenantId" = ${tenant}`;
    const encounter = rows[0];
    if (!encounter) return res.status(404).json({ error: 'Clinical encounter not found.' });
    const prescriptions = await prisma.$queryRaw`
      SELECT r.reference, r."prescriberName", i.quantity, i.dosage, i.frequency, i."durationDays", i.instructions, pr.name AS "productName"
      FROM clinic_prescriptions r
      JOIN clinic_prescription_items i ON i."prescriptionId" = r.id
      JOIN products pr ON pr.id = i."productId"
      WHERE r."tenantId" = ${tenant} AND r."encounterId" = ${encounter.id}
      ORDER BY r."createdAt", i.id`;
    const labOrders = await prisma.$queryRaw`SELECT "testName", category, status, result FROM clinic_lab_orders WHERE "tenantId" = ${tenant} AND "encounterId" = ${encounter.id} ORDER BY "createdAt"`;

    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="visit-summary-${encounter.id.slice(0, 8)}.pdf"`);
    doc.pipe(res);
    const line = (label, value) => { if (value !== undefined && value !== null && value !== '') doc.font('Helvetica').fontSize(9).fillColor('#444').text(`${label}: `, { continued: true }).font('Helvetica-Bold').fillColor('#000').text(String(value)); };
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#000').text(encounter.tenantName || 'Clinic', { align: 'center' });
    if (encounter.tenantAddress) doc.font('Helvetica').fontSize(9).fillColor('#555').text(encounter.tenantAddress, { align: 'center' });
    doc.moveDown(0.5).font('Helvetica-Bold').fontSize(13).text('Visit Summary', { align: 'center' });
    doc.moveDown(0.5).font('Helvetica').fontSize(9).fillColor('#555').text(`Encounter ${encounter.id} · ${new Date(encounter.createdAt).toLocaleString('en-GB')}`, { align: 'center' });
    doc.moveDown().moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#000').text('Patient');
    line('Name', encounter.patientName); line('Medical record no.', encounter.medicalRecordNo);
    line('Date of birth', encounter.dateOfBirth ? new Date(encounter.dateOfBirth).toLocaleDateString('en-GB') : null);
    line('Gender / Blood group', [encounter.gender, encounter.bloodGroup].filter(Boolean).join(' / ') || null);
    line('Phone / Email', [encounter.patientPhone, encounter.patientEmail].filter(Boolean).join(' / ') || null);
    line('Allergies', encounter.allergies); line('Chronic conditions', encounter.chronicConditions);
    line('Insurance', [encounter.insuranceProvider, encounter.insuranceNumber].filter(Boolean).join(' · ') || null);
    doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).text('Visit');
    line('Clinician', encounter.clinicianName); line('Chief complaint', encounter.chiefComplaint);
    line('Assessment', encounter.assessment); line('Diagnosis', encounter.diagnosis); line('Treatment plan', encounter.treatmentPlan);
    line('Notes', encounter.notes); line('Follow-up date', encounter.followUpDate ? new Date(`${String(encounter.followUpDate).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB') : null);
    const hasVitals = encounter.bpSystolic || encounter.bpDiastolic || encounter.temperature || encounter.pulse || encounter.respiratoryRate || encounter.spo2 || encounter.weightKg || encounter.heightCm;
    if (hasVitals) {
      doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).text('Vitals');
      const vitalsText = [
        encounter.bpSystolic || encounter.bpDiastolic ? `BP ${encounter.bpSystolic || '?'}/${encounter.bpDiastolic || '?'} mmHg` : null,
        encounter.temperature ? `Temp ${encounter.temperature} °C` : null,
        encounter.pulse ? `Pulse ${encounter.pulse} bpm` : null,
        encounter.respiratoryRate ? `RR ${encounter.respiratoryRate} /min` : null,
        encounter.spo2 ? `SpO2 ${encounter.spo2}%` : null,
        encounter.weightKg ? `Weight ${encounter.weightKg} kg` : null,
        encounter.heightCm ? `Height ${encounter.heightCm} cm` : null,
      ].filter(Boolean).join('   ·   ');
      doc.font('Helvetica').fontSize(10).fillColor('#000').text(vitalsText);
      if (encounter.weightKg && encounter.heightCm) {
        const bmi = Number(encounter.weightKg) / Math.pow(Number(encounter.heightCm) / 100, 2);
        doc.font('Helvetica').fontSize(9).fillColor('#555').text(`BMI: ${bmi.toFixed(1)}`);
      }
    }
    if (prescriptions.length) {
      doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).text('Prescriptions');
      for (const rx of prescriptions) {
        doc.font('Helvetica').fontSize(9).fillColor('#000').text(`• ${rx.productName} — ${rx.quantity}${rx.dosage ? `, ${rx.dosage}` : ''}${rx.frequency ? `, ${rx.frequency}` : ''}${rx.durationDays ? `, ${rx.durationDays} days` : ''}${rx.instructions ? ` (${rx.instructions})` : ''}`);
      }
    }
    if (labOrders.length) {
      doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).text('Laboratory orders');
      for (const order of labOrders) {
        doc.font('Helvetica').fontSize(9).fillColor('#000').text(`• ${order.testName}${order.category ? ` (${order.category})` : ''} — ${order.status}${order.result ? `: ${order.result}` : ''}`);
      }
    }
    doc.moveDown(2).font('Helvetica').fontSize(8).fillColor('#888').text('Generated by JibuSales Clinic Management. This summary is a record of the encounter as documented by the clinician.', { align: 'center' });
    doc.end();
  } catch (error) { fail(res, error, 'Could not generate visit summary.'); }
});

router.get('/prescriptions', requirePermission('canViewClinicPrescriptions'), async (req, res) => {
  try {
    const prescriptions = await prisma.$queryRaw`SELECT r.*, c.name AS "patientName", e.diagnosis FROM clinic_prescriptions r JOIN customers c ON c.id = r."customerId" LEFT JOIN clinic_encounters e ON e.id = r."encounterId" WHERE r."tenantId" = ${tenantId(req)} ORDER BY r."createdAt" DESC LIMIT 500`;
    const items = await prisma.$queryRaw`SELECT i.*, p.name AS "productName" FROM clinic_prescription_items i JOIN clinic_prescriptions r ON r.id = i."prescriptionId" JOIN products p ON p.id = i."productId" WHERE r."tenantId" = ${tenantId(req)} ORDER BY i.id`;
    const events = await prisma.$queryRaw`SELECT f.*, CONCAT_WS(' ', u.fname, u.lname) AS "pharmacistName" FROM clinic_prescription_fulfillments f LEFT JOIN users u ON u.id = f."dispensedByUserId" WHERE f."tenantId" = ${tenantId(req)} ORDER BY f."createdAt"`;
    res.json({ prescriptions: prescriptions.map(p => ({ ...p, items: items.filter(i => i.prescriptionId === p.id).map(item => {
      const fulfillmentHistory = events.filter(event => event.prescriptionItemId === item.id);
      const dispensedQuantity = fulfillmentHistory.reduce((sum, event) => sum + Number(event.quantityDispensed), 0);
      return { ...item, dispensedQuantity, remainingQuantity: Math.max(Number(item.quantity) - dispensedQuantity, 0), fulfillmentHistory };
    }) })) });
  } catch (error) { fail(res, error, 'Could not load prescriptions.'); }
});

router.post('/prescriptions', requirePermission('canCreateClinicPrescriptions'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!customerId || !items.length) return res.status(400).json({ error: 'Select a patient and at least one prescribed medicine.' });
  try {
    const patient = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const prescriptionId = id();
    const reference = `RX-${Date.now()}`;
    const encounterId = text(req.body.encounterId) || null;
    if (encounterId) {
      const encounter = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${encounterId} AND "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
      if (!encounter.length) return res.status(400).json({ error: 'Clinical encounter does not belong to the selected patient and business.' });
    }
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO clinic_prescriptions (id, "tenantId", "customerId", "encounterId", reference, "prescriberName", notes, "createdByUserId") VALUES (${prescriptionId}, ${tenantId(req)}, ${customerId}, ${encounterId}, ${reference}, ${text(req.body.prescriberName) || null}, ${text(req.body.notes) || null}, ${req.user.id})`;
      for (const item of items) {
        const productId = text(item.productId);
        const quantity = Number(item.quantity);
        if (!productId || !Number.isFinite(quantity) || quantity <= 0) throw Object.assign(new Error('Every prescription line needs a medicine and a quantity greater than zero.'), { statusCode: 400 });
        const product = await tx.product.findFirst({ where: { id: productId, tenantId: tenantId(req), isActive: true, itemType: 'product' }, select: { id: true } });
        if (!product) throw Object.assign(new Error('A prescribed medicine is not available in this business inventory.'), { statusCode: 400 });
        await tx.$executeRaw`INSERT INTO clinic_prescription_items (id, "prescriptionId", "productId", quantity, dosage, frequency, "durationDays", instructions) VALUES (${id()}, ${prescriptionId}, ${productId}, ${quantity}, ${text(item.dosage) || null}, ${text(item.frequency) || null}, ${Number(item.durationDays) > 0 ? Number(item.durationDays) : null}, ${text(item.instructions) || null})`;
      }
    });
    res.status(201).json({ id: prescriptionId, reference, message: 'Prescription created.' });
  } catch (error) { fail(res, error, 'Could not create prescription.'); }
});

// ---------------------------------------------------------------- laboratory orders
router.get('/lab-orders', requireAnyPermission(['canViewClinicEncounters', 'canResultLabOrders']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const customerId = text(req.query.customerId);
    const status = text(req.query.status);
    const rows = await prisma.$queryRaw`
      SELECT l.*, c.name AS "patientName", p."medicalRecordNo",
        (SELECT ch.status FROM hospital_charges ch WHERE ch."labOrderId" = l.id AND ch."chargeType" = 'lab_test' ORDER BY ch."createdAt" DESC LIMIT 1) AS "labChargeStatus"
      FROM clinic_lab_orders l
      JOIN customers c ON c.id = l."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = l."tenantId"
      WHERE l."tenantId" = ${tenant}
        AND (${customerId || null}::text IS NULL OR l."customerId" = ${customerId || null})
        AND (${status || null}::text IS NULL OR l.status = ${status || null})
      ORDER BY l."createdAt" DESC LIMIT 500`;
    res.json({ labOrders: rows });
  } catch (error) { fail(res, error, 'Could not load laboratory orders.'); }
});

router.post('/lab-orders', requirePermission('canCreateClinicEncounters'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const catalogId = text(req.body.catalogId) || null;
  let testName = text(req.body.testName);
  if (!customerId || (!testName && !catalogId)) return res.status(400).json({ error: 'Select a patient and enter the test or panel name, or choose a catalog test.' });
  try {
    const patient = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    let catalogTest = null;
    if (catalogId) {
      const catalogRows = await prisma.$queryRaw`SELECT id, name, category, price FROM lab_test_catalog WHERE id = ${catalogId} AND "tenantId" = ${tenantId(req)} AND "isActive"`;
      catalogTest = catalogRows[0] || null;
      if (!catalogTest) return res.status(400).json({ error: 'Choose an active test from the laboratory catalog.' });
      if (!testName) testName = catalogTest.name;
    }
    const encounterId = text(req.body.encounterId) || null;
    if (encounterId) {
      const encounter = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${encounterId} AND "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
      if (!encounter.length) return res.status(400).json({ error: 'Encounter does not belong to this patient and business.' });
    }
    const orderId = id();
    await prisma.$executeRaw`INSERT INTO clinic_lab_orders (id, "tenantId", "customerId", "encounterId", "testName", category, notes, "orderedByUserId", "catalogId") VALUES (${orderId}, ${tenantId(req)}, ${customerId}, ${encounterId}, ${testName}, ${catalogTest?.category || text(req.body.category) || null}, ${text(req.body.notes) || null}, ${req.user.id}, ${catalogId})`;
    const rules = await getBillingRules(tenantId(req));
    const testPrice = catalogTest?.price === null || catalogTest?.price === undefined ? null : Number(catalogTest.price);
    if (rules.autoLabCharges && testPrice !== null && testPrice > 0) {
      await addHospitalCharge({ tenantId: tenantId(req), customerId, labOrderId: orderId, chargeType: 'lab_test', description: `Laboratory test — ${testName}`, unitPrice: testPrice, createdByUserId: req.user.id }).catch(error => console.error('Lab charge failed:', error?.message || error));
    }
    res.status(201).json({ id: orderId, message: 'Laboratory order created.' });
  } catch (error) { fail(res, error, 'Could not create laboratory order.'); }
});

router.patch('/lab-orders/:id', requirePermission('canEditClinicEncounters'), async (req, res) => {
  const status = text(req.body.status);
  if (status && !['ordered', 'sample_collected', 'resulted', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Choose a valid laboratory order status.' });
  try {
    const existing = await prisma.$queryRaw`SELECT id, status FROM clinic_lab_orders WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!existing.length) return res.status(404).json({ error: 'Laboratory order not found.' });
    const nextStatus = status || (req.body.result !== undefined ? 'resulted' : null);
    const result = await prisma.$executeRaw`UPDATE clinic_lab_orders SET status = COALESCE(${nextStatus}, status), result = COALESCE(${req.body.result === undefined ? null : text(req.body.result) || null}, result), notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes) || null}, notes), "resultedAt" = CASE WHEN ${nextStatus === 'resulted' || (nextStatus === null && existing[0].status !== 'resulted' && req.body.result !== undefined)} THEN COALESCE("resultedAt", NOW()) ELSE "resultedAt" END, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Laboratory order not found.' });
    res.json({ message: 'Laboratory order updated.' });
  } catch (error) { fail(res, error, 'Could not update laboratory order.'); }
});

// ---------------------------------------------------------------- immunizations
router.get('/immunizations', requireAnyPermission(['canViewClinicPatients', 'canViewClinicEncounters']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const customerId = text(req.query.customerId);
    const rows = await prisma.$queryRaw`
      SELECT i.*, c.name AS "patientName", p."medicalRecordNo"
      FROM clinic_immunizations i
      JOIN customers c ON c.id = i."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = i."tenantId"
      WHERE i."tenantId" = ${tenant}
        AND (${customerId || null}::text IS NULL OR i."customerId" = ${customerId || null})
      ORDER BY i."givenAt" DESC LIMIT 500`;
    res.json({ immunizations: rows });
  } catch (error) { fail(res, error, 'Could not load immunization records.'); }
});

router.post('/immunizations', requirePermission('canCreateClinicPatients'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const vaccine = text(req.body.vaccine);
  const givenAt = req.body.givenAt ? new Date(req.body.givenAt) : null;
  if (!customerId || !vaccine || !givenAt || Number.isNaN(givenAt.getTime())) return res.status(400).json({ error: 'Select a patient, vaccine name and valid administration date.' });
  try {
    const patient = await prisma.$queryRaw`SELECT id FROM clinic_patient_profiles WHERE "tenantId" = ${tenantId(req)} AND "customerId" = ${customerId}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const nextDueDate = req.body.nextDueDate && !Number.isNaN(new Date(req.body.nextDueDate).getTime()) ? new Date(req.body.nextDueDate) : null;
    const recordId = id();
    await prisma.$executeRaw`INSERT INTO clinic_immunizations (id, "tenantId", "customerId", vaccine, dose, "givenAt", "nextDueDate", "batchNumber", "administeredBy", notes, "createdByUserId") VALUES (${recordId}, ${tenantId(req)}, ${customerId}, ${vaccine}, ${text(req.body.dose) || null}, ${givenAt}, ${nextDueDate}, ${text(req.body.batchNumber) || null}, ${text(req.body.administeredBy) || null}, ${text(req.body.notes) || null}, ${req.user.id})`;
    res.status(201).json({ id: recordId, message: 'Immunization recorded.' });
  } catch (error) { fail(res, error, 'Could not record immunization.'); }
});

router.delete('/immunizations/:id', requirePermission('canEditClinicPatients'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`DELETE FROM clinic_immunizations WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Immunization record not found.' });
    res.json({ message: 'Immunization record removed.' });
  } catch (error) { fail(res, error, 'Could not remove immunization record.'); }
});

// ---------------------------------------------------------------- longitudinal patient record
router.get('/patients/:customerId/clinical-history', requireAnyPermission(['canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicAppointments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await prisma.$queryRaw`SELECT c.id, c.name, c.phone, c.email, p."medicalRecordNo", p."dateOfBirth", p.gender, p."bloodGroup", p.allergies, p."chronicConditions", p."insuranceProvider", p."insuranceNumber" FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${req.params.customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const [encounters, appointments, labOrders, immunizations] = await Promise.all([
      prisma.$queryRaw`SELECT id, "clinicianName", "chiefComplaint", assessment, diagnosis, "treatmentPlan", "bpSystolic", "bpDiastolic", temperature, pulse, "respiratoryRate", spo2, "weightKg", "heightCm", "followUpDate", notes, "createdAt" FROM clinic_encounters WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY "createdAt" DESC LIMIT 100`,
      prisma.$queryRaw`SELECT id, "providerName", reason, status, "startsAt", notes, "createdAt" FROM clinic_appointments WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY "startsAt" DESC LIMIT 100`,
      prisma.$queryRaw`SELECT id, "testName", category, status, result, notes, "createdAt", "resultedAt" FROM clinic_lab_orders WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY "createdAt" DESC LIMIT 100`,
      prisma.$queryRaw`SELECT id, vaccine, dose, "givenAt", "nextDueDate", "batchNumber", "administeredBy", notes FROM clinic_immunizations WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY "givenAt" DESC LIMIT 100`,
    ]);
    res.json({ patient: patient[0], encounters, appointments, labOrders, immunizations });
  } catch (error) { fail(res, error, 'Could not load patient clinical history.'); }
});

export default router;
