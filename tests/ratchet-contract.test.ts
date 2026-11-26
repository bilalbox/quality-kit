import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdtempSync,
	readFileSync,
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
