import { loadPins } from "../pins";
import { bashGateHostsOf, localHostsOf } from "./local-hosts";
import type { PackId } from "./types";

/** Marker description so audit can recognise kit-owned agent hook settings. */
export const AGENT_HOOKS_DESCRIPTION =
	"quality-kit agent hooks: PostToolUse format/lint on the edited file; Stop runs the top-level gate fast";

/**
 * Claude Code project settings (`.claude/settings.json`) that call the composed
 * `tools/quality/agent-hooks.sh`. Same content for every Host selection.
 */
export function composeAgentHooksSettings(
	_hosts: readonly PackId[] = [],
): string {
	const settings = {
		description: AGENT_HOOKS_DESCRIPTION,
		hooks: {
			PostToolUse: [
				{
					matcher: "Edit|MultiEdit|Write",
					hooks: [
						{
							type: "command",
							command:
								'"$CLAUDE_PROJECT_DIR"/tools/quality/agent-hooks.sh post-edit',
							timeout: 60,
							statusMessage: "Checking edited file",
						},
					],
				},
			],
			Stop: [
				{
					hooks: [
						{
							type: "command",
							command:
								'"$CLAUDE_PROJECT_DIR"/tools/quality/agent-hooks.sh stop',
							timeout: 300,
							statusMessage: "Running gate fast",
						},
					],
				},
			],
		},
	};
	return `${JSON.stringify(settings, null, "\t")}\n`;
}

/**
 * Cursor project hooks (`.cursor/hooks.json`) that call the composed
 * `tools/quality/agent-hooks.sh` for `afterFileEdit` and `stop`.
 */
export function composeCursorHooksSettings(
	_hosts: readonly PackId[] = [],
): string {
	const config = {
		version: 1,
		hooks: {
			afterFileEdit: [
				{
					command: "./tools/quality/agent-hooks.sh post-edit",
				},
			],
			stop: [
				{
					command: "./tools/quality/agent-hooks.sh stop",
				},
			],
		},
	};
	return `${JSON.stringify(config, null, "\t")}\n`;
}

/** Top-level gate fast command for the selection (never a Host-namespaced gate). */
function agentHooksGateFastCmd(hosts: readonly PackId[]): string {
	if (bashGateHostsOf(hosts).length > 0) {
		return '"./tools/quality/gate.sh" fast';
	}
	if (hosts.includes("js-ts")) {
		return "pnpm gate:fast";
	}
	throw new Error("composeAgentHooksSh: no local Host Packs selected");
}

/**
 * Composed helper invoked by Claude Code hooks. `post-edit` checks only the
 * changed file (routed by extension per selected Host); `stop` runs top-level
 * gate fast and exits 2 on failure so Claude is blocked with the output.
 */
export function composeAgentHooksSh(packs: readonly PackId[]): string {
	const local = localHostsOf(packs);
	if (local.length === 0) {
		throw new Error("composeAgentHooksSh: no local Host Packs selected");
	}
	const gateCmd = agentHooksGateFastCmd(local);
	const hasJsTs = local.includes("js-ts");
	const hasPythonHost = local.includes("python");
	const hasPythonFragment = !hasPythonHost && packs.includes("python");
	const hasDart = local.includes("dart");
	const hasKotlin = local.includes("kotlin-android");
	const ruffPin =
		hasPythonHost || hasPythonFragment ? loadPins().python.ruff : null;

	const needsPostEditCheck = hasJsTs || hasPythonHost || hasPythonFragment;
	const postEditBranches: string[] = [];
	if (hasJsTs) {
		postEditBranches.push(
			"\t.js|.cjs|.mjs|.jsx|.ts|.cts|.mts|.tsx|.json|.jsonc)",
			'\t\trel="${file_path#"${ROOT}"/}"',
			'\t\trun_post_edit_check pnpm exec biome check --write --no-errors-on-unmatched "${rel}"',
			"\t\t;;",
		);
	}
	if (hasPythonHost && ruffPin) {
		postEditBranches.push(
			"\t.py|.pyi)",
			'\t\trel="${file_path#"${ROOT}"/}"',
			'\t\trun_post_edit_check "./tools/quality/python/run-format.sh" --fix "${rel}"',
			`\t\trun_post_edit_check uvx ruff@${ruffPin} check --fix -- "\${rel}"`,
			"\t\t;;",
		);
	} else if (hasPythonFragment && ruffPin) {
		postEditBranches.push(
			"\t.py|.pyi)",
			'\t\trel="${file_path#"${ROOT}"/}"',
			`\t\trun_post_edit_check uvx ruff@${ruffPin} format -- "\${rel}"`,
			`\t\trun_post_edit_check uvx ruff@${ruffPin} check --fix -- "\${rel}"`,
			"\t\t;;",
		);
	}
	if (hasDart) {
		postEditBranches.push(
			"\t.dart)",
			'\t\trel="${file_path#"${ROOT}"/}"',
			'\t\t"./tools/quality/dart/run-format.sh" --fix "${rel}"',
			"\t\t;;",
		);
	}
	if (hasKotlin) {
		postEditBranches.push(
			"\t.kt|.kts)",
			'\t\trel="${file_path#"${ROOT}"/}"',
			'\t\t"./tools/quality/kotlin-android/run-format.sh" --fix "${rel}"',
			"\t\t;;",
		);
	}

	const postEditCheckFn = needsPostEditCheck
		? [
				"run_post_edit_check() {",
				"\tlocal out status",
				"\tset +e",
				'\tout=$("$@" 2>&1)',
				"\tstatus=$?",
				"\tset -e",
				'\tif [[ "${status}" -ne 0 ]]; then',
				"\t\tprintf '%s\\n' \"${out}\" >&2",
				"\t\texit 2",
				"\tfi",
				"}",
				"",
			]
		: [];

	const lines = [
		"#!/usr/bin/env bash",
		"# quality-kit agent hooks — Claude Code & Cursor post-edit / stop helper.",
		"# Usage: ./tools/quality/agent-hooks.sh post-edit|stop",
		"# Reads Claude Code or Cursor hook JSON on stdin. Keep thin: Host gates own step logic.",
		"set -euo pipefail",
		"",
		'ROOT="${CLAUDE_PROJECT_DIR:-}"',
		'if [[ -z "${ROOT}" ]]; then',
		'	ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"',
		"fi",
		'cd "${ROOT}"',
		"",
		'mode="${1:-}"',
		'case "${mode}" in',
		"	post-edit|stop) ;;",
		"	*)",
		'		echo "usage: $0 post-edit|stop" >&2',
		"		exit 2",
		"		;;",
		"esac",
		"",
		"# Parse Claude Code or Cursor hook JSON without jq (not assumed on Target PATH).",
		"hook_json=$(cat)",
		'if [[ -z "${hook_json//[[:space:]]/}" ]]; then',
		'	hook_json="{}"',
		"fi",
		"parse_hook() {",
		"	if command -v python3 >/dev/null 2>&1; then",
		"		printf '%s' \"${hook_json}\" | python3 -c '",
		"import json, sys",
		"raw = sys.stdin.read().strip()",
		"d = json.loads(raw) if raw else {}",
		"for key in sys.argv[1:]:",
		"    cur = d",
		'    for p in key.split("."):',
		"        cur = cur.get(p) if isinstance(cur, dict) else None",
		'    if cur is not None and cur != "":',
		"        print(cur)",
		"        break",
		'\' "$@"',
		"	elif command -v node >/dev/null 2>&1; then",
		"		printf '%s' \"${hook_json}\" | node -e '",
		'const fs = require("fs");',
		'const raw = fs.readFileSync(0, "utf8").trim();',
		"const d = raw ? JSON.parse(raw) : {};",
		"for (const key of process.argv.slice(1)) {",
		"  let cur = d;",
		'  for (const p of key.split(".")) cur = cur == null ? undefined : cur[p];',
		'  if (cur !== null && cur !== undefined && cur !== "") {',
		"    process.stdout.write(String(cur));",
		"    break;",
		"  }",
		"}",
		'\' "$@"',
		"	else",
		'		echo "agent-hooks: need python3 or node to parse hook JSON" >&2',
		"		exit 2",
		"	fi",
		"}",
		"",
		'if [[ "${mode}" == "stop" ]]; then',
		'	active="$(parse_hook stop_hook_active || true)"',
		'	if [[ "${active,,}" == "true" ]]; then',
		"		exit 0",
		"	fi",
		'	loop_count="$(parse_hook loop_count || true)"',
		'	if [[ "${loop_count}" =~ ^[0-9]+$ ]] && ((loop_count > 0)); then',
		"		exit 0",
		"	fi",
		'	stop_status="$(parse_hook status || true)"',
		'	if [[ "${stop_status}" == "aborted" || "${stop_status}" == "error" ]]; then',
		"		exit 0",
		"	fi",
		"	set +e",
		`	out=$(${gateCmd} 2>&1)`,
		"	status=$?",
		"	set -e",
		'	if [[ "${status}" -ne 0 ]]; then',
		'		echo "${out}" >&2',
		'		echo "agent-hooks: top-level gate fast failed; fix before finishing." >&2',
		"		exit 2",
		"	fi",
		"	exit 0",
		"fi",
		"",
		"# post-edit: format/lint the single edited file only.",
		...postEditCheckFn,
		'file_path="$(parse_hook tool_input.file_path file_path || true)"',
		'if [[ -z "${file_path}" ]]; then',
		"	exit 0",
		"fi",
		'file_path="${file_path//\\\\//}"',
		'ext=".${file_path##*.}"',
		'case "${ext}" in',
		...postEditBranches,
		"	*)",
		"		exit 0",
		"		;;",
		"esac",
		"",
	];

	return `${lines.join("\n").replace(/\n+$/, "\n")}`;
}
