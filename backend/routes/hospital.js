import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { authenticateToken, requireAnyPermission, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireFeature, getTenantFeatures } from '../middleware/featureCheck.js';
import { resolveEffectivePermissions } from '../src/utils/permissions.js';
import { createTenantNotification } from '../src/utils/notifications.js';
import { addHospitalCharge, getBillingRules } from '../src/utils/hospitalCharges.js';

const router = Router();
const tenantId = req => req.user.tenantId || req.user.tenant_id || req.user.business_id;
const id = () => randomUUID();
const text = value => String(value ?? '').trim();
const fail = (res, error, fallback) => {
  console.error(fallback, error?.code || error?.message || error);
  const duplicate = !error?.statusCode && error?.code === 'P2010' && /already exists|duplicate key/i.test(String(error?.message || ''));
  if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
  if (duplicate) return res.status(409).json({ error: 'A record with these details already exists.' });
  return res.status(500).json({ error: fallback });
};
const num = value => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const dateOnly = value => {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
};
const requireClinicPatient = async (tenant, customerId) => {
  const rows = await prisma.$queryRaw`SELECT c.id, c.name FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
  return rows[0] || null;
};

router.use(authenticateToken, requireTenant, requireFeature('clinic_management'));

// ================================================================ inpatient wards
router.get('/wards/overview', requirePermission('canViewWards'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const wards = await prisma.$queryRaw`
      SELECT w.id, w.name, w."wardType", w."isActive", w."branchId",
        COUNT(b.id) FILTER (WHERE b."isActive")::int AS beds,
        COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'available')::int AS available,
        COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'occupied')::int AS occupied,
        COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'maintenance')::int AS maintenance,
        COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'reserved')::int AS reserved,
        (SELECT COUNT(*) FROM hospital_admissions a WHERE a."wardId" = w.id AND a.status = 'admitted')::int AS admissions
      FROM hospital_wards w LEFT JOIN hospital_beds b ON b."wardId" = w.id
      WHERE w."tenantId" = ${tenant}
      GROUP BY w.id ORDER BY w.name`;
    const totals = wards.reduce((acc, w) => ({ beds: acc.beds + w.beds, occupied: acc.occupied + w.occupied, available: acc.available + w.available, admissions: acc.admissions + w.admissions }), { beds: 0, occupied: 0, available: 0, admissions: 0 });
    res.json({ wards, totals });
  } catch (error) { fail(res, error, 'Could not load ward overview.'); }
});

router.get('/wards', requireAnyPermission(['canViewWards', 'canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const wards = await prisma.$queryRaw`SELECT * FROM hospital_wards WHERE "tenantId" = ${tenant} ORDER BY name`;
    const beds = await prisma.$queryRaw`SELECT * FROM hospital_beds WHERE "tenantId" = ${tenant} AND "isActive" ORDER BY "wardId", label`;
    const byWard = new Map();
    for (const bed of beds) {
      if (!byWard.has(bed.wardId)) byWard.set(bed.wardId, []);
      byWard.get(bed.wardId).push(bed);
    }
    res.json({ wards: wards.map(w => ({ ...w, beds: byWard.get(w.id) || [] })) });
  } catch (error) { fail(res, error, 'Could not load wards.'); }
});

router.post('/wards', requirePermission('canCreateWards'), async (req, res) => {
  const name = text(req.body.name);
  if (!name) return res.status(400).json({ error: 'Ward name is required.' });
  try {
    const branchId = text(req.body.branchId) || req.user.branchId || req.user.branch_id || null;
    if (branchId && !await prisma.branch.findFirst({ where: { id: branchId, tenantId: tenantId(req) }, select: { id: true } })) return res.status(400).json({ error: 'Choose a branch belonging to this business.' });
    const existing = await prisma.$queryRaw`SELECT id, "isActive" FROM hospital_wards WHERE "tenantId" = ${tenantId(req)} AND name = ${name}`;
    if (existing.length) {
      if (existing[0].isActive) return res.status(409).json({ error: 'A ward with this name already exists.' });
      await prisma.$executeRaw`UPDATE hospital_wards SET "isActive" = TRUE, "wardType" = COALESCE(${text(req.body.wardType) || null}, "wardType"), description = COALESCE(${text(req.body.description)}, description), "dayRate" = COALESCE(${num(req.body.dayRate)}, "dayRate"), "updatedAt" = NOW() WHERE id = ${existing[0].id}`;
      return res.status(201).json({ id: existing[0].id, message: 'Ward restored.' });
    }
    const wardId = id();
    await prisma.$executeRaw`INSERT INTO hospital_wards (id, "tenantId", "branchId", name, "wardType", description, "dayRate") VALUES (${wardId}, ${tenantId(req)}, ${branchId}, ${name}, ${text(req.body.wardType) || null}, ${text(req.body.description) || null}, ${num(req.body.dayRate)})`;
    res.status(201).json({ id: wardId, message: 'Ward created.' });
  } catch (error) { fail(res, error, 'Could not create ward. Check that the name is not already used.'); }
});

router.patch('/wards/:id', requirePermission('canEditWards'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`UPDATE hospital_wards SET name = COALESCE(${req.body.name === undefined ? null : text(req.body.name) || null}, name), "wardType" = COALESCE(${req.body.wardType === undefined ? null : text(req.body.wardType)}, "wardType"), description = COALESCE(${req.body.description === undefined ? null : text(req.body.description)}, description), "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "dayRate" = CASE WHEN ${req.body.dayRate === undefined} THEN "dayRate" WHEN ${req.body.dayRate === null} THEN NULL ELSE ${num(req.body.dayRate)} END, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Ward not found.' });
    res.json({ message: 'Ward updated.' });
  } catch (error) { fail(res, error, 'Could not update ward.'); }
});

router.post('/wards/:id/beds', requirePermission('canEditWards'), async (req, res) => {
  const label = text(req.body.label);
  if (!label) return res.status(400).json({ error: 'Bed label is required.' });
  try {
    const ward = await prisma.$queryRaw`SELECT id FROM hospital_wards WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)} AND "isActive"`;
    if (!ward.length) return res.status(404).json({ error: 'Ward not found.' });
    const existing = await prisma.$queryRaw`SELECT id, "isActive" FROM hospital_beds WHERE "tenantId" = ${tenantId(req)} AND "wardId" = ${req.params.id} AND label = ${label}`;
    if (existing.length) {
      if (existing[0].isActive) return res.status(409).json({ error: `Bed "${label}" already exists in this ward.` });
      await prisma.$executeRaw`UPDATE hospital_beds SET "isActive" = TRUE, "bedType" = COALESCE(${text(req.body.bedType) || null}, "bedType"), notes = COALESCE(${text(req.body.notes)}, notes), "updatedAt" = NOW() WHERE id = ${existing[0].id}`;
      return res.status(201).json({ id: existing[0].id, message: 'Bed restored.' });
    }
    const bedId = id();
    await prisma.$executeRaw`INSERT INTO hospital_beds (id, "tenantId", "wardId", label, "bedType", notes) VALUES (${bedId}, ${tenantId(req)}, ${req.params.id}, ${label}, ${text(req.body.bedType) || null}, ${text(req.body.notes) || null})`;
    res.status(201).json({ id: bedId, message: 'Bed added.' });
  } catch (error) { fail(res, error, 'Could not add bed. Check that the label is not already used in this ward.'); }
});

router.patch('/beds/:id', requirePermission('canEditWards'), async (req, res) => {
  const status = text(req.body.status);
  if (status && !['available', 'maintenance', 'reserved'].includes(status)) return res.status(400).json({ error: 'Occupied beds change through admissions; choose available, maintenance or reserved.' });
  try {
    const bed = await prisma.$queryRaw`SELECT id, status FROM hospital_beds WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!bed.length) return res.status(404).json({ error: 'Bed not found.' });
    if (bed[0].status === 'occupied') return res.status(409).json({ error: 'This bed is occupied. Discharge or transfer the admission before changing it.' });
    const result = await prisma.$executeRaw`UPDATE hospital_beds SET status = COALESCE(${status || null}, status), "bedType" = COALESCE(${req.body.bedType === undefined ? null : text(req.body.bedType)}, "bedType"), notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes)}, notes), "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Bed not found.' });
    res.json({ message: 'Bed updated.' });
  } catch (error) { fail(res, error, 'Could not update bed.'); }
});

router.delete('/beds/:id', requirePermission('canEditWards'), async (req, res) => {
  try {
    const active = await prisma.$queryRaw`SELECT id FROM hospital_admissions WHERE "bedId" = ${req.params.id} AND "tenantId" = ${tenantId(req)} AND status = 'admitted' LIMIT 1`;
    if (active.length) return res.status(409).json({ error: 'Discharge the patient before removing this bed.' });
    const result = await prisma.$executeRaw`UPDATE hospital_beds SET "isActive" = FALSE, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Bed not found.' });
    res.json({ message: 'Bed removed.' });
  } catch (error) { fail(res, error, 'Could not remove bed.'); }
});

router.get('/admissions', requirePermission('canViewAdmissions'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const status = text(req.query.status);
    const customerId = text(req.query.customerId);
    const rows = await prisma.$queryRaw`
      SELECT a.*, c.name AS "patientName", p."medicalRecordNo", w.name AS "wardName", w."wardType", b.label AS "bedLabel",
        CONCAT_WS(' ', u.fname, u.lname) AS "admittedByName",
        (SELECT COALESCE(SUM(c.amount), 0) FROM hospital_charges c WHERE c."admissionId" = a.id AND c.status = 'pending') AS "pendingCharges",
        (SELECT COUNT(*) FROM hospital_charges c WHERE c."admissionId" = a.id AND c.status = 'pending')::int AS "pendingChargeCount"
      FROM hospital_admissions a
      JOIN customers c ON c.id = a."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = a."tenantId"
      JOIN hospital_wards w ON w.id = a."wardId"
      JOIN hospital_beds b ON b.id = a."bedId"
      LEFT JOIN users u ON u.id = a."admittedByUserId"
      WHERE a."tenantId" = ${tenant}
        AND (${status || null}::text IS NULL OR a.status = ${status || null})
        AND (${customerId || null}::text IS NULL OR a."customerId" = ${customerId || null})
      ORDER BY a."admittedAt" DESC LIMIT 500`;
    res.json({ admissions: rows });
  } catch (error) { fail(res, error, 'Could not load admissions.'); }
});

router.post('/admissions', requirePermission('canCreateAdmissions'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const wardId = text(req.body.wardId);
  const bedId = text(req.body.bedId);
  if (!customerId || !wardId || !bedId) return res.status(400).json({ error: 'Select a patient, ward and bed.' });
  const tenant = tenantId(req);
  try {
    const patient = await requireClinicPatient(tenant, customerId);
    if (!patient) return res.status(404).json({ error: 'Clinic patient not found.' });
    const encounterId = text(req.body.encounterId) || null;
    if (encounterId) {
      const encounter = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${encounterId} AND "tenantId" = ${tenant} AND "customerId" = ${customerId}`;
      if (!encounter.length) return res.status(400).json({ error: 'Encounter does not belong to this patient and business.' });
    }
    const admissionId = id();
    let wardName = null;
    await prisma.$transaction(async tx => {
      const ward = await tx.$queryRaw`SELECT id, name FROM hospital_wards WHERE id = ${wardId} AND "tenantId" = ${tenant} AND "isActive" FOR UPDATE`;
      if (!ward.length) throw Object.assign(new Error('Ward not found or inactive.'), { statusCode: 404 });
      wardName = ward[0].name;
      const beds = await tx.$queryRaw`SELECT id, status FROM hospital_beds WHERE id = ${bedId} AND "wardId" = ${wardId} AND "tenantId" = ${tenant} AND "isActive" FOR UPDATE`;
      const bed = beds[0];
      if (!bed) throw Object.assign(new Error('Bed not found in this ward.'), { statusCode: 404 });
      if (bed.status !== 'available') throw Object.assign(new Error('This bed is not available. Choose another bed or free it first.'), { statusCode: 409 });
      await tx.$executeRaw`INSERT INTO hospital_admissions (id, "tenantId", "customerId", "encounterId", "wardId", "bedId", "admittedByUserId", "consultantName", diagnosis, notes) VALUES (${admissionId}, ${tenant}, ${customerId}, ${encounterId}, ${wardId}, ${bedId}, ${req.user.id}, ${text(req.body.consultantName) || null}, ${text(req.body.diagnosis) || null}, ${text(req.body.notes) || null})`;
      await tx.$executeRaw`UPDATE hospital_beds SET status = 'occupied', "updatedAt" = NOW() WHERE id = ${bedId}`;
      await tx.$executeRaw`INSERT INTO hospital_admission_events (id, "tenantId", "admissionId", event, "toWardId", "toBedId", "userId") VALUES (${id()}, ${tenant}, ${admissionId}, 'admitted', ${wardId}, ${bedId}, ${req.user.id})`;
    });
    const rules = await getBillingRules(tenant);
    if (rules.admissionFee !== null && Number(rules.admissionFee) > 0) {
      await addHospitalCharge({ tenantId: tenant, customerId, admissionId, chargeType: 'admission_fee', description: `Admission fee — ${wardName || 'ward'}`, unitPrice: rules.admissionFee, createdByUserId: req.user.id }).catch(error => console.error('Admission fee charge failed:', error?.message || error));
    }
    if (rules.admissionDeposit !== null && Number(rules.admissionDeposit) > 0) {
      await addHospitalCharge({ tenantId: tenant, customerId, admissionId, chargeType: 'admission_deposit', description: `Admission deposit — ${wardName || 'ward'}`, unitPrice: rules.admissionDeposit, createdByUserId: req.user.id }).catch(error => console.error('Admission deposit charge failed:', error?.message || error));
    }
    res.status(201).json({ id: admissionId, message: 'Patient admitted.' });
  } catch (error) { fail(res, error, 'Could not admit patient.'); }
});

router.post('/admissions/:id/transfer', requirePermission('canEditAdmissions'), async (req, res) => {
  const toWardId = text(req.body.toWardId);
  const toBedId = text(req.body.toBedId);
  const note = text(req.body.note) || null;
  if (!toWardId || !toBedId) return res.status(400).json({ error: 'Choose the destination ward and bed.' });
  const tenant = tenantId(req);
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw`SELECT * FROM hospital_admissions WHERE id = ${req.params.id} AND "tenantId" = ${tenant} FOR UPDATE`;
      const admission = rows[0];
      if (!admission) throw Object.assign(new Error('Admission not found.'), { statusCode: 404 });
      if (admission.status !== 'admitted') throw Object.assign(new Error('Only an admitted patient can be transferred.'), { statusCode: 409 });
      const ward = await tx.$queryRaw`SELECT id FROM hospital_wards WHERE id = ${toWardId} AND "tenantId" = ${tenant} AND "isActive" FOR UPDATE`;
      if (!ward.length) throw Object.assign(new Error('Destination ward not found or inactive.'), { statusCode: 404 });
      const beds = await tx.$queryRaw`SELECT id, status FROM hospital_beds WHERE id = ${toBedId} AND "wardId" = ${toWardId} AND "tenantId" = ${tenant} AND "isActive" FOR UPDATE`;
      const bed = beds[0];
      if (!bed) throw Object.assign(new Error('Destination bed not found in this ward.'), { statusCode: 404 });
      if (toBedId === admission.bedId && toWardId === admission.wardId) throw Object.assign(new Error('The patient is already in this bed.'), { statusCode: 409 });
      if (bed.status !== 'available') throw Object.assign(new Error('The destination bed is not available.'), { statusCode: 409 });
      await tx.$executeRaw`UPDATE hospital_beds SET status = 'available', "updatedAt" = NOW() WHERE id = ${admission.bedId}`;
      await tx.$executeRaw`UPDATE hospital_beds SET status = 'occupied', "updatedAt" = NOW() WHERE id = ${toBedId}`;
      await tx.$executeRaw`UPDATE hospital_admissions SET "wardId" = ${toWardId}, "bedId" = ${toBedId}, "updatedAt" = NOW() WHERE id = ${admission.id}`;
      await tx.$executeRaw`INSERT INTO hospital_admission_events (id, "tenantId", "admissionId", event, "fromWardId", "toWardId", "fromBedId", "toBedId", note, "userId") VALUES (${id()}, ${tenant}, ${admission.id}, 'transferred', ${admission.wardId}, ${toWardId}, ${admission.bedId}, ${toBedId}, ${note}, ${req.user.id})`;
    });
    res.json({ message: 'Patient transferred.' });
  } catch (error) { fail(res, error, 'Could not transfer patient.'); }
});

router.post('/admissions/:id/discharge', requirePermission('canEditAdmissions'), async (req, res) => {
  const tenant = tenantId(req);
  let discharged = null;
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw`SELECT * FROM hospital_admissions WHERE id = ${req.params.id} AND "tenantId" = ${tenant} FOR UPDATE`;
      const admission = rows[0];
      if (!admission) throw Object.assign(new Error('Admission not found.'), { statusCode: 404 });
      if (admission.status !== 'admitted') throw Object.assign(new Error('This admission is already discharged.'), { statusCode: 409 });
      discharged = admission;
      await tx.$executeRaw`UPDATE hospital_admissions SET status = 'discharged', "dischargedAt" = NOW(), diagnosis = COALESCE(${req.body.diagnosis === undefined ? null : text(req.body.diagnosis) || null}, diagnosis), notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes)}, notes), "updatedAt" = NOW() WHERE id = ${admission.id}`;
      await tx.$executeRaw`UPDATE hospital_beds SET status = 'available', "updatedAt" = NOW() WHERE id = ${admission.bedId}`;
      await tx.$executeRaw`INSERT INTO hospital_admission_events (id, "tenantId", "admissionId", event, note, "userId") VALUES (${id()}, ${tenant}, ${admission.id}, 'discharged', ${text(req.body.notes) || null}, ${req.user.id})`;
    });
    if (discharged) {
      const rules = await getBillingRules(tenant);
      if (rules.billWardDaysOnDischarge) {
        const startTime = new Date(discharged.admittedAt).getTime();
        const events = await prisma.$queryRaw`SELECT event, "toWardId", "createdAt" FROM hospital_admission_events WHERE "admissionId" = ${discharged.id} AND "tenantId" = ${tenant} AND event IN ('admitted', 'transferred', 'discharged') ORDER BY "createdAt"`;
        const dischargedEvent = [...events].reverse().find(e => e.event === 'discharged');
        const endTime = dischargedEvent ? new Date(dischargedEvent.createdAt).getTime() : Date.now();
        const moves = events.filter(e => (e.event === 'admitted' || e.event === 'transferred') && e.toWardId);
        const segments = [];
        for (let i = 0; i < moves.length; i += 1) {
          const segStart = i === 0 ? startTime : new Date(moves[i].createdAt).getTime();
          const segEnd = i + 1 < moves.length ? new Date(moves[i + 1].createdAt).getTime() : endTime;
          if (segEnd > segStart) segments.push({ wardId: moves[i].toWardId, start: segStart, end: segEnd });
        }
        if (!segments.length && discharged.wardId) segments.push({ wardId: discharged.wardId, start: startTime, end: endTime });
        const billableDays = Math.max(1, Math.ceil((endTime - startTime) / 86400000));
        const totalFloatDays = segments.reduce((sum, seg) => sum + (seg.end - seg.start) / 86400000, 0) || 1;
        const allocated = segments.map(seg => {
          const exact = ((seg.end - seg.start) / 86400000) / totalFloatDays * billableDays;
          return { ...seg, days: Math.floor(exact), fraction: exact - Math.floor(exact) };
        });
        let remaining = billableDays - allocated.reduce((sum, seg) => sum + seg.days, 0);
        for (const seg of [...allocated].sort((a, b) => b.fraction - a.fraction)) {
          if (remaining <= 0) break;
          seg.days += 1; remaining -= 1;
        }
        const wardIds = [...new Set(allocated.map(seg => seg.wardId))];
        const wardRows = wardIds.length ? await prisma.$queryRaw`SELECT id, name, "dayRate" FROM hospital_wards WHERE id IN (${Prisma.join(wardIds)}) AND "tenantId" = ${tenant}` : [];
        const wardMap = new Map(wardRows.map(w => [w.id, w]));
        for (const seg of allocated) {
          if (!seg.days) continue;
          const ward = wardMap.get(seg.wardId);
          const dayRate = ward?.dayRate === null || ward?.dayRate === undefined ? null : Number(ward.dayRate);
          if (!ward || dayRate === null || !(dayRate > 0)) continue;
          await addHospitalCharge({ tenantId: tenant, customerId: discharged.customerId, admissionId: discharged.id, chargeType: 'ward_days', description: `Ward stay — ${ward.name} (${seg.days} day${seg.days === 1 ? '' : 's'})`, quantity: seg.days, unitPrice: dayRate, createdByUserId: req.user.id }).catch(error => console.error('Ward-day charge failed:', error?.message || error));
        }
      }
    }
    res.json({ message: 'Patient discharged and bed freed.' });
  } catch (error) { fail(res, error, 'Could not discharge patient.'); }
});

router.get('/patients/:customerId/admissions', requireAnyPermission(['canViewAdmissions', 'canViewWards']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await requireClinicPatient(tenant, req.params.customerId);
    if (!patient) return res.status(404).json({ error: 'Clinic patient not found.' });
    const admissions = await prisma.$queryRaw`
      SELECT a.*, w.name AS "wardName", b.label AS "bedLabel" FROM hospital_admissions a
      JOIN hospital_wards w ON w.id = a."wardId" JOIN hospital_beds b ON b.id = a."bedId"
      WHERE a."tenantId" = ${tenant} AND a."customerId" = ${req.params.customerId}
      ORDER BY a."admittedAt" DESC LIMIT 100`;
    const events = await prisma.$queryRaw`
      SELECT e.*, w1.name AS "fromWardName", w2.name AS "toWardName", b1.label AS "fromBedLabel", b2.label AS "toBedLabel"
      FROM hospital_admission_events e
      LEFT JOIN hospital_wards w1 ON w1.id = e."fromWardId" LEFT JOIN hospital_wards w2 ON w2.id = e."toWardId"
      LEFT JOIN hospital_beds b1 ON b1.id = e."fromBedId" LEFT JOIN hospital_beds b2 ON b2.id = e."toBedId"
      WHERE e."tenantId" = ${tenant} AND e."admissionId" IN (SELECT id FROM hospital_admissions WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId})
      ORDER BY e."createdAt" DESC LIMIT 200`;
    res.json({ admissions, events });
  } catch (error) { fail(res, error, 'Could not load patient admissions.'); }
});

// ================================================================ laboratory workflow
router.get('/lab-catalog', requireAnyPermission(['canViewLabCatalog', 'canManageLabCatalog', 'canViewClinicEncounters', 'canCreateClinicEncounters', 'canEditClinicEncounters']), async (req, res) => {
  try {
    const tests = await prisma.$queryRaw`SELECT * FROM lab_test_catalog WHERE "tenantId" = ${tenantId(req)} ORDER BY name`;
    res.json({ tests });
  } catch (error) { fail(res, error, 'Could not load laboratory test catalog.'); }
});

router.post('/lab-catalog', requirePermission('canManageLabCatalog'), async (req, res) => {
  const code = text(req.body.code);
  const name = text(req.body.name);
  if (!code || !name) return res.status(400).json({ error: 'Test code and name are required.' });
  const low = num(req.body.referenceLow); const high = num(req.body.referenceHigh);
  const critLow = num(req.body.criticalLow); const critHigh = num(req.body.criticalHigh);
  if ((low !== null && high !== null && low > high) || (critLow !== null && critHigh !== null && critLow > critHigh)) return res.status(400).json({ error: 'Reference ranges must have a low value below the high value.' });
  try {
    const testId = id();
    await prisma.$executeRaw`INSERT INTO lab_test_catalog (id, "tenantId", code, name, category, "specimenType", method, unit, "referenceLow", "referenceHigh", "criticalLow", "criticalHigh", price) VALUES (${testId}, ${tenantId(req)}, ${code}, ${name}, ${text(req.body.category) || null}, ${text(req.body.specimenType) || null}, ${text(req.body.method) || null}, ${text(req.body.unit) || null}, ${low}, ${high}, ${critLow}, ${critHigh}, ${num(req.body.price)})`;
    res.status(201).json({ id: testId, message: 'Laboratory test added to the catalog.' });
  } catch (error) { fail(res, error, 'Could not add laboratory test. Check that the code is unique.'); }
});

router.patch('/lab-catalog/:id', requirePermission('canManageLabCatalog'), async (req, res) => {
  const low = num(req.body.referenceLow); const high = num(req.body.referenceHigh);
  const critLow = num(req.body.criticalLow); const critHigh = num(req.body.criticalHigh);
  if ((low !== null && high !== null && low > high) || (critLow !== null && critHigh !== null && critLow > critHigh)) return res.status(400).json({ error: 'Reference ranges must have a low value below the high value.' });
  try {
    const result = await prisma.$executeRaw`UPDATE lab_test_catalog SET code = COALESCE(${req.body.code === undefined ? null : text(req.body.code) || null}, code), name = COALESCE(${req.body.name === undefined ? null : text(req.body.name) || null}, name), category = COALESCE(${req.body.category === undefined ? null : text(req.body.category)}, category), "specimenType" = COALESCE(${req.body.specimenType === undefined ? null : text(req.body.specimenType)}, "specimenType"), method = COALESCE(${req.body.method === undefined ? null : text(req.body.method)}, method), unit = COALESCE(${req.body.unit === undefined ? null : text(req.body.unit)}, unit), "referenceLow" = COALESCE(${low}, "referenceLow"), "referenceHigh" = COALESCE(${high}, "referenceHigh"), "criticalLow" = COALESCE(${critLow}, "criticalLow"), "criticalHigh" = COALESCE(${critHigh}, "criticalHigh"), price = CASE WHEN ${req.body.price === undefined} THEN price WHEN ${req.body.price === null} THEN NULL ELSE ${num(req.body.price)} END, "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Laboratory test not found.' });
    res.json({ message: 'Laboratory test updated.' });
  } catch (error) { fail(res, error, 'Could not update laboratory test.'); }
});

const resultFlag = (value, test) => {
  if (value === null || value === undefined) return 'normal';
  const v = Number(value);
  if (!Number.isFinite(v)) return 'normal';
  if (test?.criticalLow !== null && test?.criticalLow !== undefined && v < Number(test.criticalLow)) return 'critical_low';
  if (test?.criticalHigh !== null && test?.criticalHigh !== undefined && v > Number(test.criticalHigh)) return 'critical_high';
  if (test?.referenceLow !== null && test?.referenceLow !== undefined && v < Number(test.referenceLow)) return 'low';
  if (test?.referenceHigh !== null && test?.referenceHigh !== undefined && v > Number(test.referenceHigh)) return 'high';
  return 'normal';
};

router.post('/lab-orders/:id/results', requirePermission('canResultLabOrders'), async (req, res) => {
  const results = Array.isArray(req.body.results) ? req.body.results : [];
  if (!results.length) return res.status(400).json({ error: 'Enter at least one result component.' });
  const tenant = tenantId(req);
  try {
    const outcome = await prisma.$transaction(async tx => {
      const orderRows = await tx.$queryRaw`SELECT * FROM clinic_lab_orders WHERE id = ${req.params.id} AND "tenantId" = ${tenant} FOR UPDATE`;
      const order = orderRows[0];
      if (!order) throw Object.assign(new Error('Laboratory order not found.'), { statusCode: 404 });
      if (order.status === 'cancelled') throw Object.assign(new Error('A cancelled laboratory order cannot be resulted.'), { statusCode: 409 });
      const testRows = order.catalogId
        ? await tx.$queryRaw`SELECT * FROM lab_test_catalog WHERE id = ${order.catalogId} AND "tenantId" = ${tenant}`
        : [];
      const test = testRows[0] || null;
      await tx.$executeRaw`DELETE FROM lab_results WHERE "labOrderId" = ${order.id} AND "tenantId" = ${tenant}`;
      const summary = [];
      let criticalCount = 0;
      for (const result of results) {
        const component = text(result.component);
        if (!component) throw Object.assign(new Error('Every result needs a component or analyte name.'), { statusCode: 400 });
        const valueNumeric = num(result.valueNumeric);
        const valueText = text(result.valueText) || null;
        if (valueNumeric === null && !valueText) throw Object.assign(new Error('Every result needs a numeric or text value.'), { statusCode: 400 });
        const flag = resultFlag(valueNumeric, test);
        if (flag.startsWith('critical')) criticalCount += 1;
        const unit = text(result.unit) || test?.unit || null;
        await tx.$executeRaw`INSERT INTO lab_results (id, "tenantId", "labOrderId", component, "valueNumeric", "valueText", unit, flag, "resultedByUserId", notes) VALUES (${id()}, ${tenant}, ${order.id}, ${component}, ${valueNumeric}, ${valueText}, ${unit}, ${flag}, ${req.user.id}, ${text(result.notes) || null})`;
        summary.push(`${component}: ${valueNumeric ?? valueText}${unit ? ` ${unit}` : ''} (${flag.replaceAll('_', ' ')})`);
      }
      const resultText = summary.join('; ').slice(0, 2000);
      await tx.$executeRaw`UPDATE clinic_lab_orders SET status = 'resulted', result = ${resultText || null}, "resultedAt" = COALESCE("resultedAt", NOW()), "updatedAt" = NOW() WHERE id = ${order.id}`;
      return { order, criticalCount, summary };
    });
    if (outcome.criticalCount > 0) {
      const recipients = await prisma.userPermission.findMany({
        where: { OR: [{ canViewClinicEncounters: true }, { canResultLabOrders: true }], user: { tenantId: tenant, isActive: true, isSystemUser: false } },
        select: { userId: true },
      });
      const patient = await prisma.$queryRaw`SELECT c.name FROM clinic_lab_orders l JOIN customers c ON c.id = l."customerId" WHERE l.id = ${req.params.id}`;
      await Promise.all([...new Set(recipients.map(({ userId }) => userId))].map(userId => createTenantNotification({
        tenantId: tenant,
        userId,
        title: 'Critical laboratory result',
        message: `${outcome.criticalCount} critical value${outcome.criticalCount === 1 ? '' : 's'} reported for ${patient[0]?.name || 'a patient'}: ${outcome.summary.join('; ').slice(0, 300)}`,
        type: 'error',
        metadata: { link: '/tenant/clinic/labs', labOrderId: req.params.id, critical: true },
      }).catch(error => console.error('Critical lab notification failed:', error?.message || error))));
    }
    res.status(201).json({ message: 'Laboratory results recorded.', criticalCount: outcome.criticalCount });
  } catch (error) { fail(res, error, 'Could not record laboratory results.'); }
});

router.get('/lab-orders/:id/results', requireAnyPermission(['canViewClinicEncounters', 'canResultLabOrders', 'canViewLabCatalog']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const orders = await prisma.$queryRaw`
      SELECT l.*, c.name AS "patientName", t.name AS "testName", t.unit AS "catalogUnit", t."referenceLow", t."referenceHigh", t."criticalLow", t."criticalHigh", t.category AS "testCategory"
      FROM clinic_lab_orders l
      JOIN customers c ON c.id = l."customerId"
      LEFT JOIN lab_test_catalog t ON t.id = l."catalogId" AND t."tenantId" = l."tenantId"
      WHERE l.id = ${req.params.id} AND l."tenantId" = ${tenant}`;
    const order = orders[0];
    if (!order) return res.status(404).json({ error: 'Laboratory order not found.' });
    const results = await prisma.$queryRaw`SELECT * FROM lab_results WHERE "labOrderId" = ${order.id} AND "tenantId" = ${tenant} ORDER BY "createdAt"`;
    res.json({ order, results });
  } catch (error) { fail(res, error, 'Could not load laboratory results.'); }
});

// ================================================================ insurance claims
router.get('/claims', requirePermission('canViewInsuranceClaims'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const status = text(req.query.status);
    const customerId = text(req.query.customerId);
    const rows = await prisma.$queryRaw`
      SELECT cl.*, c.name AS "patientName", p."medicalRecordNo",
        (SELECT COUNT(*) FROM insurance_claim_items i WHERE i."claimId" = cl.id)::int AS "itemCount"
      FROM insurance_claims cl
      JOIN customers c ON c.id = cl."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = cl."tenantId"
      WHERE cl."tenantId" = ${tenant}
        AND (${status || null}::text IS NULL OR cl.status = ${status || null})
        AND (${customerId || null}::text IS NULL OR cl."customerId" = ${customerId || null})
      ORDER BY cl."createdAt" DESC LIMIT 500`;
    res.json({ claims: rows });
  } catch (error) { fail(res, error, 'Could not load insurance claims.'); }
});

const CLAIM_STATUSES = ['draft', 'submitted', 'approved', 'partially_paid', 'paid', 'rejected', 'appealed'];
const CLAIM_TRANSITIONS = {
  draft: ['submitted'],
  submitted: ['approved', 'rejected'],
  approved: ['partially_paid', 'paid'],
  partially_paid: ['paid'],
  rejected: ['appealed'],
  appealed: ['submitted'],
  paid: [],
};

router.post('/claims', requirePermission('canCreateInsuranceClaims'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const insurerName = text(req.body.insurerName);
  if (!customerId || !insurerName) return res.status(400).json({ error: 'Select a patient and enter the insurer name.' });
  const tenant = tenantId(req);
  try {
    const patient = await requireClinicPatient(tenant, customerId);
    if (!patient) return res.status(404).json({ error: 'Clinic patient not found.' });
    const encounterId = text(req.body.encounterId) || null;
    if (encounterId) {
      const encounter = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${encounterId} AND "tenantId" = ${tenant} AND "customerId" = ${customerId}`;
      if (!encounter.length) return res.status(400).json({ error: 'Encounter does not belong to this patient and business.' });
    }
    const claimId = id();
    const claimNo = text(req.body.claimNo) || `CLM-${Date.now()}`;
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO insurance_claims (id, "tenantId", "customerId", "encounterId", "claimNo", "insurerName", "policyNumber", "memberNumber", amount, currency, notes, "createdByUserId") VALUES (${claimId}, ${tenant}, ${customerId}, ${encounterId}, ${claimNo}, ${insurerName}, ${text(req.body.policyNumber) || null}, ${text(req.body.memberNumber) || null}, ${num(req.body.amount) ?? 0}, ${text(req.body.currency) || null}, ${text(req.body.notes) || null}, ${req.user.id})`;
      for (const item of items) {
        const description = text(item.description);
        const quantity = num(item.quantity) ?? 1;
        const unitPrice = num(item.unitPrice) ?? 0;
        if (!description || quantity <= 0 || unitPrice < 0) throw Object.assign(new Error('Each claim line needs a description, positive quantity and non-negative price.'), { statusCode: 400 });
        await tx.$executeRaw`INSERT INTO insurance_claim_items (id, "tenantId", "claimId", description, quantity, "unitPrice", total) VALUES (${id()}, ${tenant}, ${claimId}, ${description}, ${quantity}, ${unitPrice}, ${quantity * unitPrice})`;
      }
      if (items.length) await tx.$executeRaw`UPDATE insurance_claims SET amount = (SELECT COALESCE(SUM(total), 0) FROM insurance_claim_items WHERE "claimId" = ${claimId}) WHERE id = ${claimId}`;
      await tx.$executeRaw`INSERT INTO insurance_claim_events (id, "tenantId", "claimId", event, "toStatus", "userId") VALUES (${id()}, ${tenant}, ${claimId}, 'created', 'draft', ${req.user.id})`;
    });
    res.status(201).json({ id: claimId, claimNo, message: 'Insurance claim created.' });
  } catch (error) { fail(res, error, 'Could not create insurance claim.'); }
});

router.get('/claims/:id', requirePermission('canViewInsuranceClaims'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const rows = await prisma.$queryRaw`
      SELECT cl.*, c.name AS "patientName", p."medicalRecordNo", e."chiefComplaint"
      FROM insurance_claims cl
      JOIN customers c ON c.id = cl."customerId"
      JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = cl."tenantId"
      LEFT JOIN clinic_encounters e ON e.id = cl."encounterId"
      WHERE cl.id = ${req.params.id} AND cl."tenantId" = ${tenant}`;
    const claim = rows[0];
    if (!claim) return res.status(404).json({ error: 'Insurance claim not found.' });
    const [items, events] = await Promise.all([
      prisma.$queryRaw`SELECT * FROM insurance_claim_items WHERE "claimId" = ${claim.id} AND "tenantId" = ${tenant} ORDER BY id`,
      prisma.$queryRaw`SELECT e.*, CONCAT_WS(' ', u.fname, u.lname) AS "userName" FROM insurance_claim_events e LEFT JOIN users u ON u.id = e."userId" WHERE e."claimId" = ${claim.id} AND e."tenantId" = ${tenant} ORDER BY e."createdAt"`,
    ]);
    res.json({ claim, items, events });
  } catch (error) { fail(res, error, 'Could not load insurance claim.'); }
});

router.post('/claims/:id/items', requirePermission('canEditInsuranceClaims'), async (req, res) => {
  const description = text(req.body.description);
  const quantity = num(req.body.quantity) ?? 1;
  const unitPrice = num(req.body.unitPrice) ?? 0;
  if (!description || quantity <= 0 || unitPrice < 0) return res.status(400).json({ error: 'Each claim line needs a description, positive quantity and non-negative price.' });
  const tenant = tenantId(req);
  try {
    await prisma.$transaction(async tx => {
      const claim = await tx.$queryRaw`SELECT id, status FROM insurance_claims WHERE id = ${req.params.id} AND "tenantId" = ${tenant} FOR UPDATE`;
      if (!claim.length) throw Object.assign(new Error('Insurance claim not found.'), { statusCode: 404 });
      if (claim[0].status === 'paid') throw Object.assign(new Error('A paid claim cannot be changed.'), { statusCode: 409 });
      await tx.$executeRaw`INSERT INTO insurance_claim_items (id, "tenantId", "claimId", description, quantity, "unitPrice", total) VALUES (${id()}, ${tenant}, ${claim[0].id}, ${description}, ${quantity}, ${unitPrice}, ${quantity * unitPrice})`;
      await tx.$executeRaw`UPDATE insurance_claims SET amount = (SELECT COALESCE(SUM(total), 0) FROM insurance_claim_items WHERE "claimId" = ${claim[0].id}), "updatedAt" = NOW() WHERE id = ${claim[0].id}`;
    });
    res.status(201).json({ message: 'Claim line added.' });
  } catch (error) { fail(res, error, 'Could not add claim line.'); }
});

router.patch('/claims/:id/status', requirePermission('canEditInsuranceClaims'), async (req, res) => {
  const status = text(req.body.status);
  const note = text(req.body.note) || null;
  if (!CLAIM_STATUSES.includes(status)) return res.status(400).json({ error: 'Choose a valid claim status.' });
  const tenant = tenantId(req);
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw`SELECT * FROM insurance_claims WHERE id = ${req.params.id} AND "tenantId" = ${tenant} FOR UPDATE`;
      const claim = rows[0];
      if (!claim) throw Object.assign(new Error('Insurance claim not found.'), { statusCode: 404 });
      if (claim.status === status) throw Object.assign(new Error('The claim already has this status.'), { statusCode: 409 });
      if (!(CLAIM_TRANSITIONS[claim.status] || []).includes(status)) throw Object.assign(new Error(`A ${claim.status} claim cannot move to ${status}.`), { statusCode: 409 });
      await tx.$executeRaw`UPDATE insurance_claims SET status = ${status}, "submittedAt" = CASE WHEN ${status === 'submitted'} THEN COALESCE("submittedAt", NOW()) ELSE "submittedAt" END, "respondedAt" = CASE WHEN ${['approved', 'rejected', 'partially_paid', 'paid'].includes(status)} THEN COALESCE("respondedAt", NOW()) ELSE "respondedAt" END, notes = COALESCE(${note}, notes), "updatedAt" = NOW() WHERE id = ${claim.id}`;
      await tx.$executeRaw`INSERT INTO insurance_claim_events (id, "tenantId", "claimId", event, "fromStatus", "toStatus", note, "userId") VALUES (${id()}, ${tenant}, ${claim.id}, 'status_change', ${claim.status}, ${status}, ${note}, ${req.user.id})`;
    });
    res.json({ message: 'Claim status updated.' });
  } catch (error) { fail(res, error, 'Could not update claim status.'); }
});

// ================================================================ clinical safety layer
router.get('/patients/:customerId/allergies', requireAnyPermission(['canViewClinicPatients', 'canViewClinicEncounters', 'canViewClinicPrescriptions']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await prisma.$queryRaw`SELECT c.id, c.name, p.allergies FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${req.params.customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const allergies = await prisma.$queryRaw`SELECT * FROM patient_allergy_entries WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY substance`;
    res.json({ patient: patient[0], allergies });
  } catch (error) { fail(res, error, 'Could not load patient allergies.'); }
});

router.post('/patients/:customerId/allergies', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const substance = text(req.body.substance);
  if (!substance) return res.status(400).json({ error: 'Allergy substance is required.' });
  const severity = text(req.body.severity) || 'moderate';
  if (!['mild', 'moderate', 'severe', 'life_threatening'].includes(severity)) return res.status(400).json({ error: 'Choose a valid allergy severity.' });
  const tenant = tenantId(req);
  try {
    const patient = await requireClinicPatient(tenant, req.params.customerId);
    if (!patient) return res.status(404).json({ error: 'Clinic patient not found.' });
    const allergyId = id();
    await prisma.$executeRaw`INSERT INTO patient_allergy_entries (id, "tenantId", "customerId", substance, reaction, severity, notes, "createdByUserId") VALUES (${allergyId}, ${tenant}, ${req.params.customerId}, ${substance}, ${text(req.body.reaction) || null}, ${severity}, ${text(req.body.notes) || null}, ${req.user.id})`;
    res.status(201).json({ id: allergyId, message: 'Allergy recorded.' });
  } catch (error) { fail(res, error, 'Could not record allergy.'); }
});

router.patch('/allergies/:id', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const severity = req.body.severity === undefined ? null : text(req.body.severity);
  if (severity && !['mild', 'moderate', 'severe', 'life_threatening'].includes(severity)) return res.status(400).json({ error: 'Choose a valid allergy severity.' });
  try {
    const result = await prisma.$executeRaw`UPDATE patient_allergy_entries SET substance = COALESCE(${req.body.substance === undefined ? null : text(req.body.substance) || null}, substance), reaction = COALESCE(${req.body.reaction === undefined ? null : text(req.body.reaction)}, reaction), severity = COALESCE(${severity}, severity), notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes)}, notes), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Allergy record not found.' });
    res.json({ message: 'Allergy updated.' });
  } catch (error) { fail(res, error, 'Could not update allergy.'); }
});

router.delete('/allergies/:id', requirePermission('canManageClinicalSafety'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`DELETE FROM patient_allergy_entries WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Allergy record not found.' });
    res.json({ message: 'Allergy record removed.' });
  } catch (error) { fail(res, error, 'Could not remove allergy.'); }
});

router.get('/patients/:customerId/problems', requireAnyPermission(['canViewClinicPatients', 'canViewClinicEncounters']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await prisma.$queryRaw`SELECT c.id, c.name FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${req.params.customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const problems = await prisma.$queryRaw`SELECT * FROM patient_problems WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId} ORDER BY status, label`;
    res.json({ problems });
  } catch (error) { fail(res, error, 'Could not load patient problems.'); }
});

router.post('/patients/:customerId/problems', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const label = text(req.body.label);
  if (!label) return res.status(400).json({ error: 'Problem or diagnosis label is required.' });
  const onset = dateOnly(req.body.onsetDate);
  if (onset === undefined) return res.status(400).json({ error: 'Enter a valid onset date.' });
  const tenant = tenantId(req);
  try {
    const patient = await requireClinicPatient(tenant, req.params.customerId);
    if (!patient) return res.status(404).json({ error: 'Clinic patient not found.' });
    const problemId = id();
    await prisma.$executeRaw`INSERT INTO patient_problems (id, "tenantId", "customerId", "icdCode", label, "onsetDate", notes, "createdByUserId") VALUES (${problemId}, ${tenant}, ${req.params.customerId}, ${text(req.body.icdCode) || null}, ${label}, ${onset}::date, ${text(req.body.notes) || null}, ${req.user.id})`;
    res.status(201).json({ id: problemId, message: 'Problem added to the patient record.' });
  } catch (error) { fail(res, error, 'Could not add patient problem.'); }
});

router.patch('/problems/:id', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const status = req.body.status === undefined ? null : text(req.body.status);
  if (status && !['active', 'resolved'].includes(status)) return res.status(400).json({ error: 'Choose active or resolved.' });
  const onset = dateOnly(req.body.onsetDate);
  const resolved = dateOnly(req.body.resolvedDate);
  if (onset === undefined || resolved === undefined) return res.status(400).json({ error: 'Enter valid dates.' });
  try {
    const result = await prisma.$executeRaw`UPDATE patient_problems SET "icdCode" = COALESCE(${req.body.icdCode === undefined ? null : text(req.body.icdCode)}, "icdCode"), label = COALESCE(${req.body.label === undefined ? null : text(req.body.label) || null}, label), status = COALESCE(${status}, status), "onsetDate" = COALESCE(${onset}::date, "onsetDate"), "resolvedDate" = CASE WHEN ${status === 'resolved'} THEN COALESCE(${resolved}::date, CURRENT_DATE) WHEN ${status === 'active'} THEN NULL ELSE "resolvedDate" END, notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes)}, notes), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Problem not found.' });
    res.json({ message: 'Problem updated.' });
  } catch (error) { fail(res, error, 'Could not update problem.'); }
});

router.get('/patients/:customerId/vitals', requireAnyPermission(['canViewClinicPatients', 'canViewClinicEncounters']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const patient = await prisma.$queryRaw`SELECT c.id FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${req.params.customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const vitals = await prisma.$queryRaw`
      SELECT id, "createdAt", "bpSystolic", "bpDiastolic", temperature, pulse, "respiratoryRate", spo2, "weightKg", "heightCm"
      FROM clinic_encounters WHERE "tenantId" = ${tenant} AND "customerId" = ${req.params.customerId}
        AND ("bpSystolic" IS NOT NULL OR "bpDiastolic" IS NOT NULL OR temperature IS NOT NULL OR pulse IS NOT NULL OR "respiratoryRate" IS NOT NULL OR spo2 IS NOT NULL OR "weightKg" IS NOT NULL OR "heightCm" IS NOT NULL)
      ORDER BY "createdAt" DESC LIMIT 50`;
    res.json({ vitals });
  } catch (error) { fail(res, error, 'Could not load patient vitals.'); }
});

// Drug-safety check used before issuing a prescription: matches the patient's
// structured allergies and active problems against medicine names, active
// ingredients and tenant-defined interaction rules. Non-blocking — the caller
// decides whether to warn or proceed.
router.post('/prescriptions/safety-check', requireAnyPermission(['canViewClinicPrescriptions', 'canCreateClinicPrescriptions']), async (req, res) => {
  const customerId = text(req.body.customerId);
  const productIds = [...new Set((Array.isArray(req.body.productIds) ? req.body.productIds : []).map(text).filter(Boolean))];
  if (!customerId || !productIds.length) return res.status(400).json({ error: 'Select a patient and at least one medicine.' });
  const tenant = tenantId(req);
  try {
    const patient = await prisma.$queryRaw`SELECT c.id, p.allergies FROM customers c JOIN clinic_patient_profiles p ON p."customerId" = c.id WHERE c.id = ${customerId} AND c."tenantId" = ${tenant} AND p."tenantId" = ${tenant}`;
    if (!patient.length) return res.status(404).json({ error: 'Clinic patient not found.' });
    const [allergyRows, problemRows, products, catalogue, rules] = await Promise.all([
      prisma.$queryRaw`SELECT substance, reaction, severity FROM patient_allergy_entries WHERE "tenantId" = ${tenant} AND "customerId" = ${customerId}`,
      prisma.$queryRaw`SELECT label, "icdCode" FROM patient_problems WHERE "tenantId" = ${tenant} AND "customerId" = ${customerId} AND status = 'active'`,
      prisma.product.findMany({ where: { id: { in: productIds }, tenantId: tenant }, select: { id: true, name: true } }),
      prisma.$queryRaw`SELECT "productId", "activeIngredient" FROM pharmacy_catalogue WHERE "tenantId" = ${tenant} AND "productId" = IN (${Prisma.join(productIds)})`,
      prisma.$queryRaw`SELECT "substanceA", "substanceB", "drugClass", severity, message FROM clinical_safety_rules WHERE "isActive" AND ("tenantId" = ${tenant} OR "tenantId" IS NULL)`,
    ]);
    const productById = new Map(products.map(p => [p.id, p]));
    const ingredientByProduct = new Map(catalogue.map(c => [c.productId, text(c.activeIngredient)]));
    const haystackOf = productId => `${productById.get(productId)?.name || ''} ${ingredientByProduct.get(productId) || ''}`.toLowerCase();
    const alerts = [];
    const substances = [
      ...allergyRows.map(a => ({ text: a.substance, severity: a.severity === 'life_threatening' ? 'critical' : a.severity === 'severe' ? 'error' : 'warning', kind: 'allergy', detail: a.reaction ? `Reaction: ${a.reaction}` : null })),
      ...(patient[0]?.allergies ? text(patient[0].allergies).split(/[,;]/).map(s => s.trim()).filter(Boolean).map(s => ({ text: s, severity: 'warning', kind: 'allergy', detail: 'Recorded in the patient profile allergy field' })) : []),
    ];
    for (const productId of productIds) {
      const haystack = haystackOf(productId);
      const productName = productById.get(productId)?.name || productId;
      for (const substance of substances) {
        if (substance.text && haystack.includes(substance.text.toLowerCase())) {
          alerts.push({ type: 'allergy', severity: substance.severity, message: `${productName} may interact with recorded allergy "${substance.text}".`, detail: substance.detail });
        }
      }
    }
    const prescribedTexts = productIds.map(haystackOf);
    for (const rule of rules) {
      const a = text(rule.substanceA).toLowerCase();
      const b = rule.substanceB ? text(rule.substanceB).toLowerCase() : null;
      const bIsAllergy = b ? substances.some(s => s.text && s.text.toLowerCase().includes(b)) : false;
      const aMatches = prescribedTexts.some(h => h.includes(a));
      const bMatches = b ? (bIsAllergy || prescribedTexts.some(h => h.includes(b))) : true;
      if (a && aMatches && bMatches) {
        alerts.push({ type: 'interaction', severity: rule.severity || 'warning', message: rule.message || `Possible interaction involving ${rule.substanceA}.`, detail: rule.drugClass ? `Class: ${rule.drugClass}` : null });
      }
    }
    if (problemRows.length) {
      alerts.push({ type: 'context', severity: 'info', message: `Active problems on file: ${problemRows.map(p => p.label).join(', ')}.`, detail: null });
    }
    res.json({ alerts, allergyCount: allergyRows.length, activeProblems: problemRows.length });
  } catch (error) { fail(res, error, 'Could not run the medication safety check.'); }
});

// Hospital & inpatient reports — same shape as the other module report feeds:
// a summary block plus breakdown tables, all scoped to the requested period.
const HOSPITAL_REPORT_IDS = ['hospitalSummary', 'bedOccupancyByWard', 'admissionsRegister', 'wardMovements', 'labOrdersByStatus', 'labTopTests', 'labCriticalResults', 'claimsByStatus', 'claimsByInsurer', 'allergiesBySeverity', 'topClinicalProblems'];
const hospitalReportKey = reportId => `canViewReport${reportId[0].toUpperCase()}${reportId.slice(1)}`;
const HOSPITAL_REPORT_PERMISSIONS = [...HOSPITAL_REPORT_IDS.map(hospitalReportKey), 'canViewHospitalReports'];

router.get('/reports', requireAnyPermission(HOSPITAL_REPORT_PERMISSIONS), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? new Date(`${req.query.from}T00:00:00.000Z`) : new Date('1970-01-01T00:00:00.000Z');
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? new Date(`${req.query.to}T00:00:00.000Z`) : new Date('2100-01-01T00:00:00.000Z');
    to.setUTCDate(to.getUTCDate() + 1);
    const [
      bedStatus, occupancyByWard, admissionStats, recentAdmissions, wardEvents,
      labByStatus, labByTest, criticalResults,
      claimsByStatus, claimsByInsurer, claimsTotals,
      allergiesBySeverity, topProblems,
    ] = await Promise.all([
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM hospital_beds WHERE "tenantId" = ${tenant} AND "isActive" GROUP BY status ORDER BY status`,
      prisma.$queryRaw`SELECT w.name AS ward, w."wardType",
          COUNT(b.id) FILTER (WHERE b."isActive")::int AS beds,
          COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'occupied')::int AS occupied,
          COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'available')::int AS available,
          COUNT(b.id) FILTER (WHERE b."isActive" AND b.status = 'maintenance')::int AS maintenance
        FROM hospital_wards w LEFT JOIN hospital_beds b ON b."wardId" = w.id
        WHERE w."tenantId" = ${tenant} AND w."isActive"
        GROUP BY w.id ORDER BY w.name`,
      prisma.$queryRaw`SELECT
          COUNT(*) FILTER (WHERE a."admittedAt" >= ${from} AND a."admittedAt" < ${to})::int AS "admissionsInPeriod",
          COUNT(*) FILTER (WHERE a."dischargedAt" >= ${from} AND a."dischargedAt" < ${to})::int AS "dischargesInPeriod",
          COUNT(*) FILTER (WHERE a.status = 'admitted')::int AS "activeAdmissions",
          COALESCE(AVG(EXTRACT(EPOCH FROM (a."dischargedAt" - a."admittedAt")) / 86400.0) FILTER (WHERE a."dischargedAt" IS NOT NULL), 0)::numeric AS "avgStayDays"
        FROM hospital_admissions a WHERE a."tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT a.id, a."admittedAt", a."dischargedAt", a.status, a.diagnosis, a."consultantName",
          c.name AS "patientName", p."medicalRecordNo", w.name AS "wardName", b.label AS "bedLabel"
        FROM hospital_admissions a
        JOIN customers c ON c.id = a."customerId"
        JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = a."tenantId"
        JOIN hospital_wards w ON w.id = a."wardId"
        JOIN hospital_beds b ON b.id = a."bedId"
        WHERE a."tenantId" = ${tenant}
          AND (a."admittedAt" < ${to} AND (a."dischargedAt" IS NULL OR a."dischargedAt" >= ${from}))
        ORDER BY a."admittedAt" DESC LIMIT 200`,
      prisma.$queryRaw`SELECT e."createdAt", e.event, e.note,
          c.name AS "patientName", w1.name AS "fromWard", w2.name AS "toWard", b1.label AS "fromBed", b2.label AS "toBed",
          CONCAT_WS(' ', u.fname, u.lname) AS "userName"
        FROM hospital_admission_events e
        JOIN hospital_admissions a ON a.id = e."admissionId"
        JOIN customers c ON c.id = a."customerId"
        LEFT JOIN hospital_wards w1 ON w1.id = e."fromWardId" LEFT JOIN hospital_wards w2 ON w2.id = e."toWardId"
        LEFT JOIN hospital_beds b1 ON b1.id = e."fromBedId" LEFT JOIN hospital_beds b2 ON b2.id = e."toBedId"
        LEFT JOIN users u ON u.id = e."userId"
        WHERE e."tenantId" = ${tenant} AND e."createdAt" >= ${from} AND e."createdAt" < ${to}
        ORDER BY e."createdAt" DESC LIMIT 200`,
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM clinic_lab_orders WHERE "tenantId" = ${tenant} AND "createdAt" >= ${from} AND "createdAt" < ${to} GROUP BY status ORDER BY status`,
      prisma.$queryRaw`SELECT COALESCE(t.name, l."testName") AS test, COUNT(*)::int AS orders,
          COUNT(*) FILTER (WHERE l.status = 'resulted')::int AS resulted
        FROM clinic_lab_orders l LEFT JOIN lab_test_catalog t ON t.id = l."catalogId" AND t."tenantId" = l."tenantId"
        WHERE l."tenantId" = ${tenant} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
        GROUP BY 1 ORDER BY orders DESC LIMIT 20`,
      prisma.$queryRaw`SELECT r.id, r.component, r."valueNumeric", r."valueText", r.unit, r.flag, r."resultedAt",
          l."testName", c.name AS "patientName", p."medicalRecordNo"
        FROM lab_results r
        JOIN clinic_lab_orders l ON l.id = r."labOrderId"
        JOIN customers c ON c.id = l."customerId"
        JOIN clinic_patient_profiles p ON p."customerId" = c.id AND p."tenantId" = r."tenantId"
        WHERE r."tenantId" = ${tenant} AND r.flag IN ('critical_low', 'critical_high')
          AND r."resultedAt" >= ${from} AND r."resultedAt" < ${to}
        ORDER BY r."resultedAt" DESC LIMIT 100`,
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::numeric AS total
        FROM insurance_claims WHERE "tenantId" = ${tenant} AND "createdAt" >= ${from} AND "createdAt" < ${to}
        GROUP BY status ORDER BY status`,
      prisma.$queryRaw`SELECT "insurerName", COUNT(*)::int AS claims, COALESCE(SUM(amount), 0)::numeric AS billed,
          COUNT(*) FILTER (WHERE status = 'paid')::int AS paid
        FROM insurance_claims WHERE "tenantId" = ${tenant} AND "createdAt" >= ${from} AND "createdAt" < ${to}
        GROUP BY "insurerName" ORDER BY billed DESC LIMIT 20`,
      prisma.$queryRaw`SELECT
          COUNT(*) FILTER (WHERE "createdAt" >= ${from} AND "createdAt" < ${to})::int AS "claimsInPeriod",
          COALESCE(SUM(amount) FILTER (WHERE "createdAt" >= ${from} AND "createdAt" < ${to}), 0)::numeric AS "billedInPeriod",
          COALESCE(SUM(amount) FILTER (WHERE status = 'paid' AND "updatedAt" >= ${from} AND "updatedAt" < ${to}), 0)::numeric AS "paidInPeriod",
          COUNT(*) FILTER (WHERE status = 'paid')::int AS "totalPaidClaims"
        FROM insurance_claims WHERE "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT severity, COUNT(*)::int AS count FROM patient_allergy_entries WHERE "tenantId" = ${tenant} GROUP BY severity ORDER BY count DESC`,
      prisma.$queryRaw`SELECT label, COUNT(*)::int AS patients FROM patient_problems WHERE "tenantId" = ${tenant} AND status = 'active' GROUP BY label ORDER BY patients DESC LIMIT 10`,
    ]);
    const bedCount = status => bedStatus.find(b => b.status === status)?.count || 0;
    const stats = admissionStats[0] || {};
    const tenantFeatures = await getTenantFeatures(tenant);
    const userPerm = await prisma.userPermission.findUnique({ where: { userId: req.user.id } });
    const effective = resolveEffectivePermissions(req.user, userPerm, [], tenantFeatures);
    const canReport = reportId => effective.includes('*') || effective.includes(hospitalReportKey(reportId)) || effective.includes('canViewHospitalReports');
    res.json({
      summary: canReport('hospitalSummary') ? {
        totalBeds: bedStatus.reduce((sum, b) => sum + Number(b.count || 0), 0),
        occupiedBeds: bedCount('occupied'),
        availableBeds: bedCount('available'),
        maintenanceBeds: bedCount('maintenance'),
        activeAdmissions: Number(stats.activeAdmissions || 0),
        admissionsInPeriod: Number(stats.admissionsInPeriod || 0),
        dischargesInPeriod: Number(stats.dischargesInPeriod || 0),
        avgStayDays: Number(stats.avgStayDays || 0),
        claimsInPeriod: Number(claimsTotals[0]?.claimsInPeriod || 0),
        billedInPeriod: Number(claimsTotals[0]?.billedInPeriod || 0),
        paidInPeriod: Number(claimsTotals[0]?.paidInPeriod || 0),
      } : null,
      occupancyByWard: canReport('bedOccupancyByWard') ? occupancyByWard.map(w => ({ ...w, occupancyRate: w.beds ? Math.round((w.occupied / w.beds) * 100) : 0 })) : [],
      admissions: canReport('admissionsRegister') ? recentAdmissions : [],
      wardEvents: canReport('wardMovements') ? wardEvents : [],
      labByStatus: canReport('labOrdersByStatus') ? labByStatus : [],
      labByTest: canReport('labTopTests') ? labByTest : [],
      criticalResults: canReport('labCriticalResults') ? criticalResults : [],
      claimsByStatus: canReport('claimsByStatus') ? claimsByStatus : [],
      claimsByInsurer: canReport('claimsByInsurer') ? claimsByInsurer : [],
      allergiesBySeverity: canReport('allergiesBySeverity') ? allergiesBySeverity : [],
      topProblems: canReport('topClinicalProblems') ? topProblems : [],
      period: { from: req.query.from || null, to: req.query.to || null },
    });
  } catch (error) { fail(res, error, 'Could not load hospital reports.'); }
});

// Tenant-defined drug-interaction rules plus platform defaults (tenantId NULL).
router.get('/safety-rules', requirePermission('canManageClinicalSafety'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const rules = await prisma.$queryRaw`SELECT id, "tenantId", "substanceA", "substanceB", "drugClass", severity, message, "isActive", "createdAt" FROM clinical_safety_rules WHERE "isActive" AND ("tenantId" = ${tenant} OR "tenantId" IS NULL) ORDER BY "substanceA"`;
    res.json({ rules });
  } catch (error) { fail(res, error, 'Could not load safety rules.'); }
});

router.post('/safety-rules', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const substanceA = text(req.body.substanceA);
  const message = text(req.body.message);
  if (!substanceA || !message) return res.status(400).json({ error: 'Substance and message are required.' });
  const severity = text(req.body.severity) || 'warning';
  if (!['info', 'warning', 'error', 'critical'].includes(severity)) return res.status(400).json({ error: 'Choose a valid severity.' });
  const tenant = tenantId(req);
  try {
    const ruleId = id();
    await prisma.$executeRaw`INSERT INTO clinical_safety_rules (id, "tenantId", "substanceA", "substanceB", "drugClass", severity, message) VALUES (${ruleId}, ${tenant}, ${substanceA}, ${text(req.body.substanceB) || null}, ${text(req.body.drugClass) || null}, ${severity}, ${message})`;
    res.status(201).json({ id: ruleId, message: 'Safety rule created.' });
  } catch (error) { fail(res, error, 'Could not create safety rule.'); }
});

router.patch('/safety-rules/:id', requirePermission('canManageClinicalSafety'), async (req, res) => {
  const severity = req.body.severity === undefined ? null : text(req.body.severity);
  if (severity && !['info', 'warning', 'error', 'critical'].includes(severity)) return res.status(400).json({ error: 'Choose a valid severity.' });
  try {
    const result = await prisma.$executeRaw`UPDATE clinical_safety_rules SET "substanceA" = COALESCE(${req.body.substanceA === undefined ? null : text(req.body.substanceA) || null}, "substanceA"), "substanceB" = COALESCE(${req.body.substanceB === undefined ? null : text(req.body.substanceB)}, "substanceB"), "drugClass" = COALESCE(${req.body.drugClass === undefined ? null : text(req.body.drugClass)}, "drugClass"), severity = COALESCE(${severity}, severity), message = COALESCE(${req.body.message === undefined ? null : text(req.body.message) || null}, message), "isActive" = COALESCE(${req.body.isActive === undefined ? null : !!req.body.isActive}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Safety rule not found.' });
    res.json({ message: 'Safety rule updated.' });
  } catch (error) { fail(res, error, 'Could not update safety rule.'); }
});

router.delete('/safety-rules/:id', requirePermission('canManageClinicalSafety'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`UPDATE clinical_safety_rules SET "isActive" = FALSE, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Safety rule not found.' });
    res.json({ message: 'Safety rule deactivated.' });
  } catch (error) { fail(res, error, 'Could not deactivate safety rule.'); }
});

// ================================================================ hospital billing
const BILLING_VIEW_PERMS = ['canViewWards', 'canViewAdmissions', 'canViewClinicEncounters', 'canResultLabOrders', 'canViewLabCatalog', 'canViewHospitalBilling', 'canCreateHospitalBilling', 'canEditHospitalBilling', 'canCreateReceivable', 'canViewReceivable'];

router.get('/billing/rules', requireAnyPermission(BILLING_VIEW_PERMS), async (req, res) => {
  try {
    res.json({ rules: await getBillingRules(tenantId(req)) });
  } catch (error) { fail(res, error, 'Could not load billing rules.'); }
});

router.put('/billing/rules', requirePermission('canEditHospitalBilling'), async (req, res) => {
  const tenant = tenantId(req);
  const money = value => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const consultationFee = money(req.body.consultationFee);
  const admissionFee = money(req.body.admissionFee);
  const admissionDeposit = money(req.body.admissionDeposit);
  if (consultationFee === undefined || admissionFee === undefined || admissionDeposit === undefined) return res.status(400).json({ error: 'Fees must be non-negative numbers.' });
  const flag = key => req.body[key] === undefined ? null : Boolean(req.body[key]);
  try {
    await prisma.$executeRaw`INSERT INTO hospital_billing_rules (id, "tenantId", "consultationFee", "chargeConsultationOnEncounter", "requireConsultationPayment", "admissionFee", "admissionDeposit", "requireAdmissionDeposit", "billWardDaysOnDischarge", "autoLabCharges", "updatedByUserId", "updatedAt") VALUES (${id()}, ${tenant}, ${consultationFee ?? null}, ${flag('chargeConsultationOnEncounter') ?? true}, ${flag('requireConsultationPayment') ?? false}, ${admissionFee ?? null}, ${admissionDeposit ?? null}, ${flag('requireAdmissionDeposit') ?? false}, ${flag('billWardDaysOnDischarge') ?? true}, ${flag('autoLabCharges') ?? true}, ${req.user.id}, NOW())
      ON CONFLICT ("tenantId") DO UPDATE SET
        "consultationFee" = COALESCE(${consultationFee === undefined ? null : consultationFee}, hospital_billing_rules."consultationFee"),
        "chargeConsultationOnEncounter" = COALESCE(${flag('chargeConsultationOnEncounter')}, hospital_billing_rules."chargeConsultationOnEncounter"),
        "requireConsultationPayment" = COALESCE(${flag('requireConsultationPayment')}, hospital_billing_rules."requireConsultationPayment"),
        "admissionFee" = COALESCE(${admissionFee === undefined ? null : admissionFee}, hospital_billing_rules."admissionFee"),
        "admissionDeposit" = COALESCE(${admissionDeposit === undefined ? null : admissionDeposit}, hospital_billing_rules."admissionDeposit"),
        "requireAdmissionDeposit" = COALESCE(${flag('requireAdmissionDeposit')}, hospital_billing_rules."requireAdmissionDeposit"),
        "billWardDaysOnDischarge" = COALESCE(${flag('billWardDaysOnDischarge')}, hospital_billing_rules."billWardDaysOnDischarge"),
        "autoLabCharges" = COALESCE(${flag('autoLabCharges')}, hospital_billing_rules."autoLabCharges"),
        "updatedByUserId" = ${req.user.id}, "updatedAt" = NOW()`;
    res.json({ message: 'Billing rules saved.', rules: await getBillingRules(tenant) });
  } catch (error) { fail(res, error, 'Could not save billing rules.'); }
});

router.get('/billing/charges', requireAnyPermission(BILLING_VIEW_PERMS), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const customerId = text(req.query.customerId);
    const admissionId = text(req.query.admissionId);
    const encounterId = text(req.query.encounterId);
    const labOrderId = text(req.query.labOrderId);
    const status = text(req.query.status);
    const rows = await prisma.$queryRaw`
      SELECT c.*, cu.name AS "patientName", p."medicalRecordNo",
        w.name AS "wardName", a.status AS "admissionStatus"
      FROM hospital_charges c
      JOIN customers cu ON cu.id = c."customerId"
      LEFT JOIN clinic_patient_profiles p ON p."customerId" = c."customerId" AND p."tenantId" = c."tenantId"
      LEFT JOIN hospital_admissions a ON a.id = c."admissionId"
      LEFT JOIN hospital_wards w ON w.id = a."wardId"
      WHERE c."tenantId" = ${tenant}
        AND (${customerId || null}::text IS NULL OR c."customerId" = ${customerId || null})
        AND (${admissionId || null}::text IS NULL OR c."admissionId" = ${admissionId || null})
        AND (${encounterId || null}::text IS NULL OR c."encounterId" = ${encounterId || null})
        AND (${labOrderId || null}::text IS NULL OR c."labOrderId" = ${labOrderId || null})
        AND (${status || null}::text IS NULL OR c.status = ${status || null})
      ORDER BY c."createdAt" DESC LIMIT 1000`;
    res.json({ charges: rows });
  } catch (error) { fail(res, error, 'Could not load patient charges.'); }
});

router.post('/billing/charges', requirePermission('canCreateHospitalBilling'), async (req, res) => {
  const customerId = text(req.body.customerId);
  const chargeType = text(req.body.chargeType) || 'other';
  const description = text(req.body.description);
  const quantity = num(req.body.quantity) ?? 1;
  const unitPrice = num(req.body.unitPrice);
  if (!customerId || !description) return res.status(400).json({ error: 'Select a patient and describe the charge.' });
  if (!['consultation', 'admission_fee', 'admission_deposit', 'ward_days', 'lab_test', 'procedure', 'other'].includes(chargeType)) return res.status(400).json({ error: 'Choose a valid charge type.' });
  if (quantity <= 0 || unitPrice === null || unitPrice < 0 || quantity * unitPrice <= 0) return res.status(400).json({ error: 'Quantity and price must produce a charge above zero.' });
  const tenant = tenantId(req);
  const encounterId = text(req.body.encounterId) || null;
  const admissionId = text(req.body.admissionId) || null;
  const labOrderId = text(req.body.labOrderId) || null;
  try {
    if (!await requireClinicPatient(tenant, customerId)) return res.status(404).json({ error: 'Clinic patient not found.' });
    if (encounterId) {
      const rows = await prisma.$queryRaw`SELECT id FROM clinic_encounters WHERE id = ${encounterId} AND "tenantId" = ${tenant} AND "customerId" = ${customerId}`;
      if (!rows.length) return res.status(400).json({ error: 'Encounter does not belong to this patient.' });
    }
    if (admissionId) {
      const rows = await prisma.$queryRaw`SELECT id FROM hospital_admissions WHERE id = ${admissionId} AND "tenantId" = ${tenant} AND "customerId" = ${customerId}`;
      if (!rows.length) return res.status(400).json({ error: 'Admission does not belong to this patient.' });
    }
    if (labOrderId) {
      const rows = await prisma.$queryRaw`SELECT id FROM clinic_lab_orders WHERE id = ${labOrderId} AND "tenantId" = ${tenant} AND "customerId" = ${customerId}`;
      if (!rows.length) return res.status(400).json({ error: 'Laboratory order does not belong to this patient.' });
    }
    const chargeId = await addHospitalCharge({ tenantId: tenant, customerId, chargeType, description, quantity, unitPrice, encounterId, admissionId, labOrderId, createdByUserId: req.user.id });
    if (!chargeId) return res.status(409).json({ error: 'An active charge of this type already exists for the linked record.' });
    res.status(201).json({ id: chargeId, message: 'Charge added.' });
  } catch (error) { fail(res, error, 'Could not add charge.'); }
});

router.post('/billing/charges/:id/waive', requirePermission('canEditHospitalBilling'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`UPDATE hospital_charges SET status = 'waived', "waivedReason" = ${text(req.body.reason) || null}, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)} AND status = 'pending'`;
    if (!result) return res.status(404).json({ error: 'Pending charge not found.' });
    res.json({ message: 'Charge waived.' });
  } catch (error) { fail(res, error, 'Could not waive charge.'); }
});

router.post('/billing/charges/mark-invoiced', requireAnyPermission(['canEditHospitalBilling', 'canCreateReceivable']), async (req, res) => {
  const saleId = text(req.body.saleId);
  const chargeIds = Array.isArray(req.body.chargeIds) ? req.body.chargeIds.map(text).filter(Boolean).slice(0, 500) : [];
  if (!saleId || !chargeIds.length) return res.status(400).json({ error: 'An invoice and at least one charge are required.' });
  try {
    const updated = await prisma.$executeRaw`UPDATE hospital_charges SET status = 'invoiced', "invoiceSaleId" = ${saleId}, "updatedAt" = NOW() WHERE "tenantId" = ${tenantId(req)} AND status = 'pending' AND id IN (${Prisma.join(chargeIds)})`;
    res.json({ message: `${updated} charge(s) linked to the invoice.`, updated });
  } catch (error) { fail(res, error, 'Could not link charges to the invoice.'); }
});

export default router;
