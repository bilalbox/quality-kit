import { existsSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { packTemplatesRoot, readText } from "../kit-fs";
import type { AdoptionProfile } from "../lock-file";
import { deriveTachToml } from "./derived-seeds";
import { effectiveKind } from "./effective-kind";
import { type PlacementKindDecl, placeFiles } from "./placements";
import { postApplySteps } from "./post-apply";
import { sharedPlacements } from "./shared";
import type { ContributeOpts, Contribution, Pack, PackId } from "./types";
import { PYTHON_HELPER_DIRS, walkFiles } from "./walk";
import { hooksInstalledProbe, LEFTHOOK } from "./wiring";

/** Always placed (Host and Fragment). */
const COMMON_FILES: Record<string, PlacementKindDecl> = {
	"pyproject.toml": {
		dest: "pyproject.toml",
		markers: ["[tool.ruff]", "[tool.basedpyright]", "[tool.vulture]"],
	},
	"tach.toml": "seed",
	"vulture_whitelist.py": "seed",
};

/** Host-only scripts / CI / hooks inputs (namespaced under tools/quality/python/). */
const HOST_FILES: Record<string, PlacementKindDecl> = {
	".betterleaks.d/python.toml": "owned",
	".github/actions/setup-uv/action.yml": "owned",
	".github/actions/python-quality-gate/action.yml": "owned",
	"tools/quality/python/gate.sh": "owned",
	"tools/quality/python/run-format.sh": "owned",
	"tools/quality/python/run-lint.sh": "owned",
	"tools/quality/python/run-types.sh": "owned",
	"tools/quality/python/run-boundaries.sh": "owned",
	"tools/quality/python/run-deadcode.sh": "owned",
	"tools/quality/python/run-test.sh": "owned",
	"tools/quality/python/collect-coverage.sh": "owned",
};

/** True when a path segment is a known helper-script directory. */
function underPythonHelperDir(target: string, filePath: string): boolean {
	const rel = relative(target, dirname(filePath));
	if (!rel || rel === ".") return false;
	return rel.split(sep).some((seg) => PYTHON_HELPER_DIRS.has(seg));
}

/**
 * Product Python signal: root pyproject, or `.py` outside helper dirs.
 * Incidental Flutter/repo scripts under tool|tools|scripts|bin are ignored.
 */
export function detectPythonProduct(target: string): boolean {
	if (existsSync(join(target, "pyproject.toml"))) return true;
	return walkFiles(target, 4, (name, path) => {
		if (!name.endsWith(".py")) return false;
		if (basename(path) === "vulture_whitelist.py") return false;
		return !underPythonHelperDir(target, path);
	});
}

function commonPlacements(target: string) {
	const tachContent = deriveTachToml(target);
	return placeFiles("python", COMMON_FILES).map((p) =>
		p.targetRel === "tach.toml" ? { ...p, content: tachContent } : p,
	);
}

function fragmentContribution(target: string): Contribution {
	const scripts = JSON.parse(
		readText(join(packTemplatesRoot("python"), "package.scripts.json")),
	) as Record<string, string>;

	return {
		rootPlacements: commonPlacements(target),
		packagePlacements: [],
		packageJson: {
			scripts,
			gateFragments: ["lint:py"],
		},
		nextSteps: postApplySteps("python"),
		probes: [],
	};
}

function hostContribution(
	target: string,
	profile: AdoptionProfile = "legacy",
): Contribution {
	return {
		rootPlacements: [
			...commonPlacements(target),
			...placeFiles("python", HOST_FILES),
			...sharedPlacements("python", profile),
		],
		packagePlacements: [],
		nextSteps: postApplySteps("python"),
		probes: [hooksInstalledProbe(LEFTHOOK)],
	};
}

export const pythonPack: Pack = {
	id: "python",
	kind: "host",
	detect(target: string): boolean {
		return detectPythonProduct(target);
	},
	contribute(
		target: string,
		selected: readonly PackId[],
		opts?: ContributeOpts,
	): Contribution {
		return effectiveKind("python", selected) === "fragment"
			? fragmentContribution(target)
			: hostContribution(target, opts?.profile);
	},
};
