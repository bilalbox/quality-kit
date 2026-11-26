import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { kitRoot } from "./kit-fs";

/** Run a kit TypeScript script via local `tsx` (or `pnpm exec tsx` fallback). */
export function runKitScript(
	scriptRel: string,
	args: readonly string[],
): number {
	const scriptPath = join(kitRoot, scriptRel);
	const localTsx = join(kitRoot, "node_modules", ".bin", "tsx");
	const res = existsSync(localTsx)
		? spawnSync(localTsx, [scriptPath, ...args], { stdio: "inherit" })
		: spawnSync("pnpm", ["--dir", kitRoot, "exec", "tsx", scriptPath, ...args], {
				stdio: "inherit",
			});
	if (res.error) {
		console.error(res.error.message);
		return 2;
	}
	return res.status ?? 1;
}
