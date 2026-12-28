import prisma from '../db.js';

const permissions = [
  'canViewClinic', 'canViewClinicPatients', 'canViewClinicAppointments', 'canViewClinicEncounters', 'canViewClinicPrescriptions',
  'canCreateClinicPatients', 'canEditClinicPatients', 'canCreateClinicAppointments', 'canEditClinicAppointments', 'canCreateClinicEncounters', 'canEditClinicEncounters', 'canCreateClinicPrescriptions',
  'canManageClinicPatients', 'canManageClinicAppointments', 'canManageClinicEncounters', 'canManageClinicPrescriptions', 'canViewClinicReports',
  'canViewPharmacy', 'canViewPharmacyCatalogue', 'canViewPharmacyBatches', 'canViewPharmacyPrescriptions', 'canViewPharmacyDispenses',
  'canCreatePharmacyCatalogue', 'canEditPharmacyCatalogue', 'canCreatePharmacyBatches',
  'canManagePharmacyCatalogue', 'canManagePharmacyBatches', 'canDispensePharmacyPrescriptions', 'canViewPharmacyReports',
  'canViewWards', 'canCreateWards', 'canEditWards',
  'canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions',
  'canViewLabCatalog', 'canManageLabCatalog', 'canResultLabOrders',
  'canViewInsuranceClaims', 'canCreateInsuranceClaims', 'canEditInsuranceClaims',
  'canManageClinicalSafety', 'canViewHospitalReports',
  'canViewHospitalBilling', 'canCreateHospitalBilling', 'canEditHospitalBilling',
  'canViewReportHospitalSummary', 'canViewReportBedOccupancyByWard', 'canViewReportAdmissionsRegister', 'canViewReportWardMovements',
  'canViewReportLabOrdersByStatus', 'canViewReportLabTopTests', 'canViewReportLabCriticalResults',
  'canViewReportClaimsByStatus', 'canViewReportClaimsByInsurer', 'canViewReportAllergiesBySeverity', 'canViewReportTopClinicalProblems',
];

const retiredPermissions = ['canManageHospitalBilling'];

try {
  for (const permission of permissions) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${permission}" BOOLEAN NOT NULL DEFAULT FALSE`);
  }
  for (const permission of retiredPermissions) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions DROP COLUMN IF EXISTS "${permission}"`);
  }

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_patient_profiles (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    "medicalRecordNo" TEXT NOT NULL, "dateOfBirth" DATE, gender TEXT, "bloodGroup" TEXT,
    allergies TEXT, "emergencyContact" TEXT, "emergencyPhone" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT clinic_patient_tenant_record_key UNIQUE ("tenantId", "medicalRecordNo"),
    CONSTRAINT clinic_patient_customer_key UNIQUE ("customerId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_appointments (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL, "providerName" TEXT, "startsAt" TIMESTAMP(3) NOT NULL,
    reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled', notes TEXT, "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_encounters (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "appointmentId" TEXT REFERENCES clinic_appointments(id) ON DELETE SET NULL,
    "clinicianName" TEXT, "chiefComplaint" TEXT NOT NULL, assessment TEXT, diagnosis TEXT, "treatmentPlan" TEXT,
    notes TEXT, "createdByUserId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_prescriptions (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "encounterId" TEXT REFERENCES clinic_encounters(id) ON DELETE SET NULL,
    reference TEXT NOT NULL, "prescriberName" TEXT, status TEXT NOT NULL DEFAULT 'open', notes TEXT,
    "createdByUserId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT clinic_prescription_tenant_reference_key UNIQUE ("tenantId", reference)
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_prescription_items (
    id TEXT PRIMARY KEY, "prescriptionId" TEXT NOT NULL REFERENCES clinic_prescriptions(id) ON DELETE CASCADE,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT, quantity NUMERIC(18,6) NOT NULL,
    dosage TEXT, frequency TEXT, "durationDays" INTEGER, instructions TEXT
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pharmacy_batches (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL, "batchNumber" TEXT NOT NULL,
    "expiryDate" DATE, "quantityReceived" NUMERIC(18,6) NOT NULL, "quantityRemaining" NUMERIC(18,6) NOT NULL,
    "unitCost" NUMERIC(18,6), status TEXT NOT NULL DEFAULT 'active', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pharmacy_batch_scope_key UNIQUE ("tenantId", "productId", "branchId", "batchNumber")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pharmacy_catalogue (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    "activeIngredient" TEXT, strength TEXT, "dosageForm" TEXT, manufacturer TEXT,
    "prescriptionRequired" BOOLEAN NOT NULL DEFAULT TRUE, "controlledClass" TEXT, notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pharmacy_catalogue_tenant_product_key UNIQUE ("tenantId", "productId")
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS pharmacy_batches_expiry_idx ON pharmacy_batches("tenantId", "expiryDate", status)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pharmacy_dispenses (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "prescriptionId" TEXT NOT NULL REFERENCES clinic_prescriptions(id) ON DELETE RESTRICT,
    "saleId" TEXT REFERENCES sales(id) ON DELETE RESTRICT,
    "saleRecordId" TEXT REFERENCES sale_records(id) ON DELETE RESTRICT,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "dispensedByUserId" TEXT NOT NULL, "dispensedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pharmacy_dispense_prescription_key UNIQUE ("prescriptionId")
  )`);
  await prisma.$executeRawUnsafe('ALTER TABLE pharmacy_dispenses ALTER COLUMN "saleId" DROP NOT NULL');
  await prisma.$executeRawUnsafe('ALTER TABLE pharmacy_dispenses ADD COLUMN IF NOT EXISTS "saleRecordId" TEXT REFERENCES sale_records(id) ON DELETE RESTRICT');
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS pharmacy_dispense_pos_sale_key ON pharmacy_dispenses("saleId")');
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS pharmacy_dispense_credit_sale_key ON pharmacy_dispenses("saleRecordId")');
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pharmacy_dispense_lines (
    id TEXT PRIMARY KEY, "dispenseId" TEXT NOT NULL REFERENCES pharmacy_dispenses(id) ON DELETE CASCADE,
    "batchId" TEXT NOT NULL REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT, quantity NUMERIC(18,6) NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_prescription_fulfillments (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "prescriptionId" TEXT NOT NULL REFERENCES clinic_prescriptions(id) ON DELETE CASCADE,
    "prescriptionItemId" TEXT NOT NULL REFERENCES clinic_prescription_items(id) ON DELETE RESTRICT,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    "quantityDispensed" NUMERIC(18,6) NOT NULL DEFAULT 0, outcome TEXT NOT NULL,
    reason TEXT, "saleId" TEXT REFERENCES sales(id) ON DELETE RESTRICT,
    "saleRecordId" TEXT REFERENCES sale_records(id) ON DELETE RESTRICT,
    "batchId" TEXT REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
    "dispensedByUserId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT clinic_prescription_fulfillment_outcome_check CHECK (outcome IN ('dispensed', 'not_available', 'patient_declined', 'other')),
    CONSTRAINT clinic_prescription_fulfillment_sale_check CHECK ("quantityDispensed" = 0 OR ("saleId" IS NOT NULL AND "saleRecordId" IS NULL) OR ("saleId" IS NULL AND "saleRecordId" IS NOT NULL))
  )`);
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_prescription_fulfillments ADD COLUMN IF NOT EXISTS "productId" TEXT REFERENCES products(id) ON DELETE RESTRICT');
  await prisma.$executeRawUnsafe('UPDATE clinic_prescription_fulfillments f SET "productId" = i."productId" FROM clinic_prescription_items i WHERE f."prescriptionItemId" = i.id AND f."productId" IS NULL');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_prescription_fulfillments ALTER COLUMN "productId" SET NOT NULL');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_prescription_fulfillment_item_idx ON clinic_prescription_fulfillments("tenantId", "prescriptionItemId", "createdAt")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_prescription_fulfillment_rx_idx ON clinic_prescription_fulfillments("tenantId", "prescriptionId", "createdAt" DESC)');
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pharmacy_sale_batch_allocations (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "saleId" TEXT REFERENCES sales(id) ON DELETE CASCADE,
    "saleRecordId" TEXT REFERENCES sale_records(id) ON DELETE CASCADE,
    "batchId" TEXT NOT NULL REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(18,6) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS pharmacy_sale_batch_sale_idx ON pharmacy_sale_batch_allocations("saleId", "saleRecordId", "productId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_appointments_tenant_starts_idx ON clinic_appointments("tenantId", "startsAt", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_encounters_patient_idx ON clinic_encounters("tenantId", "customerId", "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_prescriptions_status_idx ON clinic_prescriptions("tenantId", status, "createdAt" DESC)');

  // Patient insurance & longitudinal clinical data
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_patient_profiles ADD COLUMN IF NOT EXISTS "nationalId" TEXT');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_patient_profiles ADD COLUMN IF NOT EXISTS "insuranceProvider" TEXT');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_patient_profiles ADD COLUMN IF NOT EXISTS "insuranceNumber" TEXT');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_patient_profiles ADD COLUMN IF NOT EXISTS "chronicConditions" TEXT');

  // Structured vitals & follow-up scheduling on encounters
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "bpSystolic" INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "bpDiastolic" INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS temperature NUMERIC(5,2)');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS pulse INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "respiratoryRate" INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS spo2 INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "weightKg" NUMERIC(6,2)');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "heightCm" NUMERIC(6,2)');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "followUpDate" DATE');
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_encounters ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP');

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_lab_orders (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "encounterId" TEXT REFERENCES clinic_encounters(id) ON DELETE SET NULL,
    "testName" TEXT NOT NULL, category TEXT, status TEXT NOT NULL DEFAULT 'ordered',
    result TEXT, notes TEXT, "orderedByUserId" TEXT, "resultedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT clinic_lab_order_status_check CHECK (status IN ('ordered', 'sample_collected', 'resulted', 'cancelled'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_immunizations (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    vaccine TEXT NOT NULL, dose TEXT, "givenAt" DATE NOT NULL, "nextDueDate" DATE,
    "batchNumber" TEXT, "administeredBy" TEXT, notes TEXT,
    "createdByUserId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_lab_orders_tenant_idx ON clinic_lab_orders("tenantId", status, "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_lab_orders_patient_idx ON clinic_lab_orders("tenantId", "customerId", "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_immunizations_patient_idx ON clinic_immunizations("tenantId", "customerId", "givenAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinic_immunizations_due_idx ON clinic_immunizations("tenantId", "nextDueDate")');

  // ---------------------------------------------------------------- inpatient wards
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_wards (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
    name TEXT NOT NULL, "wardType" TEXT, description TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hospital_ward_tenant_name_key UNIQUE ("tenantId", name)
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_beds (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "wardId" TEXT NOT NULL REFERENCES hospital_wards(id) ON DELETE CASCADE,
    label TEXT NOT NULL, "bedType" TEXT,
    status TEXT NOT NULL DEFAULT 'available', notes TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hospital_bed_scope_label_key UNIQUE ("tenantId", "wardId", label),
    CONSTRAINT hospital_bed_status_check CHECK (status IN ('available', 'occupied', 'maintenance', 'reserved'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_admissions (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "encounterId" TEXT REFERENCES clinic_encounters(id) ON DELETE SET NULL,
    "wardId" TEXT NOT NULL REFERENCES hospital_wards(id) ON DELETE RESTRICT,
    "bedId" TEXT NOT NULL REFERENCES hospital_beds(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'admitted',
    "admittedByUserId" TEXT, "admittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dischargedAt" TIMESTAMP(3), "consultantName" TEXT, "diagnosis" TEXT, notes TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hospital_admission_status_check CHECK (status IN ('admitted', 'transferred', 'discharged'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_admission_events (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "admissionId" TEXT NOT NULL REFERENCES hospital_admissions(id) ON DELETE CASCADE,
    event TEXT NOT NULL, "fromWardId" TEXT, "toWardId" TEXT, "fromBedId" TEXT, "toBedId" TEXT,
    note TEXT, "userId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_beds_ward_idx ON hospital_beds("tenantId", "wardId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_admissions_patient_idx ON hospital_admissions("tenantId", "customerId", "admittedAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_admissions_status_idx ON hospital_admissions("tenantId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_admission_events_idx ON hospital_admission_events("tenantId", "admissionId", "createdAt")');
  await prisma.$executeRawUnsafe('ALTER TABLE hospital_wards ADD COLUMN IF NOT EXISTS "dayRate" NUMERIC(12,2)');

  // ------------------------------------------------------- structured laboratory workflow
  await prisma.$executeRawUnsafe('ALTER TABLE clinic_lab_orders ADD COLUMN IF NOT EXISTS "catalogId" TEXT');
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS lab_test_catalog (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code TEXT NOT NULL, name TEXT NOT NULL, category TEXT, "specimenType" TEXT, method TEXT,
    unit TEXT, "referenceLow" NUMERIC(14,4), "referenceHigh" NUMERIC(14,4),
    "criticalLow" NUMERIC(14,4), "criticalHigh" NUMERIC(14,4),
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    price NUMERIC(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT lab_test_catalog_tenant_code_key UNIQUE ("tenantId", code)
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS lab_results (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "labOrderId" TEXT NOT NULL REFERENCES clinic_lab_orders(id) ON DELETE CASCADE,
    component TEXT NOT NULL, "valueNumeric" NUMERIC(18,6), "valueText" TEXT, unit TEXT,
    flag TEXT NOT NULL DEFAULT 'normal',
    "resultedByUserId" TEXT, "resultedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT lab_result_flag_check CHECK (flag IN ('normal', 'low', 'high', 'critical_low', 'critical_high'))
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS lab_results_order_idx ON lab_results("tenantId", "labOrderId")');
  await prisma.$executeRawUnsafe('ALTER TABLE lab_test_catalog ADD COLUMN IF NOT EXISTS price NUMERIC(12,2)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS lab_test_catalog_idx ON lab_test_catalog("tenantId", "isActive", name)');

  // ------------------------------------------------------------------ insurance claims
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS insurance_claims (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "encounterId" TEXT REFERENCES clinic_encounters(id) ON DELETE SET NULL,
    "claimNo" TEXT NOT NULL, "insurerName" TEXT NOT NULL, "policyNumber" TEXT,
    "memberNumber" TEXT, amount NUMERIC(18,2) NOT NULL DEFAULT 0, currency TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    "submittedAt" TIMESTAMP(3), "respondedAt" TIMESTAMP(3), notes TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT insurance_claim_tenant_no_key UNIQUE ("tenantId", "claimNo"),
    CONSTRAINT insurance_claim_status_check CHECK (status IN ('draft', 'submitted', 'approved', 'partially_paid', 'paid', 'rejected', 'appealed'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS insurance_claim_items (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "claimId" TEXT NOT NULL REFERENCES insurance_claims(id) ON DELETE CASCADE,
    description TEXT NOT NULL, quantity NUMERIC(18,4) NOT NULL DEFAULT 1,
    "unitPrice" NUMERIC(18,2) NOT NULL DEFAULT 0, total NUMERIC(18,2) NOT NULL DEFAULT 0
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS insurance_claim_events (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "claimId" TEXT NOT NULL REFERENCES insurance_claims(id) ON DELETE CASCADE,
    event TEXT NOT NULL, "fromStatus" TEXT, "toStatus" TEXT, note TEXT,
    "userId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS insurance_claims_patient_idx ON insurance_claims("tenantId", "customerId", "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS insurance_claims_status_idx ON insurance_claims("tenantId", status)');

  // -------------------------------------------------------------- clinical safety layer
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS patient_problems (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "icdCode" TEXT, label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    "onsetDate" DATE, "resolvedDate" DATE, notes TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT patient_problem_status_check CHECK (status IN ('active', 'resolved'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS patient_allergy_entries (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    substance TEXT NOT NULL, reaction TEXT,
    severity TEXT NOT NULL DEFAULT 'moderate',
    notes TEXT, "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT patient_allergy_severity_check CHECK (severity IN ('mild', 'moderate', 'severe', 'life_threatening'))
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinical_safety_rules (
    id TEXT PRIMARY KEY, "tenantId" TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    "substanceA" TEXT NOT NULL, "substanceB" TEXT, "drugClass" TEXT,
    severity TEXT NOT NULL DEFAULT 'warning', message TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS patient_problems_patient_idx ON patient_problems("tenantId", "customerId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS patient_allergies_patient_idx ON patient_allergy_entries("tenantId", "customerId")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS clinical_safety_rules_idx ON clinical_safety_rules("isActive")');

  // ------------------------------------------------------------------ hospital billing
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_billing_rules (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
    "consultationFee" NUMERIC(12,2),
    "chargeConsultationOnEncounter" BOOLEAN NOT NULL DEFAULT TRUE,
    "requireConsultationPayment" BOOLEAN NOT NULL DEFAULT FALSE,
    "admissionFee" NUMERIC(12,2),
    "admissionDeposit" NUMERIC(12,2),
    "requireAdmissionDeposit" BOOLEAN NOT NULL DEFAULT FALSE,
    "billWardDaysOnDischarge" BOOLEAN NOT NULL DEFAULT TRUE,
    "autoLabCharges" BOOLEAN NOT NULL DEFAULT TRUE,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS hospital_charges (
    id TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    "customerId" TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    "encounterId" TEXT REFERENCES clinic_encounters(id) ON DELETE SET NULL,
    "admissionId" TEXT REFERENCES hospital_admissions(id) ON DELETE SET NULL,
    "labOrderId" TEXT REFERENCES clinic_lab_orders(id) ON DELETE SET NULL,
    "chargeType" TEXT NOT NULL,
    description TEXT NOT NULL,
    quantity NUMERIC(12,2) NOT NULL DEFAULT 1,
    "unitPrice" NUMERIC(12,2) NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    "invoiceSaleId" TEXT,
    "waivedReason" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT hospital_charge_type_check CHECK ("chargeType" IN ('consultation', 'admission_fee', 'admission_deposit', 'ward_days', 'lab_test', 'procedure', 'other')),
    CONSTRAINT hospital_charge_status_check CHECK (status IN ('pending', 'invoiced', 'waived'))
  )`);
  await prisma.$executeRawUnsafe('ALTER TABLE hospital_billing_rules ADD COLUMN IF NOT EXISTS "admissionFee" NUMERIC(12,2)');
  await prisma.$executeRawUnsafe('ALTER TABLE hospital_charges DROP CONSTRAINT IF EXISTS hospital_charge_type_check');
  await prisma.$executeRawUnsafe(`ALTER TABLE hospital_charges ADD CONSTRAINT hospital_charge_type_check CHECK ("chargeType" IN ('consultation', 'admission_fee', 'admission_deposit', 'ward_days', 'lab_test', 'procedure', 'other'))`);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_charges_patient_idx ON hospital_charges("tenantId", "customerId", "createdAt" DESC)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_charges_status_idx ON hospital_charges("tenantId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS hospital_charges_admission_idx ON hospital_charges("tenantId", "admissionId")');

  for (const feature of [
    { name: 'clinic_management', displayName: 'Clinic Management', description: 'Patient records with insurance and clinical history, appointments, encounters with vitals, lab orders, immunizations, prescriptions and clinic reporting.' },
    { name: 'pharmacy_management', displayName: 'Pharmacy Management', description: 'Medicine catalogue, batch and expiry control, prescription dispensing and pharmacy reporting.' },
  ]) {
    await prisma.feature.upsert({
      where: { name: feature.name },
      create: { ...feature, category: 'module', module: feature.name, isActive: true },
      update: { ...feature, category: 'module', module: feature.name, isActive: true },
    });
  }
  console.log('Clinic and Pharmacy additive schema and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare Clinic and Pharmacy schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
