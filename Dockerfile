# syntax=docker/dockerfile:1
# One build for the whole monorepo; two runtime targets: `api` and `web` (Caddy + static SPA).

FROM node:24-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY apps apps
RUN pnpm --filter @vipuro/api build && pnpm --filter @vipuro/web build \
  && cd apps/api && node_modules/.bin/prisma --version

# --- API -------------------------------------------------------------------
FROM node:24-slim AS api
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/apps/api apps/api
WORKDIR /app/apps/api
USER node
EXPOSE 4000
# Apply pending migrations, then start. `migrate deploy` never resets data.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]

# --- Web (Caddy: HTTPS + SPA + /api reverse proxy) ---------------------------
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
