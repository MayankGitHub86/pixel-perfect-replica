# ── Build stage ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci --ignore-scripts

# Generate Prisma client
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ── Production runner ─────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app

# NODE_ENV drives config validation and log levels
ENV NODE_ENV=production

# Runtime native dependencies:
#   - tesseract-ocr: required by tesseract.js for scanned PDF OCR
#   - cairo, pango, jpeg: required by @napi-rs/canvas for PDF rasterization
#   - openssl: required by Prisma query engine
#   - wget: used by tesseract.js to download language data on first run
RUN apk add --no-cache \
    tesseract-ocr \
    tesseract-ocr-data-eng \
    ttf-dejavu \
    cairo \
    pango \
    jpeg \
    giflib \
    librsvg \
    openssl \
    wget \
    ca-certificates

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci --omit=dev

# Generate Prisma client for the production runner image
RUN npx prisma generate

# Copy compiled application from builder
COPY --from=builder /app/dist ./dist

# Create non-root user for runtime security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup && \
    chown -R appuser:appgroup /app

USER appuser

# Expose the application port
EXPOSE 3000

# Health check — Docker will mark the container unhealthy if this fails
HEALTHCHECK --interval=30s --timeout=10s --retries=3 --start-period=30s \
  CMD node -e "require('http').get('http://localhost:3000/api/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

# Start API + in-process BullMQ workers (migrations run via dedicated migrate service)
CMD ["node", "dist/server.js"]
