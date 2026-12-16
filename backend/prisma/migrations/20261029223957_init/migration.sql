-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'MANAGER', 'ATTENDANT');

-- CreateEnum
CREATE TYPE "PumpStatus" AS ENUM ('ACTIVE', 'OUT_OF_SERVICE');

-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('SCHEDULED', 'ACTIVE', 'CLOSED', 'RECONCILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'MOBILE_MONEY', 'CARD');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('LOW_STOCK', 'FUEL_DELIVERY', 'SHIFT_STARTED', 'SHIFT_ENDED', 'SHIFT_RECONCILIATION', 'SALE_RECORDED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelType" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "currentUnitPrice" DECIMAL(12,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelTank" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "fuelTypeId" UUID NOT NULL,
    "capacityLitres" DECIMAL(12,3) NOT NULL,
    "currentQuantityLitres" DECIMAL(12,3) NOT NULL,
    "lowStockThresholdLitres" DECIMAL(12,3) NOT NULL,
    "lowStockAlerted" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FuelTank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pump" (
    "id" UUID NOT NULL,
    "pumpNumber" INTEGER NOT NULL,
    "tankId" UUID NOT NULL,
    "fuelTypeId" UUID NOT NULL,
    "status" "PumpStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pump_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelDelivery" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "tankId" UUID NOT NULL,
    "fuelTypeId" UUID NOT NULL,
    "quantityLitres" DECIMAL(12,3) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "totalCost" DECIMAL(14,2) NOT NULL,
    "invoiceReference" TEXT NOT NULL,
    "deliveredAt" TIMESTAMP(3) NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "attendantId" UUID NOT NULL,
    "assignedByUserId" UUID NOT NULL,
    "status" "ShiftStatus" NOT NULL DEFAULT 'SCHEDULED',
    "scheduledStartAt" TIMESTAMP(3) NOT NULL,
    "scheduledEndAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "openingMeterReading" DECIMAL(14,3),
    "closingMeterReading" DECIMAL(14,3),
    "totalLitresSold" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "totalSalesAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftReconciliation" (
    "id" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "reconciledByUserId" UUID NOT NULL,
    "meterLitres" DECIMAL(14,3) NOT NULL,
    "recordedLitres" DECIMAL(14,3) NOT NULL,
    "litresDiscrepancy" DECIMAL(14,3) NOT NULL,
    "recordedAmount" DECIMAL(14,2) NOT NULL,
    "reconciliationNote" TEXT,
    "reconciledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShiftReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sale" (
    "id" UUID NOT NULL,
    "saleReference" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "shiftId" UUID NOT NULL,
    "pumpId" UUID NOT NULL,
    "fuelTypeId" UUID NOT NULL,
    "quantityLitres" DECIMAL(12,3) NOT NULL,
    "unitPriceAtSale" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL,
    "soldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "recipientUserId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "relatedEntityType" TEXT,
    "relatedEntityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "FuelType_name_key" ON "FuelType"("name");

-- CreateIndex
CREATE UNIQUE INDEX "FuelType_code_key" ON "FuelType"("code");

-- CreateIndex
CREATE UNIQUE INDEX "FuelTank_name_key" ON "FuelTank"("name");

-- CreateIndex
CREATE INDEX "FuelTank_fuelTypeId_idx" ON "FuelTank"("fuelTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "Pump_pumpNumber_key" ON "Pump"("pumpNumber");

-- CreateIndex
CREATE INDEX "Pump_tankId_idx" ON "Pump"("tankId");

-- CreateIndex
CREATE INDEX "Pump_fuelTypeId_idx" ON "Pump"("fuelTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_name_key" ON "Supplier"("name");

-- CreateIndex
CREATE INDEX "FuelDelivery_deliveredAt_idx" ON "FuelDelivery"("deliveredAt");

-- CreateIndex
CREATE INDEX "FuelDelivery_tankId_idx" ON "FuelDelivery"("tankId");

-- CreateIndex
CREATE UNIQUE INDEX "FuelDelivery_supplierId_invoiceReference_key" ON "FuelDelivery"("supplierId", "invoiceReference");

-- CreateIndex
CREATE INDEX "Shift_attendantId_status_idx" ON "Shift"("attendantId", "status");

-- CreateIndex
CREATE INDEX "Shift_status_idx" ON "Shift"("status");

-- CreateIndex
CREATE INDEX "Shift_scheduledStartAt_idx" ON "Shift"("scheduledStartAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftReconciliation_shiftId_key" ON "ShiftReconciliation"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "Sale_saleReference_key" ON "Sale"("saleReference");

-- CreateIndex
CREATE UNIQUE INDEX "Sale_idempotencyKey_key" ON "Sale"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Sale_soldAt_idx" ON "Sale"("soldAt");

-- CreateIndex
CREATE INDEX "Sale_shiftId_idx" ON "Sale"("shiftId");

-- CreateIndex
CREATE INDEX "Sale_pumpId_idx" ON "Sale"("pumpId");

-- CreateIndex
CREATE INDEX "Sale_fuelTypeId_idx" ON "Sale"("fuelTypeId");

-- CreateIndex
CREATE INDEX "Notification_recipientUserId_isRead_createdAt_idx" ON "Notification"("recipientUserId", "isRead", "createdAt");

-- AddForeignKey
ALTER TABLE "FuelTank" ADD CONSTRAINT "FuelTank_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pump" ADD CONSTRAINT "Pump_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pump" ADD CONSTRAINT "Pump_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelDelivery" ADD CONSTRAINT "FuelDelivery_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelDelivery" ADD CONSTRAINT "FuelDelivery_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "FuelTank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelDelivery" ADD CONSTRAINT "FuelDelivery_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelDelivery" ADD CONSTRAINT "FuelDelivery_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_attendantId_fkey" FOREIGN KEY ("attendantId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftReconciliation" ADD CONSTRAINT "ShiftReconciliation_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftReconciliation" ADD CONSTRAINT "ShiftReconciliation_reconciledByUserId_fkey" FOREIGN KEY ("reconciledByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_pumpId_fkey" FOREIGN KEY ("pumpId") REFERENCES "Pump"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_fuelTypeId_fkey" FOREIGN KEY ("fuelTypeId") REFERENCES "FuelType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity constraints (enforced by PostgreSQL itself)
-- ---------------------------------------------------------------------------

-- Stock can never be negative or exceed tank capacity.
ALTER TABLE "FuelTank"
  ADD CONSTRAINT "FuelTank_quantity_range_chk"
  CHECK ("currentQuantityLitres" >= 0 AND "currentQuantityLitres" <= "capacityLitres");
ALTER TABLE "FuelTank"
  ADD CONSTRAINT "FuelTank_capacity_positive_chk" CHECK ("capacityLitres" > 0);
ALTER TABLE "FuelTank"
  ADD CONSTRAINT "FuelTank_threshold_range_chk"
  CHECK ("lowStockThresholdLitres" >= 0 AND "lowStockThresholdLitres" <= "capacityLitres");

ALTER TABLE "FuelType" ADD CONSTRAINT "FuelType_price_positive_chk" CHECK ("currentUnitPrice" > 0);

ALTER TABLE "Sale"
  ADD CONSTRAINT "Sale_amounts_chk"
  CHECK ("quantityLitres" > 0 AND "unitPriceAtSale" > 0 AND "totalAmount" >= 0);

ALTER TABLE "FuelDelivery"
  ADD CONSTRAINT "FuelDelivery_amounts_chk"
  CHECK ("quantityLitres" > 0 AND "unitCost" >= 0 AND "totalCost" >= 0);

ALTER TABLE "Shift"
  ADD CONSTRAINT "Shift_window_chk" CHECK ("scheduledEndAt" > "scheduledStartAt");
ALTER TABLE "Shift"
  ADD CONSTRAINT "Shift_meter_chk"
  CHECK ("closingMeterReading" IS NULL OR "openingMeterReading" IS NULL OR "closingMeterReading" >= "openingMeterReading");

-- An attendant can have at most one ACTIVE shift at any time (race-proof).
CREATE UNIQUE INDEX "Shift_one_active_per_attendant_idx"
  ON "Shift" ("attendantId") WHERE "status" = 'ACTIVE';
