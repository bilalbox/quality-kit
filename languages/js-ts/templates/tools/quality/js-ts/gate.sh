#!/usr/bin/env bash
# quality-kit js-ts gate.
# Usage: ./tools/quality/js-ts/gate.sh [diff|fast|full] [--base <ref>] [--verbose] [extra-pnpm-script…]
#   diff — changed-file Biome + secrets --diff + file-size + incremental typecheck (+ relevant Fragments)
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
quality_gate_require_mode "[diff|fast|full] [--base <ref>] [--verbose] [extra-pnpm-script…]"

if [[ "${mode}" == "diff" ]]; then
	changed_files=()
	if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
		mapfile -t changed_files < <(quality_changed_files)
		if ((${#changed_files[@]} == 0)); then
			echo "# gate:diff ok (clean)"
			exit 0
		fi
	fi

	echo "# gate:diff"
	js_files=()
	ts_relevant=0
	py_relevant=0
	for f in "${changed_files[@]+"${changed_files[@]}"}"; do
		case "${f}" in
			*.ts|*.tsx|*.mts|*.cts)
				js_files+=("${f}")
				ts_relevant=1
				;;
			*.js|*.jsx|*.mjs|*.cjs|*.json|*.jsonc|*.css|*.html)
				js_files+=("${f}")
				case "${f}" in
					package.json|*/package.json|tsconfig*.json|*/tsconfig*.json) ts_relevant=1 ;;
				esac
				;;
			*.py|*.pyi|pyproject.toml|*/pyproject.toml|tach.toml)
				py_relevant=1
				;;
		esac
	done

	if ((${#js_files[@]} > 0)); then
		step_parallel lint pnpm exec biome check --no-errors-on-unmatched -- "${js_files[@]}"
	fi
	step_parallel secrets pnpm --silent lint:secrets -- --diff
	step_parallel file-size pnpm --silent lint:file-size
	if ((ts_relevant)); then
		step_parallel typecheck pnpm --silent typecheck
	fi
	for frag in "${extras[@]+"${extras[@]}"}"; do
		if [[ "${frag}" == "lint:py" && "${py_relevant}" -eq 0 ]]; then
			continue
		fi
		step_parallel "${frag}" pnpm --silent "${frag}"
	done
	flush_parallel
	quality_gate_finish
fi

echo "# gate:${mode}"
step_parallel lint pnpm --silent lint
step_parallel secrets pnpm --silent lint:secrets
step_parallel file-size pnpm --silent lint:file-size
step_parallel graph pnpm --silent lint:graph
step_parallel complexity pnpm --silent lint:complexity
step_parallel typecheck pnpm --silent typecheck
for frag in "${extras[@]+"${extras[@]}"}"; do
	step_parallel "${frag}" pnpm --silent "${frag}"
done
flush_parallel

if [[ "${mode}" == "full" ]]; then
	step vulns pnpm --silent lint:vulns
	step coverage pnpm --silent lint:coverage
fi

quality_gate_finish
