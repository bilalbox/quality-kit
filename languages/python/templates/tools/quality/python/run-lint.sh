#!/usr/bin/env bash
# ruff check (lint). Optional file paths restrict the check (used by gate diff).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "${REPO_ROOT}"

rc=0
if (($# > 0)); then
	uvx ruff@0.17.2 check -- "$@" || rc=$?
else
	uvx ruff@0.17.2 check . || rc=$?
fi
if ((rc != 0)); then
	echo 'fix: run `uvx ruff@0.17.2 check --fix .` and fix remaining diagnostics in code' >&2
fi
exit "${rc}"
