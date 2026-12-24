# Stagecraft — Multi-stage production Docker image
# Build:        docker build -t stagecraft .
# Clean update: docker build --build-arg CACHE_BUST=$(date +%s) -t stagecraft .
# Run:          docker run -p 3000:3000 -v stagecraft_projects:/app/projects stagecraft

# Global cache-busting arg (override with --build-arg CACHE_BUST=$(date +%s))
ARG CACHE_BUST=1

# --- Stage 1: Build frontend assets ---
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Invalidate cached layers below when CACHE_BUST changes
ARG CACHE_BUST
RUN echo "Builder cache bust: ${CACHE_BUST}"

# Install dependencies (build tools + app dependencies)
COPY package.json ./
RUN npm install --no-audit --no-fund

# Copy frontend source & build configuration
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src

# Build Vite + PWA bundle into /app/dist
RUN npm run build

# --- Stage 2: Minimal production runtime ---
FROM node:22-bookworm-slim AS runner

# Invalidate cached layers below when CACHE_BUST changes
ARG CACHE_BUST
RUN echo "Runner cache bust: ${CACHE_BUST}"

# git is required by server/gitService.ts for per-project change history and commits
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    STAGECRAFT_HOST=0.0.0.0 \
    STAGECRAFT_PORT=3000 \
    STAGECRAFT_PROJECTS_DIR=/app/projects

# Install production runtime dependencies only
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
  && npm cache clean --force

# Copy built frontend and server source (Node 22 runs server.ts natively)
COPY --from=builder /app/dist ./dist
COPY server.ts ./
COPY server ./server
COPY src/shared ./src/shared

# Ensure persistent projects directory exists and is writable by the non-root node user
RUN mkdir -p /app/projects \
  && chown node:node /app/projects

USER node

EXPOSE 3000

VOLUME ["/app/projects"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const p = process.env.STAGECRAFT_PORT || '3000'; fetch('http://127.0.0.1:' + p + '/api/projects').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

CMD ["node", "server.ts"]
