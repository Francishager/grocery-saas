import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import PDFDocument from 'pdfkit';
import { Prisma } from '@prisma/client';
import prisma from '../src/db.js';
import { sendMail } from '../mailer.js';
import { authenticateToken, requireAnyPermission, requirePermission, requireTenant } from '../middleware/auth.js';
import { requireTransactionQuota } from '../middleware/transactionQuota.js';
import { requireFeature } from '../middleware/featureCheck.js';
import { safeCloudinaryId, uploadBufferToCloudinary } from '../src/utils/cloudinaryUpload.js';
import { getReceivablesAccountingConfig, postReceivablesJournal } from '../src/services/receivablesAccountingService.js';
import { ensurePropertyCashLedgerAccount } from '../src/services/propertyAccountingService.js';
import { syncLinkedTransactionAccountBalance } from '../src/utils/accountingSync.js';

const router = Router();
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

router.use(authenticateToken, requireTenant, requireFeature('education_management'));

// ---------------------------------------------------------------- image uploads (student/guardian photos)
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.post('/uploads/image', requirePermission('canCreateSchoolStudents'), imageUpload.single('file'), async (req, res) => {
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
    const [students, classes, attendance, fees] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM school_students WHERE "tenantId" = ${tenant} AND status = 'active'`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM school_classes c WHERE c."tenantId" = ${tenant} AND c."isActive" AND EXISTS (SELECT 1 FROM school_academic_years y WHERE y.id = c."academicYearId" AND y."isCurrent")`,
      prisma.$queryRaw`SELECT COUNT(*)::int AS marked, COUNT(*) FILTER (WHERE status = 'present')::int AS present, COUNT(*) FILTER (WHERE status = 'absent')::int AS absent FROM school_attendance WHERE "tenantId" = ${tenant} AND "sessionDate" = CURRENT_DATE`,
      prisma.$queryRaw`SELECT COALESCE(SUM(amount - "paidAmount"), 0)::float AS outstanding, COALESCE(SUM("paidAmount"), 0)::float AS collected FROM school_fees WHERE "tenantId" = ${tenant} AND status IN ('pending', 'partial')`,
    ]);
    const att = attendance[0] || {};
    res.json({
      activeStudents: students[0]?.count || 0,
      activeClasses: classes[0]?.count || 0,
      attendanceToday: { marked: att.marked || 0, present: att.present || 0, absent: att.absent || 0 },
      fees: { outstanding: Number(fees[0]?.outstanding || 0), collected: Number(fees[0]?.collected || 0) },
    });
  } catch (error) { fail(res, error, 'Could not load school summary.'); }
});

// ---------------------------------------------------------------- reports
router.get('/reports', requireAnyPermission(['canViewSchoolReports', 'canViewSchoolFees', 'canViewSchoolAttendance', 'canViewSchoolAcademics', 'canViewSchoolAssessments']), async (req, res) => {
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
router.get('/academics', requireAnyPermission(['canViewSchoolAcademics', 'canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canDeleteSchoolAcademics', 'canViewSchoolStudents', 'canViewSchoolAttendance', 'canViewSchoolAssessments', 'canViewSchoolFees']), async (req, res) => {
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
router.get('/staff', requireAnyPermission(['canViewSchoolAcademics', 'canCreateSchoolAcademics', 'canEditSchoolAcademics', 'canViewSchoolStudents', 'canViewSchoolAttendance', 'canViewSchoolAssessments', 'canViewSchoolFees', 'canViewHR']), async (req, res) => {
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

router.post('/academic-years', requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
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

router.post('/terms', requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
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

router.post('/classes', requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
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

router.patch('/classes/:id', requireAnyPermission(['canEditSchoolAcademics']), async (req, res) => {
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

router.post('/subjects', requireAnyPermission(['canCreateSchoolAcademics']), async (req, res) => {
  const name = text(req.body.name);
  if (!name) return res.status(400).json({ error: 'Subject name is required.' });
  try {
    const subjectId = id();
    await prisma.$executeRaw`INSERT INTO school_subjects (id, "tenantId", name, code) VALUES (${subjectId}, ${tenantId(req)}, ${name}, ${text(req.body.code) || null})`;
    res.status(201).json({ id: subjectId, message: 'Subject created.' });
  } catch (error) { fail(res, error, 'Could not create subject.'); }
});

router.put('/classes/:id/subjects', requireAnyPermission(['canEditSchoolAcademics']), async (req, res) => {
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
router.get('/students', requireAnyPermission(['canViewSchoolStudents', 'canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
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

router.post('/students', requirePermission('canCreateSchoolStudents'), async (req, res) => {
  const firstName = text(req.body.firstName);
  const lastName = text(req.body.lastName);
  const admissionNo = text(req.body.admissionNo);
  if (!firstName || !lastName || !admissionNo) return res.status(400).json({ error: 'Admission number, first name and last name are required.' });
  const classId = text(req.body.classId) || null;
  if (classId) {
    const klass = await prisma.$queryRaw`SELECT id FROM school_classes WHERE id = ${classId} AND "tenantId" = ${tenantId(req)}`;
    if (!klass.length) return res.status(400).json({ error: 'Choose a class belonging to this school.' });
  }
  const fullName = parts => parts.map(text).filter(Boolean).join(' ').trim();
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
  try {
    const studentId = id();
    const tenant = tenantId(req);
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO school_students (id, "tenantId", "admissionNo", "firstName", "middleName", "lastName", gender, "dateOfBirth", "nationalId", "classId", "enrollmentDate", "studentEmail", address, "previousSchool", "entranceScores", "backgroundInfo", "photoUrl", notes)
        VALUES (${studentId}, ${tenant}, ${admissionNo}, ${firstName}, ${text(req.body.middleName) || null}, ${lastName}, ${text(req.body.gender) || null}, ${dateOrNull(req.body.dateOfBirth) ?? null}, ${text(req.body.nationalId) || null}, ${classId}, ${dateOrNull(req.body.enrollmentDate) ?? null}, ${text(req.body.studentEmail) || null}, ${text(req.body.address) || null}, ${text(req.body.previousSchool) || null}, ${entranceScores}, ${text(req.body.backgroundInfo) || null}, ${text(req.body.photoUrl) || null}, ${text(req.body.notes) || null})`;
      let primaryAssigned = false;
      for (const [index, guardian] of guardianRows.entries()) {
        const guardianName = text(guardian.name) || fullName([guardian.firstName, guardian.middleName, guardian.lastName]) || `${firstName} ${lastName} guardian`;
        const guardianId = id();
        const isPrimary = guardian.isPrimary === true || (!primaryAssigned && (index === 0 || guardianRows.length === 1));
        if (isPrimary) primaryAssigned = true;
        await tx.$executeRaw`INSERT INTO school_guardians (id, "tenantId", name, relationship, phone, email, "nationalId", "photoUrl", "receivesSms", "receivesEmail")
          VALUES (${guardianId}, ${tenant}, ${guardianName}, ${text(guardian.relationship) || 'parent'}, ${text(guardian.phone) || null}, ${text(guardian.email) || null}, ${text(guardian.nationalId) || null}, ${text(guardian.photoUrl) || null}, ${guardian.receivesSms !== false}, ${guardian.receivesEmail !== false})`;
        await tx.$executeRaw`INSERT INTO school_student_guardians (id, "tenantId", "studentId", "guardianId", "isPrimary", "canPayFees") VALUES (${id()}, ${tenant}, ${studentId}, ${guardianId}, ${isPrimary}, TRUE)`;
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
    res.status(201).json({ id: studentId, message: 'Student registered.' });
  } catch (error) { fail(res, error, 'Could not register student. The admission number may already be in use.'); }
});

router.get('/students/:id', requireAnyPermission(['canViewSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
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

router.patch('/students/:id', requirePermission('canEditSchoolStudents'), async (req, res) => {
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

router.post('/students/:id/status', requireAnyPermission(['canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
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
router.post('/students/bulk-action', requireAnyPermission(['canCreateSchoolStudents', 'canEditSchoolStudents']), async (req, res) => {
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

router.post('/students/:id/guardians', requirePermission('canEditSchoolStudents'), async (req, res) => {
  const name = text(req.body.name);
  const phone = text(req.body.phone);
  if (!name && !phone) return res.status(400).json({ error: 'Guardian name or phone is required.' });
  try {
    const student = await prisma.$queryRaw`SELECT id FROM school_students WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!student.length) return res.status(404).json({ error: 'Student not found.' });
    const guardianId = id();
    const linkId = id();
    await prisma.$transaction(async tx => {
      if (req.body.isPrimary) await tx.$executeRaw`UPDATE school_student_guardians SET "isPrimary" = FALSE WHERE "studentId" = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
      await tx.$executeRaw`INSERT INTO school_guardians (id, "tenantId", name, relationship, phone, email, "receivesSms", "receivesEmail")
        VALUES (${guardianId}, ${tenantId(req)}, ${name || 'Guardian'}, ${text(req.body.relationship) || 'guardian'}, ${phone || null}, ${text(req.body.email) || null}, ${req.body.receivesSms !== false}, ${req.body.receivesEmail !== false})`;
      await tx.$executeRaw`INSERT INTO school_student_guardians (id, "tenantId", "studentId", "guardianId", "isPrimary", "canPayFees") VALUES (${linkId}, ${tenantId(req)}, ${req.params.id}, ${guardianId}, ${Boolean(req.body.isPrimary)}, ${req.body.canPayFees !== false})`;
    });
    res.status(201).json({ id: linkId, message: 'Guardian added.' });
  } catch (error) { fail(res, error, 'Could not add guardian.'); }
});

router.delete('/students/:id/guardians/:linkId', requirePermission('canEditSchoolStudents'), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`DELETE FROM school_student_guardians WHERE id = ${req.params.linkId} AND "studentId" = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Guardian link not found.' });
    res.json({ message: 'Guardian removed.' });
  } catch (error) { fail(res, error, 'Could not remove guardian.'); }
});

// ---------------------------------------------------------------- attendance
router.get('/attendance', requireAnyPermission(['canViewSchoolAttendance', 'canCreateSchoolAttendance', 'canEditSchoolAttendance']), async (req, res) => {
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

router.post('/attendance/bulk', requireAnyPermission(['canCreateSchoolAttendance', 'canEditSchoolAttendance']), async (req, res) => {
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
    const term = await prisma.$queryRaw`SELECT id FROM school_terms WHERE "tenantId" = ${tenantId(req)} AND "isCurrent" LIMIT 1`;
    let saved = 0;
    await prisma.$transaction(async tx => {
      for (const record of records) {
        const studentId = text(record.studentId);
        const status = text(record.status);
        if (!studentIds.has(studentId) || !validStatuses.has(status)) continue;
        await tx.$executeRaw`INSERT INTO school_attendance (id, "tenantId", "studentId", "classId", "sessionDate", "termId", status, note, "markedByUserId")
          VALUES (${id()}, ${tenantId(req)}, ${studentId}, ${classId}, ${sessionDate}, ${term[0]?.id || null}, ${status}, ${text(record.note) || null}, ${req.user.id})
          ON CONFLICT ("studentId", "sessionDate") DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, "classId" = EXCLUDED."classId", "termId" = COALESCE(EXCLUDED."termId", school_attendance."termId"), "markedByUserId" = EXCLUDED."markedByUserId", "updatedAt" = NOW()`;
        saved += 1;
      }
    });
    res.json({ message: `${saved} attendance record(s) saved.`, saved });
  } catch (error) { fail(res, error, 'Could not save attendance.'); }
});

router.get('/attendance/summary', requireAnyPermission(['canViewSchoolAttendance', 'canViewSchoolReports', 'canViewSchoolAssessments']), async (req, res) => {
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
router.get('/assessments', requireAnyPermission(['canViewSchoolAssessments', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), async (req, res) => {
  try {
    const tenant = tenantId(req);
    const classId = text(req.query.classId);
    const termId = text(req.query.termId);
    const rows = await prisma.$queryRaw`SELECT a.*, c.name AS "className", s.name AS "subjectName", t.name AS "termName", t."academicYearId" AS "termYearId" FROM school_assessments a JOIN school_classes c ON c.id = a."classId" LEFT JOIN school_subjects s ON s.id = a."subjectId" LEFT JOIN school_terms t ON t.id = a."termId" WHERE a."tenantId" = ${tenant} AND (${classId || null}::text IS NULL OR a."classId" = ${classId || null}) AND (${termId || null}::text IS NULL OR a."termId" = ${termId || null}) ORDER BY a."date" DESC NULLS LAST, a."createdAt" DESC LIMIT 500`;
    res.json({ assessments: rows });
  } catch (error) { fail(res, error, 'Could not load assessments.'); }
});

router.post('/assessments', requireAnyPermission(['canCreateSchoolAssessments']), async (req, res) => {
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

router.get('/assessments/:id', requireAnyPermission(['canViewSchoolAssessments', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), async (req, res) => {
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

router.put('/assessments/:id/grades', requireAnyPermission(['canEditSchoolAssessments']), async (req, res) => {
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
router.get('/fee-items', requireAnyPermission(['canViewSchoolFees', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT f.*, c.name AS "className", t.name AS "termName" FROM school_fee_items f LEFT JOIN school_classes c ON c.id = f."classId" LEFT JOIN school_terms t ON t.id = f."termId" WHERE f."tenantId" = ${tenantId(req)} ORDER BY f.name`;
    res.json({ feeItems: rows });
  } catch (error) { fail(res, error, 'Could not load fee items.'); }
});

router.post('/fee-items', requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
  const name = text(req.body.name);
  const amount = num(req.body.amount);
  if (!name || amount === null || amount < 0) return res.status(400).json({ error: 'Fee item name and a valid amount are required.' });
  try {
    const feeItemId = id();
    await prisma.$executeRaw`INSERT INTO school_fee_items (id, "tenantId", "classId", "termId", name, amount) VALUES (${feeItemId}, ${tenantId(req)}, ${text(req.body.classId) || null}, ${text(req.body.termId) || null}, ${name}, ${amount})`;
    res.status(201).json({ id: feeItemId, message: 'Fee item created.' });
  } catch (error) { fail(res, error, 'Could not create fee item.'); }
});

router.patch('/fee-items/:id', requireAnyPermission(['canEditSchoolFees']), async (req, res) => {
  try {
    const result = await prisma.$executeRaw`UPDATE school_fee_items SET name = COALESCE(${req.body.name === undefined ? null : text(req.body.name) || null}, name), amount = COALESCE(${req.body.amount === undefined ? null : num(req.body.amount)}, amount), "isActive" = COALESCE(${req.body.isActive === undefined ? null : Boolean(req.body.isActive)}, "isActive"), "updatedAt" = NOW() WHERE id = ${req.params.id} AND "tenantId" = ${tenantId(req)}`;
    if (!result) return res.status(404).json({ error: 'Fee item not found.' });
    res.json({ message: 'Fee item updated.' });
  } catch (error) { fail(res, error, 'Could not update fee item.'); }
});

// Generate fee invoices for active students from the fee structure.
router.post('/fees/generate', requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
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

router.get('/fees', requireAnyPermission(['canViewSchoolFees', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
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

router.post('/fees', requireAnyPermission(['canCreateSchoolFees']), async (req, res) => {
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

router.post('/fees/:id/payments', requireAnyPermission(['canCreateSchoolFees']), requireTransactionQuota, async (req, res) => {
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

router.post('/fees/:id/waive', requireAnyPermission(['canEditSchoolFees']), async (req, res) => {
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

router.get('/fees/statement/:studentId', requireAnyPermission(['canViewSchoolFees', 'canViewSchoolStudents']), async (req, res) => {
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
router.get('/fees/payments/:paymentId/receipt', requireAnyPermission(['canViewSchoolFees', 'canViewSchoolStudents']), async (req, res) => {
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

router.get('/students/:id/report-card', requireAnyPermission(['canViewSchoolReports', 'canViewSchoolAssessments', 'canViewSchoolStudents']), async (req, res) => {
  try {
    res.json(await loadReportCardData(tenantId(req), req.params.id, text(req.query.termId)));
  } catch (error) { fail(res, error, 'Could not generate report card.'); }
});

router.get('/students/:id/report-card/pdf', requireAnyPermission(['canViewSchoolReports', 'canViewSchoolAssessments', 'canViewSchoolStudents']), async (req, res) => {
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
    doc.fontSize(8).fillColor('#777').text(`Generated on ${new Date().toLocaleDateString()} via JibuSales · This is a computer-generated report card.`, { align: 'center' });
    doc.end();
  } catch (error) { fail(res, error, 'Could not generate report card PDF.'); }
});

// ---------------------------------------------------------------- notifications (Africa-focused)
// Fee reminders & report-card delivery to guardians over email (SMS-ready channel field).
router.get('/notifications', requireAnyPermission(['canViewSchoolFees', 'canViewSchoolReports', 'canCreateSchoolFees', 'canEditSchoolFees', 'canDeleteSchoolFees']), async (req, res) => {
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

router.post('/notifications/fee-reminders', requireAnyPermission(['canEditSchoolFees']), requireFeature('school.notifications'), async (req, res) => {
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

router.post('/notifications/report-card', requireAnyPermission(['canEditSchoolFees', 'canCreateSchoolAssessments', 'canEditSchoolAssessments']), requireFeature('school.notifications'), async (req, res) => {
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

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export default router;
