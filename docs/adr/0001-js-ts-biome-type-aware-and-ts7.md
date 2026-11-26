# ADR-0001: JS/TS Type-Aware Lint (Biome), `tsconfig` Strictness, and TS7 Compatibility

- **Status:** Accepted (2026-11; Biome 2.6.3, TypeScript 7.0.2)
- **Pack:** `js-ts`

## Context

The `js-ts` Pack needed type-aware lint rules (floating/misused promises, unsafe returns, exhaustive switches), strict TypeScript compiler flags shared across greenfield and legacy Targets, and graph/dead-code analysis compatible with TypeScript 7 (`typescript-go`).

## Decision

### 1. Type-aware lint: Biome nursery rules only

Use Biome's built-in type-aware rules (`nursery/noFloatingPromises`, `nursery/noMisusedPromises`, `nursery/noUnsafeReturn`, `nursery/useExhaustiveSwitchCases`) in `biome.json`. Do **not** ship `oxlint` or `typescript-eslint`.

#### Benchmark (14-defect sample + sim-iq: 823 TS files, ~249k lines, 16 cores, WSL2)

| | Biome type-aware (chosen) | oxlint `--type-aware` (oxlint 1.90 + oxlint-tsgolint 7.0) | typescript-eslint 8.72 type-checked |
| --- | --- | --- | --- |
| Rule coverage | 11/14 sample defects. Misses floating promises from some library `.d.ts` (`readFile` from `node:fs/promises`), unnecessary conditions and `any` assignment/argument (no rules yet) | 13/14 (also missed `readFile`); has `no-unnecessary-condition`, `no-unsafe-*` | 14/14; reference implementation |
| Speed on sim-iq | 0.29 s → 0.45 s for the whole Biome lint (same process) | 4–6 s extra | 55 s with an 8 GB heap; out of memory after 79 s at Node's default heap |
| Findings on sim-iq | 26, floating ones all real; one `useAwaitThenable` false positive | 542 (299 `await-thenable`, mostly noise from multi-tsconfig resolution) | 80 rule findings plus files outside every tsconfig reported as errors |
| TS7 | Own type inference; no TypeScript dependency | Built on typescript-go; compatible by design, still preview | Peer `typescript <6.1.0`: breaks under TS7 |
| Config burden | Four lines in existing `biome.json`; existing ratchet; zero overlap | Two native devDeps, `.oxlintrc.json`, second ratchet collector, tsconfig discovery per repo | ESLint + typescript-eslint, `projectService`, disable non-type-aware rules, heap tuning, second ratchet |

- **Excluded Biome rules:** `useAwaitThenable` (false positive on optional generic `=> Promise<void>` callbacks), `useStrictBooleanExpressions` (style-heavy), and narrower `types` rules (`noUnsafePlusOperands`, `noBaseToString`, `noUnsafeUnaryMinus`).
- **Nursery caveat:** Biome nursery rules can graduate between minors (`lint/nursery/X` → `lint/<group>/X`). Exact Biome pinning prevents silent drift; bump commits move the config key and rename baseline rows.
- **Overlap with `tsc`:** `TS2801` overlaps `noMisusedPromises` on `if (promise)`; `TS2366` overlaps `useExhaustiveSwitchCases` on non-void functions without trailing return.
- **Revisit trigger:** Only after `oxlint --type-aware` exits preview, and then only for rules Biome lacks (`no-unnecessary-condition`, `no-unsafe-assignment`, `no-unsafe-argument`) — never as a second full linter.

### 2. `tsconfig.base.json` strictness flags

Because `tsc` errors cannot be baselined and `tsconfig.base.json` is owned across greenfield and legacy Targets:

| Flag | Decision | Rationale |
| --- | --- | --- |
| `noImplicitOverride` | On in base | Catches silent override breaks; no Biome equivalent; mechanical fix (`override`). |
| `exactOptionalPropertyTypes` | Greenfield only (Target `tsconfig.json`) | Too noisy in legacy code with no baseline mechanism. |
| `noPropertyAccessFromIndexSignature` | Rejected | Contradicts Biome's `useLiteralKeys` (`env.HOME` vs `env["HOME"]`). |
| `noUnusedLocals`, `noUnusedParameters` | Rejected | Duplicates baselinable Biome `noUnusedVariables` / `noUnusedFunctionParameters`. |

### 3. TypeScript 7 graph tooling & exact Biome pin

- **Graph/dead-code:** Use `rev-dep` instead of `madge` / `dependency-cruiser` (which required patches under TS7 after `ts.sys` removal). Do not reintroduce `madge`, `dependency-cruiser`, or `typescript-eslint`.
- **Exact vs caret pins:** Only `@biomejs/biome` is pinned exact (matching `$schema` URLs; a patch bump broke schema validation and JSON reporter stability). Other Target devDependencies stay caret ranges.
