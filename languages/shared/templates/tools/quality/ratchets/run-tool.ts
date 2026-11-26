/**
 * Shared entry scaffolding for Node/TS tool-specific ratchets.
 * Collect findings → compare in-process against committed baseline via compare.ts → optional --update.
 */

import { readFileSync, writeFileSync } from "node:fs";
import {
	type BaselineFile,
	type CompareResult,
	compareFindings,
	type Finding,
	isCiEnv,
	reportFailure,
	rewriteBaseline,
} from "./compare";

export type CollectFindings = () => Finding[] | Promise<Finding[]>;

function parseUpdateFlag(argv: string[]): boolean {
	return argv.includes("--update");
}

export async function runRatchetTool(options: {
	name: string;
	baselinePath: string;
	collect: CollectFindings;
	argv?: string[];
	/** Extra guidance printed after a failed compare (locations, fix command). */
	onFailure?: (result: CompareResult) => void;
}): Promise<void> {
	const update = parseUpdateFlag(options.argv ?? process.argv.slice(2));
	const findings = await options.collect();
	const baseline = JSON.parse(
		readFileSync(options.baselinePath, "utf8"),
	) as BaselineFile;

	if (update) {
		if (isCiEnv()) {
			console.error(
				"Refusing baseline --update under CI=true. Baseline growth is a conscious human act.",
			);
			process.exit(2);
		}
		const next = rewriteBaseline(baseline, findings);
		writeFileSync(
			options.baselinePath,
			`${JSON.stringify(next, null, "\t")}\n`,
			"utf8",
		);
		console.log(
			`Updated baseline ${options.baselinePath} (${next.findings.length} findings).`,
		);
		process.exit(0);
	}

	const result = compareFindings(baseline, findings);
	if (result.ok) {
		console.log(
			`${options.name} ratchet OK (${findings.length} findings match baseline).`,
		);
		process.exit(0);
	}

	console.error(`${options.name} ratchet failed:`);
	reportFailure(result);
	options.onFailure?.(result);
	process.exit(1);
}
