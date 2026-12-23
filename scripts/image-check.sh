#!/usr/bin/env bash
set -euo pipefail

# Builds deploy/docker/image/kode-stream/Dockerfile on the default runtime base, on a JDK base, and with every CLI of the
# manifest `engines` beside it. It runs each tool of each image as uid 10001.
#
# The Dockerfile's ENGINES names the CLIs of the first two images. Each CLI an image names must run at the manifest's
# version, and a CLI it does not name must not be on the path.
#
# The release platform, linux/amd64, is always built. The probes run on the Docker host's native platform only: under
# QEMU, Claude Code's native binary hangs. On an amd64 host the release build is the probed build. Elsewhere the amd64
# build is checked to build, and the release build on an amd64 agent runs it.
#
# Codex's sandbox is reported, never failed on: whether it works depends on what the container runtime allows.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKERFILE="$ROOT_DIR/deploy/docker/image/kode-stream/Dockerfile"
MANIFEST="$ROOT_DIR/deploy/docker/image/kode-stream/engines"
DEFAULT_ENGINES="$(sed -n 's/^ARG ENGINES=//p' "$DOCKERFILE")"
EVERY_ENGINE="$(awk '!/^#/ && NF { print $1 }' "$MANIFEST" | paste -s -d , -)"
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

build_all() {
	local platform="$1" tag="$2"
	build "$platform" "$tag"
	build "$platform" "$tag-jdk" --build-arg "RUNTIME_BASE=$JDK_BASE"
	build "$platform" "$tag-engines" --build-arg "ENGINES=$EVERY_ENGINE"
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

holds() {
	[[ ",$1," == *",$2,"* ]]
}

check_engines() {
	local tag="$1" engines="$2" engine command package version
	probe "$tag" "KS_ENGINES" "echo \"\$KS_ENGINES\" && [[ \"\$KS_ENGINES\" == '$engines' ]]"
	while read -r engine command package version; do
		[[ -n "$engine" && "$engine" != \#* ]] || continue
		if holds "$engines" "$engine"; then
			probe "$tag" "$command --version" "found=\"\$($command --version)\" && echo \"\$found\" && [[ \"\$found\" == *'$version'* ]]"
		else
			probe "$tag" "no $command" "if command -v $command; then exit 1; fi; echo 'not in the image: ENGINES does not name $engine'"
		fi
	done <"$MANIFEST"
}

check() {
	local tag="$1" engines="$2" java="$3" output
	log "Probing $tag ($NATIVE_PLATFORM) as uid 10001"
	# The binary has no version flag. Its usage text proves it runs.
	probe "$tag" "kode-stream" '/app/kode-stream 2>&1 | grep -m1 "kode-stream serve"'
	check_engines "$tag" "$engines"
	probe "$tag" "node --version" 'node --version'
	probe "$tag" "git --version" 'git --version'
	probe "$tag" "bash -c true" 'bash -c true && echo "$SHELL"'
	probe "$tag" "write to \$HOME" 'touch "$HOME/.probe" && rm "$HOME/.probe" && echo "$HOME"'
	if [[ "$java" == yes ]]; then
		probe "$tag" "java -version" 'java -version 2>&1'
	fi
	if ! holds "$engines" codex; then
		:
	elif output="$(in_image "$tag" 'cd "$HOME" && codex sandbox linux -- /bin/true' 2>&1)"; then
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
[[ -n "$DEFAULT_ENGINES" && -n "$EVERY_ENGINE" ]] || {
	echo "image-check reads no engine from the Dockerfile's ENGINES or from the manifest." >&2
	exit 1
}
NATIVE_PLATFORM="linux/$(docker version --format '{{.Server.Arch}}')"

failed=0
build_all "$NATIVE_PLATFORM" kode-stream:image-check
if [[ "$NATIVE_PLATFORM" != "$RELEASE_PLATFORM" ]]; then
	build_all "$RELEASE_PLATFORM" kode-stream:image-check-release
fi
check kode-stream:image-check "$DEFAULT_ENGINES" no
check kode-stream:image-check-jdk "$DEFAULT_ENGINES" yes
check kode-stream:image-check-engines "$EVERY_ENGINE" no
if [[ "$NATIVE_PLATFORM" != "$RELEASE_PLATFORM" ]]; then
	log "Built kode-stream:image-check-release ($RELEASE_PLATFORM, $(size kode-stream:image-check-release))," \
		"kode-stream:image-check-release-jdk ($(size kode-stream:image-check-release-jdk))" \
		"and kode-stream:image-check-release-engines ($(size kode-stream:image-check-release-engines))." \
		"Not probed: this host runs $RELEASE_PLATFORM only under emulation."
fi
if [[ "$failed" -ne 0 ]]; then
	log "A probe failed."
	exit 1
fi
log "Every probe passed."
