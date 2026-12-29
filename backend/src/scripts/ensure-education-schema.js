import prisma from '../db.js';
import { invalidateFeatureCache } from '../../middleware/featureCheck.js';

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
  'canViewSchoolWellness', 'canCreateSchoolWellness', 'canEditSchoolWellness',
  'canViewSchoolTransport', 'canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport',
  'canViewSchoolPickups', 'canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups',
  'canViewSchoolParentMessages', 'canCreateSchoolParentMessages',
];

// Generic canManage* grants for the care domains were replaced by granular
// permissions — copy existing grants across, then drop the old columns.
const legacyManageGrants = [
  ['canManageSchoolWellness', ['canCreateSchoolWellness', 'canEditSchoolWellness']],
  ['canManageSchoolTransport', ['canCreateSchoolTransport', 'canEditSchoolTransport', 'canDeleteSchoolTransport']],
  ['canManageSchoolPickups', ['canCreateSchoolPickups', 'canEditSchoolPickups', 'canDeleteSchoolPickups']],
  ['canManageSchoolParentMessages', ['canCreateSchoolParentMessages']],
];

try {
  for (const permission of permissions) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${permission}" BOOLEAN NOT NULL DEFAULT FALSE`);
  }

  const existingCols = await prisma.$queryRawUnsafe(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'user_permissions'`
  );
  const colSet = new Set(existingCols.map(c => c.column_name));
  for (const [legacy, granular] of legacyManageGrants) {
    if (!colSet.has(legacy)) continue;
    const sets = granular.map(g => `"${g}" = TRUE`).join(', ');
    await prisma.$executeRawUnsafe(`UPDATE user_permissions SET ${sets} WHERE "${legacy}" = TRUE`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions DROP COLUMN "${legacy}"`);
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

  // Sick bay / school health room visits
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_medical_visits (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "visitDate" DATE NOT NULL DEFAULT CURRENT_DATE, "timeIn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "timeOut" TIMESTAMP(3), temperature NUMERIC(5,2), symptoms TEXT, diagnosis TEXT,
    treatment TEXT, status TEXT NOT NULL DEFAULT 'in_bay',
    "parentNotifiedAt" TIMESTAMP(3), "notifyParentOnDischarge" BOOLEAN NOT NULL DEFAULT TRUE,
    notes TEXT, "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_medical_visit_status_check CHECK (status IN ('in_bay', 'sent_home', 'referred', 'discharged'))
  )`);
  // School transport: vehicles, routes, stops, student assignments, trip events
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_vehicles (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, "registrationNo" TEXT, capacity INTEGER,
    "driverName" TEXT, "driverPhone" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_routes (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, "vehicleId" TEXT REFERENCES school_transport_vehicles(id) ON DELETE SET NULL,
    description TEXT, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_stops (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "routeId" TEXT NOT NULL REFERENCES school_transport_routes(id) ON DELETE CASCADE,
    name TEXT NOT NULL, landmark TEXT, "sequence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_assignments (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "routeId" TEXT NOT NULL REFERENCES school_transport_routes(id) ON DELETE CASCADE,
    "stopId" TEXT REFERENCES school_transport_stops(id) ON DELETE SET NULL,
    direction TEXT NOT NULL DEFAULT 'both', "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_transport_assignment_key UNIQUE ("studentId", "routeId", "stopId"),
    CONSTRAINT school_transport_assignment_direction_check CHECK (direction IN ('both', 'pickup', 'dropoff'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_events (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "routeId" TEXT REFERENCES school_transport_routes(id) ON DELETE SET NULL,
    "vehicleId" TEXT REFERENCES school_transport_vehicles(id) ON DELETE SET NULL,
    "eventType" TEXT NOT NULL, "eventDate" DATE NOT NULL DEFAULT CURRENT_DATE,
    "eventTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopName" TEXT, notes TEXT, "notifiedChannels" TEXT,
    "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_transport_event_type_check CHECK ("eventType" IN ('picked_up', 'dropped_off', 'no_show'))
  )`);
  // Registered drivers & conductors (with photo) — assigned to vehicles and trip events
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_transport_staff (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'driver',
    phone TEXT, email TEXT, "licenseNo" TEXT, "nationalId" TEXT,
    experience TEXT, "employeeId" TEXT,
    "photoUrl" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_transport_staff_role_check CHECK (role IN ('driver', 'conductor', 'driver_conductor'))
  )`);
  // Authorized pickup persons and gate pick-up/drop-off events
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_authorized_pickups (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    name TEXT NOT NULL, relationship TEXT, phone TEXT, "idNumber" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT FALSE, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    notes TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_pickup_events (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES school_students(id) ON DELETE CASCADE,
    "pickupPersonId" TEXT REFERENCES school_authorized_pickups(id) ON DELETE SET NULL,
    "personName" TEXT NOT NULL, relationship TEXT, phone TEXT,
    "eventType" TEXT NOT NULL, "eventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes TEXT, "authorized" BOOLEAN NOT NULL DEFAULT TRUE,
    "notifiedChannels" TEXT, "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_pickup_event_type_check CHECK ("eventType" IN ('picked_up', 'dropped_off'))
  )`);
  // School calendar events visible to parents
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_events (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT, type TEXT NOT NULL DEFAULT 'event',
    "eventDate" DATE NOT NULL, "endDate" DATE, "startTime" TEXT, "endTime" TEXT,
    location TEXT, "isPublished" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  // Parent <-> school messaging: one thread per guardian per school
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_parent_threads (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "guardianId" TEXT NOT NULL REFERENCES school_guardians(id) ON DELETE CASCADE,
    "studentId" TEXT REFERENCES school_students(id) ON DELETE SET NULL,
    subject TEXT, status TEXT NOT NULL DEFAULT 'open',
    "parentUnreadCount" INTEGER NOT NULL DEFAULT 0,
    "staffUnreadCount" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_parent_thread_key UNIQUE ("tenantId", "guardianId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS school_parent_messages (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "threadId" TEXT NOT NULL REFERENCES school_parent_threads(id) ON DELETE CASCADE,
    "senderType" TEXT NOT NULL, "senderId" TEXT NOT NULL, "senderName" TEXT,
    body TEXT NOT NULL, "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT school_parent_message_sender_check CHECK ("senderType" IN ('parent', 'staff'))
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
  // Parent portal accounts live on guardian records (email + password login)
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "passwordHash" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "portalEnabled" BOOLEAN NOT NULL DEFAULT FALSE`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "portalLastLoginAt" TIMESTAMP(3)`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_guardians ADD COLUMN IF NOT EXISTS "portalCredentialsSentAt" TIMESTAMP(3)`);
  // Gate pick-up/drop-off: driver permit, vehicle plate and accompanying staff
  await prisma.$executeRawUnsafe(`ALTER TABLE school_authorized_pickups ADD COLUMN IF NOT EXISTS "permitNumber" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_authorized_pickups ADD COLUMN IF NOT EXISTS "vehiclePlate" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_authorized_pickups ADD COLUMN IF NOT EXISTS "vehicleType" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_pickup_events ADD COLUMN IF NOT EXISTS "permitNumber" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_pickup_events ADD COLUMN IF NOT EXISTS "vehiclePlate" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_pickup_events ADD COLUMN IF NOT EXISTS "vehicleType" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_pickup_events ADD COLUMN IF NOT EXISTS "staffName" TEXT`);
  // Driver/conductor registry links
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_vehicles ADD COLUMN IF NOT EXISTS "driverId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_vehicles ADD COLUMN IF NOT EXISTS "conductorId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_vehicles ADD COLUMN IF NOT EXISTS "vehicleType" TEXT NOT NULL DEFAULT 'other'`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_events ADD COLUMN IF NOT EXISTS "driverId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_events ADD COLUMN IF NOT EXISTS "conductorId" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_staff ADD COLUMN IF NOT EXISTS "experience" TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE school_transport_staff ADD COLUMN IF NOT EXISTS "employeeId" TEXT`);

  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_students_tenant_class_idx ON school_students("tenantId", "classId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_students_tenant_name_idx ON school_students("tenantId", "lastName", "firstName")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_attendance_class_date_idx ON school_attendance("tenantId", "classId", "sessionDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_attendance_student_idx ON school_attendance("tenantId", "studentId", "sessionDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_grades_assessment_idx ON school_grades("tenantId", "assessmentId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_fees_student_status_idx ON school_fees("tenantId", "studentId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_fees_tenant_status_idx ON school_fees("tenantId", status, "dueDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_notifications_tenant_idx ON school_notifications("tenantId", type, "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_medical_visits_student_idx ON school_medical_visits("tenantId", "studentId", "visitDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_medical_visits_active_idx ON school_medical_visits("tenantId", status) WHERE status = \'in_bay\'');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_transport_assignments_student_idx ON school_transport_assignments("tenantId", "studentId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_transport_events_student_idx ON school_transport_events("tenantId", "studentId", "eventDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_pickup_events_student_idx ON school_pickup_events("tenantId", "studentId", "eventAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_authorized_pickups_student_idx ON school_authorized_pickups("tenantId", "studentId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_guardians_tenant_email_idx ON school_guardians("tenantId", lower(email))');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_events_tenant_date_idx ON school_events("tenantId", "eventDate")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_parent_threads_tenant_idx ON school_parent_threads("tenantId", "lastMessageAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS school_parent_messages_thread_idx ON school_parent_messages("threadId", "createdAt")');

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
    { name: 'school.wellness', displayName: 'Sick Bay & School Health' },
    { name: 'school.transport', displayName: 'School Transport' },
    { name: 'school.pickups', displayName: 'Pick-up & Drop-off' },
    { name: 'school.messages', displayName: 'Parent Messaging' },
  ]) {
    await prisma.feature.upsert({
      where: { name: sub.name },
      create: { ...sub, description: `${sub.displayName} for education institutes.`, category: 'module', module: 'education_management', isActive: true },
      update: { ...sub, description: `${sub.displayName} for education institutes.`, category: 'module', module: 'education_management', isActive: true },
    });
  }
  // Grandfather existing plans/tenants: wherever education_management is
  // already enabled, enable every school.* sub-area so nothing breaks now
  // that routes enforce per-area feature flags. Admins can then disable
  // individual areas per plan or per tenant.
  const schoolSubNames = [
    'school.students', 'school.attendance', 'school.academics', 'school.assessments',
    'school.fees', 'school.notifications', 'school.wellness', 'school.transport',
    'school.pickups', 'school.messages',
  ];
  const eduFeature = await prisma.feature.findUnique({ where: { name: 'education_management' } });
  const subFeatures = await prisma.feature.findMany({ where: { name: { in: schoolSubNames } } });
  if (eduFeature && subFeatures.length) {
    const affectedTenantIds = new Set();
    const enabledEduPlans = await prisma.planFeature.findMany({
      where: { featureId: eduFeature.id, enabled: true }, select: { planId: true },
    });
    for (const pf of enabledEduPlans) {
      for (const f of subFeatures) {
        await prisma.planFeature.upsert({
          where: { planId_featureId: { planId: pf.planId, featureId: f.id } },
          update: { enabled: true },
          create: { planId: pf.planId, featureId: f.id, enabled: true },
        });
      }
      const planTenants = await prisma.tenant.findMany({ where: { planId: pf.planId }, select: { id: true } });
      planTenants.forEach(t => affectedTenantIds.add(t.id));
    }
    const enabledEduTenants = await prisma.tenantFeature.findMany({
      where: { featureId: eduFeature.id, enabled: true }, select: { tenantId: true },
    });
    for (const tf of enabledEduTenants) {
      affectedTenantIds.add(tf.tenantId);
      for (const f of subFeatures) {
        await prisma.tenantFeature.upsert({
          where: { tenantId_featureId: { tenantId: tf.tenantId, featureId: f.id } },
          update: { enabled: true },
          create: { tenantId: tf.tenantId, featureId: f.id, enabled: true },
        });
      }
    }
    affectedTenantIds.forEach(id => invalidateFeatureCache(id));
    if (affectedTenantIds.size) console.log(`Enabled ${subFeatures.length} school sub-features for ${affectedTenantIds.size} tenant(s) via education_management.`);
  }
  console.log('Education Institute schema, permissions and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare Education Institute schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
