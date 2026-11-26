#!/usr/bin/env bash
# flutter/dart analyze --fatal-infos per package root (or explicit roots passed as args).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

roots=()
if (($# > 0)); then
	roots=("$@")
else
	mapfile -t roots < <(quality_dart_roots)
fi

status=0
for root in "${roots[@]+"${roots[@]}"}"; do
	echo "==> analyze [${root}]"
	rc=0
	if quality_has_flutter "${root}"; then
		quality_in_root "${root}" flutter analyze --fatal-infos || rc=$?
	else
		quality_in_root "${root}" dart analyze --fatal-infos || rc=$?
	fi
	if ((rc != 0 && status == 0)); then
		status="${rc}"
	fi
done

if ((status != 0)); then
	echo 'fix: run `dart fix --apply` and resolve remaining analyzer diagnostics in code' >&2
fi
exit "${status}"
