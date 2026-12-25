# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
ARG ZAKI_ROLE=local
WORKDIR /repo
RUN npm install -g pnpm@12.30.1
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm turbo run build --filter=@zaki/web... \
  && mkdir -p /srv/super-admin /srv/mobile-van \
  && cp -r apps/web/dist /srv/web \
  && if [ "$ZAKI_ROLE" = cloud ]; then \
       pnpm turbo run build --filter=@zaki/super-admin... \
       && cp -r apps/super-admin/dist/. /srv/super-admin/; \
     fi

FROM caddy:2.11.9-alpine
COPY docker/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /srv /srv
