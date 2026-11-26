import {
	bashGateHostsOf,
	type ComposeLocalOpts,
	hostTemplate,
	localHostsOf,
	resolveLangsRoot,
} from "./local-hosts";
import type { PackId } from "./types";

/** Strip the shared DoD heading so multi-Host composition can re-emit it once. */
function agentsBody(text: string): string {
	const normalized = text.replace(/\r\n/g, "\n");
	const withoutHeading = normalized.replace(
		/^## Definition of Done \(Mandatory Gate\)\n+/,
		"",
	);
	return withoutHeading.replace(/\n+$/, "");
}

export function composeAgentsQuality(
	hosts: readonly PackId[],
	opts: ComposeLocalOpts = {},
): string {
	const langsRoot = resolveLangsRoot(opts);
	const local = localHostsOf(hosts);
	if (local.length === 0) {
		throw new Error("composeAgentsQuality: no local Host Packs selected");
	}
	if (local.length === 1) {
		return hostTemplate(local[0]!, "AGENTS.quality.md", langsRoot);
	}

	const hasBash = bashGateHostsOf(local).length > 0;
	const intro = hasBash
		? "Run `./tools/quality/gate.sh diff` mid-task, `./tools/quality/gate.sh fast` before finishing, and `./tools/quality/gate.sh full` for tests, dependencies, UI previews, or manifests."
		: "Run `pnpm gate:diff` mid-task, `pnpm fix && pnpm gate:fast` before finishing, and `pnpm gate` for tests, dependencies, or manifests.";

	const parts = [
		"## Definition of Done (Mandatory Gate)",
		"",
		intro,
		"",
	];
	for (const id of local) {
		parts.push(
			`### ${id}`,
			"",
			agentsBody(hostTemplate(id, "AGENTS.quality.md", langsRoot)),
			"",
		);
	}
	return `${parts.join("\n").replace(/\n+$/, "\n")}`;
}

export const AGENTS_FENCE_START = "<!-- quality-kit:start -->";
export const AGENTS_FENCE_END = "<!-- quality-kit:end -->";

/** Wrap composed AGENTS.quality.md content in quality-kit upgrade fences. */
export function wrapAgentsFence(content: string): string {
	const body = content.replace(/\r\n/g, "\n").trim();
	return `${AGENTS_FENCE_START}\n${body}\n${AGENTS_FENCE_END}\n`;
}

export function agentsAgentHooksSection(hosts: readonly PackId[]): string {
	const gate =
		bashGateHostsOf(hosts).length > 0
			? "`./tools/quality/gate.sh fast`"
			: "`pnpm gate:fast`";
	return [
		"### Agent hooks",
		"",
		`Project hooks (\`.claude/settings.json\`, \`.cursor/hooks.json\`, \`tools/quality/agent-hooks.sh\`) format/lint each edited file and run ${gate} on \`Stop\`.`,
		"",
	].join("\n");
}
