# Caddy with the layer 4 module, which lets HTTPS and TURN share port 443 (Caddyfile).
FROM caddy:2.11-builder AS build
RUN xcaddy build --with github.com/mholt/caddy-l4@v0.1.3

FROM caddy:2.11-alpine
COPY --from=build /usr/bin/caddy /usr/bin/caddy
