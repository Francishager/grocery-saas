ALTER TABLE "plans" ADD COLUMN "installmentOptions" JSONB;

CREATE TABLE "subscription_payment_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "paymentId" TEXT,
    "requestedById" TEXT,
    "requestedByEmail" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_payment_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscription_payment_requests_tenantId_status_idx"
ON "subscription_payment_requests"("tenantId", "status");

ALTER TABLE "subscription_payment_requests"
ADD CONSTRAINT "subscription_payment_requests_tenantId_fkey"
FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
