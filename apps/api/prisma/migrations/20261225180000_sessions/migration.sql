ALTER TABLE "User" ADD COLUMN "availableSince" TIMESTAMPTZ(3),
ADD COLUMN "lastSeenAt" TIMESTAMPTZ(3);

ALTER TABLE "Session" ADD COLUMN "resumeState" "SessionState",
ADD COLUMN "stateChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

-- Isolation des sessions, garantie par la base même en cas d'erreur dans le code.
-- Pendant SESSION_CLOSING, la borne se nettoie mais l'opérateur est déjà libre.
CREATE UNIQUE INDEX "Session_active_terminal" ON "Session"("terminalId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX "Session_active_operator" ON "Session"("operatorId")
  WHERE "endedAt" IS NULL AND "state" <> 'SESSION_CLOSING';
