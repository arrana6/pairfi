-- discovery_v2_mint_burn_v4_liquidity_v1
-- Disposable-only variant. This file still refuses pairfi_discovery, AWS, and port 5432. Production pairfi_discovery was applied via docs/discovery/discovery-v2-mint-burn-v4-liquidity-v1-production.sql (verified 2026-12-30).
-- Adds HistoricalV2LiquidityEvent and HistoricalV4LiquidityEvent only.
-- It does not ALTER HistoricalV2Event, LiquiditySnapshot, CanonicalBlock, or any cursor.
-- Disposable proof database: dexomo_probe_v2_liquidity.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_liquidity_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity migration refuses port 5432';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) OR current_database() ILIKE '%pairfi%' THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_probe_v2_liquidity' THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity migration offline proof allows only dexomo_probe_v2_liquidity';
  END IF;
END
$dexomo_v2_liquidity_v1$;

CREATE TABLE IF NOT EXISTS "HistoricalV2LiquidityEvent" (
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
    sender TEXT NOT NULL,
    recipient TEXT,
    amount0 DECIMAL(78, 0) NOT NULL,
    amount1 DECIMAL(78, 0) NOT NULL,
    CONSTRAINT "HistoricalV2LiquidityEvent_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV2LiquidityEvent_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV2LiquidityEvent_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV2LiquidityEvent_venue" CHECK ("venueId" = 'uniswap-v2'),
    CONSTRAINT "HistoricalV2LiquidityEvent_kind" CHECK (kind IN ('mint', 'burn')),
    CONSTRAINT "HistoricalV2LiquidityEvent_pool" CHECK ("poolAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_sender" CHECK (sender ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_payload" CHECK (
        (kind = 'mint' AND recipient IS NULL)
        OR
        (kind = 'burn' AND recipient IS NOT NULL AND recipient ~ '^0x[0-9a-f]{40}$')
    )
);

CREATE INDEX IF NOT EXISTS "HistoricalV2LiquidityEvent_pool_range_idx"
    ON "HistoricalV2LiquidityEvent" ("chainId", "poolAddress", "blockNumber", "logIndex");

CREATE INDEX IF NOT EXISTS "HistoricalV2LiquidityEvent_block_range_idx"
    ON "HistoricalV2LiquidityEvent" ("chainId", "blockNumber", "logIndex");

CREATE TABLE IF NOT EXISTS "HistoricalV4LiquidityEvent" (
    id TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    timestamp TIMESTAMP(3) NOT NULL,
    sender TEXT NOT NULL,
    "tickLower" INTEGER NOT NULL,
    "tickUpper" INTEGER NOT NULL,
    "liquidityDelta" DECIMAL(78, 0) NOT NULL,
    salt TEXT NOT NULL,
    CONSTRAINT "HistoricalV4LiquidityEvent_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV4LiquidityEvent_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV4LiquidityEvent_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV4LiquidityEvent_venue" CHECK ("venueId" = 'uniswap-v4'),
    CONSTRAINT "HistoricalV4LiquidityEvent_pool" CHECK ("poolId" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_sender" CHECK (sender ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_salt" CHECK (salt ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_ticks" CHECK ("tickLower" < "tickUpper")
);

CREATE INDEX IF NOT EXISTS "HistoricalV4LiquidityEvent_pool_range_idx"
    ON "HistoricalV4LiquidityEvent" ("chainId", "poolId", "blockNumber", "logIndex");

CREATE INDEX IF NOT EXISTS "HistoricalV4LiquidityEvent_block_range_idx"
    ON "HistoricalV4LiquidityEvent" ("chainId", "blockNumber", "logIndex");

COMMIT;
