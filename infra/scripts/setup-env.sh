#!/bin/sh
# Crée .env à partir de .env.example, avec des secrets aléatoires. N'écrase jamais un .env.
set -eu
cd "$(dirname "$0")/../.."

if [ -f .env ]; then
  echo ".env existe déjà : conservé tel quel."
  exit 0
fi

umask 077
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp"' EXIT
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    \#*) printf '%s\n' "$line" ;;
    *=__GENERER__)
      secret=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
      printf '%s=%s\n' "${line%%=*}" "$secret"
      ;;
    *) printf '%s\n' "$line" ;;
  esac
done < .env.example > "$tmp"
mv "$tmp" .env
trap - EXIT
echo ".env créé avec des secrets aléatoires."
