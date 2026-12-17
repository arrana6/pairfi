-- discovery_v2_history_v1
-- NOT APPLIED to pairfi_discovery, AWS, or port 5432.
-- Adds HistoricalV2Event only. It does not ALTER, DROP, or rewrite
-- DiscoveredSwap, LiquiditySnapshot, CanonicalBlock, or any cursor.
-- DiscoveredSwap stays on the short raw-swap retention window.
-- LiquiditySnapshot stays prunable. Historical Sync rows do not use that table.
-- Disposable proof database: dexomo_probe_v2_history.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_history_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 history migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'v2 history migration refuses port 5432';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) OR current_database() ILIKE '%pairfi%' THEN
    RAISE EXCEPTION 'v2 history migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_probe_v2_history' THEN
    RAISE EXCEPTION 'v2 history migration offline proof allows only dexomo_probe_v2_history';
  END IF;
END
$dexomo_v2_history_v1$;

CREATE TABLE IF NOT EXISTS "HistoricalV2Event" (
    id TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolAddress" TEXT NOT NULL,
    kind TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    timestamp TIMESTAMP(3) NOT NULL,
    sender TEXT,
    recipient TEXT,
    "amount0In" DECIMAL(78, 0),
    "amount1In" DECIMAL(78, 0),
    "amount0Out" DECIMAL(78, 0),
    "amount1Out" DECIMAL(78, 0),
    reserve0 DECIMAL(78, 0),
    reserve1 DECIMAL(78, 0),
    CONSTRAINT "HistoricalV2Event_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV2Event_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV2Event_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV2Event_venue" CHECK ("venueId" = 'uniswap-v2'),
    CONSTRAINT "HistoricalV2Event_kind" CHECK (kind IN ('swap', 'sync')),
    CONSTRAINT "HistoricalV2Event_pool" CHECK ("poolAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2Event_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2Event_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2Event_payload" CHECK (
        (kind = 'swap'
            AND "amount0In" IS NOT NULL AND "amount1In" IS NOT NULL
            AND "amount0Out" IS NOT NULL AND "amount1Out" IS NOT NULL
            AND reserve0 IS NULL AND reserve1 IS NULL)
        OR
        (kind = 'sync'
            AND reserve0 IS NOT NULL AND reserve1 IS NOT NULL
            AND "amount0In" IS NULL AND "amount1In" IS NULL
            AND "amount0Out" IS NULL AND "amount1Out" IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS "HistoricalV2Event_pool_range_idx"
    ON "HistoricalV2Event" ("chainId", "poolAddress", "blockNumber", "logIndex");

CREATE INDEX IF NOT EXISTS "HistoricalV2Event_block_range_idx"
    ON "HistoricalV2Event" ("chainId", "blockNumber", "logIndex");

COMMIT;
