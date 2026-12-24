# syntax=docker/dockerfile:1
# Outillage Node de la CI et du Makefile : lint, types, tests, format.
FROM node:26.15.1-trixie-slim
ENV PNPM_HOME=/pnpm TURBO_TELEMETRY_DISABLED=1 PRISMA_HIDE_UPDATE_MESSAGE=1 CI=1
RUN npm install --global pnpm@12.30.1 && mkdir -p /pnpm /repo && chown node:node /pnpm /repo
USER node
WORKDIR /repo
COPY --chown=node:node pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=citipod-pnpm,target=/pnpm/store,uid=1000,gid=1000 pnpm fetch --store-dir /pnpm/store
COPY --chown=node:node . .
RUN --mount=type=cache,id=citipod-pnpm,target=/pnpm/store,uid=1000,gid=1000 \
  pnpm install --offline --frozen-lockfile --store-dir /pnpm/store
CMD ["pnpm", "turbo", "run", "lint", "typecheck", "test"]
