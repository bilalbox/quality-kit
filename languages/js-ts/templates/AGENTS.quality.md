## Definition of Done (Mandatory Gate)

- **Mid-task:** run `pnpm gate:diff` for fast feedback on changed files.
- **Before finishing:** run `pnpm fix && pnpm gate:fast` (every step prints a `fix:` hint on failure).
- **Full gate:** run `pnpm gate` when touching tests, dependencies, or manifests (also runs in CI and pre-push).
- **Invariants:** fix root causes in code; baselines only shrink (`--prune`), and rules/configs stay enabled (never add `biome-ignore` or weaken rules to pass).
