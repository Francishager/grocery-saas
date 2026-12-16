import prisma from '../db.js';

// Education Institute (school) module: academic structure, students & guardians,
// attendance registers, assessments & grades, fee management, and guardian
// notifications. Raw-SQL additive schema — mirrors the clinic/pharmacy pattern.

const permissions = [
  'canViewSchool', 'canViewSchoolStudents', 'canCreateSchoolStudents', 'canEditSchoolStudents', 'canManageSchoolStudents',
  'canViewSchoolAcademics', 'canManageSchoolAcademics',
  'canViewSchoolAttendance', 'canManageSchoolAttendance',
  'canViewSchoolAssessments', 'canManageSchoolAssessments',
  'canViewSchoolFees', 'canManageSchoolFees',
  'canViewSchoolReports',
];

try {
  for (const permission of permissions) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${permission}" BOOLEAN NOT NULL DEFAULT FALSE`);
  }

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_academic_years (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, "startDate" DATE NOT NULL, "endDate" DATE NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT FALSE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_terms (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "academicYearId" TEXT NOT NULL REFERENCES school_academic_years(id) ON DELETE CASCADE,
    name TEXT NOT NULL, sequence INTEGER NOT NULL DEFAULT 1,
    "startDate" DATE NOT NULL, "endDate" DATE NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT FALSE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_classes (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "academicYearId" TEXT NOT NULL REFERENCES school_academic_years(id) ON DELETE CASCADE,
    name TEXT NOT NULL, "gradeLevel" TEXT, "section" TEXT, "stream" TEXT,
    capacity INTEGER, "classTeacherName" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_subjects (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, code TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_class_subjects (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "classId" TEXT NOT NULL REFERENCES school_classes(id) ON DELETE CASCADE,
    "subjectId" TEXT NOT NULL REFERENCES school_subjects(id) ON DELETE CASCADE,
    "teacherName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_class_subject_key UNIQUE ("classId", "subjectId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_students (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "admissionNo" TEXT NOT NULL, "firstName" TEXT NOT NULL, "lastName" TEXT NOT NULL,
    gender TEXT, "dateOfBirth" DATE, "nationalId" TEXT,
    "classId" TEXT REFERENCES school_classes(id) ON DELETE SET NULL,
    "enrollmentDate" DATE, status TEXT NOT NULL DEFAULT 'active',
    "studentEmail" TEXT, address TEXT, "customerId" TEXT REFERENCES customers(id) ON DELETE SET NULL,
    "photoUrl" TEXT, notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_student_admission_key UNIQUE ("tenantId", "admissionNo")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_guardians (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, relationship TEXT, phone TEXT, email TEXT,
    "receivesSms" BOOLEAN NOT NULL DEFAULT TRUE, "receivesEmail" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_student_guardians (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "guardianId" TEXT NOT NULL REFERENCES school_guardians(id) ON DELETE CASCADE,
    "isPrimary" BOOLEAN NOT NULL DEFAULT FALSE, "canPayFees" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_student_guardian_key UNIQUE ("studentId", "guardianId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_attendance (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "classId" TEXT NOT NULL REFERENCES school_classes(id) ON DELETE CASCADE,
    "sessionDate" DATE NOT NULL, "termId" TEXT REFERENCES school_terms(id) ON DELETE SET NULL,
    status TEXT NOT NULL, note TEXT, "markedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_attendance_day_key UNIQUE ("studentId", "sessionDate"),
    CONSTRAINT school_attendance_status_check CHECK (status IN ('present', 'absent', 'late', 'excused'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_assessments (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "classId" TEXT NOT NULL REFERENCES school_classes(id) ON DELETE CASCADE,
    "subjectId" TEXT REFERENCES school_subjects(id) ON DELETE SET NULL,
    "termId" TEXT REFERENCES school_terms(id) ON DELETE SET NULL,
    name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'exam',
    "maxScore" NUMERIC(10,2) NOT NULL DEFAULT 100, "date" DATE,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_assessment_type_check CHECK (type IN ('exam', 'quiz', 'assignment', 'project', 'test'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_grades (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "assessmentId" TEXT NOT NULL REFERENCES school_assessments(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    score NUMERIC(10,2), grade TEXT, remark TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_grade_key UNIQUE ("assessmentId", "studentId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_fee_items (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "classId" TEXT REFERENCES school_classes(id) ON DELETE CASCADE,
    "termId" TEXT REFERENCES school_terms(id) ON DELETE CASCADE,
    name TEXT NOT NULL, amount NUMERIC(18,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_fees (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "termId" TEXT REFERENCES school_terms(id) ON DELETE SET NULL,
    "feeItemId" TEXT REFERENCES school_fee_items(id) ON DELETE SET NULL,
    description TEXT NOT NULL, amount NUMERIC(18,2) NOT NULL,
    "paidAmount" NUMERIC(18,2) NOT NULL DEFAULT 0,
    "dueDate" DATE, status TEXT NOT NULL DEFAULT 'pending',
    "waivedReason" TEXT, "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_fee_status_check CHECK (status IN ('pending', 'partial', 'paid', 'waived'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_fee_payments (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "feeId" TEXT NOT NULL REFERENCES school_fees(id) ON DELETE CASCADE,
    amount NUMERIC(18,2) NOT NULL, method TEXT, reference TEXT, note TEXT,
    "cashAccountId" TEXT,
    "receivedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_notifications (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    type TEXT NOT NULL, "studentId" TEXT REFERENCES school_students(id) ON DELETE SET NULL,
    "guardianId" TEXT REFERENCES school_guardians(id) ON DELETE SET NULL,
    channel TEXT NOT NULL DEFAULT 'email', recipient TEXT NOT NULL,
    subject TEXT, status TEXT NOT NULL DEFAULT 'queued', "sentAt" TIMESTAMP(3),
    "error" TEXT, "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  await prisma.$executeRawUnsafe(`ALTER TABLE school_classes ADD COLUMN IF NOT EXISTS "stream" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_classes ADD COLUMN IF NOT EXISTS "classTeacherEmployeeId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_class_subjects ADD COLUMN IF NOT EXISTS "teacherEmployeeId" TEXT`);

  // Admission wizard: structured names, prior-school background and entrance scores
  await prisma.$executeRawUnsafe(`ALTER TABLE school_students ADD COLUMN IF NOT EXISTS "middleName" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_students ADD COLUMN IF NOT EXISTS "previousSchool" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_students ADD COLUMN IF NOT EXISTS "entranceScores" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_students ADD COLUMN IF NOT EXISTS "backgroundInfo" TEXT`);
  // Guardian identity documents & portal photo
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "nationalId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "photoUrl" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_fee_payments ADD COLUMN IF NOT EXISTS "cashAccountId" TEXT`);

  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_students_tenant_class_idx ON school_students("tenantId", "classId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_students_tenant_name_idx ON school_students("tenantId", "lastName", "firstName")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_attendance_class_date_idx ON school_attendance("tenantId", "classId", "sessionDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_attendance_student_idx ON school_attendance("tenantId", "studentId", "sessionDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_grades_assessment_idx ON school_grades("tenantId", "assessmentId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_fees_student_status_idx ON school_fees("tenantId", "studentId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_fees_tenant_status_idx ON school_fees("tenantId", status, "dueDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_notifications_tenant_idx ON school_notifications("tenantId", type, "createdAt" DESC)');

  await prisma.feature.upsert({
    where: { name: 'education_management' },
    create: { name: 'education_management', displayName: 'Education Institute', description: 'Schools and colleges: students, guardians, attendance, assessments, fees and guardian notifications.', category: 'module', module: 'education_management', isActive: true },
    update: { displayName: 'Education Institute', description: 'Schools and colleges: students, guardians, attendance, assessments, fees and guardian notifications.', category: 'module', module: 'education_management', isActive: true },
  });
  for (const sub of [
    { name: 'school.students', displayName: 'Students & Guardians' },
    { name: 'school.attendance', displayName: 'Attendance Registers' },
    { name: 'school.academics', displayName: 'Academic Structure' },
    { name: 'school.assessments', displayName: 'Assessments & Grades' },
    { name: 'school.fees', displayName: 'School Fees' },
    { name: 'school.notifications', displayName: 'Guardian Notifications' },
  ]) {
    await prisma.feature.upsert({
      where: { name: sub.name },
      create: { ...sub, description: `${sub.displayName} for education institutes.`, category: 'module', module: 'education_management', isActive: true },
      update: { ...sub, description: `${sub.displayName} for education institutes.`, category: 'module', module: 'education_management', isActive: true },
    });
  }
  console.log('Education Institute schema, permissions and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare Education Institute schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
