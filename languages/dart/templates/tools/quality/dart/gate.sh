#!/usr/bin/env bash
# quality-kit dart gate.
# Usage: ./tools/quality/dart/gate.sh [diff|fast|full] [--base <ref>] [--verbose]
#   diff — changed .dart format + affected package root analyze + secrets --diff + file-size
#   fast — format + analyze + secrets + file-size + deps
#   full — fast + vulns + coverage ratchet (default for CI / pre-push)
# Every step runs even after a failure so one invocation reports everything.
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
	dart_files=()
	dart_touched=()
	for f in "${changed_files[@]+"${changed_files[@]}"}"; do
		case "${f}" in
			*.dart)
				dart_files+=("${f}")
				dart_touched+=("${f}")
				;;
			pubspec.yaml|*/pubspec.yaml|pubspec.lock|*/pubspec.lock|analysis_options.yaml|*/analysis_options.yaml)
				dart_touched+=("${f}")
				;;
		esac
	done

	affected_roots=()
	if ((${#dart_touched[@]} > 0)); then
		# shellcheck source=lib.sh
		source "${SCRIPT_DIR}/lib.sh"
		all_roots=()
		mapfile -t all_roots < <(quality_dart_roots 2>/dev/null || true)
		for root in "${all_roots[@]+"${all_roots[@]}"}"; do
			for f in "${dart_touched[@]}"; do
				if [[ "${root}" == "." || "${f}" == "${root}/"* ]]; then
					affected_roots+=("${root}")
					break
				fi
			done
		done
	fi

	if ((${#dart_files[@]} > 0)); then
		step_parallel format "${SCRIPT_DIR}/run-format.sh" --files "${dart_files[@]}"
	fi
	if ((${#affected_roots[@]} > 0)); then
		step_parallel analyze "${SCRIPT_DIR}/run-analyze.sh" "${affected_roots[@]}"
	fi
	step_parallel secrets "${SCRIPT_DIR}/../run-secret-scan.sh" --diff
	step_parallel file-size "${SCRIPT_DIR}/../run-file-size-ratchet.sh"
	flush_parallel
	quality_gate_finish
fi

echo "# gate:${mode}"
step_parallel format "${SCRIPT_DIR}/run-format.sh"
step_parallel analyze "${SCRIPT_DIR}/run-analyze.sh"
step_parallel secrets "${SCRIPT_DIR}/../run-secret-scan.sh"
step_parallel file-size "${SCRIPT_DIR}/../run-file-size-ratchet.sh"
flush_parallel
# Keep deps after analyze to avoid concurrent pub/.dart_tool lock contention.
step deps "${SCRIPT_DIR}/run-deps.sh"

if [[ "${mode}" == "full" ]]; then
	step vulns "${SCRIPT_DIR}/../run-vuln-scan.sh"
	# Collector runs flutter test --coverage; replaces bare run-test.sh.
	step coverage "${SCRIPT_DIR}/../run-coverage-ratchet.sh" --pack dart
fi

quality_gate_finish
