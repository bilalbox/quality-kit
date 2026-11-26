/**
 * Shared CLI plumbing for apply/audit adapters.
 * Pack adapters: ./packs · Desired state: ./desired-state · FS helpers: ./kit-fs
 */

export {
	copyIfMissing,
	ensureDir,
	kitRoot,
	languagesRoot,
	normalize,
	packTemplatesRoot,
	placementContent,
	readText,
	relToKit,
	sharedTemplatesRoot,
	templatePath,
} from "./kit-fs";

export {
	detectPacks,
	PACK_IDS,
	PACKS,
	resolveDartRoots,
	sourceLabel,
	type Pack,
	type PackId,
	type PackKind,
	type Placement,
	type PlacementKind,
} from "./packs";

export {
	desiredState,
	diffAgainst,
	isFileGap,
	missingMarkers,
	type DesiredState,
	type DesiredStateOpts,
	type DiffReport,
	type FileFinding,
	type FileStatus,
	type PlacementCollision,
	type WiringFinding,
} from "./desired-state";

import type { DesiredState } from "./desired-state";
import {
	ADOPTION_PROFILES,
	readLock,
	type AdoptionProfile,
} from "./lock-file";
import { detectPacks, PACK_IDS, type PackId } from "./packs";

export { ADOPTION_PROFILES, type AdoptionProfile } from "./lock-file";

/** Exit 2 listing every colliding path when selected Packs overlap. */
export function refuseCollisions(state: DesiredState): void {
	if (state.collisions.length === 0) return;
	console.error(
		"Refusing: selected Packs place the same Target paths with different content:",
	);
	for (const c of state.collisions) {
		console.error(`  ${c.targetRel}  (${c.packs.join(", ")})`);
	}
	console.error(
		"Combining these Host Packs in one Target is not supported yet; select one Host Pack with --packs.",
	);
	process.exit(2);
}

export function resolveTarget(argv: string[]): string {
	const idx = argv.indexOf("--target");
	if (idx !== -1 && argv[idx + 1]) return argv[idx + 1]!;
	const positional = argv.find(
		(a, i) =>
			!a.startsWith("-") &&
			argv[i - 1] !== "--target" &&
			argv[i - 1] !== "--packs" &&
			argv[i - 1] !== "--profile",
	);
	if (positional) return positional;
	return process.cwd();
}

/**
 * Parse --packs, --re-detect, and --python from argv.
 * Precedence: explicit --packs → persisted lock.packs (unless --re-detect) → detectPacks(target).
 */
export function resolvePacks(target: string, argv: string[]): PackId[] {
	const packsIdx = argv.indexOf("--packs");
	let packs: PackId[];
	if (packsIdx !== -1 && argv[packsIdx + 1]) {
		const raw = argv[packsIdx + 1]!.split(",").map((s) => s.trim());
		packs = [];
		for (const id of raw) {
			if (!(PACK_IDS as readonly string[]).includes(id)) {
				console.error(
					`Unknown pack "${id}". Valid: ${PACK_IDS.join(", ")}`,
				);
				process.exit(2);
			}
			if (!packs.includes(id as PackId)) packs.push(id as PackId);
		}
	} else {
		const lock = argv.includes("--re-detect") ? null : readLock(target);
		if (
			lock?.state === "present" &&
			lock.lock.packs &&
			lock.lock.packs.length > 0
		) {
			packs = [...lock.lock.packs];
		} else {
			packs = detectPacks(target);
		}
	}
	if (argv.includes("--python") && !packs.includes("python")) {
		packs.push("python");
	}
	return packs;
}

/**
 * Parse --profile greenfield|legacy from argv.
 * Precedence: explicit --profile → persisted lock.profile → "legacy" default.
 */
export function resolveProfile(
	target: string,
	argv: string[],
): AdoptionProfile {
	const idx = argv.indexOf("--profile");
	if (idx !== -1) {
		const value = argv[idx + 1];
		if (!value || !(ADOPTION_PROFILES as readonly string[]).includes(value)) {
			console.error(
				`Unknown profile "${value ?? ""}". Valid: ${ADOPTION_PROFILES.join(", ")}`,
			);
			process.exit(2);
		}
		return value as AdoptionProfile;
	}
	const lock = readLock(target);
	if (lock.state === "present" && lock.lock.profile) {
		return lock.lock.profile;
	}
	return "legacy";
}

const DEFAULT_AGENT_HOOKS = false;

/**
 * Resolve Agent hooks state.
 * Precedence: explicit --agent-hooks / --no-agent-hooks (mutually exclusive) →
 * persisted lock.agentHooks → legacy fallback (`.claude/settings.json` in lock.files) →
 * DEFAULT_AGENT_HOOKS.
 */
export function resolveAgentHooks(target: string, argv: string[]): boolean {
	const enable = argv.includes("--agent-hooks");
	const disable = argv.includes("--no-agent-hooks");
	if (enable && disable) {
		console.error("Cannot pass both --agent-hooks and --no-agent-hooks.");
		process.exit(2);
	}
	if (enable) return true;
	if (disable) return false;
	const lock = readLock(target);
	if (lock.state === "present") {
		if (lock.lock.agentHooks !== undefined) return lock.lock.agentHooks;
		return Object.hasOwn(lock.lock.files, ".claude/settings.json");
	}
	return DEFAULT_AGENT_HOOKS;
}
