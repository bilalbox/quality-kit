/**
 * Deterministic wiring mergers and codemods for `apply --wire`, `adopt`, and `upgrade`.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DesiredState } from "./desired-state";
import { normalize, placementContent } from "./kit-fs";
import type { AdoptionProfile } from "./lock-file";
import {
	AGENTS_FENCE_END,
	AGENTS_FENCE_START,
	wrapAgentsFence,
} from "./packs/compose-agents";
import {
	MAKEFILE_INCLUDE_LINE,
	THIN_MAKEFILE,
} from "./packs/compose-makefile";
import {
	ANDROID_MODULE,
	appliesPlugin,
	gradleBuild,
	INCLUDES_QUALITY_BUILD,
	moduleBuilds,
} from "./packs/kotlin-android";

export type WireAction = {
	path: string;
	action: "created" | "updated" | "appended" | "replaced" | "wired" | "unchanged";
};

export type WireTargetOpts = {
	profile?: AdoptionProfile;
};

function desiredAgentsBlock(state: DesiredState): string | null {
	const p = state.rootPlacements.find(
		(x) => x.targetRel === "AGENTS.quality.md",
	);
	if (!p) return null;
	const raw = placementContent(p);
	if (raw === null) return null;
	const norm = normalize(raw);
	return norm.includes(AGENTS_FENCE_START) && norm.includes(AGENTS_FENCE_END)
		? norm
		: wrapAgentsFence(norm);
}

/**
 * Replace only the fenced block inside `existing` when both start and end fences exist.
 * Returns null if fences are absent or malformed.
 */
function replaceFencedBlock(existing: string, fencedBlock: string): string | null {
	const norm = normalize(existing);
	const startIdx = norm.indexOf(AGENTS_FENCE_START);
	if (startIdx === -1) return null;
	const endIdx = norm.indexOf(AGENTS_FENCE_END, startIdx + AGENTS_FENCE_START.length);
	if (endIdx === -1) return null;

	const afterEnd = endIdx + AGENTS_FENCE_END.length;
	const tail = norm[afterEnd] === "\n" ? norm.slice(afterEnd + 1) : norm.slice(afterEnd);
	const head = norm.slice(0, startIdx);
	const block = fencedBlock.endsWith("\n") ? fencedBlock : `${fencedBlock}\n`;
	return `${head}${block}${tail}`;
}

/**
 * Deterministically merge or update `AGENTS.md` with the fenced quality-kit block,
 * removing any leftover `AGENTS.quality.md` Placement.
 */
export function wireAgentsMd(
	target: string,
	state: DesiredState,
): WireAction | null {
	const desired = desiredAgentsBlock(state);
	if (!desired) return null;

	const agentsPath = join(target, "AGENTS.md");
	const placementPath = join(target, "AGENTS.quality.md");
	const removePlacement = () => {
		if (existsSync(placementPath)) rmSync(placementPath, { force: true });
	};

	if (!existsSync(agentsPath)) {
		writeFileSync(agentsPath, `# AGENTS.md\n\n${desired}`);
		removePlacement();
		return { path: "AGENTS.md", action: "created" };
	}

	const current = normalize(readFileSync(agentsPath, "utf8"));
	const replaced = replaceFencedBlock(current, desired);
	if (replaced !== null) {
		removePlacement();
		if (replaced === current) {
			return { path: "AGENTS.md", action: "unchanged" };
		}
		writeFileSync(agentsPath, replaced);
		return { path: "AGENTS.md", action: "updated" };
	}

	// No fences present: if DoD marker is already there, leave Target-authored AGENTS.md alone.
	if (
		current
			.split("\n")
			.some((l) => l.trimStart().startsWith("## Definition of Done (Mandatory Gate)"))
	) {
		removePlacement();
		return { path: "AGENTS.md", action: "unchanged" };
	}

	const sep = current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
	writeFileSync(agentsPath, `${current}${sep}${desired}`);
	removePlacement();
	return { path: "AGENTS.md", action: "appended" };
}

/**
 * For `upgrade`: if `AGENTS.md` has `<!-- quality-kit:start -->` … `<!-- quality-kit:end -->`
 * and differs from the latest composed block, update it in place (respecting `dryRun`).
 */
export function upgradeFencedAgentsMd(
	target: string,
	state: DesiredState,
	dryRun: boolean,
): "updated" | "would update" | "unchanged" | "none" {
	const desired = desiredAgentsBlock(state);
	if (!desired) return "none";
	const agentsPath = join(target, "AGENTS.md");
	if (!existsSync(agentsPath)) return "none";

	const current = normalize(readFileSync(agentsPath, "utf8"));
	const replaced = replaceFencedBlock(current, desired);
	if (replaced === null) return "none";
	if (replaced === current) return "unchanged";
	if (!dryRun) {
		writeFileSync(agentsPath, replaced);
	}
	return dryRun ? "would update" : "updated";
}

export function wireMakefile(
	target: string,
	state: DesiredState,
): WireAction | null {
	const hasMakefile = state.rootPlacements.some(
		(p) => p.targetRel === "Makefile" && p.kind === "merge-into",
	);
	if (!hasMakefile) return null;

	const mkPath = join(target, "Makefile");
	if (!existsSync(mkPath)) {
		writeFileSync(mkPath, THIN_MAKEFILE);
		return { path: "Makefile", action: "created" };
	}

	const current = normalize(readFileSync(mkPath, "utf8"));
	const hasInclude = current
		.split("\n")
		.some((l) => l.trimStart().startsWith(MAKEFILE_INCLUDE_LINE));
	if (hasInclude) return { path: "Makefile", action: "unchanged" };

	const sep = current.endsWith("\n") ? "\n" : "\n\n";
	writeFileSync(mkPath, `${current}${sep}${MAKEFILE_INCLUDE_LINE}\n`);
	return { path: "Makefile", action: "appended" };
}

export function wireNpmrc(
	target: string,
	state: DesiredState,
): WireAction | null {
	const placement = state.rootPlacements.find(
		(p) => p.targetRel === ".npmrc" && p.kind === "merge-into",
	);
	if (!placement) return null;

	const npmrcPath = join(target, ".npmrc");
	if (!existsSync(npmrcPath)) {
		const content = placementContent(placement) ?? "engine-strict=true\n";
		writeFileSync(npmrcPath, normalize(content));
		return { path: ".npmrc", action: "created" };
	}

	const current = normalize(readFileSync(npmrcPath, "utf8"));
	const hasLine = current
		.split("\n")
		.some((l) => l.trimStart().startsWith("engine-strict=true"));
	if (hasLine) return { path: ".npmrc", action: "unchanged" };

	const sep = current.endsWith("\n") || current.length === 0 ? "" : "\n";
	writeFileSync(npmrcPath, `${current}${sep}engine-strict=true\n`);
	return { path: ".npmrc", action: "appended" };
}

export function wirePnpmWorkspace(
	target: string,
	state: DesiredState,
): WireAction | null {
	const placement = state.rootPlacements.find(
		(p) => p.targetRel === "pnpm-workspace.yaml" && p.kind === "merge-into",
	);
	if (!placement) return null;

	const wsPath = join(target, "pnpm-workspace.yaml");
	if (!existsSync(wsPath)) {
		const content =
			placementContent(placement) ?? "allowBuilds:\n  esbuild: true\n";
		writeFileSync(wsPath, normalize(content));
		return { path: "pnpm-workspace.yaml", action: "created" };
	}

	const current = normalize(readFileSync(wsPath, "utf8"));
	const lines = current.split("\n");
	if (lines.some((l) => l.trimStart().startsWith("esbuild: true"))) {
		return { path: "pnpm-workspace.yaml", action: "unchanged" };
	}

	const allowIdx = lines.findIndex((l) => /^allowBuilds\s*:/.test(l));
	if (allowIdx !== -1) {
		// Find the end of the allowBuilds indented block.
		let insertAt = allowIdx + 1;
		while (
			insertAt < lines.length &&
			(/^[ \t]+/.test(lines[insertAt]!) || lines[insertAt]!.trim() === "")
		) {
			if (lines[insertAt]!.trim() === "") break;
			insertAt++;
		}
		lines.splice(insertAt, 0, "  esbuild: true");
		const out = lines.join("\n");
		writeFileSync(wsPath, out.endsWith("\n") ? out : `${out}\n`);
		return { path: "pnpm-workspace.yaml", action: "updated" };
	}

	const sep = current.endsWith("\n") || current.length === 0 ? "" : "\n";
	writeFileSync(wsPath, `${current}${sep}allowBuilds:\n  esbuild: true\n`);
	return { path: "pnpm-workspace.yaml", action: "appended" };
}

export function wireGradleProperties(
	target: string,
	state: DesiredState,
): WireAction | null {
	const placement = state.rootPlacements.find(
		(p) => p.targetRel === "gradle.quality.properties" && p.kind === "merge-into",
	);
	if (!placement) return null;

	const destPath = join(target, "gradle.properties");
	const placementPath = join(target, "gradle.quality.properties");
	const templateText = existsSync(placementPath)
		? normalize(readFileSync(placementPath, "utf8"))
		: normalize(placementContent(placement) ?? "");
	const removePlacement = () => {
		if (existsSync(placementPath)) rmSync(placementPath, { force: true });
	};

	if (!existsSync(destPath)) {
		writeFileSync(destPath, templateText);
		removePlacement();
		return { path: "gradle.properties", action: "created" };
	}

	const current = normalize(readFileSync(destPath, "utf8"));
	const existingKeys = new Set<string>();
	for (const line of current.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
		const eq = trimmed.indexOf("=");
		if (eq !== -1) existingKeys.add(trimmed.slice(0, eq).trim());
	}

	const missingLines: string[] = [];
	for (const line of templateText.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
		const eq = trimmed.indexOf("=");
		if (eq === -1) continue;
		const key = trimmed.slice(0, eq).trim();
		if (!existingKeys.has(key)) {
			missingLines.push(trimmed);
			existingKeys.add(key);
		}
	}

	removePlacement();
	if (missingLines.length === 0) {
		return { path: "gradle.properties", action: "unchanged" };
	}

	const sep = current.endsWith("\n") ? "\n" : "\n\n";
	writeFileSync(destPath, `${current}${sep}${missingLines.join("\n")}\n`);
	return { path: "gradle.properties", action: "appended" };
}

/** Split a TOML file into `[table.header]` sections. */
function parseTomlTables(text: string): { header: string; block: string }[] {
	const lines = normalize(text).split("\n");
	const tables: { header: string; lines: string[] }[] = [];
	let cur: { header: string; lines: string[] } | null = null;
	for (const line of lines) {
		const match = /^\s*(\[[^\]]+\])\s*(?:#.*)?$/.exec(line);
		if (match) {
			cur = { header: match[1]!, lines: [line] };
			tables.push(cur);
		} else if (cur) {
			cur.lines.push(line);
		}
	}
	return tables.map((t) => ({
		header: t.header,
		block: t.lines.join("\n").trimEnd(),
	}));
}

export function wirePyprojectToml(
	target: string,
	state: DesiredState,
): WireAction | null {
	const placement = state.rootPlacements.find(
		(p) => p.targetRel === "pyproject.toml" && p.kind === "merge-into",
	);
	if (!placement) return null;

	const destPath = join(target, "pyproject.toml");
	const templateText = normalize(placementContent(placement) ?? "");
	if (!existsSync(destPath)) {
		writeFileSync(destPath, templateText);
		return { path: "pyproject.toml", action: "created" };
	}

	const current = normalize(readFileSync(destPath, "utf8"));
	const existingHeaders = new Set(
		parseTomlTables(current).map((t) => t.header),
	);
	const missingBlocks = parseTomlTables(templateText)
		.filter((t) => !existingHeaders.has(t.header))
		.map((t) => t.block);

	if (missingBlocks.length === 0) {
		return { path: "pyproject.toml", action: "unchanged" };
	}

	const sep = current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
	writeFileSync(destPath, `${current}${sep}${missingBlocks.join("\n\n")}\n`);
	return { path: "pyproject.toml", action: "appended" };
}

/** Strip `//` and `/* ... *\/` comments and trailing commas for JSONC parsing. */
function parseJsonc(text: string): unknown {
	let out = "";
	let i = 0;
	let inString = false;
	while (i < text.length) {
		const ch = text[i]!;
		const next = text[i + 1];
		if (inString) {
			out += ch;
			if (ch === "\\" && next !== undefined) {
				out += next;
				i += 2;
				continue;
			}
			if (ch === '"') inString = false;
			i++;
			continue;
		}
		if (ch === '"') {
			inString = true;
			out += ch;
			i++;
			continue;
		}
		if (ch === "/" && next === "/") {
			while (i < text.length && text[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
			i += 2;
			continue;
		}
		out += ch;
		i++;
	}
	const noTrailingCommas = out.replace(/,\s*([}\]])/g, "$1");
	return JSON.parse(noTrailingCommas);
}

export function wireGreenfieldTsconfig(
	target: string,
	state: DesiredState,
	profile: AdoptionProfile = "legacy",
): WireAction | null {
	if (profile !== "greenfield" || !state.packs.includes("js-ts")) return null;
	const tsPath = join(target, "tsconfig.json");
	if (!existsSync(tsPath)) return null;

	try {
		const parsed = parseJsonc(readFileSync(tsPath, "utf8")) as {
			extends?: string;
			compilerOptions?: Record<string, unknown>;
			[key: string]: unknown;
		};
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return null;
		}
		let changed = false;
		if (!parsed.extends) {
			parsed.extends = "./tsconfig.base.json";
			changed = true;
		}
		parsed.compilerOptions ??= {};
		if (parsed.compilerOptions.exactOptionalPropertyTypes === undefined) {
			parsed.compilerOptions.exactOptionalPropertyTypes = true;
			changed = true;
		}
		if (!changed) return { path: "tsconfig.json", action: "unchanged" };
		writeFileSync(tsPath, `${JSON.stringify(parsed, null, "\t")}\n`);
		return { path: "tsconfig.json", action: "updated" };
	} catch {
		return null;
	}
}

const STOCK_DART_INCLUDES = new Set([
	"include: package:flutter_lints/flutter.yaml",
	"include: package:lints/recommended.yaml",
	"include: package:lints/core.yaml",
]);

/** True when `text` is an unmodified stock `flutter create` / `dart create` analysis_options.yaml. */
export function isStockDartAnalysisOptions(text: string): boolean {
	const lines = normalize(text)
		.split("\n")
		.map((l) => l.replace(/#.*$/, "").trim())
		.filter((l) => l.length > 0);
	if (lines.length === 0) return false;
	let sawInclude = false;
	for (const line of lines) {
		if (STOCK_DART_INCLUDES.has(line)) {
			sawInclude = true;
			continue;
		}
		if (line === "linter:" || line === "rules:") continue;
		return false;
	}
	return sawInclude;
}

export function wireDartStockAnalysisOptions(
	target: string,
	state: DesiredState,
): WireAction[] {
	if (!state.packs.includes("dart")) return [];
	const actions: WireAction[] = [];
	for (const p of state.packagePlacements) {
		if (!p.targetRel.endsWith("analysis_options.yaml")) continue;
		const destPath = join(target, p.targetRel);
		if (!existsSync(destPath)) continue;
		const current = readFileSync(destPath, "utf8");
		if (!isStockDartAnalysisOptions(current)) continue;
		const desired = placementContent(p);
		if (desired === null) continue;
		if (normalize(current) === normalize(desired)) {
			actions.push({ path: p.targetRel, action: "unchanged" });
			continue;
		}
		writeFileSync(destPath, desired);
		actions.push({ path: p.targetRel, action: "replaced" });
	}
	return actions;
}

/** Advance past a Gradle comment or string literal at `index`, or return `index` unchanged. */
function skipGradleCommentOrString(src: string, index: number): number {
	const n = src.length;
	const ch = src[index];
	const next = src[index + 1];
	if (ch === "/" && next === "/") {
		let i = index + 2;
		while (i < n && src[i] !== "\n") i++;
		return i;
	}
	if (ch === "/" && next === "*") {
		let i = index + 2;
		while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
		return Math.min(n, i + 2);
	}
	if (ch === '"' || ch === "'") {
		let i = index + 1;
		while (i < n && src[i] !== ch) {
			if (src[i] === "\\") i++;
			i++;
		}
		return Math.min(n, i + 1);
	}
	return index;
}

/**
 * Find the `{` and matching `}` indices of a top-level Gradle block (e.g. `pluginManagement` or `plugins`),
 * skipping `//` line comments, `/* ... *\/` block comments, and string literals.
 */
function findTopLevelGradleBlock(
	src: string,
	blockName: string,
): { openBrace: number; closeBrace: number } | null {
	let i = 0;
	let depth = 0;
	const n = src.length;
	const isIdent = (c: string | undefined) =>
		c !== undefined && /[A-Za-z0-9_$]/.test(c);

	while (i < n) {
		const skipped = skipGradleCommentOrString(src, i);
		if (skipped !== i) {
			i = skipped;
			continue;
		}
		const ch = src[i]!;
		if (ch === "{") {
			depth++;
			i++;
			continue;
		}
		if (ch === "}") {
			depth = Math.max(0, depth - 1);
			i++;
			continue;
		}

		if (
			depth === 0 &&
			src.startsWith(blockName, i) &&
			!isIdent(src[i - 1]) &&
			!isIdent(src[i + blockName.length])
		) {
			let j = i + blockName.length;
			while (j < n && /\s/.test(src[j]!)) j++;
			if (src[j] === "{") {
				const openBrace = j;
				let blockDepth = 1;
				j++;
				while (j < n && blockDepth > 0) {
					const innerSkipped = skipGradleCommentOrString(src, j);
					if (innerSkipped !== j) {
						j = innerSkipped;
						continue;
					}
					const c = src[j]!;
					if (c === "{") blockDepth++;
					else if (c === "}") {
						blockDepth--;
						if (blockDepth === 0) return { openBrace, closeBrace: j };
					}
					j++;
				}
				return null;
			}
		}
		i++;
	}
	return null;
}

function insertAtStartOfBlock(
	src: string,
	openBrace: number,
	line: string,
): string {
	const afterBrace = openBrace + 1;
	const hasNewline = src[afterBrace] === "\n";
	if (hasNewline) {
		return `${src.slice(0, afterBrace + 1)}${line}\n${src.slice(afterBrace + 1)}`;
	}
	return `${src.slice(0, afterBrace)}\n${line}\n${src.slice(afterBrace)}`;
}

function insertAtEndOfBlock(
	src: string,
	closeBrace: number,
	line: string,
): string {
	const before = src.slice(0, closeBrace);
	const sep = before.endsWith("\n") ? "" : "\n";
	return `${before}${sep}${line}\n${src.slice(closeBrace)}`;
}

function wireGradlePlugin(
	target: string,
	build: { rel: string; code: string },
	pluginId: string,
): WireAction {
	if (appliesPlugin(build.code, pluginId)) {
		return { path: build.rel, action: "unchanged" };
	}
	const isKts = build.rel.endsWith(".kts");
	const pluginLine = isKts ? `    id("${pluginId}")` : `    id '${pluginId}'`;
	const raw = normalize(readFileSync(join(target, build.rel), "utf8"));
	const block = findTopLevelGradleBlock(raw, "plugins");
	const updated = block
		? insertAtEndOfBlock(raw, block.closeBrace, pluginLine)
		: `plugins {\n${pluginLine}\n}\n\n${raw}`;
	writeFileSync(join(target, build.rel), updated);
	return { path: build.rel, action: "wired" };
}

export function wireKotlinAndroidGradle(
	target: string,
	state: DesiredState,
): WireAction[] {
	if (!state.packs.includes("kotlin-android")) return [];
	const actions: WireAction[] = [];

	// 1. settings.gradle(.kts)
	const settings = gradleBuild(target, "settings.gradle");
	if (settings) {
		if (INCLUDES_QUALITY_BUILD.test(settings.code)) {
			actions.push({ path: settings.rel, action: "unchanged" });
		} else {
			const isKts = settings.rel.endsWith(".kts");
			const includeLine = isKts
				? '    includeBuild("build-logic/quality")'
				: "    includeBuild 'build-logic/quality'";
			const raw = normalize(readFileSync(join(target, settings.rel), "utf8"));
			const block = findTopLevelGradleBlock(raw, "pluginManagement");
			const updated = block
				? insertAtStartOfBlock(raw, block.openBrace, includeLine)
				: `pluginManagement {\n${includeLine}\n}\n\n${raw}`;
			writeFileSync(join(target, settings.rel), updated);
			actions.push({ path: settings.rel, action: "wired" });
		}
	}

	// 2. root build.gradle(.kts)
	const rootBuild = gradleBuild(target, "build.gradle");
	if (rootBuild) {
		actions.push(wireGradlePlugin(target, rootBuild, "quality-kit.root"));
	}

	// 3. Android module build.gradle(.kts)
	for (const mod of moduleBuilds(target)) {
		if (!ANDROID_MODULE.test(mod.code)) continue;
		actions.push(wireGradlePlugin(target, mod, "quality-kit.android"));
	}

	return actions;
}

/** Run all deterministic `--wire` mergers and codemods for a Target. */
export function wireTarget(
	target: string,
	state: DesiredState,
	opts: WireTargetOpts = {},
): WireAction[] {
	const actions: WireAction[] = [];
	for (const fn of [
		wireAgentsMd,
		wireMakefile,
		wireNpmrc,
		wirePnpmWorkspace,
		wireGradleProperties,
		wirePyprojectToml,
	]) {
		const res = fn(target, state);
		if (res) actions.push(res);
	}
	const tsAction = wireGreenfieldTsconfig(target, state, opts.profile);
	if (tsAction) actions.push(tsAction);
	actions.push(...wireDartStockAnalysisOptions(target, state));
	actions.push(...wireKotlinAndroidGradle(target, state));
	return actions;
}
