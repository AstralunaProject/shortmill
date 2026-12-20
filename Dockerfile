# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund && rm -rf node_modules/ffmpeg-static

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg espeak-ng ca-certificates fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    DOCKER=true \
    PORT=3123 \
    DATA_DIR_PATH=/data \
    MODELS_DIR=/opt/shortmill/models \
    MUSIC_DIR=/opt/shortmill/music \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    ESPEAK_PATH=/usr/bin/espeak-ng

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json README.md LICENSE ./
COPY assets ./assets
COPY public ./public

# Bake the voice model and the music into the image so the first video doesn't wait on downloads.
# Build with --build-arg PRELOAD=false for a smaller image that downloads them on first use instead.
ARG PRELOAD=true
RUN mkdir -p /data /opt/shortmill/models /opt/shortmill/music \
 && if [ "$PRELOAD" = "true" ]; then node dist/cli.js warmup && node dist/cli.js fetch-music; fi \
 && chown -R node:node /data /opt/shortmill

USER node
VOLUME /data
EXPOSE 3123
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3123)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/cli.js", "serve"]
