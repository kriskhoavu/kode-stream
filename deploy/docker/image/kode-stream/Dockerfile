# One image for every server: the server, Git, bash, Node and the coding CLIs. It starts as a server with sign-in and needs
# its sign-in settings. KS_AUTH_MODE=none runs it without sign-in. RUNTIME_BASE adds a workspace toolchain: any apt-based image, such as a JDK image. Node needs libatomic1.
ARG RUNTIME_BASE=debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS node

# Git tracks the web app's entry page and not its scripts, so the image builds them from the source.
FROM node AS web-build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY tsconfig.json vite.config.ts ./
COPY web web
RUN npm run build

FROM golang:1.27-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e AS go-build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web-build /src/internal/server/frontend internal/server/frontend
RUN CGO_ENABLED=0 go build -o /out/kode-stream ./cmd/kode-stream

FROM ${RUNTIME_BASE}
# The coding CLIs the image holds: engine ids of the manifest `engines` beside this file, separated by commas. The
# manifest pins each version, so one commit always gives the same CLIs.
ARG ENGINES=claudecode
ARG BUILD_VERSION=dev
ARG COMMIT_SHA=unknown
ARG BUILD_TIMESTAMP=unknown
LABEL org.opencontainers.image.title="kode-stream" \
      org.opencontainers.image.version="${BUILD_VERSION}" \
      org.opencontainers.image.revision="${COMMIT_SHA}" \
      org.opencontainers.image.created="${BUILD_TIMESTAMP}"
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl git libatomic1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY deploy/docker/image/kode-stream/engines deploy/docker/image/kode-stream/install-engines.sh /usr/local/share/kode-stream/
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && /usr/local/share/kode-stream/install-engines.sh "${ENGINES}" \
 && npm cache clean --force \
 && rm -rf /root/.npm
# Claude Code runs its tools in a shell, and each CLI keeps its state under $HOME.
RUN groupadd --gid 10001 kode-stream \
 && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/kode-stream --shell /bin/bash kode-stream \
 && mkdir -p /var/lib/kode-stream \
 && chown kode-stream:kode-stream /var/lib/kode-stream
COPY --from=go-build /out/kode-stream /app/kode-stream
# The server and `kode-stream workspaces check` refuse a role on an engine this list does not name.
ENV KS_ENGINES=${ENGINES}
ENV KS_AUTH_MODE=oauth2_proxy
ENV KS_PORT=4317
ENV KS_BIND_ADDR=0.0.0.0
EXPOSE 4317
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["curl", "-fsS", "http://127.0.0.1:4317/api/health"]
ENTRYPOINT ["/app/kode-stream", "serve"]
