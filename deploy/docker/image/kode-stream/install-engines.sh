#!/bin/sh
# install-engines.sh <engine id>[,<engine id>...]
#
# Installs the CLIs these ids name in the manifest `engines` beside this script, in one npm install. An id outside the
# manifest, an empty list and a line of another shape fail, and nothing is installed.
set -euf

manifest="$(dirname "$0")/engines"
ids="$(printf '%s' "${1:-}" | tr ',' ' ')"
fail() {
	echo "install-engines: $*" >&2
	exit 1
}

known="$(awk '!/^#/ && NF { print $1 }' "$manifest" | tr '\n' ' ')"
malformed="$(awk '!/^#/ && NF && NF != 4 { print FNR }' "$manifest")"
[ -z "$malformed" ] || fail "line $malformed of the manifest does not hold an id, a command, a package and a version"

packages=''
commands=''
for id in $ids; do
	line="$(awk -v id="$id" '!/^#/ && $1 == id { print $2, $3 "@" $4 }' "$manifest")"
	[ -n "$line" ] || fail "ENGINES names $id, which the manifest does not hold: use ${known% }"
	commands="$commands ${line%% *}"
	packages="$packages ${line#* }"
done
[ -n "$packages" ] || fail "ENGINES names no engine: use ${known% }"

# No package name and no version holds a space.
# shellcheck disable=SC2086
npm install --global --no-fund --no-audit $packages
for command in $commands; do
	command -v "$command" >/dev/null || fail "the manifest names the command $command, which its package does not install"
done
