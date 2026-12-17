#!/usr/bin/env bash
set -euo pipefail

# Builds deploy/docker/image/kode-stream/Dockerfile, once on the default runtime base and once on a JDK base, and runs
# each tool in it as uid 10001.
#
# The release platform, linux/amd64, is always built. The probes run on the Docker host's native platform only: under
# QEMU, Claude Code's native binary hangs. On an amd64 host the release build is the probed build. Elsewhere the amd64
# build is checked to build, and the release build on an amd64 agent runs it.
#
# Codex's sandbox is reported, never failed on: whether it works depends on what the container runtime allows.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKERFILE="$ROOT_DIR/deploy/docker/image/kode-stream/Dockerfile"
RELEASE_PLATFORM="linux/amd64"
JDK_BASE="${KS_JDK_BASE:-eclipse-temurin:25-jdk@sha256:eb239215d8ac266fa3bee3a79b24274dcfb53ce7e762d24d2147685435b1aaec}"

log() { printf '[image-check] %s\n' "$*"; }

build() {
	local platform="$1" tag="$2"
	shift 2
	log "Building $tag ($platform)"
	docker build --platform "$platform" --file "$DOCKERFILE" --tag "$tag" \
		--build-arg "COMMIT_SHA=$(git -C "$ROOT_DIR" rev-parse HEAD)" \
		--build-arg "BUILD_TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$@" "$ROOT_DIR"
}

build_both() {
	local platform="$1" tag="$2"
	build "$platform" "$tag"
	build "$platform" "$tag-jdk" --build-arg "RUNTIME_BASE=$JDK_BASE"
}

in_image() {
	local tag="$1"
	shift
	docker run --rm --platform "$NATIVE_PLATFORM" --user 10001:10001 --entrypoint /bin/bash "$tag" -c "$*" </dev/null
}

probe() {
	local tag="$1" name="$2" command="$3" output
	if output="$(in_image "$tag" "$command" 2>&1)"; then
		printf '  ok    %-22s %s\n' "$name" "$(printf '%s' "$output" | head -n 1)"
	else
		printf '  FAIL  %-22s %s\n' "$name" "$(printf '%s' "$output" | head -n 3 | tr '\n' ' ')"
		failed=1
	fi
}

size() {
	docker image inspect --format '{{.Size}}' "$1" | awk '{printf "%.0f MB", $1 / 1000000}'
}

check() {
	local tag="$1" java="$2" output
	log "Probing $tag ($NATIVE_PLATFORM) as uid 10001"
	# The binary has no version flag. Its usage text proves it runs.
	probe "$tag" "kode-stream" '/app/kode-stream 2>&1 | grep -m1 "kode-stream serve"'
	probe "$tag" "claude --version" 'claude --version'
	probe "$tag" "codex --version" 'codex --version'
	probe "$tag" "node --version" 'node --version'
	probe "$tag" "git --version" 'git --version'
	probe "$tag" "bash -c true" 'bash -c true && echo "$SHELL"'
	probe "$tag" "write to \$HOME" 'touch "$HOME/.probe" && rm "$HOME/.probe" && echo "$HOME"'
	if [[ "$java" == yes ]]; then
		probe "$tag" "java -version" 'java -version 2>&1'
	fi
	if output="$(in_image "$tag" 'cd "$HOME" && codex sandbox linux -- /bin/true' 2>&1)"; then
		printf '  info  %-22s works\n' "codex sandbox"
	else
		printf '  info  %-22s does not work here: %s\n' "codex sandbox" "$(printf '%s' "$output" | tail -n 2 | tr '\n' ' ')"
	fi
	printf '  info  %-22s %s\n' "size" "$(size "$tag")"
}

command -v docker >/dev/null 2>&1 || {
	echo "image-check needs Docker." >&2
	exit 1
}
NATIVE_PLATFORM="linux/$(docker version --format '{{.Server.Arch}}')"

failed=0
build_both "$NATIVE_PLATFORM" kode-stream:image-check
if [[ "$NATIVE_PLATFORM" != "$RELEASE_PLATFORM" ]]; then
	build_both "$RELEASE_PLATFORM" kode-stream:image-check-release
fi
check kode-stream:image-check no
check kode-stream:image-check-jdk yes
if [[ "$NATIVE_PLATFORM" != "$RELEASE_PLATFORM" ]]; then
	log "Built kode-stream:image-check-release ($RELEASE_PLATFORM, $(size kode-stream:image-check-release))" \
		"and kode-stream:image-check-release-jdk ($(size kode-stream:image-check-release-jdk))." \
		"Not probed: this host runs $RELEASE_PLATFORM only under emulation."
fi
if [[ "$failed" -ne 0 ]]; then
	log "A probe failed."
	exit 1
fi
log "Every probe passed."
