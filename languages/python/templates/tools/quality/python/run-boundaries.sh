#!/usr/bin/env bash
# tach module-boundary / cycle check.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "${REPO_ROOT}"

rc=0
uvx tach@0.35.3 check || rc=$?
if ((rc != 0)); then
	echo "fix: remove the disallowed/circular import or update allowed dependencies in tach.toml" >&2
fi
exit "${rc}"
