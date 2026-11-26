import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { desiredState } from "../scripts/desired-state";
import { kitRoot } from "../scripts/kit-fs";
import {
	composeAgentHooksSettings,
	composeAgentHooksSh,
	composeCursorHooksSettings,
} from "../scripts/packs/local";
import { loadPins } from "../scripts/pins";
import type { PackId } from "../scripts/packs";

function tempTarget(): string {
	return mkdtempSync(join(tmpdir(), "quality-kit-"));
}

function runApply(target: string, packs: string, extra: string[] = []) {
	return spawnSync(
		join(kitRoot, "node_modules", ".bin", "tsx"),
		[
			join(kitRoot, "scripts", "apply.ts"),
			"--target",
			target,
			"--packs",
			packs,
			...extra,
		],
		{ encoding: "utf8" },
	);
}

test("compose: agent hooks settings wire PostToolUse Edit|MultiEdit|Write and Stop to agent-hooks.sh", () => {
	const settings = JSON.parse(composeAgentHooksSettings(["dart"])) as {
		description: string;
		hooks: {
			PostToolUse: { matcher: string; hooks: { command: string }[] }[];
			Stop: { hooks: { command: string }[] }[];
		};
	};
	assert.match(settings.description, /quality-kit agent hooks/);
	assert.equal(settings.hooks.PostToolUse[0]!.matcher, "Edit|MultiEdit|Write");
	assert.match(
		settings.hooks.PostToolUse[0]!.hooks[0]!.command,
		/tools\/quality\/agent-hooks\.sh post-edit/,
	);
	assert.match(
		settings.hooks.Stop[0]!.hooks[0]!.command,
		/tools\/quality\/agent-hooks\.sh stop/,
	);
});

test("compose: Cursor hooks settings wire afterFileEdit and stop to agent-hooks.sh", () => {
	const config = JSON.parse(composeCursorHooksSettings(["dart"])) as {
		version: number;
		hooks: {
			afterFileEdit: { command: string }[];
			stop: { command: string }[];
		};
	};
	assert.equal(config.version, 1);
	assert.equal(
		config.hooks.afterFileEdit[0]!.command,
		"./tools/quality/agent-hooks.sh post-edit",
	);
	assert.equal(
		config.hooks.stop[0]!.command,
		"./tools/quality/agent-hooks.sh stop",
	);
});

test("compose: Stop uses top-level gate fast (not a Host-namespaced gate)", () => {
	for (const packs of [
		["dart"],
		["kotlin-android"],
		["js-ts", "dart"],
		["dart", "kotlin-android"],
	] as PackId[][]) {
		const sh = composeAgentHooksSh(packs);
		assert.match(sh, /tools\/quality\/gate\.sh"?\s+fast/);
		assert.doesNotMatch(sh, /tools\/quality\/dart\/gate\.sh/);
		assert.doesNotMatch(sh, /tools\/quality\/kotlin-android\/gate\.sh/);
	}
	const jsOnly = composeAgentHooksSh(["js-ts"]);
	assert.match(jsOnly, /pnpm gate:fast/);
	assert.doesNotMatch(jsOnly, /tools\/quality\/gate\.sh/);
});

test("compose: post-edit routes changed files to each selected Host and Python Fragment", () => {
	const ruffPin = loadPins().python.ruff;
	const multi = composeAgentHooksSh(["js-ts", "dart", "kotlin-android"]);
	assert.match(multi, /biome check --write/);
	assert.match(multi, /tools\/quality\/dart\/run-format\.sh"?\s+--fix/);
	assert.match(
		multi,
		/tools\/quality\/kotlin-android\/run-format\.sh"?\s+--fix/,
	);
	assert.doesNotMatch(multi, /tools\/quality\/python\/run-format/);
	assert.doesNotMatch(multi, /uvx ruff@/);

	const jsPyFragment = composeAgentHooksSh(["js-ts", "python"]);
	assert.match(jsPyFragment, /\.py\|\.pyi\)/);
	assert.match(
		jsPyFragment,
		new RegExp(`uvx ruff@${ruffPin.replaceAll(".", "\\.")} format`),
	);
	assert.match(
		jsPyFragment,
		new RegExp(`uvx ruff@${ruffPin.replaceAll(".", "\\.")} check --fix`),
	);
	assert.doesNotMatch(jsPyFragment, /tools\/quality\/python\/run-format/);

	const dartOnly = composeAgentHooksSh(["dart"]);
	assert.doesNotMatch(dartOnly, /biome check/);
	assert.doesNotMatch(dartOnly, /kotlin-android/);
	assert.match(dartOnly, /tools\/quality\/dart\/run-format\.sh"?\s+--fix/);

	const pythonHost = composeAgentHooksSh(["python", "dart"]);
	assert.match(pythonHost, /\.py\|\.pyi\)/);
	assert.match(
		pythonHost,
		/tools\/quality\/python\/run-format\.sh"?\s+--fix/,
	);
	assert.match(
		pythonHost,
		new RegExp(`uvx ruff@${ruffPin.replaceAll(".", "\\.")} check --fix`),
	);
	assert.match(pythonHost, /tools\/quality\/dart\/run-format\.sh"?\s+--fix/);
});

test("desiredState: agent hooks Placements present by default, absent when opted out", () => {
	const on = desiredState(tempTarget(), ["dart"]);
	const settings = on.rootPlacements.find(
		(p) => p.targetRel === ".claude/settings.json",
	);
	const cursor = on.rootPlacements.find(
		(p) => p.targetRel === ".cursor/hooks.json",
	);
	const script = on.rootPlacements.find(
		(p) => p.targetRel === "tools/quality/agent-hooks.sh",
	);
	assert.equal(settings?.kind, "owned");
	assert.equal(settings?.content, composeAgentHooksSettings(["dart"]));
	assert.equal(cursor?.kind, "owned");
	assert.equal(cursor?.content, composeCursorHooksSettings(["dart"]));
	assert.equal(script?.kind, "owned");
	assert.equal(script?.executable, true);
	assert.equal(script?.content, composeAgentHooksSh(["dart"]));
	assert.match(
		on.rootPlacements.find((p) => p.targetRel === "AGENTS.quality.md")!
			.content!,
		/Agent hooks/,
	);

	const off = desiredState(tempTarget(), ["dart"], { agentHooks: false });
	assert.ok(
		!off.rootPlacements.some((p) => p.targetRel === ".claude/settings.json"),
	);
	assert.ok(
		!off.rootPlacements.some((p) => p.targetRel === ".cursor/hooks.json"),
	);
	assert.ok(
		!off.rootPlacements.some(
			(p) => p.targetRel === "tools/quality/agent-hooks.sh",
		),
	);
});

test("desiredState: multi-Host agent hooks compose once", () => {
	const packs: PackId[] = ["js-ts", "dart"];
	const state = desiredState(tempTarget(), packs, { agentHooks: true });
	assert.equal(
		state.rootPlacements.filter((p) => p.targetRel === ".claude/settings.json")
			.length,
		1,
	);
	assert.equal(
		state.rootPlacements.filter((p) => p.targetRel === ".cursor/hooks.json")
			.length,
		1,
	);
	assert.equal(
		state.rootPlacements.filter(
			(p) => p.targetRel === "tools/quality/agent-hooks.sh",
		).length,
		1,
	);
});

test("apply: places agent hooks by default; --no-agent-hooks omits them and persists opt-out", () => {
	const defaultTarget = tempTarget();
	const applied = runApply(defaultTarget, "dart");
	assert.equal(applied.status, 0, `${applied.stdout}${applied.stderr}`);
	assert.ok(existsSync(join(defaultTarget, ".claude/settings.json")));
	assert.ok(existsSync(join(defaultTarget, ".cursor/hooks.json")));
	assert.ok(existsSync(join(defaultTarget, "tools/quality/agent-hooks.sh")));
	const settings = JSON.parse(
		readFileSync(join(defaultTarget, ".claude/settings.json"), "utf8"),
	) as { hooks: { Stop: unknown[] } };
	assert.ok(settings.hooks.Stop.length > 0);
	const defaultLock = JSON.parse(
		readFileSync(join(defaultTarget, ".quality-kit.lock.json"), "utf8"),
	) as { agentHooks?: boolean };
	assert.equal(defaultLock.agentHooks, true);

	const optOutTarget = tempTarget();
	const without = runApply(optOutTarget, "dart", ["--no-agent-hooks"]);
	assert.equal(without.status, 0, `${without.stdout}${without.stderr}`);
	assert.ok(!existsSync(join(optOutTarget, ".claude/settings.json")));
	assert.ok(!existsSync(join(optOutTarget, ".cursor/hooks.json")));
	assert.ok(!existsSync(join(optOutTarget, "tools/quality/agent-hooks.sh")));
	const optOutLock = JSON.parse(
		readFileSync(join(optOutTarget, ".quality-kit.lock.json"), "utf8"),
	) as { agentHooks?: boolean };
	assert.equal(optOutLock.agentHooks, false);

	// Subsequent apply without flags honors persisted agentHooks: false.
	const reapply = runApply(optOutTarget, "dart");
	assert.equal(reapply.status, 0, `${reapply.stdout}${reapply.stderr}`);
	assert.ok(!existsSync(join(optOutTarget, ".claude/settings.json")));
});

test("audit: legacy Target with lock file lacking agentHooks and .claude/settings.json does not fail on missing agent hooks", () => {
	const target = tempTarget();
	const applied = runApply(target, "dart", ["--no-agent-hooks"]);
	assert.equal(applied.status, 0, `${applied.stdout}${applied.stderr}`);
	// Rewrite lock file to pre-#26 v1 shape (no agentHooks field, no .claude/settings.json).
	const lock = JSON.parse(
		readFileSync(join(target, ".quality-kit.lock.json"), "utf8"),
	) as { version: number; kitRevision: string | null; files: Record<string, string> };
	writeFileSync(
		join(target, ".quality-kit.lock.json"),
		JSON.stringify({
			version: lock.version,
			kitRevision: lock.kitRevision,
			files: lock.files,
		}),
	);

	const audited = spawnSync(
		join(kitRoot, "node_modules", ".bin", "tsx"),
		[join(kitRoot, "scripts", "audit.ts"), "--target", target, "--packs", "dart"],
		{ encoding: "utf8" },
	);
	assert.doesNotMatch(audited.stdout, /\.claude\/settings\.json/);
	assert.doesNotMatch(audited.stdout, /\.cursor\/hooks\.json/);
	assert.doesNotMatch(audited.stdout, /tools\/quality\/agent-hooks\.sh/);
});

test("agent-hooks stop: failing top-level gate fast exits 2 with failure output", () => {
	const target = tempTarget();
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	writeFileSync(
		join(target, "tools/quality", "gate.sh"),
		'#!/usr/bin/env bash\necho "gate boom" >&2\nexit 1\n',
	);
	chmodSync(join(target, "tools/quality", "gate.sh"), 0o755);
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["dart"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const res = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["stop"],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, CLAUDE_PROJECT_DIR: target },
			input: JSON.stringify({ stop_hook_active: false }),
		},
	);
	assert.equal(res.status, 2, `${res.stdout}${res.stderr}`);
	assert.match(res.stderr, /gate boom/);
});

test("agent-hooks stop: skip when stop_hook_active to avoid a block loop", () => {
	const target = tempTarget();
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	writeFileSync(
		join(target, "tools/quality", "gate.sh"),
		'#!/usr/bin/env bash\nexit 1\n',
	);
	chmodSync(join(target, "tools/quality", "gate.sh"), 0o755);
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["dart"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const res = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["stop"],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, CLAUDE_PROJECT_DIR: target },
			input: JSON.stringify({ stop_hook_active: true }),
		},
	);
	assert.equal(res.status, 0, `${res.stdout}${res.stderr}`);
});

test("agent-hooks stop: Cursor loop_count > 0 or aborted/error status skips; loop_count 0 and empty stdin run gate", () => {
	const target = tempTarget();
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	writeFileSync(
		join(target, "tools/quality", "gate.sh"),
		'#!/usr/bin/env bash\necho "cursor gate boom" >&2\nexit 1\n',
	);
	chmodSync(join(target, "tools/quality", "gate.sh"), 0o755);
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["dart"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const runStop = (input: string) =>
		spawnSync(join(target, "tools/quality", "agent-hooks.sh"), ["stop"], {
			cwd: target,
			encoding: "utf8",
			input,
		});

	// First Cursor stop runs gate and blocks (exit 2).
	const first = runStop(JSON.stringify({ status: "completed", loop_count: 0 }));
	assert.equal(first.status, 2, `${first.stdout}${first.stderr}`);
	assert.match(first.stderr, /cursor gate boom/);

	// Empty stdin treated as {} -> runs gate and blocks (exit 2).
	const empty = runStop("");
	assert.equal(empty.status, 2, `${empty.stdout}${empty.stderr}`);
	assert.match(empty.stderr, /cursor gate boom/);

	// Subsequent Cursor stop loop_count >= 1 skips (exit 0).
	const looped = runStop(JSON.stringify({ status: "completed", loop_count: 1 }));
	assert.equal(looped.status, 0, `${looped.stdout}${looped.stderr}`);

	// Cursor aborted / error stops skip (exit 0).
	const aborted = runStop(JSON.stringify({ status: "aborted", loop_count: 0 }));
	assert.equal(aborted.status, 0, `${aborted.stdout}${aborted.stderr}`);
	const errored = runStop(JSON.stringify({ status: "error", loop_count: 0 }));
	assert.equal(errored.status, 0, `${errored.stdout}${errored.stderr}`);
});

test("agent-hooks post-edit: empty stdin exits 0 cleanly", () => {
	const target = tempTarget();
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["dart"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const res = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["post-edit"],
		{ cwd: target, encoding: "utf8", input: "" },
	);
	assert.equal(res.status, 0, `${res.stdout}${res.stderr}`);
});

test("agent-hooks post-edit: js-ts + python Fragment runs pinned ruff format and check on .py/.pyi for Claude Code and Cursor payloads", () => {
	const ruffPin = loadPins().python.ruff;
	const target = tempTarget();
	const binDir = join(target, "mock-bin");
	const logFile = join(target, "uvx.log");
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	mkdirSync(binDir, { recursive: true });
	writeFileSync(
		join(binDir, "uvx"),
		`#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${logFile}"\n`,
	);
	chmodSync(join(binDir, "uvx"), 0o755);
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["js-ts", "python"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const env = {
		...process.env,
		PATH: `${binDir}:${process.env.PATH ?? ""}`,
	};

	// Claude Code payload (.py)
	const claudeRes = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["post-edit"],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...env, CLAUDE_PROJECT_DIR: target },
			input: JSON.stringify({
				tool_input: { file_path: join(target, "app/main.py") },
			}),
		},
	);
	assert.equal(claudeRes.status, 0, `${claudeRes.stdout}${claudeRes.stderr}`);

	// Cursor payload (.pyi)
	const cursorRes = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["post-edit"],
		{
			cwd: target,
			encoding: "utf8",
			env,
			input: JSON.stringify({ file_path: join(target, "app/types.pyi") }),
		},
	);
	assert.equal(cursorRes.status, 0, `${cursorRes.stdout}${cursorRes.stderr}`);

	const calls = readFileSync(logFile, "utf8").trim().split("\n");
	assert.deepEqual(calls, [
		`ruff@${ruffPin} format -- app/main.py`,
		`ruff@${ruffPin} check --fix -- app/main.py`,
		`ruff@${ruffPin} format -- app/types.pyi`,
		`ruff@${ruffPin} check --fix -- app/types.pyi`,
	]);
});

test("agent-hooks post-edit: unfixable js-ts Biome error exits 2 with diagnostics on stderr", () => {
	const target = tempTarget();
	const binDir = join(target, "mock-bin");
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	mkdirSync(binDir, { recursive: true });
	writeFileSync(
		join(binDir, "pnpm"),
		'#!/usr/bin/env bash\necho "src/app.ts:3:1 lint/suspicious/noExplicitAny"\nexit 1\n',
	);
	chmodSync(join(binDir, "pnpm"), 0o755);
	writeFileSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		composeAgentHooksSh(["js-ts"]),
	);
	chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

	const res = spawnSync(
		join(target, "tools/quality", "agent-hooks.sh"),
		["post-edit"],
		{
			cwd: target,
			encoding: "utf8",
			env: {
				...process.env,
				CLAUDE_PROJECT_DIR: target,
				PATH: `${binDir}:${process.env.PATH ?? ""}`,
			},
			input: JSON.stringify({
				tool_input: { file_path: join(target, "src/app.ts") },
			}),
		},
	);
	assert.equal(res.status, 2, `${res.stdout}${res.stderr}`);
	assert.match(res.stderr, /lint\/suspicious\/noExplicitAny/);
});

test("agent-hooks post-edit: unfixable Python Ruff error exits 2 with diagnostics on stderr (Fragment and Host)", () => {
	for (const packs of [
		["js-ts", "python"],
		["python"],
	] as PackId[][]) {
		const target = tempTarget();
		const binDir = join(target, "mock-bin");
		mkdirSync(join(target, "tools/quality/python"), { recursive: true });
		mkdirSync(binDir, { recursive: true });
		writeFileSync(
			join(target, "tools/quality/python/run-format.sh"),
			"#!/usr/bin/env bash\nexit 0\n",
		);
		chmodSync(join(target, "tools/quality/python/run-format.sh"), 0o755);
		writeFileSync(
			join(binDir, "uvx"),
			'#!/usr/bin/env bash\nif [[ "$*" == *" check "* ]]; then\n  echo "app/main.py:1:1: F821 Undefined name"\n  exit 1\nfi\nexit 0\n',
		);
		chmodSync(join(binDir, "uvx"), 0o755);
		writeFileSync(
			join(target, "tools/quality", "agent-hooks.sh"),
			composeAgentHooksSh(packs),
		);
		chmodSync(join(target, "tools/quality", "agent-hooks.sh"), 0o755);

		const res = spawnSync(
			join(target, "tools/quality", "agent-hooks.sh"),
			["post-edit"],
			{
				cwd: target,
				encoding: "utf8",
				env: {
					...process.env,
					PATH: `${binDir}:${process.env.PATH ?? ""}`,
				},
				input: JSON.stringify({ file_path: join(target, "app/main.py") }),
			},
		);
		assert.equal(
			res.status,
			2,
			`${packs.join(",")}: ${res.stdout}${res.stderr}`,
		);
		assert.match(res.stderr, /F821 Undefined name/);
	}
});

test("agent-hooks post-edit: only checks the edited file path from stdin", () => {
	const sh = composeAgentHooksSh(["js-ts"]);
	assert.match(sh, /tool_input/);
	assert.match(sh, /file_path/);
	assert.doesNotMatch(sh, /biome check --write \./);
});
