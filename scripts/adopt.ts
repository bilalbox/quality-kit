/**
 * End-to-end deterministic adoption pipeline for quality-kit.
 *
 * Usage: ./qk adopt --target <dir> [--packs a,b] [--re-detect] [--python] [--profile greenfield|legacy] [--agent-hooks|--no-agent-hooks] [--force-scripts] [--no-seed-baselines] [--no-install] [--full]
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { kitRoot, readText } from "./kit-fs";
import {
	resolveAgentHooks,
	resolvePacks,
	resolveProfile,
	resolveTarget,
	type PackId,
} from "./lib";
import { effectiveKind } from "./packs/effective-kind";
import { bashGateHostsOf, lefthookHostsOf } from "./packs/local";
import { listFiles, walkFiles } from "./packs/walk";
import { runKitScript } from "./tsx-runner";

function adopterEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	delete env.CI;
	delete env.HUSKY;
	return env;
}

function onPath(bin: string): boolean {
	return (
		spawnSync("sh", ["-c", `command -v "${bin}"`], { stdio: "ignore" }).status === 0
	);
}

function runCmd(
	cwd: string,
	argv: readonly string[],
	env: NodeJS.ProcessEnv = adopterEnv(),
): number {
	const [cmd, ...args] = argv;
	console.log(`$ ${argv.join(" ")}`);
	const res = spawnSync(cmd!, args, { cwd, env, stdio: "inherit" });
	if (res.error) {
		console.error(`${cmd}: ${res.error.message}`);
		return 1;
	}
	return res.status ?? 1;
}

function pinnedVultureVersion(): string {
	try {
		const pins = JSON.parse(readText(join(kitRoot, "pins.json"))) as {
			python?: { vulture?: string };
		};
		return pins.python?.vulture ?? "2.16";
	} catch {
		return "2.16";
	}
}

/** True when a Kotlin/Android Target has `@Preview` composables but no recorded Roborazzi PNGs yet. */
export function needsKotlinScreenshots(target: string): boolean {
	const hasPreview = walkFiles(target, 8, (name, fullPath) => {
		if (!name.endsWith(".kt")) return false;
		if (fullPath.includes("/build-logic/")) return false;
		try {
			return /@Preview\b/.test(readFileSync(fullPath, "utf8"));
		} catch {
			return false;
		}
	});
	if (!hasPreview) return false;
	const goldens = listFiles(
		target,
		8,
		(name) => name.endsWith(".png"),
		(rel) => rel === "build-logic" || rel === "build" || rel === ".gradle",
	).filter((rel) => /(?:^|\/)src\/test\/screenshots\//.test(rel));
	return goldens.length === 0;
}

export type SeedLegacyDeps = {
	runCmd?: (cwd: string, argv: readonly string[]) => number;
	onPath?: (bin: string) => boolean;
};

/** Seed legacy baselines for the selected Packs. */
export function seedLegacyBaselines(
	target: string,
	packs: readonly PackId[],
	deps: SeedLegacyDeps = {},
): void {
	const execCmd = deps.runCmd ?? ((cwd, argv) => runCmd(cwd, argv));
	const hasBin = deps.onPath ?? onPath;
	const hasJsTs = packs.includes("js-ts");
	const hasPythonHost =
		packs.includes("python") && effectiveKind("python", packs) === "host";

	if (existsSync(join(target, "tools/quality/run-file-size-ratchet.sh"))) {
		execCmd(target, ["./tools/quality/run-file-size-ratchet.sh", "--update"]);
	}
	if (hasJsTs && existsSync(join(target, "node_modules")) && hasBin("pnpm")) {
		execCmd(target, ["pnpm", "lint:complexity", "--", "--update"]);
		execCmd(target, ["pnpm", "lint:graph", "--", "--update-snapshot"]);
		execCmd(target, ["pnpm", "lint", "--", "--update"]);
		execCmd(target, ["pnpm", "lint:coverage", "--", "--update"]);
	}
	const hasCoverageRatchet = existsSync(
		join(target, "tools/quality/run-coverage-ratchet.sh"),
	);
	if (hasPythonHost && hasBin("uv")) {
		const deadcodeRc = execCmd(target, [
			"./tools/quality/python/run-deadcode.sh",
		]);
		if (deadcodeRc !== 0) {
			const vVer = pinnedVultureVersion();
			const wl = spawnSync(
				"uvx",
				[`vulture@${vVer}`, ".", "--make-whitelist"],
				{ cwd: target, env: adopterEnv(), encoding: "utf8" },
			);
			if (wl.stdout) {
				writeFileSync(join(target, "vulture_whitelist.py"), wl.stdout);
				console.log("  seeded vulture_whitelist.py");
			}
		}
		if (hasCoverageRatchet) {
			execCmd(target, [
				"./tools/quality/run-coverage-ratchet.sh",
				"--update",
				"--pack",
				"python",
			]);
		}
	}
	if (hasCoverageRatchet) {
		for (const hostPack of ["dart", "kotlin-android"] as const) {
			if (packs.includes(hostPack)) {
				execCmd(target, [
					"./tools/quality/run-coverage-ratchet.sh",
					"--update",
					"--pack",
					hostPack,
				]);
			}
		}
	}
}

function forwardCommonFlags(
	target: string,
	packs: readonly PackId[],
	profile: string,
	agentHooks: boolean,
): string[] {
	return [
		"--target",
		target,
		...(packs.length > 0 ? ["--packs", packs.join(",")] : []),
		"--profile",
		profile,
		agentHooks ? "--agent-hooks" : "--no-agent-hooks",
	];
}

function main(): void {
	const argv = process.argv.slice(2);
	const target = resolveTarget(argv);
	if (!existsSync(target)) {
		console.error(`Target not found: ${target}`);
		process.exit(2);
	}

	const noInstall = argv.includes("--no-install");
	const noSeedBaselines = argv.includes("--no-seed-baselines");
	const fullGate = argv.includes("--full");
	const forceScripts = argv.includes("--force-scripts");

	const packs = resolvePacks(target, argv);
	const profile = resolveProfile(target, argv);
	const agentHooks = resolveAgentHooks(target, argv);

	console.log(`# quality-kit adopt → ${target}`);
	console.log(`Packs: ${packs.length ? packs.join(", ") : "(none)"} · Profile: ${profile}`);
	console.log("");

	// 1. Apply + deterministic --wire + lock file refresh in one pass.
	const applyArgs = [
		...forwardCommonFlags(target, packs, profile, agentHooks),
		"--wire",
		...(forceScripts ? ["--force-scripts"] : []),
	];
	const applyStatus = runKitScript("scripts/apply.ts", applyArgs);
	if (applyStatus !== 0) {
		process.exit(applyStatus);
	}

	const hasJsTs = packs.includes("js-ts");
	const hasPythonHost =
		packs.includes("python") && effectiveKind("python", packs) === "host";
	const hasDart = packs.includes("dart");
	const hasKotlin = packs.includes("kotlin-android");
	const hasLefthook = lefthookHostsOf(packs).length > 0;
	const hasBashGate = bashGateHostsOf(packs).length > 0;

	// 2. Install dependencies / hooks.
	if (!noInstall) {
		console.log("");
		console.log("## install");
		if (hasJsTs && onPath("pnpm")) {
			runCmd(target, ["pnpm", "install"]);
		}
		if (hasLefthook && existsSync(join(target, ".git")) && onPath("lefthook")) {
			runCmd(target, ["lefthook", "install"]);
		}
	}

	// 3. Safe auto-formatters.
	console.log("");
	console.log("## format");
	if (hasJsTs && existsSync(join(target, "node_modules")) && onPath("pnpm")) {
		runCmd(target, ["pnpm", "fix"]);
	}
	if (
		hasPythonHost &&
		existsSync(join(target, "tools/quality/python/run-format.sh")) &&
		onPath("uv")
	) {
		runCmd(target, ["./tools/quality/python/run-format.sh", "--fix"]);
	}
	if (
		hasDart &&
		existsSync(join(target, "tools/quality/dart/run-format.sh")) &&
		onPath("dart")
	) {
		runCmd(target, ["./tools/quality/dart/run-format.sh", "--fix"]);
	}
	if (
		hasKotlin &&
		existsSync(join(target, "tools/quality/kotlin-android/run-format.sh"))
	) {
		runCmd(target, ["./tools/quality/kotlin-android/run-format.sh", "--fix"]);
		if (
			needsKotlinScreenshots(target) &&
			existsSync(join(target, "tools/quality/kotlin-android/screenshots.sh"))
		) {
			runCmd(target, ["./tools/quality/kotlin-android/screenshots.sh", "record"]);
			runCmd(target, ["./tools/quality/kotlin-android/run-format.sh", "--fix"]);
		}
	}

	// 4. Seed baselines when profile === "legacy" (unless --no-seed-baselines).
	if (profile === "legacy" && !noSeedBaselines) {
		console.log("");
		console.log("## seed baselines (legacy)");
		seedLegacyBaselines(target, packs);
	}

	// 5. Audit + gate.
	console.log("");
	console.log("## audit");
	const auditStatus = runKitScript(
		"scripts/audit.ts",
		forwardCommonFlags(target, packs, profile, agentHooks),
	);

	const gateMode = fullGate ? "full" : "fast";
	console.log("");
	console.log(`## gate (${gateMode})`);
	let gateStatus = 0;
	if (hasBashGate) {
		gateStatus = runCmd(target, ["./tools/quality/gate.sh", gateMode]);
	} else if (hasJsTs) {
		gateStatus = runCmd(target, [
			"pnpm",
			fullGate ? "gate" : "gate:fast",
		]);
	}

	console.log("");
	console.log("# quality-kit adopt summary");
	console.log(`  Packs:        ${packs.length ? packs.join(", ") : "(none)"}`);
	console.log(`  Profile:      ${profile}`);
	console.log(`  Audit:        ${auditStatus === 0 ? "pass" : "fail"}`);
	console.log(`  Gate (${gateMode}):  ${gateStatus === 0 ? "pass" : "fail"}`);

	if (auditStatus !== 0 || gateStatus !== 0) {
		console.log("");
		console.log("Remaining issues require manual code/setup fixes above.");
		process.exit(1);
	}
}

const isDirectEntry = (() => {
	const entry = process.argv[1];
	if (!entry || !existsSync(entry)) return false;
	try {
		return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
})();

if (isDirectEntry) {
	main();
}
