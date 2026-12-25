#!/bin/sh
# Tests d'intégration de l'API sur un PostgreSQL jetable, avec les vraies migrations.
# Indépendant de la pile de développement. Exige l'image citipod-checks.
set -eu
cd "$(dirname "$0")/../.."
name="citipod-it-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1; docker network rm "$name" >/dev/null 2>&1' EXIT
docker network create "$name" >/dev/null
# Mots de passe sans valeur : la base est en mémoire, isolée et détruite à la fin.
docker run -d --name "$name" --network "$name" --network-alias postgres --memory 512m \
  --tmpfs /var/lib/postgresql -v "$PWD/infra/postgres/init:/docker-entrypoint-initdb.d:ro" \
  -e POSTGRES_PASSWORD=test -e CITIPOD_DB_PASSWORD=test -e CITIPOD_APP_DB_PASSWORD=test \
  -e KEYCLOAK_DB_PASSWORD=test postgres:18.7-alpine3.25 >/dev/null
tries=0
until docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || { docker logs "$name"; exit 1; }
  sleep 0.5
done
docker run --rm --network "$name" --memory 2g -w /repo/apps/api \
  -e OWNER_DATABASE_URL=postgresql://citipod:test@postgres:5432/citipod \
  -e DATABASE_URL=postgresql://citipod_app:test@postgres:5432/citipod \
  citipod-checks sh -c '
    pnpm --dir /repo turbo run generate build --filter=@citipod/api --output-logs=errors-only &&
    DATABASE_URL=$OWNER_DATABASE_URL node_modules/.bin/prisma migrate deploy >/dev/null &&
    { DATABASE_URL=$OWNER_DATABASE_URL node_modules/.bin/prisma migrate diff --exit-code \
        --from-config-datasource --to-schema prisma/schema.prisma ||
      { echo "Les migrations ne correspondent pas à schema.prisma"; exit 1; }; } &&
    NODE_OPTIONS="--experimental-vm-modules --disable-warning=ExperimentalWarning" \
      node_modules/.bin/jest --config jest.integration.config.js --runInBand'
