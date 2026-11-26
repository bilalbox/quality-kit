import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { desiredState } from "../scripts/desired-state";
import { kitRoot } from "../scripts/kit-fs";
import { composeGateSh } from "../scripts/packs/local";

function tempTarget(): string {
	return mkdtempSync(join(tmpdir(), "quality-kit-"));
}

/** Stub scripts: named steps exit 1; others exit 0. */
function writeStubs(
	dir: string,
	rels: readonly string[],
	failing: ReadonlySet<string>,
): void {
	for (const rel of rels) {
		const path = join(dir, rel);
		mkdirSync(join(path, ".."), { recursive: true });
		const name = rel.split("/").pop()!.replace(/\.sh$/, "");
		const exit = failing.has(name) ? 1 : 0;
		writeFileSync(path, `#!/usr/bin/env bash\necho "stub ${name}"\nexit ${exit}\n`);
		chmodSync(path, 0o755);
	}
}

function placeGateLib(target: string): void {
	const quality = join(target, "tools/quality");
	mkdirSync(quality, { recursive: true });
	writeFileSync(
		join(quality, "gate-lib.sh"),
		readFileSync(
			join(kitRoot, "languages/shared/templates/tools/quality/gate-lib.sh"),
			"utf8",
		),
	);
}

test("dart gate: two independent failures both appear in the summary", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	mkdirSync(join(quality, "dart"), { recursive: true });
	const gateSrc = join(
		kitRoot,
		"languages/dart/templates/tools/quality/dart/gate.sh",
	);
	const gate = join(quality, "dart/gate.sh");
	writeFileSync(gate, readFileSync(gateSrc, "utf8"));
	chmodSync(gate, 0o755);

	writeStubs(
		target,
		[
			"tools/quality/dart/run-format.sh",
			"tools/quality/dart/run-analyze.sh",
			"tools/quality/run-secret-scan.sh",
			"tools/quality/run-file-size-ratchet.sh",
			"tools/quality/dart/run-deps.sh",
		],
		new Set(["run-format", "run-analyze"]),
	);

	const result = spawnSync(gate, ["fast"], {
		cwd: target,
		encoding: "utf8",
	});
	const output = `${result.stdout}${result.stderr}`;

	assert.equal(result.status, 1, output);
	assert.match(output, /# gate:fast FAILED: format analyze$/m);
	assert.match(output, /^✗ format \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✗ analyze \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✓ secrets \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✓ deps \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /stub run-format/);
	assert.match(output, /stub run-analyze/);
	assert.doesNotMatch(output, /stub run-secret-scan/);
	assert.doesNotMatch(output, /stub run-deps/);
});

test("js-ts gate: two independent failures both appear in the summary", () => {
	const target = tempTarget();
	placeGateLib(target);
	mkdirSync(join(target, "tools/quality/js-ts"), { recursive: true });
	const gateSrc = join(
		kitRoot,
		"languages/js-ts/templates/tools/quality/js-ts/gate.sh",
	);
	const gate = join(target, "tools/quality/js-ts/gate.sh");
	writeFileSync(gate, readFileSync(gateSrc, "utf8"));
	chmodSync(gate, 0o755);

	writeFileSync(
		join(target, "package.json"),
		JSON.stringify({
			name: "x",
			private: true,
			scripts: {
				lint: "exit 1",
				"lint:secrets": "exit 0",
				"lint:file-size": "exit 0",
				"lint:graph": "exit 1",
				"lint:complexity": "exit 0",
				typecheck: "exit 0",
			},
		}),
	);
	symlinkSync(join(kitRoot, "node_modules"), join(target, "node_modules"));

	const result = spawnSync("bash", [gate, "fast"], {
		cwd: target,
		encoding: "utf8",
		env: {
			...process.env,
			pnpm_config_verify_deps_before_run: "false",
		},
	});
	const output = `${result.stdout}${result.stderr}`;

	assert.equal(result.status, 1, output);
	assert.match(output, /# gate:fast FAILED: lint graph$/m);
	assert.match(output, /^✗ lint \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✓ secrets \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✗ graph \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✓ complexity \(\d+(\.\d+)?s\)$/m);
	assert.match(output, /^✓ typecheck \(\d+(\.\d+)?s\)$/m);
});

test("js-ts + python: gate:fast passes fragment scripts into the Host gate runner", () => {
	const target = tempTarget();
	writeFileSync(
		join(target, "package.json"),
		JSON.stringify({ name: "x", dependencies: { lodash: "4" } }),
	);
	writeFileSync(join(target, "main.py"), "print(1)\n");

	const state = desiredState(target, ["js-ts", "python"]);
	const gateFast = state.packageJson!.scripts["gate:fast"]!;
	assert.match(gateFast, /tools\/quality\/js-ts\/gate\.sh/);
	assert.match(gateFast, /\bfast\b/);
	assert.match(gateFast, /\blint:py\b/);
	assert.doesNotMatch(gateFast, /&&\s*pnpm\s+lint:py/);
});

test("dart gate: passing fast gate prints compact timed lines with zero step chatter", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	mkdirSync(join(quality, "dart"), { recursive: true });
	const gateSrc = join(
		kitRoot,
		"languages/dart/templates/tools/quality/dart/gate.sh",
	);
	const gate = join(quality, "dart/gate.sh");
	writeFileSync(gate, readFileSync(gateSrc, "utf8"));
	chmodSync(gate, 0o755);

	writeStubs(
		target,
		[
			"tools/quality/dart/run-format.sh",
			"tools/quality/dart/run-analyze.sh",
			"tools/quality/run-secret-scan.sh",
			"tools/quality/run-file-size-ratchet.sh",
			"tools/quality/dart/run-deps.sh",
		],
		new Set(),
	);

	const result = spawnSync(gate, ["fast"], {
		cwd: target,
		encoding: "utf8",
	});
	const output = `${result.stdout}${result.stderr}`;

	assert.equal(result.status, 0, output);
	const lines = output.trim().split("\n");
	assert.equal(lines.length, 7, output);
	assert.equal(lines[0], "# gate:fast");
	assert.match(lines[1]!, /^✓ format \(\d+(\.\d+)?s\)$/);
	assert.match(lines[2]!, /^✓ analyze \(\d+(\.\d+)?s\)$/);
	assert.match(lines[3]!, /^✓ secrets \(\d+(\.\d+)?s\)$/);
	assert.match(lines[4]!, /^✓ file-size \(\d+(\.\d+)?s\)$/);
	assert.match(lines[5]!, /^✓ deps \(\d+(\.\d+)?s\)$/);
	assert.equal(lines[6], "# gate:fast ok");
	assert.doesNotMatch(output, /stub /);
});

test("gate-lib: failing step exceeding QUALITY_GATE_MAX_LINES keeps head + tail and prints re-run hint", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	mkdirSync(join(quality, "dart"), { recursive: true });
	const gateSrc = join(
		kitRoot,
		"languages/dart/templates/tools/quality/dart/gate.sh",
	);
	const gate = join(quality, "dart/gate.sh");
	writeFileSync(gate, readFileSync(gateSrc, "utf8"));
	chmodSync(gate, 0o755);

	writeStubs(
		target,
		[
			"tools/quality/dart/run-analyze.sh",
			"tools/quality/run-secret-scan.sh",
			"tools/quality/run-file-size-ratchet.sh",
			"tools/quality/dart/run-deps.sh",
		],
		new Set(),
	);
	const formatStub = join(target, "tools/quality/dart/run-format.sh");
	writeFileSync(
		formatStub,
		`#!/usr/bin/env bash
echo "root-cause error 1"
for i in $(seq 2 119); do
	echo "detail line \${i}"
done
echo "fix: run ./tools/quality/dart/run-format.sh --fix"
exit 1
`,
	);
	chmodSync(formatStub, 0o755);

	// Default cap: 80 lines (head 50 + tail 30 -> 40 omitted from 120)
	const defaultRes = spawnSync(gate, ["fast"], {
		cwd: target,
		encoding: "utf8",
	});
	const defaultOut = `${defaultRes.stdout}${defaultRes.stderr}`;
	assert.equal(defaultRes.status, 1, defaultOut);
	assert.match(defaultOut, /root-cause error 1/);
	assert.match(defaultOut, /^detail line 50$/m);
	assert.doesNotMatch(defaultOut, /^detail line 51$/m);
	assert.doesNotMatch(defaultOut, /^detail line 90$/m);
	assert.match(defaultOut, /^detail line 91$/m);
	assert.match(defaultOut, /fix: run \.\/tools\/quality\/dart\/run-format\.sh --fix/);
	assert.match(
		defaultOut,
		/\[\.\.\. 40 lines omitted; re-run with --verbose or QUALITY_GATE_VERBOSE=1, or run: .*run-format\.sh\]/,
	);

	// Custom cap: QUALITY_GATE_MAX_LINES=10 -> 110 omitted
	const customRes = spawnSync(gate, ["fast"], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, QUALITY_GATE_MAX_LINES: "10" },
	});
	const customOut = `${customRes.stdout}${customRes.stderr}`;
	assert.equal(customRes.status, 1, customOut);
	assert.match(customOut, /root-cause error 1/);
	assert.match(customOut, /fix: run \.\/tools\/quality\/dart\/run-format\.sh --fix/);
	assert.match(
		customOut,
		/\[\.\.\. 110 lines omitted; re-run with --verbose or QUALITY_GATE_VERBOSE=1, or run: .*run-format\.sh\]/,
	);

	// At cap: 120 lines with QUALITY_GATE_MAX_LINES=120 -> no truncation
	const exactRes = spawnSync(gate, ["fast"], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, QUALITY_GATE_MAX_LINES: "120" },
	});
	const exactOut = `${exactRes.stdout}${exactRes.stderr}`;
	assert.equal(exactRes.status, 1, exactOut);
	assert.match(exactOut, /^detail line 60$/m);
	assert.doesNotMatch(exactOut, /lines omitted/);
});

test("verbose escape hatch: --verbose and QUALITY_GATE_VERBOSE=1 bypass buffering and truncation across top-level and Host gates", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	mkdirSync(join(quality, "dart"), { recursive: true });
	const dartGate = join(quality, "dart/gate.sh");
	writeFileSync(
		dartGate,
		readFileSync(
			join(kitRoot, "languages/dart/templates/tools/quality/dart/gate.sh"),
			"utf8",
		),
	);
	chmodSync(dartGate, 0o755);

	const topGate = join(quality, "gate.sh");
	writeFileSync(topGate, composeGateSh(["dart"]));
	chmodSync(topGate, 0o755);

	writeStubs(
		target,
		[
			"tools/quality/dart/run-analyze.sh",
			"tools/quality/run-secret-scan.sh",
			"tools/quality/run-file-size-ratchet.sh",
			"tools/quality/dart/run-deps.sh",
		],
		new Set(),
	);
	const formatStub = join(target, "tools/quality/dart/run-format.sh");
	writeFileSync(
		formatStub,
		`#!/usr/bin/env bash
for i in $(seq 1 100); do echo "verbose line \${i}"; done
exit 1
`,
	);
	chmodSync(formatStub, 0o755);

	// 1. QUALITY_GATE_VERBOSE=1 on Host gate
	const envRes = spawnSync(dartGate, ["fast"], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, QUALITY_GATE_VERBOSE: "1" },
	});
	const envOut = `${envRes.stdout}${envRes.stderr}`;
	assert.equal(envRes.status, 1, envOut);
	assert.match(envOut, /^==> format$/m);
	assert.match(envOut, /^verbose line 60$/m);
	assert.match(envOut, /stub run-analyze/);
	assert.doesNotMatch(envOut, /lines omitted/);

	// 2. --verbose flag on Host gate
	const flagRes = spawnSync(dartGate, ["fast", "--verbose"], {
		cwd: target,
		encoding: "utf8",
	});
	const flagOut = `${flagRes.stdout}${flagRes.stderr}`;
	assert.equal(flagRes.status, 1, flagOut);
	assert.match(flagOut, /^==> format$/m);
	assert.match(flagOut, /^verbose line 60$/m);
	assert.match(flagOut, /stub run-analyze/);
	assert.doesNotMatch(flagOut, /lines omitted/);

	// 3. --verbose flag on composed top-level gate.sh propagates to Host gate
	const topRes = spawnSync(topGate, ["--verbose", "fast"], {
		cwd: target,
		encoding: "utf8",
	});
	const topOut = `${topRes.stdout}${topRes.stderr}`;
	assert.equal(topRes.status, 1, topOut);
	assert.match(topOut, /^==> format$/m);
	assert.match(topOut, /^verbose line 60$/m);
	assert.match(topOut, /stub run-analyze/);
	assert.doesNotMatch(topOut, /lines omitted/);
});

test("js-ts gate: suppresses pnpm script headers on failure via pnpm --silent", () => {
	const target = tempTarget();
	placeGateLib(target);
	mkdirSync(join(target, "tools/quality/js-ts"), { recursive: true });
	const gateSrc = join(
		kitRoot,
		"languages/js-ts/templates/tools/quality/js-ts/gate.sh",
	);
	const gate = join(target, "tools/quality/js-ts/gate.sh");
	writeFileSync(gate, readFileSync(gateSrc, "utf8"));
	chmodSync(gate, 0o755);

	writeFileSync(
		join(target, "package.json"),
		JSON.stringify({
			name: "demo-pkg",
			version: "1.0.0",
			private: true,
			scripts: {
				lint: 'echo "actual lint error" && exit 1',
				"lint:secrets": "exit 0",
				"lint:file-size": "exit 0",
				"lint:graph": "exit 0",
				"lint:complexity": "exit 0",
				typecheck: "exit 0",
				"lint:py": 'echo "actual py error" && exit 1',
			},
		}),
	);
	symlinkSync(join(kitRoot, "node_modules"), join(target, "node_modules"));

	const result = spawnSync("bash", [gate, "fast", "lint:py"], {
		cwd: target,
		encoding: "utf8",
		env: {
			...process.env,
			pnpm_config_verify_deps_before_run: "false",
		},
	});
	const output = `${result.stdout}${result.stderr}`;

	assert.equal(result.status, 1, output);
	assert.match(output, /actual lint error/);
	assert.match(output, /actual py error/);
	assert.doesNotMatch(output, /> demo-pkg@1\.0\.0/);
	assert.doesNotMatch(output, /ELIFECYCLE/);
	assert.doesNotMatch(output, /^\$ echo /m);
	assert.match(output, /# gate:fast FAILED: lint lint:py$/m);
});

test("gate-lib: step_parallel + flush_parallel runs concurrently with deterministic registration order and respects QUALITY_GATE_JOBS=1", () => {
	const target = tempTarget();
	placeGateLib(target);
	const runner = join(target, "tools/quality/par-test.sh");
	writeFileSync(
		runner,
		`#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
source "\${SCRIPT_DIR}/gate-lib.sh"
mode=""
quality_gate_parse_args "$@"
quality_gate_require_mode "[fast|full|diff] [--verbose]"
echo "# gate:\${mode}"
step_parallel first bash -c 'sleep 0.25; echo "err first"; exit 1'
step_parallel second bash -c 'sleep 0.02; echo "err second"; exit 1'
step_parallel third bash -c 'sleep 0.02; echo "ok third"; exit 0'
flush_parallel
quality_gate_finish
`,
	);
	chmodSync(runner, 0o755);

	// Default parallel: slow first step fails after fast second step, yet order stays deterministic
	const parRes = spawnSync("bash", [runner, "fast"], {
		cwd: target,
		encoding: "utf8",
	});
	const parOut = `${parRes.stdout}${parRes.stderr}`;
	assert.equal(parRes.status, 1, parOut);
	const idxFirst = parOut.indexOf("✗ first ");
	const idxSecond = parOut.indexOf("✗ second ");
	const idxThird = parOut.indexOf("✓ third ");
	assert.ok(idxFirst >= 0 && idxSecond > idxFirst && idxThird > idxSecond, parOut);
	assert.match(parOut, /# gate:fast FAILED: first second$/m);
	assert.match(parOut, /err first/);
	assert.match(parOut, /err second/);
	assert.doesNotMatch(parOut, /ok third/);

	// QUALITY_GATE_JOBS=1 forces serial execution (no overlap)
	const overlapRunner = join(target, "tools/quality/overlap-test.sh");
	const lockDir = join(target, "lock");
	const overlapMarker = join(target, "overlapped");
	writeFileSync(
		overlapRunner,
		`#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
source "\${SCRIPT_DIR}/gate-lib.sh"
mode="fast"
quality_gate_begin
run_one() {
	if ! mkdir "${lockDir}" 2>/dev/null; then
		touch "${overlapMarker}"
		sleep 0.15
		return 0
	fi
	sleep 0.15
	rmdir "${lockDir}" 2>/dev/null || true
}
step_parallel a run_one
step_parallel b run_one
flush_parallel
quality_gate_finish
`,
	);
	chmodSync(overlapRunner, 0o755);

	const serialRes = spawnSync("bash", [overlapRunner], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, QUALITY_GATE_JOBS: "1" },
	});
	assert.equal(serialRes.status, 0, serialRes.stdout + serialRes.stderr);
	assert.equal(
		spawnSync("test", ["-e", overlapMarker]).status,
		1,
		"QUALITY_GATE_JOBS=1 must not overlap steps",
	);

	const concurrentRes = spawnSync("bash", [overlapRunner], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, QUALITY_GATE_JOBS: "2" },
	});
	assert.equal(concurrentRes.status, 0, concurrentRes.stdout + concurrentRes.stderr);
	assert.equal(
		spawnSync("test", ["-e", overlapMarker]).status,
		0,
		"QUALITY_GATE_JOBS=2 should run steps concurrently",
	);

	// Verbose mode bypasses parallel buffering and streams in registration order
	const verboseRes = spawnSync("bash", [runner, "fast", "--verbose"], {
		cwd: target,
		encoding: "utf8",
	});
	const verboseOut = `${verboseRes.stdout}${verboseRes.stderr}`;
	assert.equal(verboseRes.status, 1, verboseOut);
	assert.match(verboseOut, /^==> first$/m);
	assert.match(verboseOut, /^==> second$/m);
	assert.match(verboseOut, /^==> third$/m);
	assert.match(verboseOut, /ok third/);
});

test("gate-lib: quality_changed_files lists modified/untracked files and respects --base", () => {
	const target = tempTarget();
	placeGateLib(target);
	const script = join(target, "tools/quality/changed-test.sh");
	writeFileSync(
		script,
		`#!/usr/bin/env bash
set -euo pipefail
source "${join(target, "tools/quality/gate-lib.sh")}"
quality_changed_files "$@"
`,
	);
	chmodSync(script, 0o755);

	const init = spawnSync(
		"bash",
		[
			"-c",
			`git init -q && git config user.email kit@example.com && git config user.name kit && git config commit.gpgsign false && echo "a" > a.txt && git add -A && git commit -q -m "c1" && echo "b" > b.txt && git add b.txt && git commit -q -m "c2"`,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(init.status, 0, init.stdout + init.stderr);

	// Clean tree vs HEAD -> empty
	const clean = spawnSync("bash", [script], { cwd: target, encoding: "utf8" });
	assert.equal(clean.status, 0, clean.stderr);
	assert.equal(clean.stdout.trim(), "");

	// vs HEAD~1 -> b.txt
	const vsBase = spawnSync("bash", [script, "--base", "HEAD~1"], {
		cwd: target,
		encoding: "utf8",
	});
	assert.equal(vsBase.status, 0, vsBase.stderr);
	assert.equal(vsBase.stdout.trim(), "b.txt");

	// Modify a.txt + add untracked c.txt -> both listed
	writeFileSync(join(target, "a.txt"), "a2\n");
	writeFileSync(join(target, "c.txt"), "c\n");
	const dirty = spawnSync("bash", [script], { cwd: target, encoding: "utf8" });
	assert.equal(dirty.status, 0, dirty.stderr);
	assert.deepEqual(dirty.stdout.trim().split("\n"), ["a.txt", "c.txt"]);
});

test("gate diff: clean repo exits 0 immediately across composed and per-Host gates", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	for (const pack of ["python", "dart", "kotlin-android", "js-ts"] as const) {
		mkdirSync(join(quality, pack), { recursive: true });
		const gate = join(quality, `${pack}/gate.sh`);
		writeFileSync(
			gate,
			readFileSync(
				join(kitRoot, `languages/${pack}/templates/tools/quality/${pack}/gate.sh`),
				"utf8",
			),
		);
		chmodSync(gate, 0o755);
	}
	// kotlin-android sources lib.sh
	writeFileSync(
		join(quality, "kotlin-android/lib.sh"),
		readFileSync(
			join(kitRoot, "languages/kotlin-android/templates/tools/quality/kotlin-android/lib.sh"),
			"utf8",
		),
	);
	const topGate = join(quality, "gate.sh");
	writeFileSync(topGate, composeGateSh(["python", "dart", "kotlin-android"]));
	chmodSync(topGate, 0o755);

	// Make every step stub fail so we prove none of them run on a clean tree
	writeStubs(
		target,
		[
			"tools/quality/python/run-format.sh",
			"tools/quality/python/run-lint.sh",
			"tools/quality/python/run-types.sh",
			"tools/quality/dart/run-format.sh",
			"tools/quality/dart/run-analyze.sh",
			"tools/quality/kotlin-android/run-format.sh",
			"tools/quality/run-secret-scan.sh",
			"tools/quality/run-file-size-ratchet.sh",
		],
		new Set([
			"run-format",
			"run-lint",
			"run-types",
			"run-analyze",
			"run-secret-scan",
			"run-file-size-ratchet",
		]),
	);

	const init = spawnSync(
		"bash",
		[
			"-c",
			`git init -q && git config user.email kit@example.com && git config user.name kit && git config commit.gpgsign false && git add -A && git commit -q -m "init"`,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(init.status, 0, init.stdout + init.stderr);

	for (const gatePath of [
		topGate,
		join(quality, "python/gate.sh"),
		join(quality, "dart/gate.sh"),
		join(quality, "kotlin-android/gate.sh"),
		join(quality, "js-ts/gate.sh"),
	]) {
		const res = spawnSync("bash", [gatePath, "diff"], {
			cwd: target,
			encoding: "utf8",
		});
		const out = `${res.stdout}${res.stderr}`;
		assert.equal(res.status, 0, `${gatePath}: ${out}`);
		assert.match(out, /^# gate:diff ok \(clean\)$/m, `${gatePath}: ${out}`);
	}
});

test("gate diff: multi-Host composed gate runs only touched Host language steps and catches errors in untracked files", () => {
	const target = tempTarget();
	placeGateLib(target);
	const quality = join(target, "tools/quality");
	for (const pack of ["python", "dart"] as const) {
		mkdirSync(join(quality, pack), { recursive: true });
		const gate = join(quality, `${pack}/gate.sh`);
		writeFileSync(
			gate,
			readFileSync(
				join(kitRoot, `languages/${pack}/templates/tools/quality/${pack}/gate.sh`),
				"utf8",
			),
		);
		chmodSync(gate, 0o755);
	}
	writeFileSync(
		join(quality, "dart/lib.sh"),
		readFileSync(
			join(kitRoot, "languages/dart/templates/tools/quality/dart/lib.sh"),
			"utf8",
		),
	);
	writeFileSync(join(target, "pubspec.yaml"), "name: demo\n");
	const topGate = join(quality, "gate.sh");
	writeFileSync(topGate, composeGateSh(["python", "dart"]));
	chmodSync(topGate, 0o755);

	const logFile = join(target, "invocations.log");
	for (const rel of [
		"tools/quality/python/run-format.sh",
		"tools/quality/python/run-lint.sh",
		"tools/quality/python/run-types.sh",
		"tools/quality/dart/run-format.sh",
		"tools/quality/dart/run-analyze.sh",
		"tools/quality/run-secret-scan.sh",
		"tools/quality/run-file-size-ratchet.sh",
	]) {
		const abs = join(target, rel);
		mkdirSync(join(abs, ".."), { recursive: true });
		writeFileSync(
			abs,
			`#!/usr/bin/env bash
printf '%s %s\\n' "${rel}" "$*" >> "${logFile}"
exit 0
`,
		);
		chmodSync(abs, 0o755);
	}

	const init = spawnSync(
		"bash",
		[
			"-c",
			`git init -q && git config user.email kit@example.com && git config user.name kit && git config commit.gpgsign false && echo "invocations.log" > .gitignore && git add -A && git commit -q -m "init"`,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(init.status, 0, init.stdout + init.stderr);

	// Add an untracked .py file -> python steps run, dart format/analyze are skipped!
	writeFileSync(join(target, "app.py"), "x = 1\n");
	const pyRes = spawnSync("bash", [topGate, "diff"], {
		cwd: target,
		encoding: "utf8",
	});
	assert.equal(pyRes.status, 0, pyRes.stdout + pyRes.stderr);
	const pyLog = readFileSync(logFile, "utf8");
	assert.match(pyLog, /python\/run-format\.sh --files app\.py/);
	assert.match(pyLog, /python\/run-lint\.sh app\.py/);
	assert.match(pyLog, /python\/run-types\.sh/);
	assert.match(pyLog, /run-secret-scan\.sh --diff/);
	assert.doesNotMatch(pyLog, /dart\/run-format\.sh/);
	assert.doesNotMatch(pyLog, /dart\/run-analyze\.sh/);

	// Now fail python/run-lint.sh -> gate diff catches the error in the untracked file
	writeFileSync(
		join(target, "tools/quality/python/run-lint.sh"),
		'#!/usr/bin/env bash\necho "bad python lint"\nexit 1\n',
	);
	chmodSync(join(target, "tools/quality/python/run-lint.sh"), 0o755);
	const failRes = spawnSync("bash", [topGate, "diff"], {
		cwd: target,
		encoding: "utf8",
	});
	const failOut = `${failRes.stdout}${failRes.stderr}`;
	assert.equal(failRes.status, 1, failOut);
	assert.match(failOut, /bad python lint/);
	assert.match(failOut, /# gate:diff FAILED: lint$/m);
});

test("js-ts incremental tsc: tsconfig.base.json enables incremental and .gitignore + biome.json exclude *.tsbuildinfo", () => {
	const tsconfig = JSON.parse(
		readFileSync(
			join(kitRoot, "languages/js-ts/templates/tsconfig.base.json"),
			"utf8",
		),
	) as { compilerOptions: Record<string, unknown> };
	assert.equal(tsconfig.compilerOptions.incremental, true);
	assert.equal(tsconfig.compilerOptions.noEmit, true);

	const gitignore = readFileSync(
		join(kitRoot, "languages/js-ts/templates/.gitignore"),
		"utf8",
	);
	assert.match(gitignore, /^\*\.tsbuildinfo$/m);

	const biome = JSON.parse(
		readFileSync(join(kitRoot, "languages/js-ts/templates/biome.json"), "utf8"),
	) as { files: { includes: string[] } };
	assert.ok(
		biome.files.includes.includes("!!**/*.tsbuildinfo"),
		`biome.json missing !!**/*.tsbuildinfo: ${JSON.stringify(biome.files.includes)}`,
	);
});

test("js-ts gate diff: checks changed .ts file with Biome, skips untouched lint:py Fragment, and catches errors in untracked .ts files", () => {
	const target = tempTarget();
	placeGateLib(target);
	mkdirSync(join(target, "tools/quality/js-ts"), { recursive: true });
	const gate = join(target, "tools/quality/js-ts/gate.sh");
	writeFileSync(
		gate,
		readFileSync(
			join(kitRoot, "languages/js-ts/templates/tools/quality/js-ts/gate.sh"),
			"utf8",
		),
	);
	chmodSync(gate, 0o755);

	writeFileSync(
		join(target, "biome.json"),
		readFileSync(join(kitRoot, "languages/js-ts/templates/biome.json"), "utf8"),
	);
	writeFileSync(
		join(target, "package.json"),
		JSON.stringify({
			name: "demo-diff",
			private: true,
			scripts: {
				"lint:secrets": "exit 0",
				"lint:file-size": "exit 0",
				typecheck: "exit 0",
				"lint:py": 'echo "should not run when only ts changed" && exit 1',
			},
		}),
	);
	symlinkSync(join(kitRoot, "node_modules"), join(target, "node_modules"));

	const init = spawnSync(
		"bash",
		[
			"-c",
			`git init -q && git config user.email kit@example.com && git config user.name kit && git config commit.gpgsign false && echo "node_modules/" > .gitignore && git add -A && git commit -q -m "init"`,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(init.status, 0, init.stdout + init.stderr);

	// Safe untracked .ts file passes and skips lint:py
	writeFileSync(join(target, "good.ts"), "export const answer = 42;\n");
	const okRes = spawnSync("bash", [gate, "diff", "lint:py"], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, pnpm_config_verify_deps_before_run: "false" },
	});
	const okOut = `${okRes.stdout}${okRes.stderr}`;
	assert.equal(okRes.status, 0, okOut);
	assert.match(okOut, /^✓ lint /m);
	assert.match(okOut, /^✓ secrets /m);
	assert.match(okOut, /^✓ file-size /m);
	assert.match(okOut, /^✓ typecheck /m);
	assert.doesNotMatch(okOut, /lint:py/);
	assert.match(okOut, /^# gate:diff ok$/m);

	// Untracked .ts file with unformatted / lint issue fails
	writeFileSync(join(target, "bad.ts"), "export const x=1\n");
	const failRes = spawnSync("bash", [gate, "diff", "lint:py"], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, pnpm_config_verify_deps_before_run: "false" },
	});
	const failOut = `${failRes.stdout}${failRes.stderr}`;
	assert.equal(failRes.status, 1, failOut);
	assert.match(failOut, /# gate:diff FAILED: lint$/m);
});

test("REFERENCE.md documents the Host gate contract", () => {
	const ref = readFileSync(join(kitRoot, "REFERENCE.md"), "utf8");
	assert.match(ref, /Host gate contract/i);
	assert.match(ref, /every step/i);
	assert.match(ref, /FAILED:/);
});
