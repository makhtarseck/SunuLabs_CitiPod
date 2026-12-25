-- Les valeurs extraites utilisent les colonnes déjà prévues (source, confidence, validationStatus).
ALTER TABLE "FormInstance" ADD COLUMN "voiceEnabled" BOOLEAN NOT NULL DEFAULT false;
