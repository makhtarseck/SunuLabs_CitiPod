CREATE TYPE "FormHolder" AS ENUM ('CITIZEN', 'OPERATOR');
ALTER TYPE "FieldSource" ADD VALUE 'DEFAULT' BEFORE 'CITIZEN';

ALTER TABLE "FormInstance" ADD COLUMN "holder" "FormHolder" NOT NULL DEFAULT 'CITIZEN',
ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "confirmedAt" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "FormVersion_one_draft" ON "FormVersion"("templateId") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "FormVersion_one_published" ON "FormVersion"("templateId")
  WHERE "status" = 'PUBLISHED';

CREATE TABLE "FieldChange" (
  "id" UUID NOT NULL,
  "administrationId" UUID NOT NULL,
  "formInstanceId" UUID NOT NULL,
  "fieldKey" TEXT NOT NULL,
  "value" JSONB,
  "source" "FieldSource" NOT NULL,
  "confidence" DECIMAL(4,3),
  "validationStatus" "ValidationStatus" NOT NULL,
  "revision" INTEGER NOT NULL,
  "actorId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "FieldChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FieldChange_administrationId_idx" ON "FieldChange"("administrationId");
CREATE INDEX "FieldChange_formInstanceId_id_idx" ON "FieldChange"("formInstanceId", "id");
ALTER TABLE "FieldChange" ADD CONSTRAINT "FieldChange_administrationId_fkey"
  FOREIGN KEY ("administrationId") REFERENCES "Administration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FieldChange" ADD CONSTRAINT "FieldChange_formInstanceId_fkey"
  FOREIGN KEY ("formInstanceId") REFERENCES "FormInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ajout et suppression (fin de conservation), jamais de réécriture.
REVOKE UPDATE ON "FieldChange" FROM citipod_app;
ALTER TABLE "FieldChange" ENABLE ROW LEVEL SECURITY;
CREATE POLICY administration_scope ON "FieldChange"
  USING ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]))
  WITH CHECK ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]));

-- Une version publiée ne change plus : les formulaires remplis y font référence.
CREATE FUNCTION form_version_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND NEW."definition" IS DISTINCT FROM OLD."definition" THEN
    RAISE EXCEPTION 'Une version publiée ne peut pas être modifiée';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER form_version_frozen BEFORE UPDATE ON "FormVersion"
  FOR EACH ROW EXECUTE FUNCTION form_version_frozen();
