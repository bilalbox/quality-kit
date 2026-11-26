#!/usr/bin/env bash
# quality-kit js-ts gate.
# Usage: ./tools/quality/js-ts/gate.sh [fast|full] [--verbose] [extra-pnpm-script…]
#   fast — lint + secrets + file-size + graph + complexity + typecheck (+ Fragment scripts)
#   full — fast + vulns + coverage ratchet (default for CI / pre-push)
# Every step runs even after a failure so one invocation reports everything.
# Fragment Packs append their pnpm script names as extra args (via Desired state).
# Local multi-Host Targets use the composed ./tools/quality/gate.sh instead.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Target layout: tools/quality/gate-lib.sh (shared layer). Kit path differs.
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/../gate-lib.sh"

mode=""
quality_gate_args=()
quality_gate_parse_args "$@"
extras=("${quality_gate_args[@]+"${quality_gate_args[@]}"}")
quality_gate_require_mode "[fast|full] [--verbose] [extra-pnpm-script…]"

echo "# gate:${mode}"
step lint pnpm --silent lint
step secrets pnpm --silent lint:secrets
step file-size pnpm --silent lint:file-size
step graph pnpm --silent lint:graph
step complexity pnpm --silent lint:complexity
step typecheck pnpm --silent typecheck
for frag in "${extras[@]}"; do
	step "${frag}" pnpm --silent "${frag}"
done

if [[ "${mode}" == "full" ]]; then
	step vulns pnpm --silent lint:vulns
	step coverage pnpm --silent lint:coverage
fi

quality_gate_finish
