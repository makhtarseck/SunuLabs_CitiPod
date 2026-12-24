# syntax=docker/dockerfile:1
# Contexte de build : la racine du dépôt. Cibles : development, production.
FROM node:26.15.1-trixie-slim AS base
ENV PNPM_HOME=/pnpm TURBO_TELEMETRY_DISABLED=1 CI=1 pnpm_config_verify_deps_before_run=false
RUN npm install --global pnpm@12.30.1 turbo@2.11.17 \
  && mkdir -p /pnpm /repo && chown node:node /pnpm /repo
WORKDIR /repo

FROM base AS pruner
COPY . .
RUN turbo prune @citipod/operator --docker --out-dir /pruned

FROM base AS installer
USER node
COPY --from=pruner --chown=node:node /pruned/json/ ./
RUN --mount=type=cache,id=citipod-pnpm,target=/pnpm/store,uid=1000,gid=1000 \
  pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=pruner --chown=node:node /pruned/full/ ./
WORKDIR /repo/apps/operator

FROM installer AS development
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node_modules/.bin/vite"]

FROM installer AS builder
RUN node_modules/.bin/vite build

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24 AS production
ENV NGINX_ENVSUBST_FILTER="^(CSP_CONNECT_SRC|PERMISSIONS_POLICY)$" AUTH_REQUIRED=true
COPY infra/nginx/spa/templates/ /etc/nginx/templates/
COPY infra/nginx/spa/30-runtime-config.sh /docker-entrypoint.d/
COPY --from=builder /repo/apps/operator/dist/ /usr/share/nginx/html/
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
