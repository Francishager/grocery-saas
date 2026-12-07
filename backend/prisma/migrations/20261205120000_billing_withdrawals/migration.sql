CREATE TABLE "billing_withdrawals" (
    "id" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'UGX',
    "msisdn" TEXT NOT NULL,
    "networkProvider" TEXT,
    "reference" TEXT NOT NULL,
    "internalReference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "failureReason" TEXT,
    "notes" TEXT,
    "requestedById" TEXT,
    "requestedByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "billing_withdrawals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "billing_withdrawals_reference_key" ON "billing_withdrawals"("reference");

CREATE INDEX "billing_withdrawals_status_createdAt_idx"
ON "billing_withdrawals"("status", "createdAt");
