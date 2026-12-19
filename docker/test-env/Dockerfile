ARG OPENCODE_VERSION=2.6.4
FROM python:3.12-slim
ARG OPENCODE_VERSION

ENV DEBIAN_FRONTEND=noninteractive \
    OPENCODE_VERSION=${OPENCODE_VERSION} \
    APP_HOME=/app \
    WORKSPACE=/workspace

# Node 22 + base tooling.
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl git ripgrep bash tini gnupg \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Python deps for the maintenance script / pipeline sim.
RUN pip install --no-cache-dir pyyaml requests

# Download the OpenCode v2 binary for this architecture.
ARG TARGETARCH
RUN set -eux; \
    case "${TARGETARCH}" in \
        amd64) OC_ARCH="x64-baseline" ;; \
        arm64) OC_ARCH="arm64" ;; \
        *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://opencode.ai/files/bin/${OPENCODE_VERSION}/opencode-linux-${OC_ARCH}.tar.gz" -o /tmp/opencode.tar.gz; \
    tar -xzf /tmp/opencode.tar.gz -C /usr/local/bin; \
    chmod +x /usr/local/bin/opencode; \
    rm -f /tmp/opencode.tar.gz; \
    opencode --version

WORKDIR /app
COPY . /app

RUN cd /app/plugin && npm ci --omit=dev

RUN mkdir -p /root/.config/opencode && cat > /root/.config/opencode/opencode.json <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "/app/plugin", "options": { "tier": "auto", "verbose": true, "announce": "always" } }
  ]
}
EOF

RUN mkdir -p /workspace
WORKDIR /workspace

COPY docker/test-env/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["shell"]
