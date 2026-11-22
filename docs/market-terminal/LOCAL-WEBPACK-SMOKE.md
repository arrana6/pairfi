# Local webpack smoke (Turbopack symlink pitfall)

Local UI smoke for this dirty RC tree. Does not start Postgres, AWS, Oracle, the indexer, ONE-SHOT, Vercel, or trading. Does not edit `node_modules` or reinstall packages.

## Pitfall: Turbopack + out-of-root `node_modules` symlink

In this checkout, `node_modules` is a symlink into another tree:

```text
pairfi-watch/node_modules → …/combined-rc2-integration/node_modules
```

Bare `next dev` (Turbopack) fails on that out-of-root layout. **Do not “fix” it by replacing or removing the symlink** unless a separate reversible plan is approved. Prefer webpack:

```bash
pnpm exec next dev --webpack -H 127.0.0.1 -p 4174
```

`build:safe` already uses `next build --webpack` for the same reason.

## First-compile budget

The first webpack compile can take **several minutes** (observed ~11k modules). During that window:

- `curl` often returns exit `000` / connection refused — that is expected, not a broken app.
- “Ready” in the Next log means the listener is up; the first route compile can still take longer.
- A warm `GET /discovery` returning **200** is the practical smoke gate for the terminal home.

Budget for agents and operators: allow up to ~15 minutes for Ready + first `/discovery` 200 on a cold machine. Subsequent requests are much faster.

## One-command warm server

From `pairfi-watch`:

```bash
node scripts/local/webpack-warm-dev.mjs
```

That helper:

1. Frees port `4174` safely (node/next listeners only; `--force-port` if needed).
2. Starts `next dev --webpack` on `127.0.0.1:4174`.
3. Waits for Ready (default timeout 15 minutes).
4. Polls `/discovery` until HTTP 200 (same budget; early `000` is fine).
5. Prints a warm status block and keeps the server running (Ctrl+C to stop).

Useful variants:

```bash
# Port already held by a non-node process
node scripts/local/webpack-warm-dev.mjs --force-port

# Skip /discovery wait (Ready only)
node scripts/local/webpack-warm-dev.mjs --no-discovery

# Agent/CI: exit helper after warm; leave Next running (then free-port to stop)
node scripts/local/webpack-warm-dev.mjs --detach-after-warm

# Stop after warm (no keep-alive)
node scripts/local/webpack-warm-dev.mjs --exit-after-warm

# Free a port without starting Next
node scripts/local/free-port.mjs 4174
node scripts/local/free-port.mjs 4174 --dry-run
```

Defaults match `pnpm dev:next` host/port (`127.0.0.1:4174`). Env overrides: `PAIRFI_LOCAL_PORT`, `PAIRFI_LOCAL_HOST`, `PAIRFI_LOCAL_WARM_PATH`, `PAIRFI_LOCAL_READY_TIMEOUT_MS`, `PAIRFI_LOCAL_DISCOVERY_TIMEOUT_MS`, `PAIRFI_LOCAL_NO_DISCOVERY=1`, `PAIRFI_LOCAL_DETACH_AFTER_WARM=1`.

**Keep-alive:** default mode keeps the helper alive and reaps the Next process group on Ctrl+C / SIGTERM so a hung LISTEN orphan is less likely. Prefer `--detach-after-warm` when the parent shell will be torn down after “webpack warm status”. If `:4174` LISTENs but curls time out, run `node scripts/local/free-port.mjs 4174` and warm again — do not start a second Next on the same port.

## Manual check after warm

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4174/discovery
```

Expect `200`. If you still see `000`, the compile has not finished — wait and retry; do not tear down the `node_modules` symlink.

## Refused

No commit, push, redeploy, Discovery ingest, symlink replacement, or global reinstall from this note. Agent handoff / env gates stay in `LOCAL-AGENT-HANDOFF-SMOKE.md`. Ops gates stay in `OPS-GATED.md`.
