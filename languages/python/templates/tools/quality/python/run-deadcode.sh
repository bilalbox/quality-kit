#!/usr/bin/env bash
# vulture dead-code check (+ committed whitelist).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "${REPO_ROOT}"

rc=0
uvx vulture@2.16 . vulture_whitelist.py || rc=$?
if ((rc != 0)); then
	echo "fix: delete unused code, or register framework-invoked symbols in vulture_whitelist.py" >&2
fi
exit "${rc}"
