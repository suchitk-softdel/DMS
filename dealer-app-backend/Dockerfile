# ---- deps: install modules (better-sqlite3 is native) and generate Prisma client
FROM node:22-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

# ---- runtime
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    DATABASE_URL=file:./data/dev.db \
    UPLOAD_DIR=/app/uploads/claims
COPY --from=deps /app/node_modules ./node_modules
COPY . .
COPY --from=deps /app/src/generated ./src/generated
RUN mkdir -p data uploads/claims && chown -R node:node /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://localhost:4000/api').then(()=>process.exit(0)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "src/server.js"]
