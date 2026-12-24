# syntax=docker/dockerfile:1
# Contexte de build : la racine du dépôt.
# Cibles : development, migrate, production. L'API et le worker partagent la même image.
FROM node:26.15.1-trixie-slim AS base
ENV PNPM_HOME=/pnpm TURBO_TELEMETRY_DISABLED=1 PRISMA_HIDE_UPDATE_MESSAGE=1 CI=1 \
  pnpm_config_verify_deps_before_run=false PATH=/repo/apps/api/node_modules/.bin:$PATH
RUN npm install --global pnpm@12.30.1 turbo@2.11.17 \
  && mkdir -p /pnpm /repo /out && chown node:node /pnpm /repo /out
WORKDIR /repo

FROM base AS pruner
COPY . .
RUN turbo prune @citipod/api --docker --out-dir /pruned

FROM base AS builder
USER node
# Couche des dépendances : invalidée seulement si un package.json ou le lockfile change.
COPY --from=pruner --chown=node:node /pruned/json/ ./
RUN --mount=type=cache,id=citipod-pnpm,target=/pnpm/store,uid=1000,gid=1000 \
  pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=pruner --chown=node:node /pruned/full/ ./
RUN turbo run build --filter=@citipod/api

FROM builder AS development
ENV NODE_ENV=development
WORKDIR /repo/apps/api
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=5 \
  CMD ["node", "docker/healthcheck.mjs"]
CMD ["pnpm", "run", "dev"]

# CLI Prisma et migrations : utilisé par un conteneur éphémère, jamais par l'API.
FROM builder AS migrate
WORKDIR /repo/apps/api
CMD ["prisma", "migrate", "deploy"]

FROM builder AS deployer
RUN --mount=type=cache,id=citipod-pnpm,target=/pnpm/store,uid=1000,gid=1000 \
  pnpm --filter=@citipod/api deploy --prod --legacy --store-dir /pnpm/store /out/api

FROM node:26.15.1-trixie-slim AS production
ENV NODE_ENV=production
# npm n'a aucune utilité à l'exécution : le retirer réduit la surface d'attaque.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=deployer /out/api ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "docker/healthcheck.mjs"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
