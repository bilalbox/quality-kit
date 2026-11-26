# Pack: js-ts

Detect: `package.json` at target root. Templates: `languages/js-ts/templates/`.

`pnpm gate:diff` / `pnpm gate:fast` / `pnpm gate` invoke `tools/quality/js-ts/gate.sh`, which runs independent read-only checks in parallel (`step_parallel` / `flush_parallel`, capped by `QUALITY_GATE_JOBS`, deterministic output order) then summarizes failures (REFERENCE.md Host gate contract). `pnpm gate:diff` checks only changed/untracked files (Biome + `secrets --diff` + `file-size` + incremental `typecheck`, exiting immediately on clean trees). Fragment Pack scripts are extra args on `gate:fast` / `gate:diff`, not a trailing `&&` chain.

## Tools

| Concern | Tool | Notes |
| --- | --- | --- |
| Format + lint | **Biome** | Defaults only (tabs, double quotes). One config across repos. Gate fails on any diagnostic; `pnpm fix` applies safe fixes (see Biome diagnostics). Also the type-aware linter (see Type-aware lint). |
| Types | **`tsc -b`** | Extends `tsconfig.base.json` (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, …; see tsconfig strictness). |
| Secrets / leaks | **Betterleaks v1** | From the Shared layer: pre-commit staged guard, `gate:fast`, CI. Pin 1.x until v2 is stable. |
| Dependency vulns | **osv-scanner** | From the Shared layer: `pnpm lint:vulns` on `pnpm gate` (full only). |
| Graph / dead code / clones | **rev-dep** | Replaces knip, madge, dependency-cruiser, jscpd. Built-in baseline. |
| Cognitive complexity | **Biome overlay + shared ratchet** | Shared `tools/quality/ratchets/`; shrink-only + `biome-ignore` ban. |
| Coverage | **c8 + shared coverage ratchet** | full gate (`lint:coverage`); `baselines/coverage.json` |

## Secrets (Betterleaks)

Config, wrapper, install and CI step come from the Shared layer: see [languages/shared/MODULE.md](../shared/MODULE.md). Betterleaks is a Go binary on PATH, not an npm dep.

- **Wiring**: `pnpm lint:secrets` = `bash tools/quality/run-secret-scan.sh`. Alone, `.husky/pre-commit` runs `pnpm lint:secrets -- --staged` before `lint-staged`; `pnpm gate:fast` runs it over the working tree. Co-selected with dart/kotlin-android, composed lefthook owns hooks (shared secrets + `pnpm exec lint-staged`); husky files are not placed.
- **Pack allowlist** (`.betterleaks.d/js-ts.toml`): `baselines/`, `.rev-dep.*.json`, `.dev.vars*`, `.wrangler/`, plus the `retell-key-prefix` rule for bare `key_[a-f0-9]{28}` literals (built-in Retell rule still needs a nearby `retell` keyword). Test sources are scanned.
- **v2 later:** CLI/config differ (stdin patch hooks, explicit `--config`, ignore-file model). Revisit when v2.0.0 is stable; keep this pack on 1.x until then.

## Dependency vulns (osv-scanner)

Config, wrapper, install and CI step come from the Shared layer: see [languages/shared/MODULE.md](../shared/MODULE.md). `pnpm lint:vulns` = `bash tools/quality/run-vuln-scan.sh`; `pnpm gate` runs it (not `gate:fast`).

## Biome diagnostics

- **Gate:** `pnpm lint` runs `scripts/ratchets/run-biome.ts` (`biome check --reporter=json .`). Any **error, warning or info** diagnostic fails unless baselined. Info counts too: a passing gate means zero outstanding Biome diagnostics. Biome's own `--error-on-warnings` would let info through and cannot baseline, hence the wrapper.
- **Fix:** `pnpm fix` = `biome check --write .`, safe fixes repo-wide. Failure output names it. It exits non-zero while error-level diagnostics remain; the gate is the judge.
- **Baseline:** `baselines/biome-diagnostics.json`, shared ratchet contract (REFERENCE.md). Finding ID `file|rule` (e.g. `src/a.ts|lint/suspicious/noExplicitAny`), score = occurrences of that rule in that file. No line numbers, so unrelated edits don't churn IDs; more occurrences = score regression. Greenfield keeps it empty. The file must not be named `biome.json`: Biome loads any nested `biome.json` as config.
- **Never baselinable:** format, assist (organize imports) and parse diagnostics. They fail outright and block `--update`; `pnpm fix` clears the fixable ones.
- **Pre-commit:** lint-staged keeps `biome check --write` on staged files (safe fixes; exits 0 on warnings). The gate is the enforcement.
- **Pin:** `@biomejs/biome` is pinned **exactly** (`2.6.3`, matching `$schema` in `biome.json` / `biome.complexity.json`). A caret range installed 2.6.4, whose schema-mismatch diagnostic then fails the gate; the JSON reporter is also unstable across patches. Bump `biome` in `pins.json`, the dependency, and both `$schema` URLs together.
- **Generated files:** `pnpm-lock.yaml` is excluded in `biome.json` (Biome 2.6 formats YAML and would rewrite it).

### Unsafe-fix policy

Neither the `fix` script nor hooks ever pass `--unsafe`. Unsafe fixes that are mechanical and high-volume in legacy code are promoted to safe per rule in `biome.json` (`"fix": "safe"`), so `pnpm fix`, lint-staged and editors apply them:

| Rule | Why auto-apply is acceptable |
| --- | --- |
| `correctness/noUnusedImports` | Removes unused import specifiers. Only risk: dropping a module's load-time side effect when every specifier is unused; typecheck + tests catch it. |
| `style/useTemplate` | Concatenation → template literal. Only differs for objects whose `valueOf` and `toString` disagree. |

Everything else with an unsafe fix needs human review, e.g. `noUnusedVariables` (its fix prefixes `_`, i.e. silences), `noDoubleEquals`, `useOptionalChain` (changes falsy results), `useNodejsImportProtocol` (breaks browser polyfills like `events`/`buffer`). Apply one rule at a time on named paths and review the diff:

```bash
pnpm exec biome check --write --unsafe --only=lint/suspicious/noDoubleEquals src/legacy
```

Promoting another rule is a pack decision recorded here, not a per-repo tweak.

### Legacy adoption

1. `pnpm fix`, then commit that alone (one-off repo-wide safe-fix commit).
2. `pnpm lint -- --update` baselines what needs manual work (refused under `CI=true` and while format/assist/parse diagnostics remain). Commit the baseline.
3. Shrink: fixed rows fail as stale until pruned with `pnpm fix` or `pnpm lint -- --prune`; new or extra occurrences fail.

Do not turn rules off or down in `biome.json` to adopt; no blanket rule-disable.

## Type-aware lint

Biome's own type-aware rules (`types` domain, nursery group at 2.6.3), enabled as errors in `biome.json`:

| Rule | Catches |
| --- | --- |
| `nursery/noFloatingPromises` | Promise neither awaited, returned, `.catch`-ed nor `void`-ed |
| `nursery/noMisusedPromises` | Promise where a void callback or a condition is expected (`forEach(async …)`, `if (promise)`) |
| `nursery/noUnsafeReturn` | `any` returned from a typed function (`return JSON.parse(raw)`) |
| `nursery/useExhaustiveSwitchCases` | `switch` over a union missing a member |

They run inside `pnpm lint`, so `gate:fast`, `pnpm fix`, lint-staged, editors and the Biome diagnostics ratchet all apply unchanged. Legacy findings baseline like any other rule (`src/a.ts|lint/nursery/noFloatingPromises`); see Legacy adoption above. Intentional fire-and-forget is `void promise` or `.catch(...)`, never `biome-ignore`. Their fixes are unsafe and not promoted (see Unsafe-fix policy), so `pnpm fix` never rewrites them: fix by hand.

See [ADR-0001](../../docs/adr/0001-js-ts-biome-type-aware-and-ts7.md) for the Biome vs oxlint vs typescript-eslint benchmark, excluded rules, `tsconfig` strictness rationale, and TypeScript 7 tooling history.

## tsconfig strictness

`tsconfig.base.json` is owned (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `incremental: true` with `*.tsbuildinfo` excluded in `.gitignore` and `biome.json` for fast warm `tsc -b` runs). For greenfield repos, also enable `"exactOptionalPropertyTypes": true` in the Target's own `tsconfig.json` (see `SKILL.md` New).

## Complexity

- Finding ID: `file|functionName`, with `|line` when anonymous or ambiguous.
- **`biome-ignore` for `noExcessiveCognitiveComplexity`** → fail (extract helpers instead).
- **Legacy adopt:** `maxAllowedComplexity: 25` (template default); seed baseline, then shrink.
- **New repos:** set to **15**.
- Scan roots: edit `COMPLEXITY_ROOTS` in `run-complexity.ts` and matching `biome.complexity.json` `files.includes`.

## rev-dep gotchas

- Prefer `rev-dep config run` (one pass) over individual CLI commands.
- `baselineSnapshotPath` must be set in config; **create the file only via** `pnpm lint:graph -- --update-snapshot`. Do not commit an empty `{}` placeholder — rev-dep rejects it.
- Duplicates use `.rev-dep.duplicates.json` (same update flag).
- Wrap updates through `scripts/run-rev-dep.ts` so CI refuses `--update-snapshot`.
- Tune `prodEntryPoints` / `devEntryPoints` per repo. False-positive unused modules: set `excludeModules`, `filesWithBinaries`, `pkgJsonFieldsWithBinaries`.
- `ignoreTypeImports: true` on cycles avoids type-only loops; runtime cycles still fail.

## CI

- Gate action: `.github/actions/js-ts-quality-gate/` (namespaced so multi-Host Targets can place every Host's gate).
- Workflow template `templates/.github/workflows/ci.yml` is a composition input; Desired state places a generated `.github/workflows/ci.yml` (see REFERENCE.md "CI composition"). Single-Host Targets get this template verbatim.

## Pins

Source: kit-root `pins.json` (see REFERENCE.md "Pins").

| Tool | Pin |
| --- | --- |
| `@biomejs/biome` | **exact** `2.6.3` (also `$schema` in `biome.json` / `biome.complexity.json`) |
| `husky`, `lint-staged`, `rev-dep`, `tsx`, `typescript` | **caret** floors in `pins.json` / `package.devDependencies.json` |
| Betterleaks | Shared layer pin (languages/shared/MODULE.md) |

**Caret vs exact:** only Biome is exact — a caret installed 2.6.4 and broke the gate (schema mismatch + JSON reporter). Other Target devDependencies stay caret ranges so routine patch/minor bumps do not require a kit commit; floors still live in `pins.json` and the sync test checks the declared range string.

## Placement kinds

Everything not listed is **owned** (audit reports drift). Shared-layer files: see [languages/shared/MODULE.md](../shared/MODULE.md).

- **seed:** `biome.complexity.json`, `rev-dep.config.json`, `baselines/complexity.json`, `baselines/biome-diagnostics.json`, `.gitignore` (coverage baseline is Shared-layer seed)
- **merge-into:** composed `AGENTS.quality.md` → `AGENTS.md` (`## Definition of Done (Mandatory Gate)`); `pnpm-workspace.yaml` → itself (`esbuild: true`); `.npmrc` → itself (`engine-strict=true`)
- **generated (owned):** `.editorconfig` (and `AGENTS.quality.md`); with a lefthook Host also the composed top-level gate / lefthook / Makefile (see REFERENCE.md "Local gate + hooks composition"); Target `.github/workflows/ci.yml` from this Host's workflow template when js-ts is the only CI Host, or composed with other Hosts' jobs when several are selected.

## Wiring probes

audit checks (see REFERENCE.md "Wiring probes"):

- **git hooks installed (husky)**: when js-ts is alone, `core.hooksPath` points under `.husky/` with executable `pre-commit` and `pre-push` (set by `pnpm install` through the `prepare: husky` script). Co-selected with a lefthook Host, the probe expects lefthook instead.
- **package.json has a test script**: `lint:coverage` / full gate run tests under c8. Any non-empty `test` script passes; the kit does not judge its content.

## Post-apply

`apply` prints this list as its "Next" output, so it is the only copy of these steps. Keep each step on one line.

1. Adjust `rev-dep.config.json` entry points / `moduleBoundaries`.
2. If `pnpm-workspace.yaml` already existed, merge `allowBuilds.esbuild`.
3. Install Betterleaks v1 and osv-scanner on the host (see languages/shared/MODULE.md).
4. `pnpm install`.
5. Seed complexity: `pnpm lint:complexity -- --update`.
6. Seed rev-dep: `pnpm lint:graph -- --update-snapshot` (creates `.rev-dep.*.json`; do not hand-write).
7. Seed coverage: `pnpm lint:coverage -- --update` (requires a working `test` script; legacy may set `baselines/coverage.json` `floor` to 0 first).
8. Merge `AGENTS.quality.md` into `AGENTS.md`.
9. Biome cleanup: `pnpm fix` as a one-off commit, then baseline the rest with `pnpm lint -- --update` (see Biome diagnostics → Legacy adoption).
