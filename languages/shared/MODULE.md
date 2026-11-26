# Shared layer

Not a Pack: templates every Host Pack (js-ts, python, dart, kotlin-android) composes into its Contribution. Templates: `languages/shared/templates/`. Adapter: `scripts/packs/shared.ts`.

Shared Placements carry `shared: true`, resolve their template here (`templatePath` in `scripts/kit-fs.ts`), and are placed once however many Hosts are selected: every Host contributes the same template, so the overlap guard treats it as an identical overlap, not a collision. apply and audit label them `[shared]`.

| Path | Kind |
| --- | --- |
| `.betterleaks.toml` | owned |
| `.betterleaksignore` | seed |
| `.github/actions/setup-betterleaks/action.yml` | owned |
| `.github/actions/check-baseline-growth/action.yml` | owned |
| `.github/actions/setup-osv-scanner/action.yml` | owned |
| `osv-scanner.toml` | seed |
| `tools/quality/install-betterleaks.sh` | owned |
| `tools/quality/install-osv-scanner.sh` | owned |
| `tools/quality/gate-lib.sh` | owned |
| `tools/quality/run-secret-scan.sh` | owned |
| `tools/quality/check-baseline-growth.sh` | owned |
| `tools/quality/run-vuln-scan.sh` | owned |
| `tools/quality/run-coverage-ratchet.sh` | owned |
| `tools/quality/run-file-size-ratchet.sh` | owned |
| `tools/quality/ratchets/*` (`compare.py`, `compare.ts`, `run-tool.ts`) | owned |
| `baselines/coverage.json` | seed |
| `baselines/file-size.json` | seed |

Each Host adds its own **Pack allowlist**, `.betterleaks.d/<pack>.toml` (owned), from its own templates.

## Secrets (Betterleaks)

Betterleaks **v1** (pin 1.x until v2 is stable), offline detection only (no `--validation`).

### Wrapper

`tools/quality/run-secret-scan.sh [--staged | --diff [--base <ref>]] [--verbose] [-- extra betterleaks args]`. Plain bash, no Node and no Host `lib.sh`, so every Host runs the same script. Prefers `betterleaks-v1` on PATH, then `betterleaks`, and refuses any other major version.

| Mode | Command |
| --- | --- |
| `--staged` (pre-commit) | `betterleaks git --staged` |
| `--diff` (diff gate) | `betterleaks dir <changed/untracked files…>` (exits `0` immediately on clean trees) |
| default (local gate) | `betterleaks dir .` (working tree + untracked) |
| `CI=true` | `betterleaks git --log-opts=origin/$GITHUB_BASE_REF..HEAD` (fallback: full `git` when the base ref is unset or missing) |

Hosts call it from: js-ts `pnpm lint:secrets` (`.husky/pre-commit` passes `--staged`, `gate:fast` runs it); python / dart / kotlin-android `lefthook.yml` (`--staged`), `gate.sh`, `make secrets`.

See [ADR-0002](../../docs/adr/0002-shared-layer-security-and-installers.md) for CI range, config concatenation, checksum-pinning, and osv-scanner policy rationale.

### Config and allowlists

`run-secret-scan.sh` concatenates `.betterleaks.toml` followed by `.betterleaks.d/*.toml` into a temp config at scan time:

- `.betterleaks.toml` (shared): `useDefault = true` plus fixtures and `.quality-kit.lock.json`. Never allowlists test sources, `.env`, or signing files.
- `.betterleaks.d/<pack>.toml` (one per selected Host): additive-only `[[allowlists]]` / `[[rules]]` array tables.
- Target-specific entries go in `.betterleaks.d/local.toml` (untracked by audit).
- `.betterleaksignore` (seed): acknowledged legacy fingerprints, passed with `-i`.

### Install

- **CI**: `./.github/actions/setup-betterleaks` (requires `actions/checkout` `fetch-depth: 0`).
- **Linux (local)**: `./tools/quality/install-betterleaks.sh [DEST]` (default `~/.local/bin`, SHA-256 verified).
- **macOS**: `brew install --cask betterleaks/tap/betterleaks@1` (`betterleaks-v1`).
- **Bump**: edit `betterleaks` in `pins.json` and run `./qk pins-sync`.

## Baseline growth

`tools/quality/check-baseline-growth.sh` (+ composite action) compares committed baselines on HEAD to the PR base ref and fails when rows are added. Every Host `ci.yml` invokes `./.github/actions/check-baseline-growth` after checkout on `pull_request`, unless the PR has label `allow-baseline-growth`. Inventory and row rules: REFERENCE.md "Baseline growth". `osv-scanner.toml` ignore `id`s are included so the vuln ignore file ratchets with the same guard. Coverage baselines use the same script: a coverage *decrease* counts as growth.

## Coverage ratchet

Shared runner: `tools/quality/run-coverage-ratchet.sh` → Host `tools/quality/<pack>/collect-coverage.sh` → `ratchets/compare.py` against `baselines/coverage.json`. Contract and floor defaults: REFERENCE.md "Coverage ratchet". Every Host (js-ts, python, dart, kotlin-android) places a collector beside its namespaced gate scripts.

## File-size ratchet

Shared runner: `tools/quality/run-file-size-ratchet.sh [--update|--prune]` against `baselines/file-size.json` (`maxLines` default `500`, optional `"exclude": ["glob/..."]`). Uses `python3` (+ `compare.py`) or `node` (+ `compare.ts`) with zero third-party dependencies, enumerates tracked and untracked non-ignored source files across Packs, auto-excludes generated/build/baseline/fixture/snapshot/lockfile/binary/symlink files, and enforces the shared shrink-only ratchet contract. Wired as `step file-size` into every Host's `gate.sh` (`fast` and `full`), into `js-ts` `pnpm fix` (`--prune`), and into `check-baseline-growth.sh`. Details: REFERENCE.md "File-size ratchet".

## Dependency vulns (osv-scanner)

osv-scanner **v2.7.0**, covers pnpm / npm, Pub, Gradle, and uv lockfiles (and other ecosystems the binary supports). Wired into every Host's **full** gate only (not `gate:fast` / pre-commit).

### Wrapper

`tools/quality/run-vuln-scan.sh [-- extra osv-scanner args]`. Plain bash, no Node and no Host `lib.sh`. Runs `osv-scanner scan source -r . --allow-no-lockfiles` so a Target with no lockfiles yet is green; a known-vulnerable pin fails the gate (osv-scanner exit 1).

Hosts call it from: js-ts `pnpm lint:vulns` (on `pnpm gate`); python / dart / kotlin-android `gate.sh full` (and `make vulns`).

### Ignores & install

- **Ignores**: seed `osv-scanner.toml` (`[[IgnoredVulns]]`) — every entry requires both `id` and non-empty `reason`; new IDs fail `check-baseline-growth.sh`.
- **CI**: `./.github/actions/setup-osv-scanner`.
- **Linux (local)**: `./tools/quality/install-osv-scanner.sh [DEST]` (default `~/.local/bin`, SHA-256 verified).
- **Bump**: edit `osvScanner` in `pins.json` and run `./qk pins-sync`.

## Pins

Source: kit-root `pins.json` (see REFERENCE.md "Pins"). Literals below must match.

| Tool | Pin |
| --- | --- |
| Betterleaks | 1.9.0 (1.x line); SHA-256 per Linux arch in `install-betterleaks.sh` |
| osv-scanner | 2.7.0 (SHA-256 per Linux arch in `install-osv-scanner.sh`) |
