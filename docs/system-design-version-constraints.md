# De Ronde kaart — Version constraints

**Audience:** developers and maintainers. Companion to
[system-design.md](system-design.md) §2, whose "Version constraints worth
knowing" subsection this file replaces in full.

**Read this before upgrading `maplibre-gl` or `typescript`.** Both are held back
deliberately, and both fail in ways that are easy to misread: the MapLibre one
produces a blank map with no console error, and the TypeScript one looks like a
version guard you could switch off. Neither is a matter of taste.

---

## `maplibre-gl` is on v6

Two details are load-bearing and easy to undo by accident.

### `setWorkerUrl` + the `?worker&url` import must stay

Both are in [MapView.tsx](../src/components/map/MapView.tsx).

MapLibre parses tiles in a Web Worker. In v6 that worker is a separate ESM file,
located relative to the module URL. Vite's dependency optimizer rewrites the
entry into `.vite/deps/`, where the worker file does not exist — so it 404s and
no tile is ever parsed. `setWorkerUrl` tells it where the file actually is.

The import suffix matters as much as the call. The worker itself imports
`./maplibre-gl-shared.mjs`, so a bare `?url` copies one file and leaves that
import dangling. That works in dev and ships a **production build whose worker
boots and dies instantly**. `?worker&url` makes Vite bundle the worker with its
dependencies.

Both failure modes are a blank map with **no error in the console**, and one of
them only appears in a production build. Test with `npm run build` +
`vite preview`, not just dev.

### `zoomLevelsToOverscale={undefined}` must stay

See [system-design.md](system-design.md) §5.3 for the measurement and the
reasoning.

---

## TypeScript is held at 5.x

Blocked by `typescript-eslint`. Worth stating precisely, because it is not a
conservative version guard that could be configured away.

**What actually breaks.** TS 7's npm package exports exactly **two** symbols
(`version`, `versionMajorMinor`). The compiler is a Go binary, and the JS API —
`createSourceFile`, `SyntaxKind`, `forEachChild`, `createProgram` — is simply
absent until **TS 7.1**. `@typescript-eslint/parser` calls dozens of those, so it
throws unconditionally on load (`"typescript-eslint does not support TS 7.0"`).

**The version-range check is a red herring.** The separate TS-*version-range*
check (`>=4.8.4 <6.1.0`) defaults to `warn`, not `error`, and is overridable via
`onUnsupportedTypeScriptVersion`. It is **not** what blocks the upgrade, so
don't lose time on it.

**Dropping `typescript-eslint` is not the trade it looks like.** It is not 20 TS
rules in exchange for TS 7: it is the only TypeScript **parser**, so ESLint
could not read `.ts`/`.tsx` at all and *every* rule would stop running —
including `eslint-plugin-solid`, whose `solid/reactivity` rule is the only
automated guard against the silent "props destructured, component never updates
again" failure. Measured: TS 7 cuts `tsc -b` from
~3.0s to ~0.2s, which is ~20% of a 14.2s build whose slowest step is ~9s of
brotli/font work. Not worth every lint rule in the project.

**Nothing here reaches the shipped bundle.** `tsconfig.app.json` sets `noEmit`,
`vite-plugin-solid` (Babel) lowers the JSX and Vite's bundler transpiles the
rest, and `typescript` is a devDependency. The
constraint costs developers a faster typecheck and costs users nothing.

## Mosaic and DuckDB-Wasm are pinned together

`@uwdata/vgplot`, `@uwdata/mosaic-core`, `@uwdata/mosaic-spec` and `@uwdata/mosaic-sql` are
pinned to one exact version (0.35.1), and `@duckdb/duckdb-wasm` to exactly the version
`mosaic-core` pins (1.33.1-dev114.0).

- **Why exact.** Mosaic is pre-1.0 and changes its API between minor versions. The
  component documents (`dashboard_standalone.json`) embed Mosaic spec fragments, so a
  Mosaic upgrade can break project config, not just code. `mosaic-core` depends on one
  exact duckdb-wasm version. With a different one of ours, npm installs two copies and the
  dashboard ships two DuckDB drivers.
- **To upgrade.**
  1. Bump all four `@uwdata/*` packages together.
  2. Set `@duckdb/duckdb-wasm` to the version `npm view @uwdata/mosaic-core@<v> dependencies`
     names, and check that `npm ls @duckdb/duckdb-wasm` shows it once, deduped.
  3. Check that the bundle file names imported in `src/dashboard/duckdb-engine.ts` still
     exist. dev114 renamed mvp/eh to `base`/`threads`, and a stale `?url` import fails the
     build.
  4. Open the woonzorglimburg_ontwikkel "Mensen" example under `npm run build && npm run
     preview`.
