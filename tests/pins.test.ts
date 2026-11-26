import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { kitRoot } from "../scripts/kit-fs";
import { loadPins, pinDrift, syncPins } from "../scripts/pins";

test("pins: pins.json is the single pins source at the kit root", () => {
	assert.ok(
		existsSync(join(kitRoot, "pins.json")),
		"expected pins.json at the kit root",
	);
	const pins = loadPins();
	assert.equal(pins.biome, "2.6.3");
	assert.equal(pins.flutter, "3.47.9");
	assert.equal(pins.betterleaks.version, "1.9.0");
	assert.equal(pins.osvScanner.version, "2.7.0");
	assert.equal(pins.shellcheck.version, "0.11.0");
	assert.equal(pins.actionlint.version, "1.7.12");
});

test("pins: every template and doc pin literal matches pins.json", () => {
	const drift = pinDrift();
	assert.deepEqual(
		drift,
		[],
		drift.map((d) => `${d.file}: ${d.detail}`).join("\n"),
	);
});

test("pins: js-ts Biome is an exact pin; other Target devDeps may use carets", () => {
	const pins = loadPins();
	const biome = pins.jsTsDevDependencies["@biomejs/biome"];
	assert.ok(biome, "pins.json must declare @biomejs/biome");
	assert.equal(biome.range, "exact");
	assert.equal(biome.version, pins.biome);
	for (const [name, spec] of Object.entries(pins.jsTsDevDependencies)) {
		if (name === "@biomejs/biome") continue;
		assert.equal(spec.range, "caret", `${name} should allow caret ranges`);
	}
	const manifest = JSON.parse(
		readFileSync(
			join(
				kitRoot,
				"languages/js-ts/templates/package.devDependencies.json",
			),
			"utf8",
		),
	) as Record<string, string>;
	assert.equal(manifest["@biomejs/biome"], pins.biome);
	for (const [name, spec] of Object.entries(pins.jsTsDevDependencies)) {
		if (name === "@biomejs/biome") continue;
		assert.equal(manifest[name], `^${spec.version}`);
	}
});

test("pins: syncPins updates all tracked sites and SHA-256 blocks so pinDrift is empty", () => {
	const tmp = mkdtempSync(join(tmpdir(), "qk-pins-sync-"));
	for (const entry of [
		"pins.json",
		"package.json",
		"REFERENCE.md",
		"SKILL.md",
		"README.md",
		"languages",
		".github",
	]) {
		cpSync(join(kitRoot, entry), join(tmp, entry), { recursive: true });
	}

	const pins = loadPins(tmp);
	pins.biome = "2.9.9";
	pins.jsTsDevDependencies["@biomejs/biome"] = {
		version: "2.9.9",
		range: "exact",
	};
	pins.flutter = "3.99.0";
	pins.betterleaks.version = "1.99.0";
	pins.betterleaks.sha256.linux_x64 = "a".repeat(64);
	pins.osvScanner.version = "2.99.0";
	pins.osvScanner.sha256.linux_arm64 = "b".repeat(64);
	pins.python.ruff = "0.99.1";
	pins.kotlin.agp = "9.9.9";
	pins.actions.checkout = "v9";
	writeFileSync(
		join(tmp, "pins.json"),
		`${JSON.stringify(pins, null, "\t")}\n`,
		"utf8",
	);

	assert.ok(pinDrift(tmp).length > 0, "expected drift before syncPins");
	const { updated } = syncPins(tmp);
	assert.ok(updated.length > 0, "expected syncPins to update files");
	const after = pinDrift(tmp);
	assert.deepEqual(
		after,
		[],
		after.map((d) => `${d.file}: ${d.detail}`).join("\n"),
	);
});

test("pins: ./qk pins-sync exits 0 and leaves repo in sync", () => {
	const res = spawnSync(join(kitRoot, "qk"), ["pins-sync"], {
		cwd: kitRoot,
		encoding: "utf8",
	});
	assert.equal(res.status, 0, res.stderr);
});
