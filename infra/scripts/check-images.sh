#!/bin/sh
# Échoue si une image de production tourne en root ou n'a pas de HEALTHCHECK.
set -eu
status=0
for name in api api-migrate citizen operator admin ocr voice device-agent; do
  image="citipod/$name:${TAG:-local}"
  uid=$(docker run --rm --entrypoint id "$image" -u)
  health=$(docker image inspect "$image" --format '{{if .Config.Healthcheck}}oui{{else}}non{{end}}')
  result=OK
  [ "$uid" != 0 ] || result=ECHEC
  # Le conteneur de migration est éphémère : pas de HEALTHCHECK attendu.
  [ "$health" = oui ] || [ "$name" = api-migrate ] || result=ECHEC
  [ "$result" = OK ] || status=1
  printf '%-6s %-28s uid=%-6s healthcheck=%s\n' "$result" "$image" "$uid" "$health"
done
exit $status
