import prisma from '../db.js';

try {
  await prisma.$executeRawUnsafe('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "tipAmount" DOUBLE PRECISION NOT NULL DEFAULT 0');
  await prisma.$executeRawUnsafe('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "bookingSource" TEXT NOT NULL DEFAULT \'staff\'');
  await prisma.$executeRawUnsafe('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "reminderSentAt" TIMESTAMP(3)');
  await prisma.$executeRawUnsafe('ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "packagePurchaseId" TEXT');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_working_hours (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "technicianId" TEXT NOT NULL REFERENCES service_technicians(id) ON DELETE CASCADE,
      "dayOfWeek" INTEGER NOT NULL,
      "startTime" TEXT NOT NULL,
      "endTime" TEXT NOT NULL,
      "breakStart" TEXT,
      "breakEnd" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS salon_working_hours_technician_day_key ON salon_working_hours("technicianId", "dayOfWeek")');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_working_hours_tenant_technician_idx ON salon_working_hours("tenantId", "technicianId")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_time_offs (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "technicianId" TEXT NOT NULL REFERENCES service_technicians(id) ON DELETE CASCADE,
      "startDate" TIMESTAMP(3) NOT NULL,
      "endDate" TIMESTAMP(3) NOT NULL,
      reason TEXT,
      "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
      "createdByUserId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_time_offs_tenant_technician_start_idx ON salon_time_offs("tenantId", "technicianId", "startDate")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_booking_settings (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
      "onlineBookingEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
      "bookingWindowDays" INTEGER NOT NULL DEFAULT 30,
      "slotIntervalMinutes" INTEGER NOT NULL DEFAULT 30,
      "minAdvanceMinutes" INTEGER NOT NULL DEFAULT 120,
      "allowStylistChoice" BOOLEAN NOT NULL DEFAULT TRUE,
      "autoAssignChair" BOOLEAN NOT NULL DEFAULT FALSE,
      "bookingInstructions" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_waitlist_entries (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      "customerId" TEXT REFERENCES customers(id) ON DELETE SET NULL,
      "productId" TEXT REFERENCES products(id) ON DELETE SET NULL,
      "customerName" TEXT NOT NULL,
      "customerPhone" TEXT,
      "customerEmail" TEXT,
      "preferredDate" TIMESTAMP(3),
      "preferredTime" TEXT,
      "notes" TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      source TEXT NOT NULL DEFAULT 'online',
      "staffNotes" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_waitlist_entries_tenant_status_idx ON salon_waitlist_entries("tenantId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_waitlist_entries_tenant_preferred_idx ON salon_waitlist_entries("tenantId", "preferredDate")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_service_packages (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "branchId" TEXT REFERENCES branches(id) ON DELETE SET NULL,
      "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      "sessionsTotal" INTEGER NOT NULL,
      price DOUBLE PRECISION NOT NULL,
      "validityDays" INTEGER,
      "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_service_packages_tenant_active_idx ON salon_service_packages("tenantId", "isActive")');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_package_purchases (
      id TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      "packageId" TEXT NOT NULL REFERENCES salon_service_packages(id) ON DELETE CASCADE,
      "customerId" TEXT REFERENCES customers(id) ON DELETE SET NULL,
      "customerName" TEXT NOT NULL,
      "customerPhone" TEXT,
      "customerEmail" TEXT,
      "sessionsTotal" INTEGER NOT NULL,
      "sessionsRemaining" INTEGER NOT NULL,
      price DOUBLE PRECISION NOT NULL,
      "paymentMethod" TEXT,
      "paymentStatus" TEXT NOT NULL DEFAULT 'paid',
      status TEXT NOT NULL DEFAULT 'active',
      "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" TIMESTAMP(3),
      notes TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_package_purchases_tenant_customer_status_idx ON salon_package_purchases("tenantId", "customerId", status)');
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_package_purchases_tenant_status_idx ON salon_package_purchases("tenantId", status)');

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS salon_package_redemptions (
      id TEXT PRIMARY KEY,
      "purchaseId" TEXT NOT NULL REFERENCES salon_package_purchases(id) ON DELETE CASCADE,
      "appointmentId" TEXT NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
      "redeemedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS salon_package_redemptions_purchase_idx ON salon_package_redemptions("purchaseId")');

  const permissionColumns = [
    'canViewSalonPackages', 'canManageSalonPackages', 'canCreateSalonPackages', 'canEditSalonPackages', 'canRecordSalonPackagePurchase', 'canCancelSalonPackagePurchase', 'canViewSalonReports',
  ];
  for (const column of permissionColumns) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_permissions ADD COLUMN IF NOT EXISTS "${column}" BOOLEAN NOT NULL DEFAULT FALSE`);
  }

  for (const feature of [
    { name: 'salon.online_booking', displayName: 'Online Booking', description: 'Public booking page with real-time stylist availability, booking settings and a customer waitlist.' },
    { name: 'salon.packages', displayName: 'Service Packages', description: 'Sell prepaid session packages and redeem them against completed salon appointments.' },
    { name: 'salon.booking_reminders', displayName: 'Booking Reminders', description: 'Email appointment reminders sent before scheduled salon visits.' },
    { name: 'salon.analytics', displayName: 'Salon Analytics', description: 'Stylist performance and chair utilization reports for the salon.' },
  ]) {
    await prisma.feature.upsert({
      where: { name: feature.name },
      create: { ...feature, module: 'salon_spa', category: 'module', isActive: true },
      update: { ...feature, module: 'salon_spa', category: 'module', isActive: true },
    });
  }
  console.log('Salon advanced schema, permissions and feature definitions are ready.');
} catch (error) {
  console.error('Unable to prepare salon advanced schema:', error.code || error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
