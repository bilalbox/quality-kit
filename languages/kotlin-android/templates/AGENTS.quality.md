## Definition of Done (Mandatory Gate)

- **Mid-task:** run `./tools/quality/gate.sh diff` (or `make gate-diff`) for fast feedback on changed files.
- **Before finishing:** run `./tools/quality/gate.sh fast` (or `make gate-fast`; every step prints a `fix:` hint on failure).
- **Full gate:** run `./tools/quality/gate.sh full` when touching UI previews, tests, dependencies, or manifests (also runs in CI and pre-push).
- **Invariants:** fix root causes in code; baselines only shrink (`--prune`), and rules/configs stay enabled (never add ignore comments or weaken rules to pass).
- **Screenshots (`@Preview`):** visually inspect `*_compare.png` diffs first; run `./tools/quality/kotlin-android/screenshots.sh record` only for intended visual changes.
