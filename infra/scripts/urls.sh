#!/bin/sh
# Affiche les adresses locales ; avec --accounts, affiche aussi le mot de passe de test.
set -eu
cd "$(dirname "$0")/../.."
value() { sed -n "s/^$1=//p" .env; }

if [ "${1:-}" = --accounts ]; then
  echo "Comptes de test : super_admin, agency_admin, supervisor, technician, operator, operator_mutualise"
  echo "Mot de passe    : $(value DEV_USERS_PASSWORD)"
  echo "Console Keycloak : admin / $(value KEYCLOAK_ADMIN_PASSWORD)"
  exit 0
fi
cat <<TXT

  Citoyen      $(value PUBLIC_CITIZEN_URL)
  Console      $(value PUBLIC_OPERATOR_URL)
  Back-office  $(value PUBLIC_ADMIN_URL)
  API          $(value PUBLIC_API_URL)/docs
  Keycloak     $(value PUBLIC_AUTH_URL)

  Comptes de test : make accounts
TXT
