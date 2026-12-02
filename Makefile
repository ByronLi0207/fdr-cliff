NODE ?= node
PYTHON ?= python3

.DEFAULT_GOAL := all
.PHONY: all test reproduce

all: test
	$(MAKE) reproduce

test:
	$(NODE) --test tests/*.test.cjs
	$(PYTHON) -B -m unittest discover -s validation -p 'test_*.py'

reproduce:
	NODE="$(NODE)" $(PYTHON) -B validation/run.py
	$(PYTHON) -B scripts/plot_summary.py
