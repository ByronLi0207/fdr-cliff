NODE ?= node
PYTHON ?= python3
UV ?= uv
NODE_VERSION := $(shell awk '$$1 == "nodejs" { print $$2 }' .tool-versions)
PYTHON_VERSION := $(shell awk '$$1 == "python" { print $$2 }' .tool-versions)
UV_VERSION := $(shell awk '$$1 == "uv" { print $$2 }' .tool-versions)
PYTHON_EXECUTABLE := $(shell command -v "$(PYTHON)")
PLOT_PYTHON := "$(UV)" run --no-project --python "$(PYTHON_EXECUTABLE)" --with-requirements scripts/plot-requirements.txt python -B

.DEFAULT_GOAL := all
.PHONY: all test reproduce figures check-runtimes check-python check-uv

all: test check-uv
	$(MAKE) reproduce

check-runtimes: check-python
	@actual=$$("$(NODE)" --version) && test "$$actual" = "v$(NODE_VERSION)" || \
	  { printf 'Node.js %s required, found %s. Set NODE to the pinned executable.\n' '$(NODE_VERSION)' "$${actual:-none}" >&2; exit 1; }

check-python:
	@actual=$$("$(PYTHON)" -c 'import platform; print(platform.python_version())') && test "$$actual" = "$(PYTHON_VERSION)" || \
	  { printf 'Python %s required, found %s. Set PYTHON to the pinned executable.\n' '$(PYTHON_VERSION)' "$${actual:-none}" >&2; exit 1; }

check-uv:
	@set -- $$("$(UV)" --version); test "$$2" = "$(UV_VERSION)" || \
	  { printf 'uv %s required, found %s. Set UV to the pinned executable.\n' '$(UV_VERSION)' "$${2:-none}" >&2; exit 1; }

test: check-runtimes
	"$(NODE)" --test tests/*.test.cjs
	"$(PYTHON)" -B -m unittest discover -s validation -p 'test_*.py'

reproduce: check-runtimes check-uv
	NODE="$(NODE)" "$(PYTHON)" -B validation/run.py
	$(MAKE) figures

figures: check-python check-uv
	$(PLOT_PYTHON) scripts/plot_summary.py
	$(PLOT_PYTHON) scripts/plot_paper.py
