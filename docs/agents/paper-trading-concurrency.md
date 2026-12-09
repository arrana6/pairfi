# Paper trading concurrency

Phase 1 paper trading has two stores. The browser demo and the paper API both use `MemoryPaperStore`. The guarded SQL in `prisma/agents/paper_trading_runtime_test.sql` is applied only to a disposable database named `pairfi_agents_runtime_test`. It is not in `prisma/migrations` and it is not applied to `pairfi_agents`.

## What the memory store holds

`MemoryPaperStore.transaction()` queues engine calls. The next call waits until the previous call's function has finished. That covers `Promise.all` against one store process.

- A duplicate intent key is claimed by `insertIntent` before the balance write. The second call sees the first intent and does not debit again.
- `saveAccount` refuses a negative cash balance and refuses a write whose version is not exactly one higher than the stored version.
- `replaceAuthorization` writes only when the stored status is still the status the caller read. A stop that lands first makes a later approve see `STOPPED`.
- A second approve of the same proposal sees a status other than `PROPOSED`, or the existing `approve:<proposalId>` intent, and does not debit again.
- An approve after `expiresAt` returns `PROPOSAL_EXPIRED`.
- Replacing an authorization checks `permissionExpanded`. A larger allocation, a longer window, a looser cap, a shorter interval, or a new pool or token requires a new authorization version and a fresh paper account.

These checks are in-process. Two Node processes, or a restart, do not share the queue or the maps. The browser demo is also discarded on reload. It is not the signed-in account.

## What still needs PostgreSQL

The SQL file records the constraints a later transactional store must enforce. It does not make the API durable.

- Unique `(ownerId, idempotencyKey)` on `PaperTradeIntent`, so two API processes cannot both insert the same paper fill.
- Partial unique index `PaperStrategyAuthorization_one_active` on `(ownerId, slug) WHERE status = 'ACTIVE'`, so two processes cannot leave two live authorizations.
- A serializable transaction, or `SELECT ... FOR UPDATE` on the paper account and the authorization row, around settlement. The memory queue is not a row lock.
- The authorization version and the account version must be compared inside that transaction. A permission increase still creates a new version and a new paper account. The unique active index rejects a second `ACTIVE` row if the previous one was not superseded in the same transaction.
- Idempotency insert and the balance update must commit or roll back together. The memory store can still return a conflict after the intent row is visible in the map if a later check fails. A database transaction rolls that back.

`pairfi_agents` stays off the allowlist until a separate approval adds that name to the SQL guard. Do not run `prisma migrate` for these tables, and do not point this script at `pairfi_agents`, `pairfi_discovery`, `pairfi_native_46630`, or `pairfi_evidence_dev`.
