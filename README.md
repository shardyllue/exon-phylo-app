# Exon Phylo frontend

React and TypeScript frontend built with Vite. Bootstrap provides the base
typography and component styles; Tailwind CSS is available for utility classes.
The CDS BED search accepts one `organism gene [limit]` query per line and calls
NCBI E-utilities directly from the browser. Results are tab-delimited transcript
CDS ranges suitable for copying as text.

```sh
yarn
yarn dev
```

Run `yarn lint`, `yarn format:check`, `yarn typecheck`, or `yarn build` to check
the project.

Pushing changes to `main` triggers the GitHub Actions Pages workflow. The
deployed site is available at
<https://shardyllue.github.io/exon-phylo-app/>.
