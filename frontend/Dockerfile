# syntax=docker/dockerfile:1

FROM node:22-alpine AS build
WORKDIR /src

RUN --mount=type=bind,source=package.json,target=package.json \
    --mount=type=bind,source=package-lock.json,target=package-lock.json \
    --mount=type=cache,target=/root/.npm \
    npm ci

COPY . .
RUN npx vite build --outDir dist

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

ENV NGINX_PORT=8092 \
    API_UPSTREAM=backend:8091

COPY --from=build --chown=101:101 /src/dist /usr/share/nginx/html
COPY --chown=101:101 nginx.conf.template /etc/nginx/templates/default.conf.template

USER 101:101
EXPOSE 8092

LABEL org.opencontainers.image.source="https://github.com/TeamEverestNGO/Loomi"

CMD ["nginx", "-g", "daemon off;"]
