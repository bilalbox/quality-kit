# quality-kit dart gates — see languages/dart/MODULE.md / AGENTS.quality.md
SHELL := /bin/bash
QUALITY := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
ROOT := $(abspath $(QUALITY)/../..)
DART_Q := $(QUALITY)/dart

.PHONY: gate gate-fast gate-diff format analyze deps secrets vulns test help

help:
	@echo "Targets:"
	@echo "  make gate-diff  changed-file format + affected analyze + secrets + file-size"
	@echo "  make gate-fast  format + analyze + secrets + deps"
	@echo "  make gate       gate-fast + osv-scanner + coverage ratchet"
	@echo "  make format     dart format --set-exit-if-changed"
	@echo "  make analyze    flutter/dart analyze --fatal-infos"
	@echo "  make deps       dependency_validator"
	@echo "  make secrets    Betterleaks scan"
	@echo "  make vulns      osv-scanner lockfile scan"
	@echo "  make test       flutter/dart test"

gate-diff:
	@$(QUALITY)/gate.sh diff

gate-fast:
	@$(QUALITY)/gate.sh fast

gate:
	@$(QUALITY)/gate.sh full

format:
	@$(DART_Q)/run-format.sh

analyze:
	@$(DART_Q)/run-analyze.sh

deps:
	@$(DART_Q)/run-deps.sh

secrets:
	@$(QUALITY)/run-secret-scan.sh

vulns:
	@$(QUALITY)/run-vuln-scan.sh

test:
	@$(DART_Q)/run-test.sh
