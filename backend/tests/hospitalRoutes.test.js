import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('hospital router is mounted and gated behind the clinic_management feature', async () => {
  const source = await read('../routes/hospital.js');
  const app = await read('../src/app.js');

  assert.ok(source.includes("requireFeature('clinic_management')"));
  assert.ok(app.includes('hospitalRouter'));
  assert.ok(app.includes('app.use("/api/hospital", hospitalRouter)'));
});

test('inpatient ward routes enforce granular permissions and keep bed state consistent', async () => {
  const source = await read('../routes/hospital.js');

  for (const perm of ['canViewWards', 'canCreateWards', 'canEditWards', 'canViewAdmissions', 'canCreateAdmissions', 'canEditAdmissions']) {
    assert.ok(source.includes(`requirePermission('${perm}')`) || source.includes(`requireAnyPermission(['${perm}'`), `missing permission gate ${perm}`);
  }
  assert.ok(source.includes("router.post('/admissions'"));
  assert.ok(source.includes("router.post('/admissions/:id/transfer'"));
  assert.ok(source.includes("router.post('/admissions/:id/discharge'"));
  assert.ok(source.includes("SET status = 'occupied'"));
  assert.ok(source.includes("SET status = 'available'"));
  assert.ok(source.includes('hospital_admission_events'));
});

test('structured lab results flag critical values and notify clinicians', async () => {
  const source = await read('../routes/hospital.js');

  assert.ok(source.includes("router.post('/lab-orders/:id/results'"));
  assert.ok(source.includes("requirePermission('canResultLabOrders')"));
  assert.ok(source.includes('critical_low'));
  assert.ok(source.includes('critical_high'));
  assert.ok(source.includes('Critical laboratory result'));
  assert.ok(source.includes('createTenantNotification'));
});

test('insurance claims track status transitions with an event audit trail', async () => {
  const source = await read('../routes/hospital.js');

  assert.ok(source.includes("router.get('/claims'"));
  assert.ok(source.includes("router.post('/claims'"));
  assert.ok(source.includes("router.patch('/claims/:id/status'"));
  assert.ok(source.includes('insurance_claim_events'));
  for (const perm of ['canViewInsuranceClaims', 'canCreateInsuranceClaims', 'canEditInsuranceClaims']) {
    assert.ok(source.includes(`requirePermission('${perm}')`), `missing permission gate ${perm}`);
  }
});

test('clinical safety endpoints cover allergies, problems, vitals and interaction rules', async () => {
  const source = await read('../routes/hospital.js');

  assert.ok(source.includes("router.post('/prescriptions/safety-check'"));
  assert.ok(source.includes('patient_allergy_entries'));
  assert.ok(source.includes('patient_problems'));
  assert.ok(source.includes('clinical_safety_rules'));
  assert.ok(source.includes("router.get('/patients/:customerId/vitals'"));
  assert.ok(source.includes("requirePermission('canManageClinicalSafety')"));
});

test('hospital reports endpoint returns summary and breakdown sections for the period', async () => {
  const source = await read('../routes/hospital.js');
  const reports = source.match(/router\.get\('\/reports'[\s\S]*?\n\}\);/)?.[0] || '';

  assert.ok(reports.includes("requireAnyPermission(HOSPITAL_REPORT_PERMISSIONS)"));
  assert.ok(reports.includes('canViewHospitalReports'));
  for (const section of ['summary', 'occupancyByWard', 'admissions', 'wardEvents', 'labByStatus', 'labByTest', 'criticalResults', 'claimsByStatus', 'claimsByInsurer', 'allergiesBySeverity', 'topProblems']) {
    assert.ok(reports.includes(section), `missing report section ${section}`);
  }
  assert.ok(reports.includes('hospital_admissions'));
  assert.ok(reports.includes('lab_results'));
  assert.ok(reports.includes('insurance_claims'));
});

test('canViewHospitalReports is registered in the permission source of truth', async () => {
  const permissions = await read('../src/utils/permissions.js');
  const schema = await read('../src/scripts/ensure-clinic-pharmacy-schema.js');

  assert.ok(permissions.includes('canViewHospitalReports'));
  assert.ok(schema.includes("'canViewHospitalReports'"));
  for (const key of ['canViewReportHospitalSummary', 'canViewReportLabCriticalResults', 'canViewReportClaimsByInsurer', 'canViewReportTopClinicalProblems']) {
    assert.ok(permissions.includes(key), `missing granular report permission ${key}`);
    assert.ok(schema.includes(`'${key}'`), `missing schema column ${key}`);
  }
});

test('schema script creates hospital tables and permission columns', async () => {
  const schema = await read('../src/scripts/ensure-clinic-pharmacy-schema.js');

  for (const table of ['hospital_wards', 'hospital_beds', 'hospital_admissions', 'lab_test_catalog', 'lab_results', 'insurance_claims', 'insurance_claim_items', 'insurance_claim_events', 'patient_problems', 'patient_allergy_entries', 'clinical_safety_rules']) {
    assert.ok(schema.includes(table), `missing table ${table}`);
  }
  for (const perm of ['canViewWards', 'canCreateAdmissions', 'canResultLabOrders', 'canEditInsuranceClaims', 'canManageClinicalSafety']) {
    assert.ok(schema.includes(`'${perm}'`), `missing permission ${perm}`);
  }
});
