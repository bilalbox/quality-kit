---
name: quality-gates
description: Copy-in quality gates by language pack. Invoke to audit or adopt.
disable-model-invocation: true
---

# Quality gates

Language packs live under `languages/`. Workflows: **audit**, **adopt**, **upgrade**, **new**.

Always run kit CLIs from **`~/mycode/quality-kit`** (this skill is a symlink to that repo, installed for both Cursor at `~/.agents/skills/quality-gates` and Claude Code at `~/.claude/skills/quality-gates` — keep both links when changing the install).

## Bare invoke

When the user says `/quality-gates` with no workflow:

1. Run **audit** (read-only) against the current workspace Target.
2. Summarize Host vs Fragment packs, gaps, and warnings.
3. Ask whether to **adopt** (and which packs) before mutating the Target.

Do not apply or edit the Target until the user confirms adopt (or an explicit pack set).

## Quick start

```bash
# From ~/mycode/quality-kit:
./qk audit --target ~/mycode/<repo>
./qk adopt --target ~/mycode/<repo>                          # end-to-end legacy adoption (default)
./qk adopt --target ~/mycode/<repo> --profile greenfield     # greenfield defaults (complexity 15, coverage 80, exactOptionalPropertyTypes)
./qk adopt --target ~/mycode/<repo> --packs js-ts,python
./qk adopt --target ~/mycode/<repo> --packs dart
./qk adopt --target ~/mycode/<repo> --packs kotlin-android
./qk apply --target ~/mycode/<repo> --wire                   # deterministic file copy + merges/codemods without install/gate
./qk apply --target ~/mycode/<repo> --python                 # force-add python Fragment
./qk apply --target ~/mycode/<repo> --no-agent-hooks         # opt out of Agent hooks (persisted in lock file)
./qk upgrade --target ~/mycode/<repo> --dry-run
```

### Pack selection

- **Detect** when `--packs` omitted: Host/Fragment signals in the Target.
- **Override** with `--packs a,b` (recommended when detect is noisy).
- `--python` force-adds the python Pack (Host alone, or Fragment onto js-ts).

| Pack | Kind | Detect |
| --- | --- | --- |
| `js-ts` | Host | Root `package.json` with real deps (Flutter stub JSON ignored) |
| `dart` | Host | `pubspec.yaml` within depth 3 |
| `kotlin-android` | Host | Root `settings.gradle(.kts)` + AGP referenced in root build / settings / `gradle/libs.versions.toml` (Flutter `android/` ignored) |
| `python` | Host alone; Fragment → **js-ts** when co-selected | Root `pyproject.toml`, or `.py` outside helper dirs (`tool`, `tools`, `scripts`, `script`, `bin`) |
| `rust` | (stub) | `Cargo.toml` — detect only; no templates yet |

**Flutter / Dart with helper scripts:** prefer `--packs dart`. Incidental `tool/*.py` must not pull in python; force with `--python` only for a real Python product surface.

**python Host vs Fragment:** without `js-ts`, python is a Host (uv gate, lefthook, CI, Shared layer). With `js-ts`, it is a Fragment (`lint:py` on `gate:fast` once).

## Hosts vs after-apply

Each Pack owns its post-apply steps: the `## Post-apply` list in its `MODULE.md`. `apply` prints exactly that list per selected Pack under "Next"; do not restate the steps elsewhere.

## Agent hooks

Enabled by default on fresh `apply` (opt out with `--no-agent-hooks`, persisted in `.quality-kit.lock.json` so subsequent `audit`/`upgrade`/`apply` runs honor it). Places multi-harness project hooks for Claude Code and Cursor that enforce the Definition of Done (see composed `AGENTS.quality.md`):

- **Post-edit** (Claude Code `PostToolUse` on `Edit|MultiEdit|Write`; Cursor `afterFileEdit`): formats and lint-checks **only the edited file**, routed by extension to each selected Host and Fragment (Biome for js-ts; pinned `ruff format` + `ruff check --fix` for python Host and Fragment `.py`/`.pyi`; `run-format.sh --fix <file>` for dart / kotlin-android). Unfixable Biome/Ruff errors exit `2` with diagnostics on stderr immediately on the edit turn.
- **Stop** (Claude Code `Stop`; Cursor `stop`): runs the **top-level** `gate fast` (`./tools/quality/gate.sh fast` when a bash-gate Host is selected, else `pnpm gate:fast`) — never a Host-namespaced `tools/quality/<pack>/gate.sh`. A failing gate exits `2` so the agent is blocked with the failure output; loop guards (`stop_hook_active`, Cursor `loop_count > 0` / `status` `aborted`|`error`) prevent infinite loops.

Files: `.claude/settings.json`, `.cursor/hooks.json`, and `tools/quality/agent-hooks.sh` (owned, composed once for the whole selection). Legacy Targets with a pre-existing Lock file lacking `agentHooks` and `.claude/settings.json` stay opted out on read-only `audit`/`upgrade` until opting in with `--agent-hooks`.

## Packs

Before pack-specific steps, **read** each selected pack's module:

- [languages/js-ts/MODULE.md](languages/js-ts/MODULE.md)
- [languages/python/MODULE.md](languages/python/MODULE.md)
- [languages/dart/MODULE.md](languages/dart/MODULE.md)
- [languages/kotlin-android/MODULE.md](languages/kotlin-android/MODULE.md)
- [languages/rust/MODULE.md](languages/rust/MODULE.md) (stub)
- [languages/shared/MODULE.md](languages/shared/MODULE.md) (Shared layer every Host composes: secrets, dependency vulns)

## Drift playbook

`apply` never overwrites existing files; `upgrade` overwrites only stale owned files. Audit groups files by Placement kind (see `GLOSSARY.md`):

- **owned** — Target content ≠ template. The Lock file (`.quality-kit.lock.json`, written by apply and upgrade) says why: **stale** = untouched since apply, the kit moved on (run **upgrade**); **customized** = edited in the Target (Keep or Merge); **drift** = no recorded hash, provenance unknown (no lock file: re-run apply). Use the steps below.
- **seed** — tune freely; only **missing** or **invalid** (JSON no longer parses) is a gap.
- **merge-into** — **unmerged** means the destination lacks the kit's markers (e.g. `AGENTS.md` has no `## Definition of Done (Mandatory Gate)` section). Merge the fragment in; you may then delete the fragment file.

For each customized or drift owned path (the ones upgrade lists under "Merge by hand"), pick one deliberately:

1. **Keep** — Target policy wins; leave as-is (audit will keep reporting it as customized or drift).
2. **Merge** — fold useful template rules into the existing file by hand.
3. **Replace** — back up, then copy the template over (human/agent deliberate; not `apply`). Re-run `apply` afterwards so the Lock file records the new content.

Common dart case: stock `analysis_options.yaml` (`flutter_lints` for Flutter apps, `lints` for pure Dart packages) vs kit defaults — usually **merge** (keep the include; adopt kit strict modes, `analyzer.exclude` and linter rules — see dart MODULE.md "Analysis" for legacy adoption).

Common kotlin-android case: an existing `config/detekt/detekt.yml` — **merge** the kit's Compose rules section and Composable/Preview exemptions into it.

## Workflows

### Audit

1. `./qk audit --target <repo>` (read-only).
2. Report packs (with host/fragment roles), file gaps by Placement kind (owned missing/stale/customized/drift, seed missing/invalid, merge-into unmerged), script gaps (js-ts), unwired Wiring probes with their printed fixes, orphan-Fragment warnings.
3. Done when the report lists every gap; do not modify the Target.

### Adopt (existing repo)

1. Prefer a clean working tree; work on a branch. If WIP must stay, isolate quality-gate files in the adopt commit.
2. Run `./qk adopt --target <repo>` (pass `--packs ...` to override detection; defaults to `--profile legacy`, pass `--no-install` or `--no-seed-baselines` to skip those phases, `--full` to run `gate full`).
   - `adopt` deterministically runs `apply --wire` (Derived Seeds, fenced `AGENTS.md` merge, `tools/quality/quality.mk` + `-include` in `Makefile`, `.npmrc`/`pnpm-workspace.yaml`/`pyproject.toml`/`gradle.properties` merges, stock Dart `analysis_options.yaml` upgrade, Kotlin/Android Gradle wiring codemods, and `.quality-kit.lock.json` refresh in one pass), installs deps/hooks, runs safe formatters, seeds legacy baselines, and runs `audit` + `gate`.
3. Fix any remaining unbaselinable code errors reported in the `adopt` summary and commit `.quality-kit.lock.json` with the quality-gate files.
4. Done when `./qk audit --target <repo>` and the Host full gate (`pnpm gate` or `./tools/quality/gate.sh full`) are green.

#### Kotlin / Android (Jetpack Compose) happy path

```bash
./qk audit --target ~/mycode/<repo> --packs kotlin-android
# branch, then:
./qk adopt --target ~/mycode/<repo> --packs kotlin-android
```

#### Dart / Flutter happy path

```bash
./qk audit --target ~/mycode/<repo> --packs dart
# branch, then:
./qk adopt --target ~/mycode/<repo> --packs dart
```

### Upgrade (after the kit's templates moved on)

1. Requires a prior apply (the Target has `.quality-kit.lock.json`); otherwise run **Adopt** first. Prefer a clean working tree on a branch.
2. `./qk upgrade --target <repo> --dry-run` (reuses persisted `packs`, `profile`, `agentHooks` from the Lock file). Review the `would update` list.
3. `./qk upgrade --target <repo>`. It overwrites **stale** owned files (including `tools/quality/quality.mk`) and updates the fenced `<!-- quality-kit:start -->` … `<!-- quality-kit:end -->` block inside `AGENTS.md` in place while preserving surrounding sections; it never touches customized or drift owned files, seeds, other merge-into destinations, or `package.json`, and never creates files.
4. For each path under `## Merge by hand`, apply the Drift playbook (Keep / Merge / Replace). For paths under `## Missing`, run apply.
5. Run `./qk audit --target <repo>`, then the Host gate; commit the updated files with `.quality-kit.lock.json`.
6. Done when audit shows no stale owned files and every remaining customized/drift path was decided deliberately.

### New (greenfield)

1. Create the app (`pnpm create vite`, `uv init`, `flutter create`, an Android Studio / AGP Compose template, or equivalent).
2. Run `./qk adopt --target <repo> --profile greenfield --full` (`--profile greenfield` sets `biome.complexity.json` `maxAllowedComplexity: 15`, `baselines/coverage.json` `floor: 80`, and wires `extends: "./tsconfig.base.json"` + `exactOptionalPropertyTypes: true` into `tsconfig.json`).
3. Done when `audit` and the pack full gate are green.

## Reference

- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- Shared ratchet / Desired state / apply / CI: [REFERENCE.md](REFERENCE.md)
- Adoption specs (examples): [sim-iq#296](https://github.com/bilalbox/sim-iq/issues/296), [lenses#2](https://github.com/bilalbox/lenses/issues/2), [taseel#7](https://github.com/bilalbox/taseel/issues/7), [arcgym#23](https://github.com/bilalbox/arcgym/issues/23)
