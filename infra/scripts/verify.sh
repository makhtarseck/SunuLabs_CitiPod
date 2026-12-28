#!/bin/sh
# Exécute un scénario de infra/scripts/e2e sur la pile démarrée (« verify » par défaut).
set -eu
cd "$(dirname "$0")/../.."
unhealthy=$(COMPOSE_PROFILES='*' docker compose -f compose.yaml -f compose.dev.yaml ps --format '{{.Service}} {{.Health}}' | grep -v ' healthy$' || true)
if [ -n "$unhealthy" ]; then echo "ECHEC  conteneurs non sains : $unhealthy"; exit 1; fi
echo "OK     tous les conteneurs démarrés sont « healthy »"

nginx=$(docker compose -f compose.yaml -f compose.dev.yaml ps -q nginx)
# Un journal d'accès qui ne serait pas le nôtre contiendrait des adresses IP et des paramètres d'URL.
if docker logs "$nginx" 2>&1 | grep -qE '" [0-9]{3} [0-9]+ "|, client: '; then
  echo "ECHEC  Nginx journalise des adresses IP"; exit 1
fi
# Le script partage le réseau de Nginx et passe donc par le proxy, comme un navigateur.
running=$(COMPOSE_PROFILES='*' docker compose -f compose.yaml -f compose.dev.yaml ps --services | tr '\n' ' ')
docker run --rm --network "container:$nginx" --env-file .env -e RUNNING="$running" \
  -v "$PWD/infra/scripts/e2e:/e2e:ro" -v "$PWD/services/voice/tests/voices:/voices:ro" citipod/api:dev node "/e2e/${1:-verify}.mjs"
