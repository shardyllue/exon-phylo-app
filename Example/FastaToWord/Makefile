.PHONY: build run typecheck
.DEFAULT_GOAL := run

OUTPUT ?= result.docx
TEXT_OUTPUT ?= result.txt

build:
	yarn workspace @exon-phylo/api build

run: build
	OUTPUT="$(OUTPUT)" TEXT_OUTPUT="$(TEXT_OUTPUT)" yarn workspace @exon-phylo/fasta-to-word-example start

typecheck:
	yarn workspace @exon-phylo/fasta-to-word-example typecheck
