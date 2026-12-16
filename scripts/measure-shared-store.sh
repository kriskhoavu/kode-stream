#!/usr/bin/env bash
# Measures SQLite on a shared server: the harness's claim loops and ten people's board reads together, on one store
# seeded past the largest workspace preset (BenchmarkSharedServerClaimsAndBoardReads in internal/storage). Each round
# must reach the claim rate and stay under the slowest read that plans/platform/KS-009/README.md sets.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROUNDS="${ROUNDS:-3}"
READS="${READS:-200}"
# The harness asks for at most 52 claims in one second: every slot of its four pools (4 x 8) and a full stage cycle
# (20), at the shortest worker interval (1 s).
MIN_CLAIMS_PER_SECOND="${MIN_CLAIMS_PER_SECOND:-52}"
# A board refresh that takes longer than a second reads as a stall.
MAX_SLOWEST_READ_MS="${MAX_SLOWEST_READ_MS:-1000}"

cd "$ROOT_DIR"
output="$(go test ./internal/storage/ -run '^$' -bench '^BenchmarkSharedServerClaimsAndBoardReads$' \
  -benchtime "${READS}x" -count "$ROUNDS")"
printf '%s\n' "$output"

printf '%s\n' "$output" | python3 -c '
import re, sys

min_claims, max_slowest = float(sys.argv[1]), float(sys.argv[2])
rounds = [line for line in sys.stdin if line.startswith("BenchmarkSharedServerClaimsAndBoardReads")]
if not rounds:
    sys.exit("no measurement in the output")
failed = False
for number, line in enumerate(rounds, 1):
    metrics = {unit: float(value) for value, unit in re.findall(r"([0-9.]+) ([a-z0-9/-]+)", line)}
    claims, slowest, p99 = metrics["claims/s"], metrics["slowest-read-ms"], metrics["p99-read-ms"]
    ok = claims >= min_claims and slowest <= max_slowest
    failed = failed or not ok
    verdict = "pass" if ok else "FAIL"
    print(f"round {number}: {claims:.0f} claims/s (limit >= {min_claims:.0f}), slowest read {slowest:.0f} ms "
          f"(limit <= {max_slowest:.0f}), p99 {p99:.0f} ms: {verdict}")
sys.exit(1 if failed else 0)
' "$MIN_CLAIMS_PER_SECOND" "$MAX_SLOWEST_READ_MS"
