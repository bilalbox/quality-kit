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

test("REFERENCE.md documents the Host gate contract", () => {
	const ref = readFileSync(join(kitRoot, "REFERENCE.md"), "utf8");
	assert.match(ref, /Host gate contract/i);
	assert.match(ref, /every step/i);
	assert.match(ref, /FAILED:/);
});
