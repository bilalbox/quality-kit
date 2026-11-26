#!/usr/bin/env bash
# Shared run-all-then-summarize helpers for Host gates (REFERENCE.md Host gate contract).
# Sourced by tools/quality/<pack>/gate.sh as ../gate-lib.sh. Not a Host entrypoint.
# Host gates set the global `mode` (or call quality_gate_parse_args) before calling
# quality_gate_require_mode / finish.
# shellcheck shell=bash

_quality_gate_tmp=""

quality_gate_cleanup() {
	if [[ -n "${_quality_gate_tmp:-}" ]]; then
		rm -f "${_quality_gate_tmp}"
		_quality_gate_tmp=""
	fi
}

_quality_gate_is_verbose() {
	case "${QUALITY_GATE_VERBOSE:-}" in
		"" | 0 | [Ff][Aa][Ll][Ss][Ee]) return 1 ;;
		*) return 0 ;;
	esac
}

# Parse common gate flags (--verbose) and positional args from "$@".
# Sets global `mode` (default: full) and `quality_gate_args` (remaining positional args).
# Exports QUALITY_GATE_VERBOSE=1 when --verbose is passed so dispatched Host gates
# and step helpers (e.g. run-secret-scan.sh) inherit verbosity.
quality_gate_parse_args() {
	local positional=()
	local arg
	for arg in "$@"; do
		case "${arg}" in
			--verbose)
				QUALITY_GATE_VERBOSE=1
				export QUALITY_GATE_VERBOSE
				;;
			--) ;;
			*)
				positional+=("${arg}")
				;;
		esac
	done

	if ((${#positional[@]} > 0)); then
		mode="${positional[0]}"
		if ((${#positional[@]} > 1)); then
			# shellcheck disable=SC2034 # read by Host gates with extra positional args (e.g. js-ts)
			quality_gate_args=("${positional[@]:1}")
		else
			# shellcheck disable=SC2034
			quality_gate_args=()
		fi
	else
		mode="full"
		# shellcheck disable=SC2034
		quality_gate_args=()
	fi
}

_quality_gate_start_timer() {
	if [[ -n "${EPOCHREALTIME:-}" ]]; then
		local rt="${EPOCHREALTIME}"
		local sec="${rt%%[.,]*}"
		local frac="${rt#*[.,]}"
		frac="${frac:-0}"
		_qg_t0_ds=$((sec * 10 + 10#${frac:0:1}))
		_qg_t0_s=""
	else
		_qg_t0_ds=""
		_qg_t0_s="${SECONDS}"
	fi
}

_quality_gate_format_elapsed() {
	if [[ -n "${_qg_t0_ds:-}" && -n "${EPOCHREALTIME:-}" ]]; then
		local rt="${EPOCHREALTIME}"
		local sec="${rt%%[.,]*}"
		local frac="${rt#*[.,]}"
		frac="${frac:-0}"
		local now_ds=$((sec * 10 + 10#${frac:0:1}))
		local diff=$((now_ds - _qg_t0_ds))
		if ((diff < 0)); then diff=0; fi
		_qg_elapsed="$((diff / 10)).$((diff % 10))s"
	else
		local t0="${_qg_t0_s:-0}"
		local diff=$((SECONDS - t0))
		if ((diff < 0)); then diff=0; fi
		_qg_elapsed="${diff}s"
	fi
}

# Clear the failure list (Hosts that parse mode themselves call this instead of require_mode).
quality_gate_begin() {
	failed=()
	trap quality_gate_cleanup EXIT
}

# Validate `mode` (already set by the caller) and clear the failure list.
# Usage string is appended after `$0` on bad input (default: [fast|full]).
quality_gate_require_mode() {
	local usage="${1:-[fast|full]}"
	# shellcheck disable=SC2154 # mode set by Host gate before sourcing this lib
	case "${mode}" in
		fast|full) ;;
		*)
			echo "usage: $0 ${usage}" >&2
			exit 2
			;;
	esac
	quality_gate_begin
}

_quality_gate_print_capped() {
	local file="$1"
	shift
	local max_lines="${QUALITY_GATE_MAX_LINES:-80}"
	local total_lines
	total_lines="$(wc -l < "${file}")"
	total_lines="${total_lines// /}"

	if ((total_lines <= max_lines)); then
		cat "${file}"
		return 0
	fi

	local head_lines=$(( (max_lines * 5 + 4) / 8 ))
	if ((head_lines < 1 && max_lines >= 1)); then
		head_lines=1
	fi
	local tail_lines=$((max_lines - head_lines))
	local omitted=$((total_lines - head_lines - tail_lines))

	if ((head_lines > 0)); then
		head -n "${head_lines}" "${file}"
	fi
	echo "[... ${omitted} lines omitted; re-run with --verbose or QUALITY_GATE_VERBOSE=1, or run: $*]"
	if ((tail_lines > 0)); then
		tail -n "${tail_lines}" "${file}"
	fi
}

# Run one named step; failures append to `failed` and do not abort the gate.
step() {
	local name="$1"
	shift

	if _quality_gate_is_verbose; then
		echo "==> ${name}"
		if ! "$@"; then
			failed+=("${name}")
		fi
		return 0
	fi

	local tmp rc=0
	tmp="$(mktemp)"
	_quality_gate_tmp="${tmp}"

	_quality_gate_start_timer
	if "$@" >"${tmp}" 2>&1; then
		rc=0
	else
		rc=$?
	fi
	_quality_gate_format_elapsed

	if ((rc == 0)); then
		echo "✓ ${name} (${_qg_elapsed})"
	else
		failed+=("${name}")
		echo "✗ ${name} (${_qg_elapsed})"
		_quality_gate_print_capped "${tmp}" "$@"
	fi

	rm -f "${tmp}"
	_quality_gate_tmp=""
}

quality_gate_succeeded() {
	((${#failed[@]} == 0))
}

# Print the success/failure summary and exit (0 or 1).
quality_gate_finish() {
	if quality_gate_succeeded; then
		echo "# gate:${mode} ok"
		exit 0
	fi
	echo
	echo "# gate:${mode} FAILED: ${failed[*]}"
	exit 1
}

# Failure summary without exiting — for Hosts that print extra diagnostics first.
quality_gate_print_failure() {
	echo
	echo "# gate:${mode} FAILED: ${failed[*]}"
}
