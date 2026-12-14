# Exon Phylo API library

A small TypeScript library built around Axios, with a typed NCBI E-utilities
connectivity check. Import `checkNcbiConnectivity` from `@exon-phylo/api` after
building the package.

```sh
yarn
yarn build
yarn playground
```

The manual playground lives at `test/playground.ts`; run it with `make playground`
from this directory. It makes a live request to NCBI, so a network-restricted
environment may prevent it from completing successfully. Run `yarn lint`,
`yarn format:check`, and `yarn typecheck` for project checks.
