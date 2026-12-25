ALTER TABLE "Terminal" ADD COLUMN "agentSeenAt" TIMESTAMPTZ(3);

-- Un périphérique ne reçoit une commande qu'une fois la précédente terminée.
CREATE UNIQUE INDEX "DeviceCommand_one_active_per_peripheral" ON "DeviceCommand"("peripheralId")
  WHERE "status" IN ('PENDING', 'RECEIVED', 'ACCEPTED', 'RUNNING');
