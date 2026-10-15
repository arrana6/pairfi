# Agents ask-v1 packaging contract

This is a local release candidate, not deployment acceptance. Do not run migrations.

The shared repository has 18 migrations. `scripts/agents/aws/migrations.json` pins the accepted Agents ledger: 17 names and SHA-256 checksums, 49 tables, 13 application tables, latest `20261010123000_agent_run_overlap_guard`, database `pairfi_terminal_agents_preview`, role `pairfi_terminal_agents`, public schema at IPv4 loopback port 5432. The historical baseline was accepted with `e602f70e0808e099157920a19f6f52925d087f3f`, archive `738a57b88a0d3dea22f7821768362a327a6870469f6807102cc56dc51dd2ca90`. Reattest the active release before a future upgrade.

`20261013140000_discovery_home_pair_lookup` belongs only to Discovery. It creates `DiscoveredMarket_pair_lookup_idx` concurrently; it adds no model, column or enum. Its exact SQL and matching Prisma index declaration are reviewed exclusions. Removing that declaration from the candidate schema reproduces the accepted schema SHA-256. No migration is deleted or edited.

The accepted Agents database historically contains the shared 17-migration baseline, including Native and Discovery tables. This repair preserves that accepted layout. It does not reinterpret those historical ledger entries as pending work or introduce a new database layout. Native uses its independently derived native-only schema (`scripts/native/schema.mjs`, `provision.py`); Discovery uses its separately accepted database/index contract. Neither target's later changes automatically become Agents requirements.

The AWS builder validates the manifest before creating output. Missing, edited or unknown migration directories, changed excluded SQL, changed schema, wrong target, or changed accepted expectations stop the build. `agents-migrations.json` and `database-expectations.json` in the artifact contain exactly the 17 accepted entries. **SQL migration files and the Prisma CLI are not packaged.** Build, API bootstrap, worker bootstrap and installation do not migrate. Startup `db-check.mjs` is a read-only ledger/table/overlap-index verifier. A mismatch means stop; it never repairs a DB.

## DYOR formats

Both Vercel and Agents use the existing `/api/intel/dyor/{chainId}/{address}` route:

- No `format`, or `format=legacy`: accepted summary shape (`invented`, chain/token/generated time/source, tokenIdentity, marketSummary, marketActivity including tradeCount/swapCount/buyCount/sellCount/volume24hUsd, liquidityActivity, developerActivity, dataAvailability).
- `format=ask-v1`: normalized evidence contract. Ask always requests this version explicitly. Unknown or duplicate format is rejected.

`DyorAgentPanel` and the deployed pre-Ask Vercel proxy omit format. The market research panel uses `reportPath`, which requests ask-v1. No UI redesign is included. Both formats use authenticated server transport and `no-store`; neither has a response cache. Format is explicit in constructed upstream URLs, so future caches must include it with chain, asset, exact market, window and external mode. No private owner/Agent record is forwarded into public research.

Legacy source outages and missing token evidence retain HTTP 200 with unavailable sections and null activity. Unsupported chain is 422; malformed/wrong-chain upstream is 502; absent exact market is 404; inconsistent asset membership is 400. These fail-closed identity errors intentionally replace the old address-only Native substitution. Discovery 4663 now reads Discovery, never Native; its legacy swap counts are 24h, whereas Native tradeCount/buyCount/sellCount retain lifetime semantics. Missing operands are not zero; quote-side buy/sell directions are reversed to match the requested asset. Bounded token catalogs are labeled as samples. Legacy remains a summary, not a normalized Ask report.

Ask windows remain exactly 1h, 6h, 24h and 7d. V4 uses an exact bytes32 pool ID. Exact Native/V2/V4 reads bypass catalog caps. Existing optional public transfer/snapshot storage uses only already accepted tables; no new DB migration is required. Empty or unavailable storage remains unavailable. Vercel still has no DB dependency on these routes.

## Future controlled release and rollback

Use the actual builder from a clean Git archive with the matching lockfile and generated Prisma source. Run the offline migration and dual-contract fixtures, then `node scripts/agents/aws/build.mjs ABSOLUTE_NEW_OUTPUT SOURCE_COMMIT SOURCE_ARCHIVE_SHA256`. Retain source archive, dependency manifest, build graph, checksum manifest and independent archive digest. No remote installation is part of this task.

After separately accepted AWS Discovery cutover: deploy the paired Agents API/worker artifact, validate direct ask-v1 and legacy reads plus auth/ownership, then deploy Terminal Preview. Pin the real source origins/configuration revisions and active units/drop-ins during that later operation. The old INSTALL guide's initial-install empty-table/configuration steps do not apply blindly to an upgrade with saved Agents: retain credentials/data and use read-only upgrade verification without `--expect-empty`.

For rollback, preserve the accepted e602f70 archive and its independently retained checksum. Capture actual `current`, units/drop-ins, worker approval/boot state and protected runtime configuration before a future upgrade. Quiesce worker and API before switching both to the same verified prior artifact; verify configuration/ledger before restart, then validate legacy reads and resume deliberately. Keep the accepted AWS Discovery configuration if compatible; do not silently restore retired Oracle Discovery. No DB restore, migration, row deletion or secret reset. Withdraw dependent Ask frontend acceptance if rolling Agents back to a version without ask-v1.
