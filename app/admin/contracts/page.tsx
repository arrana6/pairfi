"use client";

import { useConfig } from "@/hooks/use-api";
import { AdminTable, EmptyRow, PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID, activeChain } from "@/lib/chain/config";
import { OFFICIAL_UNISWAP_V4_POOL_MANAGER_4663 } from "@/lib/product/graduation";

const DESCRIPTIONS: Record<string, { role: string; purpose: string }> = {
  accessManager: { role: "Roles", purpose: "ProtocolAccessManager — single source of truth for on-chain roles. DEFAULT_ADMIN should be a TimelockController owned by the Safe." },
  emergencyManager: { role: "Security", purpose: "Circuit breakers for launches, trading and the asset registry." },
  assetRegistry: { role: "Core", purpose: "Curated quote-asset registry (address, chain id, type, decimals, oracle, status, verification)." },
  pairRegistry: { role: "Core", purpose: "Canonical pair index and market status; pause/unpause/deprecate entry point." },
  factory: { role: "Core", purpose: "PairFiFactory — launch orchestration and Standard Launch configuration." },
  tokenFactory: { role: "Tokens", purpose: "Deploys fixed-supply PairFiToken instances; only callable by the factory." },
  curveFactory: { role: "Bonding", purpose: "Deploys BondingCurve instances; swappable via governance." },
  liquidityManager: { role: "Liquidity", purpose: "Legacy V2 graduation lock (46630 test). Holds Uniswap V2 LP tokens permanently. Not the V4 GraduationLocker." },
  feeManager: { role: "Fees", purpose: "Fee configuration with hard caps (3% trading, 0.5 ETH launch)." },
  treasury: { role: "Fees", purpose: "TreasuryManager — protocol-owned funds; withdrawals by TREASURY_MANAGER (multisig)." },
  oracleAdapter: { role: "Oracle", purpose: "Normalizes Chainlink feeds to 1e18 USD; valuation only, never execution." },
  uniswapRouter: { role: "External", purpose: "Legacy Uniswap V2 router for 46630 test graduation and post-graduation swaps. Not used for V4." },
  uniswapFactory: { role: "External", purpose: "Legacy Uniswap V2 factory." },
};

export default function AdminContracts() {
  const { data } = useConfig();
  const entries = Object.entries(data?.addresses ?? {});
  return (
    <div className="space-y-5">
      <PageHeader title="Contracts" description={`Deployed protocol contracts on ${activeChain.name} (${activeChain.id}). Addresses come from environment variables or the Foundry deployment artifact.`} />
      <Panel title="Deployment">
        <AdminTable columns={["Contract", "Layer", "Address", "Purpose"]} minWidth={900}>
          {entries.length === 0 && <EmptyRow colSpan={4}>No deployment configured for this chain.</EmptyRow>}
          {entries.map(([key, addr]) => (
            <tr key={key}>
              <td className="mono font-medium">{key}</td>
              <td>
                <Pill tone={DESCRIPTIONS[key]?.role === "External" ? "neutral" : "violet"}>{DESCRIPTIONS[key]?.role ?? "—"}</Pill>
              </td>
              <td>
                <ExplorerLink value={addr} full />
              </td>
              <td className="text-muted-foreground">{DESCRIPTIONS[key]?.purpose}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      <GraduationArchitecture chainId={data?.chain.id ?? activeChain.id} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Upgrade management" description="Contracts in v1 are non-upgradeable by design. Changing implementations means deploying new contracts and repointing the factory through governance.">
          <dl>
            <KV k="Current version" v="1.0.0" />
            <KV k="Upgradeability" v="Immutable deployments (no proxies)" />
            <KV k="Curve implementation swap" v="PairFiFactory.setCurveFactory — DEFAULT_ADMIN via multisig + timelock" />
            <KV k="Audit status" v={<Pill tone="amber">Not yet externally reviewed</Pill>} />
            <KV k="Procedure" v="Create proposal → multisig → timelock → execute. There is no 'Upgrade now' button." />
          </dl>
        </Panel>
        <Panel title="Invariants enforced on-chain">
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            <li>Protocol cannot withdraw user funds; no setMarketPrice, forceUserSell or withdrawUserLiquidity exists.</li>
            <li>A graduated curve can never be traded or graduated again (state set before external calls).</li>
            <li>Only ACTIVE registry assets with a healthy oracle can become quote assets for new markets.</li>
            <li>Total trading fee ≤ MAX_TRADING_FEE_BPS; launch fee ≤ MAX_LAUNCH_FEE.</li>
            <li>Legacy V2 graduation LP tokens are locked permanently in LiquidityManager. V4 graduation principal is locked in GraduationLocker.</li>
            <li>Only ProtocolAccessManager roles can change protocol parameters; frontend/backend keys have no power.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function GraduationArchitecture({ chainId }: { chainId: number }) {
  if (chainId === ROBINHOOD_TESTNET_CHAIN_ID) {
    return (
      <Panel title="Graduation architecture" description="Robinhood testnet 46630 is the existing legacy / test V2-style path. Uniswap V4 is not available on this chain.">
        <dl>
          <KV k="Current path" v="Legacy V2 mock AMM + LiquidityManager" />
          <KV k="PoolManager" v="Not deployed" />
          <KV k="PairFiGraduationHook" v="Not deployed" />
          <KV k="GraduationLocker" v="Not deployed" />
          <KV k="V4LiquidityManager" v="Not deployed" />
        </dl>
      </Panel>
    );
  }
  if (chainId === ROBINHOOD_CHAIN_ID) {
    return (
      <Panel title="Graduation architecture" description="PairFi is not publicly deployed on Robinhood 4663. The production target is Uniswap V4. Local-fork addresses are not shown here.">
        <dl>
          <KV k="PairFi deployment" v="Not deployed" />
          <KV k="Uniswap V4 PoolManager" v={<ExplorerLink value={OFFICIAL_UNISWAP_V4_POOL_MANAGER_4663} full />} />
          <KV k="PairFiGraduationHook" v="Not deployed" />
          <KV k="GraduationLocker" v="Not deployed" />
          <KV k="V4LiquidityManager" v="Not deployed" />
        </dl>
        <p className="mt-3 text-[11px] text-muted-foreground">PoolManager above is Uniswap&apos;s official 4663 contract, not a PairFi deployment.</p>
      </Panel>
    );
  }
  if (chainId === LOCAL_CHAIN_ID) {
    return (
      <Panel title="Graduation architecture" description="Local Anvil only. Addresses on this machine are not a public PairFi deployment. Fork-only V4 addresses are not listed as production contracts.">
        <dl>
          <KV k="Environment" v="Local Anvil" />
          <KV k="Legacy path" v="V2 mock AMM / LiquidityManager when configured" />
          <KV k="V4 path" v="Local / fork validation only — not shown as public addresses" />
        </dl>
      </Panel>
    );
  }
  return (
    <Panel title="Graduation architecture" description="PairFi remains dual-path. Do not treat this environment as a public 4663 deployment.">
      <dl>
        <KV k="PairFi V4 contracts" v="Not deployed" />
      </dl>
    </Panel>
  );
}
