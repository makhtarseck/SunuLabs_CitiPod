#!/bin/sh
# Vérifie la pile démarrée, de bout en bout. Utilisé par « make verify » et par la CI.
set -eu
cd "$(dirname "$0")/../.."
unhealthy=$(COMPOSE_PROFILES='*' docker compose -f compose.yaml -f compose.dev.yaml ps --format '{{.Service}} {{.Health}}' | grep -v ' healthy$' || true)
if [ -n "$unhealthy" ]; then echo "ECHEC  conteneurs non sains : $unhealthy"; exit 1; fi
echo "OK     tous les conteneurs démarrés sont « healthy »"

nginx=$(docker compose -f compose.yaml -f compose.dev.yaml ps -q nginx)
# Le script partage le réseau de Nginx et passe donc par le proxy, comme un navigateur.
running=$(docker compose -f compose.yaml -f compose.dev.yaml --profile frontend ps --services | tr '\n' ' ')
docker run --rm --network "container:$nginx" --env-file .env -e RUNNING="$running" \
  -v "$PWD/infra/scripts/verify.mjs:/verify.mjs:ro" citipod/api:dev node /verify.mjs
