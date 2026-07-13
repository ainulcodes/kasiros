# ── Stage 1: deps ──────────────────────────────────────────────────────────
# Frozen install based on lockfile + every workspace package.json. Kept as its
# own stage so the layer cache survives source edits.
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

# ── Stage 2: build-time verification ──────────────────────────────────────
# Typecheck the whole API tree against the workspace. Failing here keeps a
# broken image from ever being tagged. We don't emit JS — tsx runs the TS
# directly at runtime (see stage 3) and the workspace packages export their
# source via package.json `main: src/index.ts`.
FROM deps AS build
COPY tsconfig.json ./
COPY apps/api  ./apps/api
COPY packages  ./packages
# Repo-root markdown docs served by /v1/admin/docs (dev viewer for new devs).
COPY *.md ./
RUN pnpm typecheck

# ── Stage 3: runtime ──────────────────────────────────────────────────────
FROM node:20-alpine AS runtime
RUN corepack enable && corepack prepare pnpm@9.9.0 --activate
WORKDIR /workspace

ENV NODE_ENV=production

# Bring in resolved deps + verified source from the build stage. node_modules
# carries the symlinked workspace packages, so apps/api and packages/* must
# stay co-located on the same layer.
COPY --from=build /workspace/node_modules    ./node_modules
COPY --from=build /workspace/apps/api        ./apps/api
COPY --from=build /workspace/packages        ./packages
COPY --from=build /workspace/package.json    ./
COPY --from=build /workspace/pnpm-workspace.yaml ./
COPY --from=build /workspace/tsconfig.json   ./
COPY --from=build /workspace/*.md            ./

EXPOSE 4000

# `pnpm --filter api start` runs the package's `start` script (tsx without
# watch). validateEnv() at boot fails fast if required env vars are missing.
CMD ["pnpm", "--filter", "api", "start"]
