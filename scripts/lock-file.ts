import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	contentHash,
	kitRoot,
	placementContent,
	readText,
} from "./kit-fs";
import { PACK_IDS, type PackId, type Placement } from "./packs";

/** Target-root file recording what apply last wrote (see REFERENCE.md "Lock file"). */
export const LOCK_FILE = ".quality-kit.lock.json";

export type AdoptionProfile = "greenfield" | "legacy";

export const ADOPTION_PROFILES: readonly AdoptionProfile[] = [
	"greenfield",
	"legacy",
];

export type LockMetadata = {
	packs?: readonly PackId[];
	profile?: AdoptionProfile;
	agentHooks?: boolean;
};

export type LockFile = {
	version: 1;
	/** Kit `git rev-parse HEAD` at the most recent apply; null outside a git checkout. */
	kitRevision: string | null;
	/** Selected Packs at the most recent apply/upgrade; omitted in older v1 lock files. */
	packs?: PackId[];
	/** Adoption profile at the most recent apply/upgrade; omitted in older v1 lock files. */
	profile?: AdoptionProfile;
	/** Whether Agent hooks were enabled at the most recent apply/upgrade; omitted in older v1 lock files. */
	agentHooks?: boolean;
	/** Owned Placement targetRel → contentHash of the content the kit last wrote there. */
	files: Record<string, string>;
};

export type LockRead =
	| { state: "present"; lock: LockFile }
	| { state: "missing" }
	| { state: "invalid"; detail: string };

function isPackId(value: unknown): value is PackId {
	return typeof value === "string" && (PACK_IDS as readonly string[]).includes(value);
}

function isAdoptionProfile(value: unknown): value is AdoptionProfile {
	return (
		typeof value === "string" &&
		(ADOPTION_PROFILES as readonly string[]).includes(value)
	);
}

export function readLock(target: string): LockRead {
	const path = join(target, LOCK_FILE);
	if (!existsSync(path)) return { state: "missing" };
	try {
		const raw = JSON.parse(readText(path)) as Record<string, unknown>;
		if (
			typeof raw !== "object" ||
			raw === null ||
			raw.version !== 1 ||
			typeof raw.files !== "object" ||
			!raw.files ||
			Array.isArray(raw.files)
		) {
			return { state: "invalid", detail: "unsupported version or no files" };
		}
		const lock: LockFile = {
			version: 1,
			kitRevision: typeof raw.kitRevision === "string" ? raw.kitRevision : null,
			files: raw.files as Record<string, string>,
		};
		if (raw.packs !== undefined) {
			if (!Array.isArray(raw.packs) || !raw.packs.every(isPackId)) {
				return {
					state: "invalid",
					detail: `invalid packs: expected array of valid PackIds (${PACK_IDS.join(", ")})`,
				};
			}
			lock.packs = [...raw.packs];
		}
		if (raw.profile !== undefined) {
			if (!isAdoptionProfile(raw.profile)) {
				return {
					state: "invalid",
					detail: `invalid profile: expected ${ADOPTION_PROFILES.join(" or ")}`,
				};
			}
			lock.profile = raw.profile;
		}
		if (raw.agentHooks !== undefined) {
			if (typeof raw.agentHooks !== "boolean") {
				return {
					state: "invalid",
					detail: "invalid agentHooks: expected boolean",
				};
			}
			lock.agentHooks = raw.agentHooks;
		}
		return { state: "present", lock };
	} catch (err) {
		return { state: "invalid", detail: (err as Error).message };
	}
}

export function kitRevision(): string | null {
	const res = spawnSync("git", ["rev-parse", "HEAD"], {
		cwd: kitRoot,
		encoding: "utf8",
	});
	return res.status === 0 ? res.stdout.trim() : null;
}

function formatLock(lock: LockFile): string {
	const lines: string[] = [
		"{",
		`\t"version": ${lock.version},`,
		`\t"kitRevision": ${JSON.stringify(lock.kitRevision)},`,
	];
	if (lock.packs !== undefined) {
		lines.push(
			`\t"packs": [${lock.packs.map((p) => JSON.stringify(p)).join(", ")}],`,
		);
	}
	if (lock.profile !== undefined) {
		lines.push(`\t"profile": ${JSON.stringify(lock.profile)},`);
	}
	if (lock.agentHooks !== undefined) {
		lines.push(`\t"agentHooks": ${JSON.stringify(lock.agentHooks)},`);
	}
	const entries = Object.entries(lock.files);
	if (entries.length === 0) {
		lines.push('\t"files": {}');
	} else {
		lines.push('\t"files": {');
		entries.forEach(([k, v], i) => {
			const comma = i < entries.length - 1 ? "," : "";
			lines.push(`\t\t${JSON.stringify(k)}: ${JSON.stringify(v)}${comma}`);
		});
		lines.push("\t}");
	}
	lines.push("}");
	return `${lines.join("\n")}\n`;
}

/**
 * Rewrite the lock after apply: each owned Placement whose Target copy equals its
 * template gets that hash; others keep their previous entry (or stay unrecorded).
 */
export function recordOwned(
	target: string,
	placements: readonly Placement[],
	meta?: LockMetadata,
): LockFile {
	const previous = readLock(target);
	const files =
		previous.state === "present" ? { ...previous.lock.files } : {};
	for (const p of placements) {
		if (p.kind !== "owned") continue;
		const targetPath = join(target, p.targetRel);
		const desired = placementContent(p);
		if (!existsSync(targetPath) || desired === null) continue;
		const written = contentHash(readText(targetPath));
		if (written === contentHash(desired)) {
			files[p.targetRel] = written;
		}
	}
	const sorted = Object.fromEntries(
		Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
	);
	const packs = meta?.packs
		? [...meta.packs]
		: previous.state === "present"
			? previous.lock.packs
			: undefined;
	const profile =
		meta?.profile ??
		(previous.state === "present" ? previous.lock.profile : undefined);
	const agentHooks =
		meta?.agentHooks ??
		(previous.state === "present" ? previous.lock.agentHooks : undefined);

	const lock: LockFile = {
		version: 1,
		kitRevision: kitRevision(),
		...(packs !== undefined ? { packs } : {}),
		...(profile !== undefined ? { profile } : {}),
		...(agentHooks !== undefined ? { agentHooks } : {}),
		files: sorted,
	};
	writeFileSync(join(target, LOCK_FILE), formatLock(lock));
	return lock;
}
