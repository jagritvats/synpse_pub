FROM node:20-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential ca-certificates cmake python3 \
  && rm -rf /var/lib/apt/lists/*

COPY server/package*.json ./
RUN npm ci --no-audit --no-fund

COPY server/tsconfig.json ./tsconfig.json
COPY server/src ./src

RUN npm run build
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:20-bookworm-slim AS runtime

WORKDIR /app
ENV IMAGE_STORAGE_PATH=/app/data/uploads
ENV NODE_ENV=production
ENV PORT=5000

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates dumb-init libgomp1 \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/data/uploads /app/logs \
  && chown -R node:node /app/data /app/logs

COPY --from=builder --chown=node:node /app/package*.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

USER node
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["dumb-init", "node", "dist/index.js"]
