FROM oven/bun:latest AS builder
WORKDIR /app

ENV NODE_ENV=production
ENV DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy

# Copy monorepo root manifests
COPY package.json ./
COPY packages/api/package.json ./packages/api/

# Install only api dependencies
RUN bun install --filter @bus-app/api

# Copy api source
COPY packages/api ./packages/api

WORKDIR /app/packages/api

# Generate SQL migrations
RUN bun run generate

# Compile to single binary
RUN bun build --compile --minify-whitespace --minify-syntax --target bun --outfile server ./src/index.ts

# ---- minimal runtime image ----
FROM debian:bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/packages/api/server ./server
COPY --from=builder /app/packages/api/drizzle ./drizzle
EXPOSE 3000
CMD ["./server"]
