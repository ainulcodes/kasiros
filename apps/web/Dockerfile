# ── Stage 1: deps ──────────────────────────────────────────────────────────
FROM node:20-alpine AS deps
RUN corepack enable && corepack prepare pnpm@9.9.0 --activate
WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json   ./apps/api/
COPY apps/web/package.json   ./apps/web/
COPY packages/db/package.json        ./packages/db/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/ids/package.json       ./packages/ids/
COPY packages/money/package.json     ./packages/money/

RUN pnpm install --frozen-lockfile

# ── Stage 2: build ────────────────────────────────────────────────────────
# Next.js compiles to .next/ — a real production artifact (server-rendered
# routes, prerendered static pages, the slim runtime bundle).
FROM deps AS build
COPY tsconfig.json ./
COPY apps/web ./apps/web
COPY packages ./packages
# NEXT_PUBLIC_* baked into the bundle at build time. Override via build args
# for staging/prod environments.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
RUN pnpm --filter web build

# ── Stage 3: runtime ──────────────────────────────────────────────────────
FROM node:20-alpine AS runtime
RUN corepack enable && corepack prepare pnpm@9.9.0 --activate
WORKDIR /workspace

ENV NODE_ENV=production

# Copy everything next needs at runtime: node_modules (next + its deps),
# .next/ (the build), public/ (static assets), package.json (next reads it).
COPY --from=build /workspace/node_modules        ./node_modules
COPY --from=build /workspace/apps/web/.next      ./apps/web/.next
COPY --from=build /workspace/apps/web/package.json ./apps/web/
# No /public/ in this app yet — would land here if added later.
COPY --from=build /workspace/package.json        ./
COPY --from=build /workspace/pnpm-workspace.yaml ./

EXPOSE 3000
CMD ["pnpm", "--filter", "web", "start"]
