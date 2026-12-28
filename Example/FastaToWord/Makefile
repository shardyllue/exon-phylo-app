.PHONY: build run align typecheck
.DEFAULT_GOAL := run

OUTPUT ?= result.docx
TEXT_OUTPUT ?= result.txt
ALIGN_INPUT ?= result.txt
ALIGNMENT_OUTPUT ?= alignment.fasta
TREE_OUTPUT ?= tree.newick

build:
	yarn workspace @exon-phylo/api build

run: build
	OUTPUT="$(OUTPUT)" TEXT_OUTPUT="$(TEXT_OUTPUT)" yarn --cwd . start

align: build
	INPUT="$(ALIGN_INPUT)" ALIGNMENT_OUTPUT="$(ALIGNMENT_OUTPUT)" TREE_OUTPUT="$(TREE_OUTPUT)" ../../node_modules/.bin/tsx align-genes.ts

typecheck:
	yarn workspace @exon-phylo/fasta-to-word-example typecheck
