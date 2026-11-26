import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { desiredState } from "../scripts/desired-state";
import { languagesRoot, templatePath } from "../scripts/kit-fs";
import type { PackId } from "../scripts/packs";
import { git } from "./wired-target";

const HOSTS = [
	"js-ts",
	"python",
	"dart",
	"kotlin-android",
] as const satisfies PackId[];

const RUNNER_SRC = join(
	languagesRoot,
	"shared/templates/tools/quality/run-file-size-ratchet.sh",
);
const SEED_SRC = join(
	languagesRoot,
	"shared/templates/baselines/file-size.json",
);
const COMPARE_PY_SRC = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/compare.py",
);
const COMPARE_TS_SRC = join(
	languagesRoot,
	"shared/templates/tools/quality/ratchets/compare.ts",
);

function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
	const env = { ...process.env, ...extra };
	if (!("CI" in extra)) delete env.CI;
	return env;
}

function writeFile(repo: string, rel: string, content: string | Buffer): void {
	const abs = join(repo, rel);
	mkdirSync(dirname(abs), { recursive: true });
	writeFileSync(abs, content);
}

function lines(count: number, prefix = "const x = 1;"): string {
	return `${Array.from({ length: count }, (_, i) => `${prefix} // ${i + 1}`).join("\n")}\n`;
}

function setupRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "qk-filesize-"));
	git(dir, "init", "-q");
	git(dir, "config", "user.email", "kit@example.com");
	git(dir, "config", "user.name", "kit");
	git(dir, "config", "commit.gpgsign", "false");

	mkdirSync(join(dir, "tools/quality/ratchets"), { recursive: true });
	mkdirSync(join(dir, "baselines"), { recursive: true });

	copyFileSync(RUNNER_SRC, join(dir, "tools/quality/run-file-size-ratchet.sh"));
	chmodSync(join(dir, "tools/quality/run-file-size-ratchet.sh"), 0o755);
	copyFileSync(COMPARE_PY_SRC, join(dir, "tools/quality/ratchets/compare.py"));
	copyFileSync(COMPARE_TS_SRC, join(dir, "tools/quality/ratchets/compare.ts"));
	copyFileSync(SEED_SRC, join(dir, "baselines/file-size.json"));

	return dir;
}

function runRatchet(
	repo: string,
	args: string[] = [],
	env: NodeJS.ProcessEnv = cleanEnv(),
) {
	const res = spawnSync(
		"bash",
		[join(repo, "tools/quality/run-file-size-ratchet.sh"), ...args],
		{ cwd: repo, encoding: "utf8", env },
	);
	return {
		status: res.status ?? 1,
		stdout: res.stdout,
		stderr: res.stderr,
		output: `${res.stdout}${res.stderr}`,
	};
}

test("file-size ratchet: shared layer places seed baselines/file-size.json and owned executable runner for all Hosts", () => {
	for (const host of HOSTS) {
		const state = desiredState(mkdtempSync(join(tmpdir(), "qk-fs-")), [host]);
		const seed = state.rootPlacements.find(
			(p) => p.targetRel === "baselines/file-size.json",
		);
		assert.ok(seed, `${host}: missing baselines/file-size.json`);
		assert.equal(seed.shared, true);
		assert.equal(seed.kind, "seed");
		assert.equal(
			templatePath(seed),
			join(languagesRoot, "shared/templates/baselines/file-size.json"),
		);

		const parsed = JSON.parse(readFileSync(templatePath(seed), "utf8")) as {
			version: number;
			worseWhen: string;
			maxLines: number;
			findings: unknown[];
		};
		assert.deepEqual(parsed, {
			version: 1,
			worseWhen: "higher",
			maxLines: 500,
			findings: [],
		});

		const runner = state.rootPlacements.find(
			(p) => p.targetRel === "tools/quality/run-file-size-ratchet.sh",
		);
		assert.ok(runner, `${host}: missing tools/quality/run-file-size-ratchet.sh`);
		assert.equal(runner.shared, true);
		assert.equal(runner.kind, "owned");
		assert.equal(runner.executable, true);
	}
});

test("file-size ratchet: clean files pass; novel tracked and untracked >500-LOC source files fail with fix footer", () => {
	const repo = setupRepo();
	writeFile(repo, "src/ok.ts", lines(500));
	git(repo, "add", "-A");
	git(repo, "commit", "-q", "-m", "ok");

	const okRes = runRatchet(repo);
	assert.equal(okRes.status, 0, okRes.output);

	// Brand-new untracked non-ignored God-file fails before git add.
	writeFile(repo, "src/untracked-god.py", lines(501, "x = 1"));
	const untrackedRes = runRatchet(repo);
	assert.equal(untrackedRes.status, 1, untrackedRes.output);
	assert.match(untrackedRes.stderr, /src\/untracked-god\.py/);
	assert.match(
		untrackedRes.stderr,
		/fix: split cohesive modules so each source file stays <= 500 lines \(or run with --prune after shrinking a baselined file\)/,
	);

	// Tracked >500-LOC file also fails.
	git(repo, "add", "src/untracked-god.py");
	git(repo, "commit", "-q", "-m", "add god");
	const trackedRes = runRatchet(repo);
	assert.equal(trackedRes.status, 1, trackedRes.output);
	assert.match(trackedRes.stderr, /src\/untracked-god\.py/);
});

test("file-size ratchet: auto-excludes generated files, build dirs, lockfiles, snapshots, fixtures, symlinks, deleted, binary, and gitignored files", () => {
	const repo = setupRepo();
	writeFile(repo, ".gitignore", "ignored.ts\n");
	writeFile(repo, "ignored.ts", lines(600));
	writeFile(repo, "lib/model.g.dart", lines(600, "// dart"));
	writeFile(repo, "lib/model.freezed.dart", lines(600, "// dart"));
	writeFile(repo, "lib/proto.pb.dart", lines(600, "// dart"));
	writeFile(repo, "src/api.gen.ts", lines(600));
	writeFile(repo, "src/bundle.min.js", lines(600));
	writeFile(repo, "worker-configuration.d.ts", lines(600));
	writeFile(repo, "build/out.js", lines(600));
	writeFile(repo, "app/build/gen.kt", lines(600, "// kt"));
	writeFile(repo, "dist/index.js", lines(600));
	writeFile(repo, ".dart_tool/cache.dart", lines(600, "// dart"));
	writeFile(repo, "node_modules/pkg/index.js", lines(600));
	writeFile(repo, ".venv/lib/mod.py", lines(600, "x = 1"));
	writeFile(repo, "vulture_whitelist.py", lines(600, "x = 1"));
	writeFile(repo, "tests/fixtures/huge.ts", lines(600));
	writeFile(repo, "src/__snapshots__/snap.ts", lines(600));
	writeFile(repo, "src/binary.ts", Buffer.concat([Buffer.from("a\0b\n"), Buffer.from(lines(600))]));
	writeFile(repo, "src/real-small.ts", lines(10));
	writeFile(repo, "src/deleted.ts", lines(600));

	git(repo, "add", "-A");
	git(repo, "commit", "-q", "-m", "exclusions");

	// Delete tracked file on disk (unstaged deletion) and add a symlink to a large file.
	rmSync(join(repo, "src/deleted.ts"));
	writeFile(repo, "tests/fixtures/target.ts", lines(600));
	symlinkSync(
		join(repo, "tests/fixtures/target.ts"),
		join(repo, "src/link-to-huge.ts"),
	);

	const res = runRatchet(repo);
	assert.equal(res.status, 0, res.output);
});

test("file-size ratchet: respects custom exclude globs and maxLines in baselines/file-size.json", () => {
	const repo = setupRepo();
	writeFile(
		repo,
		"baselines/file-size.json",
		`${JSON.stringify(
			{
				version: 1,
				worseWhen: "higher",
				maxLines: 100,
				exclude: ["src/legacy/**", "**/generated_*.py", "tools/quality/**"],
				findings: [],
			},
			null,
			"\t",
		)}\n`,
	);
	writeFile(repo, "src/legacy/old.ts", lines(250));
	writeFile(repo, "pkg/sub/generated_schema.py", lines(250, "x = 1"));
	writeFile(repo, "src/small.ts", lines(100));

	const okRes = runRatchet(repo);
	assert.equal(okRes.status, 0, okRes.output);

	writeFile(repo, "src/too-big.ts", lines(101));
	const failRes = runRatchet(repo);
	assert.equal(failRes.status, 1, failRes.output);
	assert.match(failRes.stderr, /src\/too-big\.ts/);
	assert.match(failRes.stderr, /<= 100 lines/);
});

test("file-size ratchet: --update baselines legacy files, fails on +1 line growth, and --prune tightens/removes", () => {
	const repo = setupRepo();
	writeFile(repo, "src/legacy.ts", lines(600));
	git(repo, "add", "-A");
	git(repo, "commit", "-q", "-m", "legacy");

	// --update refused under CI=true
	const ciUpdate = runRatchet(repo, ["--update"], cleanEnv({ CI: "true" }));
	assert.equal(ciUpdate.status, 2, ciUpdate.output);

	// --update locally records score=600 and preserves maxLines
	const updateRes = runRatchet(repo, ["--update"]);
	assert.equal(updateRes.status, 0, updateRes.output);
	const afterUpdate = JSON.parse(
		readFileSync(join(repo, "baselines/file-size.json"), "utf8"),
	) as { maxLines: number; findings: Array<{ id: string; score: number }> };
	assert.equal(afterUpdate.maxLines, 500);
	assert.deepEqual(
		afterUpdate.findings.map(({ id, score }) => ({ id, score })),
		[{ id: "src/legacy.ts", score: 600 }],
	);

	// Passes when unchanged
	assert.equal(runRatchet(repo).status, 0);

	// Growing by 1 line fails as score regression
	writeFile(repo, "src/legacy.ts", lines(601));
	const grownRes = runRatchet(repo);
	assert.equal(grownRes.status, 1, grownRes.output);
	assert.match(grownRes.stderr, /baseline=600 current=601/);
	assert.match(grownRes.stderr, /fix: split cohesive modules/);

	// Shrinking to 550 (still >500) auto-tightens on --prune
	writeFile(repo, "src/legacy.ts", lines(550));
	const ciPrune = runRatchet(repo, ["--prune"], cleanEnv({ CI: "true" }));
	assert.equal(ciPrune.status, 2, ciPrune.output);

	const tightenRes = runRatchet(repo, ["--prune"]);
	assert.equal(tightenRes.status, 0, tightenRes.output);
	const afterTighten = JSON.parse(
		readFileSync(join(repo, "baselines/file-size.json"), "utf8"),
	) as { maxLines: number; findings: Array<{ id: string; score: number }> };
	assert.equal(afterTighten.maxLines, 500);
	assert.equal(afterTighten.findings[0]?.score, 550);

	// Refactoring <=500 fails stale until --prune removes it
	writeFile(repo, "src/legacy.ts", lines(480));
	const staleRes = runRatchet(repo);
	assert.equal(staleRes.status, 1, staleRes.output);
	assert.match(staleRes.stderr, /Stale baseline rows/);
	assert.match(staleRes.stderr, /src\/legacy\.ts/);

	const pruneRes = runRatchet(repo, ["--prune"]);
	assert.equal(pruneRes.status, 0, pruneRes.output);
	const afterPrune = JSON.parse(
		readFileSync(join(repo, "baselines/file-size.json"), "utf8"),
	) as { findings: unknown[] };
	assert.deepEqual(afterPrune.findings, []);
	assert.equal(runRatchet(repo).status, 0);
});

test("file-size ratchet: works via Node fallback when python3 is unavailable on PATH", () => {
	const repo = setupRepo();
	// Build a minimal PATH directory with symlinks to bash, git, node, mktemp, rm, dirname, etc., but NO python3.
	const fakeBin = mkdtempSync(join(tmpdir(), "qk-nopy-bin-"));
	const tools = ["bash", "sh", "git", "node", "mktemp", "rm", "sed", "tr", "dirname", "cat"];
	for (const t of tools) {
		const which = spawnSync("which", [t], { encoding: "utf8" });
		if (which.status === 0) {
			const target = which.stdout.trim();
			if (target) symlinkSync(target, join(fakeBin, t));
		}
	}
	const noPyEnv = cleanEnv({ PATH: fakeBin });

	writeFile(repo, "src/big.ts", lines(520));
	const failRes = runRatchet(repo, [], noPyEnv);
	assert.equal(failRes.status, 1, failRes.output);
	assert.match(failRes.stderr, /src\/big\.ts/);
	assert.match(failRes.stderr, /fix: split cohesive modules/);

	const updateRes = runRatchet(repo, ["--update"], noPyEnv);
	assert.equal(updateRes.status, 0, updateRes.output);
	assert.equal(runRatchet(repo, [], noPyEnv).status, 0);

	writeFile(repo, "src/big.ts", lines(521));
	assert.equal(runRatchet(repo, [], noPyEnv).status, 1);

	writeFile(repo, "src/big.ts", lines(400));
	assert.equal(runRatchet(repo, [], noPyEnv).status, 1);
	assert.equal(runRatchet(repo, ["--prune"], noPyEnv).status, 0);
	assert.equal(runRatchet(repo, [], noPyEnv).status, 0);
});

test("file-size ratchet: all 4 Host gates wire step file-size in fast mode and js-ts wires lint:file-size + fix --prune", () => {
	const jsScripts = JSON.parse(
		readFileSync(
			join(languagesRoot, "js-ts/templates/package.scripts.json"),
			"utf8",
		),
	) as Record<string, string>;
	assert.match(
		jsScripts["lint:file-size"] ?? "",
		/run-file-size-ratchet\.sh/,
	);
	assert.match(
		jsScripts.fix ?? "",
		/run-file-size-ratchet\.sh --prune/,
	);

	const jsGate = readFileSync(
		join(languagesRoot, "js-ts/templates/tools/quality/js-ts/gate.sh"),
		"utf8",
	);
	const jsFastSection = jsGate.split('if [[ "${mode}" == "full" ]]')[0] ?? "";
	assert.match(jsFastSection, /step(?:_parallel)? file-size pnpm --silent lint:file-size/);

	for (const host of ["python", "dart", "kotlin-android"] as const) {
		const gate = readFileSync(
			join(languagesRoot, `${host}/templates/tools/quality/${host}/gate.sh`),
			"utf8",
		);
		const fastSection = gate.split('if [[ "${mode}" == "full" ]]')[0] ?? "";
		assert.match(
			fastSection,
			/step(?:_parallel)? file-size "\$\{SCRIPT_DIR\}\/\.\.\/run-file-size-ratchet\.sh"/,
			`${host}: gate.sh missing step file-size in fast section`,
		);
	}
});
