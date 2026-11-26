/** How one Host Pack is adopted into a freshly scaffolded project. */
export type HostSmoke = {
	/** Executables the Host smoke needs on PATH (checked before anything runs). */
	tools: readonly string[];
	/** Create the upstream project at `target` (a path that does not exist yet). */
	scaffold(target: string): void;
	/** Extra flags forwarded to `./qk adopt` (e.g. `--profile legacy`). */
	adoptFlags?: readonly string[];
	/** Optional post-adopt hook for smoke-only adjustments (empty when `./qk adopt` does everything). */
	wire?(target: string): void;
	/** What the Target's CI quality-gate runs (`gate full`), in order. Runs with `CI=true`. */
	gate: readonly (readonly string[])[];
};
