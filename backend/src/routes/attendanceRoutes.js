/**
 * Attendance Routes - Phase 2 HR Module
 * Handles attendance tracking, check-in/out, and reporting
 */

import express from 'express';
import { requireAuth, requireTenant } from '../middleware/authMiddleware.js';
import attendanceService from '../services/attendanceService.js';
import attendanceConfigService from '../services/attendanceConfigService.js';
import hrPermissionService from '../services/hrPermissionService.js';
import prisma from '../db.js';

const router = express.Router();

// Middleware
router.use(requireAuth);
router.use(requireTenant);

const requireHRPermission = (permissionCode) => async (req, res, next) => {
  const tenantId = req.tenant?.id || req.user?.tenantId || req.user?.tenant_id;
  if (await hrPermissionService.hasPermission(tenantId, req.user.id, permissionCode)) return next();
  return res.status(403).json({ success: false, message: 'Permission denied', required: permissionCode });
};
const requireHRAnyPermission = (...codes) => async (req, res, next) => {
  const tenantId = req.tenant?.id || req.user?.tenantId || req.user?.tenant_id;
  for (const code of codes) {
    if (await hrPermissionService.hasPermission(tenantId, req.user.id, code)) return next();
  }
  return res.status(403).json({ success: false, message: 'Permission denied', required: codes.join(' or ') });
};
const requireAttendanceRecordPermission = async (req, res, next) => {
  const tenantId = req.tenant?.id || req.user?.tenantId || req.user?.tenant_id;
  const canRecordAnyone = await hrPermissionService.hasPermission(tenantId, req.user.id, 'ATTENDANCE_RECORD');
  const canRecordOwn = await hrPermissionService.hasPermission(tenantId, req.user.id, 'ATTENDANCE_RECORD_OWN');
  if (canRecordAnyone || canRecordOwn) { req.canRecordAnyone = canRecordAnyone; return next(); }
  return res.status(403).json({ success: false, message: 'Permission denied', required: 'ATTENDANCE_RECORD or ATTENDANCE_RECORD_OWN' });
};

async function linkedEmployeeForRequest(req) {
  const tenantId = req.tenant.id;
  const linked = await prisma.employee.findFirst({ where: { tenantId, userId: req.user.id, status: { not: 'terminated' } }, select: { id: true, userId: true } });
  if (linked || !req.user.email) return linked;
  const matches = await prisma.employee.findMany({
    where: { tenantId, userId: null, email: { equals: req.user.email.trim(), mode: 'insensitive' }, status: { not: 'terminated' } },
    select: { id: true, userId: true }, take: 2,
  });
  // Ambiguous email matches must be resolved by HR, never linked to an arbitrary employee.
  if (matches.length !== 1) return null;
  const result = await prisma.employee.updateMany({ where: { id: matches[0].id, tenantId, userId: null }, data: { userId: req.user.id } });
  return result.count ? matches[0] : prisma.employee.findFirst({ where: { tenantId, userId: req.user.id, status: { not: 'terminated' } }, select: { id: true, userId: true } });
}

async function attendanceEmployeeId(req, requestedEmployeeId) {
  if (req.canRecordAnyone) return requestedEmployeeId;
  const employee = await linkedEmployeeForRequest(req);
  if (!employee) { const error = new Error('Your login is not linked to an employee profile. Ask an HR administrator to use the same email address on your employee profile.'); error.status = 403; throw error; }
  if (requestedEmployeeId && requestedEmployeeId !== employee.id) { const error = new Error('You can record attendance only for your own employee profile.'); error.status = 403; throw error; }
  return employee.id;
}

/**
 * Check-in Operations
 */

// Manual check-in
router.post('/attendance/checkin', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const { employeeId, location, coordinates } = req.body;
    const tenantId = req.tenant.id;
    const method = 'MANUAL';

    const record = await attendanceService.checkIn(tenantId, await attendanceEmployeeId(req, employeeId), method, location, req.user.id, coordinates);
    res.json({ success: true, data: record, message: 'Check-in recorded' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// QR code check-in
router.post('/attendance/qr-checkin', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const { employeeId, qrData, location, coordinates } = req.body;
    const tenantId = req.tenant.id;

    // Validate QR data (decode employee ID from QR)
    if (!qrData) throw new Error('Invalid QR code');

    const record = await attendanceService.checkIn(tenantId, await attendanceEmployeeId(req, employeeId), 'QR_CODE', location, req.user.id, coordinates);
    res.json({ success: true, data: record, message: 'QR check-in recorded' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Biometric check-in
router.post('/attendance/biometric-checkin', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const { employeeId, biometricData, location, coordinates } = req.body;
    const tenantId = req.tenant.id;

    if (!biometricData) throw new Error('Biometric data required');

    const record = await attendanceService.checkIn(tenantId, await attendanceEmployeeId(req, employeeId), 'BIOMETRIC', location, req.user.id, coordinates);
    res.json({ success: true, data: record, message: 'Biometric check-in recorded' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Check-out
router.post('/attendance/checkout', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const { employeeId, location, coordinates } = req.body;
    const tenantId = req.tenant.id;

    const record = await attendanceService.checkOut(tenantId, await attendanceEmployeeId(req, employeeId), location, req.user.id, coordinates);
    res.json({ success: true, data: record, message: 'Check-out recorded' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// QR badge directory for HR users printing employee check-in/out codes.
// Returns only the minimal identity fields needed to render a badge.
router.get('/attendance/qr-options', requireHRAnyPermission('ATTENDANCE_VIEW', 'ATTENDANCE_CONFIG', 'HR_EMPLOYEE_VIEW'), async (req, res) => {
  try {
    const employees = await prisma.employee.findMany({
      where: { tenantId: req.tenant.id, status: { not: 'terminated' } },
      select: { id: true, firstName: true, lastName: true, employeeNumber: true, branchId: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: employees });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// QR badge payload for one employee. The QR encodes a deep link to the
// attendance check page; the page offers check-in or check-out based on
// the employee's current status, so one code serves both actions.
router.get('/attendance/qr/:employeeId', requireHRAnyPermission('ATTENDANCE_VIEW', 'ATTENDANCE_CONFIG', 'HR_EMPLOYEE_VIEW'), async (req, res) => {
  try {
    const employee = await prisma.employee.findFirst({
      where: { id: req.params.employeeId, tenantId: req.tenant.id, status: { not: 'terminated' } },
      select: { id: true, firstName: true, lastName: true, employeeNumber: true },
    });
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
    const origin = (process.env.FRONTEND_ORIGIN || process.env.FRONTEND_URL || 'https://core.jibusales.app').replace(/\/$/, '');
    const url = `${origin}/tenant/hr/attendance/check?employee=${encodeURIComponent(employee.id)}`;
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { employee, url } });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * Attendance Record Management
 */

router.get('/attendance/geofence', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const employeeId = await attendanceEmployeeId(req, req.query.employeeId);
    const location = await attendanceService.getEmployeeLocation(req.tenant.id, employeeId);
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: location,
      configured: location.configured,
    });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
});
// Limited directory for attendance staff. This excludes employee profiles,
// salary, contacts, and all Employee Management data.
router.get('/attendance/employee-options', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const ownEmployee = await linkedEmployeeForRequest(req);
    if (!req.canRecordAnyone && !ownEmployee) return res.status(403).json({ success: false, message: 'Your login is not linked to an employee profile. Ask an HR administrator to use the same email address on your employee profile.' });
    const employees = await prisma.employee.findMany({
      where: { tenantId, status: { not: 'terminated' }, ...(!req.canRecordAnyone ? { id: ownEmployee.id } : {}) },
      select: { id: true, firstName: true, lastName: true, employeeNumber: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: employees, ownEmployeeId: ownEmployee?.id || null, canRecordAnyone: req.canRecordAnyone });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});
// Check-in staff can read only the minimal status needed for their permitted employee.
router.get('/attendance/current-status', requireAttendanceRecordPermission, async (req, res) => {
  try {
    const employeeId = await attendanceEmployeeId(req, req.query.employeeId);
    const record = await attendanceService.getCurrentStatus(req.tenant.id, employeeId);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: record });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message });
  }
});
// Get attendance records (list with filtering)
router.get('/attendance', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { employeeId, status, fromDate, toDate, page = 1, limit = 50 } = req.query;

    const filters = { employeeId, status, fromDate, toDate };
    const result = await attendanceService.getRecords(tenantId, filters, parseInt(page), parseInt(limit));

    res.json({ success: true, ...result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Get single attendance record
router.get('/attendance/:id', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;

    const record = await attendanceService.getRecords(tenantId, { recordId: id });
    if (!record || record.records.length === 0) {
      return res.status(404).json({ success: false, message: 'Record not found' });
    }

    res.json({ success: true, data: record.records[0] });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Update attendance record (admin only)
router.put('/attendance/:id', requireHRPermission('ATTENDANCE_EDIT'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;

    const record = await attendanceService.updateRecord(tenantId, id, req.body, req.user.id);
    res.json({ success: true, data: record, message: 'Attendance updated' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Soft-delete attendance record
router.delete('/attendance/:id', requireHRPermission('ATTENDANCE_DELETE'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;

    const record = await attendanceService.deleteRecord(tenantId, id, req.user);
    res.json({ success: true, data: record, message: 'Record deleted' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Approve attendance record
router.post('/attendance/:id/approve', requireHRPermission('ATTENDANCE_APPROVE'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;
    const approvedBy = req.user.id;

    const record = await attendanceService.approveAttendance(tenantId, id, approvedBy);
    res.json({ success: true, data: record, message: 'Record approved' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * Batch Operations
 */

// Batch import attendance
router.post('/attendance/batch-import', requireHRPermission('ATTENDANCE_IMPORT'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { records } = req.body;

    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid records format' });
    }

    // Batch process records
    const imported = [];
    const failed = [];

    for (const record of records) {
      try {
        const result = await attendanceService.checkIn(
          tenantId,
          record.employeeId,
          record.method || 'MANUAL',
          record.location
        );
        imported.push(result);
      } catch (error) {
        failed.push({ ...record, error: error.message });
      }
    }

    res.json({
      success: true,
      imported: imported.length,
      failed: failed.length,
      data: { imported, failed },
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * Summaries & Reports
 */

// Get monthly attendance summary for employee
router.get('/attendance/summary/:employeeId', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { employeeId } = req.params;
    const { year = new Date().getFullYear(), month = new Date().getMonth() + 1 } = req.query;

    const summary = await attendanceService.getSummary(tenantId, employeeId, parseInt(year), parseInt(month));
    res.json({ success: true, data: summary });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Get attendance stats for branch
router.get('/attendance/stats/:branchId', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { branchId } = req.params;
    const { fromDate, toDate } = req.query;

    if (!fromDate || !toDate) {
      return res.status(400).json({ success: false, message: 'fromDate and toDate required' });
    }

    const stats = await attendanceService.getAttendanceStats(
      tenantId,
      branchId,
      new Date(fromDate),
      new Date(toDate)
    );
    res.json({ success: true, data: stats });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * Audit Trail
 */

// Get audit history for record
router.get('/attendance/audit/:recordId', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const data = await attendanceService.getAudit(tenantId, req.params.recordId);
    res.json({ success: true, data });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

/**
 * Configuration Endpoints
 */

// Get attendance configuration
router.get('/config/attendance', requireHRPermission('ATTENDANCE_VIEW'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { branchId } = req.query;

    const config = await attendanceConfigService.getConfig(tenantId, branchId || null);
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Update attendance configuration
router.put('/config/attendance', requireHRPermission('ATTENDANCE_CONFIG'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { branchId, ...updates } = req.body;

    const config = await attendanceConfigService.updateConfig(tenantId, branchId || null, updates);
    res.json({ success: true, data: config, message: 'Configuration updated' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Enable biometric
router.post('/config/attendance/enable-biometric', requireHRPermission('ATTENDANCE_CONFIG'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { branchId } = req.body;

    const config = await attendanceConfigService.enableBiometric(tenantId, branchId || null);
    res.json({ success: true, data: config, message: 'Biometric enabled' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Enable QR code
router.post('/config/attendance/enable-qr', requireHRPermission('ATTENDANCE_CONFIG'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { branchId } = req.body;

    const config = await attendanceConfigService.enableQRCode(tenantId, branchId || null);
    res.json({ success: true, data: config, message: 'QR code enabled' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

export default router;
