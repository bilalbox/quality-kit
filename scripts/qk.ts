/**
 * Single CLI entrypoint for quality-kit.
 *
 * Avoids `pnpm audit` / `pnpm upgrade` builtin shadowing and `--` forwarding.
 *
 * Usage: ./qk <subcommand> [flags...]
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { kitRoot } from "./kit-fs";

const COMMANDS: Record<string, { script: string; summary: string }> = {
	audit: {
		script: "scripts/audit.ts",
		summary: "Read-only conformance + drift report against Desired state",
	},
	apply: {
		script: "scripts/apply.ts",
		summary: "Copy missing Placements and merge package.json into Target",
	},
	upgrade: {
		script: "scripts/upgrade.ts",
		summary: "Update stale owned Placements in Target",
	},
	smoke: {
		script: "scripts/smoke.ts",
		summary: "Run per-Pack adoption smoke test",
	},
	"lint-templates": {
		script: "scripts/lint-templates.ts",
		summary: "Run shellcheck + actionlint across templates",
	},
	"pins-sync": {
		script: "scripts/pins-sync.ts",
		summary: "Sync pinned tool versions from pins.json into templates and docs",
	},
};

function usageText(): string {
	const lines = [
		"Usage: ./qk <subcommand> [flags...]",
		"",
		"Subcommands:",
		...Object.entries(COMMANDS).map(
			([name, { summary }]) => `  ${name.padEnd(16)} ${summary}`,
		),
		`  ${"adopt".padEnd(16)} (reserved for #34 — use "./qk apply" for now)`,
	];
	return lines.join("\n");
}

function main(): void {
	const raw = process.argv.slice(2);
	const args = raw[0] === "--" ? raw.slice(1) : raw;
	const [subcommand, ...rest] = args;

	if (!subcommand || subcommand === "-h" || subcommand === "--help") {
		const isHelp = subcommand === "-h" || subcommand === "--help";
		if (isHelp) {
			console.log(usageText());
			process.exit(0);
		}
		console.error(usageText());
		process.exit(2);
	}

	if (subcommand === "adopt") {
		console.error(
			'Subcommand "adopt" is reserved (not yet implemented); use "./qk apply" for now.',
		);
		process.exit(2);
	}

	const entry = COMMANDS[subcommand];
	if (!entry) {
		console.error(`Unknown subcommand: ${subcommand}\n\n${usageText()}`);
		process.exit(2);
	}

	const scriptPath = join(kitRoot, entry.script);
	const localTsx = join(kitRoot, "node_modules", ".bin", "tsx");
	const forwarded = rest[0] === "--" ? rest.slice(1) : rest;
	const res = existsSync(localTsx)
		? spawnSync(localTsx, [scriptPath, ...forwarded], { stdio: "inherit" })
		: spawnSync("pnpm", ["--dir", kitRoot, "exec", "tsx", scriptPath, ...forwarded], {
				stdio: "inherit",
			});

	if (res.error) {
		console.error(res.error.message);
		process.exit(2);
	}
	process.exit(res.status ?? 1);
}

main();
