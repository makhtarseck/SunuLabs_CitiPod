#!/bin/sh
# Crée .env à partir de .env.example, avec des secrets aléatoires. Si .env existe, ajoute
# seulement les variables manquantes : aucune valeur existante n'est modifiée.
set -eu
cd "$(dirname "$0")/../.."

umask 077
[ -f .env ] || : > .env
added=0
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    [A-Z]*=*) ;;
    *) continue ;;
  esac
  name=${line%%=*}
  ! grep -q "^$name=" .env || continue
  value=${line#*=}
  [ "$value" != __GENERER__ ] || value=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  printf '%s=%s\n' "$name" "$value" >> .env
  added=$((added + 1))
done < .env.example
echo ".env : $added variable(s) ajoutée(s), les autres sont conservées. Voir .env.example."
