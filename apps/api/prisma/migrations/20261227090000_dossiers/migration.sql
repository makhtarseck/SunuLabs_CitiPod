CREATE TYPE "AttachmentKind" AS ENUM ('FIELD', 'SUPPORTING');

ALTER TABLE "Service" ADD COLUMN "validationRequired" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Case" ADD COLUMN "statusNote" TEXT,
ADD COLUMN "savedAt" TIMESTAMPTZ(3),
ADD COLUMN "receipt" JSONB;

-- Aucune pièce n'a encore pu être déposée : la table est vide.
ALTER TABLE "Attachment" DROP COLUMN "kind",
ADD COLUMN "kind" "AttachmentKind" NOT NULL,
ADD COLUMN "code" TEXT NOT NULL;
DROP INDEX "Attachment_caseId_idx";
CREATE UNIQUE INDEX "Attachment_caseId_kind_code_key" ON "Attachment"("caseId", "kind", "code");

-- Un formulaire appartient désormais toujours à un dossier. Ceux d'avant étaient temporaires :
-- ils disparaissaient déjà avec leur session.
DELETE FROM "FormInstance" WHERE "caseId" IS NULL;
DROP INDEX "FormInstance_caseId_idx";
ALTER TABLE "FormInstance" ALTER COLUMN "caseId" SET NOT NULL,
ADD COLUMN "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "FormInstance_caseId_key" ON "FormInstance"("caseId");
