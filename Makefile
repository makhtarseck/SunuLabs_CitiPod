# Seuls Docker et Make sont nécessaires sur la machine.
SHELL := /bin/sh
.DEFAULT_GOAL := help

DEV := docker compose -f compose.yaml -f compose.dev.yaml
# Tous les profils par défaut. Version allégée : make dev PROFILES="frontend device"
PROFILES ?= frontend ai device video
comma := ,
empty :=
space := $(empty) $(empty)
export COMPOSE_PROFILES := $(subst $(space),$(comma),$(strip $(PROFILES)))
ALL := COMPOSE_PROFILES='*'
PY_SERVICES := ocr voice device-agent

.PHONY: devices help setup build dev up down logs ps migrate migration seed accounts verify e2e \
	test test-node test-integration $(PY_SERVICES:%=test-%) format images check-images reset

help: ## Affiche cette aide
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

setup: ## Crée .env avec des secrets aléatoires et construit les images de dev
	@docker compose version >/dev/null || { echo "Docker Compose est requis"; exit 1; }
	@sh infra/scripts/setup-env.sh
	@$(MAKE) --no-print-directory build

build: ## Reconstruit les images de dev (après un changement de dépendance)
	$(DEV) build

dev: up ## Démarre tout et affiche les adresses (PROFILES pour alléger)
	@sh infra/scripts/urls.sh

up:
	@test -f .env || { echo "Lancez d'abord : make setup"; exit 1; }
	$(DEV) up -d --wait --wait-timeout 300

down: ## Arrête tout, en conservant les données
	$(ALL) $(DEV) down

logs: ## Suit les journaux (make logs s=api pour un seul service)
	$(DEV) logs -f --tail=100 $(s)

ps: ## État des conteneurs
	@$(ALL) $(DEV) ps -a --format 'table {{.Service}}\t{{.Status}}'

migrate: ## Applique les migrations Prisma, sans données fictives
	$(DEV) run --rm migrate prisma migrate deploy

migration: ## Crée une migration après modification du schéma (make migration name=ajout_x)
	@test -n "$(name)" || { echo "Usage : make migration name=ajout_x"; exit 1; }
	sh infra/scripts/new-migration.sh "$(name)"

seed: ## Recharge les données fictives (sans doublons)
	$(DEV) run --rm migrate prisma db seed

accounts: ## Affiche les comptes de test
	@sh infra/scripts/urls.sh --accounts

devices: ## Cherche une imprimante et un scanner : make devices ip=192.168.1.50 do="print scan"
	@test -n "$(ip)" || { echo 'Indiquez une adresse : make devices ip=192.168.1.50'; exit 1; }
	@docker run --rm citipod/device-agent:dev python -m citipod_device_agent.check $(ip) $(do)

verify: ## Vérifie la pile démarrée : santé, connexion, rôles, WebSocket
	@sh infra/scripts/verify.sh

e2e: ## Scénarios métier sur la pile démarrée ; ils y créent des données fictives
	@for s in administration sessions video forms cases devices extraction connectors; do echo "== $$s"; sh infra/scripts/verify.sh $$s || exit 1; done

test: ## Lint, types et tests de tout le dépôt, en parallèle
	@$(MAKE) --no-print-directory -j4 --output-sync=target test-node $(PY_SERVICES:%=test-%)

test-integration: ## Tests de l'API sur un PostgreSQL jetable
	docker build -q -f infra/checks.Dockerfile -t citipod-checks .
	sh infra/scripts/test-integration.sh

test-node:
	docker build -q -f infra/checks.Dockerfile -t citipod-checks .
	docker run --rm citipod-checks sh -c "pnpm format:check && pnpm turbo run lint typecheck test --output-logs=errors-only"

$(PY_SERVICES:%=test-%): test-%:
	docker build -q --target development -t citipod/$*:check services/$*
	docker run --rm --tmpfs /tmp -e RUFF_NO_CACHE=true citipod/$*:check sh -c \
	  "ruff format --check . && ruff check . && mypy --cache-dir /tmp/mypy src tests && pytest -q -p no:cacheprovider"

format: ## Met en forme le code
	docker build -q -f infra/checks.Dockerfile -t citipod-checks .
	docker run --rm -u "$$(id -u):$$(id -g)" -v "$$PWD:/work" -w /work --entrypoint /repo/node_modules/.bin/prettier citipod-checks \
	  --config /repo/packages/config/prettier.json --write .

images: ## Construit les images de production
	docker buildx bake -f infra/images.hcl

check-images: ## Vérifie que les images de production ne tournent pas en root
	@sh infra/scripts/check-images.sh

reset: ## SUPPRIME toutes les données locales de CitiPod (demande confirmation)
	@printf "Supprimer les bases et fichiers locaux de CitiPod ? [oui/N] "; read answer; [ "$$answer" = oui ]
	$(ALL) $(DEV) down --volumes --remove-orphans
