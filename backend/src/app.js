import express from "express";
import cors from "cors";
import compression from "compression";
import dotenv from "dotenv";
import path from "path";
import prisma from "./db.js";
import { platformRuntimeMetricsMiddleware } from "./utils/platformRuntimeMetrics.js";
import { apiErrorResponseMiddleware, platformServerErrorTelemetry } from "./utils/platformErrorTelemetry.js";
import { withPostgresAdvisoryLock } from "./utils/postgresAdvisoryLock.js";
import { verifyMailTransport } from "../mailer.js";

import authRoutes from "./routes/auth.js";
import purchaseRoutes from "./routes/purchases.js";
import salesRoutes from "./routes/sales.js";
import quotationRoutes from "../routes/quotations.js";
import inventoryRoutes from "./routes/inventory.js";
import trashRoutes from "./routes/trash.js";
import { expireTrash } from "./services/trashService.js";
import { deliverDuePlannerReminders } from "./services/plannerReminders.js";
import { deliverSalonAppointmentReminders } from "./services/salonReminderService.js";
import dashboardRoutes from "./routes/dashboard.js";
import businessAdvisorRoutes from "./routes/businessAdvisor.js";
import aiWritingAssistRoutes from "./routes/aiWritingAssist.js";
import reportRoutes from "./routes/reports.js";
import adminRoutes from "./routes/admin.js";
import invitationRoutes from "./routes/invitations.js";
import tenantRoutes from "./routes/tenants.js";
import crudRoutes from "./routes/crud.js";
import auditRoutes from "./routes/audit.js";
import receiptRoutes from "./routes/receipts.js";
import branchRoutes from "./routes/branches.js";
import staffRoutes from "./routes/staff.js";
import settingsRoutes from "./routes/settings.js";
import promotionsRoutes from "./routes/promotions.js";

import receivablesRouter from "../routes/receivables.js";
import payablesRouter from "../routes/payables.js";
import expensesRouter from "../routes/expenses.js";
import platformNewRouter from "../routes/platform-new.js";
import rentalsRouter from "../routes/rentals.js";
import propertyManagementRouter, { runPropertyRentAutomation } from "./routes/propertyManagement.js";
import returnsRouter from "../routes/returns.js";
import accountingRouter from "../routes/accounting.js";
import hrRouter from "../routes/hr.js";
import transfersRouter from "../routes/transfers.js";
import storehousesRouter from "./routes/storehouses.js";
import notificationsRouter from "../routes/notifications.js";
import businessMessagesRouter from "../routes/business-messages.js";
import jibuNetworkRouter from "../routes/jibu-network.js";
import chatRouter from "../routes/chat.js";
import pushRouter from "./routes/push.js";
import integrationsRouter from "../routes/integrations.js";
import restaurantRouter, { expireStaleRestaurantOrders } from "../routes/restaurant.js";
import fuelRouter from "../routes/fuel.js";
import manufacturingRouter from "../routes/manufacturing.js";
import agricultureRouter from "../routes/agriculture.js";
import serviceRouter from "../routes/service.js";
import salonRouter from "../routes/salon.js";
import clinicRouter from "../routes/clinic.js";
import hospitalRouter from "../routes/hospital.js";
import pharmacyRouter from "../routes/pharmacy.js";
import financialServicesRouter from "../routes/financial-services.js";
import schoolRouter from "../routes/school.js";
import { ensureServicePermissionSchema } from "./utils/servicePermissionSchema.js";
import { ensureSaleServiceSchema } from "./utils/saleServiceSchema.js";
import referralRoutes from "./routes/referrals.js";
import tenantVisibilityRoutes from "./routes/tenant-visibility.js";
import onboardingRoutes from "./routes/onboarding.js";
import userGuideRoutes from "./routes/user-guide.js";
import publicWebsiteRoutes from "./routes/publicWebsite.js";
import publicSalonBookingRoutes from "./routes/publicSalonBooking.js";
import widgetsRouter from "../routes/widgets.js";
import creditDebitNotesRouter from "../routes/credit-debit-notes.js";
import procurementRouter from "./routes/procurement.js";
import currenciesRouter from "./routes/currencies.js";
import paymentsRouter from "./routes/payments.js";
import platformPaymentsRouter from "./routes/platformPayments.js";
import smsRouter from "../routes/sms.js";
import platformSmsRouter from "./routes/platformSms.js";
import { dispatchDueSms, pollSmsDeliveryStatuses } from "./services/sms/smsService.js";
import { runScheduledPaymentMaintenance } from "./services/payments/orchestrator.js";
import emailMarketingRouter, { processDueEmailCampaigns } from "./routes/emailMarketing.js";
import emailSenderRouter from "./routes/emailSender.js";

// Phase 1 HR Core Routes
import positionRoutes from "./routes/positionRoutes.js";
import departmentRoutes from "./routes/departmentRoutes.js";
import unitRoutes from "./routes/unitRoutes.js";
import teamRoutes from "./routes/teamRoutes.js";
import employeeRoutes from "./routes/employeeRoutes.js";
import contractRoutes from "./routes/contractRoutes.js";
import documentRoutes from "./routes/documentRoutes.js";
import salaryHistoryRoutes from "./routes/salaryHistoryRoutes.js";
import employmentHistoryRoutes from "./routes/employmentHistoryRoutes.js";
import hrConfigRoutes from "./routes/hrConfigRoutes.js";
import hrPayrollRoutes from "./routes/hrPayrollRoutes.js";
import hrSalaryAdvancesRoutes from "./routes/hrSalaryAdvancesRoutes.js";

// Phase 2 HR Attendance, Shift, Leave Routes
import attendanceRoutes from "./routes/attendanceRoutes.js";
import shiftRoutes from "./routes/shiftRoutes.js";
import leaveRoutes from "./routes/leaveRoutes.js";

import { auditMiddleware } from "./utils/audit.js";

dotenv.config();
const resolvedDatabaseUrl =
  process.env.DATABASE_URL ||
  process.env.DATABASE_PUBLIC_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.POSTGRES_URL;
if (resolvedDatabaseUrl && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = resolvedDatabaseUrl;
}

const app = express();
const PORT = process.env.PORT || 3000;

// Gzip JSON/text responses — waiters and cashiers often run the portal on
// slow mobile data, and report payloads compress ~5-10x.
app.use(compression({ threshold: 1024 }));

// Serve uploaded files
app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));

// Validate env
const missingEnvVars = ["DATABASE_URL"].filter(
  (k) => !process.env[k] || String(process.env[k]).trim() === ""
);
if (missingEnvVars.length) console.warn("⚠️ Missing environment variables:", missingEnvVars.join(", "));
if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET, 'utf8') < 32) {
  throw new Error('JWT_SECRET must contain at least 32 bytes. Generate a new random secret and configure it before starting the API.');
}
console.log("✅ JWT signing secret is configured.");

// Start HTTP server immediately so Railway health checks pass.
// Retry DB connection in background — don't crash the container
// if the database is temporarily unavailable.
const HOST = process.env.HOST || "0.0.0.0";
console.log(`🔧 Starting server on PORT=${PORT} HOST=${HOST}`);
const server = app.listen(Number(PORT), HOST, () => {
  console.log(`✅ Backend running on http://${HOST}:${PORT}`);
  void verifyMailTransport()
    .then((status) => console.log("✅ Email transport verified", status))
    .catch((error) => console.error("❌ Email transport verification failed:", error?.message || error));
});

server.on("error", (error) => {
  console.error("❌ Server failed to start:", error);
  process.exit(1);
});

// Connect to database with retries
const MAX_DB_RETRIES = 10;
const DB_RETRY_DELAY = 5000;
let dbRetries = 0;

async function connectWithRetry() {
  try {
    await prisma.$connect();
    console.log("✅ Database connected");
    dbRetries = 0;
  } catch (e) {
    dbRetries++;
    console.error(`❌ Database connection failed (attempt ${dbRetries}/${MAX_DB_RETRIES}):`, e.message);
    if (dbRetries < MAX_DB_RETRIES) {
      setTimeout(connectWithRetry, DB_RETRY_DELAY);
    } else {
      console.error("❌ Max DB retries reached. Server will continue running but DB operations may fail.");
    }
  }
}

connectWithRetry();

// CORS
const configuredOrigins = [process.env.ALLOWED_ORIGINS, process.env.FRONTEND_ORIGIN]
  .filter(Boolean)
  .flatMap((value) => value.split(","))
  .map((s) => s.trim())
  .filter(Boolean);
const allowedOrigins = new Set([
  "https://core.jibusales.app",
  "https://app.jibusales.app",
  "https://jibusales.app",
  "https://www.jibusales.app",
  "https://jibusales.jibusales00.workers.dev",
  "https://grocery-saas.grocerysaas.workers.dev",
  ...configuredOrigins,
]);

// Security headers for API responses; the frontend document needs its own CSP at the edge.
app.use((req, res, next) => {
  res.set("X-Frame-Options", "DENY");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.set("X-Permitted-Cross-Domain-Policies", "none");
  if (process.env.NODE_ENV === 'production') res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.has(origin)) return cb(null, true);
      if (process.env.NODE_ENV !== 'production' && /^https?:\/\/localhost(?::\d+)?$/.test(origin)) return cb(null, true);
      cb(new Error(`CORS: Origin not allowed (${origin})`), false);
    },
  })
);
app.use("/api", apiErrorResponseMiddleware);
app.use("/api", platformRuntimeMetricsMiddleware);
app.use("/api", platformServerErrorTelemetry);
app.use(express.json({
  limit: '10mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
}));
app.use(express.urlencoded({ limit: '1mb', extended: true, parameterLimit: 1000 }));

// Audit logging middleware (captures all mutating requests)
app.use("/api", auditMiddleware());

// Health check
app.get("/", (req, res) => {
  res.status(200).json({
    status: "ok",
    message: "Grocery SaaS API",
    version: "2.0.0",
    missingEnvVars: missingEnvVars.length ? missingEnvVars : undefined,
  });
});

// Lightweight health check for connectivity ping (used by frontend offline detection)
app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

app.get("/api/health/ready", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.status(200).json({ status: "ready", checks: { database: "ok" } });
  } catch {
    return res.status(503).json({ status: "not_ready", checks: { database: "unavailable" } });
  }
});

// Keep service-module schema preparation isolated. A service migration issue must
// not take authentication, billing, dashboards, or unrelated tenant APIs offline.
const ensureServiceModuleSchema = async (req, res, next) => {
  try { await ensureServicePermissionSchema(); await ensureSaleServiceSchema(); next(); }
  catch (error) { console.error("Service permission schema unavailable:", error.code || error.message); res.status(503).json({ error: "Access settings are being updated. Please try again shortly." }); }
};

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/public/salon", publicSalonBookingRoutes);
app.use("/api/public", publicWebsiteRoutes);
app.use("/api/onboarding", onboardingRoutes);
app.use("/api/purchases", purchaseRoutes);
app.use("/api/sales", salesRoutes);
app.use("/api/quotations", quotationRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/trash", trashRoutes);
const scheduledTaskRuns = new Set();
async function runSingletonScheduledTask(name, lockKey, task) {
  const run = withPostgresAdvisoryLock({ key: lockKey, task: () => task() });
  scheduledTaskRuns.add(run);
  try {
    await run;
  } catch (error) {
    console.error(`${name} failed:`, error.code || error.message);
  } finally {
    scheduledTaskRuns.delete(run);
  }
}

const trashExpiryTimer = setInterval(() => {
  void runSingletonScheduledTask('Trash expiry', 73110403, expireTrash);
}, 60 * 60 * 1000);
trashExpiryTimer.unref();
const propertyRentAutomationTimer = setInterval(() => {
  void runSingletonScheduledTask('Property rent automation', 73110404, runPropertyRentAutomation);
}, 6 * 60 * 60 * 1000);
propertyRentAutomationTimer.unref();
const propertyRentAutomationInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial property rent automation', 73110404, runPropertyRentAutomation);
}, 30_000).unref();
const plannerReminderTimer = setInterval(() => {
  void runSingletonScheduledTask('Planner reminder check', 73110405, deliverDuePlannerReminders);
}, 60_000);
plannerReminderTimer.unref();
const plannerReminderInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial planner reminder check', 73110405, deliverDuePlannerReminders);
}, 20_000).unref();
const emailCampaignTimer = setInterval(() => {
  void runSingletonScheduledTask('Email campaign scheduler', 73110406, processDueEmailCampaigns);
}, 60 * 1000);
emailCampaignTimer.unref();
const emailCampaignInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial email campaign check', 73110406, processDueEmailCampaigns);
}, 45_000).unref();
const salonReminderTimer = setInterval(() => {
  void runSingletonScheduledTask('Salon appointment reminders', 73110407, deliverSalonAppointmentReminders);
}, 15 * 60 * 1000);
salonReminderTimer.unref();
const salonReminderInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial salon reminder check', 73110407, deliverSalonAppointmentReminders);
}, 60_000).unref();
const paymentMaintenanceTimer = setInterval(() => {
  void runSingletonScheduledTask('Payment maintenance', 73110409, () => runScheduledPaymentMaintenance({ olderThanMinutes: 10, pollLimit: 50 }));
}, 30 * 1000);
paymentMaintenanceTimer.unref();
const paymentMaintenanceInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial payment maintenance', 73110409, () => runScheduledPaymentMaintenance({ olderThanMinutes: 10, pollLimit: 50 }));
}, 20_000).unref();
const smsDispatchTimer = setInterval(() => {
  void runSingletonScheduledTask('SMS dispatch', 73110410, () => dispatchDueSms({ limit: 50 }));
}, 30 * 1000);
smsDispatchTimer.unref();
const smsDispatchInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial SMS dispatch', 73110410, () => dispatchDueSms({ limit: 50 }));
}, 25_000).unref();
const smsStatusTimer = setInterval(() => {
  void runSingletonScheduledTask('SMS delivery polling', 73110411, () => pollSmsDeliveryStatuses({ limit: 50 }));
}, 60 * 1000);
smsStatusTimer.unref();
const smsStatusInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial SMS delivery polling', 73110411, () => pollSmsDeliveryStatuses({ limit: 50 }));
}, 45_000).unref();
const restaurantOrderSweepTimer = setInterval(() => {
  void runSingletonScheduledTask('Restaurant order expiry sweep', 73110412, () => expireStaleRestaurantOrders({ limit: 200 }));
}, 15 * 60 * 1000);
restaurantOrderSweepTimer.unref();
const restaurantOrderSweepInitialTimeout = setTimeout(() => {
  void runSingletonScheduledTask('Initial restaurant order expiry sweep', 73110412, () => expireStaleRestaurantOrders({ limit: 200 }));
}, 60_000).unref();
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/ai", businessAdvisorRoutes);
app.use("/api/ai-writing", aiWritingAssistRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/invitations", invitationRoutes);
app.use("/api/tenants", tenantRoutes);
app.use("/api/admin/crud", crudRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/receipts", receiptRoutes);
app.use("/api/branches", branchRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/promotions", promotionsRoutes);

// Platform routes (single router — handles plans, features, tenants, analytics)
app.use("/api/platform", platformNewRouter);
app.use("/api/platform", tenantVisibilityRoutes);
app.use("/api/receivables", receivablesRouter);
app.use("/api/payables", payablesRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/rentals", rentalsRouter);
app.use("/api/property-management", propertyManagementRouter);
app.use("/api/returns", returnsRouter);
app.use("/api/accounting", accountingRouter);

// Phase 1 HR Core API routes
app.use("/api/hr/positions", positionRoutes);
app.use("/api/hr/departments", departmentRoutes);
app.use("/api/hr/units", unitRoutes);
app.use("/api/hr/teams", teamRoutes);
app.use("/api/hr/employees", employeeRoutes);
app.use("/api/hr/contracts", contractRoutes);
app.use("/api/hr/documents", documentRoutes);
app.use("/api/hr/salary-history", salaryHistoryRoutes);
app.use("/api/hr/employment-history", employmentHistoryRoutes);
app.use("/api/hr/config", hrConfigRoutes);
app.use("/api/hr/payroll", hrPayrollRoutes);
app.use("/api/hr/salary-advances", hrSalaryAdvancesRoutes);

// Phase 2 HR Attendance, Shift, Leave API routes
app.use("/api/hr", attendanceRoutes);
app.use("/api/hr", shiftRoutes);
app.use("/api/hr", leaveRoutes);

// HR dashboard and backwards-compatible HR routes. Keep this after the specific
// module routers so legacy endpoints do not shadow the real HR APIs.
app.use("/api/hr", hrRouter);

app.use("/api/transfers", transfersRouter);
app.use("/api/storehouses", storehousesRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/messages", businessMessagesRouter);
app.use("/api/network", jibuNetworkRouter);
app.use("/api/chat", chatRouter);
app.use("/api/push", pushRouter);
app.use("/api/integrations", integrationsRouter);
app.use("/api/restaurant", restaurantRouter);
app.use("/api/fuel", fuelRouter);
app.use("/api/manufacturing", manufacturingRouter);
app.use("/api/agriculture", agricultureRouter);
app.use("/api/service", ensureServiceModuleSchema, serviceRouter);
app.use("/api/salon", salonRouter);
app.use("/api/clinic", clinicRouter);
app.use("/api/hospital", hospitalRouter);
app.use("/api/pharmacy", pharmacyRouter);
app.use("/api/financial-services", financialServicesRouter);
app.use("/api/school", schoolRouter);
app.use("/api/referrals", referralRoutes);
app.use("/api/user-guide", userGuideRoutes);
app.use("/api/widgets", widgetsRouter);
app.use("/api/credit-debit-notes", creditDebitNotesRouter);
app.use("/api/procurement", procurementRouter);
app.use("/api/currencies", currenciesRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/platform/payments", platformPaymentsRouter);
app.use("/api/sms", smsRouter);
app.use("/api/platform/sms", platformSmsRouter);
app.use("/api/email-marketing", emailMarketingRouter);
app.use("/api/email-sender", emailSenderRouter);

// 404
app.use("/{*path}", (req, res) => {
  res.status(404).json({ error: "Route not found", path: req.originalUrl });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  const status = Number(err.status) >= 400 && Number(err.status) < 500 ? Number(err.status) : 500;
  res.status(status).json({ error: status === 500 ? "Internal server error" : "Request could not be processed" });
});

// Prevent crashes from unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// Prevent crashes from uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

let shutdownStarted = false;
async function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`${signal} received; draining HTTP requests.`);
  clearInterval(trashExpiryTimer);
  clearInterval(propertyRentAutomationTimer);
  clearInterval(plannerReminderTimer);
  clearInterval(emailCampaignTimer);
  clearInterval(restaurantOrderSweepTimer);
  clearTimeout(propertyRentAutomationInitialTimeout);
  clearTimeout(plannerReminderInitialTimeout);
  clearTimeout(emailCampaignInitialTimeout);
  clearTimeout(restaurantOrderSweepInitialTimeout);

  const forceExit = setTimeout(() => {
    console.error('Graceful shutdown timed out.');
    process.exit(1);
  }, 25000);
  forceExit.unref();

  server.close(async (error) => {
    clearTimeout(forceExit);
    await Promise.allSettled([...scheduledTaskRuns]);
    try {
      await prisma.$disconnect();
    } catch (disconnectError) {
      console.error('Database disconnect failed:', disconnectError.message);
    }
    if (error) {
      console.error('HTTP server shutdown failed:', error.message);
      process.exit(1);
    }
    process.exit(0);
  });
  server.closeIdleConnections?.();
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
