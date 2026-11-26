# Quality kit

Copy-in quality gates organized by language pack. Apply moves a target repo toward a Desired state; audit reports how a target differs from it.

## Language

**Pack**:
A language-specific set of quality-gate templates and rules that can be selected for a Target (js-ts, python, rust, dart, kotlin-android).
_Avoid_: language module, plugin, recipe

**Host Pack**:
A Pack that owns a standalone quality-gate story for a Target (CI, hooks, gate entrypoint, root templates). Today: js-ts, python, dart, kotlin-android. python is Host when `js-ts` is not selected; see Fragment Pack.
_Avoid_: primary pack, base pack

**Fragment Pack**:
A Pack that only contributes pieces into a Host Pack’s Desired state (extra templates, gate fragments). Today: python onto js-ts (same Pack id; `contribute` switches on selection — Host alone, Fragment when js-ts is co-selected). Selection-dependent kind is `effectiveKind(id, selected)` in kit code; static `Pack.kind` stays `host`.
_Avoid_: addon, plugin, extension pack

**Shared layer**:
Templates every Host Pack composes into its Contribution (secrets, vuln scan, coverage ratchet, Host gate helpers such as `gate-lib.sh`), placed once however many Hosts are selected. Not a Pack: it is never selected or detected on its own. Lives in `languages/shared/`. python composes it only in Host mode.
_Avoid_: common pack, base layer, shared pack

**Desired state**:
The complete inventory of files, placements, and package.json expectations that selected Packs imply for a Target.
_Avoid_: plan, projection, conformance checklist, expected layout

**Contribution**:
What one selected Pack adds toward Desired state (root placements, optional package-scoped placements, optional package.json pieces).
_Avoid_: delta, patch, fragment (reserved for Fragment Pack)

**Placement**:
One template file (or generated content) mapped to a path in the Target, contributed by a Pack. Every Placement has a Placement kind.
_Avoid_: copy path, template entry

**Placement kind**:
How audit judges a Placement. One of three:
- **owned**: kit-owned; the Target copy must match the Desired content (template file or generated `content`), so drift is meaningful. The Lock file splits drift into stale vs customized.
- **seed**: copied once, then the Target owns it; audit checks presence (and that JSON seeds parse), never content.
- **merge-into**: the kit's content must appear in a destination file (`AGENTS.quality.md` → `AGENTS.md`); audit checks the destination for the kit's markers. The destination may be the placed path itself when a Target usually brings its own file (`pyproject.toml`, `Makefile`).
_Avoid_: file type, mode, policy

**Generated Placement**:
An owned Placement whose Desired content is computed at Desired-state time (`content` string) rather than read from a template file. Today: the composed `.github/workflows/ci.yml`, top-level `tools/quality/gate.sh`, `tools/quality/quality.mk`, `lefthook.yml`, `.editorconfig`, `AGENTS.quality.md` (fenced), and thin `Makefile` include for selected Host Packs.
_Avoid_: virtual placement, synthetic template

**Derived Seed**:
A **seed** Placement whose initial content is computed from inspecting the Target (and **Adoption profile**) at Desired-state time rather than copied verbatim from a static template. Today: Python `tach.toml` (detected `src/<pkg>` or flat package layout), js-ts `biome.complexity.json` and `rev-dep.config.json` (workspace/source-root detection + profile complexity cap), and Shared-layer `baselines/coverage.json` (profile coverage floor).
_Avoid_: dynamic seed, generated template, smart seed

**Namespaced Host scripts**:
Each Host Pack's bash gate helpers live under `tools/quality/<pack>/` so multiple Hosts coexist (python, dart, kotlin-android). Shared-layer scripts stay at `tools/quality/` (`run-secret-scan.sh`, `install-betterleaks.sh`). The composed top-level `tools/quality/gate.sh` dispatches to every selected Host.
_Avoid_: pack scripts dir, quality subfolder

**Agent hooks**:
Default-on owned Placements (opt out via `--no-agent-hooks`, persisted in the Lock file) that wire coding-agent harnesses to enforce the Definition of Done: Claude Code project settings (`.claude/settings.json`), Cursor hooks (`.cursor/hooks.json`), and `tools/quality/agent-hooks.sh`. Post-edit formats and lint-checks only the changed file (including Python Fragment `.py`/`.pyi` files) and surfaces unfixable diagnostics immediately; Stop runs the top-level `gate fast` and blocks on failure.
_Avoid_: AI hooks, IDE hooks (git hooks stay lefthook/husky)

**Lock file**:
`.quality-kit.lock.json` at the Target root (`version: 1`), written by apply and upgrade: the kit revision of the most recent run, persisted Target selection metadata (`packs`, `profile`, `agentHooks`), and a hash of each **owned** Placement as the kit last wrote it. Audit and upgrade read the persisted selection when CLI flags are omitted, and audit uses the file hashes to tell an owned file that is **stale** (untouched since apply; the kit Desired content moved on, so it is safe to update) from one that is **customized** (edited in the Target since apply). An owned file equal to the Desired content is **current**.
_Avoid_: lockfile (reserved for package-manager lockfiles), manifest, state file

**Adoption profile**:
A Target-level mode (`greenfield` or `legacy`, set via `--profile` and persisted in the Lock file) describing whether the Target starts clean or carries pre-existing debt to baseline. Defaults to `legacy` when omitted from both CLI flags and the Lock file.
_Avoid_: mode, preset, strictness level

**Wiring probe**:
An audit check, contributed by a Pack, that the Target actually runs its gate beyond having the files: hooks installed, build plugins applied, scripts the gate calls present. A failing probe is a gap and comes with the fix.
_Avoid_: health check, doctor (the kotlin-android `doctor.sh` checks the machine, not the Target)

**Target**:
The repository path that apply mutates or audit inspects.
_Avoid_: project, repo (when meaning the path under `--target`)
