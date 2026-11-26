#!/usr/bin/env bash
# quality-kit python gate.
# Usage: ./tools/quality/python/gate.sh [diff|fast|full] [--base <ref>] [--verbose]
#   diff — changed .py format + lint + types + secrets --diff + file-size
#   fast — format + lint + types + boundaries + deadcode + secrets + file-size
#   full — fast + osv-scanner + coverage ratchet (default for CI / pre-push)
# Every step runs even after a failure so one invocation reports everything
# (same run-all contract as other Hosts; see REFERENCE.md / #15).
# Local multi-Host Targets use the composed ./tools/quality/gate.sh instead.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Target layout: tools/quality/gate-lib.sh (shared layer). Kit path differs.
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/../gate-lib.sh"

mode=""
quality_gate_parse_args "$@"
quality_gate_require_mode "[diff|fast|full] [--base <ref>] [--verbose]"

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
	py_files=()
	py_config_changed=0
	for f in "${changed_files[@]+"${changed_files[@]}"}"; do
		case "${f}" in
			*.py|*.pyi) py_files+=("${f}") ;;
			pyproject.toml|*/pyproject.toml|tach.toml) py_config_changed=1 ;;
		esac
	done

	if ((${#py_files[@]} > 0)); then
		step_parallel format "${SCRIPT_DIR}/run-format.sh" --files "${py_files[@]}"
		step_parallel lint "${SCRIPT_DIR}/run-lint.sh" "${py_files[@]}"
	fi
	if ((${#py_files[@]} > 0 || py_config_changed)); then
		step_parallel types "${SCRIPT_DIR}/run-types.sh"
	fi
	step_parallel secrets "${SCRIPT_DIR}/../run-secret-scan.sh" --diff
	step_parallel file-size "${SCRIPT_DIR}/../run-file-size-ratchet.sh"
	flush_parallel
	quality_gate_finish
fi

echo "# gate:${mode}"
step_parallel format "${SCRIPT_DIR}/run-format.sh"
step_parallel lint "${SCRIPT_DIR}/run-lint.sh"
step_parallel types "${SCRIPT_DIR}/run-types.sh"
step_parallel boundaries "${SCRIPT_DIR}/run-boundaries.sh"
step_parallel deadcode "${SCRIPT_DIR}/run-deadcode.sh"
step_parallel secrets "${SCRIPT_DIR}/../run-secret-scan.sh"
step_parallel file-size "${SCRIPT_DIR}/../run-file-size-ratchet.sh"
flush_parallel

if [[ "${mode}" == "full" ]]; then
	step vulns "${SCRIPT_DIR}/../run-vuln-scan.sh"
	# Collector runs pytest under coverage.py; replaces bare run-test.sh.
	step coverage "${SCRIPT_DIR}/../run-coverage-ratchet.sh" --pack python
fi

quality_gate_finish
