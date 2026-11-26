import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdtempSync,
	readFileSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { desiredState } from "../scripts/desired-state";
import { kitRoot, languagesRoot } from "../scripts/kit-fs";
import type { PackId } from "../scripts/packs";

const COMPARE_PY = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/compare.py",
);
const COMPARE_TS = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/compare.ts",
);
const RUN_TOOL_TS = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/run-tool.ts",
);
const FIXTURES = join(kitRoot, "tests/fixtures/ratchets");
const TSX = join(kitRoot, "node_modules/.bin/tsx");

type Impl = "py" | "ts";

function runCompare(
	impl: Impl,
	args: string[],
	env: NodeJS.ProcessEnv = process.env,
) {
	if (impl === "py") {
		return spawnSync("python3", [COMPARE_PY, ...args], {
			encoding: "utf8",
			env,
		});
	}
	return spawnSync(TSX, [COMPARE_TS, ...args], {
		encoding: "utf8",
		env,
	});
}

function cleanEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	delete env.CI;
	return env;
}

const CHECK_CASES: Array<{
	name: string;
	baseline: string;
	findings: string;
	wantStatus: number;
	wantOutputNeedle?: string;
}> = [
	{
		name: "matching findings succeed",
		baseline: "baseline-green.json",
		findings: "findings-green.json",
		wantStatus: 0,
	},
	{
		name: "novel finding fails and names ID",
		baseline: "baseline-green.json",
		findings: "findings-novel.json",
		wantStatus: 1,
		wantOutputNeedle: "exports|src/b.ts|newThing",
	},
	{
		name: "stale baseline row fails and names ID",
		baseline: "baseline-stale.json",
		findings: "findings-stale.json",
		wantStatus: 1,
		wantOutputNeedle: "exports|src/gone.ts|removed",
	},
	{
		name: "score regression fails and names ID",
		baseline: "baseline-scored.json",
		findings: "findings-regression.json",
		wantStatus: 1,
		wantOutputNeedle: "src/app/foo.ts|handler",
	},
	{
		name: "coverage raise/hold succeeds",
		baseline: "baseline-coverage.json",
		findings: "findings-coverage-ok.json",
		wantStatus: 0,
	},
	{
		name: "coverage drop fails and names module id",
		baseline: "baseline-coverage.json",
		findings: "findings-coverage-drop.json",
		wantStatus: 1,
		wantOutputNeedle: ".",
	},
	{
		name: "coverage below floor on empty baseline fails",
		baseline: "baseline-coverage-empty.json",
		findings: "findings-coverage-below-floor.json",
		wantStatus: 1,
		wantOutputNeedle: "floor",
	},
];

for (const c of CHECK_CASES) {
	test(`ratchet parity (${c.name}): compare.ts matches compare.py`, () => {
		const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-parity-"));
		const pyJson = join(dir, "py.json");
		const tsJson = join(dir, "ts.json");
		const baseArgs = [
			"--baseline",
			join(FIXTURES, c.baseline),
			"--findings",
			join(FIXTURES, c.findings),
		];

		const pyOut = runCompare("py", baseArgs, cleanEnv());
		const tsOut = runCompare("ts", baseArgs, cleanEnv());

		assert.equal(pyOut.status, c.wantStatus, `py stderr: ${pyOut.stderr}`);
		assert.equal(tsOut.status, c.wantStatus, `ts stderr: ${tsOut.stderr}`);

		if (c.wantOutputNeedle) {
			assert.ok(
				(pyOut.stdout + pyOut.stderr).includes(c.wantOutputNeedle),
				`py missing ${c.wantOutputNeedle}`,
			);
			assert.ok(
				(tsOut.stdout + tsOut.stderr).includes(c.wantOutputNeedle),
				`ts missing ${c.wantOutputNeedle}`,
			);
		}

		// Exact structured result parity via --result-json.
		const pyRes = runCompare(
			"py",
			[...baseArgs, "--result-json", pyJson],
			cleanEnv(),
		);
		const tsRes = runCompare(
			"ts",
			[...baseArgs, "--result-json", tsJson],
			cleanEnv(),
		);
		assert.equal(pyRes.status, c.wantStatus);
		assert.equal(tsRes.status, c.wantStatus);
		assert.deepEqual(
			JSON.parse(readFileSync(tsJson, "utf8")),
			JSON.parse(readFileSync(pyJson, "utf8")),
		);
	});
}

test("ratchet parity (--update under CI=true): both compare.py and compare.ts refuse with exit 2", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-ci-"));
	for (const impl of ["py", "ts"] as const) {
		const baseline = join(dir, `baseline-${impl}.json`);
		copyFileSync(join(FIXTURES, "baseline-green.json"), baseline);
		const res = runCompare(
			impl,
			[
				"--baseline",
				baseline,
				"--findings",
				join(FIXTURES, "findings-novel.json"),
				"--update",
			],
			{ ...cleanEnv(), CI: "true" },
		);
		assert.equal(res.status, 2, `${impl}: ${res.stderr}`);
		assert.match(res.stderr, /CI/);
	}
});

test("ratchet parity (--prune under CI=true): both compare.py and compare.ts refuse with exit 2", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-prune-ci-"));
	for (const impl of ["py", "ts"] as const) {
		const baseline = join(dir, `baseline-${impl}.json`);
		copyFileSync(join(FIXTURES, "baseline-stale.json"), baseline);
		const before = readFileSync(baseline, "utf8");
		const res = runCompare(
			impl,
			[
				"--baseline",
				baseline,
				"--findings",
				join(FIXTURES, "findings-stale.json"),
				"--prune",
			],
			{ ...cleanEnv(), CI: "true" },
		);
		assert.equal(res.status, 2, `${impl}: ${res.stderr}`);
		assert.match(res.stderr, /Refusing baseline --prune under CI=true/);
		assert.equal(readFileSync(baseline, "utf8"), before);
	}
});

test("ratchet parity (--update locally): compare.ts writes byte-identical baseline to compare.py", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-upd-"));
	const pyBase = join(dir, "py-baseline.json");
	const tsBase = join(dir, "ts-baseline.json");
	copyFileSync(join(FIXTURES, "baseline-green.json"), pyBase);
	copyFileSync(join(FIXTURES, "baseline-green.json"), tsBase);

	const pyRes = runCompare(
		"py",
		[
			"--baseline",
			pyBase,
			"--findings",
			join(FIXTURES, "findings-novel.json"),
			"--update",
		],
		cleanEnv(),
	);
	const tsRes = runCompare(
		"ts",
		[
			"--baseline",
			tsBase,
			"--findings",
			join(FIXTURES, "findings-novel.json"),
			"--update",
		],
		cleanEnv(),
	);
	assert.equal(pyRes.status, 0, pyRes.stderr);
	assert.equal(tsRes.status, 0, tsRes.stderr);
	assert.equal(
		readFileSync(tsBase, "utf8"),
		readFileSync(pyBase, "utf8"),
	);
});

test("ratchet parity (--prune worseWhen higher): removes stale rows, tightens improved scores, preserves note and issue", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-prune-hi-"));
	const baselineObj = {
		version: 1,
		findings: [
			{ id: "src/a.ts|fn1", score: 25, note: "legacy fn1", issue: 42 },
			{ id: "src/b.ts|fn2", score: 18, note: "legacy fn2" },
			{ id: "src/gone.ts|fn3", score: 20, note: "fixed fn3" },
		],
	};
	const findingsObj = {
		findings: [
			{ id: "src/a.ts|fn1", score: 19 },
			{ id: "src/b.ts|fn2", score: 18 },
		],
	};
	const findingsPath = join(dir, "findings.json");
	writeFileSync(findingsPath, `${JSON.stringify(findingsObj, null, "\t")}\n`);

	const pyBase = join(dir, "py-baseline.json");
	const tsBase = join(dir, "ts-baseline.json");
	writeFileSync(pyBase, `${JSON.stringify(baselineObj, null, "\t")}\n`);
	writeFileSync(tsBase, `${JSON.stringify(baselineObj, null, "\t")}\n`);

	const pyRes = runCompare(
		"py",
		["--baseline", pyBase, "--findings", findingsPath, "--prune"],
		cleanEnv(),
	);
	const tsRes = runCompare(
		"ts",
		["--baseline", tsBase, "--findings", findingsPath, "--prune"],
		cleanEnv(),
	);

	assert.equal(pyRes.status, 0, pyRes.stderr);
	assert.equal(tsRes.status, 0, tsRes.stderr);
	assert.match(pyRes.stdout, /Pruned 1 stale \/ tightened 1 rows in /);
	assert.match(tsRes.stdout, /Pruned 1 stale \/ tightened 1 rows in /);
	assert.equal(readFileSync(tsBase, "utf8"), readFileSync(pyBase, "utf8"));

	const updated = JSON.parse(readFileSync(tsBase, "utf8")) as {
		version: number;
		findings: Array<{ id: string; score: number; note?: string; issue?: number }>;
	};
	assert.deepEqual(updated.findings, [
		{ id: "src/a.ts|fn1", score: 19, note: "legacy fn1", issue: 42 },
		{ id: "src/b.ts|fn2", score: 18, note: "legacy fn2" },
	]);
});

test("ratchet parity (--prune idempotent): does not rewrite baseline when unchanged", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-prune-noop-"));
	for (const impl of ["py", "ts"] as const) {
		const baseline = join(dir, `${impl}-baseline.json`);
		copyFileSync(join(FIXTURES, "baseline-green.json"), baseline);
		// Pin mtime in the past so any rewrite is detectable.
		const past = new Date("2020-01-01T00:00:00Z");
		utimesSync(baseline, past, past);
		const mtimeBefore = statSync(baseline).mtimeMs;

		const res = runCompare(
			impl,
			[
				"--baseline",
				baseline,
				"--findings",
				join(FIXTURES, "findings-green.json"),
				"--prune",
			],
			cleanEnv(),
		);
		assert.equal(res.status, 0, `${impl}: ${res.stderr}`);
		assert.equal(
			statSync(baseline).mtimeMs,
			mtimeBefore,
			`${impl} should not rewrite unchanged baseline`,
		);
	}
});

test("ratchet parity (--prune mixed state): prunes stale, refuses novel and regressions, exits 1", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-prune-mixed-"));
	const baselineObj = {
		version: 1,
		findings: [
			{ id: "src/fixed.ts|old", score: 1, note: "was fixed" },
			{ id: "src/regressed.ts|fn", score: 10, note: "existing debt" },
		],
	};
	const findingsObj = {
		findings: [
			{ id: "src/novel.ts|bug", score: 1 },
			{ id: "src/regressed.ts|fn", score: 15 },
		],
	};
	const findingsPath = join(dir, "findings.json");
	writeFileSync(findingsPath, `${JSON.stringify(findingsObj, null, "\t")}\n`);

	const pyBase = join(dir, "py-baseline.json");
	const tsBase = join(dir, "ts-baseline.json");
	writeFileSync(pyBase, `${JSON.stringify(baselineObj, null, "\t")}\n`);
	writeFileSync(tsBase, `${JSON.stringify(baselineObj, null, "\t")}\n`);

	const pyRes = runCompare(
		"py",
		["--baseline", pyBase, "--findings", findingsPath, "--prune"],
		cleanEnv(),
	);
	const tsRes = runCompare(
		"ts",
		["--baseline", tsBase, "--findings", findingsPath, "--prune"],
		cleanEnv(),
	);

	assert.equal(pyRes.status, 1, `py stdout: ${pyRes.stdout}\nstderr: ${pyRes.stderr}`);
	assert.equal(tsRes.status, 1, `ts stdout: ${tsRes.stdout}\nstderr: ${tsRes.stderr}`);
	assert.match(pyRes.stderr, /src\/novel\.ts\|bug/);
	assert.match(tsRes.stderr, /src\/novel\.ts\|bug/);
	assert.match(pyRes.stderr, /src\/regressed\.ts\|fn/);
	assert.match(tsRes.stderr, /src\/regressed\.ts\|fn/);
	assert.equal(readFileSync(tsBase, "utf8"), readFileSync(pyBase, "utf8"));

	const updated = JSON.parse(readFileSync(tsBase, "utf8")) as {
		findings: Array<{ id: string; score: number; note?: string }>;
	};
	// Stale row dropped, novel row NOT added, regressed score NOT raised.
	assert.deepEqual(updated.findings, [
		{ id: "src/regressed.ts|fn", score: 10, note: "existing debt" },
	]);
});

test("ratchet parity (--prune worseWhen lower): raises improved coverage, never lowers regressions, leaves empty greenfield untouched", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-prune-cov-"));

	// Case 1: raised coverage tightens baseline and exits 0.
	const covFindings = join(dir, "cov-raised.json");
	writeFileSync(
		covFindings,
		`${JSON.stringify({ findings: [{ id: ".", score: 91 }] }, null, "\t")}\n`,
	);
	const pyCov = join(dir, "py-cov.json");
	const tsCov = join(dir, "ts-cov.json");
	copyFileSync(join(FIXTURES, "baseline-coverage.json"), pyCov);
	copyFileSync(join(FIXTURES, "baseline-coverage.json"), tsCov);

	const pyRaise = runCompare(
		"py",
		["--baseline", pyCov, "--findings", covFindings, "--prune"],
		cleanEnv(),
	);
	const tsRaise = runCompare(
		"ts",
		["--baseline", tsCov, "--findings", covFindings, "--prune"],
		cleanEnv(),
	);
	assert.equal(pyRaise.status, 0, pyRaise.stderr);
	assert.equal(tsRaise.status, 0, tsRaise.stderr);
	assert.equal(readFileSync(tsCov, "utf8"), readFileSync(pyCov, "utf8"));
	const raised = JSON.parse(readFileSync(tsCov, "utf8")) as {
		findings: Array<{ id: string; score: number }>;
	};
	assert.equal(raised.findings[0]?.score, 91);

	// Case 2: dropped coverage does NOT lower baseline and exits 1.
	const beforeDrop = readFileSync(tsCov, "utf8");
	for (const [impl, base] of [
		["py", pyCov],
		["ts", tsCov],
	] as const) {
		const res = runCompare(
			impl,
			[
				"--baseline",
				base,
				"--findings",
				join(FIXTURES, "findings-coverage-drop.json"),
				"--prune",
			],
			cleanEnv(),
		);
		assert.equal(res.status, 1, `${impl}: ${res.stderr}`);
		assert.equal(readFileSync(base, "utf8"), beforeDrop);
	}

	// Case 3: empty greenfield baseline never adds module IDs on --prune.
	for (const impl of ["py", "ts"] as const) {
		const emptyBase = join(dir, `${impl}-empty.json`);
		copyFileSync(join(FIXTURES, "baseline-coverage-empty.json"), emptyBase);
		const before = readFileSync(emptyBase, "utf8");
		const res = runCompare(
			impl,
			["--baseline", emptyBase, "--findings", covFindings, "--prune"],
			cleanEnv(),
		);
		assert.equal(res.status, 0, `${impl}: ${res.stderr}`);
		assert.equal(readFileSync(emptyBase, "utf8"), before);
	}
});

test("ratchet parity (stale failure hint): both compare.py and compare.ts recommend --prune, not --update", () => {
	for (const impl of ["py", "ts"] as const) {
		const res = runCompare(
			impl,
			[
				"--baseline",
				join(FIXTURES, "baseline-stale.json"),
				"--findings",
				join(FIXTURES, "findings-stale.json"),
			],
			cleanEnv(),
		);
		assert.equal(res.status, 1, `${impl}: ${res.stderr}`);
		assert.match(res.stderr, /--prune/, `${impl} should suggest --prune`);
		assert.doesNotMatch(
			res.stderr,
			/--update/,
			`${impl} must not suggest --update for stale rows`,
		);
	}
});

test("run-tool.ts executes natively in Node with PATH stripped of python3", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-ratchet-nopy-"));
	const baseline = join(dir, "baseline.json");
	copyFileSync(join(FIXTURES, "baseline-green.json"), baseline);

	const runner = join(dir, "runner.mts");
	writeFileSync(
		runner,
		`import { runRatchetTool } from ${JSON.stringify(RUN_TOOL_TS)};
await runRatchetTool({
	name: "demo",
	baselinePath: ${JSON.stringify(baseline)},
	collect: () => [
		{ id: "exports|src/a.ts|foo" },
		{ id: "types|src/a.ts|Bar" },
	],
});
`,
	);

	// PATH has ONLY node's bin directory (no python3).
	const nodeOnlyEnv: NodeJS.ProcessEnv = {
		PATH: dirname(process.execPath),
	};
	const res = spawnSync(TSX, [runner], {
		cwd: dir,
		env: nodeOnlyEnv,
		encoding: "utf8",
	});
	assert.equal(res.status, 0, `stdout: ${res.stdout}\nstderr: ${res.stderr}`);
	assert.match(res.stdout, /demo ratchet OK/);
});

test("run-tool.ts supports --prune: prunes stale, rejects novel with exit 1, refuses CI=true with exit 2", () => {
	const dir = mkdtempSync(join(tmpdir(), "qk-runtool-prune-"));
	const baseline = join(dir, "baseline.json");
	writeFileSync(
		baseline,
		`${JSON.stringify(
			{
				version: 1,
				findings: [
					{ id: "src/fixed.ts|old", score: 1, note: "fixed" },
					{ id: "src/keep.ts|fn", score: 20, note: "improved" },
				],
			},
			null,
			"\t",
		)}\n`,
	);

	const runner = join(dir, "runner.mts");
	writeFileSync(
		runner,
		`import { runRatchetTool } from ${JSON.stringify(RUN_TOOL_TS)};
await runRatchetTool({
	name: "demo",
	baselinePath: ${JSON.stringify(baseline)},
	collect: () => [
		{ id: "src/keep.ts|fn", score: 15 },
		...(process.env.ADD_NOVEL ? [{ id: "src/novel.ts|bug", score: 1 }] : []),
	],
});
`,
	);

	// 1. Refused under CI=true with exit 2 and no write.
	const beforeCi = readFileSync(baseline, "utf8");
	const ciRes = spawnSync(TSX, [runner, "--prune"], {
		cwd: dir,
		env: { ...cleanEnv(), CI: "true" },
		encoding: "utf8",
	});
	assert.equal(ciRes.status, 2, ciRes.stderr);
	assert.match(ciRes.stderr, /Refusing baseline --prune under CI=true/);
	assert.equal(readFileSync(baseline, "utf8"), beforeCi);

	// 2. Mixed state (stale + improved + novel): prunes stale, tightens improved, does not add novel, exits 1.
	const mixedRes = spawnSync(TSX, [runner, "--prune"], {
		cwd: dir,
		env: { ...cleanEnv(), ADD_NOVEL: "1" },
		encoding: "utf8",
	});
	assert.equal(mixedRes.status, 1, `stdout: ${mixedRes.stdout}\nstderr: ${mixedRes.stderr}`);
	assert.match(mixedRes.stderr, /src\/novel\.ts\|bug/);
	const afterMixed = JSON.parse(readFileSync(baseline, "utf8")) as {
		findings: Array<{ id: string; score: number; note?: string }>;
	};
	assert.deepEqual(afterMixed.findings, [
		{ id: "src/keep.ts|fn", score: 15, note: "improved" },
	]);

	// 3. Clean state after novel removed: exits 0.
	const okRes = spawnSync(TSX, [runner, "--prune"], {
		cwd: dir,
		env: cleanEnv(),
		encoding: "utf8",
	});
	assert.equal(okRes.status, 0, okRes.stderr);
});

const HOSTS = ["js-ts", "python", "dart", "kotlin-android"] as const satisfies PackId[];

test("shared layer does not place ratchet fixtures or ratchet-contract.test.sh into Targets", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-no-fixtures-"));
	for (const host of HOSTS) {
		const state = desiredState(target, [host]);
		const forbidden = state.rootPlacements
			.map((p) => p.targetRel)
			.filter(
				(rel) =>
					rel.startsWith("tools/quality/ratchets/fixtures/") ||
					rel === "tools/quality/ratchets/ratchet-contract.test.sh",
			);
		assert.deepEqual(forbidden, [], `host ${host} placed forbidden files`);
	}

	const jsState = desiredState(target, ["js-ts"]);
	assert.equal(jsState.packageJson?.scripts["test:ratchets"], undefined);
});

for (const impl of ["py", "ts"] as const) {
	test(`ratchet metadata preservation (${impl}): --update and --prune preserve maxLines and exclude`, () => {
		const dir = mkdtempSync(join(tmpdir(), `qk-ratchet-meta-${impl}-`));
		const baseline = join(dir, "file-size.json");
		const findings = join(dir, "findings.json");
		writeFileSync(
			baseline,
			`${JSON.stringify(
				{
					version: 1,
					worseWhen: "higher",
					maxLines: 400,
					exclude: ["src/legacy/**"],
					findings: [
						{ id: "src/stale.ts", score: 520, note: "gone" },
						{ id: "src/big.ts", score: 650, note: "shrunk" },
					],
				},
				null,
				"\t",
			)}\n`,
		);
		writeFileSync(
			findings,
			`${JSON.stringify({ findings: [{ id: "src/big.ts", score: 550 }] }, null, "\t")}\n`,
		);

		const pruneRes = runCompare(
			impl,
			["--baseline", baseline, "--findings", findings, "--prune"],
			cleanEnv(),
		);
		assert.equal(pruneRes.status, 0, pruneRes.stderr);
		const afterPrune = JSON.parse(readFileSync(baseline, "utf8")) as Record<
			string,
			unknown
		>;
		assert.equal(afterPrune.maxLines, 400);
		assert.deepEqual(afterPrune.exclude, ["src/legacy/**"]);
		assert.deepEqual(afterPrune.findings, [
			{ id: "src/big.ts", score: 550, note: "shrunk" },
		]);

		writeFileSync(
			findings,
			`${JSON.stringify({ findings: [{ id: "src/new-big.ts", score: 610 }] }, null, "\t")}\n`,
		);
		const updateRes = runCompare(
			impl,
			["--baseline", baseline, "--findings", findings, "--update"],
			cleanEnv(),
		);
		assert.equal(updateRes.status, 0, updateRes.stderr);
		const afterUpdate = JSON.parse(readFileSync(baseline, "utf8")) as Record<
			string,
			unknown
		>;
		assert.equal(afterUpdate.maxLines, 400);
		assert.deepEqual(afterUpdate.exclude, ["src/legacy/**"]);
		assert.equal(
			(afterUpdate.findings as Array<{ id: string }>)[0]?.id,
			"src/new-big.ts",
		);
	});
}
