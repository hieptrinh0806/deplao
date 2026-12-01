# ============================================================
# Zalo Tool 360 - Dockerfile multi-stage, chay non-root (USER node)
# ============================================================

# ---------- Stage 1: build/deps ----------
# sharp can build tools -> cai o stage rieng roi copy node_modules sang.
FROM node:20-bookworm-slim AS deps

WORKDIR /app

# Chi copy manifest de tan dung layer cache khi source doi ma deps khong doi.
COPY package.json package-lock.json* ./

# --omit=dev: khong cai devDependencies. npm ci de cai dung theo lockfile.
# Neu chua co lockfile thi fallback sang npm install.
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi \
    && npm cache clean --force

# ---------- Stage 2: runtime ----------
FROM node:20-bookworm-slim AS runtime

# libvips cho sharp (runtime), dumb-init lam PID 1 xu ly signal dung cach.
RUN apt-get update \
    && apt-get install -y --no-install-recommends dumb-init \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

WORKDIR /app

# Copy node_modules da build tu stage deps.
COPY --from=deps /app/node_modules ./node_modules

# Copy source (chu so huu = node de user node doc duoc).
COPY --chown=node:node . .

# Thu muc du lieu runtime, cap quyen cho user node truoc khi ha quyen.
RUN mkdir -p /app/cookies /app/zalo_data /app/tmp \
    && chown -R node:node /app/cookies /app/zalo_data /app/tmp

# HA QUYEN: khong chay root. User 'node' co san trong image chinh thuc.
USER node

EXPOSE 3000

# dumb-init: reap zombie process, forward signal -> tranh treo khi stop.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
