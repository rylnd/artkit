# artkit: render JavaScript art (p5, d3, anything) in headless Chromium.
# Builds for the host architecture (amd64 or arm64 / Apple Silicon).
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-trixie-slim

LABEL org.opencontainers.image.title="artkit" \
      org.opencontainers.image.description="Render JavaScript art (p5, d3, anything) to stills, videos and frame series in headless Chromium"

# Debian's Chromium is used (not Puppeteer's download) because it exists for
# arm64 too. tini reaps Chromium's child processes; ffmpeg encodes video.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium \
      ffmpeg \
      tini \
      ca-certificates \
      fonts-dejavu-core \
      fonts-liberation \
      fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

ENV CHROME_PATH=/usr/bin/chromium \
    ARTKIT_HOST=0.0.0.0 \
    ARTKIT_PORT=5173 \
    HOME=/tmp \
    npm_config_cache=/tmp/.npm \
    npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false

WORKDIR /opt/artkit
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY bin ./bin
COPY src ./src
COPY runtime ./runtime
COPY examples ./examples
RUN chmod +x bin/artkit.js && ln -s /opt/artkit/bin/artkit.js /usr/local/bin/artkit

# Your project folder gets mounted here.
WORKDIR /work
USER node
EXPOSE 5173
ENTRYPOINT ["/usr/bin/tini", "--", "artkit"]
CMD ["--help"]
