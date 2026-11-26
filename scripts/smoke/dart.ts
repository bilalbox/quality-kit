import { basename, dirname } from "node:path";
import { sh } from "./run";
import type { HostSmoke } from "./types";

/** flutter create greenfield scaffold adopted via `./qk adopt --profile greenfield`. */
export const dartSmoke: HostSmoke = {
	tools: ["flutter", "dart", "betterleaks", "osv-scanner", "lefthook", "git"],
	adoptFlags: ["--profile", "greenfield"],
	scaffold(target) {
		const name = basename(target).replace(/[^a-z0-9_]/g, "_");
		const projectName = /^[a-z]/.test(name) ? name : `smoke_${name}`;
		sh(dirname(target), [
			"flutter",
			"create",
			"--project-name",
			projectName,
			"--org",
			"dev.qualitykit",
			"--platforms",
			"android,ios,web",
			target,
		]);
	},
	gate: [["./tools/quality/gate.sh", "full"]],
};
