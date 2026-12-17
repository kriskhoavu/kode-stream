#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# This stack's own files, all gitignored: providers.yaml, workspaces.yaml, override.yaml, claude.env, sandbox/, up.log.
RUN_DIR="$ROOT_DIR/.run/oauth2_proxy"
COMPOSE_FILE="${KODE_STREAM_LOCAL_COMPOSE_FILE:-$ROOT_DIR/deploy/docker/local/oauth2_proxy/compose.yaml}"
PORT="${KODE_STREAM_LOCAL_PORT:-4318}"
SERVER_URL="${KODE_STREAM_PUBLIC_URL:-http://kode-stream.localhost:$PORT}"
COOKIE_SECRET="${KODE_STREAM_COOKIE_SECRET:-local-kode-stream-cookie-secret}"
ADMIN_USERS="${KODE_STREAM_ADMIN_USERS:-admin@example.com}"
# The script signs its own requests as the first admin.
ADMIN_EMAIL="${ADMIN_USERS%%,*}"
ADMIN_SUBJECT="${KODE_STREAM_LOCAL_ADMIN_SUBJECT:-admin}"
SANDBOX="${KODE_STREAM_LOCAL_SANDBOX:-$RUN_DIR/sandbox}"
# fake runs the stand-in engine. claude runs the image's Claude Code on the profile the providers file gives.
ENGINE="${KODE_STREAM_LOCAL_ENGINE:-fake}"
PROVIDERS="${KODE_STREAM_PROVIDERS_FILE:-$RUN_DIR/providers.yaml}"
WORKSPACES="${KODE_STREAM_WORKSPACES_FILE:-}"
if [[ -z "$WORKSPACES" && -f "$RUN_DIR/workspaces.yaml" ]]; then WORKSPACES="$RUN_DIR/workspaces.yaml"; fi
# A gitignored Compose file adds your own workspaces: their mounts and the variables they name.
OVERRIDE="${KODE_STREAM_LOCAL_OVERRIDE:-$RUN_DIR/override.yaml}"
# A first start clones every hosted workspace before the server listens, so the wait is long.
HEALTH_ATTEMPTS="${KODE_STREAM_LOCAL_HEALTH_ATTEMPTS:-300}"
HEALTH_DELAY="${KODE_STREAM_LOCAL_HEALTH_DELAY_SECONDS:-2}"

log() { printf '[kode-stream oauth2_proxy] %s\n' "$*"; }
die() {
  local code="$1"
  shift
  printf '%s\n' "$*" >&2
  exit "$code"
}

wait_for_health() {
  local url="$1/api/health"
  local attempts="$HEALTH_ATTEMPTS" delay="$HEALTH_DELAY"
  log "Waiting for health at $url, at most $((attempts * delay)) seconds"
  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      log "Health check passed"
      return 0
    fi
    sleep "$delay"
  done
  printf 'The health check did not pass after %s attempts.\n' "$attempts" >&2
  "${compose[@]}" ps >&2 || true
  exit 1
}

for cmd in docker curl python3; do
  command -v "$cmd" >/dev/null 2>&1 || die 1 "Missing required command: $cmd"
done
compose=(docker compose -f "$COMPOSE_FILE")
case "$ENGINE" in
fake) ;;
claude)
  [[ -s "$PROVIDERS" ]] ||
    die 2 "KODE_STREAM_LOCAL_ENGINE=claude needs the providers file $PROVIDERS, such as claude-subscription: {token: <token from claude setup-token>}."
  export KODE_STREAM_PROVIDERS_FILE="$PROVIDERS"
  compose+=(-f "$(dirname "$COMPOSE_FILE")/compose.claude.yaml")
  ;;
*) die 2 "KODE_STREAM_LOCAL_ENGINE must be fake or claude; got $ENGINE." ;;
esac
if [[ -f "$OVERRIDE" ]]; then
  compose+=(-f "$OVERRIDE")
fi

cd "$ROOT_DIR"
mkdir -p "$RUN_DIR"
exec > >(tee "$RUN_DIR/up.log") 2>&1
export KODE_STREAM_LOCAL_PORT="$PORT"
export KODE_STREAM_PUBLIC_URL="$SERVER_URL"
export KODE_STREAM_COOKIE_SECRET="$COOKIE_SECRET"
export KODE_STREAM_ADMIN_USERS="$ADMIN_USERS"
# The proxy and the server share this key. A real deployment generates its own.
export KODE_STREAM_PROXY_SIGNATURE_KEY="${KODE_STREAM_PROXY_SIGNATURE_KEY:-sha256:local-stack-proxy-signature-key-0000}"
export KODE_STREAM_LOCAL_SANDBOX="$SANDBOX"
if [[ -n "$WORKSPACES" ]]; then export KODE_STREAM_WORKSPACES_FILE="$WORKSPACES"; fi

# The server hosts the harness sandbox. Its bare remote stands in for the Git host.
[[ -d "$SANDBOX/remote.git" ]] || "$ROOT_DIR/scripts/harness-sandbox.sh" init "$SANDBOX" >/dev/null

if [[ -f "$OVERRIDE" ]]; then log "Adding $OVERRIDE"; fi
if [[ -n "$WORKSPACES" ]]; then log "Workspaces file: $WORKSPACES"; fi
log "Starting the stack (engine: $ENGINE, sandbox: $SANDBOX)"
"${compose[@]}" up -d --build
wait_for_health "$SERVER_URL"

# The server takes an identity only with OAuth2Proxy's signature. This script holds the stack's key, so it signs a
# request the way the proxy does: the method, eleven headers, the path and the body.
api() {
  local method="$1" path="$2" body="${3-}" signature
  signature="$(python3 - "$KODE_STREAM_PROXY_SIGNATURE_KEY" "$method" "$path" "$body" "$ADMIN_SUBJECT" "$ADMIN_EMAIL" <<'PY'
import base64, hashlib, hmac, sys

key, method, path, body, user, email = sys.argv[1:7]
sent = {"X-Forwarded-User": user, "X-Forwarded-Email": email}
if body:
    sent.update({"Content-Length": str(len(body.encode())), "Content-Type": "application/json"})
signed = ["Content-Length", "Content-Md5", "Content-Type", "Date", "Authorization", "X-Forwarded-User",
          "X-Forwarded-Email", "X-Forwarded-Preferred-User", "X-Forwarded-Access-Token", "Cookie", "Gap-Auth"]
text = method + "\n" + "".join(sent.get(name, "") + "\n" for name in signed) + path + "\n" + body
mac = hmac.new(key.split(":", 1)[1].encode(), text.encode(), hashlib.sha256)
print("sha256 " + base64.b64encode(mac.digest()).decode())
PY
)"
  local request=(-fsS -X "$method" -H "X-Forwarded-User: $ADMIN_SUBJECT" -H "X-Forwarded-Email: $ADMIN_EMAIL"
    -H "Gap-Signature: $signature")
  if [[ -n "$body" ]]; then request+=(-H "Content-Type: application/json" --data "$body"); fi
  "${compose[@]}" run --rm --no-deps -T --entrypoint curl kode-stream "${request[@]}" "http://kode-stream:4317$path"
}
settings="$(api GET /api/harness/settings)"
settings="$(printf '%s' "$settings" | python3 -c 'import json, sys; s = json.load(sys.stdin); s["enabled"] = True; print(json.dumps(s))')"
api PUT /api/harness/settings "$settings" >/dev/null
# The first look at the sources happens at once, not at the scout's next interval.
api POST /api/harness/scout/poll '{}' >/dev/null
log "Ready at $SERVER_URL. The harness is on and finds the sandbox's tasks."
log "Next sandbox task: scripts/harness-sandbox.sh next $SANDBOX"
