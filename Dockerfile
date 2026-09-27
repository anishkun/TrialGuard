# syntax=docker/dockerfile:1.7
# One Dockerfile, three images (docs/15-architecture.md §15.10):
#   docker build --target api        -t trialguard-api .
#   docker build --target worker     -t trialguard-worker .
#   docker build --target dashboard  -t trialguard-dashboard .
# Workspace packages ship TypeScript source; the API and worker run it with tsx (esbuild), which
# keeps runtime file lookups (ruleset, reference config) exactly as in development.
# `node --import tsx` resolves tsx from the working directory, and pnpm installs it only in each
# app's own node_modules, so the API and worker images run from their app directory.

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && apk add --no-cache tini
WORKDIR /repo
COPY . .

# --- API --------------------------------------------------------------------------------------------
FROM base AS api-build
RUN pnpm install --frozen-lockfile --filter "@trialguard/api..." && pnpm store prune

FROM node:22-alpine AS api
RUN apk add --no-cache tini
WORKDIR /repo
COPY --from=api-build /repo /repo
WORKDIR /repo/apps/api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 TG_DATA_DIR=/repo/data
USER node
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--import", "tsx", "src/server.ts"]

# --- Worker -----------------------------------------------------------------------------------------
FROM base AS worker-build
RUN pnpm install --frozen-lockfile --filter "@trialguard/worker..." --filter "@trialguard/db..." && pnpm store prune

FROM node:22-alpine AS worker
RUN apk add --no-cache tini
WORKDIR /repo
COPY --from=worker-build /repo /repo
WORKDIR /repo/apps/worker
ENV NODE_ENV=production TG_DATA_DIR=/repo/data
USER node
ENTRYPOINT ["/sbin/tini", "--"]
# Also used as the one-off migration task: command ["node","--import","tsx","../../packages/db/src/cli/migrate.ts"]
CMD ["node", "--import", "tsx", "src/worker.ts"]

# --- Dashboard --------------------------------------------------------------------------------------
FROM base AS dashboard-build
RUN pnpm install --frozen-lockfile --filter "@trialguard/dashboard..." \
 && NEXT_TELEMETRY_DISABLED=1 pnpm --filter @trialguard/dashboard exec next build

FROM node:22-alpine AS dashboard
RUN apk add --no-cache tini
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=dashboard-build --chown=node:node /repo/apps/dashboard/.next/standalone ./
COPY --from=dashboard-build --chown=node:node /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/dashboard/server.js"]
