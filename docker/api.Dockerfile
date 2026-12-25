# syntax=docker/dockerfile:1
# The build needs only Docker Hub and the npm registry, never a Linux package mirror.
# Behind a filtering proxy, pass its certificate: --secret id=build_ca,src=proxy-ca.pem
FROM node:24-bookworm AS build
WORKDIR /repo
ENV NODE_EXTRA_CA_CERTS=/run/secrets/build_ca
RUN --mount=type=secret,id=build_ca,mode=0444 npm install -g pnpm@12.30.1
# Downloaded again only when the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=build_ca,mode=0444 pnpm fetch
COPY . .
RUN --mount=type=secret,id=build_ca,mode=0444 pnpm install --frozen-lockfile --prefer-offline \
  && pnpm db:generate \
  && pnpm turbo run build --filter=@zaki/api... \
  && pnpm --filter=@zaki/api deploy --prod /out
# Prisma's migration engine links to OpenSSL, which the slim image lacks. Both images are the
# same Debian release, so the library is copied instead of installed.
RUN mkdir /openssl && cp --parents /usr/lib/*-linux-gnu/libssl.so.3 /usr/lib/*-linux-gnu/libcrypto.so.3 /openssl

FROM node:24-bookworm-slim
COPY --from=build /openssl/ /
RUN mkdir -p /var/lib/zaki/files /var/lib/zaki/node && chown -R node:node /var/lib/zaki
WORKDIR /app
COPY --from=build --chown=node:node /out ./
COPY --from=build --chown=node:node /repo/prisma ./prisma
COPY --from=build --chown=node:node /repo/prisma.config.ts ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
