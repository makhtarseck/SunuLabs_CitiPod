ALTER TYPE "AttachmentKind" ADD VALUE 'DELIVERED';
CREATE TYPE "TransmissionStatus" AS ENUM ('PENDING', 'SENT', 'DONE', 'FAILED');

ALTER TABLE "Administration" ADD COLUMN "connector" TEXT;
ALTER TABLE "Terminal" ADD COLUMN "agentVersion" TEXT;
ALTER TABLE "Session" ADD COLUMN "deliveredCaseId" UUID;
ALTER TABLE "Session" ADD CONSTRAINT "Session_deliveredCaseId_fkey"
  FOREIGN KEY ("deliveredCaseId") REFERENCES "Case"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Session_deliveredCaseId_idx" ON "Session"("deliveredCaseId");
CREATE INDEX "Session_createdAt_idx" ON "Session"("createdAt");

CREATE TABLE "Transmission" (
  "id" UUID NOT NULL,
  "administrationId" UUID NOT NULL,
  "caseId" UUID NOT NULL,
  "connector" TEXT NOT NULL,
  "status" "TransmissionStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "errorCode" TEXT,
  "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Transmission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Transmission_caseId_key" ON "Transmission"("caseId");
CREATE INDEX "Transmission_administrationId_status_idx" ON "Transmission"("administrationId", "status");
CREATE INDEX "Transmission_status_nextAttemptAt_idx" ON "Transmission"("status", "nextAttemptAt");
ALTER TABLE "Transmission" ADD CONSTRAINT "Transmission_administrationId_fkey"
  FOREIGN KEY ("administrationId") REFERENCES "Administration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Transmission" ADD CONSTRAINT "Transmission_caseId_fkey"
  FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transmission" ENABLE ROW LEVEL SECURITY;
CREATE POLICY administration_scope ON "Transmission"
  USING ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]))
  WITH CHECK ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]));
