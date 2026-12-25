-- Identité Keycloak des bornes. Les bornes existantes reçoivent un identifiant dérivé du code.
ALTER TABLE "Terminal" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Terminal" ADD COLUMN "keycloakClientId" TEXT;
UPDATE "Terminal" SET "keycloakClientId" = 'terminal-' || lower("code");
ALTER TABLE "Terminal" ALTER COLUMN "keycloakClientId" SET NOT NULL;
CREATE UNIQUE INDEX "Terminal_keycloakClientId_key" ON "Terminal"("keycloakClientId");

-- ---------------------------------------------------------------------------
-- Droits du rôle applicatif, qui n'est propriétaire d'aucune table.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO citipod_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO citipod_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO citipod_app;
REVOKE ALL ON "_prisma_migrations" FROM citipod_app;
-- Le journal d'audit est en ajout seul.
REVOKE UPDATE, DELETE ON "AuditEvent" FROM citipod_app;

-- ---------------------------------------------------------------------------
-- Contexte d'accès, posé par l'API au début de chaque transaction (set_config local).
-- Sans contexte, ces fonctions n'autorisent rien : un oubli dans le code bloque l'accès.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_is_platform() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;

CREATE FUNCTION app_administrations() RETURNS uuid[] LANGUAGE sql STABLE AS
  $$ SELECT coalesce(string_to_array(nullif(current_setting('app.administrations', true), ''), ',')::uuid[], '{}') $$;

CREATE FUNCTION app_terminal() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.terminal', true), '')::uuid $$;

-- Règle commune : la plateforme voit tout, un membre du personnel voit ses administrations.
-- Une ligne sans administration n'est donc visible que de la plateforme.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'User', 'OperatorAuthorization', 'Service', 'Queue', 'Session', 'FormTemplate', 'FormVersion',
    'FormInstance', 'FieldValue', 'Case', 'Attachment', 'DeviceCommand'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY administration_scope ON %I '
      'USING ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[])) '
      'WITH CHECK ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]))', t);
  END LOOP;
END $$;

-- Bornes : catalogue actif en lecture, et uniquement leurs propres sessions et commandes.
CREATE POLICY terminal_catalog ON "Service" FOR SELECT
  USING ((SELECT app_terminal()) IS NOT NULL AND "isActive");
CREATE POLICY terminal_session ON "Session"
  USING ("terminalId" = (SELECT app_terminal()))
  WITH CHECK ("terminalId" = (SELECT app_terminal()));
CREATE POLICY terminal_command_read ON "DeviceCommand" FOR SELECT
  USING ("terminalId" = (SELECT app_terminal()));
CREATE POLICY terminal_command_update ON "DeviceCommand" FOR UPDATE
  USING ("terminalId" = (SELECT app_terminal()))
  WITH CHECK ("terminalId" = (SELECT app_terminal()));

-- Administrations : noms lisibles par toute identité connue, modification par la plateforme.
ALTER TABLE "Administration" ENABLE ROW LEVEL SECURITY;
CREATE POLICY administration_read ON "Administration" FOR SELECT
  USING ((SELECT app_is_platform()) OR "id" = ANY ((SELECT app_administrations())::uuid[])
    OR ((SELECT app_terminal()) IS NOT NULL AND "isActive"));
CREATE POLICY administration_write ON "Administration"
  USING ((SELECT app_is_platform())) WITH CHECK ((SELECT app_is_platform()));

-- Audit : chacun peut ajouter une trace dans son périmètre, ou une trace sans administration.
ALTER TABLE "AuditEvent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_read ON "AuditEvent" FOR SELECT
  USING ((SELECT app_is_platform()) OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]));
CREATE POLICY audit_insert ON "AuditEvent" FOR INSERT
  WITH CHECK ((SELECT app_is_platform()) OR "administrationId" IS NULL
    OR "administrationId" = ANY ((SELECT app_administrations())::uuid[]));
