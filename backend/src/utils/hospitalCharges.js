import { randomUUID } from 'node:crypto';
import prisma from '../db.js';

export const BILLING_RULE_DEFAULTS = {
  consultationFee: null,
  chargeConsultationOnEncounter: true,
  requireConsultationPayment: false,
  admissionFee: null,
  admissionDeposit: null,
  requireAdmissionDeposit: false,
  billWardDaysOnDischarge: true,
  autoLabCharges: true,
};

export const getBillingRules = async tenantId => {
  const rows = await prisma.$queryRaw`SELECT * FROM hospital_billing_rules WHERE "tenantId" = ${tenantId} LIMIT 1`;
  const row = rows[0];
  if (!row) return { ...BILLING_RULE_DEFAULTS };
  return {
    consultationFee: row.consultationFee === null || row.consultationFee === undefined ? null : Number(row.consultationFee),
    chargeConsultationOnEncounter: Boolean(row.chargeConsultationOnEncounter),
    requireConsultationPayment: Boolean(row.requireConsultationPayment),
    admissionFee: row.admissionFee === null || row.admissionFee === undefined ? null : Number(row.admissionFee),
    admissionDeposit: row.admissionDeposit === null || row.admissionDeposit === undefined ? null : Number(row.admissionDeposit),
    requireAdmissionDeposit: Boolean(row.requireAdmissionDeposit),
    billWardDaysOnDischarge: Boolean(row.billWardDaysOnDischarge),
    autoLabCharges: Boolean(row.autoLabCharges),
  };
};

const CHARGE_TYPES = ['consultation', 'admission_fee', 'admission_deposit', 'ward_days', 'lab_test', 'procedure', 'other'];

// Inserts a pending charge unless an active (pending/invoiced) charge already exists
// for the same source record and charge type. Returns the new charge id or null.
export const addHospitalCharge = async ({ tenantId, customerId, chargeType, description, quantity = 1, unitPrice, encounterId = null, admissionId = null, labOrderId = null, createdByUserId = null }) => {
  if (!tenantId || !customerId || !CHARGE_TYPES.includes(chargeType)) return null;
  const qty = Number(quantity);
  const price = Number(unitPrice);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) return null;
  const amount = Math.round(qty * price * 100) / 100;
  if (amount <= 0) return null;
  const autoTyped = ['consultation', 'admission_fee', 'admission_deposit', 'ward_days', 'lab_test'].includes(chargeType);
  if (autoTyped) {
    const existing = await prisma.$queryRaw`
    SELECT id FROM hospital_charges
    WHERE "tenantId" = ${tenantId} AND "chargeType" = ${chargeType}
      AND status IN ('pending', 'invoiced')
      AND description = ${description}
      AND ((${encounterId || null}::text IS NOT NULL AND "encounterId" = ${encounterId || null})
        OR (${admissionId || null}::text IS NOT NULL AND "admissionId" = ${admissionId || null})
        OR (${labOrderId || null}::text IS NOT NULL AND "labOrderId" = ${labOrderId || null}))
    LIMIT 1`;
    if (existing.length) return null;
  }
  const chargeId = randomUUID();
  await prisma.$executeRaw`INSERT INTO hospital_charges (id, "tenantId", "customerId", "encounterId", "admissionId", "labOrderId", "chargeType", description, quantity, "unitPrice", amount, "createdByUserId") VALUES (${chargeId}, ${tenantId}, ${customerId}, ${encounterId}, ${admissionId}, ${labOrderId}, ${chargeType}, ${description}, ${qty}, ${price}, ${amount}, ${createdByUserId})`;
  return chargeId;
};
