# ─────────────────────────────────────────────────────────────────────────────
# Dockerfile — Agente de Ingeniería (Node.js + Baileys + LangGraph)
#
# Optimizaciones:
#   - Imagen base Debian slim (no Alpine) → evita problemas de librerías con Baileys
#   - Multi-stage build → imagen final sin devDependencies ni cache de npm
#   - Usuario no-root → requerimiento de seguridad Cloud Run
#   - Dependencias nativas pre-instaladas (para sharp, canvas, etc. opcionales)
#   - NODE_ENV=production activo
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: Dependencias ────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS deps

# Instalar herramientas de compilación necesarias para módulos nativos de Baileys
# y dependencias de red/crypto
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    libssl-dev \
    libc6 \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copiar manifests primero para aprovechar cache de Docker
COPY package*.json ./

# Instalar SOLO dependencias de producción
RUN npm ci --omit=dev --ignore-scripts=false \
  && npm cache clean --force

# ── Stage 2: Imagen final ────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS runner

# Runtime dependencies (crypto, network, etc.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libc6 \
    libssl3 \
  && rm -rf /var/lib/apt/lists/*

# Directorio de trabajo
WORKDIR /app

# Copiar node_modules ya instalados desde stage anterior
COPY --from=deps /app/node_modules ./node_modules

# Copiar código fuente
COPY src/ ./src/
COPY package.json ./

# ── Directorios de sesión Baileys ─────────────────────────────────────────────
# /tmp/baileys_auth persiste solo en el ciclo de vida del contenedor.
# Para producción, montar GCS usando el servicio de whatsapp.js con GCS_AUTH_BUCKET.
RUN mkdir -p /tmp/baileys_auth && chmod 777 /tmp/baileys_auth

# ── Usuario no-root (seguridad Cloud Run) ─────────────────────────────────────
RUN groupadd --gid 1001 nodeuser \
  && useradd --uid 1001 --gid nodeuser --shell /bin/bash --create-home nodeuser
RUN chown -R nodeuser:nodeuser /app /tmp/baileys_auth
USER nodeuser

# ── Variables de entorno ──────────────────────────────────────────────────────
ENV NODE_ENV=production \
    PORT=8080 \
    AUTH_DIR=/tmp/baileys_auth

# Cloud Run inyecta PORT automáticamente; no EXPOSE fijo necesario
EXPOSE 8080

# ── Health check ──────────────────────────────────────────────────────────────
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD node -e "require('http').get('http://localhost:'+process.env.PORT+'/health', r => r.statusCode===200?process.exit(0):process.exit(1)).on('error',()=>process.exit(1))"

# ── Comando de inicio ─────────────────────────────────────────────────────────
CMD ["node", "src/app.js"]
