import { join } from "node:path";
import { readText, sharedTemplatesRoot } from "../kit-fs";
import type { AdoptionProfile } from "../lock-file";
import { type PlacementKindDecl, placeFiles } from "./placements";
import type { PackId, Placement } from "./types";

/** languages/shared/templates/, composed into every Host Pack. */
const SHARED_FILES: Record<string, PlacementKindDecl> = {
	".betterleaks.toml": "owned",
	".betterleaksignore": "seed",
	".github/actions/setup-betterleaks/action.yml": "owned",
	".github/actions/check-baseline-growth/action.yml": "owned",
	".github/actions/setup-osv-scanner/action.yml": "owned",
	"osv-scanner.toml": "seed",
	"baselines/coverage.json": "seed",
	"baselines/file-size.json": "seed",
	"tools/quality/install-betterleaks.sh": "owned",
	"tools/quality/install-osv-scanner.sh": "owned",
	"tools/quality/gate-lib.sh": "owned",
	"tools/quality/run-secret-scan.sh": "owned",
	"tools/quality/check-baseline-growth.sh": "owned",
	"tools/quality/run-vuln-scan.sh": "owned",
	"tools/quality/run-coverage-ratchet.sh": "owned",
	"tools/quality/run-file-size-ratchet.sh": "owned",
	"tools/quality/ratchets/compare.py": "owned",
	"tools/quality/ratchets/compare.ts": "owned",
	"tools/quality/ratchets/run-tool.ts": "owned",
};

/** The shared layer as Placements contributed by `host`. */
export function sharedPlacements(
	host: PackId,
	profile: AdoptionProfile = "legacy",
): Placement[] {
	const coverageSeed = JSON.parse(
		readText(join(sharedTemplatesRoot, "baselines/coverage.json")),
	) as { version: number; worseWhen: string; floor: number; findings: unknown[] };
	coverageSeed.floor = profile === "greenfield" ? 80 : 0;
	const coverageContent = `${JSON.stringify(coverageSeed, null, "\t")}\n`;

	return placeFiles(host, SHARED_FILES).map((p) =>
		p.targetRel === "baselines/coverage.json"
			? { ...p, shared: true, content: coverageContent }
			: { ...p, shared: true },
	);
}

/** Where a Placement (or its finding) comes from, for apply/audit output. */
export function sourceLabel(p: { pack: PackId; shared?: true }): string {
	return p.shared ? "shared" : p.pack;
}
