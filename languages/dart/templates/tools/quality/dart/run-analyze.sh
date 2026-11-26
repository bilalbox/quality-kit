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
	if quality_has_flutter "${root}"; then
		if ! quality_in_root "${root}" flutter analyze --fatal-infos; then
			status=1
		fi
	else
		if ! quality_in_root "${root}" dart analyze --fatal-infos; then
			status=1
		fi
	fi
done

exit "${status}"
