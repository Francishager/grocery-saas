# Keep the runtime aligned with firebase-admin 14 and other dependencies requiring Node 20+.
FROM node:22-alpine AS base

# Build stage
FROM base AS builder
WORKDIR /app

# Install build tools for native modules
RUN apk add --no-cache python3 make g++ openssl

# Copy package files
COPY package*.json ./
COPY prisma ./prisma/

# Install dependencies
RUN npm ci --omit=dev && npm cache clean --force

# Generate Prisma client
RUN npx prisma generate

# Copy source files
COPY *.js ./
COPY *.ts ./
COPY middleware ./middleware
COPY routes ./routes
COPY src ./src
COPY start.sh ./

# Fail the image build on reporting regressions; tests use an injected database.
COPY tests ./tests
RUN npm run test:reports
RUN npm run test:cash-account-assignments
RUN npm run test:permissions
RUN npm run test:security
RUN npm run test:waiter-portal
RUN npm run test:billing
RUN npm run test:owner-welcome
RUN npm run test:provisioning
RUN npm run test:property
RUN npm run test:platform-observability
RUN npm run test:scaling-safety
RUN npm run test:railway-status
RUN npm run test:cloudflare-status
RUN node --input-type=module -e "await import('./src/routes/emailMarketing.js'); await import('./src/routes/emailSender.js')"

# Production stage
FROM base AS runner
WORKDIR /app

# Install OpenSSL and wget for Prisma runtime and health checks
RUN apk add --no-cache openssl wget

# Create non-root user
RUN addgroup -S app && adduser -S -G app app

# Copy built application
COPY --from=builder --chown=app:app /app/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/package*.json ./
COPY --from=builder --chown=app:app /app/prisma ./prisma/
COPY --from=builder --chown=app:app /app/*.js ./
COPY --from=builder --chown=app:app /app/*.ts ./
COPY --from=builder --chown=app:app /app/middleware ./middleware
COPY --from=builder --chown=app:app /app/routes ./routes
COPY --from=builder --chown=app:app /app/src ./src
COPY --from=builder --chown=app:app /app/start.sh ./start.sh

# Make entrypoint executable and switch to non-root user
RUN chmod +x start.sh
USER app

# Railway sets PORT dynamically — app reads process.env.PORT
# No EXPOSE needed; Railway handles port routing

# Health check against the actual readiness endpoint (uses PORT env var)
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=3 \
  CMD sh -c 'wget -qO- http://127.0.0.1:${PORT:-3000}/api/health || exit 1'

# Avoid applying the entire Prisma schema on every restart. A failed or
# destructive schema diff otherwise prevents the API from starting at all.
CMD ["./start.sh"]

