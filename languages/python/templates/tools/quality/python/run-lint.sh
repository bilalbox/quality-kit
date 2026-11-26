#!/usr/bin/env bash
# ruff check (lint). Optional file paths restrict the check (used by gate diff).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "${REPO_ROOT}"

if (($# > 0)); then
	uvx ruff@0.17.2 check -- "$@"
else
	uvx ruff@0.17.2 check .
fi
