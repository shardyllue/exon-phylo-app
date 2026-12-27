# Exon Phylo frontend

React and TypeScript frontend built with Vite. It uses the local `../api`
package for NCBI gene search and CDS retrieval. The form accepts one
`organism gene [limit]` query per line and displays transcript CDS coordinates
in a table. Results can be copied or downloaded as PDF and Word (`.docx`).

## Run locally

From the workspace root, build the API before starting the app so its local
package entry point exists:

```sh
cd api
yarn build
cd ../app
yarn install
yarn dev
```

Vite prints the local URL (normally <http://localhost:5173>). Run `yarn lint`,
`yarn format:check`, `yarn typecheck`, or `yarn build` from this directory to
check the frontend.

Build the app for a WebView that loads local files with `yarn build:webview`.
The output is written to `dist/` with relative asset paths.

Pushing changes to `main` triggers the GitHub Actions Pages workflow. The
deployed site is available at
<https://shardyllue.github.io/exon-phylo-app/>.
