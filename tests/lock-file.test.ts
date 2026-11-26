import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { desiredState, diffAgainst } from "../scripts/desired-state";
import { kitRoot } from "../scripts/kit-fs";
import {
	resolveAgentHooks,
	resolvePacks,
	resolveProfile,
	resolveTarget,
} from "../scripts/lib";
import {
	readLock as parseLock,
	recordOwned,
	type AdoptionProfile,
} from "../scripts/lock-file";

const LOCK = ".quality-kit.lock.json";

type Lock = {
	version: number;
	kitRevision: string | null;
	packs?: string[];
	profile?: AdoptionProfile;
	agentHooks?: boolean;
	files: Record<string, string>;
};

function tempTarget(): string {
	return mkdtempSync(join(tmpdir(), "quality-kit-"));
}

function runKit(script: "apply" | "audit", target: string, packs: string) {
	const res = spawnSync(
		process.execPath,
		["--import", "tsx", `scripts/${script}.ts`, "--target", target, "--packs", packs],
		{ cwd: kitRoot, encoding: "utf8" },
	);
	return { status: res.status, stdout: res.stdout + res.stderr };
}

function readLock(target: string): Lock {
	return JSON.parse(readFileSync(join(target, LOCK), "utf8")) as Lock;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

test("apply records the kit revision and a hash of each owned Placement as written", () => {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");

	const lock = readLock(target);
	const head = spawnSync("git", ["rev-parse", "HEAD"], {
		cwd: kitRoot,
		encoding: "utf8",
	}).stdout.trim();
	assert.equal(lock.version, 1);
	assert.equal(lock.kitRevision, head);

	const state = desiredState(target, ["kotlin-android"]);
	const owned = state.rootPlacements
		.filter((p) => p.kind === "owned")
		.map((p) => p.targetRel)
		.sort();
	assert.deepEqual(Object.keys(lock.files).sort(), owned);
	assert.equal(
		lock.files["config/detekt/detekt.yml"],
		sha256(readFileSync(join(target, "config/detekt/detekt.yml"), "utf8")),
	);
});

const DETEKT = "config/detekt/detekt.yml";
const OLD_KIT_DETEKT = "build:\n  maxIssues: 0\n";

function ownedStatus(target: string, path: string) {
	const report = diffAgainst(target, desiredState(target, ["kotlin-android"]));
	return report.files.find((f) => f.path === path)?.status;
}

/** A Target last applied from an older kit whose detekt.yml was OLD_KIT_DETEKT. */
function appliedFromOlderKit(): string {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");
	writeFileSync(join(target, DETEKT), OLD_KIT_DETEKT);
	const lock = readLock(target);
	lock.files[DETEKT] = sha256(OLD_KIT_DETEKT);
	writeFileSync(join(target, LOCK), JSON.stringify(lock));
	return target;
}

test("diffAgainst: owned file untouched since apply and equal to the template is current", () => {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");
	assert.equal(ownedStatus(target, DETEKT), "current");
});

test("diffAgainst: owned file untouched since an older kit's apply is stale", () => {
	assert.equal(ownedStatus(appliedFromOlderKit(), DETEKT), "stale");
});

test("diffAgainst: owned file edited after apply is customized", () => {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");
	writeFileSync(join(target, DETEKT), "build:\n  maxIssues: 10\n");
	assert.equal(ownedStatus(target, DETEKT), "customized");
});

test("audit: Target without a lock file reports owned drift and hints to re-run apply", () => {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");
	rmSync(join(target, LOCK));
	writeFileSync(join(target, DETEKT), "build:\n  maxIssues: 10\n");

	const { status, stdout } = runKit("audit", target, "kotlin-android");
	assert.equal(status, 1, stdout);
	assert.match(stdout, /drift +\[kotlin-android\] config\/detekt\/detekt\.yml/);
	assert.match(stdout, /\.quality-kit\.lock\.json missing.*re-run apply/);
});

test("audit: unreadable lock file is treated as missing, and apply rewrites it", () => {
	const target = tempTarget();
	runKit("apply", target, "kotlin-android");
	writeFileSync(join(target, LOCK), "<<<<<<< HEAD\n");

	const audited = runKit("audit", target, "kotlin-android");
	assert.match(audited.stdout, /\.quality-kit\.lock\.json unreadable.*re-run apply/);
	runKit("apply", target, "kotlin-android");
	assert.ok(readLock(target).files[DETEKT]);
});

test("audit: Target with a lock file reports stale and customized owned files, without the hint", () => {
	const target = appliedFromOlderKit();
	writeFileSync(join(target, "config/lint/lint.xml"), "<lint />\n");

	const { status, stdout } = runKit("audit", target, "kotlin-android");
	assert.equal(status, 1, stdout);
	assert.match(stdout, /stale +\[kotlin-android\] config\/detekt\/detekt\.yml/);
	assert.match(stdout, /customized +\[kotlin-android\] config\/lint\/lint\.xml/);
	assert.doesNotMatch(stdout, /re-run apply/);
});

test("re-apply keeps the recorded hash of an owned file that no longer matches the template", () => {
	const target = appliedFromOlderKit();
	runKit("apply", target, "kotlin-android");
	assert.equal(readLock(target).files[DETEKT], sha256(OLD_KIT_DETEKT));
	assert.equal(ownedStatus(target, DETEKT), "stale");
});

test("readLock: parses pre-existing v1 Lock files without packs, profile, or agentHooks", () => {
	const target = tempTarget();
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({ version: 1, kitRevision: "abc123", files: { "a.txt": "deadbeef" } }),
	);
	const res = parseLock(target);
	assert.equal(res.state, "present");
	assert.equal(res.lock.version, 1);
	assert.equal(res.lock.kitRevision, "abc123");
	assert.equal(res.lock.packs, undefined);
	assert.equal(res.lock.profile, undefined);
	assert.equal(res.lock.agentHooks, undefined);
	assert.deepEqual(res.lock.files, { "a.txt": "deadbeef" });
});

test("readLock: parses v1 Lock files with packs, profile, and agentHooks", () => {
	const target = tempTarget();
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: "abc123",
			packs: ["js-ts", "python"],
			profile: "greenfield",
			agentHooks: true,
			files: { "biome.json": "deadbeef" },
		}),
	);
	const res = parseLock(target);
	assert.equal(res.state, "present");
	assert.deepEqual(res.lock.packs, ["js-ts", "python"]);
	assert.equal(res.lock.profile, "greenfield");
	assert.equal(res.lock.agentHooks, true);
});

test("readLock: rejects invalid packs, profile, or agentHooks with state invalid and a clear reason", () => {
	const cases: Array<{ label: string; body: Record<string, unknown>; match: RegExp }> = [
		{
			label: "packs not an array",
			body: { version: 1, kitRevision: null, packs: "dart", files: {} },
			match: /packs/i,
		},
		{
			label: "packs contains unknown PackId",
			body: { version: 1, kitRevision: null, packs: ["dart", "elixir"], files: {} },
			match: /packs/i,
		},
		{
			label: "profile unknown value",
			body: { version: 1, kitRevision: null, profile: "strict", files: {} },
			match: /profile/i,
		},
		{
			label: "profile non-string",
			body: { version: 1, kitRevision: null, profile: 42, files: {} },
			match: /profile/i,
		},
		{
			label: "agentHooks non-boolean",
			body: { version: 1, kitRevision: null, agentHooks: "yes", files: {} },
			match: /agentHooks/i,
		},
	];
	for (const c of cases) {
		const target = tempTarget();
		writeFileSync(join(target, LOCK), JSON.stringify(c.body));
		const res = parseLock(target);
		assert.equal(res.state, "invalid", c.label);
		assert.match(res.detail, c.match, c.label);
	}
});

test("recordOwned: persists packs, profile, and agentHooks alongside kitRevision and sorted files", () => {
	const target = tempTarget();
	const written = recordOwned(target, [], {
		packs: ["js-ts", "python"],
		profile: "legacy",
		agentHooks: true,
	});
	assert.equal(written.version, 1);
	assert.deepEqual(written.packs, ["js-ts", "python"]);
	assert.equal(written.profile, "legacy");
	assert.equal(written.agentHooks, true);

	const onDisk = readLock(target);
	assert.deepEqual(Object.keys(onDisk), [
		"version",
		"kitRevision",
		"packs",
		"profile",
		"agentHooks",
		"files",
	]);
	assert.deepEqual(onDisk.packs, ["js-ts", "python"]);
	assert.equal(onDisk.profile, "legacy");
	assert.equal(onDisk.agentHooks, true);

	// Re-recording without metadata preserves prior persisted fields.
	const preserved = recordOwned(target, []);
	assert.deepEqual(preserved.packs, ["js-ts", "python"]);
	assert.equal(preserved.profile, "legacy");
	assert.equal(preserved.agentHooks, true);
});

test("resolvePacks: precedence is --packs > lock.packs > detectPacks, with --re-detect and --python", () => {
	const target = tempTarget();
	// Both pubspec.yaml and pyproject.toml exist so detectPacks returns ["python", "dart"].
	writeFileSync(join(target, "pubspec.yaml"), "name: app\n");
	writeFileSync(join(target, "pyproject.toml"), "[project]\nname = 'app'\n");

	// Without lock: falls back to detectPacks.
	assert.deepEqual(resolvePacks(target, []).sort(), ["dart", "python"]);

	// With lock.packs = ["dart"]: uses persisted packs instead of detectPacks.
	recordOwned(target, [], { packs: ["dart"] });
	assert.deepEqual(resolvePacks(target, []), ["dart"]);

	// --python appends python to persisted packs.
	assert.deepEqual(resolvePacks(target, ["--python"]), ["dart", "python"]);

	// --re-detect ignores lock.packs and re-runs detectPacks.
	assert.deepEqual(resolvePacks(target, ["--re-detect"]).sort(), [
		"dart",
		"python",
	]);

	// Explicit --packs wins over lock.packs and detectPacks.
	assert.deepEqual(resolvePacks(target, ["--packs", "kotlin-android"]), [
		"kotlin-android",
	]);
	assert.deepEqual(
		resolvePacks(target, ["--packs", "kotlin-android", "--python"]),
		["kotlin-android", "python"],
	);

	// Empty lock.packs falls back to detectPacks.
	recordOwned(target, [], { packs: [] });
	assert.deepEqual(resolvePacks(target, []).sort(), ["dart", "python"]);
});

test("resolveProfile: precedence is --profile > lock.profile > legacy default", () => {
	const target = tempTarget();

	// Without lock or flag: defaults to "legacy".
	assert.equal(resolveProfile(target, []), "legacy");

	// With lock.profile = "greenfield": uses persisted profile.
	recordOwned(target, [], { profile: "greenfield" });
	assert.equal(resolveProfile(target, []), "greenfield");

	// Explicit --profile flag overrides lock.profile.
	assert.equal(resolveProfile(target, ["--profile", "legacy"]), "legacy");
	assert.equal(
		resolveProfile(target, ["--profile", "greenfield"]),
		"greenfield",
	);

	// resolveTarget does not treat the value after --profile as a positional target.
	assert.equal(resolveTarget(["--profile", "greenfield"]), process.cwd());
});

test("resolveAgentHooks: precedence is explicit flag > lock.agentHooks > legacy files fallback > true", () => {
	const target = tempTarget();

	// No lock, no flag -> default fallback true.
	assert.equal(resolveAgentHooks(target, []), true);

	// Explicit flags without lock.
	assert.equal(resolveAgentHooks(target, ["--agent-hooks"]), true);
	assert.equal(resolveAgentHooks(target, ["--no-agent-hooks"]), false);

	// Legacy v1 lock without agentHooks field and without .claude/settings.json -> false.
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: null,
			files: { "config/detekt/detekt.yml": "deadbeef" },
		}),
	);
	assert.equal(resolveAgentHooks(target, []), false);
	assert.equal(resolveAgentHooks(target, ["--agent-hooks"]), true);

	// Legacy v1 lock without agentHooks field falls back to .claude/settings.json in files.
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: null,
			files: { ".claude/settings.json": "deadbeef" },
		}),
	);
	assert.equal(resolveAgentHooks(target, []), true);
	assert.equal(resolveAgentHooks(target, ["--no-agent-hooks"]), false);

	// Explicit lock.agentHooks = false overrides legacy files fallback.
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: null,
			agentHooks: false,
			files: { ".claude/settings.json": "deadbeef" },
		}),
	);
	assert.equal(resolveAgentHooks(target, []), false);
	assert.equal(resolveAgentHooks(target, ["--agent-hooks"]), true);

	// Explicit lock.agentHooks = true applies even without .claude/settings.json in files.
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: null,
			agentHooks: true,
			files: {},
		}),
	);
	assert.equal(resolveAgentHooks(target, []), true);
	assert.equal(resolveAgentHooks(target, ["--no-agent-hooks"]), false);
});

function runKitRaw(
	script: "apply" | "audit" | "upgrade",
	target: string,
	...extra: string[]
) {
	const res = spawnSync(
		process.execPath,
		["--import", "tsx", `scripts/${script}.ts`, "--target", target, ...extra],
		{ cwd: kitRoot, encoding: "utf8" },
	);
	return {
		status: res.status,
		stdout: res.stdout,
		stderr: res.stderr,
		output: res.stdout + res.stderr,
	};
}

test("CLI round-trip: apply persists packs, profile, and agentHooks; bare audit and upgrade honor them", () => {
	const target = tempTarget();
	writeFileSync(join(target, "pubspec.yaml"), "name: app\n");
	writeFileSync(join(target, "pyproject.toml"), "[project]\nname = 'app'\n");

	const applied = runKitRaw(
		"apply",
		target,
		"--packs",
		"dart",
		"--profile",
		"greenfield",
		"--agent-hooks",
	);
	assert.equal(applied.status, 0, applied.output);

	const lock = readLock(target);
	assert.equal(lock.version, 1);
	assert.deepEqual(lock.packs, ["dart"]);
	assert.equal(lock.profile, "greenfield");
	assert.equal(lock.agentHooks, true);

	// Bare audit (no --packs) selects dart alone, not dart + python.
	const audited = runKitRaw("audit", target);
	assert.match(audited.stdout, /^Packs: dart \(host\)$/m);
	assert.doesNotMatch(audited.stdout, /python/);

	// Bare upgrade --dry-run (no --packs) selects dart alone.
	const dryUpgraded = runKitRaw("upgrade", target, "--dry-run");
	assert.equal(dryUpgraded.status, 0, dryUpgraded.output);
	assert.match(dryUpgraded.stdout, /^Packs: dart$/m);

	// --re-detect overrides persisted lock.packs and picks up python too.
	const redetected = runKitRaw("audit", target, "--re-detect");
	assert.match(redetected.stdout, /python/);
	assert.match(redetected.stdout, /dart/);

	// Explicit --packs dart,python overrides persisted lock.packs.
	const explicit = runKitRaw("upgrade", target, "--packs", "dart,python", "--dry-run");
	assert.equal(explicit.status, 0, explicit.output);
	assert.match(explicit.stdout, /^Packs: dart, python$/m);
});

test("CLI round-trip: upgrade persists packs, profile, and agentHooks onto the Lock file", () => {
	const target = appliedFromOlderKit();
	// Simulate a pre-existing v1 Lock file without metadata fields.
	const oldLock = readLock(target);
	writeFileSync(
		join(target, LOCK),
		JSON.stringify({
			version: 1,
			kitRevision: oldLock.kitRevision,
			files: oldLock.files,
		}),
	);

	const upgraded = runKitRaw(
		"upgrade",
		target,
		"--packs",
		"kotlin-android",
		"--profile",
		"greenfield",
		"--no-agent-hooks",
	);
	assert.equal(upgraded.status, 0, upgraded.output);

	const lock = readLock(target);
	assert.equal(lock.version, 1);
	assert.deepEqual(lock.packs, ["kotlin-android"]);
	assert.equal(lock.profile, "greenfield");
	assert.equal(lock.agentHooks, false);
});

test("CLI: invalid --profile or mutually exclusive --agent-hooks + --no-agent-hooks exits 2", () => {
	const target = tempTarget();

	for (const script of ["apply", "audit", "upgrade"] as const) {
		const badProfile = runKitRaw(script, target, "--profile", "strict");
		assert.equal(badProfile.status, 2, `${script} bad profile: ${badProfile.output}`);
		assert.match(badProfile.stderr, /profile/i);

		const missingProfile = runKitRaw(script, target, "--profile");
		assert.equal(missingProfile.status, 2, `${script} missing profile: ${missingProfile.output}`);
		assert.match(missingProfile.stderr, /profile/i);

		const bothHooks = runKitRaw(
			script,
			target,
			"--agent-hooks",
			"--no-agent-hooks",
		);
		assert.equal(bothHooks.status, 2, `${script} both hooks: ${bothHooks.output}`);
		assert.match(bothHooks.stderr, /--agent-hooks.*--no-agent-hooks/);
	}
});
