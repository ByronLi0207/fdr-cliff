NODE ?= node
PYTHON ?= python3
UV ?= uv
PYTHON_EXECUTABLE := $(shell command -v "$(PYTHON)")
PLOT_PYTHON := "$(UV)" run --no-project --python "$(PYTHON_EXECUTABLE)" --with-requirements scripts/plot-requirements.txt python -B

.DEFAULT_GOAL := test
.PHONY: all test reproduce figures

all: test
	$(MAKE) reproduce

test:
	"$(NODE)" --test tests/*.test.cjs
	"$(PYTHON)" -B -m unittest discover -s validation -p 'test_*.py'

reproduce:
	NODE="$(NODE)" "$(PYTHON)" -B validation/run.py
	$(MAKE) figures

figures:
	$(PLOT_PYTHON) scripts/plot_summary.py
	$(PLOT_PYTHON) scripts/plot_paper.py
