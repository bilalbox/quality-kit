import { basename, dirname, join } from "node:path";
import { editJson, sh } from "./run";
import type { HostSmoke } from "./types";

type Pkg = {
	scripts?: Record<string, string>;
};

/** Vite vanilla-ts scaffold adopted via `./qk adopt`. */
export const jsTsSmoke: HostSmoke = {
	tools: ["pnpm", "betterleaks", "osv-scanner", "git"],
	adoptFlags: ["--profile", "legacy"],
	scaffold(target) {
		sh(dirname(target), [
			"pnpm",
			"create",
			"vite@latest",
			basename(target),
			"--template",
			"vanilla-ts",
			"--no-interactive",
		]);
		// Gate coverage step runs `pnpm test` under c8; Vite has none.
		editJson<Pkg>(join(target, "package.json"), (pkg) => {
			pkg.scripts ??= {};
			pkg.scripts.test = 'node -e "process.exit(0)"';
		});
	},
	gate: [["pnpm", "gate"]],
};
