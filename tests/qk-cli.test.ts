import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { kitRoot } from "../scripts/kit-fs";

const QK = join(kitRoot, "qk");

function runQk(args: string[], cwd = kitRoot) {
	return spawnSync(QK, args, { cwd, encoding: "utf8" });
}

test("./qk --help lists all subcommands and exits 0", () => {
	const res = runQk(["--help"]);
	assert.equal(res.status, 0, res.stderr);
	for (const cmd of [
		"audit",
		"apply",
		"upgrade",
		"smoke",
		"lint-templates",
		"pins-sync",
		"adopt",
	]) {
		assert.match(res.stdout, new RegExp(`\\b${cmd}\\b`));
	}
});

test("./qk with unknown subcommand exits 2 with usage", () => {
	const res = runQk(["nope"]);
	assert.equal(res.status, 2);
	assert.match(res.stderr, /unknown/i);
});

test("./qk adopt forwards to scripts/adopt.ts (exits 2 on missing target)", () => {
	const res = runQk(["adopt", "--target", "/tmp/definitely-does-not-exist-qk-adopt"]);
	assert.equal(res.status, 2);
	assert.match(res.stderr, /Target not found/);
});

test("./qk audit, apply, and upgrade forward flags without -- separator", () => {
	const target = mkdtempSync(join(tmpdir(), "qk-cli-target-"));
	mkdirSync(target, { recursive: true });
	writeFileSync(
		join(target, "package.json"),
		JSON.stringify({
			name: "demo",
			dependencies: { hono: "^4.0.0" },
		}),
	);

	const auditBefore = runQk(["audit", "--target", target, "--packs", "js-ts"]);
	assert.equal(auditBefore.status, 1, auditBefore.stderr);
	assert.match(auditBefore.stdout, /# quality-kit audit:/);

	const applied = runQk(["apply", "--target", target, "--packs", "js-ts"]);
	assert.equal(applied.status, 0, applied.stderr);
	assert.match(applied.stdout, /# quality-kit apply/);

	const upgraded = runQk([
		"upgrade",
		"--target",
		target,
		"--packs",
		"js-ts",
		"--dry-run",
	]);
	assert.equal(upgraded.status, 0, upgraded.stderr);
	assert.match(upgraded.stdout, /# quality-kit upgrade/);
	assert.match(upgraded.stdout, /\(none stale\)/);
});
