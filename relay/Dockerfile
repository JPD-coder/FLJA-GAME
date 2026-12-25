# The online-play and stats server (Railway service "relay"). Its data lives on the volume mounted at /data.
FROM oven/bun:1
WORKDIR /app
COPY relay.tsx .
CMD ["bun", "relay.tsx"]
