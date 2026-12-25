ALTER TABLE "Service" ADD COLUMN "requiredDocuments" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Service" ADD COLUMN "feeAmount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Service" ADD CONSTRAINT "Service_feeAmount_check" CHECK ("feeAmount" >= 0);
