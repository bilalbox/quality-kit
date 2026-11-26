/**
 * Sync pinned tool versions and SHA-256 digests from pins.json into all
 * tracked templates, installers, and docs.
 *
 * Usage: ./qk pins-sync [--root /path/to/kit]
 */

import { resolve } from "node:path";
import { kitRoot } from "./kit-fs";
import { pinDrift, syncPins } from "./pins";

function main(): void {
	const argv = process.argv.slice(2);
	const rootIdx = argv.indexOf("--root");
	const root =
		rootIdx !== -1 && argv[rootIdx + 1] ? resolve(argv[rootIdx + 1]!) : kitRoot;

	const { updated } = syncPins(root);
	if (updated.length === 0) {
		console.log("pins: already in sync.");
	} else {
		console.log(`pins: updated ${updated.length} file(s):`);
		for (const file of updated) console.log(`  - ${file}`);
	}

	const drift = pinDrift(root);
	if (drift.length > 0) {
		console.error("pins: remaining drift after sync:");
		for (const d of drift) console.error(`  ${d.file}: ${d.detail}`);
		process.exit(1);
	}
}

main();
