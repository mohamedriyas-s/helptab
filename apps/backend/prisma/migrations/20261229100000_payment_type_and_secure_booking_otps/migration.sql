-- 1. A booking can have a second payment, for the extra charge.
CREATE TYPE "PaymentType" AS ENUM ('BOOKING', 'ADDITIONAL');

ALTER TABLE "payments" ADD COLUMN "type" "PaymentType" NOT NULL DEFAULT 'BOOKING';

-- DropIndex
DROP INDEX "payments_booking_id_key";

-- CreateIndex
CREATE UNIQUE INDEX "payments_booking_id_type_key" ON "payments"("booking_id", "type");

-- 2. Start and completion codes: room for the encrypted value, expiry and number of renewals.
ALTER TABLE "bookings"
  ALTER COLUMN "start_otp" SET DATA TYPE TEXT,
  ALTER COLUMN "completion_otp" SET DATA TYPE TEXT,
  ADD COLUMN "start_otp_expires_at" TIMESTAMP(3),
  ADD COLUMN "start_otp_resend_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "completion_otp_expires_at" TIMESTAMP(3),
  ADD COLUMN "completion_otp_resend_count" INTEGER NOT NULL DEFAULT 0;
