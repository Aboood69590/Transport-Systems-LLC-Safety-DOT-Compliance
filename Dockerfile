# syntax=docker/dockerfile:1

FROM oven/bun:1.2-alpine AS builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts firebase-applet-config.json ./
COPY public ./public
COPY src ./src
COPY server.ts ./
COPY server ./server

RUN bun run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV NODE_OPTIONS=--max-old-space-size=384

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json
COPY --from=builder /app/server/defaultReviewers.json ./server/defaultReviewers.json

RUN mkdir -p /data && chown -R node:node /app /data
USER node

EXPOSE 3000

CMD ["node", "dist-server/server.js"]
