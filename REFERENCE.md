# Quality kit reference

Shared across language packs. Pack-specific tools and gotchas live in `languages/*/MODULE.md`.

## Ratchet contract

Shared compare: `tools/quality/ratchets/compare.ts` (native Node/TS library + CLI; `js-ts` tool runners call it in-process via `tools/quality/ratchets/run-tool.ts` with zero `python3` dependency) and `tools/quality/ratchets/compare.py` (for bash Hosts such as `run-coverage-ratchet.sh`). Both implementations are verified for 100% parity in `tests/ratchet-contract.test.ts` (kit tests, never copied into Targets).

- **Novelty** — finding ID absent from baseline → fail
- **Stale prune** — baseline row no longer reproduces → fail
- **Score regression** — same ID, worse score → fail
  - `worseWhen: "higher"` (default; complexity / Biome) — current **>** baseline fails
  - `worseWhen: "lower"` (coverage) — current **<** baseline fails
- **Floor** (coverage) — `floor` on the baseline; score below it fails. Empty `findings` → floor only (greenfield / pre-adopt)
- **`--prune`** — safe, shrink-only tightening: drops stale rows and tightens improved scores (`current < baseline` for `higher`; `current > baseline` for `lower`, preserving `note`/`issue`), never adds novel IDs or loosens regressions (exits `1` if novel/regression/below-floor remain; no-op without writing when unchanged); **refused when `CI=true`** (exit `2`). Wired into `js-ts` `pnpm fix` so resolved legacy findings prune automatically.
- **`--update`** — rewrite baseline to current findings (reserved for deliberate initial adoption); **refused when `CI=true`** (exit `2`)

Finding ID shape is pack-specific (js-ts complexity / Biome IDs; coverage uses per-module path ids). Baselines absorb legacy debt at adoption only; disabling a rule to get a pass is not a ratchet strategy. Dart pack v1 has no complexity ratchet yet.

### Coverage ratchet

Every Host's **full** gate runs `tools/quality/run-coverage-ratchet.sh --pack <id>`, which runs only that Host's `tools/quality/<id>/collect-coverage.sh` and compares/updates only that Pack's rows in `baselines/coverage.json` (namespaced `<pack>:<module>` in multi-Host Targets; backwards-compatible with unprefixed IDs in single-Host Targets). Without `--pack`, it runs all present collectors once.

```json
{ "version": 1, "worseWhen": "lower", "floor": 80, "findings": [] }
```

| Decision | Choice |
| --- | --- |
| Greenfield floor default | **80** (`floor` in `baselines/coverage.json`; override per Target) |
| Per-module baseline format | Shared findings JSON; `id` = module/package path (`.` = repo root); `score` = line coverage % |
| js-ts collection | **c8** wraps `pnpm test` via `tools/quality/js-ts/collect-coverage.sh` |
| dart collection | `tools/quality/dart/collect-coverage.sh` → `flutter test --coverage` / lcov |
| kotlin-android collection | `tools/quality/kotlin-android/collect-coverage.sh` → Kover XML (`koverXmlReport`) |
| python Host | **coverage.py** wraps `pytest` via `tools/quality/python/collect-coverage.sh` (per `src/<pkg>` or `.`) |

Raising coverage passes; lowering fails the gate. Tighten with `--prune` locally (refused under `CI`). Legacy adopt: set `"floor": 0`, run the Host collector + `--update`, commit the baseline.

### File-size ratchet

Every Host's **fast** (and **full**) gate runs `tools/quality/run-file-size-ratchet.sh` (`pnpm lint:file-size` in `js-ts`), a zero-third-party-dependency shrink-only ratchet against `baselines/file-size.json` (uses `python3` + `compare.py`, falling back to `node` + `compare.ts`):

```json
{ "version": 1, "worseWhen": "higher", "maxLines": 500, "findings": [] }
```

- Enumerates tracked (`git ls-files`) and untracked non-ignored (`git ls-files --others --exclude-standard`) source files (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.py`, `.dart`, `.kt`, `.kts`, `.rs`, `.sh`).
- Auto-excludes deleted files, symlinks, binary files, generated/build artifacts (`*.g.dart`, `*.freezed.dart`, `*.pb.dart`, `*.gen.*`, `*.min.*`, `worker-configuration.d.ts`, `**/build/**`, `**/dist/**`, `**/.dart_tool/**`, `**/node_modules/**`, `**/.venv/**`), and baselines/lockfiles/snapshots (`baselines/**`, `*.lock*`, `pnpm-lock.yaml`, `vulture_whitelist.py`, `**/fixtures/**`, `**/__snapshots__/**`).
- Targets may add `"exclude": ["glob/..."]` in `baselines/file-size.json` or tune `maxLines` without editing `owned` scripts. Both `--update` and `--prune` preserve `maxLines` and `exclude`; `js-ts` wires `--prune` into `pnpm fix`.

### Baseline growth (CI vs PR base)

`--update` / `--update-snapshot` are refused under `CI=true`, but a human can still commit a larger baseline. Every Host CI job (and each job in a composed multi-Host workflow) runs the Shared layer's `check-baseline-growth` action after checkout. It diffs HEAD against `origin/$GITHUB_BASE_REF` and **fails on added rows** (printed); removing rows passes. Ratchet JSON baselines also fail when an existing id's score moves the wrong way (**rise** for `worseWhen: higher`; **decrease** for coverage). Non-PR events skip. Deliberate growth: PR label **`allow-baseline-growth`** (workflow skips the step); local/repro: `--allow` or `ALLOW_BASELINE_GROWTH=1`.

Watched paths (absent on both sides → skip; new file on HEAD → all rows count as added):

| Path / glob | Row identity |
| --- | --- |
| `baselines/complexity.json`, `baselines/biome-diagnostics.json`, `baselines/file-size.json` | `findings[].id` (+ score rise) |
| `baselines/coverage.json` | `findings[].id` (+ score **decrease**) |
| `.rev-dep.baseline.json` | each finding under `workspaces.*.*` |
| `.rev-dep.duplicates.json` | each `duplications[]` entry |
| `**/detekt-baseline.xml` | each `<ID>` |
| `**/lint-baseline.xml` | each `<issue>` (`id`+file+line+column) |
| `.betterleaksignore`, `vulture_whitelist.py` | non-empty, non-`#` lines |
| `osv-scanner.toml` | each ignore `id = "…"` (Shared layer seed; watched when present) |

Script: `tools/quality/check-baseline-growth.sh`.

## Desired state

Selected **Packs** (Host or Fragment — see `GLOSSARY.md`) each produce a **Contribution**. Those merge into one **Desired state** for the **Target**: root file placements, optional package-scoped placements (dart), and optional `package.json` expectations (js-ts Host, plus Fragment script/gate pieces).

- Every Host Pack also contributes the **Shared layer** (`languages/shared/`, see its MODULE.md): shared Placements resolve their template from `languages/shared/templates/` and are placed once however many Hosts are selected, labelled `[shared]` by apply and audit. Shared paths never collide.
- Overlapping target paths between different Packs are a **collision** unless both templates have identical content (after CRLF→LF normalization). Identical overlaps stay **first-wins** by Pack selection order (detect order, or `--packs` order); the file is placed once and labelled with the first Pack.
- Collisions land in `DesiredState.collisions` (`{ targetRel, packs }`, Packs in selection order) across root and package-scoped placements. **apply** and **audit** refuse a selection with any collision: they exit `2` before writing or diffing anything and list every colliding path with the Packs involved. After CI composition and local-gate composition, **no current Host pair collides**; the guard is a safety net for future Packs. Host + Fragment (js-ts + python) does not collide.
- python alone is a **Host** (gate, hooks, CI, Shared layer). python + js-ts is a **Fragment** onto js-ts (`lint:py` once on `gate:fast`); no python Host scripts or orphan warning.
- Kit code: `scripts/desired-state.ts` (`desiredState`, `diffAgainst`); Pack adapters in `scripts/packs/`.

## apply / audit / upgrade semantics

- Both refuse colliding Pack selections (exit `2`, nothing written) — see Desired state above.
- **apply** builds Desired state, copies missing placement files only (never overwrites), sets executable bit when the placement asks for it, optionally runs deterministic `--wire` mergers/codemods (`scripts/wire.ts`: fenced `AGENTS.md`, `-include tools/quality/quality.mk` in `Makefile`, `.npmrc`, `pnpm-workspace.yaml`, `gradle.properties`, `pyproject.toml`, stock Dart `analysis_options.yaml` replacement, Kotlin/Android Gradle wiring, and greenfield `tsconfig.json`), writes the Lock file (see below), and merges missing `package.json` scripts/devDeps/`lint-staged`/`engines` from Desired state. Policy flags like `--force-scripts` stay in the apply adapter.
- **adopt** (`./qk adopt --target <repo> [--packs ...] [--profile greenfield|legacy] [--no-seed-baselines] [--no-install] [--full]`, kit code: `scripts/adopt.ts`) runs the full deterministic adoption pipeline: `apply --wire` + Lock file refresh in one pass → dependency/hook install (`pnpm install` / `lefthook install`) → safe auto-formatters (`pnpm fix` / `run-format.sh --fix` / Roborazzi `screenshots.sh record`) → legacy baseline seeding (`--profile legacy`) → `audit` + `gate` (`fast` or `--full`), ending with a structured summary.
- **Derived Seeds** (`scripts/packs/derived-seeds.ts`): seeds whose initial content is computed from Target inspection and **Adoption profile** at Desired-state time: Python `tach.toml` (`src/<pkg>`, flat `<pkg>`, or valid fallback), js-ts `biome.complexity.json` (`maxAllowedComplexity`: `15` greenfield / `25` legacy + workspace-aware `files.includes`), js-ts `rev-dep.config.json` (workspace/source-root detection), and Shared-layer `baselines/coverage.json` (`floor`: `80` greenfield / `0` legacy).
- **Next steps:** each Pack's Contribution carries `nextSteps`, read from the numbered list under `## Post-apply` in `languages/<pack>/MODULE.md` (one line per step). apply prints a "Next" block per selected Pack that declares steps, in Pack order, and nothing else. A Fragment prints its own block whether or not its Host is selected. Stub Packs (rust) declare none.
- **audit** builds the same Desired state, diffs the Target via `diffAgainst` (mode ignored), labels packs as host/fragment (python role follows selection), groups file findings by Placement kind, runs each selected Pack's Wiring probes, and exits non-zero on gaps (file, `package.json` script, or wiring).
- Template updates: audit shows drift on **owned** files only, split by the Lock file into **stale** and **customized**. **upgrade** (below) replaces only the stale ones; customized and drift files are merged by hand. Drift playbook (keep / merge / replace) lives in `SKILL.md`.
- Packs: explicit `--packs a,b` wins; otherwise persisted `packs` in the Lock file (ignored when `--re-detect` is passed); otherwise detect from Target. `--python` appends the `python` pack if absent. Python detect ignores helper-script dirs (`tool`, `tools`, `scripts`, …).
- Adoption profile: explicit `--profile greenfield|legacy` wins; otherwise persisted `profile` in the Lock file; otherwise `"legacy"`. Unknown values exit `2`.
- Agent hooks: explicit `--agent-hooks` or `--no-agent-hooks` wins (passing both exits `2`); otherwise persisted `agentHooks` boolean in the Lock file; otherwise legacy fallback (`".claude/settings.json"` present in `lock.files` when a Lock file exists); otherwise `true` (default on for fresh Targets).

### Placement kinds

Each Pack adapter declares a kind per template path (`scripts/packs/placements.ts` `placeFiles`; a test fails if any Placement lacks one). Per-pack lists live in each `languages/*/MODULE.md`.

| Kind | audit statuses (gap in bold) | apply |
| --- | --- | --- |
| owned | current, **stale**, **customized**, **drift**, **missing** (see Lock file) | copy if missing; record hash |
| seed | present, **missing**, **invalid** | copy if missing |
| merge-into | merged, **unmerged** | copy the fragment if missing, unless its destination is already merged |

- **Generated Placements:** an owned Placement may carry a `content` string instead of reading a template file (today: composed CI workflow, top-level `tools/quality/gate.sh`, `tools/quality/quality.mk`, `lefthook.yml`, `.editorconfig`, fenced `AGENTS.quality.md`, and thin `Makefile` include). apply writes that string; audit and the Lock file hash it the same way as template bytes. `templateRel` remains a label (the Host composition input path).
- **Seeds parse** only when they are JSON (`*.json`). YAML/TOML/Python seeds are checked for presence only: the kit has no parser dependencies.
- **Merge-into markers**: a destination counts as merged when, for every marker, some line (leading whitespace ignored) starts with it. A missing destination is unmerged. Markers are headings or keys, never values, so Targets can tune merged values (e.g. `qualityKit.minLineCoverage=80`). A test asserts each fragment contains its own markers.
- **The fragment file itself is not audited.** Delete it after merging; apply will not copy it back while the destination stays merged.
- **Self-merge**: when a Target usually has its own copy of a file (`pyproject.toml`, `Makefile`, `pnpm-workspace.yaml`, `.npmrc`), the destination is the placed path. apply still copies it into a Target that lacks it; otherwise the kit lines must be merged in by hand.
- audit prints a `fix:` line under each unmerged finding naming the kit template to merge and the destination.

### Wiring probes

Files can all be present while nothing runs the gate. Each Pack's Contribution carries `probes` (`WiringProbe`: a label plus `check(target)` returning gaps, each with an optional location and a fix). audit prints them under `## Wiring` as `wired` / `unwired`, with every gap's location and `fix:` line; any unwired probe exits `1`. Per-pack probe lists live in each Host's `MODULE.md`; Fragment and stub Packs contribute none.

- **Git hooks (every Host)**: asks git for the active hooks dir (`git rev-parse --git-path hooks`, so `core.hooksPath` and worktrees are honoured) and requires an executable `pre-commit` and `pre-push` there that belong to the Host's hook manager: lefthook hooks mention `lefthook`; husky's hooks dir is under `.husky/` (husky 9 sets `core.hooksPath=.husky/_`). A Target that is not a git repository is unwired.
- **AGENTS.md Definition of Done (every Host)**: not a separate probe. The `AGENTS.quality.md` → `AGENTS.md` merge-into finding already checks the `## Definition of Done (Mandatory Gate)` marker, so audit reports that gap once, under merge-into, with its fix.
- Probes read Target files as text and never run the Target's build tools (no Gradle, no pnpm), so audit stays fast and read-only. Gradle probes ignore `//` and `/* */` comments.

### Lock file

apply and upgrade write `.quality-kit.lock.json` at the Target root on every run. Commit it with the Target. Kit code: `scripts/lock-file.ts`.

```json
{
	"version": 1,
	"kitRevision": "04cd6938a51e8bfc338991257876d07f07f61fe8",
	"packs": ["js-ts", "python"],
	"profile": "legacy",
	"agentHooks": true,
	"files": {
		"config/detekt/detekt.yml": "<sha256 hex>"
	}
}
```

- `version`: always `1`. Any other value, or a file that does not parse, counts as unreadable.
- `kitRevision`: `git rev-parse HEAD` of the kit checkout at the most recent apply or upgrade; `null` when the kit is not a git checkout. Informational: per-file hashes, not the revision, decide audit statuses.
- `packs` (optional in pre-existing v1 Lock files): selected `PackId` array from the most recent apply or upgrade. When omitted on CLI (`--packs` not passed and `--re-detect` not passed), audit, apply, and upgrade reuse this non-empty list instead of re-running heuristic `detectPacks()`. Invalid types or unknown Pack ids make the Lock file `invalid`.
- `profile` (optional in pre-existing v1 Lock files): Adoption profile (`"greenfield"` or `"legacy"`). Precedence: `--profile` → `lock.profile` → `"legacy"`. Invalid values make the Lock file `invalid`.
- `agentHooks` (optional in pre-existing v1 Lock files): boolean recording whether Agent hooks were enabled. Precedence: `--agent-hooks` / `--no-agent-hooks` → `lock.agentHooks` → legacy fallback (`Object.hasOwn(lock.files, ".claude/settings.json")` when a Lock file is present) → `true` (default on). Non-boolean values make the Lock file `invalid`.
- `files`: owned Placement `targetRel` (package-scoped paths included, e.g. `app/analysis_options.yaml`) → sha256 hex of the content the kit last wrote there, after CRLF→LF normalization. Keys sorted. Seed and merge-into Placements are never recorded.
- **Backwards compatibility**: pre-existing `version: 1` Lock files without `packs`, `profile`, or `agentHooks` still parse as `present` and fall back to heuristic detection / `"legacy"` / `.claude/settings.json` presence until rewritten by apply or upgrade.
- **Recording rule** (apply): for each owned Placement in this run's Desired state whose Target copy equals the current template, set its hash. Every other entry is kept as it was, including entries for Placements outside this run's selection. So a file apply copies is recorded; a file that already matched is recorded; a stale or customized file keeps its old hash; a file the Target brought itself (differing from the template at its first apply) is never recorded. An unreadable lock file is replaced.

audit judges each owned file in this order:

| Status | Meaning | Gap |
| --- | --- | --- |
| current | equals the template | no |
| stale | differs from the template, equals its recorded hash: untouched since apply, the kit moved on; safe to update | yes |
| customized | differs from both the template and its recorded hash: edited in the Target since apply | yes |
| drift | differs from the template, no recorded hash (no lock file, or a file the kit never wrote) | yes |

All three non-current states are gaps: an owned file must match the template, and the lock file only says why it does not. When the lock file is missing or unreadable, audit still runs and prints a `## Lock file` hint to re-run apply. Re-running apply on a pre-lock Target records only the files that currently match; the ones already differing stay `drift` until reconciled by hand (Drift playbook).

### upgrade

`./qk upgrade --target <repo> [--packs a,b] [--re-detect] [--python] [--profile greenfield|legacy] [--agent-hooks|--no-agent-hooks] [--dry-run]` (kit code: `scripts/upgrade.ts`; `pnpm run upgrade -- …` remains as an alias — never bare `pnpm upgrade`, which is a pnpm builtin). Because `packs`, `profile`, and `agentHooks` are persisted in the Lock file, `upgrade` no longer requires repeating `--packs` or `--python` unless overriding the recorded selection or passing `--re-detect`.

- Builds the same Desired state as audit and refuses colliding selections (exit `2`).
- Refuses (exit `2`, nothing written) when the lock file is missing or unreadable: without recorded hashes nothing can be judged stale. Run apply first.
- Overwrites **stale** owned files only, with the current template (executable bit restored), then rewrites the lock file with the apply Recording rule, so the updated files, `packs`, `profile`, `agentHooks`, and `kitRevision` are recorded. Also updates the fenced `<!-- quality-kit:start -->` … `<!-- quality-kit:end -->` block in `AGENTS.md` in place when present and stale, preserving all surrounding Target-authored sections.
- Never modifies **customized** or **drift** owned files, seeds, merge-into destinations, or `package.json`. Customized and drift files are listed under `## Merge by hand` with a pointer to the Drift playbook.
- Never creates files: missing Placements are listed with a pointer to apply.
- `--dry-run` prints the same report with `would update` and writes nothing (files and lock file untouched).
- Exits `0` once it has run, even when files are left to merge by hand; audit stays the gate.

## CI / hooks

### CI composition

- Each Host Pack ships a **namespaced** quality-gate composite action at `.github/actions/<pack>-quality-gate/` (Host-specific steps stay in that action.yml). Setup actions stay Pack-specific (`setup-pnpm`, `setup-flutter`, `setup-android`).
- Each Host keeps a single-job workflow template at `languages/<pack>/templates/.github/workflows/ci.yml` with job id `ci`. That file is a **composition input**, not a Placement: Desired state always adds one generated owned Placement for `.github/workflows/ci.yml` via `scripts/packs/ci.ts` `composeCiWorkflow`.
- **One Host:** the generated workflow equals that Host's template (job name `ci`). **Several Hosts:** one workflow whose jobs are those Hosts' `ci` bodies renamed to the Pack id (selection order); each job keeps its own checkout / setup-betterleaks / setup / gate steps so Host-specific edits merge cleanly.
- The composed Placement is labelled with the first CI Host in selection order. Lock / audit / upgrade treat it like any other owned file (hash of generated content).
- Decision: multi-Host CI is **one workflow, one job per Host** (not one shared job), so concurrent Host CI edits stay isolated and failures are attributed per Pack.
- CI quality-gate actions call the **namespaced** Host gate (`./tools/quality/<pack>/gate.sh full`), not the composed top-level gate (so a multi-Host CI job does not run every Host).

### Host gate contract

Every Host gate (`tools/quality/<pack>/gate.sh`, or `pnpm gate:diff` / `pnpm gate:fast` / `pnpm gate` for js-ts which invoke that script) **runs every step even after a failure**, then prints a summary and exits non-zero when any step failed. Agents get the full list of broken checks in one run instead of fixing one failure per invocation.

- **Tiers:** `diff` (fast changed-file loop; optional `--base <ref>`, defaults to `HEAD` + unstaged + untracked; exits `0` immediately with `# gate:diff ok (clean)` on clean trees and skips untouched Host languages in multi-Host repos), `fast` (full read-only static checks), and `full` (`fast` + `vulns` + `coverage` ratchet).
- **Parallel step execution:** `gate-lib.sh` provides `step_parallel` + `flush_parallel` so independent read-only checks run concurrently (capped by `QUALITY_GATE_JOBS`, default `4`; `QUALITY_GATE_JOBS=1` forces serial; `--verbose` / `QUALITY_GATE_VERBOSE=1` streams serially without buffering) while emitting `✓` / `✗` lines and `# gate:<mode> FAILED: <step>…` strictly in deterministic registration order.
- **Summary line:** `# gate:<mode> FAILED: <step>…` (space-separated step names). Success: `# gate:<mode> ok` (or `# gate:diff ok (clean)` when zero files changed).
- **Step names** are short labels printed as `✓ <name> (<time>)` / `✗ <name> (<time>)` (or `==> <name>` under `--verbose`): python: `format`, `lint`, `types`, `boundaries`, `deadcode`, `secrets`, `file-size`, plus `vulns`/`coverage` on full; dart: `format`, `analyze`, `secrets`, `file-size`, `deps`, plus `vulns`/`coverage` on full; js-ts: `lint`, `secrets`, `file-size`, `graph`, `complexity`, `typecheck`, Fragment script names, plus `vulns`/`coverage` on full; kotlin-android: `format`, `secrets`, `file-size`, optional `vulns`, `gradle`, plus `coverage` on full.
- **js-ts Fragment scripts** (e.g. python `lint:py`) are appended as extra args on `gate:fast` and `gate:diff` by Desired state and become named steps inside the Host gate — not `&&`-chained after it (`gate:diff` skips `lint:py` when no Python files changed).
- **Top-level composed `tools/quality/gate.sh`** stays a thin dispatcher across Hosts (`diff|fast|full`, exiting immediately with `# gate:diff ok (clean)` on clean trees); run-all-then-summarize lives inside each Host gate so #17 (python Host) and #20 (agent hooks → top-level `gate fast`) share one contract. Coverage (#21) is another Host step inside each Host gate, not dispatcher logic.

### Local gate + hooks composition

Kit code: `scripts/packs/local.ts` orchestrates `composedLocalPlacements`; composers live beside it (`compose-gate.ts`, `compose-lefthook.ts`, `compose-editorconfig.ts`, `compose-agents.ts`, `compose-makefile.ts`, `compose-agent-hooks.ts`, `local-hosts.ts`).

- **Namespaced scripts:** Host helpers live under `tools/quality/<pack>/` (js-ts, python, dart, kotlin-android). Shared-layer scripts stay at `tools/quality/` (`gate-lib.sh`, `run-secret-scan.sh`, `install-betterleaks.sh`). Host gates source `../gate-lib.sh` for the shared run-all / summarize helpers; step lists stay per-Host.
- **Top-level `tools/quality/gate.sh`:** generated whenever a bash-gate Host (python, dart, kotlin-android) is selected. Thin dispatcher: sources `gate-lib.sh` for mode parsing, then runs each selected Host's gate in selection order (`pnpm gate:fast`/`pnpm gate` for js-ts; `./tools/quality/<pack>/gate.sh` otherwise). Keep it thin — Host gates own step logic and the failure summary (see Host gate contract).
- **Agent hooks (default on; opt out via `--no-agent-hooks`):** generated owned Placements `.claude/settings.json` (Claude Code), `.cursor/hooks.json` (Cursor), and `tools/quality/agent-hooks.sh`. Post-edit (`Edit|MultiEdit|Write` / `afterFileEdit`) formats and lint-checks only the changed file (per-Host and Python Fragment `.py`/`.pyi` via pinned `ruff` from `pins.json`) and exits `2` with diagnostics on stderr when unfixable Biome/Ruff errors remain. Stop (`Stop` / `stop`) calls the **top-level** `gate fast` contract (`./tools/quality/gate.sh fast` or `pnpm gate:fast` when js-ts alone) and exits `2` on failure so the agent is blocked with the output, with loop guards for both Claude Code (`stop_hook_active`) and Cursor (`loop_count > 0`, `status` `aborted`|`error`). Composed once for the whole selection; state persisted in the Lock file (`agentHooks`), with legacy Lock files lacking `agentHooks` and `.claude/settings.json` staying opted out on read-only `audit`/`upgrade`. Documented in `SKILL.md` and the composed `AGENTS.quality.md` section.
- **Single Host:** composed `lefthook.yml` / `.editorconfig` / `Makefile` / `AGENTS.quality.md` equal that Host's template. Several Hosts: one of each, generated.
- **Hooks:** lefthook Hosts (python, dart, kotlin-android) always get a composed `lefthook.yml` (one shared secrets command, per-Host `format-<pack>` commands, pre-push → top-level `gate.sh full`). **Decision:** when js-ts is co-selected with a lefthook Host, lefthook owns hooks (adds `lint-staged`); husky files are not placed and the js-ts wiring probe expects lefthook. js-ts alone keeps husky. python + js-ts is Fragment mode (no python lefthook).
- **`.editorconfig`:** first Host wins on duplicate section headers (including `[*]`); later Hosts contribute only new sections.
- **`AGENTS.quality.md`:** one `## Definition of Done (Mandatory Gate)` heading; multi-Host adds a short top-level-gate intro then a `### <pack>` subsection per Host body.
- **`Makefile`:** `gate` / `gate-fast` call the top-level gate; multi-Host `format` runs each Host's format script; other Host-only targets are kept under their original names (first Host wins on collisions via the Makefile body scan).

Principles:

- pre-commit: fast staged checks (Betterleaks `git --staged` + format). A hook never commits unstaged hunks: js-ts relies on lint-staged's stash; dart / kotlin-android check the staged blobs only and fail with the fix command (see their MODULE.md "Pre-commit format")
- pre-push / CI: full gate
- **every host:** secrets via the Shared layer's `tools/quality/run-secret-scan.sh`; dependency vulns via `tools/quality/run-vuln-scan.sh` on the **full** gate only; CI checks out with `fetch-depth: 0`, runs `./.github/actions/check-baseline-growth` on pull requests (skip with label `allow-baseline-growth`; see Baseline growth above), and installs Betterleaks and osv-scanner with `./.github/actions/setup-betterleaks` and `./.github/actions/setup-osv-scanner` (checksum-pinned) before the Host's own setup action; the secret-scan wrapper scans `origin/$GITHUB_BASE_REF..HEAD` in CI. Ignore policy and offline/severity decisions: `languages/shared/MODULE.md`
- **js-ts host:** husky + lint-staged when alone; pin Node via `.nvmrc` / `engines`; `engine-strict=true`; `pnpm-workspace.yaml` `allowBuilds.esbuild: true` required for rev-dep's esbuild on pnpm 12
- **python host:** lefthook; `./tools/quality/gate.sh` → `./tools/quality/python/gate.sh` (run-all + summary); uv via `setup-uv`; basedpyright via `uv run --with basedpyright==…` against the project env; coverage ratchet (pytest under coverage.py) on full
- **dart host:** lefthook; `./tools/quality/gate.sh` → `./tools/quality/dart/gate.sh`; Flutter via `subosito/flutter-action` pinned to an exact `flutter-version` (dart MODULE.md Pins); dependency_validator installed in `setup-flutter`
- **kotlin-android host:** lefthook; `./tools/quality/gate.sh` → `./tools/quality/kotlin-android/gate.sh` over Gradle `qualityFast` / `qualityFull` (from the copied-in `build-logic/quality` included build); JDK 21 + SDK licenses + `setup-gradle` + Robolectric jar cache in `setup-android`; screenshot diffs uploaded as an artifact on failure

## Pins

`pins.json` at the kit root is the single source for every pinned tool version across Packs (and kit CI linters). Templates, MODULE.md Pins tables, and REFERENCE keep version literals so concurrent Pack work stays merge-friendly; `tests/pins.test.ts` fails when any scanned literal drifts from `pins.json` (`scripts/pins.ts` `pinDrift()`). Bump: edit `pins.json`, run `./qk pins-sync` (`pnpm pins:sync`) to update every tracked site and installer SHA-256 block deterministically, and commit together.

**js-ts `package.devDependencies.json`:** `@biomejs/biome` is an **exact** pin (a caret pulled 2.6.4 and broke the gate via schema mismatch / JSON reporter churn). Other Target devDependencies (`husky`, `lint-staged`, `rev-dep`, `tsx`, `typescript`) keep **caret** ranges; `pins.json` records the floor and the range policy. Checksums (Betterleaks per-arch, shellcheck, actionlint) live next to their versions in `pins.json` and in the install/CI scripts.

## Kit CI

The kit's own `.github/workflows/ci.yml` runs on every PR (and on pushes to `main`) as one job, `kit`: `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint:templates`. It installs Betterleaks and osv-scanner with the Shared layer's install scripts, so `tests/secret-scan.test.ts` and `tests/vuln-scan.test.ts` (skipped locally without the binary / network, never under `CI`) run the real tools. All three steps run and report even when an earlier one fails. Branch protection on `main` must require the `kit` check for failures to block merge (a GitHub setting, not in the repo).

### Adoption smoke

One workflow per Host Pack (`smoke-js-ts`, `smoke-python`, `smoke-dart`, `smoke-kotlin-android`) proves scaffold → apply → Post-apply wiring → green `audit` (including wiring probes) → green `gate full`. Logic lives in `scripts/smoke.ts` / `scripts/smoke/` (`HOST_SMOKES`); CI jobs are thin wrappers (`pnpm smoke -- --pack <id>`). `pnpm test` stays fast: it only covers the Host smoke registry and orchestrator seams (`tests/smoke.test.ts`), never a real Pack smoke.

**Path filters (PR):** each smoke runs when that Pack's templates change, or when Shared-layer templates / smoke scripts / apply·audit·desired-state·packs / `package.json` / that workflow file change. Unrelated Pack PRs do not pay the smoke cost. **Schedule:** weekly Monday (staggered crons) to catch upstream Vite / Flutter / AGP breakage even when no Pack PR lands. **python:** `scripts/smoke/python.ts` (`uv init`) + `.github/workflows/smoke-python.yml`. **kotlin scaffold:** Empty Activity–shaped Compose app at `compileSdk` 36 + Compose BOM 2026.06.01 (2026.09+ needs platform 37); bootstraps the Gradle wrapper via `QUALITY_KIT_GRADLE_BIN` or the cached 9.8.2 dist.

`pnpm lint:templates` (`scripts/lint-templates.ts`) exits 1 on any finding and 2 when a linter is missing:

- **shellcheck** at default severity (style and info included) with `-x -P SCRIPTDIR` on every `*.sh` under `languages/*/templates` (Packs and the Shared layer). Husky hooks (`.husky/*`, no shebang) are linted with `-s sh`.
- **actionlint** on the kit's own workflows, on each Pack's template workflows inside a throwaway `git init` copy of the Shared layer's and that Pack's `.github`, and on every multi-Host **composed** workflow (pairs and all three) with each selected Host's actions present, so `uses: ./.github/actions/…` resolves to the composite actions a Target gets (input names checked). actionlint silently skips a local action it cannot find. actionlint also shellchecks workflow `run:` steps.
- Not covered: shell in composite action `run:` steps (neither tool lints it). Extract to a script under the Pack's templates to get coverage.
- Pins: shellcheck 0.11.0 and actionlint 1.7.12 (see `pins.json`), downloaded in CI and checked against sha256 pinned in the workflow (ubuntu's preinstalled shellcheck is older). Bump version and hash in `pins.json` and the workflow together.
- Findings are fixed, not suppressed. If a suppression is unavoidable, use an inline `# shellcheck disable=SCxxxx # <reason>` on the line, never a file- or CLI-wide exclusion.
- Linter-backed tests in `tests/lint-templates.test.ts` skip locally when shellcheck/actionlint are not on PATH, but never when `CI` is set.
