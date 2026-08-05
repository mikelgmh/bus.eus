FROM oven/bun:latest AS builder
WORKDIR /app

ENV NODE_ENV=production
ENV DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy

COPY package.json ./
COPY packages/api/package.json ./packages/api/

RUN bun install --filter @bus-app/api

COPY packages/api ./packages/api

WORKDIR /app/packages/api

FROM oven/bun:latest AS runner
WORKDIR /app
ENV NODE_ENV=production

# OTP corre como contenedor independiente (p.ej. "otp" en la red interna de
# Coolify). La API se conecta vía OTP_URL. En producción no gestiona los feeds:
# OTP se auto-abastece y construye su propio grafo.
ENV OTP_URL=http://otp:8080
ENV OTP_MANAGE_DATA=false

COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/packages/api /app/packages/api

WORKDIR /app/packages/api

EXPOSE 3000
CMD ["bun", "src/index.ts"]
