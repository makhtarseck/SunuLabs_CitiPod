-- La photo d'une pièce est prise par l'écran de la borne : aucun périphérique de l'agent n'est concerné.
ALTER TABLE "DeviceCommand" ALTER COLUMN "peripheralId" DROP NOT NULL;

-- Une seule demande de photo à la fois dans une session.
CREATE UNIQUE INDEX "DeviceCommand_one_photograph_per_session" ON "DeviceCommand"("sessionId")
  WHERE "operation" = 'photograph'
    AND "status" NOT IN ('COMPLETED', 'DEVICE_UNAVAILABLE', 'REFUSED', 'FAILED', 'EXPIRED');
