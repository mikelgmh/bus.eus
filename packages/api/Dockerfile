FROM oven/bun:latest AS builder
WORKDIR /app

ENV NODE_ENV=production
ENV DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy

COPY package.json ./
COPY packages/api/package.json ./packages/api/

RUN bun install --filter @bus-app/api

COPY packages/api ./packages/api

WORKDIR /app/packages/api

RUN bun run generate

FROM oven/bun:latest AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/packages/api /app/packages/api

WORKDIR /app/packages/api

EXPOSE 3000
CMD ["bun", "src/index.ts"]
