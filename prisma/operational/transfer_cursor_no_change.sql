-- Transfer indexing uses Option B: origin rescan. No DDL is authorized.
--
-- Evidence:
-- docs/agents/aws/ARCHITECTURE.md records TRANSFER_DATABASE_URL as the same
-- database as AGENTS_DATABASE_URL: pairfi_terminal_agents_preview, role
-- pairfi_terminal_agents.
-- docs/agents/runtime-setup.md says that URL holds TokenTransfer, TokenTransferCursor,
-- WalletTokenBalance, WalletObservation, and HolderSnapshot when it is set, and
-- that an unset URL falls back to native storage.
-- The Oracle discovery census names nine tables and does not include
-- TokenTransferCursor. The Oracle native preflight says pairfi_native_46630 has
-- 23 public tables but does not name them.
--
-- indexedParentHash is not a reorg mechanism. The Prisma schema does not add it.
-- Do not apply this file as a migration. Running it stops on purpose.

DO $$
BEGIN
  RAISE EXCEPTION 'No transfer DDL. TokenTransferCursor ownership is not proven for Oracle native or discovery, and Option B does not change the cursor schema.';
END $$;
