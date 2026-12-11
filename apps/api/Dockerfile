# syntax=docker/dockerfile:1.7
#
# API and worker image (plan.md Phase 8). Build from the repository root:
#
#   docker build -f apps/api/Dockerfile --target runtime -t musa-api .
#   docker build -f apps/api/Dockerfile --target migrate -t musa-migrate .
#
# `runtime` runs the API (default) or the worker (`node dist/worker.js`), as a non-root user.
# `migrate` runs `prisma migrate deploy` once per release, before the new runtime starts.
# No secrets are baked in: everything comes from the environment at run time.

ARG NODE_IMAGE=node:24.22.3-bookworm-slim
ARG PNPM_VERSION=12.26.0

# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app

# ---------------------------------------------------------------------------------------------
# All dependencies (dev included) for building and for the migrate image.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @musa/api... --ignore-scripts

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
WORKDIR /app/apps/api
# Generating the client needs no database; the URL is a placeholder for prisma.config.ts.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm exec prisma generate \
 && pnpm build

# ---------------------------------------------------------------------------------------------
# Production dependencies only.
FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @musa/api --ignore-scripts

# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
# pg_dump/pg_restore 17 for the nightly backup (Neon runs Postgres 17; Debian 12 ships 15).
# tini forwards SIGTERM so the graceful shutdown runs.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates postgresql-common tini \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && apt-get purge -y --auto-remove postgresql-common \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
WORKDIR /app/apps/api
ARG GIT_SHA=unknown
ENV SENTRY_RELEASE=${GIT_SHA}
LABEL org.opencontainers.image.source="https://github.com/alpharabbit9/musa-driving-theory" \
      org.opencontainers.image.revision="${GIT_SHA}"
USER node
EXPOSE 3000
# The API answers /health; the worker (same image, other command) has its own check in compose.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]

# ---------------------------------------------------------------------------------------------
FROM build AS migrate
ENV NODE_ENV=production
# Read-only use of the build stage's files; nothing is written at run time.
USER node
WORKDIR /app/apps/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]
