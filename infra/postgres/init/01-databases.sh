#!/bin/sh
# Exécuté une seule fois, à la création du volume.
# Un rôle et une base par application : ni l'API ni Keycloak n'utilisent le superutilisateur.
set -eu

create() {
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" \
    -v role="$1" -v password="$2" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role', :'password') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'role', :'role') \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', :'role') \gexec
SQL
}

create citipod "$CITIPOD_DB_PASSWORD"
create keycloak "$KEYCLOAK_DB_PASSWORD"

# Rôle utilisé par l'API et le worker. Il ne possède aucune table : les politiques de
# cloisonnement (Row-Level Security) s'appliquent donc toujours à lui. Ses droits sont
# accordés par les migrations, que « citipod », propriétaire, est seul à exécuter.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" -v password="$CITIPOD_APP_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE citipod_app LOGIN NOBYPASSRLS PASSWORD %L', :'password') \gexec
GRANT CONNECT ON DATABASE citipod TO citipod_app;
SQL
