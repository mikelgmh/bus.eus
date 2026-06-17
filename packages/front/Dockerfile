FROM oven/bun:latest AS base
WORKDIR /app

ARG PUBLIC_API_URL

# Copy monorepo root manifests
COPY package.json ./
COPY packages/front/package.json ./packages/front/

# Install only front dependencies
RUN bun install --filter @bus-app/front

# Copy front source
COPY packages/front ./packages/front

# Build (Astro standalone server)
WORKDIR /app/packages/front
ENV PUBLIC_API_URL=${PUBLIC_API_URL}
RUN bun run build

EXPOSE 4321
CMD ["bun", "./dist/server/entry.mjs"]
