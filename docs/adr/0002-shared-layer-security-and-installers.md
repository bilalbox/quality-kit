# ADR-0002: Shared Layer Security Scanners and Checksum-Pinned Installers

- **Status:** Accepted
- **Scope:** Shared layer (`languages/shared/`)

## Context

Every Host Pack composes secret scanning (Betterleaks) and dependency vulnerability scanning (osv-scanner) without assuming Node, Python, or a specific Host toolchain in CI or pre-commit hooks.

## Decisions

### 1. Betterleaks CI range and config composition

- **CI range:** `run-secret-scan.sh` reads GitHub Actions' `GITHUB_BASE_REF` and scans `origin/$GITHUB_BASE_REF..HEAD` (requiring `actions/checkout` `fetch-depth: 0`), falling back to a full `git` scan on `workflow_dispatch`. No hard-coded `main` branch.
- **Allowlists in `dir` vs `git` mode:** Verified on Betterleaks 1.9.0 that allowlist path patterns apply in both `dir` and `git`/`--staged` modes. Therefore files that must fail if committed (`.env`, keystores, signing properties, test sources) are never allowlisted.
- **Runtime config concatenation:** Betterleaks accepts one config file, `[extend]` cannot combine `useDefault = true` with `path`, and `[allowlist]` cannot mix with `[[allowlists]]` (verified on 1.9.0). The wrapper concatenates `.betterleaks.toml` followed by `.betterleaks.d/*.toml` into a temp file. Pack allowlists must contain only `[[allowlists]]` / `[[rules]]` array tables.
- **`.quality-kit.lock.json` allowlist:** Path-keyed SHA-256 hashes in the Lock file trip `generic-api-key` on `run-secret-scan.sh`, so `.quality-kit.lock.json` is allowlisted in `.betterleaks.toml`.

### 2. Hard-coded SHA-256 checksums in installers

`install-betterleaks.sh` and `install-osv-scanner.sh` embed per-architecture SHA-256 digests directly in the script (synced from `pins.json` via `./qk pins-sync`) rather than fetching the release's `checksums.txt` / `osv-scanner_SHA256SUMS` at install time. If a release asset and its checksum file are both replaced upstream, the installer still refuses the binary (exit 1, nothing installed).

### 3. `osv-scanner` operational defaults

- **Online by default:** Do not pass `--offline`; network errors fail the gate unless a Target deliberately opts in via extra args.
- **No kit-side severity filter:** Whatever `osv-scanner` reports fails the gate.
- **Mandatory ignore reasons:** Upstream allows `[[IgnoredVulns]]` without `reason`; `run-vuln-scan.sh` requires both `id` and a non-empty `reason`, and `check-baseline-growth.sh` blocks new ignore IDs in PRs without the `allow-baseline-growth` label.
