.PHONY: build run
.DEFAULT_GOAL := run

OUTPUT ?= BedtoWord/result.docx

build:
	yarn workspace @exon-phylo/api build

run: build
	OUTPUT="$(OUTPUT)" INPUT="$(INPUT)" yarn workspace @exon-phylo/bed-to-word-example start
