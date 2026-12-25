#!/bin/sh
# Écrit /tmp/config.json à partir de l'environnement. Arrête le conteneur si une valeur manque.
set -eu

entry() {
  case "$2" in
    '' | *[!A-Za-z0-9:/._-]*)
      echo "Configuration invalide : $1 est absent ou contient un caractère interdit" >&2
      exit 1
      ;;
  esac
  printf '"%s":"%s"' "$1" "$2"
}

{
  printf '{'
  entry apiUrl "${API_URL:-}"
  if [ -n "${AGENT_URL:-}" ]; then printf ','; entry agentUrl "$AGENT_URL"; fi
  if [ "${AUTH_REQUIRED:-false}" = true ]; then
    printf ','; entry keycloakUrl "${KEYCLOAK_URL:-}"
    printf ','; entry keycloakRealm "${KEYCLOAK_REALM:-}"
    printf ','; entry keycloakClientId "${KEYCLOAK_CLIENT_ID:-}"
  fi
  printf '}\n'
} > /tmp/config.json
