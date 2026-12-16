PY ?= python3

.PHONY: all derived site serve check zenodo clean-site

## Rebuild everything: tidy data from raw inputs (when present), derived tables, site JSON
all:
	$(PY) pipeline/run_all.py

## Rebuild only from the committed tidy data (no raw inputs needed)
derived:
	$(PY) pipeline/run_all.py --no-raw

## Regenerate only the website's JSON from existing derived data
site:
	$(PY) pipeline/site_data.py

## Preview the site at http://localhost:8000 (serves docs/, with /download -> data/)
serve:
	$(PY) scripts/serve.py

## Re-verify the 2024 numbers against the published article
check:
	$(PY) pipeline/paper_artifacts.py 2024

## Assemble the Zenodo upload folder (zenodo_upload/, git-ignored); ARGS=--skip-raw for a quick test
zenodo:
	$(PY) scripts/zenodo_bundle.py $(ARGS)

clean-site:
	rm -rf docs/data/lookup docs/data/20* docs/data/*.json
