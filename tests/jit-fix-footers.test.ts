import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { kitRoot, languagesRoot } from "../scripts/kit-fs";
import { loadPins } from "../scripts/pins";

function makeStubBin(name: string, script: string): string {
	const dir = mkdtempSync(join(tmpdir(), `qk-stub-${name}-`));
	const binPath = join(dir, name);
	writeFileSync(binPath, `#!/usr/bin/env bash\nset -euo pipefail\n${script}\n`, {
		mode: 0o755,
	});
	return dir;
}

function lastNonEmptyLine(text: string): string {
	const lines = text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.length > 0);
	return lines[lines.length - 1] ?? "";
}

test("shared run-secret-scan.sh: preserves exit code and emits fix: footer on stderr", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-secret-"));
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/run-secret-scan.sh"),
		join(target, "tools/quality/run-secret-scan.sh"),
	);
	chmodSync(join(target, "tools/quality/run-secret-scan.sh"), 0o755);

	const stub = makeStubBin(
		"betterleaks",
		`if [[ "\${1:-}" == "version" ]]; then echo "v1.9.0"; exit 0; fi
echo "leaks found: 1" >&2
exit 7`,
	);

	const res = spawnSync("bash", [join(target, "tools/quality/run-secret-scan.sh")], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, CI: "", PATH: `${stub}:${process.env.PATH}` },
	});
	assert.equal(res.status, 7, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
	assert.equal(
		lastNonEmptyLine(res.stderr),
		"fix: remove the secret/token from code (if a test fixture false positive, add fingerprint to .betterleaksignore)",
	);
});

test("shared run-vuln-scan.sh: preserves exit code and emits fix: footer on stderr", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-vuln-"));
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/run-vuln-scan.sh"),
		join(target, "tools/quality/run-vuln-scan.sh"),
	);
	chmodSync(join(target, "tools/quality/run-vuln-scan.sh"), 0o755);

	const stub = makeStubBin(
		"osv-scanner",
		`echo "1 vulnerability found" >&2
exit 3`,
	);

	const res = spawnSync("bash", [join(target, "tools/quality/run-vuln-scan.sh")], {
		cwd: target,
		encoding: "utf8",
		env: { ...process.env, CI: "", PATH: `${stub}:${process.env.PATH}` },
	});
	assert.equal(res.status, 3, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
	assert.equal(
		lastNonEmptyLine(res.stderr),
		"fix: upgrade the vulnerable dependency, or record [[IgnoredVulns]] id + non-empty reason in osv-scanner.toml",
	);
});

test("shared run-coverage-ratchet.sh: preserves exit code 1 and emits fix: footer on stderr (unscoped and scoped)", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-cov-"));
	mkdirSync(join(target, "tools/quality/ratchets"), { recursive: true });
	mkdirSync(join(target, "baselines"), { recursive: true });
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/ratchets/compare.py"),
		join(target, "tools/quality/ratchets/compare.py"),
	);
	copyFileSync(
		join(
			languagesRoot,
			"shared/templates/tools/quality/run-coverage-ratchet.sh",
		),
		join(target, "tools/quality/run-coverage-ratchet.sh"),
	);
	chmodSync(join(target, "tools/quality/run-coverage-ratchet.sh"), 0o755);

	writeFileSync(
		join(target, "baselines/coverage.json"),
		JSON.stringify(
			{
				worseWhen: "lower",
				floor: 80,
				findings: [{ id: "js-ts:app", score: 85 }],
			},
			null,
			"\t",
		),
	);
	const findingsPath = join(target, "findings.json");
	writeFileSync(
		findingsPath,
		JSON.stringify({ findings: [{ id: "app", score: 70 }] }, null, "\t"),
	);

	// Scoped (--pack) path
	const scoped = spawnSync(
		"bash",
		[
			join(target, "tools/quality/run-coverage-ratchet.sh"),
			"--pack",
			"js-ts",
			"--findings",
			findingsPath,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(scoped.status, 1, scoped.stdout + scoped.stderr);
	assert.equal(
		lastNonEmptyLine(scoped.stderr),
		"fix: add unit tests for uncovered lines in the listed module(s) (baseline: baselines/coverage.json)",
	);

	// Unscoped path
	writeFileSync(
		join(target, "baselines/coverage.json"),
		JSON.stringify(
			{ worseWhen: "lower", floor: 80, findings: [{ id: "app", score: 85 }] },
			null,
			"\t",
		),
	);
	const unscoped = spawnSync(
		"bash",
		[
			join(target, "tools/quality/run-coverage-ratchet.sh"),
			"--findings",
			findingsPath,
		],
		{ cwd: target, encoding: "utf8" },
	);
	assert.equal(unscoped.status, 1, unscoped.stdout + unscoped.stderr);
	assert.equal(
		lastNonEmptyLine(unscoped.stderr),
		"fix: add unit tests for uncovered lines in the listed module(s) (baseline: baselines/coverage.json)",
	);
});

test("gate-lib.sh: fix: footer stays visible at the tail under head+tail line capping", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-cap-"));
	mkdirSync(join(target, "tools/quality"), { recursive: true });
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/gate-lib.sh"),
		join(target, "tools/quality/gate-lib.sh"),
	);
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/run-secret-scan.sh"),
		join(target, "tools/quality/run-secret-scan.sh"),
	);
	chmodSync(join(target, "tools/quality/run-secret-scan.sh"), 0o755);

	const stub = makeStubBin(
		"betterleaks",
		`if [[ "\${1:-}" == "version" ]]; then echo "v1.9.0"; exit 0; fi
for i in $(seq 1 60); do echo "finding line \${i}" >&2; done
exit 1`,
	);

	const gateScript = join(target, "gate-test.sh");
	writeFileSync(
		gateScript,
		`#!/usr/bin/env bash
set -euo pipefail
mode="fast"
source "${join(target, "tools/quality/gate-lib.sh")}"
quality_gate_begin
step "secrets" bash "${join(target, "tools/quality/run-secret-scan.sh")}"
quality_gate_finish
`,
		{ mode: 0o755 },
	);

	const res = spawnSync("bash", [gateScript], {
		cwd: target,
		encoding: "utf8",
		env: {
			...process.env,
			CI: "",
			QUALITY_GATE_MAX_LINES: "10",
			PATH: `${stub}:${process.env.PATH}`,
		},
	});
	assert.equal(res.status, 1);
	assert.match(res.stdout, /lines omitted/);
	assert.match(
		res.stdout,
		/fix: remove the secret\/token from code \(if a test fixture false positive, add fingerprint to \.betterleaksignore\)/,
	);
});

test("js-ts run-rev-dep.ts: preserves exit code and emits fix: footer on stderr", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-revdep-"));
	mkdirSync(join(target, "scripts"), { recursive: true });
	copyFileSync(
		join(languagesRoot, "js-ts/templates/scripts/run-rev-dep.ts"),
		join(target, "scripts/run-rev-dep.ts"),
	);

	const stub = makeStubBin(
		"pnpm",
		`echo "circular dependency detected" >&2
exit 4`,
	);

	const res = spawnSync(
		join(kitRoot, "node_modules", ".bin", "tsx"),
		[join(target, "scripts/run-rev-dep.ts")],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, CI: "", PATH: `${stub}:${process.env.PATH}` },
		},
	);
	assert.equal(res.status, 4, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
	assert.equal(
		lastNonEmptyLine(res.stderr),
		"fix: break circular imports, remove unused exports/files/deps, or tune entrypoints in rev-dep.config.json",
	);
});

test("js-ts run-complexity.ts: emits fix: footer on stderr for novel complexity findings", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-complexity-"));
	mkdirSync(join(target, "tools/quality/ratchets"), { recursive: true });
	mkdirSync(join(target, "scripts/ratchets"), { recursive: true });
	mkdirSync(join(target, "baselines"), { recursive: true });
	mkdirSync(join(target, "src"), { recursive: true });

	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/ratchets/compare.ts"),
		join(target, "tools/quality/ratchets/compare.ts"),
	);
	copyFileSync(
		join(languagesRoot, "shared/templates/tools/quality/ratchets/run-tool.ts"),
		join(target, "tools/quality/ratchets/run-tool.ts"),
	);
	copyFileSync(
		join(languagesRoot, "js-ts/templates/scripts/ratchets/run-complexity.ts"),
		join(target, "scripts/ratchets/run-complexity.ts"),
	);
	writeFileSync(
		join(target, "baselines/complexity.json"),
		JSON.stringify({ worseWhen: "higher", findings: [] }, null, "\t"),
	);
	writeFileSync(join(target, "src/app.ts"), "export function complexFn() {}\n");

	const biomeReport = JSON.stringify({
		diagnostics: [
			{
				severity: "error",
				category: "lint/complexity/noExcessiveCognitiveComplexity",
				message:
					"Excessive complexity of 20 detected (max: 15).",
				location: {
					path: "src/app.ts",
					start: { line: 1, column: 17 },
				},
			},
		],
	});
	const stub = makeStubBin("pnpm", `printf '%s\\n' '${biomeReport}'`);

	const res = spawnSync(
		join(kitRoot, "node_modules", ".bin", "tsx"),
		[join(target, "scripts/ratchets/run-complexity.ts")],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, CI: "", PATH: `${stub}:${process.env.PATH}` },
		},
	);
	assert.equal(res.status, 1, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
	assert.equal(
		lastNonEmptyLine(res.stderr),
		"fix: extract small helper functions to lower cognitive complexity (never add biome-ignore)",
	);
});

test("python run-{lint,types,boundaries,deadcode}.sh: preserve exit code and emit fix: footer on stderr", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-py-"));
	mkdirSync(join(target, "tools/quality/python"), { recursive: true });
	const scripts = [
		"run-lint.sh",
		"run-types.sh",
		"run-boundaries.sh",
		"run-deadcode.sh",
	] as const;
	for (const name of scripts) {
		copyFileSync(
			join(languagesRoot, "python/templates/tools/quality/python", name),
			join(target, "tools/quality/python", name),
		);
		chmodSync(join(target, "tools/quality/python", name), 0o755);
	}

	const stubDir = mkdtempSync(join(tmpdir(), "qk-stub-uv-"));
	writeFileSync(
		join(stubDir, "uvx"),
		"#!/usr/bin/env bash\necho \"tool failed: $*\" >&2\nexit 5\n",
		{ mode: 0o755 },
	);
	writeFileSync(
		join(stubDir, "uv"),
		`#!/usr/bin/env bash
if [[ "\${1:-}" == "sync" ]]; then exit 0; fi
echo "tool failed: $*" >&2
exit 6
`,
		{ mode: 0o755 },
	);

	const ruffPin = loadPins().python.ruff;
	const cases: { script: string; expectedExit: number; pattern: RegExp }[] = [
		{
			script: "run-lint.sh",
			expectedExit: 5,
			pattern: new RegExp(`^fix:.*uvx ruff@${ruffPin.replace(/\./g, "\\.")} check --fix \\.`),
		},
		{
			script: "run-types.sh",
			expectedExit: 6,
			pattern: /^fix:.*basedpyright/,
		},
		{
			script: "run-boundaries.sh",
			expectedExit: 5,
			pattern: /^fix:.*tach\.toml/,
		},
		{
			script: "run-deadcode.sh",
			expectedExit: 5,
			pattern: /^fix:.*vulture_whitelist\.py/,
		},
	];

	for (const c of cases) {
		const res = spawnSync(
			"bash",
			[join(target, "tools/quality/python", c.script)],
			{
				cwd: target,
				encoding: "utf8",
				env: { ...process.env, PATH: `${stubDir}:${process.env.PATH}` },
			},
		);
		assert.equal(
			res.status,
			c.expectedExit,
			`${c.script} stdout:\n${res.stdout}\nstderr:\n${res.stderr}`,
		);
		assert.match(lastNonEmptyLine(res.stderr), c.pattern, c.script);
	}
});

test("dart run-analyze.sh and run-deps.sh: preserve exit code and emit fix: footer on stderr", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-jit-dart-"));
	mkdirSync(join(target, "tools/quality/dart"), { recursive: true });
	for (const name of ["lib.sh", "run-analyze.sh", "run-deps.sh"] as const) {
		copyFileSync(
			join(languagesRoot, "dart/templates/tools/quality/dart", name),
			join(target, "tools/quality/dart", name),
		);
		chmodSync(join(target, "tools/quality/dart", name), 0o755);
	}
	writeFileSync(join(target, "pubspec.yaml"), "name: sample\n");

	const stub = makeStubBin(
		"dart",
		`if [[ "\${1:-}" == "pub" && "\${2:-}" == "global" && "\${3:-}" == "activate" ]]; then
	exit 0
fi
if [[ "\${1:-}" == "analyze" ]]; then
	echo "error: unused_import" >&2
	exit 8
fi
echo "unused dependency: foo" >&2
exit 9`,
	);

	const analyze = spawnSync(
		"bash",
		[join(target, "tools/quality/dart/run-analyze.sh")],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, PATH: `${stub}:${process.env.PATH}` },
		},
	);
	assert.equal(
		analyze.status,
		8,
		`stdout:\n${analyze.stdout}\nstderr:\n${analyze.stderr}`,
	);
	assert.match(lastNonEmptyLine(analyze.stderr), /^fix:.*dart fix --apply/);

	const deps = spawnSync(
		"bash",
		[join(target, "tools/quality/dart/run-deps.sh")],
		{
			cwd: target,
			encoding: "utf8",
			env: { ...process.env, PATH: `${stub}:${process.env.PATH}` },
		},
	);
	assert.equal(
		deps.status,
		9,
		`stdout:\n${deps.stdout}\nstderr:\n${deps.stderr}`,
	);
	assert.match(
		lastNonEmptyLine(deps.stderr),
		/^fix:.*pubspec\.yaml.*dart_dependency_validator\.yaml/,
	);
});
