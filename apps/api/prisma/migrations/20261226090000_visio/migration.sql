ALTER TABLE "Session" ADD COLUMN "videoRoom" TEXT,
ADD COLUMN "guestId" UUID,
ADD COLUMN "guestInvitedAt" TIMESTAMPTZ(3),
ADD COLUMN "guestJoinedAt" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "Session_videoRoom_key" ON "Session"("videoRoom");
CREATE INDEX "Session_guestId_idx" ON "Session"("guestId");
ALTER TABLE "Session" ADD CONSTRAINT "Session_guestId_fkey"
  FOREIGN KEY ("guestId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Session_active_guest" ON "Session"("guestId") WHERE "endedAt" IS NULL;

-- Les accompagnements en cours pendant la mise à jour reçoivent aussi une salle.
UPDATE "Session" SET "videoRoom" = 'citipod-' || gen_random_uuid()
  WHERE "endedAt" IS NULL AND "operatorId" IS NOT NULL AND "state" <> 'SESSION_CLOSING';
