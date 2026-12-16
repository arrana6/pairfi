# Discovery writer packaging v1

Offline package for the Robinhood Chain 4663 Discovery writer. The package is inert. `WRITER_FENCING_MIGRATION_APPLIED`, `LIVE_PRODUCTION_ACTIVATION_APPROVED`, and `CANONICAL_HISTORY_PRUNE_ENABLED` stay false. Nothing in this workflow enables indexing, installs a systemd unit, or sets a restart policy.

## Decision

The writer bundle is self-contained for Node.js 22. It does not need a Linux ARM64 dependency install.

Prisma 7.10.0's PostgreSQL client uses `query_compiler_fast_bg.postgresql.wasm-base64.mjs`, a wasm32 module, not a `.node` engine. `@prisma/adapter-pg` 7.10.0 and `pg` 8.23.0 are pure JavaScript. esbuild 0.28.2 inlines the generated client at `lib/generated/prisma`, the adapter, `pg`, and the wasm compiler into one ESM file. The bundle is not minified: minifying `pg-pool` makes its pool export a plain object, so the writer fails while loading the module. The bundle uses `pg`'s CommonJS entry for the same reason. The ESM entry loads both shapes and breaks `class BoundPool extends Pool`. The build compiles that wasm with `WebAssembly.compile` before it emits the artifact. The only non-Node external left in the bundle is optional `pg-native`. The writer uses the JavaScript `pg` client. `NODE_PG_FORCE_NATIVE` must stay unset, and `pg-native` is not installed.

The Discovery API build aliases `@/lib/generated/prisma/client` to `scripts/discovery-api/sql-runtime.ts`. This writer build does not. The generated client and `@prisma/client` stay in the bundle.

The fence SQL is still loaded from `docs/discovery/discovery-writer-fence-v1.sql` when the TypeScript source runs. A bundle has no stable path back to that file, so the packager replaces that one `readFileSync` with the file's own bytes. The SQL is data inside the bundle. The entry point does not execute it, and `executeWriterFenceMigration` still refuses `pairfi_discovery`.

## Build

```sh
node scripts/discovery-writer/build.mjs
```

The script does not call `pnpm build`, `next build`, `scripts/hosted-migrate.mjs`, `prisma migrate`, `prisma generate`, or `prisma db push`.

Output, gitignored under `.local/discovery-writer/`:

- `writer.mjs`
- `writer.mjs.sha256`
- `manifest.json` with the Git commit, build environment, file checksums, inlined fence SQL checksum, required runtime files, and external dependencies
- `manifest.json.sha256`

A release build refuses a dirty working tree and writes nothing. `node scripts/discovery-writer/build.mjs --development` is the local-only exception. Its directory name ends in `+development`, and its manifest sets `release` to false. It is not a release artifact.

Runtime requirement: Node.js 22 or newer on the target, including Linux ARM64. Copy the directory. Do not add a unit file, timer, or process manager.

## If a future Prisma release ships a native engine

Stop bundling `@prisma/client`, `@prisma/adapter-pg`, and `pg`. Install those exact lockfile versions for `linux` / `arm64` with `pnpm fetch --prod` and a `supportedArchitectures` override of `os=linux`, `cpu=arm64`. Do not run the application build, a Prisma migration, or a production database command. That path is not used for this artifact.

## Checks

```sh
pnpm exec tsx scripts/validate-discovery-writer-packaging.ts
pnpm exec tsx scripts/validate-discovery-writer-startup.ts
pnpm exec tsc --noEmit
```

The packaging check builds the artifact, rejects secret-like contents and service units, and starts `writer.mjs` from an empty directory under a preload that throws on network calls. With one venue and one window, the process exits 1 because the fence flag is false. With the production default, it exits 1 because activation is not approved. Neither run may open a socket.

## Remaining risks

- Installing the files on EC2 does not make the writer safe to start. The compiled flags still refuse startup before RPC or PostgreSQL.
- The wasm compiler is compiled during packaging and inlined, but this inert entry never instantiates it on a query. A later activation build has to prove a real fenced query on the target Node.
- `dotenv` is inside the bundle and will read a `.env` from the process working directory if an operator adds one. The artifact itself has no `.env`. A `.env` still cannot pass the fence flag.
- Setting `NODE_PG_FORCE_NATIVE` would look for the missing `pg-native` binding. Leave it unset.
- The bundle is reproducible from this lockfile and esbuild 0.28.2. A different esbuild version can change the bytes. The manifest records the versions used.
