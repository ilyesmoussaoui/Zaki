# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
ARG ZAKI_ROLE=local
WORKDIR /repo
# Behind a filtering proxy, pass its certificate: --secret id=build_ca,src=proxy-ca.pem
ENV NODE_EXTRA_CA_CERTS=/run/secrets/build_ca
RUN --mount=type=secret,id=build_ca,mode=0444 npm install -g pnpm@12.30.1
# Downloaded again only when the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=build_ca,mode=0444 pnpm fetch
COPY . .
RUN --mount=type=secret,id=build_ca,mode=0444 pnpm install --frozen-lockfile --prefer-offline \
  && pnpm turbo run build --filter=@zaki/web... --filter=@zaki/mobile-van... \
    --filter=@zaki/portal... \
  && mkdir -p /srv/super-admin \
  && cp -r apps/web/dist /srv/web \
  && cp -r apps/mobile-van/dist /srv/mobile-van \
  && cp -r apps/portal/dist /srv/portal \
  && if [ "$ZAKI_ROLE" = cloud ]; then \
       pnpm turbo run build --filter=@zaki/super-admin... \
       && cp -r apps/super-admin/dist/. /srv/super-admin/; \
     fi

FROM caddy:2.11.9-alpine
COPY docker/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /srv /srv
