/**
 * Target-aware Derived Seeds computed at Desired-state time.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { packTemplatesRoot, readText } from "../kit-fs";
import type { AdoptionProfile } from "../lock-file";
import { SKIP_DIRS } from "./walk";

const PYTHON_NON_PKG_DIRS = new Set([
	...SKIP_DIRS,
	"tests",
	"test",
	"docs",
	"doc",
	"scripts",
	"tools",
	"tool",
	"bin",
	"baselines",
]);

const PYTHON_IGNORED_ROOT_FILES = new Set([
	"vulture_whitelist.py",
	"setup.py",
	"conftest.py",
]);

function listDirs(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => {
			if (name.startsWith(".")) return false;
			try {
				return statSync(join(dir, name)).isDirectory();
			} catch {
				return false;
			}
		})
		.sort();
}

/**
 * Derive a valid `tach.toml` for the Target's Python layout so `tach check`
 * passes out of the box without placeholder paths.
 */
export function deriveTachToml(target: string): string {
	const header = [
		"# Derived Seed — refine modules/interfaces as the codebase grows.",
		"# forbid_circular_dependencies is the Python analogue of rev-dep cycles.",
		"",
		"exact = true",
		"forbid_circular_dependencies = true",
	];

	// 1. Standard `src/<pkg>/__init__.py` layout (e.g. `uv init`).
	const srcDir = join(target, "src");
	const srcPackages = listDirs(srcDir).filter((name) =>
		existsSync(join(srcDir, name, "__init__.py")),
	);
	if (srcPackages.length > 0) {
		const lines = [...header, 'source_roots = ["src"]', ""];
		for (const pkg of srcPackages) {
			lines.push("[[modules]]", `path = "${pkg}"`, "depends_on = []", "");
		}
		return `${lines.join("\n").trimEnd()}\n`;
	}

	// 2. Flat `<pkg>/__init__.py` layout at Target root.
	const flatPackages = listDirs(target).filter(
		(name) =>
			!PYTHON_NON_PKG_DIRS.has(name) &&
			existsSync(join(target, name, "__init__.py")),
	);
	if (flatPackages.length > 0) {
		const lines = [...header, 'source_roots = ["."]', ""];
		for (const pkg of flatPackages) {
			lines.push("[[modules]]", `path = "${pkg}"`, "depends_on = []", "");
		}
		return `${lines.join("\n").trimEnd()}\n`;
	}

	// 3. Top-level `.py` modules at Target root.
	const rootPyModules = existsSync(target)
		? readdirSync(target)
				.filter((name) => {
					if (!name.endsWith(".py")) return false;
					if (PYTHON_IGNORED_ROOT_FILES.has(name)) return false;
					try {
						return statSync(join(target, name)).isFile();
					} catch {
						return false;
					}
				})
				.map((name) => basename(name, ".py"))
				.sort()
		: [];
	if (rootPyModules.length > 0) {
		const lines = [...header, 'source_roots = ["."]', ""];
		for (const mod of rootPyModules) {
			lines.push("[[modules]]", `path = "${mod}"`, "depends_on = []", "");
		}
		return `${lines.join("\n").trimEnd()}\n`;
	}

	// 4. Empty fallback: valid config with no placeholder path.
	return `${[...header, 'source_roots = ["."]', "interfaces = []"].join("\n")}\n`;
}

const CANDIDATE_SOURCE_DIRS = ["src", "app", "workers", "lib"] as const;

function parsePnpmWorkspacePatterns(target: string): string[] {
	const wsPath = join(target, "pnpm-workspace.yaml");
	if (!existsSync(wsPath)) return [];
	const lines = readText(wsPath).replace(/\r\n/g, "\n").split("\n");
	const patterns: string[] = [];
	let inPackages = false;
	for (const line of lines) {
		if (/^packages\s*:/.test(line)) {
			inPackages = true;
			continue;
		}
		if (inPackages) {
			if (/^\S/.test(line) && line.trim() !== "") break;
			const match = /^\s*-\s*["']?([^"'\s#]+)["']?/.exec(line);
			if (match) patterns.push(match[1]!);
		}
	}
	return patterns;
}

function parsePackageJsonWorkspaces(target: string): string[] {
	const pkgPath = join(target, "package.json");
	if (!existsSync(pkgPath)) return [];
	try {
		const pkg = JSON.parse(readText(pkgPath)) as {
			workspaces?: string[] | { packages?: string[] };
		};
		if (Array.isArray(pkg.workspaces)) {
			return pkg.workspaces.filter((w): w is string => typeof w === "string");
		}
		if (pkg.workspaces && Array.isArray(pkg.workspaces.packages)) {
			return pkg.workspaces.packages.filter(
				(w): w is string => typeof w === "string",
			);
		}
	} catch {
		/* ignore invalid package.json */
	}
	return [];
}

/** Expand simple workspace globs like `packages/*` or literal paths into existing directories. */
function expandWorkspaceDirs(target: string, patterns: readonly string[]): string[] {
	const dirs = new Set<string>();
	for (const raw of patterns) {
		if (raw.startsWith("!")) continue;
		const cleaned = raw.replace(/\/+$/, "");
		if (cleaned.endsWith("/*")) {
			const parent = cleaned.slice(0, -2);
			const parentPath = join(target, parent);
			for (const child of listDirs(parentPath)) {
				if (existsSync(join(parentPath, child, "package.json"))) {
					dirs.add(`${parent}/${child}`);
				}
			}
		} else if (!cleaned.includes("*")) {
			const full = join(target, cleaned);
			if (existsSync(join(full, "package.json"))) {
				dirs.add(cleaned);
			}
		}
	}
	return [...dirs].sort();
}

function entryPointDirsFromPkg(pkgDir: string): string[] {
	const pkgPath = join(pkgDir, "package.json");
	if (!existsSync(pkgPath)) return [];
	const dirs = new Set<string>();
	const addPath = (val: unknown) => {
		if (typeof val !== "string") return;
		const stripped = val.replace(/^\.\//, "");
		const first = stripped.split("/")[0];
		if (
			first &&
			first !== "." &&
			first !== "dist" &&
			first !== "build" &&
			existsSync(join(pkgDir, first)) &&
			statSync(join(pkgDir, first)).isDirectory()
		) {
			dirs.add(first);
		}
	};
	try {
		const pkg = JSON.parse(readText(pkgPath)) as {
			main?: unknown;
			bin?: unknown;
			exports?: unknown;
		};
		addPath(pkg.main);
		if (typeof pkg.bin === "string") addPath(pkg.bin);
		else if (pkg.bin && typeof pkg.bin === "object") {
			for (const v of Object.values(pkg.bin as Record<string, unknown>)) {
				addPath(v);
			}
		}
		const walkExports = (node: unknown) => {
			if (typeof node === "string") addPath(node);
			else if (node && typeof node === "object") {
				for (const v of Object.values(node as Record<string, unknown>)) {
					walkExports(v);
				}
			}
		};
		walkExports(pkg.exports);
	} catch {
		/* ignore */
	}
	return [...dirs];
}

function detectSourceDirs(pkgDir: string): string[] {
	const found = new Set<string>();
	for (const candidate of CANDIDATE_SOURCE_DIRS) {
		const full = join(pkgDir, candidate);
		if (existsSync(full) && statSync(full).isDirectory()) {
			found.add(candidate);
		}
	}
	for (const d of entryPointDirsFromPkg(pkgDir)) {
		found.add(d);
	}
	if (found.size === 0) return ["src"];
	return [...found].sort();
}

function detectJsTsWorkspaces(target: string): { path: string; sourceDirs: string[] }[] {
	const patterns = [
		...parsePnpmWorkspacePatterns(target),
		...parsePackageJsonWorkspaces(target),
	];
	const wsDirs = expandWorkspaceDirs(target, patterns);
	if (wsDirs.length > 0) {
		return wsDirs.map((wsPath) => ({
			path: wsPath,
			sourceDirs: detectSourceDirs(join(target, wsPath)),
		}));
	}
	return [{ path: ".", sourceDirs: detectSourceDirs(target) }];
}

/**
 * Format JSON matching Biome's default formatter (tabs, inline short arrays <= 80 cols).
 */
function formatBiomeJson(value: unknown, depth = 0, keyPrefixLen = 0): string {
	const indent = "\t".repeat(depth);
	const childIndent = "\t".repeat(depth + 1);
	if (Array.isArray(value)) {
		if (value.length === 0) return "[]";
		const allPrimitives = value.every(
			(v) => typeof v !== "object" || v === null,
		);
		if (allPrimitives) {
			const inline = `[${value.map((v) => JSON.stringify(v)).join(", ")}]`;
			// Biome default lineWidth = 80 (tabWidth = 2)
			if (depth * 2 + keyPrefixLen + inline.length <= 80) {
				return inline;
			}
		}
		const items = value.map(
			(v) => `${childIndent}${formatBiomeJson(v, depth + 1)}`,
		);
		return `[\n${items.join(",\n")}\n${indent}]`;
	}
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>);
		if (entries.length === 0) return "{}";
		const lines = entries.map(([k, v]) => {
			const keyStr = `${JSON.stringify(k)}: `;
			return `${childIndent}${keyStr}${formatBiomeJson(v, depth + 1, keyStr.length)}`;
		});
		return `{\n${lines.join(",\n")}\n${indent}}`;
	}
	return JSON.stringify(value);
}

/**
 * Derive `biome.complexity.json` with profile-aware `maxAllowedComplexity`
 * (15 for greenfield, 25 for legacy) and Target-aware `files.includes`.
 */
export function deriveBiomeComplexityJson(
	target: string,
	profile: AdoptionProfile = "legacy",
): string {
	const template = JSON.parse(
		readText(join(packTemplatesRoot("js-ts"), "biome.complexity.json")),
	) as {
		files: { includes: string[] };
		linter: {
			rules: {
				complexity: {
					noExcessiveCognitiveComplexity: {
						options: { maxAllowedComplexity: number };
					};
				};
			};
		};
	};

	const workspaces = detectJsTsWorkspaces(target);
	const includes: string[] = [];
	for (const ws of workspaces) {
		for (const dir of ws.sourceDirs) {
			const glob = ws.path === "." ? `${dir}/**` : `${ws.path}/${dir}/**`;
			if (!includes.includes(glob)) includes.push(glob);
		}
	}
	template.files.includes = includes.length > 0 ? includes : ["src/**"];
	template.linter.rules.complexity.noExcessiveCognitiveComplexity.options.maxAllowedComplexity =
		profile === "greenfield" ? 15 : 25;

	return `${formatBiomeJson(template)}\n`;
}

/**
 * Derive `rev-dep.config.json` with Target-aware `workspaces` and `prodEntryPoints`.
 */
export function deriveRevDepConfigJson(target: string): string {
	const template = JSON.parse(
		readText(join(packTemplatesRoot("js-ts"), "rev-dep.config.json")),
	) as {
		workspaces: Record<string, unknown>[];
	};

	const baseWs = template.workspaces[0] ?? {};
	const detected = detectJsTsWorkspaces(target);
	template.workspaces = detected.map((ws) => ({
		...baseWs,
		path: ws.path,
		prodEntryPoints: ws.sourceDirs.map((dir) => `${dir}/**/*.{ts,tsx}`),
	}));

	return `${formatBiomeJson(template)}\n`;
}
