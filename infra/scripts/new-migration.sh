#!/bin/sh
# Compare le schéma Prisma à la base de dev et écrit le SQL dans prisma/migrations.
# Le fichier est écrit par l'utilisateur courant : pas de problème de droits.
set -eu
cd "$(dirname "$0")/../.."
case "$1" in *[!a-z0-9_]*) echo "Nom : lettres minuscules, chiffres et _ seulement" >&2; exit 1 ;; esac

sql=$(docker compose -f compose.yaml -f compose.dev.yaml run --rm -T migrate \
  prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script 2>/dev/null)
case "$sql" in *'This is an empty migration'* | '') echo "Aucun changement de schéma."; exit 0 ;; esac

dir="apps/api/prisma/migrations/$(date -u +%Y%m%d%H%M%S)_$1"
mkdir "$dir"
printf '%s\n' "$sql" > "$dir/migration.sql"
echo "Créé : $dir/migration.sql"
echo "Relisez le SQL, puis : make migrate && make build"
