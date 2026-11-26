import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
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
import { kitRoot, languagesRoot } from "../scripts/kit-fs";
import type { PackId } from "../scripts/packs";

const COMPARE = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/compare.py",
);
const RUNNER = join(
	languagesRoot,
	"shared/templates/tools/quality/run-coverage-ratchet.sh",
);
const FIXTURES = join(kitRoot, "tests/fixtures/ratchets");

const HOSTS = [
	"js-ts",
	"python",
	"dart",
	"kotlin-android",
] as const satisfies PackId[];

function compare(
	baseline: string,
	findings: string,
	extra: string[] = [],
	env?: NodeJS.ProcessEnv,
) {
	const res = spawnSync(
		"python3",
		[COMPARE, "--baseline", baseline, "--findings", findings, ...extra],
		{ encoding: "utf8", env: { ...process.env, ...env } },
	);
	return { status: res.status ?? 1, output: `${res.stdout}${res.stderr}` };
}

test("coverage-ratchet: shared compare enforces raise-only coverage scores", () => {
	const drop = compare(
		join(FIXTURES, "baseline-coverage.json"),
		join(FIXTURES, "findings-coverage-drop.json"),
	);
	assert.equal(drop.status, 1, drop.output);
	assert.match(drop.output, /Score regressions/);

	const ok = compare(
		join(FIXTURES, "baseline-coverage.json"),
		join(FIXTURES, "findings-coverage-ok.json"),
	);
	assert.equal(ok.status, 0, ok.output);
});

test("coverage-ratchet: empty baseline enforces floor only", () => {
	const below = compare(
		join(FIXTURES, "baseline-coverage-empty.json"),
		join(FIXTURES, "findings-coverage-below-floor.json"),
	);
	assert.equal(below.status, 1, below.output);
	assert.match(below.output, /floor/i);

	const dir = mkdtempSync(join(tmpdir(), "qk-cov-floor-"));
	const findings = join(dir, "findings.json");
	writeFileSync(
		findings,
		`${JSON.stringify({ findings: [{ id: ".", score: 88 }] }, null, "\t")}\n`,
	);
	const ok = compare(join(FIXTURES, "baseline-coverage-empty.json"), findings);
	assert.equal(ok.status, 0, ok.output);
});

for (const host of HOSTS) {
	test(`coverage-ratchet: ${host} Desired state places shared ratchet + Host collector`, () => {
		const state = desiredState(mkdtempSync(join(tmpdir(), "qk-cov-")), [host]);
		const rels = new Set(state.rootPlacements.map((p) => p.targetRel));
		assert.ok(rels.has("baselines/coverage.json"), "coverage baseline");
		assert.ok(rels.has("tools/quality/run-coverage-ratchet.sh"), "runner");
		assert.ok(rels.has("tools/quality/ratchets/compare.py"), "compare");
		assert.ok(
			rels.has(`tools/quality/${host}/collect-coverage.sh`),
			"Host collector beside namespaced gate scripts",
		);
	});
}

test("coverage-ratchet: shared runner globs tools/quality/*/collect-coverage.sh", () => {
	const runner = join(
		languagesRoot,
		"shared/templates/tools/quality/run-coverage-ratchet.sh",
	);
	const text = spawnSync("bash", ["-c", `sed -n '1,20p' "${runner}"`], {
		encoding: "utf8",
	}).stdout;
	assert.match(text, /tools\/quality\/\*\/collect-coverage\.sh/);
});

function setupCoverageTarget(
	collectors: Record<string, { score: number; marker?: string }>,
	baseline: object,
): string {
	const dir = mkdtempSync(join(tmpdir(), "qk-cov-multi-"));
	mkdirSync(join(dir, "tools/quality/ratchets"), { recursive: true });
	mkdirSync(join(dir, "baselines"), { recursive: true });
	copyFileSync(COMPARE, join(dir, "tools/quality/ratchets/compare.py"));
	copyFileSync(RUNNER, join(dir, "tools/quality/run-coverage-ratchet.sh"));
	chmodSync(join(dir, "tools/quality/run-coverage-ratchet.sh"), 0o755);
	writeFileSync(
		join(dir, "baselines/coverage.json"),
		`${JSON.stringify(baseline, null, "\t")}\n`,
	);
	for (const [pack, cfg] of Object.entries(collectors)) {
		const pdir = join(dir, "tools/quality", pack);
		mkdirSync(pdir, { recursive: true });
		const script = join(pdir, "collect-coverage.sh");
		const touch = cfg.marker ? `touch "${join(dir, cfg.marker)}"\n` : "";
		writeFileSync(
			script,
			`#!/usr/bin/env bash\nset -euo pipefail\n${touch}printf '{"findings":[{"id":".","score":${cfg.score}}]}\n'\n`,
		);
		chmodSync(script, 0o755);
	}
	return dir;
}

function runRunner(dir: string, args: string[], extraEnv?: NodeJS.ProcessEnv) {
	const env = { ...process.env };
	delete env.CI;
	const res = spawnSync(
		"bash",
		[join(dir, "tools/quality/run-coverage-ratchet.sh"), ...args],
		{
			cwd: dir,
			encoding: "utf8",
			env: { ...env, ...extraEnv },
		},
	);
	return { status: res.status ?? 1, output: `${res.stdout}${res.stderr}` };
}

test("coverage-ratchet: --pack scopes collector execution, check, and --update in multi-Host Target", () => {
	const dir = setupCoverageTarget(
		{
			"js-ts": { score: 85, marker: "ran-js" },
			dart: { score: 90, marker: "ran-dart" },
		},
		{ version: 1, worseWhen: "lower", floor: 80, findings: [] },
	);

	// 1. Update js-ts only: runs js-ts collector only, writes js-ts:.
	const updJs = runRunner(dir, ["--pack", "js-ts", "--update"]);
	assert.equal(updJs.status, 0, updJs.output);
	assert.ok(existsSync(join(dir, "ran-js")), "js-ts collector should run");
	assert.ok(!existsSync(join(dir, "ran-dart")), "dart collector should NOT run");

	// Annotate js-ts:. with a custom note so we verify dart --update preserves it.
	const b1 = JSON.parse(
		readFileSync(join(dir, "baselines/coverage.json"), "utf8"),
	) as { findings: Array<{ id: string; score: number; note?: string }> };
	assert.deepEqual(
		b1.findings.map((f) => f.id),
		["js-ts:."],
	);
	b1.findings[0]!.note = "js-ts custom note";
	writeFileSync(
		join(dir, "baselines/coverage.json"),
		`${JSON.stringify(b1, null, "\t")}\n`,
	);

	// 2. Update dart only: preserves js-ts:. untouched and adds dart:.
	const updDart = runRunner(dir, ["--pack", "dart", "--update"]);
	assert.equal(updDart.status, 0, updDart.output);
	assert.ok(existsSync(join(dir, "ran-dart")), "dart collector should run");
	const b2 = JSON.parse(
		readFileSync(join(dir, "baselines/coverage.json"), "utf8"),
	) as { findings: Array<{ id: string; score: number; note?: string }> };
	assert.deepEqual(
		b2.findings.map((f) => [f.id, f.score]),
		[
			["dart:.", 90],
			["js-ts:.", 85],
		],
	);
	assert.equal(
		b2.findings.find((f) => f.id === "js-ts:.")?.note,
		"js-ts custom note",
	);

	// 3. Check --pack js-ts alone succeeds without failing stale on dart:.
	const checkJs = runRunner(dir, ["--pack", "js-ts"]);
	assert.equal(checkJs.status, 0, checkJs.output);

	// 4. Without --pack runs all collectors and succeeds against shared baseline.
	const checkAll = runRunner(dir, []);
	assert.equal(checkAll.status, 0, checkAll.output);
});

test("coverage-ratchet: single-Host Target remains backwards-compatible with unprefixed IDs", () => {
	const dir = setupCoverageTarget(
		{ "js-ts": { score: 86 } },
		{
			version: 1,
			worseWhen: "lower",
			floor: 80,
			findings: [{ id: ".", score: 85, note: "legacy" }],
		},
	);
	const check = runRunner(dir, ["--pack", "js-ts"]);
	assert.equal(check.status, 0, check.output);

	const upd = runRunner(dir, ["--pack", "js-ts", "--update"]);
	assert.equal(upd.status, 0, upd.output);
	const updated = JSON.parse(
		readFileSync(join(dir, "baselines/coverage.json"), "utf8"),
	) as { findings: Array<{ id: string; score: number }> };
	assert.deepEqual(
		updated.findings.map((f) => [f.id, f.score]),
		[[".", 86]],
	);
});

test("coverage-ratchet: --prune raises improved coverage, preserves other Packs, refuses CI=true and regressions", () => {
	const dir = setupCoverageTarget(
		{
			"js-ts": { score: 92 },
			dart: { score: 82 },
		},
		{
			version: 1,
			worseWhen: "lower",
			floor: 80,
			findings: [
				{ id: "dart:.", score: 85, note: "dart note" },
				{ id: "js-ts:.", score: 85, note: "js note" },
			],
		},
	);

	// 1. Refused under CI=true with exit 2.
	const beforeCi = readFileSync(join(dir, "baselines/coverage.json"), "utf8");
	const ciRes = runRunner(dir, ["--pack", "js-ts", "--prune"], { CI: "true" });
	assert.equal(ciRes.status, 2, ciRes.output);
	assert.match(ciRes.output, /Refusing baseline --prune under CI=true/);
	assert.equal(readFileSync(join(dir, "baselines/coverage.json"), "utf8"), beforeCi);

	// 2. --pack js-ts --prune raises js-ts:. from 85 -> 92 and keeps dart:. untouched.
	const pruneJs = runRunner(dir, ["--pack", "js-ts", "--prune"]);
	assert.equal(pruneJs.status, 0, pruneJs.output);
	const afterJs = JSON.parse(
		readFileSync(join(dir, "baselines/coverage.json"), "utf8"),
	) as { findings: Array<{ id: string; score: number; note?: string }> };
	assert.deepEqual(afterJs.findings, [
		{ id: "dart:.", score: 85, note: "dart note" },
		{ id: "js-ts:.", score: 92, note: "js note" },
	]);

	// 3. --pack dart --prune does NOT lower dart:. (82 < 85) and exits 1.
	const beforeDart = readFileSync(join(dir, "baselines/coverage.json"), "utf8");
	const pruneDart = runRunner(dir, ["--pack", "dart", "--prune"]);
	assert.equal(pruneDart.status, 1, pruneDart.output);
	assert.equal(
		readFileSync(join(dir, "baselines/coverage.json"), "utf8"),
		beforeDart,
	);
});

test("coverage-ratchet: each Host gate invokes run-coverage-ratchet.sh with --pack <id>", () => {
	const jsScripts = JSON.parse(
		readFileSync(
			join(languagesRoot, "js-ts/templates/package.scripts.json"),
			"utf8",
		),
	) as Record<string, string>;
	assert.match(jsScripts["lint:coverage"] ?? "", /run-coverage-ratchet\.sh --pack js-ts/);

	for (const host of ["python", "dart", "kotlin-android"] as const) {
		const gate = readFileSync(
			join(languagesRoot, `${host}/templates/tools/quality/${host}/gate.sh`),
			"utf8",
		);
		assert.match(
			gate,
			new RegExp(`run-coverage-ratchet\\.sh"\\s+--pack\\s+${host}`),
			`${host} gate.sh must pass --pack ${host}`,
		);
	}
});
