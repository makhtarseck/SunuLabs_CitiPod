-- Une photo attend l'accord du citoyen avant d'être proposée à l'agent.
ALTER TYPE "CommandStatus" ADD VALUE 'AWAITING_CONSENT' BEFORE 'PENDING';

-- Écrit avec les états finaux : PostgreSQL refuse d'employer une valeur ajoutée dans la même transaction.
DROP INDEX "DeviceCommand_one_active_per_peripheral";
CREATE UNIQUE INDEX "DeviceCommand_one_active_per_peripheral" ON "DeviceCommand"("peripheralId")
  WHERE "status" NOT IN ('COMPLETED', 'DEVICE_UNAVAILABLE', 'REFUSED', 'FAILED', 'EXPIRED');
