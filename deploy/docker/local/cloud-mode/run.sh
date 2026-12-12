#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
COMPOSE_FILE="${KODE_STREAM_CLOUD_COMPOSE_FILE:-$ROOT_DIR/deploy/docker/local/cloud-mode/compose.yaml}"
CLOUD_URL="${KODE_STREAM_CLOUD_URL:-http://kode-stream.localhost:4318}"
ADMIN_SUBJECT="${KODE_STREAM_CLOUD_ADMIN_SUBJECT:-admin}"
ADMIN_EMAIL="${KODE_STREAM_CLOUD_ADMIN_EMAIL:-admin@example.com}"
COOKIE_SECRET="${KODE_STREAM_COOKIE_SECRET:-local-kode-stream-cookie-secret}"
ADMIN_USERS="${KODE_STREAM_ADMIN_USERS:-$ADMIN_EMAIL}"
STORAGE_OPTION="${KODE_STREAM_STORAGE_OPTION:-database}"
SANDBOX="${KODE_STREAM_CLOUD_SANDBOX:-$ROOT_DIR/.run/cloud-sandbox}"
# fake runs the stand-in engine. claude runs the image's Claude Code on the profile PROVIDERS gives.
ENGINE="${KODE_STREAM_CLOUD_ENGINE:-${ENGINE:-fake}}"
PROVIDERS="${KODE_STREAM_CLOUD_PROVIDERS:-$ROOT_DIR/.run/cloud-providers.yaml}"
# A gitignored Compose file adds your own workspaces: their mounts, a workspaces file and the variables they name.
OVERRIDE="${KODE_STREAM_CLOUD_OVERRIDE:-$ROOT_DIR/.run/cloud.override.yaml}"

log() { printf '[kode-stream-cloud] %s\n' "$*"; }
die() {
  local code="$1"
  shift
  printf '%s\n' "$*" >&2
  exit "$code"
}

wait_for_health() {
  local url="$1/api/health"
  local attempts="${KODE_STREAM_CLOUD_HEALTH_ATTEMPTS:-90}"
  local delay="${KODE_STREAM_CLOUD_HEALTH_DELAY_SECONDS:-2}"
  log "Waiting for Cloud health at $url"
  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      log "Cloud health check passed"
      return 0
    fi
    sleep "$delay"
  done
  printf 'Cloud health check did not pass after %s attempts.\n' "$attempts" >&2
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
    die 2 "ENGINE=claude needs the providers file $PROVIDERS, such as claude-subscription: {token: <token from claude setup-token>}."
  export KODE_STREAM_CLOUD_PROVIDERS="$PROVIDERS"
  compose+=(-f "$(dirname "$COMPOSE_FILE")/compose.claude.yaml")
  ;;
*) die 2 "ENGINE must be fake or claude; got $ENGINE." ;;
esac
if [[ -f "$OVERRIDE" ]]; then
  compose+=(-f "$OVERRIDE")
fi
[[ "$STORAGE_OPTION" == "database" ]] ||
  die 2 "Cloud mode requires KODE_STREAM_STORAGE_OPTION=database; got $STORAGE_OPTION."

cd "$ROOT_DIR"
export KODE_STREAM_STORAGE_OPTION="database"
export KODE_STREAM_STORAGE_DRIVER="${KODE_STREAM_STORAGE_DRIVER:-postgres}"
export KODE_STREAM_PUBLIC_URL="$CLOUD_URL"
export KODE_STREAM_COOKIE_SECRET="$COOKIE_SECRET"
export KODE_STREAM_ADMIN_USERS="$ADMIN_USERS"
# The proxy and the server share this key. A real deployment generates its own.
export KODE_STREAM_PROXY_SIGNATURE_KEY="${KODE_STREAM_PROXY_SIGNATURE_KEY:-sha256:local-stack-proxy-signature-key-0000}"
export KODE_STREAM_CLOUD_SANDBOX="$SANDBOX"

# The server hosts the harness sandbox. Its bare remote stands in for the Git host.
[[ -d "$SANDBOX/remote.git" ]] || "$ROOT_DIR/scripts/harness-sandbox.sh" init "$SANDBOX" >/dev/null

if [[ -f "$OVERRIDE" ]]; then log "Adding $OVERRIDE"; fi
log "Starting the Cloud stack (engine: $ENGINE, sandbox: $SANDBOX)"
"${compose[@]}" up -d --build
wait_for_health "$CLOUD_URL"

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
log "Ready at $CLOUD_URL. The harness is on and finds the sandbox's tasks."
log "Next sandbox task: scripts/harness-sandbox.sh next $SANDBOX"
