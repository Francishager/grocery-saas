import { Router } from 'express';
import { randomInt, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import PDFDocument from 'pdfkit';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { sendMail } from '../mailer.js';
import { sendSms } from '../src/services/sms/smsService.js';
import { authenticateToken, requireAnyPermission, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireTransactionQuota } from '../middleware/transactionQuota.js';
import { requireFeature, requireSchoolFeature, requireAnySchoolFeature, SCHOOL_AREA_FEATURES, getTenantFeatures, hasFeatureAccess } from '../middleware/featureCheck.js';
import { safeCloudinaryId, uploadBufferToCloudinary } from '../src/utils/cloudinaryUpload.js';
import { getJwtSecret } from '../src/utils/jwtSecret.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { getReceivablesAccountingConfig, postReceivablesJournal } from '../src/services/receivablesAccountingService.js';
import { ensurePropertyCashLedgerAccount } from '../src/services/propertyAccountingService.js';
import { syncLinkedTransactionAccountBalance } from '../src/utils/accountingSync.js';

const router = Router();
// Parent-portal routes live on their own router mounted BEFORE the staff
// authenticateToken/requireTenant middleware — parents are not tenant users.
const parentRouter = Router();
const tenantId = req => req.user.tenantId || req.user.tenant_id || req.user.business_id;
const id = () => randomUUID();
const text = value => String(value ?? '').trim();
const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const fail = (res, error, fallback) => {
  console.error(fallback, error?.code || error?.message || error);
  return res.status(error?.statusCode || 500).json({ error: error?.statusCode ? error.message : fallback });
};
const dateOrNull = value => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const LETTER_GRADES = [
  { min: 80, grade: 'A' }, { min: 70, grade: 'B' }, { min: 60, grade: 'C' },
  { min: 50, grade: 'D' }, { min: 40, grade: 'E' }, { min: 0, grade: 'F' },
];
const letterGrade = score => {
  const s = Number(score);
  if (!Number.isFinite(s)) return null;
  return (LETTER_GRADES.find(g => s >= g.min) || LETTER_GRADES[LETTER_GRADES.length - 1]).grade;
};
const EMPLOYABLE_STATUSES = ['active', 'on_leave', 'on_probation'];
const employeeDisplayName = e => [e?.firstName, e?.middleName, e?.lastName].filter(Boolean).join(' ').trim();
const findSchoolEmployee = (tenant, employeeId) => {
  const employeeIdText = text(employeeId);
  if (!employeeIdText) return Promise.resolve(null);
  return prisma.employee.findFirst({
    where: { id: employeeIdText, tenantId: tenant, status: { in: EMPLOYABLE_STATUSES } },
    select: { id: true, firstName: true, middleName: true, lastName: true, employeeNumber: true, jobTitle: true },
  });
};

// ---------------------------------------------------------------- fee accounting
// School fees post through the tenant's receivables accounting config: billing
// debits the receivable control account and credits fee revenue; collections
// debit the deposit account and credit receivables (or revenue when the
// original billing was never posted, e.g. accounting enabled later).
const schoolFeeBillingJournal = async (tx, { tenant, userId, feeId, amount, description }) => {
  const config = await getReceivablesAccountingConfig(tx, tenant);
  if (!config?.isEnabled || !config.receivableAccountId || !config.salesRevenueAccountId) return { posted: false, disabled: true };
  return postReceivablesJournal(tx, {
    tenantId: tenant,
    userId,
    sourceType: 'SCHOOL_FEE',
    sourceId: feeId,
    reference: feeId,
    description,
    lines: [
      { accountId: config.receivableAccountId, debit: amount, credit: 0, description: 'Student fee receivable' },
      { accountId: config.salesRevenueAccountId, debit: 0, credit: amount, description: 'Fee revenue billed' },
    ],
  });
};

const schoolFeeWaiverJournal = async (tx, { tenant, userId, feeId, amount, description }) => {
  const config = await getReceivablesAccountingConfig(tx, tenant);
  if (!config?.isEnabled || !config.receivableAccountId || !config.salesRevenueAccountId) return { posted: false, disabled: true };
  const billingPosted = await tx.journalEntry.findFirst({
    where: { tenantId: tenant, sourceType: 'SCHOOL_FEE', sourceId: feeId, status: 'posted' },
    select: { id: true },
  });
  if (!billingPosted) return { posted: false, noBilling: true };
  return postReceivablesJournal(tx, {
    tenantId: tenant,
    userId,
    sourceType: 'SCHOOL_FEE_WAIVER',
    sourceId: feeId,
    reference: feeId,
    description,
    lines: [
      { accountId: config.salesRevenueAccountId, debit: amount, credit: 0, description: 'Fee revenue waived' },
      { accountId: config.receivableAccountId, debit: 0, credit: amount, description: 'Student fee receivable waived' },
    ],
  });
};

router.use(parentRouter);
router.use(authenticateToken, requireTenant, requireFeature('education_management'));

// ---------------------------------------------------------------- image uploads (student/guardian photos)
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.post('/uploads/image', requireSchoolFeature('school.students'), requirePermission('canCreateSchoolStudents'), imageUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !String(req.file.mimetype || '').startsWith('image/')) {
      return res.status(400).json({ error: 'Choose an image file (JPEG, PNG or WebP).' });
    }
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      folder: `jibusales/school/${tenantId(req)}/admissions`,
      publicId: `${Date.now()}-${safeCloudinaryId(req.file.originalname)}`,
      resourceType: 'image',
    });
    res.status(201).json({ url: result.secure_url });
  } catch (error) { fail(res, error, 'Could not upload the image.'); }
});

// ---------------------------------------------------------------- dashboard
router.get('/dashboard', requirePermission('canViewSchool'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const features = req.tenantFeatures || await getTenantFeatures(tenant);
    const area = (name) => hasFeatureAccess(features, name);
    const [students, classes, attendance, fees] = await Promise.all([
      area('school.students') ? prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM school_students WHERE "tenantId" = ${tenant} AND status = 'active'` : Promise.resolve([{ count: 0 }]),
      area('school.academics') ? prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM school_classes c WHERE c."tenantId" = ${tenant} AND c."isActive" AND EXISTS (SELECT 1 FROM school_academic_years y WHERE y.id = c."academicYearId" AND y."isCurrent")` : Promise.resolve([{ count: 0 }]),
      area('school.attendance') ? prisma.$queryRaw`SELECT COUNT(*)::int AS marked, COUNT(*) FILTER (WHERE status = 'present')::int AS present, COUNT(*) FILTER (WHERE status = 'absent')::int AS absent FROM school_attendance WHERE "tenantId" = ${tenant} AND "sessionDate" = CURRENT_DATE` : Promise.resolve([{ marked: 0, present: 0, absent: 0 }]),
      area('school.fees') ? prisma.$queryRaw`SELECT COALESCE(SUM(amount - "paidAmount"), 0)::float AS outstanding, COALESCE(SUM("paidAmount"), 0)::float AS collected FROM school_fees WHERE "tenantId" = ${tenant} AND status IN ('pending', 'partial')` : Promise.resolve([{ outstanding: 0, collected: 0 }]),
    ]);
    const att = attendance[0] || {};
    res.json({
      features: {
        students: area('school.students'), attendance: area('school.attendance'), academics: area('school.academics'),
        assessments: area('school.assessments'), fees: area('school.fees'), wellness: area('school.wellness'),
        transport: area('school.transport'), pickups: area('school.pickups'), messages: area('school.messages'),
      },
      activeStudents: students[0]?.count || 0,
      activeClasses: classes[0]?.count || 0,
      attendanceToday: { marked: att.marked || 0, present: att.present || 0, absent: att.absent || 0 },
      fees: { outstanding: Number(fees[0]?.outstanding || 0), collected: Number(fees[0]?.collected || 0) },
    });
  } catch (error) { fail(res, error, 'Could not load school summary.'); }
});

// ---------------------------------------------------------------- reports
router.get('/reports', requireAnySchoolFeature(['school.students','school.attendance','school.academics','school.assessments','school.fees']), requireAnyPermission(['canViewSchoolReports', 'canViewSchoolFees', 'canViewSchoolAttendance', 'canViewSchoolAcademics', 'canViewSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const from = dateOrNull(req.query.from);
    const to = dateOrNull(req.query.to);
    const fromDate = from || null;
    const toDate = to ? new Date(to.getTime() + 24 * 60 * 60 * 1000 - 1) : null;

    const [students, fees, feesByClass, collectionsByMonth, attendance, attendanceByClass, defaulters] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active,
        COUNT(*) FILTER (WHERE status = 'active' AND LOWER(gender) = 'male')::int AS male,
        COUNT(*) FILTER (WHERE status = 'active' AND LOWER(gender) = 'female')::int AS female,
        COUNT(*) FILTER (WHERE "enrollmentDate" >= date_trunc('year', CURRENT_DATE))::int AS "newThisYear"
        FROM school_students WHERE "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS invoices,
        COALESCE(SUM(amount), 0)::float AS billed,
        COALESCE(SUM("paidAmount"), 0)::float AS collected,
        COALESCE(SUM(amount - "paidAmount"), 0) FILTER (WHERE status IN ('pending', 'partial'))::float AS outstanding,
        COUNT(*) FILTER (WHERE status = 'paid')::int AS "paidCount",
        COUNT(*) FILTER (WHERE status = 'partial')::int AS "partialCount",
        COUNT(*) FILTER (WHERE status = 'pending')::int AS "pendingCount",
        COUNT(*) FILTER (WHERE status = 'waived')::int AS "waivedCount",
        COUNT(*) FILTER (WHERE status IN ('pending', 'partial') AND "dueDate" < CURRENT_DATE)::int AS "overdueCount"
        FROM school_fees WHERE "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT c.name AS "className", COUNT(DISTINCT f."studentId")::int AS students,
        COALESCE(SUM(f.amount), 0)::float AS billed, COALESCE(SUM(f."paidAmount"), 0)::float AS collected,
        COALESCE(SUM(f.amount - f."paidAmount"), 0) FILTER (WHERE f.status IN ('pending', 'partial'))::float AS outstanding
        FROM school_fees f JOIN school_students s ON s.id = f."studentId" LEFT JOIN school_classes c ON c.id = s."classId"
        WHERE f."tenantId" = ${tenant} GROUP BY c.name ORDER BY c.name`,
      prisma.$queryRaw`SELECT to_char(p."createdAt", 'YYYY-MM') AS month, COUNT(*)::int AS payments,
        COALESCE(SUM(p.amount), 0)::float AS collected
        FROM school_fee_payments p WHERE p."tenantId" = ${tenant}
        AND (${fromDate}::timestamp IS NULL OR p."createdAt" >= ${fromDate})
        AND (${toDate}::timestamp IS NULL OR p."createdAt" <= ${toDate})
        GROUP BY 1 ORDER BY 1 DESC LIMIT 24`,
      prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM school_attendance
        WHERE "tenantId" = ${tenant}
        AND (${fromDate}::date IS NULL OR "sessionDate" >= ${fromDate}::date)
        AND (${toDate}::date IS NULL OR "sessionDate" <= ${toDate}::date)
        GROUP BY status`,
      prisma.$queryRaw`SELECT c.name AS "className",
        COUNT(*) FILTER (WHERE a.status = 'present')::int AS present,
        COUNT(*) FILTER (WHERE a.status = 'absent')::int AS absent,
        COUNT(*) FILTER (WHERE a.status = 'late')::int AS late,
        COUNT(*)::int AS marked
        FROM school_attendance a JOIN school_classes c ON c.id = a."classId"
        WHERE a."tenantId" = ${tenant}
        AND (${fromDate}::date IS NULL OR a."sessionDate" >= ${fromDate}::date)
        AND (${toDate}::date IS NULL OR a."sessionDate" <= ${toDate}::date)
        GROUP BY c.name ORDER BY c.name`,
      prisma.$queryRaw`SELECT s."firstName" || ' ' || s."lastName" AS "studentName", s."admissionNo",
        c.name AS "className", COALESCE(SUM(f.amount - f."paidAmount"), 0)::float AS balance,
        MIN(f."dueDate") AS "oldestDue"
        FROM school_fees f JOIN school_students s ON s.id = f."studentId" LEFT JOIN school_classes c ON c.id = s."classId"
        WHERE f."tenantId" = ${tenant} AND f.status IN ('pending', 'partial')
        GROUP BY s.id, s."firstName", s."lastName", s."admissionNo", c.name
        HAVING SUM(f.amount - f."paidAmount") > 0 ORDER BY balance DESC LIMIT 10`,
    ]);

    const s = students[0] || {};
    const f = fees[0] || {};
    const att = attendance.reduce((acc, r) => ({ ...acc, [r.status]: r.count, marked: (acc.marked || 0) + r.count }), {});
    const billed = Number(f.billed || 0);
    const collected = Number(f.collected || 0);
    const marked = att.marked || 0;
    const present = att.present || 0;

    res.json({
      summary: {
        activeStudents: s.active || 0,
        maleStudents: s.male || 0,
        femaleStudents: s.female || 0,
        newStudents: s.newThisYear || 0,
        feeInvoices: f.invoices || 0,
        feesBilled: billed,
        feesCollected: collected,
        feesOutstanding: Number(f.outstanding || 0),
        collectionRate: billed > 0 ? Math.round((collected / billed) * 1000) / 10 : 0,
        paidFees: f.paidCount || 0,
        partialFees: f.partialCount || 0,
        pendingFees: f.pendingCount || 0,
        waivedFees: f.waivedCount || 0,
        overdueFees: f.overdueCount || 0,
        attendanceMarked: marked,
        attendancePresent: present,
        attendanceAbsent: att.absent || 0,
        attendanceLate: att.late || 0,
        attendanceRate: marked > 0 ? Math.round((present / marked) * 1000) / 10 : 0,
      },
      feesByClass,
      collectionsByMonth,
      attendanceByClass,
      defaulters,
    });
  } catch (error) { fail(res, error, 'Could not load school reports.'); }
});

// ---------------------------------------------------------------- academics
router.get('/academics', requireAnySchoolFeature(SCHOOL_AREA_FEATURES.filter((f) => f !== 'school.notifications')), requireAnyPermission(['canViewSchoolAcademics', 'canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canDeleteSchoolAcademics', 'canViewSchoolStudents', 'canViewSchoolAttendance', 'canViewSchoolAssessments', 'canViewSchoolFees']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [years, terms, classes, subjects, classSubjects] = await Promise.all([
      prisma.$queryRaw`SELECT * FROM school_academic_years WHERE "tenantId" = ${tenant} ORDER BY "startDate" DESC`,
      prisma.$queryRaw`SELECT t.*, y.name AS "yearName" FROM school_terms t JOIN school_academic_years y ON y.id = t."academicYearId" WHERE t."tenantId" = ${tenant} ORDER BY y."startDate" DESC, t.sequence`,
      prisma.$queryRaw`SELECT c.*, y.name AS "yearName", COALESCE(NULLIF(TRIM(CONCAT_WS(' ', e."firstName", e."middleName", e."lastName")), ''), c."classTeacherName") AS "classTeacherName", (SELECT COUNT(*)::int FROM school_students s WHERE s."classId" = c.id AND s.status = 'active') AS "studentCount" FROM school_classes c JOIN school_academic_years y ON y.id = c."academicYearId" LEFT JOIN employees e ON e.id = c."classTeacherEmployeeId" WHERE c."tenantId" = ${tenant} ORDER BY y."startDate" DESC, c.name`,
      prisma.$queryRaw`SELECT * FROM school_subjects WHERE "tenantId" = ${tenant} ORDER BY name`,
      prisma.$queryRaw`SELECT cs.*, s.name AS "subjectName", c.name AS "className", COALESCE(NULLIF(TRIM(CONCAT_WS(' ', te."firstName", te."middleName", te."lastName")), ''), cs."teacherName") AS "teacherName" FROM school_class_subjects cs JOIN school_subjects s ON s.id = cs."subjectId" JOIN school_classes c ON c.id = cs."classId" LEFT JOIN employees te ON te.id = cs."teacherEmployeeId" WHERE cs."tenantId" = ${tenant} ORDER BY c.name, s.name`,
    ]);
    res.json({ years, terms, classes, subjects, classSubjects });
  } catch (error) { fail(res, error, 'Could not load academic structure.'); }
});

// Staff directory for teacher assignment — links class/subject teachers to
// employee records so payroll and staff attendance stay integrated.
router.get('/staff', requireAnySchoolFeature(SCHOOL_AREA_FEATURES.filter((f) => f !== 'school.notifications')), requireAnyPermission(['canViewSchoolAcademics', 'canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canViewSchoolStudents', 'canViewSchoolAttendance', 'canViewSchoolAssessments', 'canViewSchoolFees', 'canViewHR', 'canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']), async (req, res) => {
  try {
    const employees = await prisma.employee.findMany({
      where: { tenantId: tenantId(req), status: { in: EMPLOYABLE_STATUSES } },
      select: { id: true, firstName: true, middleName: true, lastName: true, employeeNumber: true, jobTitle: true, department: { select: { name: true } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 500,
    });
    res.json({ staff: employees.map(e => ({ ...e, name: employeeDisplayName(e) || e.employeeNumber || e.id })) });
  } catch (error) { fail(res, error, 'Could not load school staff.'); }
});

router.post('/academic-years', requireSchoolFeature('school.academics'), requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
  const name = text(req.body.name);
  const startDate = dateOrNull(req.body.startDate);
  const endDate = dateOrNull(req.body.endDate);
  if (!name || !startDate || !endDate || startDate === undefined || endDate === undefined) return res.status(400).json({ error: 'Year name and valid start/end dates are required.' });
  try {
    const yearId = id();
    await prisma.$transaction(async tx => {
      if (req.body.isCurrent) await tx.$executeRaw`UPDATE school_academic_years SET "isCurrent" = FALSE, "updatedAt" = NOW() WHERE "tenantId" = ${tenantId(req)}`;
      await tx.$executeRaw`INSERT INTO school_academic_years (id, "tenantId", name, "startDate", "endDate", "isCurrent") VALUES (${yearId}, ${tenantId(req)}, ${name}, ${startDate}, ${endDate}, ${Boolean(req.body.isCurrent)})`;
    });
    res.status(201).json({ id: yearId, message: 'Academic year created.' });
  } catch (error) { fail(res, error, 'Could not create academic year.'); }
});

router.post('/terms', requireSchoolFeature('school.academics'), requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
  const academicYearId = text(req.body.academicYearId);
  const name = text(req.body.name);
  const startDate = dateOrNull(req.body.startDate);
  const endDate = dateOrNull(req.body.endDate);
  const sequence = Number.isInteger(Number(req.body.sequence)) ? Number(req.body.sequence) : 1;
  if (!academicYearId || !name || !startDate || !endDate || startDate === undefined || endDate === undefined) return res.status(400).json({ error: 'Term name, academic year and valid dates are required.' });
  try {
    const year = await prisma.$queryRaw`SELECT id FROM school_academic_years WHERE id = ${academicYearId} AND "tenantId" = ${tenantId(req)}`;
    if (!year.length) return res.status(404).json({ error: 'Academic year not found.' });
    const termId = id();
    await prisma.$transaction(async tx => {
      if (req.body.isCurrent) await tx.$executeRaw`UPDATE school_terms SET "isCurrent" = FALSE, "updatedAt" = NOW() WHERE "tenantId" = ${tenantId(req)}`;
      await tx.$executeRaw`INSERT INTO school_terms (id, "tenantId", "academicYearId", name, sequence, "startDate", "endDate", "isCurrent") VALUES (${termId}, ${tenantId(req)}, ${academicYearId}, ${name}, ${sequence}, ${startDate}, ${endDate}, ${Boolean(req.body.isCurrent)})`;
    });
    res.status(201).json({ id: termId, message: 'Term created.' });
  } catch (error) { fail(res, error, 'Could not create term.'); }
});

router.post('/classes', requireSchoolFeature('school.academics'), requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
  const academicYearId = text(req.body.academicYearId);
  const name = text(req.body.name);
  if (!academicYearId || !name) return res.status(400).json({ error: 'Class name and academic year are required.' });
  try {
    const year = await prisma.$queryRaw`SELECT id FROM school_academic_years WHERE id = ${academicYearId} AND "tenantId" = ${tenantId(req)}`;
    if (!year.length) return res.status(404).json({ error: 'Academic year not found.' });
    const classTeacherEmployeeId = text(req.body.classTeacherEmployeeId) || null;
    let classTeacherName = text(req.body.classTeacherName) || null;
    if (classTeacherEmployeeId) {
      const employee = await findSchoolEmployee(tenantId(req), classTeacherEmployeeId);
      if (!employee) return res.status(404).json({ error: 'Class teacher employee not found.' });
      classTeacherName = employeeDisplayName(employee) || classTeacherName;
    }
    const classId = id();
    await prisma.$executeRaw`INSERT INTO school_classes (id, "tenantId", "academicYearId", name, "gradeLevel", "section", "stream", capacity, "classTeacherName", "classTeacherEmployeeId") VALUES (${classId}, ${tenantId(req)}, ${academicYearId}, ${name}, ${text(req.body.gradeLevel) || null}, ${text(req.body.section) || null}, ${text(req.body.stream) || null}, ${num(req.body.capacity)}, ${classTeacherName}, ${classTeacherEmployeeId})`;
    res.status(201).json({ id: classId, message: 'Class created.' });
  } catch (error) { fail(res, error, 'Could not create class.'); }
});

router.patch('/classes/:id', requireSchoolFeature('school.academics'), requireAnyPermission(['canEditSchoolAcademics']), async (req, res) => {
  try {
    if (req.body.classTeacherEmployeeId !== undefined) {
      const employeeId = text(req.body.classTeacherEmployeeId) || null;
      if (employeeId) {
        const employee = await findSchoolEmployee(tenantId(req), employeeId);
        if (!employee) return res.status(404).json({ error: 'Class teacher employee not found.' });
        if (req.body.classTeacherName === undefined) req.body.classTeacherName = employeeDisplayName(employee);
      } else if (req.body.classTeacherName === undefined) {
        req.body.classTeacherName = null;
      }
    }
    const result = await prisma.$executeRaw`UPDATE school_classes SET name = COALESCE(${req.body.name === undefined ? null : text(req.body.name) || null}, name), "gradeLevel" = COALESCE(${req.body.gradeLevel === undefined ? null : text(req.body.gradeLevel) || null}, "gradeLevel"), "section" = COALESCE(${req.body.section === undefined ? null : text(req.body.section) || null}, "section"), "stream" = COALESCE(${req.body.stream === undefined ? null : text(req.body.stream) || null}, "stream"), capacity = COALESCE(${req.body.capacity === undefined ? null : num(req.body.capacity)}, capacity), "classTeacherName" = COALESCE(${req.body.classTeacherName === undefined ? null : text(req.body.classTeacherName) || null}, "classTeacherName"), "classTeacherEmployeeId" = CASE WHEN ${req.body.classTeacherEmployeeId === undefined} THEN "classTeacherEmployeeId" ELSE ${text(req.body.classTeacherEmployeeId) || null} END, "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Class not found.' });
    res.json({ message: 'Class updated.' });
  } catch (error) { fail(res, error, 'Could not update class.'); }
});

router.post('/subjects', requireSchoolFeature('school.academics'), requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
  const name = text(req.body.name);
  if (!name) return res.status(400).json({ error: 'Subject name is required.' });
  try {
    const subjectId = id();
    await prisma.$executeRaw`INSERT INTO school_subjects (id, "tenantId", name, code) VALUES (${subjectId}, ${tenantId(req)}, ${name}, ${text(req.body.code) || null})`;
    res.status(201).json({ id: subjectId, message: 'Subject created.' });
  } catch (error) { fail(res, error, 'Could not create subject.'); }
});

router.put('/classes/:id/subjects', requireSchoolFeature('school.academics'), requireAnyPermission(['canEditSchoolAcademics']), async (req, res) => {
  const classId = text(req.params.id);
  const subjects = Array.isArray(req.body.subjects) ? req.body.subjects.slice(0, 100) : [];
  try {
    const klass = await prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`;
    if (!klass.length) return res.status(404).json({ error: 'Class not found.' });
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`DELETE FROM school_class_subjects WHERE "classId" = ${classId} AND "tenantId" = ${tenantId(req)}`;
      for (const item of subjects) {
        const subjectId = text(item.subjectId);
        if (!subjectId) continue;
        const subject = await tx.$queryRaw`SELECT id FROM school_subjects WHERE id = ${subjectId} AND "tenantId" = ${tenantId(req)}`;
        if (!subject.length) continue;
        let teacherEmployeeId = text(item.teacherEmployeeId) || null;
        let teacherName = text(item.teacherName) || null;
        if (teacherEmployeeId) {
          const employee = await findSchoolEmployee(tenantId(req), teacherEmployeeId);
          if (employee) teacherName = employeeDisplayName(employee) || teacherName;
          else teacherEmployeeId = null;
        }
        await tx.$executeRaw`INSERT INTO school_class_subjects (id, "tenantId", "classId", "subjectId", "teacherName", "teacherEmployeeId") VALUES (${id()}, ${tenantId(req)}, ${classId}, ${subjectId}, ${teacherName}, ${teacherEmployeeId}) ON CONFLICT ("classId", "subjectId") DO NOTHING`;
      }
    });
    res.json({ message: 'Class subjects updated.' });
  } catch (error) { fail(res, error, 'Could not update class subjects.'); }
});

// ---------------------------------------------------------------- students & guardians
// Guardian dedupe: siblings share one guardian record (and one portal account)
// when email or phone matches an existing guardian in the same tenant.
const guardianDisplayName = g => text(g.name) || [g.firstName, g.middleName, g.lastName].map(text).filter(Boolean).join(' ').trim() || 'Parent/Guardian';

async function findGuardianMatch(tx, tenant, { email, phone }) {
  const e = text(email).toLowerCase() || null;
  const p = text(phone) || null;
  if (!e && !p) return null;
  const rows = await tx.$queryRaw`
    SELECT id, email, phone FROM school_guardians
    WHERE "tenantId" = ${tenant}
      AND ((${e}::text IS NOT NULL AND lower(email) = ${e}) OR (${p}::text IS NOT NULL AND phone = ${p}))
    ORDER BY "createdAt" ASC LIMIT 1`;
  return rows[0] || null;
}

async function upsertGuardian(tx, tenant, g) {
  const email = text(g.email) || null;
  const phone = text(g.phone) || null;
  const existing = await findGuardianMatch(tx, tenant, { email, phone });
  if (existing) {
    await tx.$executeRaw`UPDATE school_guardians SET
      email = COALESCE(email, ${email}), phone = COALESCE(phone, ${phone}),
      "nationalId" = COALESCE("nationalId", ${text(g.nationalId) || null}),
      "photoUrl" = COALESCE("photoUrl", ${text(g.photoUrl) || null}),
      "receivesSms" = "receivesSms" OR ${g.receivesSms !== false},
      "receivesEmail" = "receivesEmail" OR ${g.receivesEmail !== false},
      "updatedAt" = NOW()
      WHERE id = ${existing.id}`;
    return { guardianId: existing.id, email: existing.email || email, matched: true };
  }
  const guardianId = id();
  await tx.$executeRaw`INSERT INTO school_guardians (id, "tenantId", name, relationship, phone, email, "nationalId", "photoUrl", "receivesSms", "receivesEmail")
    VALUES (${guardianId}, ${tenant}, ${guardianDisplayName(g)}, ${text(g.relationship) || 'parent'}, ${phone}, ${email}, ${text(g.nationalId) || null}, ${text(g.photoUrl) || null}, ${g.receivesSms !== false}, ${g.receivesEmail !== false})`;
  return { guardianId, email, matched: false };
}

async function linkGuardianToStudent(tx, tenant, studentId, guardianId, isPrimary) {
  await tx.$executeRaw`INSERT INTO school_student_guardians (id, "tenantId", "studentId", "guardianId", "isPrimary", "canPayFees")
    VALUES (${id()}, ${tenant}, ${studentId}, ${guardianId}, ${isPrimary}, TRUE)
    ON CONFLICT ("studentId", "guardianId") DO UPDATE SET "isPrimary" = school_student_guardians."isPrimary" OR EXCLUDED."isPrimary"`;
}

// Creates (or resets) a parent portal password on the guardian record and emails
// the login credentials. Existing portal accounts keep their password.
async function provisionParentPortal({ guardianId, tenant, email, studentName }) {
  const [guardian] = await prisma.$queryRaw`SELECT id, "passwordHash" FROM school_guardians WHERE id = ${guardianId} AND "tenantId" = ${tenant}`;
  if (!guardian || guardian.passwordHash) return { provisioned: false };
  const tempPassword = `Jibu-${randomInt(100000, 999999)}`;
  const passwordHash = await bcrypt.hash(tempPassword, 10);
  await prisma.$executeRaw`UPDATE school_guardians SET "passwordHash" = ${passwordHash}, "portalEnabled" = TRUE, "portalCredentialsSentAt" = NOW(), "updatedAt" = NOW() WHERE id = ${guardianId}`;
  const [tenantRow] = await prisma.$queryRaw`SELECT name FROM tenants WHERE id = ${tenant}`;
  const schoolName = tenantRow?.name || 'your school';
  const portalUrl = `${String(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/parent`;
  try {
    await sendMail(email, `Your ${schoolName} parent portal access`,
      `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
        <h2>${escapeHtml(schoolName)} — Parent Portal</h2>
        <p>Hello,</p>
        <p>A parent portal account has been created for you${studentName ? ` following the registration of <b>${escapeHtml(studentName)}</b>` : ''}.</p>
        <p>Sign in at <a href="${escapeHtml(portalUrl)}">${escapeHtml(portalUrl)}</a> with:</p>
        <p><b>Email:</b> ${escapeHtml(email)}<br/><b>Temporary password:</b> <code>${escapeHtml(tempPassword)}</code></p>
        <p>You can view your child's attendance, transport and pick-up updates, sick bay visits and fee balance, and you will receive SMS/email notifications about your child.</p>
        <p style="color:#6b7280;font-size:13px">If you did not expect this, please contact the school office.</p>
      </div>`);
  } catch (mailError) {
    console.error('Parent portal credentials email failed:', mailError?.message || mailError);
  }
  return { provisioned: true };
}

async function runPortalJobs(jobs) {
  let provisioned = 0;
  for (const job of jobs) {
    try {
      const result = await provisionParentPortal(job);
      if (result.provisioned) provisioned += 1;
    } catch (error) {
      console.error('Parent portal provisioning failed:', error?.message || error);
    }
  }
  return provisioned;
}
router.get('/students', requireAnySchoolFeature(['school.students','school.attendance','school.academics','school.assessments','school.fees','school.wellness','school.transport','school.pickups','school.messages']), requireAnyPermission(['canViewSchoolStudents', 'canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const classId = text(req.query.classId);
    const status = text(req.query.status);
    const q = text(req.query.q);
    const rows = await prisma.$queryRaw`
      SELECT s.*, c.name AS "className", y.name AS "yearName",
        (SELECT g.name || ' (' || COALESCE(g.relationship, 'guardian') || ')' FROM school_student_guardians sg JOIN school_guardians g ON g.id = sg."guardianId" WHERE sg."studentId" = s.id AND sg."isPrimary" LIMIT 1) AS "primaryGuardian",
        (SELECT g.phone FROM school_student_guardians sg JOIN school_guardians g ON g.id = sg."guardianId" WHERE sg."studentId" = s.id AND sg."isPrimary" LIMIT 1) AS "guardianPhone",
        (SELECT COALESCE(SUM(f.amount - f."paidAmount"), 0)::float FROM school_fees f WHERE f."studentId" = s.id AND f.status IN ('pending', 'partial')) AS "feeBalance"
      FROM school_students s
      LEFT JOIN school_classes c ON c.id = s."classId"
      LEFT JOIN school_academic_years y ON y.id = c."academicYearId"
      WHERE s."tenantId" = ${tenant}
        AND (${classId || null}::text IS NULL OR s."classId" = ${classId || null})
        AND (${status || null}::text IS NULL OR s.status = ${status || null})
        AND (${q || null}::text IS NULL OR (s."firstName" || ' ' || s."lastName") ILIKE ${'%' + (q || '') + '%' } OR s."admissionNo" ILIKE ${'%' + (q || '') + '%' })
      ORDER BY s."lastName", s."firstName" LIMIT 2000`;
    res.json({ students: rows });
  } catch (error) { fail(res, error, 'Could not load students.'); }
});

router.post('/students', requireSchoolFeature('school.students'), requirePermission('canCreateSchoolStudents'), async (req, res) => {
  const firstName = text(req.body.firstName);
  const lastName = text(req.body.lastName);
  const admissionNo = text(req.body.admissionNo);
  if (!firstName || !lastName || !admissionNo) return res.status(400).json({ error: 'Admission number, first name and last name are required.' });
  const classId = text(req.body.classId) || null;
  if (classId) {
    const klass = await prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`;
    if (!klass.length) return res.status(400).json({ error: 'Choose a class belonging to this school.' });
  }
  const entranceScores = Array.isArray(req.body.entranceScores)
    ? JSON.stringify(req.body.entranceScores.filter(s => text(s?.subject) && s?.score !== undefined && s?.score !== '').map(s => ({ subject: text(s.subject), score: text(s.score), maxScore: text(s.maxScore) || null })).slice(0, 50))
    : (text(req.body.entranceScores) || null);
  const guardianRows = [];
  if (Array.isArray(req.body.guardians)) {
    for (const g of req.body.guardians.slice(0, 5)) {
      if (g && typeof g === 'object' && (text(g.firstName) || text(g.lastName) || text(g.name) || text(g.phone) || text(g.email))) guardianRows.push(g);
    }
  }
  const legacyGuardian = req.body.guardian && typeof req.body.guardian === 'object' ? req.body.guardian : null;
  if (legacyGuardian && (text(legacyGuardian.name) || text(legacyGuardian.phone)) && !guardianRows.length) {
    guardianRows.push({ ...legacyGuardian, isPrimary: true });
  }
  const portalJobs = [];
  try {
    const studentId = id();
    const tenant = tenantId(req);
    const studentName = `${firstName} ${lastName}`.trim();
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO school_students (id, "tenantId", "admissionNo", "firstName", "middleName", "lastName", gender, "dateOfBirth", "nationalId", "classId", "enrollmentDate", "studentEmail", address, "previousSchool", "entranceScores", "backgroundInfo", "photoUrl", notes)
        VALUES (${studentId}, ${tenant}, ${admissionNo}, ${firstName}, ${text(req.body.middleName) || null}, ${lastName}, ${text(req.body.gender) || null}, ${dateOrNull(req.body.dateOfBirth) ?? null}, ${text(req.body.nationalId) || null}, ${classId}, ${dateOrNull(req.body.enrollmentDate) ?? null}, ${text(req.body.studentEmail) || null}, ${text(req.body.address) || null}, ${text(req.body.previousSchool) || null}, ${entranceScores}, ${text(req.body.backgroundInfo) || null}, ${text(req.body.photoUrl) || null}, ${text(req.body.notes) || null})`;
      let primaryAssigned = false;
      for (const [index, guardian] of guardianRows.entries()) {
        const isPrimary = guardian.isPrimary === true || (!primaryAssigned && (index === 0 || guardianRows.length === 1));
        if (isPrimary) primaryAssigned = true;
        const { guardianId, email: guardianEmail } = await upsertGuardian(tx, tenant, guardian);
        await linkGuardianToStudent(tx, tenant, studentId, guardianId, isPrimary);
        if (guardian.portalAccess === true && guardianEmail) portalJobs.push({ guardianId, tenant, email: guardianEmail, studentName });
        // Link the guardian's other children already enrolled in this school.
        const linkedIds = Array.isArray(guardian.studentIds) ? guardian.studentIds.map(text).filter(Boolean).slice(0, 50) : [];
        if (linkedIds.length) {
          const valid = await tx.$queryRaw`SELECT id FROM school_students WHERE "tenantId" = ${tenant} AND id IN (${Prisma.join(linkedIds)})`;
          for (const row of valid) {
            await tx.$executeRaw`INSERT INTO school_student_guardians (id, "tenantId", "studentId", "guardianId", "isPrimary", "canPayFees") VALUES (${id()}, ${tenant}, ${row.id}, ${guardianId}, FALSE, TRUE) ON CONFLICT ("studentId", "guardianId") DO NOTHING`;
          }
        }
      }
    });
    const portalAccess = portalJobs.length ? await runPortalJobs(portalJobs) : 0;
    res.status(201).json({ id: studentId, portalAccess, message: portalAccess ? 'Student registered. Parent portal login details were emailed to the guardian.' : 'Student registered.' });
  } catch (error) { fail(res, error, 'Could not register student. The admission number may already be in use.'); }
});

router.get('/students/:id', requireSchoolFeature('school.students'), requireAnyPermission(['canViewSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [student] = await prisma.$queryRaw`
      SELECT s.*, c.name AS "className", c."classTeacherName", y.name AS "yearName"
      FROM school_students s LEFT JOIN school_classes c ON c.id = s."classId" LEFT JOIN school_academic_years y ON y.id = c."academicYearId"
      WHERE s.id = ${req.params.id} AND s."tenantId" = ${tenant}`;
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const guardians = await prisma.$queryRaw`SELECT g.*, sg.id AS "linkId", sg."isPrimary", sg."canPayFees" FROM school_guardians g JOIN school_student_guardians sg ON sg."guardianId" = g.id WHERE sg."studentId" = ${student.id} AND g."tenantId" = ${tenant} ORDER BY sg."isPrimary" DESC`;
    const fees = await prisma.$queryRaw`SELECT f.*, t.name AS "termName" FROM school_fees f LEFT JOIN school_terms t ON t.id = f."termId" WHERE f."studentId" = ${student.id} AND f."tenantId" = ${tenant} ORDER BY f."createdAt" DESC LIMIT 200`;
    res.json({ student, guardians, fees });
  } catch (error) { fail(res, error, 'Could not load student.'); }
});

router.patch('/students/:id', requireSchoolFeature('school.students'), requirePermission('canEditSchoolStudents'), async (req, res) => {
  const firstName = req.body.firstName === undefined ? undefined : text(req.body.firstName);
  const lastName = req.body.lastName === undefined ? undefined : text(req.body.lastName);
  if (firstName !== undefined && !firstName) return res.status(400).json({ error: 'First name cannot be empty.' });
  if (lastName !== undefined && !lastName) return res.status(400).json({ error: 'Last name cannot be empty.' });
  try {
    const classId = req.body.classId === undefined ? undefined : (text(req.body.classId) || null);
    if (classId) {
      const klass = await prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`;
      if (!klass.length) return res.status(400).json({ error: 'Choose a class belonging to this school.' });
    }
    const result = await prisma.$executeRaw`UPDATE school_students SET
      "firstName" = COALESCE(${firstName ?? null}, "firstName"),
      "middleName" = COALESCE(${req.body.middleName === undefined ? null : text(req.body.middleName) || null}, "middleName"),
      "lastName" = COALESCE(${lastName ?? null}, "lastName"),
      gender = COALESCE(${req.body.gender === undefined ? null : text(req.body.gender) || null}, gender),
      "dateOfBirth" = COALESCE(${req.body.dateOfBirth === undefined ? null : (dateOrNull(req.body.dateOfBirth) ?? null)}, "dateOfBirth"),
      "nationalId" = COALESCE(${req.body.nationalId === undefined ? null : text(req.body.nationalId) || null}, "nationalId"),
      "classId" = COALESCE(${classId ?? null}, "classId"),
      "enrollmentDate" = COALESCE(${req.body.enrollmentDate === undefined ? null : (dateOrNull(req.body.enrollmentDate) ?? null)}, "enrollmentDate"),
      "studentEmail" = COALESCE(${req.body.studentEmail === undefined ? null : text(req.body.studentEmail) || null}, "studentEmail"),
      address = COALESCE(${req.body.address === undefined ? null : text(req.body.address) || null}, address),
      "previousSchool" = COALESCE(${req.body.previousSchool === undefined ? null : text(req.body.previousSchool) || null}, "previousSchool"),
      "entranceScores" = COALESCE(${req.body.entranceScores === undefined ? null : (Array.isArray(req.body.entranceScores) ? JSON.stringify(req.body.entranceScores.filter(s => text(s?.subject) && s?.score !== undefined && s?.score !== '').map(s => ({ subject: text(s.subject), score: text(s.score), maxScore: text(s.maxScore) || null })).slice(0, 50)) : text(req.body.entranceScores) || null)}, "entranceScores"),
      "backgroundInfo" = COALESCE(${req.body.backgroundInfo === undefined ? null : text(req.body.backgroundInfo) || null}, "backgroundInfo"),
      "photoUrl" = COALESCE(${req.body.photoUrl === undefined ? null : text(req.body.photoUrl) || null}, "photoUrl"),
      notes = COALESCE(${req.body.notes === undefined ? null : text(req.body.notes) || null}, notes),
      "updatedAt" = NOW()
      WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Student not found.' });
    res.json({ message: 'Student updated.' });
  } catch (error) { fail(res, error, 'Could not update student.'); }
});

router.post('/students/:id/status', requireSchoolFeature('school.students'), requireAnyPermission(['canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
  const status = text(req.body.status);
  if (!['active', 'inactive', 'graduated', 'transferred', 'suspended'].includes(status)) return res.status(400).json({ error: 'Choose a valid student status.' });
  try {
    const result = await prisma.$executeRaw`UPDATE school_students SET status = ${status}, "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Student not found.' });
    res.json({ message: 'Student status updated.' });
  } catch (error) { fail(res, error, 'Could not update student status.'); }
});

// Bulk student actions: end-of-year promotion, graduation, transfer, suspension.
// Used for class allocation at scale — e.g. promote every active student in P5 to P6.
router.post('/students/bulk-action', requireSchoolFeature('school.students'), requireAnyPermission(['canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
  const action = text(req.body.action);
  const validActions = { promote: 'active', graduate: 'graduated', transfer: 'transferred', suspend: 'suspended', reactivate: 'active' };
  if (!validActions[action]) return res.status(400).json({ error: 'Choose a valid action: promote, graduate, transfer, suspend or reactivate.' });
  const studentIds = Array.isArray(req.body.studentIds) ? req.body.studentIds.map(text).filter(Boolean).slice(0, 2000) : [];
  const classId = text(req.body.classId) || null;
  const toClassId = text(req.body.toClassId) || null;
  if (!studentIds.length && !classId) return res.status(400).json({ error: 'Select students or a source class.' });
  if (action === 'promote' && !toClassId) return res.status(400).json({ error: 'Choose the target class for promotion.' });
  try {
    const tenant = tenantId(req);
    if (toClassId) {
      const target = await prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${toClassId} AND "tenantId" = ${tenant}`;
      if (!target.length) return res.status(400).json({ error: 'Target class not found.' });
    }
    const targets = studentIds.length
      ? await prisma.$queryRaw`SELECT id FROM school_students WHERE "tenantId" = ${tenant} AND id IN (${Prisma.join(studentIds)})`
      : await prisma.$queryRaw`SELECT id FROM school_students WHERE "tenantId" = ${tenant} AND "classId" = ${classId} AND status = 'active'`;
    if (!targets.length) return res.status(404).json({ error: 'No matching students found.' });
    const newStatus = validActions[action];
    let updated = 0;
    await prisma.$transaction(async tx => {
      for (const student of targets) {
        if (action === 'promote') {
          await tx.$executeRaw`UPDATE school_students SET "classId" = ${toClassId}, status = 'active', "updatedAt" = NOW() WHERE id = ${student.id} AND "tenantId" = ${tenant}`;
        } else {
          await tx.$executeRaw`UPDATE school_students SET status = ${newStatus}, "updatedAt" = NOW() WHERE id = ${student.id} AND "tenantId" = ${tenant}`;
        }
        updated += 1;
      }
    });
    const pastTense = { promote: 'promoted', graduate: 'graduated', transfer: 'transferred', suspend: 'suspended', reactivate: 'reactivated' };
    res.json({ message: `${updated} student(s) ${pastTense[action]}.`, updated });
  } catch (error) { fail(res, error, 'Could not apply student action.'); }
});

router.post('/students/:id/guardians', requireSchoolFeature('school.students'), requirePermission('canEditSchoolStudents'), async (req, res) => {
  const name = text(req.body.name);
  const phone = text(req.body.phone);
  if (!name && !phone) return res.status(400).json({ error: 'Guardian name or phone is required.' });
  const portalJobs = [];
  try {
    const tenant = tenantId(req);
    const [student] = await prisma.$queryRaw`SELECT id, "firstName" || ' ' || "lastName" AS name FROM school_students WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`;
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    let linkId = null;
    await prisma.$transaction(async tx => {
      if (req.body.isPrimary) await tx.$executeRaw`UPDATE school_student_guardians SET "isPrimary" = FALSE WHERE "studentId" = ${req.params.id} AND "tenantId" = ${tenant}`;
      const { guardianId, email: guardianEmail } = await upsertGuardian(tx, tenant, { ...req.body, name: name || 'Guardian', relationship: text(req.body.relationship) || 'guardian' });
      const inserted = await tx.$queryRaw`INSERT INTO school_student_guardians (id, "tenantId", "studentId", "guardianId", "isPrimary", "canPayFees") VALUES (${id()}, ${tenant}, ${req.params.id}, ${guardianId}, ${Boolean(req.body.isPrimary)}, ${req.body.canPayFees !== false}) ON CONFLICT ("studentId", "guardianId") DO NOTHING RETURNING id`;
      linkId = inserted[0]?.id || (await tx.$queryRaw`SELECT id FROM school_student_guardians WHERE "studentId" = ${req.params.id} AND "guardianId" = ${guardianId}`)[0]?.id || null;
      if (req.body.portalAccess === true && guardianEmail) portalJobs.push({ guardianId, tenant, email: guardianEmail, studentName: student.name });
    });
    const portalAccess = portalJobs.length ? await runPortalJobs(portalJobs) : 0;
    res.status(201).json({ id: linkId, portalAccess, message: portalAccess ? 'Guardian added. Parent portal login details were emailed.' : 'Guardian added.' });
  } catch (error) { fail(res, error, 'Could not add guardian.'); }
});

// (Re)send parent portal credentials for an existing guardian — used when the
// welcome email was missed or the parent lost their temporary password.
router.post('/guardians/:id/portal-credentials', requireSchoolFeature('school.students'), requirePermission('canEditSchoolStudents'), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [guardian] = await prisma.$queryRaw`SELECT id, name, email FROM school_guardians WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`;
    if (!guardian) return res.status(404).json({ error: 'Guardian not found.' });
    if (!guardian.email) return res.status(400).json({ error: 'This guardian has no email address on record.' });
    const temp = `Jibu-${randomInt(100000, 999999)}`;
    const hash = await bcrypt.hash(temp, 10);
    await prisma.$executeRaw`UPDATE school_guardians SET "passwordHash" = ${hash}, "portalEnabled" = TRUE, "portalCredentialsSentAt" = NOW(), "updatedAt" = NOW() WHERE id = ${guardian.id}`;
    const [tenantRow] = await prisma.$queryRaw`SELECT name FROM tenants WHERE id = ${tenant}`;
    const schoolName = tenantRow?.name || 'your school';
    const portalUrl = `${String(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/parent`;
    try {
      await sendMail(guardian.email, `Your ${schoolName} parent portal access`,
        `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
          <h2>${escapeHtml(schoolName)} — Parent Portal</h2>
          <p>Hello ${escapeHtml(guardian.name || '')},</p>
          <p>Your parent portal password was reset. Sign in at <a href="${escapeHtml(portalUrl)}">${escapeHtml(portalUrl)}</a> with:</p>
          <p><b>Email:</b> ${escapeHtml(guardian.email)}<br/><b>Temporary password:</b> <code>${escapeHtml(temp)}</code></p>
          <p style="color:#6b7280;font-size:13px">If you did not request this, please contact the school office.</p>
        </div>`);
    } catch (mailError) {
      console.error('Portal credentials email failed:', mailError?.message || mailError);
      return res.status(502).json({ error: 'Password was reset but the credentials email could not be sent. Check email configuration.' });
    }
    res.json({ message: `New portal credentials sent to ${guardian.email}.` });
  } catch (error) { fail(res, error, 'Could not send portal credentials.'); }
});

router.delete('/students/:id/guardians/:linkId', requireSchoolFeature('school.students'), requirePermission('canEditSchoolStudents'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`DELETE FROM school_student_guardians WHERE id = ${req.params.linkId} AND "studentId" = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Guardian link not found.' });
    res.json({ message: 'Guardian removed.' });
  } catch (error) { fail(res, error, 'Could not remove guardian.'); }
});

// ---------------------------------------------------------------- attendance
router.get('/attendance', requireSchoolFeature('school.attendance'), requireAnyPermission(['canViewSchoolAttendance', 'canCreateSchoolAttendance', 'canEditSchoolAttendance']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const classId = text(req.query.classId);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : null;
    if (!classId || !date) return res.status(400).json({ error: 'classId and date are required.' });
    const klass = await prisma.$queryRaw`SELECT id, name FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenant}`;
    if (!klass.length) return res.status(404).json({ error: 'Class not found.' });
    const [roster, marks] = await Promise.all([
      prisma.$queryRaw`SELECT id, "admissionNo", "firstName", "lastName", gender FROM school_students WHERE "classId" = ${classId} AND "tenantId" = ${tenant} AND status = 'active' ORDER BY "lastName", "firstName"`,
      prisma.$queryRaw`SELECT "studentId", status, note FROM school_attendance WHERE "classId" = ${classId} AND "sessionDate" = ${date}::date AND "tenantId" = ${tenant}`,
    ]);
    const byStudent = Object.fromEntries(marks.map(m => [m.studentId, m]));
    res.json({
      className: klass[0].name,
      roster: roster.map(s => ({ ...s, status: byStudent[s.id]?.status || null, note: byStudent[s.id]?.note || '' })),
      marked: marks.length,
    });
  } catch (error) { fail(res, error, 'Could not load attendance register.'); }
});

router.post('/attendance/bulk', requireSchoolFeature('school.attendance'), requireAnyPermission(['canCreateSchoolAttendance', 'canEditSchoolAttendance']), async (req, res) => {
  const classId = text(req.body.classId);
  const sessionDate = dateOrNull(req.body.date);
  const records = Array.isArray(req.body.records) ? req.body.records.slice(0, 500) : [];
  if (!classId || !sessionDate || sessionDate === undefined || !records.length) return res.status(400).json({ error: 'Class, date and attendance records are required.' });
  const validStatuses = new Set(['present', 'absent', 'late', 'excused']);
  try {
    const [klass, students] = await Promise.all([
      prisma.$queryRaw`SELECT id, "academicYearId" FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`,
      prisma.$queryRaw`SELECT id FROM school_students WHERE "classId" = ${classId} AND "tenantId" = ${tenantId(req)} AND status = 'active'`,
    ]);
    if (!klass.length) return res.status(404).json({ error: 'Class not found.' });
    const studentIds = new Set(students.map(s => s.id));
    const incoming = records.filter(r => studentIds.has(text(r.studentId)) && validStatuses.has(text(r.status)));
    const term = await prisma.$queryRaw`SELECT id FROM school_terms WHERE "tenantId" = ${tenantId(req)} AND "isCurrent" LIMIT 1`;
    const previous = incoming.length
      ? await prisma.$queryRaw`SELECT "studentId", status FROM school_attendance WHERE "tenantId" = ${tenantId(req)} AND "sessionDate" = ${sessionDate} AND "studentId" IN (${Prisma.join(incoming.map(r => text(r.studentId)))})`
      : [];
    const previousStatus = new Map(previous.map(r => [r.studentId, r.status]));
    let saved = 0;
    await prisma.$transaction(async tx => {
      for (const record of incoming) {
        const studentId = text(record.studentId);
        const status = text(record.status);
        await tx.$executeRaw`INSERT INTO school_attendance (id, "tenantId", "studentId", "classId", "sessionDate", "termId", status, note, "markedByUserId")
          VALUES (${id()}, ${tenantId(req)}, ${studentId}, ${classId}, ${sessionDate}, ${term[0]?.id || null}, ${status}, ${text(record.note) || null}, ${req.user.id})
          ON CONFLICT ("studentId", "sessionDate") DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, "classId" = EXCLUDED."classId", "termId" = COALESCE(EXCLUDED."termId", school_attendance."termId"), "markedByUserId" = EXCLUDED."markedByUserId", "updatedAt" = NOW()`;
        saved += 1;
      }
    });
    // Automatically notify guardians of students newly marked absent (transitions only — re-saving a register does not resend).
    const sessionDateLabel = sessionDate instanceof Date ? sessionDate.toLocaleDateString('en-GB') : String(sessionDate).slice(0, 10);
    const newlyAbsent = [...new Set(incoming.filter(r => text(r.status) === 'absent' && previousStatus.get(text(r.studentId)) !== 'absent').map(r => text(r.studentId)))];
    let noticesSent = 0;
    let noticesFailed = 0;
    await Promise.allSettled(newlyAbsent.map(async studentId => {
      const student = await studentLabel(tenantId(req), studentId);
      const notified = await notifyStudentGuardians({
        tenant: tenantId(req), studentId, type: 'attendance',
        subject: `Absence notice — ${student?.name || 'student'} (${student?.className || 'School'})`,
        smsBody: `${student?.name || 'Your child'} was marked absent on ${sessionDateLabel}. Please contact the school if this is unexpected.`,
        html: guardianEmailHtml({
          schoolName: '', studentName: student?.name || 'student',
          heading: `Absence notice — ${student?.name || 'student'} was absent`,
          lines: [`Date: ${sessionDateLabel}`, student?.className ? `Class: ${student.className}` : null, 'Please contact the school office if you believe this is a mistake or to explain the absence.'].filter(Boolean),
        }),
        createdBy: req.user.id,
      });
      noticesSent += notified.email + notified.sms;
      noticesFailed += notified.failed;
    }));
    res.json({
      message: `${saved} attendance record(s) saved.${newlyAbsent.length ? ` Absence notices sent for ${newlyAbsent.length} student(s).` : ''}`,
      saved, absenceNotices: { students: newlyAbsent.length, sent: noticesSent, failed: noticesFailed },
    });
  } catch (error) { fail(res, error, 'Could not save attendance.'); }
});

router.get('/attendance/summary', requireSchoolFeature('school.attendance'), requireAnyPermission(['canViewSchoolAttendance', 'canViewSchoolReports', 'canViewSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.query.studentId);
    const termId = text(req.query.termId);
    if (!studentId) return res.status(400).json({ error: 'studentId is required.' });
    const rows = await prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM school_attendance WHERE "tenantId" = ${tenant} AND "studentId" = ${studentId} AND (${termId || null}::text IS NULL OR "termId" = ${termId || null}) GROUP BY status`;
    const totals = rows.reduce((acc, r) => ({ ...acc, [r.status]: r.count, total: (acc.total || 0) + r.count }), {});
    res.json({ summary: totals });
  } catch (error) { fail(res, error, 'Could not load attendance summary.'); }
});

// ---------------------------------------------------------------- assessments & grades
router.get('/assessments', requireSchoolFeature('school.assessments'), requireAnyPermission(['canViewSchoolAssessments', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const classId = text(req.query.classId);
    const termId = text(req.query.termId);
    const rows = await prisma.$queryRaw`SELECT a.*, c.name AS "className", s.name AS "subjectName", t.name AS "termName", t."academicYearId" AS "termYearId" FROM school_assessments a JOIN school_classes c ON c.id = a."classId" LEFT JOIN school_subjects s ON s.id = a."subjectId" LEFT JOIN school_terms t ON t.id = a."termId" WHERE a."tenantId" = ${tenant} AND (${classId || null}::text IS NULL OR a."classId" = ${classId || null}) AND (${termId || null}::text IS NULL OR a."termId" = ${termId || null}) ORDER BY a."date" DESC NULLS LAST, a."createdAt" DESC LIMIT 500`;
    res.json({ assessments: rows });
  } catch (error) { fail(res, error, 'Could not load assessments.'); }
});

router.post('/assessments', requireSchoolFeature('school.assessments'), requireAnyPermission(['canCreateSchoolAssessments']), async (req, res) => {
  const classId = text(req.body.classId);
  const name = text(req.body.name);
  const type = ['exam', 'quiz', 'assignment', 'project', 'test'].includes(text(req.body.type)) ? text(req.body.type) : 'exam';
  const maxScore = num(req.body.maxScore);
  if (!classId || !name || maxScore === null || maxScore <= 0) return res.status(400).json({ error: 'Class, assessment name and a positive max score are required.' });
  try {
    const [klass, subjectOk, termOk] = await Promise.all([
      prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`,
      req.body.subjectId ? prisma.$queryRaw`SELECT id FROM school_subjects WHERE id = ${text(req.body.subjectId)} AND "tenantId" = ${tenantId(req)}` : Promise.resolve([{}]),
      req.body.termId ? prisma.$queryRaw`SELECT id FROM school_terms WHERE id = ${text(req.body.termId)} AND "tenantId" = ${tenantId(req)}` : Promise.resolve([{}]),
    ]);
    if (!klass.length) return res.status(404).json({ error: 'Class not found.' });
    if (req.body.subjectId && !subjectOk.length) return res.status(400).json({ error: 'Subject not found.' });
    if (req.body.termId && !termOk.length) return res.status(400).json({ error: 'Term not found.' });
    const assessmentId = id();
    await prisma.$executeRaw`INSERT INTO school_assessments (id, "tenantId", "classId", "subjectId", "termId", name, type, "maxScore", "date", "createdByUserId") VALUES (${assessmentId}, ${tenantId(req)}, ${classId}, ${text(req.body.subjectId) || null}, ${text(req.body.termId) || null}, ${name}, ${type}, ${maxScore}, ${dateOrNull(req.body.date) ?? null}, ${req.user.id})`;
    res.status(201).json({ id: assessmentId, message: 'Assessment created.' });
  } catch (error) { fail(res, error, 'Could not create assessment.'); }
});

router.get('/assessments/:id', requireSchoolFeature('school.assessments'), requireAnyPermission(['canViewSchoolAssessments', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [assessment] = await prisma.$queryRaw`SELECT a.*, c.name AS "className", c."academicYearId", s.name AS "subjectName", t.name AS "termName" FROM school_assessments a JOIN school_classes c ON c.id = a."classId" LEFT JOIN school_subjects s ON s.id = a."subjectId" LEFT JOIN school_terms t ON t.id = a."termId" WHERE a.id = ${req.params.id} AND a."tenantId" = ${tenant}`;
    if (!assessment) return res.status(404).json({ error: 'Assessment not found.' });
    const roster = await prisma.$queryRaw`SELECT id, "admissionNo", "firstName", "lastName" FROM school_students WHERE "classId" = ${assessment.classId} AND "tenantId" = ${tenant} AND status = 'active' ORDER BY "lastName", "firstName"`;
    const grades = await prisma.$queryRaw`SELECT g.*, st."firstName", st."lastName", st."admissionNo" FROM school_grades g JOIN school_students st ON st.id = g."studentId" WHERE g."assessmentId" = ${assessment.id} AND g."tenantId" = ${tenant}`;
    const gradeByStudent = Object.fromEntries(grades.map(g => [g.studentId, g]));
    res.json({ assessment, roster: roster.map(s => ({ ...s, score: gradeByStudent[s.id]?.score ?? null, grade: gradeByStudent[s.id]?.grade ?? null, remark: gradeByStudent[s.id]?.remark ?? '' })) });
  } catch (error) { fail(res, error, 'Could not load assessment.'); }
});

router.put('/assessments/:id/grades', requireSchoolFeature('school.assessments'), requireAnyPermission(['canEditSchoolAssessments']), async (req, res) => {
  const grades = Array.isArray(req.body.grades) ? req.body.grades.slice(0, 500) : [];
  if (!grades.length) return res.status(400).json({ error: 'At least one grade is required.' });
  try {
    const tenant = tenantId(req);
    const [assessment] = await prisma.$queryRaw`SELECT id, "classId", "maxScore" FROM school_assessments WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`;
    if (!assessment) return res.status(404).json({ error: 'Assessment not found.' });
    const students = await prisma.$queryRaw`SELECT id FROM school_students WHERE "classId" = ${assessment.classId} AND "tenantId" = ${tenant} AND status = 'active'`;
    const studentIds = new Set(students.map(s => s.id));
    const maxScore = Number(assessment.maxScore) || 100;
    let saved = 0;
    await prisma.$transaction(async tx => {
      for (const entry of grades) {
        const studentId = text(entry.studentId);
        if (!studentIds.has(studentId)) continue;
        const rawScore = entry.score === '' || entry.score === null || entry.score === undefined ? null : num(entry.score);
        if (rawScore !== null && (rawScore < 0 || rawScore > maxScore)) continue;
        const score = rawScore === null ? null : Math.round(rawScore * 100) / 100;
        const grade = score === null ? null : letterGrade((score / maxScore) * 100);
        await tx.$executeRaw`INSERT INTO school_grades (id, "tenantId", "assessmentId", "studentId", score, grade, remark)
          VALUES (${id()}, ${tenant}, ${assessment.id}, ${studentId}, ${score}, ${grade}, ${text(entry.remark) || null})
          ON CONFLICT ("assessmentId", "studentId") DO UPDATE SET score = EXCLUDED.score, grade = EXCLUDED.grade, remark = EXCLUDED.remark, "updatedAt" = NOW()`;
        saved += 1;
      }
    });
    res.json({ message: `${saved} grade(s) saved.`, saved });
  } catch (error) { fail(res, error, 'Could not save grades.'); }
});

// ---------------------------------------------------------------- fees
router.get('/fee-items', requireSchoolFeature('school.fees'), requireAnyPermission(['canViewSchoolFees', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT f.*, c.name AS "className", t.name AS "termName" FROM school_fee_items f LEFT JOIN school_classes c ON c.id = f."classId" LEFT JOIN school_terms t ON t.id = f."termId" WHERE f."tenantId" = ${tenantId(req)} ORDER BY f.name`;
    res.json({ feeItems: rows });
  } catch (error) { fail(res, error, 'Could not load fee items.'); }
});

router.post('/fee-items', requireSchoolFeature('school.fees'), requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
  const name = text(req.body.name);
  const amount = num(req.body.amount);
  if (!name || amount === null || amount < 0) return res.status(400).json({ error: 'Fee item name and a valid amount are required.' });
  try {
    const feeItemId = id();
    await prisma.$executeRaw`INSERT INTO school_fee_items (id, "tenantId", "classId", "termId", name, amount) VALUES (${feeItemId}, ${tenantId(req)}, ${text(req.body.classId) || null}, ${text(req.body.termId) || null}, ${name}, ${amount})`;
    res.status(201).json({ id: feeItemId, message: 'Fee item created.' });
  } catch (error) { fail(res, error, 'Could not create fee item.'); }
});

router.patch('/fee-items/:id', requireSchoolFeature('school.fees'), requireAnyPermission(['canEditSchoolFees']), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`UPDATE school_fee_items SET name = COALESCE(${req.body.name === undefined ? null : text(req.body.name) || null}, name), amount = COALESCE(${req.body.amount === undefined ? null : num(req.body.amount)}, amount), "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Fee item not found.' });
    res.json({ message: 'Fee item updated.' });
  } catch (error) { fail(res, error, 'Could not update fee item.'); }
});

// Generate fee invoices for active students from the fee structure.
router.post('/fees/generate', requireSchoolFeature('school.fees'), requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
  const termId = text(req.body.termId);
  const classId = text(req.body.classId) || null;
  if (!termId) return res.status(400).json({ error: 'A term is required to generate fees.' });
  try {
    const tenant = tenantId(req);
    const term = await prisma.$queryRaw`SELECT id, name, "academicYearId", "endDate" FROM school_terms WHERE id = ${termId} AND "tenantId" = ${tenant}`;
    if (!term.length) return res.status(404).json({ error: 'Term not found.' });
    const items = await prisma.$queryRaw`SELECT * FROM school_fee_items WHERE "tenantId" = ${tenant} AND "isActive" AND ("termId" IS NULL OR "termId" = ${termId}) AND (${classId}::text IS NULL OR "classId" = ${classId} OR "classId" IS NULL)`;
    if (!items.length) return res.status(400).json({ error: 'No active fee items match this term/class.' });
    const students = await prisma.$queryRaw`SELECT id, "classId" FROM school_students WHERE "tenantId" = ${tenant} AND status = 'active' AND (${classId}::text IS NULL OR "classId" = ${classId})`;
    let created = 0;
    await prisma.$transaction(async tx => {
      for (const student of students) {
        for (const item of items) {
          if (item.classId && item.classId !== student.classId) continue;
          const existing = await tx.$queryRaw`SELECT id FROM school_fees WHERE "studentId" = ${student.id} AND "termId" = ${termId} AND "feeItemId" = ${item.id} LIMIT 1`;
          if (existing.length) continue;
          const feeId = id();
          await tx.$executeRaw`INSERT INTO school_fees (id, "tenantId", "studentId", "termId", "feeItemId", description, amount, "dueDate", "createdByUserId") VALUES (${feeId}, ${tenant}, ${student.id}, ${termId}, ${item.id}, ${item.name}, ${item.amount}, ${term[0].endDate}, ${req.user.id})`;
          await schoolFeeBillingJournal(tx, { tenant, userId: req.user.id, feeId, amount: Number(item.amount), description: `School fee billed: ${item.name}` });
          created += 1;
        }
      }
    });
    res.status(201).json({ message: `${created} fee charge(s) generated.`, created });
  } catch (error) { fail(res, error, 'Could not generate fees.'); }
});

router.get('/fees', requireSchoolFeature('school.fees'), requireAnyPermission(['canViewSchoolFees', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const status = text(req.query.status);
    const classId = text(req.query.classId);
    const termId = text(req.query.termId);
    const studentId = text(req.query.studentId);
    const rows = await prisma.$queryRaw`SELECT f.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className", t.name AS "termName" FROM school_fees f JOIN school_students st ON st.id = f."studentId" LEFT JOIN school_classes c ON c.id = st."classId" LEFT JOIN school_terms t ON t.id = f."termId" WHERE f."tenantId" = ${tenant} AND (${status || null}::text IS NULL OR f.status = ${status || null}) AND (${studentId || null}::text IS NULL OR f."studentId" = ${studentId || null}) AND (${termId || null}::text IS NULL OR f."termId" = ${termId || null}) AND (${classId || null}::text IS NULL OR st."classId" = ${classId || null}) ORDER BY f."dueDate" ASC NULLS LAST, f."createdAt" DESC LIMIT 2000`;
    res.json({ fees: rows });
  } catch (error) { fail(res, error, 'Could not load fees.'); }
});

router.post('/fees', requireSchoolFeature('school.fees'), requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
  const studentId = text(req.body.studentId);
  const description = text(req.body.description);
  const amount = num(req.body.amount);
  if (!studentId || !description || amount === null || amount <= 0) return res.status(400).json({ error: 'Student, description and a positive amount are required.' });
  try {
    const student = await prisma.$queryRaw`SELECT id FROM school_students WHERE id = ${studentId} AND "tenantId" = ${tenantId(req)}`;
    if (!student.length) return res.status(404).json({ error: 'Student not found.' });
    const feeId = id();
    const tenant = tenantId(req);
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO school_fees (id, "tenantId", "studentId", "termId", description, amount, "dueDate", "createdByUserId") VALUES (${feeId}, ${tenant}, ${studentId}, ${text(req.body.termId) || null}, ${description}, ${amount}, ${dateOrNull(req.body.dueDate) ?? null}, ${req.user.id})`;
      await schoolFeeBillingJournal(tx, { tenant, userId: req.user.id, feeId, amount, description: `School fee billed: ${description}` });
    });
    res.status(201).json({ id: feeId, message: 'Fee charge created.' });
  } catch (error) { fail(res, error, 'Could not create fee charge.'); }
});

router.post('/fees/:id/payments', requireSchoolFeature('school.fees'), requireAnyPermission(['canCreateSchoolFees']), requireTransactionQuota, async (req, res) => {
  const amount = num(req.body.amount);
  if (amount === null || amount <= 0) return res.status(400).json({ error: 'A positive payment amount is required.' });
  try {
    const tenant = tenantId(req);
    let cashAccountId = text(req.body.cashAccountId) || null;
    if (!cashAccountId) {
      const userRec = await prisma.user.findUnique({ where: { id: req.user.id }, select: { cashAccountId: true } });
      cashAccountId = userRec?.cashAccountId || null;
    }
    const [fee] = await prisma.$queryRaw`SELECT * FROM school_fees WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`;
    if (!fee) return res.status(404).json({ error: 'Fee charge not found.' });
    if (fee.status === 'waived') return res.status(400).json({ error: 'This charge was waived.' });
    const balance = Number(fee.amount) - Number(fee.paidAmount);
    if (amount > balance + 0.001) return res.status(400).json({ error: `Payment exceeds the outstanding balance of ${balance.toFixed(2)}.` });
    const paymentId = id();
    const paymentReference = text(req.body.reference) || paymentId;
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO school_fee_payments (id, "tenantId", "feeId", amount, method, reference, note, "cashAccountId", "receivedByUserId") VALUES (${paymentId}, ${tenant}, ${fee.id}, ${amount}, ${text(req.body.method) || null}, ${paymentReference}, ${text(req.body.note) || null}, ${cashAccountId}, ${req.user.id})`;
      const newPaid = Number(fee.paidAmount) + amount;
      const newStatus = newPaid >= Number(fee.amount) - 0.001 ? 'paid' : 'partial';
      await tx.$executeRaw`UPDATE school_fees SET "paidAmount" = ${newPaid}, status = ${newStatus}, "updatedAt" = NOW() WHERE id = ${fee.id}`;

      if (!cashAccountId) return;
      const cashAccount = await tx.cashAccount.findFirst({ where: { id: cashAccountId, tenantId: tenant, isActive: true } });
      if (!cashAccount) throw Object.assign(new Error('Select an active transaction account belonging to this business.'), { statusCode: 400 });
      const updatedAccount = await tx.cashAccount.update({ where: { id: cashAccount.id }, data: { balance: { increment: amount } } });
      await tx.cashTransaction.create({
        data: {
          tenantId: tenant,
          accountId: updatedAccount.id,
          type: 'income',
          amount,
          balanceAfter: updatedAccount.balance,
          reference: paymentReference,
          description: `School fee payment - ${fee.description || fee.id}`,
          userId: req.user.id,
        },
      });
      const ledgerAccount = await ensurePropertyCashLedgerAccount(tx, tenant, updatedAccount);
      await syncLinkedTransactionAccountBalance(tx, tenant, updatedAccount.id);

      const config = await getReceivablesAccountingConfig(tx, tenant);
      if (!config?.isEnabled) return;
      const billingPosted = await tx.journalEntry.findFirst({
        where: { tenantId: tenant, sourceType: 'SCHOOL_FEE', sourceId: fee.id, status: 'posted' },
        select: { id: true },
      });
      const creditAccountId = billingPosted ? config.receivableAccountId : config.salesRevenueAccountId;
      if (!creditAccountId) return;
      await postReceivablesJournal(tx, {
        tenantId: tenant,
        userId: req.user.id,
        sourceType: 'SCHOOL_FEE_PAYMENT',
        sourceId: paymentId,
        reference: paymentReference,
        description: `School fee payment received ${paymentReference}`,
        lines: [
          { accountId: ledgerAccount.id, debit: amount, credit: 0, description: `Fee payment into ${updatedAccount.name}` },
          { accountId: creditAccountId, debit: 0, credit: amount, description: billingPosted ? 'Receipt applied to fee receivable' : 'Fee revenue received' },
        ],
      });
    });
    res.status(201).json({ id: paymentId, message: 'Payment recorded.' });
  } catch (error) { fail(res, error, 'Could not record fee payment.'); }
});

router.post('/fees/:id/waive', requireSchoolFeature('school.fees'), requireAnyPermission(['canEditSchoolFees']), async (req, res) => {
  const reason = text(req.body.reason);
  try {
    const tenant = tenantId(req);
    const [fee] = await prisma.$queryRaw`SELECT id, amount, "paidAmount", status, description FROM school_fees WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`;
    if (!fee) return res.status(404).json({ error: 'Fee charge not found.' });
    if (fee.status === 'paid' || fee.status === 'waived') return res.status(404).json({ error: 'Fee charge not found or already paid.' });
    const outstanding = Math.max(0, Number(fee.amount) - Number(fee.paidAmount));
    await prisma.$transaction(async tx => {
      const result = await tx.$executeRaw`UPDATE school_fees SET status = 'waived', "waivedReason" = ${reason || null}, "updatedAt" = NOW() WHERE id = ${fee.id} AND "tenantId" = ${tenant} AND status NOT IN ('paid', 'waived')`;
      if (!result) throw Object.assign(new Error('Fee charge not found or already paid.'), { statusCode: 404 });
      if (outstanding > 0.001) {
        await schoolFeeWaiverJournal(tx, { tenant, userId: req.user.id, feeId: fee.id, amount: outstanding, description: `School fee waived: ${fee.description || fee.id}${reason ? ` - ${reason}` : ''}` });
      }
    });
    res.json({ message: 'Fee charge waived.' });
  } catch (error) { fail(res, error, 'Could not waive fee charge.'); }
});

router.get('/fees/statement/:studentId', requireSchoolFeature('school.fees'), requireAnyPermission(['canViewSchoolFees', 'canViewSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [student] = await prisma.$queryRaw`SELECT s.*, c.name AS "className" FROM school_students s LEFT JOIN school_classes c ON c.id = s."classId" WHERE s.id = ${req.params.studentId} AND s."tenantId" = ${tenant}`;
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const fees = await prisma.$queryRaw`SELECT f.*, t.name AS "termName" FROM school_fees f LEFT JOIN school_terms t ON t.id = f."termId" WHERE f."studentId" = ${student.id} AND f."tenantId" = ${tenant} ORDER BY f."createdAt"`;
    const feePayments = await prisma.$queryRaw`SELECT p.*, f.description AS "feeDescription" FROM school_fee_payments p JOIN school_fees f ON f.id = p."feeId" WHERE f."studentId" = ${student.id} AND p."tenantId" = ${tenant} ORDER BY p."createdAt" DESC`;
    const billed = fees.reduce((s, f) => s + Number(f.amount), 0);
    const paid = fees.reduce((s, f) => s + Number(f.paidAmount), 0);
    res.json({ student, fees, payments: feePayments, totals: { billed, paid, balance: billed - paid } });
  } catch (error) { fail(res, error, 'Could not load fee statement.'); }
});

// Official receipt for a recorded fee payment — guardians need proof for MoMo/bank reconciliation.
router.get('/fees/payments/:paymentId/receipt', requireSchoolFeature('school.fees'), requireAnyPermission(['canViewSchoolFees', 'canViewSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [row] = await prisma.$queryRaw`
      SELECT p.id AS "paymentId", p.amount, p.method, p.reference, p.note, p."createdAt" AS "paidAt",
        f.description AS "feeDescription", f.amount AS "feeAmount", f."paidAmount" AS "feePaid", f.status AS "feeStatus",
        st."firstName", st."lastName", st."admissionNo",
        c.name AS "className", tm.name AS "termName",
        g.name AS "guardianName", g.phone AS "guardianPhone", g.email AS "guardianEmail"
      FROM school_fee_payments p
      JOIN school_fees f ON f.id = p."feeId"
      JOIN school_students st ON st.id = f."studentId"
      LEFT JOIN school_classes c ON c.id = st."classId"
      LEFT JOIN school_terms tm ON tm.id = f."termId"
      LEFT JOIN school_student_guardians sg ON sg."studentId" = st.id AND sg."isPrimary"
      LEFT JOIN school_guardians g ON g.id = sg."guardianId"
      WHERE p.id = ${req.params.paymentId} AND p."tenantId" = ${tenant}`;
    if (!row) return res.status(404).json({ error: 'Payment not found.' });
    const [school] = await prisma.$queryRaw`SELECT name, address, phone, email, currency FROM tenants WHERE id = ${tenant}`;
    const currency = school?.currency || 'UGX';
    const receiptNo = `FEE-${String(row.paymentId).replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    const balance = Number(row.feeAmount) - Number(row.feePaid);
    const methodLabel = { cash: 'Cash', mobile_money: 'Mobile Money', bank: 'Bank Transfer', card: 'Card', other: 'Other' }[row.method] || row.method || '—';

    const doc = new PDFDocument({ size: 'A5', margin: 40 });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="fee-receipt-${receiptNo}.pdf"`);
      res.send(Buffer.concat(chunks));
    });

    doc.font('Helvetica-Bold').fontSize(16).text(school?.name || 'School', { align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor('#555')
      .text([school?.address, school?.phone, school?.email].filter(Boolean).join('  ·  ') || '', { align: 'center' });
    doc.moveDown(0.4);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#999').stroke();
    doc.moveDown(0.4);
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(13).text('FEE PAYMENT RECEIPT', { align: 'center' });
    doc.font('Helvetica').fontSize(10).text(`Receipt No: ${receiptNo}`, { align: 'center' });
    doc.text(`Date: ${new Date(row.paidAt).toLocaleString()}`, { align: 'center' });
    doc.moveDown(0.8);

    const line = (label, value) => {
      doc.font('Helvetica-Bold').text(label, { continued: true });
      doc.font('Helvetica').text(`  ${value}`);
    };
    line('Student:', `${row.firstName} ${row.lastName} (${row.admissionNo})`);
    line('Class:', `${row.className || '—'}${row.termName ? ` · ${row.termName}` : ''}`);
    line('Fee:', row.feeDescription);
    line('Guardian:', row.guardianName ? `${row.guardianName}${row.guardianPhone ? ` · ${row.guardianPhone}` : ''}` : '—');
    doc.moveDown(0.5);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.4);

    doc.font('Helvetica-Bold').fontSize(12);
    doc.text(`Amount Paid: ${currency} ${Number(row.amount).toLocaleString()}`, { align: 'right' });
    doc.font('Helvetica').fontSize(10);
    doc.text(`Method: ${methodLabel}${row.reference ? ` · Ref: ${row.reference}` : ''}`, { align: 'right' });
    doc.text(`Charge Total: ${currency} ${Number(row.feeAmount).toLocaleString()}`, { align: 'right' });
    doc.text(`Total Paid to Date: ${currency} ${Number(row.feePaid).toLocaleString()}`, { align: 'right' });
    doc.font('Helvetica-Bold').text(`Balance Remaining: ${currency} ${Math.max(balance, 0).toLocaleString()}`, { align: 'right' });
    doc.moveDown(1);
    doc.font('Helvetica').fontSize(8).fillColor('#777')
      .text('This is an official receipt for school fee payment. Please keep it for your records. Generated via JibuSales.', { align: 'center' });
    doc.end();
  } catch (error) { fail(res, error, 'Could not generate fee receipt.'); }
});

// ---------------------------------------------------------------- report card
const gradingScale = tenant => {
  // Default scale; schools can be given custom scales later via settings.
  return [
    { min: 80, grade: 'A', remark: 'Excellent' }, { min: 70, grade: 'B', remark: 'Very Good' },
    { min: 60, grade: 'C', remark: 'Good' }, { min: 50, grade: 'D', remark: 'Fair' },
    { min: 40, grade: 'E', remark: 'Weak' }, { min: 0, grade: 'F', remark: 'Fail' },
  ];
};

async function loadReportCardData(tenant, studentId, termId) {
  const [student] = await prisma.$queryRaw`
    SELECT s.*, c.name AS "className", c."classTeacherName", c."section", y.name AS "yearName"
    FROM school_students s LEFT JOIN school_classes c ON c.id = s."classId" LEFT JOIN school_academic_years y ON y.id = c."academicYearId"
    WHERE s.id = ${studentId} AND s."tenantId" = ${tenant}`;
  if (!student) { const e = new Error('Student not found.'); e.statusCode = 404; throw e; }
  if (!student.classId) { const e = new Error('Assign the student to a class first.'); e.statusCode = 400; throw e; }

  // Subject scores: average percentage across that subject's assessments in scope.
  const subjectRows = await prisma.$queryRaw`
    SELECT sub.name AS "subjectName", sub.code, a.id AS "assessmentId", a.name AS "assessmentName", a."maxScore", a.type, g.score
    FROM school_grades g
    JOIN school_assessments a ON a.id = g."assessmentId"
    LEFT JOIN school_subjects sub ON sub.id = a."subjectId"
    WHERE g."tenantId" = ${tenant} AND g."studentId" = ${student.id}
      AND a."classId" = ${student.classId}
      AND (${termId || null}::text IS NULL OR a."termId" = ${termId || null} OR a."termId" IS NULL)`;
  const bySubject = new Map();
  for (const row of subjectRows) {
    const key = row.subjectName || 'General';
    if (!bySubject.has(key)) bySubject.set(key, { subjectName: key, code: row.code, scores: [], assessments: new Set() });
    const bucket = bySubject.get(key);
    bucket.assessments.add(row.assessmentId);
    if (row.score !== null && row.score !== undefined) bucket.scores.push(Number(row.score) / Number(row.maxScore || 100) * 100);
  }
  const scale = gradingScale(tenant);
  const subjects = [...bySubject.values()].map(b => {
    const avg = b.scores.length ? b.scores.reduce((x, y) => x + y, 0) / b.scores.length : null;
    const match = avg === null ? null : scale.find(g => avg >= g.min);
    return { subjectName: b.subjectName, code: b.code, assessmentsCount: b.assessments.size, averageScore: avg === null ? null : Math.round(avg * 10) / 10, grade: match?.grade || null, remark: match?.remark || null };
  }).sort((a, b) => a.subjectName.localeCompare(b.subjectName));

  const graded = subjects.filter(s => s.averageScore !== null);
  const overall = graded.length ? graded.reduce((s, x) => s + x.averageScore, 0) / graded.length : null;
  const overallMatch = overall === null ? null : scale.find(g => overall >= g.min);

  // Class position: rank by total percentage across shared assessments.
  let position = null;
  let classSize = 0;
  if (graded.length) {
    const peers = await prisma.$queryRaw`
      SELECT g."studentId", SUM(g.score / NULLIF(a."maxScore", 0) * 100) AS total, COUNT(*)::int AS n
      FROM school_grades g JOIN school_assessments a ON a.id = g."assessmentId"
      WHERE g."tenantId" = ${tenant} AND a."classId" = ${student.classId}
        AND (${termId || null}::text IS NULL OR a."termId" = ${termId || null} OR a."termId" IS NULL)
        AND g.score IS NOT NULL
      GROUP BY g."studentId"`;
    classSize = peers.length;
    const myTotal = peers.find(p => p.studentId === student.id);
    if (myTotal) {
      const rank = peers.filter(p => Number(p.total) > Number(myTotal.total)).length + 1;
      position = { rank, outOf: classSize, average: Math.round((Number(myTotal.total) / Math.max(Number(myTotal.n), 1)) * 10) / 10 };
    }
  }

  const attendance = await prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM school_attendance WHERE "tenantId" = ${tenant} AND "studentId" = ${student.id} AND (${termId || null}::text IS NULL OR "termId" = ${termId || null}) GROUP BY status`;
  const attTotal = attendance.reduce((s, r) => s + r.count, 0);
  const attPresent = attendance.filter(r => ['present', 'late'].includes(r.status)).reduce((s, r) => s + r.count, 0);
  const attendanceRate = attTotal ? Math.round((attPresent / attTotal) * 1000) / 10 : null;

  const feeRows = await prisma.$queryRaw`SELECT COALESCE(SUM(amount), 0)::float AS billed, COALESCE(SUM("paidAmount"), 0)::float AS paid FROM school_fees WHERE "tenantId" = ${tenant} AND "studentId" = ${student.id} AND status <> 'waived'`;

  return {
    student,
    termId: termId || null,
    subjects,
    summary: {
      overallAverage: overall === null ? null : Math.round(overall * 10) / 10,
      overallGrade: overallMatch?.grade || null,
      overallRemark: overallMatch?.remark || null,
      position,
      attendanceRate,
      attendanceDays: attTotal,
      feeBalance: Number(feeRows[0]?.billed || 0) - Number(feeRows[0]?.paid || 0),
    },
  };
}

router.get('/students/:id/report-card', requireSchoolFeature('school.assessments'), requireAnyPermission(['canViewSchoolReports', 'canViewSchoolAssessments', 'canViewSchoolStudents']), async (req, res) => {
  try {
    res.json(await loadReportCardData(tenantId(req), req.params.id, text(req.query.termId)));
  } catch (error) { fail(res, error, 'Could not generate report card.'); }
});

router.get('/students/:id/report-card/pdf', requireSchoolFeature('school.assessments'), requireAnyPermission(['canViewSchoolReports', 'canViewSchoolAssessments', 'canViewSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const data = await loadReportCardData(tenant, req.params.id, text(req.query.termId));
    const [school] = await prisma.$queryRaw`SELECT name, address, phone, email FROM tenants WHERE id = ${tenant}`;
    const { student, subjects, summary } = data;

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => {
      const pdf = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="report-card-${student.admissionNo || student.id}.pdf"`);
      res.send(pdf);
    });

    doc.font('Helvetica-Bold').fontSize(18).text(school?.name || 'School', { align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor('#555')
      .text([school?.address, school?.phone, school?.email].filter(Boolean).join('  ·  ') || '', { align: 'center' });
    doc.moveDown(0.5);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#999').stroke();
    doc.moveDown(0.5);
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(14).text('Official Report Card', { align: 'center' });
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).text(`Academic year: ${student.yearName || '—'}   Class: ${student.className || '—'}${student.section ? ` (${student.section})` : ''}   Class teacher: ${student.classTeacherName || '—'}`, { align: 'center' });
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(11).text('Student');
    doc.font('Helvetica').fontSize(10);
    doc.text(`Name: ${student.firstName} ${student.lastName}`);
    doc.text(`Admission No: ${student.admissionNo || '—'}   Status: ${student.status}`);
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').fontSize(11).text('Subject Results');
    doc.moveDown(0.2);
    const tableTop = doc.y;
    const cols = { subject: 50, avg: 330, grade: 400, remark: 450 };
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Subject', cols.subject, tableTop);
    doc.text('Average %', cols.avg, tableTop, { width: 60, align: 'right' });
    doc.text('Grade', cols.grade, tableTop, { width: 40, align: 'center' });
    doc.text('Remark', cols.remark, tableTop, { width: 95 });
    doc.moveTo(50, tableTop + 14).lineTo(545, tableTop + 14).strokeColor('#ccc').stroke();
    let rowY = tableTop + 20;
    doc.font('Helvetica').fontSize(10);
    for (const sub of subjects) {
      if (rowY > 720) { doc.addPage(); rowY = 60; }
      doc.text(sub.subjectName, cols.subject, rowY, { width: 270 });
      doc.text(sub.averageScore === null ? '—' : `${sub.averageScore}%`, cols.avg, rowY, { width: 60, align: 'right' });
      doc.text(sub.grade || '—', cols.grade, rowY, { width: 40, align: 'center' });
      doc.text(sub.remark || '—', cols.remark, rowY, { width: 95 });
      rowY += 18;
    }
    if (!subjects.length) {
      doc.text('No graded assessments recorded yet.', cols.subject, rowY);
      rowY += 18;
    }
    doc.moveTo(50, rowY).lineTo(545, rowY).strokeColor('#ccc').stroke();
    rowY += 10;

    doc.font('Helvetica-Bold').fontSize(11).text('Summary');
    doc.font('Helvetica').fontSize(10);
    doc.text(`Overall average: ${summary.overallAverage === null ? '—' : `${summary.overallAverage}%`}   Grade: ${summary.overallGrade || '—'}   ${summary.overallRemark ? `(${summary.overallRemark})` : ''}`);
    doc.text(`Class position: ${summary.position ? `${summary.position.rank} of ${summary.position.outOf}` : '—'}   Attendance rate: ${summary.attendanceRate === null ? '—' : `${summary.attendanceRate}%`} (${summary.attendanceDays} days)`);
    doc.text(`Outstanding fee balance: ${summary.feeBalance.toFixed(2)}`);
    doc.moveDown(1.5);
    doc.fontSize(8).fillColor('#777').text(`Generated on ${new Date().toLocaleString()} via JibuSales · This is a computer-generated report card.`, { align: 'center' });
    doc.end();
  } catch (error) { fail(res, error, 'Could not generate report card PDF.'); }
});

// ---------------------------------------------------------------- notifications (Africa-focused)
// Fee reminders & report-card delivery to guardians over email (SMS-ready channel field).
router.get('/notifications', requireSchoolFeature('school.notifications'), requireAnyPermission(['canViewSchoolFees', 'canViewSchoolReports', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT n.*, st."firstName" || ' ' || st."lastName" AS "studentName", g.name AS "guardianName" FROM school_notifications n LEFT JOIN school_students st ON st.id = n."studentId" LEFT JOIN school_guardians g ON g.id = n."guardianId" WHERE n."tenantId" = ${tenantId(req)} ORDER BY n."createdAt" DESC LIMIT 300`;
    res.json({ notifications: rows });
  } catch (error) { fail(res, error, 'Could not load notifications.'); }
});

async function guardianContacts(tenant, { classId = null, studentId = null } = {}) {
  return prisma.$queryRaw`
    SELECT DISTINCT g.id AS "guardianId", g.name AS "guardianName", g.phone, g.email, g."receivesEmail", g."receivesSms",
           st.id AS "studentId", st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className"
    FROM school_student_guardians sg
    JOIN school_guardians g ON g.id = sg."guardianId"
    JOIN school_students st ON st.id = sg."studentId"
    LEFT JOIN school_classes c ON c.id = st."classId"
    WHERE sg."tenantId" = ${tenant} AND st.status = 'active' AND sg."canPayFees" = TRUE
      AND (${studentId || null}::text IS NULL OR st.id = ${studentId || null})
      AND (${classId || null}::text IS NULL OR st."classId" = ${classId || null})
      AND (g.email IS NOT NULL OR g.phone IS NOT NULL)`;
}

router.post('/notifications/fee-reminders', requireSchoolFeature('school.fees','school.notifications'), requireAnyPermission(['canEditSchoolFees']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const classId = text(req.body.classId) || null;
    const termId = text(req.body.termId) || null;
    const [tenantRow] = await prisma.$queryRaw`SELECT name, currency FROM tenants WHERE id = ${tenant}`;
    const contacts = await guardianContacts(tenant, { classId });
    const results = { sent: 0, failed: 0, skipped: 0, details: [] };
    for (const contact of contacts) {
      const balanceRows = await prisma.$queryRaw`SELECT COALESCE(SUM(f.amount - f."paidAmount"), 0)::float AS balance, COUNT(*)::int AS open FROM school_fees f WHERE f."tenantId" = ${tenant} AND f."studentId" = ${contact.studentId} AND f.status IN ('pending', 'partial') AND (${termId || null}::text IS NULL OR f."termId" = ${termId || null})`;
      const balance = Number(balanceRows[0]?.balance || 0);
      if (!balanceRows[0]?.open || balance <= 0) { results.skipped += 1; continue; }
      const currency = tenantRow?.currency || 'UGX';
      const subject = `School fees reminder — ${contact.studentName} (${tenantRow?.name || 'School'})`;
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
        <h2 style="margin-bottom:4px">${escapeHtml(tenantRow?.name || 'School')}</h2>
        <p>Dear ${escapeHtml(contact.guardianName || 'Parent/Guardian')},</p>
        <p>This is a friendly reminder that <b>${escapeHtml(contact.studentName)}</b> (${escapeHtml(contact.admissionNo || '')}) has an outstanding school fee balance of <b>${currency} ${balance.toLocaleString()}</b>.</p>
        <p>Please arrange payment at your earliest convenience. If you have already paid, kindly disregard this message.</p>
        <p style="color:#6b7280;font-size:13px">Sent by ${escapeHtml(tenantRow?.name || 'School')} via JibuSales.</p>
      </div>`;
      const notificationId = id();
      await prisma.$executeRaw`INSERT INTO school_notifications (id, "tenantId", type, "studentId", "guardianId", channel, recipient, subject, status, "createdByUserId") VALUES (${notificationId}, ${tenant}, 'fee_reminder', ${contact.studentId}, ${contact.guardianId}, 'email', ${contact.email || contact.phone}, ${subject}, 'queued', ${req.user.id})`;
      if (contact.email && contact.receivesEmail) {
        try {
          await sendMail(contact.email, subject, html);
          await prisma.$executeRaw`UPDATE school_notifications SET status = 'sent', "sentAt" = NOW() WHERE id = ${notificationId}`;
          results.sent += 1;
        } catch (mailError) {
          await prisma.$executeRaw`UPDATE school_notifications SET status = 'failed', "error" = ${String(mailError?.message || mailError).slice(0, 500)} WHERE id = ${notificationId}`;
          results.failed += 1;
        }
      } else if (contact.phone && contact.receivesSms) {
        // SMS gateway is not yet configured — record as queued for the SMS provider integration.
        results.details.push({ student: contact.studentName, guardian: contact.guardianName, channel: 'sms_pending', phone: contact.phone });
      } else {
        results.skipped += 1;
      }
    }
    res.json({ message: `Fee reminders processed: ${results.sent} sent, ${results.failed} failed, ${results.skipped} skipped.`, ...results });
  } catch (error) { fail(res, error, 'Could not send fee reminders.'); }
});

router.post('/notifications/report-card', requireSchoolFeature('school.assessments','school.notifications'), requireAnyPermission(['canEditSchoolFees', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId);
    const termId = text(req.body.termId) || null;
    if (!studentId) return res.status(400).json({ error: 'studentId is required.' });
    const [student] = await prisma.$queryRaw`SELECT s.*, c.name AS "className", y.name AS "yearName" FROM school_students s LEFT JOIN school_classes c ON c.id = s."classId" LEFT JOIN school_academic_years y ON y.id = c."academicYearId" WHERE s.id = ${studentId} AND s."tenantId" = ${tenant}`;
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const guardians = await prisma.$queryRaw`SELECT g.* FROM school_guardians g JOIN school_student_guardians sg ON sg."guardianId" = g.id WHERE sg."studentId" = ${studentId} AND sg."tenantId" = ${tenant} AND sg."canPayFees" = TRUE`;
    if (!guardians.length) return res.status(400).json({ error: 'No guardian linked to this student.' });
    const [tenantRow] = await prisma.$queryRaw`SELECT name FROM tenants WHERE id = ${tenant}`;
    const results = { sent: 0, failed: 0, skipped: 0 };
    for (const guardian of guardians) {
      const notificationId = id();
      const subject = `Report card — ${student.firstName} ${student.lastName} (${tenantRow?.name || 'School'})`;
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
        <h2 style="margin-bottom:4px">${escapeHtml(tenantRow?.name || 'School')}</h2>
        <p>Dear ${escapeHtml(guardian.name || 'Parent/Guardian')},</p>
        <p>The term report card for <b>${escapeHtml(student.firstName)} ${escapeHtml(student.lastName)}</b> (${escapeHtml(student.admissionNo || '')}) is ready.</p>
        <p>Class: <b>${escapeHtml(student.className || '—')}</b> · Year: <b>${escapeHtml(student.yearName || '—')}</b></p>
        <p>Please contact the school office to collect the full report card, or log in to the school portal for details.</p>
        <p style="color:#6b7280;font-size:13px">Sent by ${escapeHtml(tenantRow?.name || 'School')} via JibuSales.</p>
      </div>`;
      await prisma.$executeRaw`INSERT INTO school_notifications (id, "tenantId", type, "studentId", "guardianId", channel, recipient, subject, status, "createdByUserId") VALUES (${notificationId}, ${tenant}, 'report_card', ${studentId}, ${guardian.id}, 'email', ${guardian.email || guardian.phone}, ${subject}, 'queued', ${req.user.id})`;
      if (guardian.email && guardian.receivesEmail) {
        try {
          await sendMail(guardian.email, subject, html);
          await prisma.$executeRaw`UPDATE school_notifications SET status = 'sent', "sentAt" = NOW() WHERE id = ${notificationId}`;
          results.sent += 1;
        } catch (mailError) {
          await prisma.$executeRaw`UPDATE school_notifications SET status = 'failed', "error" = ${String(mailError?.message || mailError).slice(0, 500)} WHERE id = ${notificationId}`;
          results.failed += 1;
        }
      } else {
        results.skipped += 1;
      }
    }
    res.json({ message: `Report card notifications processed: ${results.sent} sent, ${results.failed} failed, ${results.skipped} skipped.`, ...results });
  } catch (error) { fail(res, error, 'Could not send report card notifications.'); }
});

// ---------------------------------------------------------------- school care: sick bay, transport, pick-ups
// Shared guardian notification helper — emails via sendMail and SMS via the
// SMS orchestrator, logging every attempt into school_notifications.
async function studentGuardianContacts(tenant, studentId) {
  return prisma.$queryRaw`
    SELECT g.id AS "guardianId", g.name AS "guardianName", g.phone, g.email, g."receivesEmail", g."receivesSms"
    FROM school_guardians g
    JOIN school_student_guardians sg ON sg."guardianId" = g.id
    WHERE sg."tenantId" = ${tenant} AND sg."studentId" = ${studentId}`;
}

async function studentLabel(tenant, studentId) {
  const [row] = await prisma.$queryRaw`
    SELECT st."firstName" || ' ' || st."lastName" AS name, st."admissionNo", c.name AS "className"
    FROM school_students st LEFT JOIN school_classes c ON c.id = st."classId"
    WHERE st.id = ${studentId} AND st."tenantId" = ${tenant}`;
  return row || null;
}

async function notifyStudentGuardians({ tenant, studentId, type, subject, smsBody, html, createdBy }) {
  // Guardian comms are a separately gated school area — when the tenant's plan
  // does not include school.notifications, record nothing and send nothing.
  const features = await getTenantFeatures(tenant);
  if (!hasFeatureAccess(features, 'school.notifications')) {
    return { guardians: 0, email: 0, sms: 0, failed: 0, skipped: 0, schoolName: '', disabled: true };
  }
  const guardians = await studentGuardianContacts(tenant, studentId);
  const [tenantRow] = await prisma.$queryRaw`SELECT name FROM tenants WHERE id = ${tenant}`;
  const schoolName = tenantRow?.name || 'School';
  const results = { guardians: guardians.length, email: 0, sms: 0, failed: 0, skipped: 0 };
  for (const guardian of guardians) {
    if (guardian.email && guardian.receivesEmail !== false) {
      const notificationId = id();
      await prisma.$executeRaw`INSERT INTO school_notifications (id, "tenantId", type, "studentId", "guardianId", channel, recipient, subject, status, "createdByUserId") VALUES (${notificationId}, ${tenant}, ${type}, ${studentId}, ${guardian.guardianId}, 'email', ${guardian.email}, ${subject}, 'queued', ${createdBy || null})`;
      try {
        await sendMail(guardian.email, subject, html);
        await prisma.$executeRaw`UPDATE school_notifications SET status = 'sent', "sentAt" = NOW() WHERE id = ${notificationId}`;
        results.email += 1;
      } catch (mailError) {
        await prisma.$executeRaw`UPDATE school_notifications SET status = 'failed', "error" = ${String(mailError?.message || mailError).slice(0, 500)} WHERE id = ${notificationId}`;
        results.failed += 1;
      }
    }
    if (guardian.phone && guardian.receivesSms !== false) {
      const notificationId = id();
      await prisma.$executeRaw`INSERT INTO school_notifications (id, "tenantId", type, "studentId", "guardianId", channel, recipient, subject, status, "createdByUserId") VALUES (${notificationId}, ${tenant}, ${type}, ${studentId}, ${guardian.guardianId}, 'sms', ${guardian.phone}, ${subject}, 'queued', ${createdBy || null})`;
      try {
        await sendSms({ tenantId: tenant, to: guardian.phone, body: smsBody, source: 'school', createdBy: createdBy || null });
        await prisma.$executeRaw`UPDATE school_notifications SET status = 'sent', "sentAt" = NOW() WHERE id = ${notificationId}`;
        results.sms += 1;
      } catch (smsError) {
        await prisma.$executeRaw`UPDATE school_notifications SET status = 'failed', "error" = ${String(smsError?.message || smsError).slice(0, 500)} WHERE id = ${notificationId}`;
        results.failed += 1;
      }
    }
    if ((!guardian.email || guardian.receivesEmail === false) && (!guardian.phone || guardian.receivesSms === false)) results.skipped += 1;
  }
  return { ...results, schoolName };
}

const guardianEmailHtml = ({ schoolName, studentName, heading, lines }) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
  ${schoolName ? `<h2 style="margin-bottom:4px">${escapeHtml(schoolName)}</h2>` : ''}
  <p>Dear Parent/Guardian,</p>
  <p><b>${escapeHtml(heading)}</b> for <b>${escapeHtml(studentName)}</b>.</p>
  ${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}
  <p style="color:#6b7280;font-size:13px">Sent by ${escapeHtml(schoolName)} via JibuSales.</p>
</div>`;

// ---- Sick bay / school health room ----
const WELLNESS_STATUSES = ['in_bay', 'sent_home', 'referred', 'discharged'];

router.get('/wellness', requireSchoolFeature('school.wellness'), requireAnyPermission(['canViewSchoolWellness', 'canCreateSchoolWellness', 'canEditSchoolWellness']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const { studentId, status, from, to, q } = req.query;
    const rows = await prisma.$queryRaw`
      SELECT v.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className"
      FROM school_medical_visits v
      JOIN school_students st ON st.id = v."studentId"
      LEFT JOIN school_classes c ON c.id = st."classId"
      WHERE v."tenantId" = ${tenant}
        AND (${studentId || null}::text IS NULL OR v."studentId" = ${studentId || null})
        AND (${status || null}::text IS NULL OR v.status = ${status || null})
        AND (${from || null}::date IS NULL OR v."visitDate" >= ${from || null}::date)
        AND (${to || null}::date IS NULL OR v."visitDate" <= ${to || null}::date)
        AND (${q || null}::text IS NULL OR st."firstName" ILIKE ${'%' + (q || '') + '%'} OR st."lastName" ILIKE ${'%' + (q || '') + '%'} OR st."admissionNo" ILIKE ${'%' + (q || '') + '%'})
      ORDER BY v."visitDate" DESC, v."timeIn" DESC LIMIT 500`;
    const active = await prisma.$queryRaw`
      SELECT v.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className"
      FROM school_medical_visits v
      JOIN school_students st ON st.id = v."studentId"
      LEFT JOIN school_classes c ON c.id = st."classId"
      WHERE v."tenantId" = ${tenant} AND v.status = 'in_bay'
      ORDER BY v."timeIn" ASC`;
    res.json({ visits: rows, active });
  } catch (error) { fail(res, error, 'Could not load sick bay records.'); }
});

router.post('/wellness', requireSchoolFeature('school.wellness'), requireAnyPermission(['canCreateSchoolWellness']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId);
    if (!studentId) return res.status(400).json({ error: 'studentId is required.' });
    const student = await studentLabel(tenant, studentId);
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const visitId = id();
    const temperature = num(req.body.temperature);
    await prisma.$executeRaw`INSERT INTO school_medical_visits (id, "tenantId", "studentId", "visitDate", temperature, symptoms, notes, "recordedByUserId")
      VALUES (${visitId}, ${tenant}, ${studentId}, CURRENT_DATE, ${temperature}, ${text(req.body.symptoms) || null}, ${text(req.body.notes) || null}, ${req.user.id})`;
    res.status(201).json({ id: visitId, message: `${student.name} checked into the sick bay.` });
  } catch (error) { fail(res, error, 'Could not record the sick bay visit.'); }
});

router.patch('/wellness/:id', requireSchoolFeature('school.wellness'), requireAnyPermission(['canEditSchoolWellness']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const visit = (await prisma.$queryRaw`SELECT * FROM school_medical_visits WHERE id = ${req.params.id} AND "tenantId" = ${tenant}`)[0];
    if (!visit) return res.status(404).json({ error: 'Visit not found.' });
    const status = WELLNESS_STATUSES.includes(text(req.body.status)) ? text(req.body.status) : visit.status;
    const closing = ['sent_home', 'referred', 'discharged'].includes(status) && visit.status === 'in_bay';
    await prisma.$executeRaw`UPDATE school_medical_visits SET
      temperature = COALESCE(${num(req.body.temperature)}, temperature),
      symptoms = COALESCE(${text(req.body.symptoms) || null}, symptoms),
      diagnosis = COALESCE(${text(req.body.diagnosis) || null}, diagnosis),
      treatment = COALESCE(${text(req.body.treatment) || null}, treatment),
      notes = COALESCE(${text(req.body.notes) || null}, notes),
      status = ${status},
      "timeOut" = CASE WHEN ${closing} THEN COALESCE("timeOut", NOW()) ELSE "timeOut" END,
      "updatedAt" = NOW()
      WHERE id = ${visit.id}`;
    let notified = null;
    if (closing && visit.notifyParentOnDischarge && !visit.parentNotifiedAt) {
      const student = await studentLabel(tenant, visit.studentId);
      const outcome = status === 'sent_home' ? 'was treated in the sick bay and sent home' : status === 'referred' ? 'was referred for further medical attention' : 'was discharged from the sick bay';
      const lines = [
        `Visit date: ${new Date(visit.visitDate).toLocaleDateString('en-GB')}`,
        visit.symptoms ? `Symptoms noted: ${visit.symptoms}` : null,
        visit.diagnosis ? `Assessment: ${visit.diagnosis}` : null,
        visit.treatment ? `Treatment given: ${visit.treatment}` : null,
        'Please contact the school office if you have questions.',
      ].filter(Boolean);
      notified = await notifyStudentGuardians({
        tenant, studentId: visit.studentId, type: 'wellness',
        subject: `Sick bay update — ${student?.name || 'student'} (${student?.className || 'School'})`,
        smsBody: `${student?.name || 'Your child'} ${outcome} at school on ${new Date(visit.visitDate).toLocaleDateString('en-GB')}. Please contact the school office if needed.`,
        html: guardianEmailHtml({ schoolName: '', studentName: student?.name || 'student', heading: `Sick bay update — ${outcome}`, lines }),
        createdBy: req.user.id,
      });
      await prisma.$executeRaw`UPDATE school_medical_visits SET "parentNotifiedAt" = NOW() WHERE id = ${visit.id}`;
    }
    res.json({ message: 'Visit updated.', notified });
  } catch (error) { fail(res, error, 'Could not update the sick bay visit.'); }
});

// ---- Transport: vehicles, routes, stops, assignments, trip events ----
router.get('/transport', requireSchoolFeature('school.transport'), requireAnyPermission(['canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport', 'canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups', 'canViewSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : null;
    const [vehicles, routes, stops, assignments, events, students, staff] = await Promise.all([
      prisma.$queryRaw`SELECT v.*, ds.name AS "assignedDriverName", ds."photoUrl" AS "assignedDriverPhoto", cs.name AS "assignedConductorName", cs."photoUrl" AS "assignedConductorPhoto"
        FROM school_transport_vehicles v
        LEFT JOIN school_transport_staff ds ON ds.id = v."driverId"
        LEFT JOIN school_transport_staff cs ON cs.id = v."conductorId"
        WHERE v."tenantId" = ${tenant} ORDER BY v.name`,
      prisma.$queryRaw`SELECT r.*, v.name AS "vehicleName", v."driverName" AS "vehicleDriverName", v."driverPhone" FROM school_transport_routes r LEFT JOIN school_transport_vehicles v ON v.id = r."vehicleId" WHERE r."tenantId" = ${tenant} ORDER BY r.name`,
      prisma.$queryRaw`SELECT s.*, r.name AS "routeName" FROM school_transport_stops s JOIN school_transport_routes r ON r.id = s."routeId" WHERE s."tenantId" = ${tenant} ORDER BY r.name, s."sequence", s.name`,
      prisma.$queryRaw`SELECT a.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", r.name AS "routeName", sp.name AS "stopName" FROM school_transport_assignments a JOIN school_students st ON st.id = a."studentId" JOIN school_transport_routes r ON r.id = a."routeId" LEFT JOIN school_transport_stops sp ON sp.id = a."stopId" WHERE a."tenantId" = ${tenant} ORDER BY st."lastName", st."firstName"`,
      prisma.$queryRaw`SELECT e.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", r.name AS "routeName", v.name AS "vehicleName",
          ds.name AS "driverName", ds."photoUrl" AS "driverPhoto", cs.name AS "conductorName", cs."photoUrl" AS "conductorPhoto", v."vehicleType"
        FROM school_transport_events e JOIN school_students st ON st.id = e."studentId"
        LEFT JOIN school_transport_routes r ON r.id = e."routeId"
        LEFT JOIN school_transport_vehicles v ON v.id = e."vehicleId"
        LEFT JOIN school_transport_staff ds ON ds.id = e."driverId"
        LEFT JOIN school_transport_staff cs ON cs.id = e."conductorId"
        WHERE e."tenantId" = ${tenant} AND (${date}::date IS NULL OR e."eventDate" = ${date}::date) ORDER BY e."eventTime" DESC LIMIT 500`,
      prisma.$queryRaw`SELECT id, "firstName", "lastName", "admissionNo", "classId" FROM school_students WHERE "tenantId" = ${tenant} AND status = 'active' ORDER BY "lastName", "firstName" LIMIT 2000`,
      prisma.$queryRaw`SELECT s.*, e."firstName" AS "employeeFirstName", e."lastName" AS "employeeLastName", e."employeeNumber" AS "employeeNumber", e."jobTitle" AS "employeeJobTitle"
        FROM school_transport_staff s LEFT JOIN employees e ON e.id = s."employeeId" AND e."tenantId" = s."tenantId"
        WHERE s."tenantId" = ${tenant} ORDER BY s."isActive" DESC, s.name`,
    ]);
    res.json({ vehicles, routes, stops, assignments, events, students, staff });
  } catch (error) { fail(res, error, 'Could not load transport data.'); }
});

router.post('/transport/vehicles', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const name = text(req.body.name);
    if (!name) return res.status(400).json({ error: 'Vehicle name is required.' });
    const vehicleId = id();
    const vehicleType = ['bus', 'van', 'minibus', 'car', 'other'].includes(text(req.body.vehicleType)) ? text(req.body.vehicleType) : 'other';
    await prisma.$executeRaw`INSERT INTO school_transport_vehicles (id, "tenantId", name, "registrationNo", capacity, "vehicleType", "driverName", "driverPhone", "driverId", "conductorId") VALUES (${vehicleId}, ${tenantId(req)}, ${name}, ${text(req.body.registrationNo) || null}, ${num(req.body.capacity)}, ${vehicleType}, ${text(req.body.driverName) || null}, ${text(req.body.driverPhone) || null}, ${text(req.body.driverId) || null}, ${text(req.body.conductorId) || null})`;
    res.status(201).json({ id: vehicleId });
  } catch (error) { fail(res, error, 'Could not save the vehicle.'); }
});
router.patch('/transport/vehicles/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), async (req, res) => {
  try {
    const updated = await prisma.$executeRaw`UPDATE school_transport_vehicles SET name = COALESCE(${text(req.body.name) || null}, name), "registrationNo" = COALESCE(${text(req.body.registrationNo) || null}, "registrationNo"), capacity = COALESCE(${num(req.body.capacity)}, capacity), "driverName" = COALESCE(${text(req.body.driverName) || null}, "driverName"), "driverPhone" = COALESCE(${text(req.body.driverPhone) || null}, "driverPhone"), "driverId" = COALESCE(${text(req.body.driverId) || null}, "driverId"), "conductorId" = COALESCE(${text(req.body.conductorId) || null}, "conductorId"), "vehicleType" = COALESCE(${['bus', 'van', 'minibus', 'car', 'other'].includes(text(req.body.vehicleType)) ? text(req.body.vehicleType) : null}, "vehicleType"), "isActive" = COALESCE(${typeof req.body.isActive === 'boolean' ? req.body.isActive : null}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Vehicle not found.' });
    res.json({ message: 'Vehicle updated.' });
  } catch (error) { fail(res, error, 'Could not update the vehicle.'); }
});

router.post('/transport/routes', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const name = text(req.body.name);
    if (!name) return res.status(400).json({ error: 'Route name is required.' });
    const routeId = id();
    await prisma.$executeRaw`INSERT INTO school_transport_routes (id, "tenantId", name, "vehicleId", description) VALUES (${routeId}, ${tenantId(req)}, ${name}, ${text(req.body.vehicleId) || null}, ${text(req.body.description) || null})`;
    res.status(201).json({ id: routeId });
  } catch (error) { fail(res, error, 'Could not save the route.'); }
});
router.patch('/transport/routes/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), async (req, res) => {
  try {
    const updated = await prisma.$executeRaw`UPDATE school_transport_routes SET name = COALESCE(${text(req.body.name) || null}, name), "vehicleId" = COALESCE(${text(req.body.vehicleId) || null}, "vehicleId"), description = COALESCE(${text(req.body.description) || null}, description), "isActive" = COALESCE(${typeof req.body.isActive === 'boolean' ? req.body.isActive : null}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Route not found.' });
    res.json({ message: 'Route updated.' });
  } catch (error) { fail(res, error, 'Could not update the route.'); }
});

router.post('/transport/stops', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const routeId = text(req.body.routeId), name = text(req.body.name);
    if (!routeId || !name) return res.status(400).json({ error: 'routeId and stop name are required.' });
    const route = (await prisma.$queryRaw`SELECT id FROM school_transport_routes WHERE id = ${routeId} AND "tenantId" = ${tenantId(req)}`)[0];
    if (!route) return res.status(404).json({ error: 'Route not found.' });
    const stopId = id();
    await prisma.$executeRaw`INSERT INTO school_transport_stops (id, "tenantId", "routeId", name, landmark, "sequence") VALUES (${stopId}, ${tenantId(req)}, ${routeId}, ${name}, ${text(req.body.landmark) || null}, ${num(req.body.sequence) ?? 0})`;
    res.status(201).json({ id: stopId });
  } catch (error) { fail(res, error, 'Could not save the stop.'); }
});
router.patch('/transport/stops/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), async (req, res) => {
  try {
    const updated = await prisma.$executeRaw`UPDATE school_transport_stops SET name = COALESCE(${text(req.body.name) || null}, name), landmark = COALESCE(${text(req.body.landmark) || null}, landmark), "sequence" = COALESCE(${num(req.body.sequence)}, "sequence") WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Stop not found.' });
    res.json({ message: 'Stop updated.' });
  } catch (error) { fail(res, error, 'Could not update the stop.'); }
});
router.delete('/transport/stops/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canDeleteSchoolTransport']), async (req, res) => {
  try {
    await prisma.$executeRaw`DELETE FROM school_transport_stops WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    res.json({ message: 'Stop removed.' });
  } catch (error) { fail(res, error, 'Could not remove the stop.'); }
});

router.post('/transport/assignments', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId), routeId = text(req.body.routeId);
    const direction = ['both', 'pickup', 'dropoff'].includes(text(req.body.direction)) ? text(req.body.direction) : 'both';
    if (!studentId || !routeId) return res.status(400).json({ error: 'studentId and routeId are required.' });
    const [student, route, stop] = await Promise.all([
      prisma.$queryRaw`SELECT id FROM school_students WHERE id = ${studentId} AND "tenantId" = ${tenant}`,
      prisma.$queryRaw`SELECT id FROM school_transport_routes WHERE id = ${routeId} AND "tenantId" = ${tenant}`,
      text(req.body.stopId) ? prisma.$queryRaw`SELECT id FROM school_transport_stops WHERE id = ${text(req.body.stopId)} AND "tenantId" = ${tenant}` : Promise.resolve([null]),
    ]);
    if (!student.length) return res.status(404).json({ error: 'Student not found.' });
    if (!route.length) return res.status(404).json({ error: 'Route not found.' });
    if (text(req.body.stopId) && !stop.length) return res.status(404).json({ error: 'Stop not found.' });
    const stopIdValue = text(req.body.stopId) || null;
    const existing = await prisma.$queryRaw`SELECT id FROM school_transport_assignments WHERE "tenantId" = ${tenant} AND "studentId" = ${studentId} AND "routeId" = ${routeId} AND "stopId" IS NOT DISTINCT FROM ${stopIdValue}`;
    let assignmentId;
    if (existing.length) {
      assignmentId = existing[0].id;
      await prisma.$executeRaw`UPDATE school_transport_assignments SET direction = ${direction}, "isActive" = TRUE, "updatedAt" = NOW() WHERE id = ${assignmentId}`;
    } else {
      assignmentId = id();
      await prisma.$executeRaw`INSERT INTO school_transport_assignments (id, "tenantId", "studentId", "routeId", "stopId", direction) VALUES (${assignmentId}, ${tenant}, ${studentId}, ${routeId}, ${stopIdValue}, ${direction})`;
    }
    res.status(201).json({ id: assignmentId });
  } catch (error) { fail(res, error, 'Could not save the transport assignment.'); }
});
router.patch('/transport/assignments/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), async (req, res) => {
  try {
    const updated = await prisma.$executeRaw`UPDATE school_transport_assignments SET direction = COALESCE(${['both', 'pickup', 'dropoff'].includes(text(req.body.direction)) ? text(req.body.direction) : null}, direction), "isActive" = COALESCE(${typeof req.body.isActive === 'boolean' ? req.body.isActive : null}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Assignment not found.' });
    res.json({ message: 'Assignment updated.' });
  } catch (error) { fail(res, error, 'Could not update the assignment.'); }
});
router.delete('/transport/assignments/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canDeleteSchoolTransport']), async (req, res) => {
  try {
    await prisma.$executeRaw`DELETE FROM school_transport_assignments WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    res.json({ message: 'Assignment removed.' });
  } catch (error) { fail(res, error, 'Could not remove the assignment.'); }
});

const TRANSPORT_EVENT_LABELS = { picked_up: 'was picked up from school transport', dropped_off: 'was dropped off by school transport', no_show: 'did not board the school transport' };

router.post('/transport/events', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId);
    const eventType = text(req.body.eventType);
    if (!studentId || !TRANSPORT_EVENT_LABELS[eventType]) return res.status(400).json({ error: 'A valid studentId and eventType (picked_up, dropped_off, no_show) are required.' });
    const student = await studentLabel(tenant, studentId);
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const eventId = id();
    const eventAt = dateOrNull(req.body.eventAt) || new Date();
    const routeId = text(req.body.routeId) || null;
    const vehicleId = text(req.body.vehicleId) || null;
    const stopName = text(req.body.stopName) || null;
    const notes = text(req.body.notes) || null;
    // Resolve driver: explicit pick, else the vehicle's assigned driver; conductor optional.
    let driverId = text(req.body.driverId) || null;
    let conductorId = text(req.body.conductorId) || null;
    if (vehicleId && (!driverId || !conductorId)) {
      const [veh] = await prisma.$queryRaw`SELECT "driverId", "conductorId" FROM school_transport_vehicles WHERE id = ${vehicleId} AND "tenantId" = ${tenant}`;
      driverId = driverId || veh?.driverId || null;
      conductorId = conductorId || veh?.conductorId || null;
    }
    for (const staffId of [driverId, conductorId].filter(Boolean)) {
      const [member] = await prisma.$queryRaw`SELECT id FROM school_transport_staff WHERE id = ${staffId} AND "tenantId" = ${tenant}`;
      if (!member) return res.status(404).json({ error: 'Driver/conductor not found.' });
    }
    await prisma.$executeRaw`INSERT INTO school_transport_events (id, "tenantId", "studentId", "routeId", "vehicleId", "driverId", "conductorId", "eventType", "eventDate", "eventTime", "stopName", notes, "recordedByUserId") VALUES (${eventId}, ${tenant}, ${studentId}, ${routeId}, ${vehicleId}, ${driverId}, ${conductorId}, ${eventType}, ${eventAt.toISOString().slice(0, 10)}::date, ${eventAt}, ${stopName}, ${notes}, ${req.user.id})`;
    const [routeRow, vehicleRow, driverRow, conductorRow] = await Promise.all([
      routeId ? prisma.$queryRaw`SELECT name FROM school_transport_routes WHERE id = ${routeId}` : Promise.resolve([null]),
      vehicleId ? prisma.$queryRaw`SELECT name, "driverName" FROM school_transport_vehicles WHERE id = ${vehicleId}` : Promise.resolve([null]),
      driverId ? prisma.$queryRaw`SELECT name FROM school_transport_staff WHERE id = ${driverId}` : Promise.resolve([null]),
      conductorId ? prisma.$queryRaw`SELECT name FROM school_transport_staff WHERE id = ${conductorId}` : Promise.resolve([null]),
    ]);
    const when = eventAt.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    const detail = [routeRow?.name ? `Route: ${routeRow.name}` : null, vehicleRow?.name ? `Vehicle: ${vehicleRow.name}` : null, driverRow?.name ? `Driver: ${driverRow.name}` : (vehicleRow?.driverName ? `Driver: ${vehicleRow.driverName}` : null), conductorRow?.name ? `Conductor: ${conductorRow.name}` : null, stopName ? `Stop: ${stopName}` : null].filter(Boolean).join('. ');
    const notified = await notifyStudentGuardians({
      tenant, studentId, type: 'transport',
      subject: `Transport update — ${student.name} (${student.className || 'School'})`,
      smsBody: `${student.name} ${TRANSPORT_EVENT_LABELS[eventType]} at ${when}.${detail ? ' ' + detail + '.' : ''} ${notes ? 'Note: ' + notes : ''}`.trim(),
      html: guardianEmailHtml({
        schoolName: '', studentName: student.name,
        heading: `Transport update — ${student.name} ${TRANSPORT_EVENT_LABELS[eventType]}`,
        lines: [`When: ${when}`, detail || null, notes ? `Note: ${notes}` : null, 'Please contact the school office if you have questions.'].filter(Boolean),
      }),
      createdBy: req.user.id,
    });
    await prisma.$executeRaw`UPDATE school_transport_events SET "notifiedChannels" = ${JSON.stringify({ email: notified.email, sms: notified.sms })} WHERE id = ${eventId}`;
    res.status(201).json({ id: eventId, notified });
  } catch (error) { fail(res, error, 'Could not record the transport event.'); }
});

// ---- Drivers & conductors registry ----
const TRANSPORT_STAFF_ROLES = ['driver', 'conductor', 'driver_conductor'];

router.post('/transport/staff', requireSchoolFeature('school.transport'), requireAnyPermission(['canCreateSchoolTransport']), async (req, res) => {
  try {
    const role = TRANSPORT_STAFF_ROLES.includes(text(req.body.role)) ? text(req.body.role) : 'driver';
    const employeeId = text(req.body.employeeId) || null;
    let employee = null;
    if (employeeId) {
      employee = await findSchoolEmployee(tenantId(req), employeeId);
      if (!employee) return res.status(400).json({ error: 'Linked staff member not found.' });
    }
    const name = employeeDisplayName(employee) || text(req.body.name);
    if (!name) return res.status(400).json({ error: 'Staff name is required.' });
    const staffId = id();
    await prisma.$executeRaw`INSERT INTO school_transport_staff (id, "tenantId", name, role, phone, email, "licenseNo", "nationalId", experience, "employeeId", notes) VALUES (${staffId}, ${tenantId(req)}, ${name}, ${role}, ${text(req.body.phone) || null}, ${text(req.body.email) || null}, ${text(req.body.licenseNo) || null}, ${text(req.body.nationalId) || null}, ${text(req.body.experience) || null}, ${employeeId}, ${text(req.body.notes) || null})`;
    res.status(201).json({ id: staffId });
  } catch (error) { fail(res, error, 'Could not save the staff member.'); }
});

router.patch('/transport/staff/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), async (req, res) => {
  try {
    const role = TRANSPORT_STAFF_ROLES.includes(text(req.body.role)) ? text(req.body.role) : null;
    const employeeId = text(req.body.employeeId);
    if (employeeId && !(await findSchoolEmployee(tenantId(req), employeeId))) {
      return res.status(400).json({ error: 'Linked staff member not found.' });
    }
    const updated = await prisma.$executeRaw`UPDATE school_transport_staff SET
      name = COALESCE(${text(req.body.name) || null}, name),
      role = COALESCE(${role}, role),
      phone = COALESCE(${text(req.body.phone) || null}, phone),
      email = COALESCE(${text(req.body.email) || null}, email),
      "licenseNo" = COALESCE(${text(req.body.licenseNo) || null}, "licenseNo"),
      "nationalId" = COALESCE(${text(req.body.nationalId) || null}, "nationalId"),
      experience = COALESCE(${text(req.body.experience) || null}, experience),
      "employeeId" = COALESCE(${employeeId || null}, "employeeId"),
      notes = COALESCE(${text(req.body.notes) || null}, notes),
      "isActive" = COALESCE(${typeof req.body.isActive === 'boolean' ? req.body.isActive : null}, "isActive"),
      "updatedAt" = NOW()
      WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Staff member not found.' });
    res.json({ message: 'Staff member updated.' });
  } catch (error) { fail(res, error, 'Could not update the staff member.'); }
});

router.delete('/transport/staff/:id', requireSchoolFeature('school.transport'), requireAnyPermission(['canDeleteSchoolTransport']), async (req, res) => {
  try {
    await prisma.$executeRaw`DELETE FROM school_transport_staff WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    res.json({ message: 'Staff member removed.' });
  } catch (error) { fail(res, error, 'Could not remove the staff member.'); }
});

router.post('/transport/staff/:id/photo', requireSchoolFeature('school.transport'), requireAnyPermission(['canEditSchoolTransport']), imageUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !String(req.file.mimetype || '').startsWith('image/')) {
      return res.status(400).json({ error: 'Choose an image file (JPEG, PNG or WebP).' });
    }
    const [member] = await prisma.$queryRaw`SELECT id FROM school_transport_staff WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!member) return res.status(404).json({ error: 'Staff member not found.' });
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      folder: `jibusales/school/${tenantId(req)}/transport`,
      publicId: `${Date.now()}-${safeCloudinaryId(req.file.originalname)}`,
      resourceType: 'image',
    });
    await prisma.$executeRaw`UPDATE school_transport_staff SET "photoUrl" = ${result.secure_url}, "updatedAt" = NOW() WHERE id = ${req.params.id}`;
    res.status(201).json({ url: result.secure_url });
  } catch (error) { fail(res, error, 'Could not upload the photo.'); }
});

// ---- Authorized pickups & gate events ----
router.get('/pickups', requireSchoolFeature('school.pickups'), requireAnyPermission(['canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups', 'canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport', 'canViewSchoolStudents']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const [authorized, events, students] = await Promise.all([
      prisma.$queryRaw`SELECT p.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className" FROM school_authorized_pickups p JOIN school_students st ON st.id = p."studentId" LEFT JOIN school_classes c ON c.id = st."classId" WHERE p."tenantId" = ${tenant} ORDER BY st."lastName", st."firstName", p."isPrimary" DESC, p.name`,
      prisma.$queryRaw`SELECT e.*, st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo" FROM school_pickup_events e JOIN school_students st ON st.id = e."studentId" WHERE e."tenantId" = ${tenant} ORDER BY e."eventAt" DESC LIMIT 500`,
      prisma.$queryRaw`SELECT id, "firstName", "lastName", "admissionNo" FROM school_students WHERE "tenantId" = ${tenant} AND status = 'active' ORDER BY "lastName", "firstName" LIMIT 2000`,
    ]);
    res.json({ authorized, events, students });
  } catch (error) { fail(res, error, 'Could not load pick-up data.'); }
});

router.post('/pickups/authorized', requireSchoolFeature('school.pickups'), requireAnyPermission(['canCreateSchoolPickups']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId), name = text(req.body.name);
    if (!studentId || !name) return res.status(400).json({ error: 'studentId and person name are required.' });
    const student = (await prisma.$queryRaw`SELECT id FROM school_students WHERE id = ${studentId} AND "tenantId" = ${tenant}`)[0];
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const pickupId = id();
    await prisma.$executeRaw`INSERT INTO school_authorized_pickups (id, "tenantId", "studentId", name, relationship, phone, "idNumber", "permitNumber", "vehiclePlate", "vehicleType", "isPrimary", notes) VALUES (${pickupId}, ${tenant}, ${studentId}, ${name}, ${text(req.body.relationship) || null}, ${text(req.body.phone) || null}, ${text(req.body.idNumber) || null}, ${text(req.body.permitNumber) || null}, ${text(req.body.vehiclePlate) || null}, ${text(req.body.vehicleType) || null}, ${req.body.isPrimary === true}, ${text(req.body.notes) || null})`;
    res.status(201).json({ id: pickupId });
  } catch (error) { fail(res, error, 'Could not save the authorized pickup person.'); }
});
router.patch('/pickups/authorized/:id', requireSchoolFeature('school.pickups'), requireAnyPermission(['canEditSchoolPickups']), async (req, res) => {
  try {
    const updated = await prisma.$executeRaw`UPDATE school_authorized_pickups SET name = COALESCE(${text(req.body.name) || null}, name), relationship = COALESCE(${text(req.body.relationship) || null}, relationship), phone = COALESCE(${text(req.body.phone) || null}, phone), "idNumber" = COALESCE(${text(req.body.idNumber) || null}, "idNumber"), "permitNumber" = COALESCE(${text(req.body.permitNumber) || null}, "permitNumber"), "vehiclePlate" = COALESCE(${text(req.body.vehiclePlate) || null}, "vehiclePlate"), "vehicleType" = COALESCE(${text(req.body.vehicleType) || null}, "vehicleType"), "isPrimary" = COALESCE(${typeof req.body.isPrimary === 'boolean' ? req.body.isPrimary : null}, "isPrimary"), "isActive" = COALESCE(${typeof req.body.isActive === 'boolean' ? req.body.isActive : null}, "isActive"), notes = COALESCE(${text(req.body.notes) || null}, notes), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Pickup person not found.' });
    res.json({ message: 'Pickup person updated.' });
  } catch (error) { fail(res, error, 'Could not update the pickup person.'); }
});
router.delete('/pickups/authorized/:id', requireSchoolFeature('school.pickups'), requireAnyPermission(['canDeleteSchoolPickups']), async (req, res) => {
  try {
    await prisma.$executeRaw`DELETE FROM school_authorized_pickups WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    res.json({ message: 'Pickup person removed.' });
  } catch (error) { fail(res, error, 'Could not remove the pickup person.'); }
});

const PICKUP_EVENT_LABELS = { picked_up: 'was picked up from school', dropped_off: 'was dropped off at school' };

router.post('/pickups/events', requireSchoolFeature('school.pickups'), requireAnyPermission(['canCreateSchoolPickups']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const studentId = text(req.body.studentId);
    const eventType = text(req.body.eventType);
    const personName = text(req.body.personName);
    if (!studentId || !personName || !PICKUP_EVENT_LABELS[eventType]) {
      return res.status(400).json({ error: 'studentId, personName and eventType (picked_up or dropped_off) are required.' });
    }
    const student = await studentLabel(tenant, studentId);
    if (!student) return res.status(404).json({ error: 'Student not found.' });
    const pickupPersonId = text(req.body.pickupPersonId) || null;
    let authorized = false;
    let matched = null;
    if (pickupPersonId) {
      matched = (await prisma.$queryRaw`SELECT * FROM school_authorized_pickups WHERE id = ${pickupPersonId} AND "tenantId" = ${tenant} AND "isActive" = TRUE`)[0];
      authorized = Boolean(matched);
    } else {
      const phone = text(req.body.phone);
      const candidates = await prisma.$queryRaw`SELECT * FROM school_authorized_pickups WHERE "tenantId" = ${tenant} AND "studentId" = ${studentId} AND "isActive" = TRUE`;
      matched = candidates.find(p => p.name.trim().toLowerCase() === personName.trim().toLowerCase() && (!phone || !p.phone || p.phone === phone)) || null;
      authorized = Boolean(matched);
    }
    const eventId = id();
    const eventAt = dateOrNull(req.body.eventAt) || new Date();
    const relationship = text(req.body.relationship) || matched?.relationship || null;
    const phone = text(req.body.phone) || matched?.phone || null;
    const permitNumber = text(req.body.permitNumber) || matched?.permitNumber || null;
    const vehiclePlate = text(req.body.vehiclePlate) || matched?.vehiclePlate || null;
    const vehicleType = text(req.body.vehicleType) || matched?.vehicleType || null;
    const staffName = text(req.body.staffName) || null;
    const notes = text(req.body.notes) || null;
    await prisma.$executeRaw`INSERT INTO school_pickup_events (id, "tenantId", "studentId", "pickupPersonId", "personName", relationship, phone, "permitNumber", "vehiclePlate", "vehicleType", "staffName", "eventType", "eventAt", notes, authorized, "recordedByUserId") VALUES (${eventId}, ${tenant}, ${studentId}, ${pickupPersonId || matched?.id || null}, ${personName}, ${relationship}, ${phone}, ${permitNumber}, ${vehiclePlate}, ${vehicleType}, ${staffName}, ${eventType}, ${eventAt}, ${notes}, ${authorized}, ${req.user.id})`;
    const when = eventAt.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    const vehicleInfo = [vehicleType, vehiclePlate ? `plate ${vehiclePlate}` : null, permitNumber ? `permit ${permitNumber}` : null].filter(Boolean).join(', ');
    const authNote = authorized ? '' : ' (not on the authorized list — please verify)';
    const notified = await notifyStudentGuardians({
      tenant, studentId, type: 'pickup',
      subject: `Pick-up update — ${student.name} (${student.className || 'School'})`,
      smsBody: `${student.name} ${PICKUP_EVENT_LABELS[eventType]} by ${personName}${relationship ? ` (${relationship})` : ''} at ${when}.${vehicleInfo ? ' Vehicle: ' + vehicleInfo + '.' : ''}${staffName ? ' Staff: ' + staffName + '.' : ''}${authNote} ${notes ? 'Note: ' + notes : ''}`.trim(),
      html: guardianEmailHtml({
        schoolName: '', studentName: student.name,
        heading: `Pick-up update — ${student.name} ${PICKUP_EVENT_LABELS[eventType]}`,
        lines: [`Collected/dropped by: ${personName}${relationship ? ` (${relationship})` : ''}`, vehicleInfo ? `Vehicle: ${vehicleInfo}` : null, staffName ? `Accompanying staff: ${staffName}` : null, `When: ${when}`, authNote ? authNote.trim() : null, notes ? `Note: ${notes}` : null, 'Please contact the school office if you have questions.'].filter(Boolean),
      }),
      createdBy: req.user.id,
    });
    await prisma.$executeRaw`UPDATE school_pickup_events SET "notifiedChannels" = ${JSON.stringify({ email: notified.email, sms: notified.sms })} WHERE id = ${eventId}`;
    res.status(201).json({ id: eventId, authorized, notified });
  } catch (error) { fail(res, error, 'Could not record the pick-up event.'); }
});

// Notify guardians of students marked absent for a session date.
router.post('/attendance/notify-absent', requireSchoolFeature('school.attendance'), requireAnyPermission(['canCreateSchoolAttendance', 'canEditSchoolAttendance']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date || '')) ? String(req.body.date) : null;
    if (!date) return res.status(400).json({ error: 'A valid date (YYYY-MM-DD) is required.' });
    const classId = text(req.body.classId) || null;
    const absent = await prisma.$queryRaw`
      SELECT a."studentId", st."firstName" || ' ' || st."lastName" AS "studentName", st."admissionNo", c.name AS "className"
      FROM school_attendance a
      JOIN school_students st ON st.id = a."studentId"
      LEFT JOIN school_classes c ON c.id = a."classId"
      WHERE a."tenantId" = ${tenant} AND a."sessionDate" = ${date}::date AND a.status = 'absent'
        AND (${classId}::text IS NULL OR a."classId" = ${classId})`;
    const results = { students: absent.length, guardiansNotified: 0, failed: 0 };
    for (const record of absent) {
      try {
        const notified = await notifyStudentGuardians({
          tenant, studentId: record.studentId, type: 'attendance',
          subject: `Absence notice — ${record.studentName} (${record.className || 'School'})`,
          smsBody: `${record.studentName} was marked absent on ${new Date(date).toLocaleDateString('en-GB')}. Please contact the school if this is unexpected.`,
          html: guardianEmailHtml({
            schoolName: '', studentName: record.studentName,
            heading: `Absence notice — ${record.studentName} was absent`,
            lines: [`Date: ${new Date(date).toLocaleDateString('en-GB')}`, record.className ? `Class: ${record.className}` : null, 'Please contact the school office if you believe this is a mistake or to explain the absence.'],
          }),
          createdBy: req.user.id,
        });
        results.guardiansNotified += notified.email + notified.sms;
        results.failed += notified.failed;
      } catch (notifyError) {
        results.failed += 1;
        console.error('Absent notification failed:', notifyError?.message || notifyError);
      }
    }
    res.json({ message: `Absence notices processed for ${absent.length} student(s): ${results.guardiansNotified} notification(s) sent, ${results.failed} failed.`, ...results });
  } catch (error) { fail(res, error, 'Could not send absence notices.'); }
});

// ---------------------------------------------------------------- parent portal
// Guardians with portal access sign in with email + password (credentials are
// emailed at student registration). Sessions are JWTs scoped to one guardian.
const parentLoginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, policyName: 'school-parent-login' });

const parentChildrenQuery = (guardianId, tenant) => prisma.$queryRaw`
  SELECT st.id, st."admissionNo", st."firstName", st."middleName", st."lastName", st.gender, st."dateOfBirth",
         st.status AS "studentStatus", c.name AS "className", y.name AS "yearName", sg."isPrimary", sg."canPayFees"
  FROM school_student_guardians sg
  JOIN school_students st ON st.id = sg."studentId"
  LEFT JOIN school_classes c ON c.id = st."classId"
  LEFT JOIN school_academic_years y ON y.id = c."academicYearId"
  WHERE sg."guardianId" = ${guardianId} AND sg."tenantId" = ${tenant}
  ORDER BY sg."isPrimary" DESC, st."lastName", st."firstName"`;

parentRouter.post('/parent/login', parentLoginLimiter, async (req, res) => {
  try {
    const email = text(req.body.email).toLowerCase();
    const password = String(req.body.password || '');
    const schoolSlug = text(req.body.schoolSlug).toLowerCase() || null;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const candidates = await prisma.$queryRaw`
      SELECT g.id AS "guardianId", g."tenantId", g.name, g.email, g.phone, g."photoUrl", g."passwordHash",
             t.name AS "tenantName", t.slug AS "tenantSlug", t.logo AS "tenantLogo"
      FROM school_guardians g JOIN tenants t ON t.id = g."tenantId"
      WHERE g."passwordHash" IS NOT NULL AND lower(g.email) = ${email}`;
    const matchesByKey = new Map();
    for (const candidate of candidates) {
      if (schoolSlug && candidate.tenantSlug !== schoolSlug) continue;
      if (await bcrypt.compare(password, candidate.passwordHash)) {
        matchesByKey.set(`${candidate.tenantId}:${candidate.guardianId}`, candidate);
      }
    }
    const matches = [...matchesByKey.values()];
    if (!matches.length) return res.status(401).json({ error: 'Invalid credentials or portal access is not enabled for this email.' });
    if (matches.length > 1) {
      return res.status(409).json({
        error: 'This email is linked to more than one school. Choose your school to continue.',
        schools: matches.map(m => ({ tenantId: m.tenantId, name: m.tenantName, slug: m.tenantSlug })),
      });
    }
    const match = matches[0];
    const token = jwt.sign({ type: 'school_parent', guardianId: match.guardianId, tenantId: match.tenantId, email: match.email }, getJwtSecret(), { expiresIn: '7d' });
    await prisma.$executeRaw`UPDATE school_guardians SET "portalLastLoginAt" = NOW(), "updatedAt" = NOW() WHERE id = ${match.guardianId}`;
    const children = await parentChildrenQuery(match.guardianId, match.tenantId);
    res.json({
      token,
      guardian: { id: match.guardianId, name: match.name, email: match.email, phone: match.phone, photoUrl: match.photoUrl },
      tenant: { id: match.tenantId, name: match.tenantName, slug: match.tenantSlug, logo: match.tenantLogo },
      children,
    });
  } catch (error) { fail(res, error, 'Could not sign in to the parent portal.'); }
});

const requireSchoolParent = async (req, res, next) => {
  try {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Parent sign-in required.' });
    const decoded = jwt.verify(token, getJwtSecret());
    if (decoded?.type !== 'school_parent' || !decoded.guardianId || !decoded.tenantId) {
      return res.status(401).json({ error: 'Invalid parent session.' });
    }
    const [guardian] = await prisma.$queryRaw`
      SELECT id, "tenantId", name, email, phone, "photoUrl" FROM school_guardians
      WHERE id = ${decoded.guardianId} AND "tenantId" = ${decoded.tenantId} AND "passwordHash" IS NOT NULL`;
    if (!guardian) return res.status(401).json({ error: 'Parent account is no longer active.' });
    req.schoolParent = { guardianId: guardian.id, tenantId: guardian.tenantId, name: guardian.name, email: guardian.email, phone: guardian.phone, photoUrl: guardian.photoUrl };
    next();
  } catch {
    res.status(401).json({ error: 'Parent session expired. Please sign in again.' });
  }
};

// Parent portal respects the same school.* SaaS feature gates as staff routes.
const parentRequireFeature = (featureName) => async (req, res, next) => {
  try {
    const features = await getTenantFeatures(req.schoolParent.tenantId);
    if (!hasFeatureAccess(features, featureName)) {
      return res.status(403).json({ error: 'This school feature is not available.' });
    }
    next();
  } catch {
    res.status(500).json({ error: 'Could not verify feature access.' });
  }
};

parentRouter.get('/parent/dashboard', requireSchoolParent, async (req, res) => {
  try {
    const { guardianId, tenantId: tenant } = req.schoolParent;
    const [tenantRow, tenantFeatures] = await Promise.all([
      prisma.$queryRaw`SELECT name, slug, logo FROM tenants WHERE id = ${tenant}`,
      getTenantFeatures(tenant),
    ]);
    const area = (name) => hasFeatureAccess(tenantFeatures, name);
    const features = {
      students: area('school.students'), attendance: area('school.attendance'), academics: area('school.academics'),
      assessments: area('school.assessments'), fees: area('school.fees'), notifications: area('school.notifications'),
      wellness: area('school.wellness'), transport: area('school.transport'), pickups: area('school.pickups'), messages: area('school.messages'),
    };
    const children = await parentChildrenQuery(guardianId, tenant);
    const today = new Date().toISOString().slice(0, 10);
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const result = [];
    for (const child of children) {
      const [attendanceTodayRows, attendanceCounts, recentAttendance, transportEvents, pickupEvents, medicalVisits, feeTotals, recentFees] = await Promise.all([
        features.attendance ? prisma.$queryRaw`SELECT status, note, "sessionDate" FROM school_attendance WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} AND "sessionDate" = ${today}::date LIMIT 1` : Promise.resolve([]),
        features.attendance ? prisma.$queryRaw`SELECT status, COUNT(*)::int AS count FROM school_attendance WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} AND "sessionDate" >= ${since}::date GROUP BY status` : Promise.resolve([]),
        features.attendance ? prisma.$queryRaw`SELECT "sessionDate", status, note FROM school_attendance WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} ORDER BY "sessionDate" DESC LIMIT 10` : Promise.resolve([]),
        features.transport ? prisma.$queryRaw`SELECT e."eventType", e."eventDate", e."eventTime", e."stopName", e.notes, r.name AS "routeName", v.name AS "vehicleName",
            ds.name AS "driverName", ds."photoUrl" AS "driverPhoto", cs.name AS "conductorName", cs."photoUrl" AS "conductorPhoto", v."vehicleType"
          FROM school_transport_events e
          LEFT JOIN school_transport_routes r ON r.id = e."routeId"
          LEFT JOIN school_transport_vehicles v ON v.id = e."vehicleId"
          LEFT JOIN school_transport_staff ds ON ds.id = e."driverId"
          LEFT JOIN school_transport_staff cs ON cs.id = e."conductorId"
          WHERE e."tenantId" = ${tenant} AND e."studentId" = ${child.id} ORDER BY e."eventTime" DESC LIMIT 15` : Promise.resolve([]),
        features.pickups ? prisma.$queryRaw`SELECT "eventType", "eventAt", "personName", relationship, phone, "vehiclePlate", "vehicleType", "staffName", notes, authorized FROM school_pickup_events WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} ORDER BY "eventAt" DESC LIMIT 15` : Promise.resolve([]),
        features.wellness ? prisma.$queryRaw`SELECT "visitDate", "timeIn", "timeOut", temperature, symptoms, diagnosis, treatment, status FROM school_medical_visits WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} ORDER BY "visitDate" DESC, "timeIn" DESC LIMIT 10` : Promise.resolve([]),
        features.fees ? prisma.$queryRaw`SELECT COALESCE(SUM(amount - "paidAmount"), 0)::float AS outstanding, COUNT(*) FILTER (WHERE status = 'pending')::int AS "pendingCount" FROM school_fees WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} AND status <> 'waived'` : Promise.resolve([{ outstanding: 0, pendingCount: 0 }]),
        features.fees ? prisma.$queryRaw`SELECT description, amount::float AS amount, "paidAmount"::float AS "paidAmount", status, "dueDate" FROM school_fees WHERE "tenantId" = ${tenant} AND "studentId" = ${child.id} AND status <> 'waived' ORDER BY "createdAt" DESC LIMIT 10` : Promise.resolve([]),
      ]);
      result.push({
        ...child,
        attendanceToday: attendanceTodayRows[0] || null,
        attendanceSummary: { since, counts: attendanceCounts, recent: recentAttendance },
        transportEvents, pickupEvents, medicalVisits,
        fees: { outstanding: feeTotals[0]?.outstanding || 0, pendingCount: feeTotals[0]?.pendingCount || 0, items: recentFees },
      });
    }
    res.json({
      guardian: { id: guardianId, name: req.schoolParent.name, email: req.schoolParent.email, phone: req.schoolParent.phone, photoUrl: req.schoolParent.photoUrl },
      tenant: tenantRow || null,
      features,
      children: result,
    });
  } catch (error) { fail(res, error, 'Could not load the parent portal.'); }
});

// ---- Parent profile: password reset & photo ----
parentRouter.post('/parent/profile/password', requireSchoolParent, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    const [guardian] = await prisma.$queryRaw`SELECT "passwordHash" FROM school_guardians WHERE id = ${req.schoolParent.guardianId}`;
    if (!guardian?.passwordHash || !(await bcrypt.compare(currentPassword, guardian.passwordHash))) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(newPassword, 10);
    await prisma.$executeRaw`UPDATE school_guardians SET "passwordHash" = ${hash}, "updatedAt" = NOW() WHERE id = ${req.schoolParent.guardianId}`;
    res.json({ message: 'Password updated.' });
  } catch (error) { fail(res, error, 'Could not update the password.'); }
});

parentRouter.post('/parent/profile/photo', requireSchoolParent, imageUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !String(req.file.mimetype || '').startsWith('image/')) {
      return res.status(400).json({ error: 'Choose an image file (JPEG, PNG or WebP).' });
    }
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      folder: `jibusales/school/${req.schoolParent.tenantId}/guardians`,
      publicId: `${Date.now()}-${safeCloudinaryId(req.file.originalname)}`,
      resourceType: 'image',
    });
    await prisma.$executeRaw`UPDATE school_guardians SET "photoUrl" = ${result.secure_url}, "updatedAt" = NOW() WHERE id = ${req.schoolParent.guardianId}`;
    res.status(201).json({ url: result.secure_url });
  } catch (error) { fail(res, error, 'Could not upload the photo.'); }
});

// ---- Parent notifications feed (outbound notification log + unread messages) ----
parentRouter.get('/parent/notifications', requireSchoolParent, async (req, res) => {
  try {
    const { guardianId, tenantId: tenant } = req.schoolParent;
    const [notifications, threads] = await Promise.all([
      prisma.$queryRaw`SELECT n.id, n.type, n.channel, n.status, n."sentAt", n."createdAt", n.subject, st."firstName" || ' ' || st."lastName" AS "studentName"
        FROM school_notifications n LEFT JOIN school_students st ON st.id = n."studentId"
        WHERE n."tenantId" = ${tenant} AND n."guardianId" = ${guardianId}
        ORDER BY n."createdAt" DESC LIMIT 30`,
      prisma.$queryRaw`SELECT COALESCE(SUM("parentUnreadCount"), 0)::int AS unread FROM school_parent_threads WHERE "tenantId" = ${tenant} AND "guardianId" = ${guardianId}`,
    ]);
    res.json({ notifications, unreadMessages: threads[0]?.unread || 0 });
  } catch (error) { fail(res, error, 'Could not load notifications.'); }
});

// ---- Parent calendar (published events only) ----
parentRouter.get('/parent/calendar', requireSchoolParent, parentRequireFeature('school.academics'), async (req, res) => {
  try {
    const events = await prisma.$queryRaw`SELECT id, title, description, type, "eventDate", "endDate", "startTime", "endTime", location FROM school_events WHERE "tenantId" = ${req.schoolParent.tenantId} AND "isPublished" = TRUE ORDER BY "eventDate" DESC LIMIT 200`;
    res.json({ events });
  } catch (error) { fail(res, error, 'Could not load the school calendar.'); }
});

// ---- Parent <-> school messaging ----
const parentThreadFor = async (guardianId, tenant) => {
  const [thread] = await prisma.$queryRaw`SELECT * FROM school_parent_threads WHERE "tenantId" = ${tenant} AND "guardianId" = ${guardianId}`;
  return thread || null;
};

parentRouter.get('/parent/threads', requireSchoolParent, parentRequireFeature('school.messages'), async (req, res) => {
  try {
    const threads = await prisma.$queryRaw`SELECT t.*, st."firstName" || ' ' || st."lastName" AS "studentName",
        (SELECT m.body FROM school_parent_messages m WHERE m."threadId" = t.id ORDER BY m."createdAt" DESC LIMIT 1) AS "lastMessage"
      FROM school_parent_threads t LEFT JOIN school_students st ON st.id = t."studentId"
      WHERE t."tenantId" = ${req.schoolParent.tenantId} AND t."guardianId" = ${req.schoolParent.guardianId} ORDER BY t."lastMessageAt" DESC NULLS LAST, t."createdAt" DESC`;
    res.json({ threads });
  } catch (error) { fail(res, error, 'Could not load message threads.'); }
});

parentRouter.post('/parent/threads', requireSchoolParent, parentRequireFeature('school.messages'), async (req, res) => {
  try {
    const body = text(req.body.body);
    if (!body) return res.status(400).json({ error: 'Message text is required.' });
    const { guardianId, tenantId: tenant } = req.schoolParent;
    let thread = await parentThreadFor(guardianId, tenant);
    if (!thread) {
      const studentId = text(req.body.studentId) || null;
      const threadId = id();
      await prisma.$executeRaw`INSERT INTO school_parent_threads (id, "tenantId", "guardianId", "studentId", subject) VALUES (${threadId}, ${tenant}, ${guardianId}, ${studentId}, ${text(req.body.subject) || null})`;
      thread = { id: threadId };
    }
    const messageId = id();
    await prisma.$executeRaw`INSERT INTO school_parent_messages (id, "tenantId", "threadId", "senderType", "senderId", "senderName", body) VALUES (${messageId}, ${tenant}, ${thread.id}, 'parent', ${guardianId}, ${req.schoolParent.name}, ${body})`;
    await prisma.$executeRaw`UPDATE school_parent_threads SET "staffUnreadCount" = "staffUnreadCount" + 1, "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${thread.id}`;
    res.status(201).json({ id: messageId, threadId: thread.id });
  } catch (error) { fail(res, error, 'Could not send the message.'); }
});

parentRouter.get('/parent/threads/:id/messages', requireSchoolParent, parentRequireFeature('school.messages'), async (req, res) => {
  try {
    const thread = await parentThreadFor(req.schoolParent.guardianId, req.schoolParent.tenantId);
    if (!thread || thread.id !== req.params.id) return res.status(404).json({ error: 'Thread not found.' });
    const messages = await prisma.$queryRaw`SELECT id, "senderType", "senderName", body, "createdAt", "readAt" FROM school_parent_messages WHERE "threadId" = ${thread.id} ORDER BY "createdAt" ASC LIMIT 500`;
    await prisma.$executeRaw`UPDATE school_parent_threads SET "parentUnreadCount" = 0, "updatedAt" = NOW() WHERE id = ${thread.id}`;
    await prisma.$executeRaw`UPDATE school_parent_messages SET "readAt" = NOW() WHERE "threadId" = ${thread.id} AND "senderType" = 'staff' AND "readAt" IS NULL`;
    res.json({ thread, messages });
  } catch (error) { fail(res, error, 'Could not load messages.'); }
});

parentRouter.post('/parent/threads/:id/messages', requireSchoolParent, parentRequireFeature('school.messages'), async (req, res) => {
  try {
    const body = text(req.body.body);
    if (!body) return res.status(400).json({ error: 'Message text is required.' });
    const thread = await parentThreadFor(req.schoolParent.guardianId, req.schoolParent.tenantId);
    if (!thread || thread.id !== req.params.id) return res.status(404).json({ error: 'Thread not found.' });
    const messageId = id();
    await prisma.$executeRaw`INSERT INTO school_parent_messages (id, "tenantId", "threadId", "senderType", "senderId", "senderName", body) VALUES (${messageId}, ${req.schoolParent.tenantId}, ${thread.id}, 'parent', ${req.schoolParent.guardianId}, ${req.schoolParent.name}, ${body})`;
    await prisma.$executeRaw`UPDATE school_parent_threads SET "staffUnreadCount" = "staffUnreadCount" + 1, "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${thread.id}`;
    res.status(201).json({ id: messageId });
  } catch (error) { fail(res, error, 'Could not send the message.'); }
});

// ---------------------------------------------------------------- school calendar (staff)
const CAL_EVENT_TYPES = ['event', 'holiday', 'exam', 'meeting', 'sports', 'other'];

router.get('/calendar/events', requireSchoolFeature('school.academics'), requireAnyPermission(['canViewSchoolAcademics', 'canManageSchoolAcademics']), async (req, res) => {
  try {
    const events = await prisma.$queryRaw`SELECT e.*, u.fname || ' ' || u.lname AS "createdByName" FROM school_events e LEFT JOIN users u ON u.id = e."createdByUserId" WHERE e."tenantId" = ${tenantId(req)} ORDER BY e."eventDate" DESC, e."startTime" ASC NULLS LAST LIMIT 500`;
    res.json({ events });
  } catch (error) { fail(res, error, 'Could not load calendar events.'); }
});

router.post('/calendar/events', requireSchoolFeature('school.academics'), requireAnyPermission(['canCreateSchoolAcademics', 'canManageSchoolAcademics']), async (req, res) => {
  try {
    const title = text(req.body.title);
    const eventDate = dateOrNull(req.body.eventDate);
    if (!title || !eventDate) return res.status(400).json({ error: 'Title and event date are required.' });
    const type = CAL_EVENT_TYPES.includes(text(req.body.type)) ? text(req.body.type) : 'event';
    const eventId = id();
    await prisma.$executeRaw`INSERT INTO school_events (id, "tenantId", title, description, type, "eventDate", "endDate", "startTime", "endTime", location, "isPublished", "createdByUserId")
      VALUES (${eventId}, ${tenantId(req)}, ${title}, ${text(req.body.description) || null}, ${type}, ${eventDate}, ${dateOrNull(req.body.endDate) ?? null}, ${text(req.body.startTime) || null}, ${text(req.body.endTime) || null}, ${text(req.body.location) || null}, ${req.body.isPublished !== false}, ${req.user.id})`;
    res.status(201).json({ id: eventId });
  } catch (error) { fail(res, error, 'Could not save the event.'); }
});

router.patch('/calendar/events/:id', requireSchoolFeature('school.academics'), requireAnyPermission(['canEditSchoolAcademics', 'canManageSchoolAcademics']), async (req, res) => {
  try {
    const type = CAL_EVENT_TYPES.includes(text(req.body.type)) ? text(req.body.type) : null;
    const updated = await prisma.$executeRaw`UPDATE school_events SET
      title = COALESCE(${text(req.body.title) || null}, title),
      description = COALESCE(${text(req.body.description) || null}, description),
      type = COALESCE(${type}, type),
      "eventDate" = COALESCE(${dateOrNull(req.body.eventDate) ?? null}, "eventDate"),
      "endDate" = COALESCE(${dateOrNull(req.body.endDate) ?? null}, "endDate"),
      "startTime" = COALESCE(${text(req.body.startTime) || null}, "startTime"),
      "endTime" = COALESCE(${text(req.body.endTime) || null}, "endTime"),
      location = COALESCE(${text(req.body.location) || null}, location),
      "isPublished" = COALESCE(${typeof req.body.isPublished === 'boolean' ? req.body.isPublished : null}, "isPublished"),
      "updatedAt" = NOW()
      WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!updated) return res.status(404).json({ error: 'Event not found.' });
    res.json({ message: 'Event updated.' });
  } catch (error) { fail(res, error, 'Could not update the event.'); }
});

router.delete('/calendar/events/:id', requireSchoolFeature('school.academics'), requireAnyPermission(['canDeleteSchoolAcademics', 'canManageSchoolAcademics']), async (req, res) => {
  try {
    await prisma.$executeRaw`DELETE FROM school_events WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    res.json({ message: 'Event deleted.' });
  } catch (error) { fail(res, error, 'Could not delete the event.'); }
});

// ---------------------------------------------------------------- parent messages inbox (staff)
const staffThreadOr404 = async (req, res) => {
  const [thread] = await prisma.$queryRaw`SELECT t.*, g.name AS "guardianName", g.email AS "guardianEmail", st."firstName" || ' ' || st."lastName" AS "studentName" FROM school_parent_threads t JOIN school_guardians g ON g.id = t."guardianId" LEFT JOIN school_students st ON st.id = t."studentId" WHERE t.id = ${req.params.id} AND t."tenantId" = ${tenantId(req)}`;
  if (!thread) { res.status(404).json({ error: 'Thread not found.' }); return null; }
  return thread;
};

router.get('/messages/threads', requireSchoolFeature('school.messages'), requireAnyPermission(['canViewSchoolParentMessages', 'canCreateSchoolParentMessages']), async (req, res) => {
  try {
    const threads = await prisma.$queryRaw`SELECT t.*, g.name AS "guardianName", g.email AS "guardianEmail", g.phone AS "guardianPhone", st."firstName" || ' ' || st."lastName" AS "studentName",
        (SELECT m.body FROM school_parent_messages m WHERE m."threadId" = t.id ORDER BY m."createdAt" DESC LIMIT 1) AS "lastMessage",
        (SELECT m."createdAt" FROM school_parent_messages m WHERE m."threadId" = t.id ORDER BY m."createdAt" DESC LIMIT 1) AS "lastMessageAt"
      FROM school_parent_threads t JOIN school_guardians g ON g.id = t."guardianId" LEFT JOIN school_students st ON st.id = t."studentId"
      WHERE t."tenantId" = ${tenantId(req)} ORDER BY t."lastMessageAt" DESC NULLS LAST, t."createdAt" DESC LIMIT 300`;
    res.json({ threads });
  } catch (error) { fail(res, error, 'Could not load parent messages.'); }
});

router.get('/messages/threads/:id/messages', requireSchoolFeature('school.messages'), requireAnyPermission(['canViewSchoolParentMessages', 'canCreateSchoolParentMessages']), async (req, res) => {
  try {
    const thread = await staffThreadOr404(req, res);
    if (!thread) return;
    const messages = await prisma.$queryRaw`SELECT id, "senderType", "senderName", body, "createdAt", "readAt" FROM school_parent_messages WHERE "threadId" = ${thread.id} ORDER BY "createdAt" ASC LIMIT 500`;
    await prisma.$executeRaw`UPDATE school_parent_threads SET "staffUnreadCount" = 0, "updatedAt" = NOW() WHERE id = ${thread.id}`;
    await prisma.$executeRaw`UPDATE school_parent_messages SET "readAt" = NOW() WHERE "threadId" = ${thread.id} AND "senderType" = 'parent' AND "readAt" IS NULL`;
    res.json({ thread, messages });
  } catch (error) { fail(res, error, 'Could not load messages.'); }
});

router.post('/messages/threads/:id/messages', requireSchoolFeature('school.messages'), requireAnyPermission(['canCreateSchoolParentMessages']), async (req, res) => {
  try {
    const body = text(req.body.body);
    if (!body) return res.status(400).json({ error: 'Message text is required.' });
    const thread = await staffThreadOr404(req, res);
    if (!thread) return;
    const senderName = [req.user.fname, req.user.lname].map(text).filter(Boolean).join(' ') || req.user.email || 'School staff';
    const messageId = id();
    await prisma.$executeRaw`INSERT INTO school_parent_messages (id, "tenantId", "threadId", "senderType", "senderId", "senderName", body) VALUES (${messageId}, ${tenantId(req)}, ${thread.id}, 'staff', ${req.user.id}, ${senderName}, ${body})`;
    await prisma.$executeRaw`UPDATE school_parent_threads SET "parentUnreadCount" = "parentUnreadCount" + 1, "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${thread.id}`;
    res.status(201).json({ id: messageId });
  } catch (error) { fail(res, error, 'Could not send the reply.'); }
});

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export default router;
