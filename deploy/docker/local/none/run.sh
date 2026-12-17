#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
COMPOSE_FILE="${KS_LOCAL_COMPOSE_FILE:-$ROOT_DIR/deploy/docker/local/none/compose.yaml}"
export KS_LOCAL_WORKSPACE="${KS_LOCAL_WORKSPACE:-$ROOT_DIR}"

if [[ ! -d "$KS_LOCAL_WORKSPACE" ]]; then
  printf 'KS_LOCAL_WORKSPACE must be an existing directory; got %s.\n' "$KS_LOCAL_WORKSPACE" >&2
  exit 2
fi

printf '[kode-stream none] Starting the stack without sign-in\n'
printf '[kode-stream none] Workspace mount: %s -> /workspace\n' "$KS_LOCAL_WORKSPACE"
docker compose -f "$COMPOSE_FILE" up -d --build
printf '[kode-stream none] Open http://127.0.0.1:%s\n' "${KS_LOCAL_PORT:-4317}"
