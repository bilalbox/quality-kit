import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sh } from "./run";
import type { HostSmoke } from "./types";

/** First src/<pkg>/ directory from a `uv init` layout. */
function packageDir(target: string): string | null {
	const src = join(target, "src");
	if (!existsSync(src)) return null;
	for (const name of readdirSync(src)) {
		if (existsSync(join(src, name, "__init__.py"))) return name;
	}
	return null;
}

/** uv init greenfield scaffold adopted via `./qk adopt --profile greenfield`. */
export const pythonSmoke: HostSmoke = {
	tools: ["uv", "betterleaks", "osv-scanner", "lefthook", "git"],
	adoptFlags: ["--profile", "greenfield"],
	scaffold(target) {
		const name = basename(target).replace(/[^a-z0-9_]/g, "_");
		const projectName = /^[a-z]/.test(name) ? name : `smoke_${name}`;
		sh(dirname(target), ["uv", "init", "--name", projectName, target]);

		const pkg = packageDir(target);
		if (!pkg) {
			throw new Error("smoke python: expected uv init src/<pkg>/ layout");
		}
		sh(target, ["uv", "add", "--dev", "pytest"]);
		mkdirSync(join(target, "tests"), { recursive: true });
		// Cover the scaffold entrypoint so greenfield coverage floor (80) passes.
		writeFileSync(
			join(target, "tests", "test_smoke.py"),
			[
				`from ${pkg} import main`,
				"",
				"",
				"def test_smoke() -> None:",
				"    main()",
				"",
			].join("\n"),
		);
	},
	gate: [["./tools/quality/gate.sh", "full"]],
};
