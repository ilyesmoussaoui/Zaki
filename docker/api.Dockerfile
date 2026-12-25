# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.30.1 \
  && apt-get update && apt-get install -y --no-install-recommends openssl python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm db:generate \
  && pnpm turbo run build --filter=@zaki/api... \
  && pnpm --filter=@zaki/api deploy --prod /out

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /var/lib/zaki/files /var/lib/zaki/node \
  && chown -R node:node /var/lib/zaki
WORKDIR /app
COPY --from=build --chown=node:node /out ./
COPY --from=build --chown=node:node /repo/prisma ./prisma
COPY --from=build --chown=node:node /repo/prisma.config.ts ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
