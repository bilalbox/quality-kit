import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { needsKotlinScreenshots, seedLegacyBaselines } from "../scripts/adopt";
import { desiredState } from "../scripts/desired-state";
import { kitRoot } from "../scripts/kit-fs";

function tempTarget(): string {
	return mkdtempSync(join(tmpdir(), "qk-adopt-wire-"));
}

function write(target: string, rel: string, text: string): void {
	mkdirSync(dirname(join(target, rel)), { recursive: true });
	writeFileSync(join(target, rel), text);
}

function read(target: string, rel: string): string {
	return readFileSync(join(target, rel), "utf8");
}

function runKit(
	script: "apply" | "audit" | "upgrade" | "adopt",
	target: string,
	...flags: string[]
) {
	const res = spawnSync(
		process.execPath,
		["--import", "tsx", `scripts/${script}.ts`, "--target", target, ...flags],
		{ cwd: kitRoot, encoding: "utf8" },
	);
	return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

test("AGENTS.md fenced block: desiredState wraps AGENTS.quality.md in quality-kit fences", () => {
	const target = tempTarget();
	const state = desiredState(target, ["python"]);
	const agents = state.rootPlacements.find(
		(p) => p.targetRel === "AGENTS.quality.md",
	);
	assert.ok(agents?.content, "AGENTS.quality.md generated placement exists");
	assert.ok(
		agents.content.startsWith("<!-- quality-kit:start -->\n"),
		`expected start fence, got:\n${agents.content}`,
	);
	assert.ok(
		agents.content.endsWith("\n<!-- quality-kit:end -->\n"),
		`expected end fence, got:\n${agents.content}`,
	);
	assert.match(agents.content, /## Definition of Done \(Mandatory Gate\)/);
});

test("AGENTS.md fenced block: apply --wire creates AGENTS.md when absent, leaves no fragment, and is idempotent", () => {
	const target = tempTarget();
	write(target, "pyproject.toml", '[project]\nname = "demo"\n');

	const first = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);
	assert.ok(existsSync(join(target, "AGENTS.md")));
	assert.ok(
		!existsSync(join(target, "AGENTS.quality.md")),
		"AGENTS.quality.md fragment should be removed",
	);
	const afterFirst = read(target, "AGENTS.md");
	assert.ok(afterFirst.startsWith("# AGENTS.md\n\n<!-- quality-kit:start -->\n"));
	assert.ok(afterFirst.endsWith("\n<!-- quality-kit:end -->\n"));

	const second = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "AGENTS.md"), afterFirst, "second --wire is byte-for-byte identical");
	assert.ok(!existsSync(join(target, "AGENTS.quality.md")));
});

test("AGENTS.md fenced block: apply --wire appends to existing AGENTS.md without fences", () => {
	const target = tempTarget();
	write(target, "pyproject.toml", '[project]\nname = "demo"\n');
	write(target, "AGENTS.md", "# My Repo\n\nCustom instructions.\n");

	const res = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(res.status, 0, res.stdout + res.stderr);
	const content = read(target, "AGENTS.md");
	assert.ok(content.startsWith("# My Repo\n\nCustom instructions.\n"));
	assert.match(content, /<!-- quality-kit:start -->/);
	assert.match(content, /<!-- quality-kit:end -->/);
	assert.ok(!existsSync(join(target, "AGENTS.quality.md")));
});

test("AGENTS.md fenced block: upgrade replaces only content between fences and preserves surrounding sections", () => {
	const target = tempTarget();
	write(target, "pyproject.toml", '[project]\nname = "demo"\n');
	const res = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(res.status, 0, res.stdout + res.stderr);

	const staleAgents = [
		"# Custom Header",
		"",
		"Keep this top section.",
		"",
		"<!-- quality-kit:start -->",
		"## Definition of Done (Mandatory Gate)",
		"",
		"OLD STALE CONTENT FROM EARLIER KIT",
		"<!-- quality-kit:end -->",
		"",
		"## Custom Footer",
		"",
		"Keep this bottom section too.",
		"",
	].join("\n");
	write(target, "AGENTS.md", staleAgents);

	const dry = runKit("upgrade", target, "--packs", "python", "--dry-run");
	assert.equal(dry.status, 0, dry.stdout + dry.stderr);
	assert.equal(read(target, "AGENTS.md"), staleAgents, "--dry-run must not mutate AGENTS.md");
	assert.match(dry.stdout, /AGENTS\.md/);

	const up = runKit("upgrade", target, "--packs", "python");
	assert.equal(up.status, 0, up.stdout + up.stderr);
	const updated = read(target, "AGENTS.md");
	assert.ok(updated.includes("# Custom Header\n\nKeep this top section.\n"));
	assert.ok(updated.includes("## Custom Footer\n\nKeep this bottom section too.\n"));
	assert.ok(!updated.includes("OLD STALE CONTENT FROM EARLIER KIT"));
	assert.match(updated, /gate\.sh fast/);
});

test("quality.mk: Makefile Hosts place owned tools/quality/quality.mk and thin Makefile merge-into", () => {
	const target = tempTarget();
	for (const packs of [["python"], ["dart"], ["kotlin-android"], ["dart", "kotlin-android"]] as const) {
		const state = desiredState(target, [...packs]);
		const qmk = state.rootPlacements.find(
			(p) => p.targetRel === "tools/quality/quality.mk",
		);
		assert.ok(qmk, `${packs.join("+")} places tools/quality/quality.mk`);
		assert.equal(qmk.kind, "owned");
		assert.ok(qmk.content, "quality.mk is a Generated Placement");
		assert.match(qmk.content, /^gate-fast:/m);
		assert.match(qmk.content, /^gate:/m);

		const mk = state.rootPlacements.find((p) => p.targetRel === "Makefile");
		assert.ok(mk, `${packs.join("+")} places Makefile`);
		assert.equal(mk.kind, "merge-into");
		if (mk.kind === "merge-into") {
			assert.deepEqual(mk.mergeInto.markers, ["-include tools/quality/quality.mk"]);
		}
		assert.ok(mk.content);
		assert.equal(
			mk.content.trimEnd().split("\n").length,
			2,
			"fresh Makefile is 2 lines",
		);
		assert.match(mk.content, /^-include tools\/quality\/quality\.mk$/m);
	}
});

test("quality.mk: apply --wire wires existing Makefile idempotently and make resolves QUALITY path", () => {
	const target = tempTarget();
	write(target, "pyproject.toml", '[project]\nname = "demo"\n');
	write(target, "Makefile", "custom:\n\t@echo custom\n");

	const first = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);
	assert.ok(existsSync(join(target, "tools/quality/quality.mk")));
	const mkAfterFirst = read(target, "Makefile");
	assert.match(mkAfterFirst, /custom:/);
	assert.match(mkAfterFirst, /^-include tools\/quality\/quality\.mk$/m);

	const second = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "Makefile"), mkAfterFirst, "Makefile wire is idempotent");

	const dryMake = spawnSync("make", ["-n", "gate-fast"], {
		cwd: target,
		encoding: "utf8",
	});
	if (dryMake.error === undefined) {
		assert.equal(dryMake.status, 0, dryMake.stderr);
		assert.match(
			dryMake.stdout,
			new RegExp(`${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/tools/quality/gate\\.sh fast`),
		);
	}
});

test("structured merge-into: .npmrc and pnpm-workspace.yaml merge cleanly and idempotently", () => {
	const target = tempTarget();
	write(
		target,
		"package.json",
		JSON.stringify({ name: "demo", dependencies: { hono: "^4.0.0" } }),
	);
	write(target, ".npmrc", "shamefully-hoist=false\n");
	write(target, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");

	const first = runKit("apply", target, "--packs", "js-ts", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);

	const npmrc1 = read(target, ".npmrc");
	assert.match(npmrc1, /^shamefully-hoist=false$/m);
	assert.match(npmrc1, /^engine-strict=true$/m);

	const ws1 = read(target, "pnpm-workspace.yaml");
	assert.match(ws1, /packages:\n  - packages\/\*/);
	assert.match(ws1, /allowBuilds:\n  esbuild: true/);

	const second = runKit("apply", target, "--packs", "js-ts", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, ".npmrc"), npmrc1);
	assert.equal(read(target, "pnpm-workspace.yaml"), ws1);

	// Also test merging into an existing allowBuilds section
	const target2 = tempTarget();
	write(
		target2,
		"package.json",
		JSON.stringify({ name: "demo2", dependencies: { hono: "^4.0.0" } }),
	);
	write(target2, "pnpm-workspace.yaml", "allowBuilds:\n  sharp: true\n");
	const res2 = runKit("apply", target2, "--packs", "js-ts", "--wire");
	assert.equal(res2.status, 0, res2.stdout + res2.stderr);
	const ws2 = read(target2, "pnpm-workspace.yaml");
	assert.match(ws2, /allowBuilds:\n  sharp: true\n  esbuild: true/);
	assert.equal((ws2.match(/allowBuilds:/g) ?? []).length, 1);
});

test("structured merge-into: gradle.properties appends missing keys and removes fragment idempotently", () => {
	const target = tempTarget();
	write(
		target,
		"gradle.properties",
		"org.gradle.jvmargs=-Xmx2g\nqualityKit.minLineCoverage=75\n",
	);

	const first = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);
	assert.ok(!existsSync(join(target, "gradle.quality.properties")));

	const gp1 = read(target, "gradle.properties");
	assert.match(gp1, /^org\.gradle\.jvmargs=-Xmx2g$/m);
	// Existing key is preserved, not duplicated
	assert.match(gp1, /^qualityKit\.minLineCoverage=75$/m);
	assert.equal((gp1.match(/^qualityKit\.minLineCoverage=/gm) ?? []).length, 1);
	// Missing keys are added
	assert.match(gp1, /^kotlin\.compiler\.execution\.strategy=/m);
	assert.match(gp1, /^qualityKit\.variant=/m);
	assert.match(gp1, /^qualityKit\.allWarningsAsErrors=/m);

	const second = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "gradle.properties"), gp1);
	assert.ok(!existsSync(join(target, "gradle.quality.properties")));
});

test("structured merge-into: pyproject.toml appends only missing tool tables idempotently", () => {
	const target = tempTarget();
	write(
		target,
		"pyproject.toml",
		[
			"[project]",
			'name = "demo"',
			"",
			"[tool.ruff]",
			"line-length = 88",
			"",
		].join("\n"),
	);

	const first = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);
	const py1 = read(target, "pyproject.toml");
	// Preserves existing [tool.ruff] without duplicating it
	assert.match(py1, /line-length = 88/);
	assert.equal((py1.match(/^\[tool\.ruff\]$/gm) ?? []).length, 1);
	// Adds missing tables
	assert.match(py1, /^\[tool\.ruff\.lint\]$/m);
	assert.match(py1, /^\[tool\.basedpyright\]$/m);
	assert.match(py1, /^\[tool\.vulture\]$/m);

	const second = runKit("apply", target, "--packs", "python", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "pyproject.toml"), py1);
});

test("Derived Seed: python tach.toml detects src/<pkg>, flat <pkg>, and empty fallback without placeholder", () => {
	// 1. src/<pkg> layout
	const srcRepo = tempTarget();
	write(srcRepo, "src/myapp/__init__.py", "");
	const srcState = desiredState(srcRepo, ["python"]);
	const srcTach = srcState.rootPlacements.find((p) => p.targetRel === "tach.toml");
	assert.ok(srcTach?.content);
	assert.match(srcTach.content, /source_roots = \["src"\]/);
	assert.match(srcTach.content, /path = "myapp"/);
	assert.doesNotMatch(srcTach.content, /REPLACE_WITH/);

	// 2. flat <pkg> layout
	const flatRepo = tempTarget();
	write(flatRepo, "flatpkg/__init__.py", "");
	write(flatRepo, "tests/__init__.py", "");
	const flatState = desiredState(flatRepo, ["python"]);
	const flatTach = flatState.rootPlacements.find((p) => p.targetRel === "tach.toml");
	assert.ok(flatTach?.content);
	assert.match(flatTach.content, /source_roots = \["\."\]/);
	assert.match(flatTach.content, /path = "flatpkg"/);
	assert.doesNotMatch(flatTach.content, /path = "tests"/);
	assert.doesNotMatch(flatTach.content, /REPLACE_WITH/);

	// 3. empty fallback
	const emptyRepo = tempTarget();
	const emptyState = desiredState(emptyRepo, ["python"]);
	const emptyTach = emptyState.rootPlacements.find((p) => p.targetRel === "tach.toml");
	assert.ok(emptyTach?.content);
	assert.match(emptyTach.content, /source_roots = \["\."\]/);
	assert.doesNotMatch(emptyTach.content, /REPLACE_WITH/);
});

test("Derived Seed: js-ts rev-dep.config.json and biome.complexity.json adapt to app/ and pnpm workspaces", () => {
	// 1. app/ single-package repo
	const appRepo = tempTarget();
	write(appRepo, "package.json", JSON.stringify({ name: "app-repo", dependencies: { next: "15" } }));
	write(appRepo, "app/page.tsx", "export default function Page() { return null; }\n");
	const appState = desiredState(appRepo, ["js-ts"]);
	const appBiome = appState.rootPlacements.find((p) => p.targetRel === "biome.complexity.json");
	const appRevDep = appState.rootPlacements.find((p) => p.targetRel === "rev-dep.config.json");
	assert.ok(appBiome?.content);
	assert.ok(appRevDep?.content);
	const biomeJson = JSON.parse(appBiome.content) as { files: { includes: string[] } };
	assert.deepEqual(biomeJson.files.includes, ["app/**"]);
	const revDepJson = JSON.parse(appRevDep.content) as {
		workspaces: { path: string; prodEntryPoints: string[] }[];
	};
	assert.equal(revDepJson.workspaces.length, 1);
	assert.equal(revDepJson.workspaces[0]!.path, ".");
	assert.ok(revDepJson.workspaces[0]!.prodEntryPoints.includes("app/**/*.{ts,tsx}"));

	// 2. monorepo with pnpm-workspace.yaml
	const monoRepo = tempTarget();
	write(monoRepo, "package.json", JSON.stringify({ name: "mono", private: true, devDependencies: { typescript: "5" } }));
	write(monoRepo, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
	write(monoRepo, "packages/api/package.json", JSON.stringify({ name: "@mono/api" }));
	write(monoRepo, "packages/api/src/index.ts", "export const a = 1;\n");
	write(monoRepo, "packages/web/package.json", JSON.stringify({ name: "@mono/web" }));
	write(monoRepo, "packages/web/app/index.tsx", "export const w = 1;\n");

	const monoState = desiredState(monoRepo, ["js-ts"]);
	const monoBiome = JSON.parse(
		monoState.rootPlacements.find((p) => p.targetRel === "biome.complexity.json")!.content!,
	) as { files: { includes: string[] } };
	const monoRevDep = JSON.parse(
		monoState.rootPlacements.find((p) => p.targetRel === "rev-dep.config.json")!.content!,
	) as { workspaces: { path: string; prodEntryPoints: string[] }[] };

	assert.deepEqual(
		monoRevDep.workspaces.map((w) => w.path),
		["packages/api", "packages/web"],
	);
	assert.ok(monoBiome.files.includes.includes("packages/api/src/**"));
	assert.ok(monoBiome.files.includes.includes("packages/web/app/**"));
});

test("Adoption profile: greenfield vs legacy sets complexity, coverage floor, and greenfield tsconfig wiring", () => {
	const greenTarget = tempTarget();
	write(
		greenTarget,
		"package.json",
		JSON.stringify({ name: "green", dependencies: { hono: "4" } }),
	);
	write(
		greenTarget,
		"tsconfig.json",
		'// comment\n{\n  "compilerOptions": {\n    "target": "ES2022"\n  }\n}\n',
	);
	const gRes = runKit("apply", greenTarget, "--packs", "js-ts", "--profile", "greenfield", "--wire");
	assert.equal(gRes.status, 0, gRes.stdout + gRes.stderr);

	const gBiome = JSON.parse(read(greenTarget, "biome.complexity.json")) as {
		linter: { rules: { complexity: { noExcessiveCognitiveComplexity: { options: { maxAllowedComplexity: number } } } } };
	};
	assert.equal(
		gBiome.linter.rules.complexity.noExcessiveCognitiveComplexity.options.maxAllowedComplexity,
		15,
	);
	const gCov = JSON.parse(read(greenTarget, "baselines/coverage.json")) as { floor: number };
	assert.equal(gCov.floor, 80);
	const gTs = JSON.parse(read(greenTarget, "tsconfig.json")) as {
		extends?: string;
		compilerOptions?: { exactOptionalPropertyTypes?: boolean; target?: string };
	};
	assert.equal(gTs.extends, "./tsconfig.base.json");
	assert.equal(gTs.compilerOptions?.exactOptionalPropertyTypes, true);
	assert.equal(gTs.compilerOptions?.target, "ES2022");

	// Legacy (default)
	const legacyTarget = tempTarget();
	write(
		legacyTarget,
		"package.json",
		JSON.stringify({ name: "legacy", dependencies: { hono: "4" } }),
	);
	write(
		legacyTarget,
		"tsconfig.json",
		JSON.stringify({ compilerOptions: { target: "ES2022" } }, null, 2),
	);
	const lRes = runKit("apply", legacyTarget, "--packs", "js-ts", "--wire");
	assert.equal(lRes.status, 0, lRes.stdout + lRes.stderr);

	const lBiome = JSON.parse(read(legacyTarget, "biome.complexity.json")) as {
		linter: { rules: { complexity: { noExcessiveCognitiveComplexity: { options: { maxAllowedComplexity: number } } } } };
	};
	assert.equal(
		lBiome.linter.rules.complexity.noExcessiveCognitiveComplexity.options.maxAllowedComplexity,
		25,
	);
	const lCov = JSON.parse(read(legacyTarget, "baselines/coverage.json")) as { floor: number };
	assert.equal(lCov.floor, 0);
	const lTs = JSON.parse(read(legacyTarget, "tsconfig.json")) as {
		extends?: string;
		compilerOptions?: { exactOptionalPropertyTypes?: boolean };
	};
	assert.equal(lTs.extends, undefined);
	assert.equal(lTs.compilerOptions?.exactOptionalPropertyTypes, undefined);
});

test("Dart stock analysis_options.yaml: apply --wire replaces stock flutter_lints and records hash in one pass", () => {
	const target = tempTarget();
	write(target, "pubspec.yaml", "name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n");
	write(
		target,
		"analysis_options.yaml",
		[
			"# This file configures the analyzer",
			"include: package:flutter_lints/flutter.yaml",
			"",
			"linter:",
			"  rules:",
			"    # avoid_print: false",
			"",
		].join("\n"),
	);

	const res = runKit("apply", target, "--packs", "dart", "--wire");
	assert.equal(res.status, 0, res.stdout + res.stderr);
	const kitFlutter = readFileSync(
		join(kitRoot, "languages/dart/templates/package/flutter/analysis_options.yaml"),
		"utf8",
	);
	assert.equal(read(target, "analysis_options.yaml"), kitFlutter);
	const lock = JSON.parse(read(target, ".quality-kit.lock.json")) as {
		files: Record<string, string>;
	};
	assert.ok(lock.files["analysis_options.yaml"], "analysis_options.yaml hash recorded in lock file");

	// Customized analysis_options.yaml must NOT be overwritten
	const customTarget = tempTarget();
	write(customTarget, "pubspec.yaml", "name: custom\n");
	const customAo = "include: package:lints/recommended.yaml\n\nlinter:\n  rules:\n    - always_declare_return_types\n";
	write(customTarget, "analysis_options.yaml", customAo);
	const res2 = runKit("apply", customTarget, "--packs", "dart", "--wire");
	assert.equal(res2.status, 0, res2.stdout + res2.stderr);
	assert.equal(read(customTarget, "analysis_options.yaml"), customAo);
});

test("Kotlin/Android Gradle codemod: wires .gradle.kts with comments, ignores non-Android modules, passes probes idempotently", () => {
	const target = tempTarget();
	write(
		target,
		"settings.gradle.kts",
		[
			"// pluginManagement { commented out }",
			"pluginManagement {",
			"    repositories {",
			"        google()",
			"    }",
			"}",
			'include(":app", ":pure")',
			"",
		].join("\n"),
	);
	write(
		target,
		"build.gradle.kts",
		[
			"/* plugins { fake } */",
			"// plugins { also fake }",
			"plugins {",
			"    alias(libs.plugins.android.application) apply false",
			"}",
			"",
		].join("\n"),
	);
	write(
		target,
		"app/build.gradle.kts",
		[
			"plugins {",
			"    alias(libs.plugins.android.application)",
			"    alias(libs.plugins.kotlin.compose)",
			"}",
			"",
		].join("\n"),
	);
	write(
		target,
		"pure/build.gradle.kts",
		'plugins {\n    kotlin("jvm")\n}\n',
	);
	write(target, "gradle.properties", "android.useAndroidX=true\n");

	const first = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);

	const settings1 = read(target, "settings.gradle.kts");
	const root1 = read(target, "build.gradle.kts");
	const app1 = read(target, "app/build.gradle.kts");
	const pure1 = read(target, "pure/build.gradle.kts");

	assert.match(settings1, /pluginManagement \{\n    includeBuild\("build-logic\/quality"\)/);
	assert.match(root1, /id\("quality-kit\.root"\)/);
	assert.match(app1, /id\("quality-kit\.android"\)\n\}/);
	assert.doesNotMatch(pure1, /quality-kit\.android/);

	// Idempotence
	const second = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "settings.gradle.kts"), settings1);
	assert.equal(read(target, "build.gradle.kts"), root1);
	assert.equal(read(target, "app/build.gradle.kts"), app1);

	// All Gradle wiring probes pass
	const state = desiredState(target, ["kotlin-android"]);
	const gradleProbes = state.probes.filter((p) => !p.probe.label.includes("hooks"));
	assert.equal(gradleProbes.length, 3);
	for (const { probe } of gradleProbes) {
		assert.deepEqual(probe.check(target), [], probe.label);
	}
});

test("Kotlin/Android Gradle codemod: wires Groovy .gradle and prepends pluginManagement when absent", () => {
	const target = tempTarget();
	write(target, "settings.gradle", "rootProject.name = 'demo'\ninclude ':app'\n");
	write(
		target,
		"build.gradle",
		"plugins {\n    id 'com.android.application' version '8.9.0' apply false\n}\n",
	);
	write(
		target,
		"app/build.gradle",
		"plugins {\n    id 'com.android.application'\n}\n",
	);
	write(target, "gradle.properties", "android.useAndroidX=true\n");

	const first = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(first.status, 0, first.stdout + first.stderr);

	const settings1 = read(target, "settings.gradle");
	const root1 = read(target, "build.gradle");
	const app1 = read(target, "app/build.gradle");

	assert.match(settings1, /^pluginManagement \{[\s\S]*includeBuild[\s\S]*build-logic\/quality/);
	assert.match(root1, /id 'quality-kit\.root'/);
	assert.match(app1, /id 'quality-kit\.android'/);

	// Idempotence
	const second = runKit("apply", target, "--packs", "kotlin-android", "--wire");
	assert.equal(second.status, 0, second.stdout + second.stderr);
	assert.equal(read(target, "settings.gradle"), settings1);
	assert.equal(read(target, "build.gradle"), root1);
	assert.equal(read(target, "app/build.gradle"), app1);

	const state = desiredState(target, ["kotlin-android"]);
	const gradleProbes = state.probes.filter((p) => !p.probe.label.includes("hooks"));
	for (const { probe } of gradleProbes) {
		assert.deepEqual(probe.check(target), [], probe.label);
	}
});

test("./qk adopt: runs apply+wire, audit, and gate and prints structured summary", () => {
	const target = tempTarget();
	write(
		target,
		"package.json",
		JSON.stringify({
			name: "adopt-demo",
			scripts: { test: 'node -e "process.exit(0)"' },
			dependencies: { hono: "^4.0.0" },
		}),
	);
	write(target, "tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2022" } }));
	write(target, "src/index.ts", "export const ok = 1;\n");

	const res = spawnSync(
		join(kitRoot, "qk"),
		[
			"adopt",
			"--target",
			target,
			"--packs",
			"js-ts",
			"--profile",
			"greenfield",
			"--no-install",
			"--no-seed-baselines",
		],
		{ cwd: kitRoot, encoding: "utf8" },
	);
	// Without install/hooks, audit or gate will fail, so status is 1, but adopt must have wired everything and printed summary.
	assert.ok(res.status === 0 || res.status === 1, res.stdout + res.stderr);
	assert.ok(existsSync(join(target, "AGENTS.md")));
	assert.ok(!existsSync(join(target, "AGENTS.quality.md")));
	assert.ok(existsSync(join(target, ".quality-kit.lock.json")));
	const ts = JSON.parse(read(target, "tsconfig.json")) as {
		extends?: string;
		compilerOptions?: { exactOptionalPropertyTypes?: boolean };
	};
	assert.equal(ts.extends, "./tsconfig.base.json");
	assert.equal(ts.compilerOptions?.exactOptionalPropertyTypes, true);
	assert.match(res.stdout, /# quality-kit adopt summary/);
	assert.match(res.stdout, /Audit:/);
	assert.match(res.stdout, /Gate \(fast\):/);
});

test("needsKotlinScreenshots: true when @Preview has no goldens, false once src/test/screenshots/*.png exists", () => {
	const target = tempTarget();
	write(
		target,
		"app/src/main/java/com/example/Greeting.kt",
		"@Preview\n@Composable\nfun GreetingPreview() {}\n",
	);
	assert.equal(needsKotlinScreenshots(target), true);

	write(target, "app/src/test/screenshots/Example.png", "png-bytes");
	assert.equal(needsKotlinScreenshots(target), false);
});

test("seedLegacyBaselines: multi-Host seeding scopes coverage ratchet with --pack and never runs unscoped", () => {
	const target = tempTarget();
	write(target, "tools/quality/run-coverage-ratchet.sh", "#!/usr/bin/env bash\n");
	write(target, "node_modules/.keep", "");

	const recorded: string[][] = [];
	const runCmd = (_cwd: string, argv: readonly string[]) => {
		recorded.push([...argv]);
		return 0;
	};

	seedLegacyBaselines(target, ["python", "dart", "kotlin-android"], {
		runCmd,
		onPath: () => true,
	});
	const covCalls1 = recorded.filter((c) =>
		c[0]?.includes("run-coverage-ratchet.sh"),
	);
	assert.deepEqual(covCalls1, [
		["./tools/quality/run-coverage-ratchet.sh", "--update", "--pack", "python"],
		["./tools/quality/run-coverage-ratchet.sh", "--update", "--pack", "dart"],
		[
			"./tools/quality/run-coverage-ratchet.sh",
			"--update",
			"--pack",
			"kotlin-android",
		],
	]);

	recorded.length = 0;
	seedLegacyBaselines(target, ["js-ts", "python", "dart", "kotlin-android"], {
		runCmd,
		onPath: () => true,
	});
	const covCalls2 = recorded.filter(
		(c) =>
			c[0]?.includes("run-coverage-ratchet.sh") ||
			(c[0] === "pnpm" && c[1] === "lint:coverage"),
	);
	// python is Fragment when js-ts is co-selected, so it has no Host coverage collector.
	assert.deepEqual(covCalls2, [
		["pnpm", "lint:coverage", "--", "--update"],
		["./tools/quality/run-coverage-ratchet.sh", "--update", "--pack", "dart"],
		[
			"./tools/quality/run-coverage-ratchet.sh",
			"--update",
			"--pack",
			"kotlin-android",
		],
	]);
});





