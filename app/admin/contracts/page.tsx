"use client";

import { useConfig } from "@/hooks/use-api";
import { AdminTable, EmptyRow, PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { activeChain } from "@/lib/chain/config";

const DESCRIPTIONS: Record<string, { role: string; purpose: string }> = {
  accessManager: { role: "Roles", purpose: "ProtocolAccessManager — single source of truth for on-chain roles. DEFAULT_ADMIN should be a TimelockController owned by the Safe." },
  emergencyManager: { role: "Security", purpose: "Circuit breakers for launches, trading and the asset registry." },
  assetRegistry: { role: "Core", purpose: "Curated quote-asset registry (address, chain id, type, decimals, oracle, status, verification)." },
  pairRegistry: { role: "Core", purpose: "Canonical pair index and market status; pause/unpause/deprecate entry point." },
  factory: { role: "Core", purpose: "PairFiFactory — launch orchestration and Standard Launch configuration." },
  tokenFactory: { role: "Tokens", purpose: "Deploys fixed-supply PairFiToken instances; only callable by the factory." },
  curveFactory: { role: "Bonding", purpose: "Deploys BondingCurve instances; swappable via governance." },
  liquidityManager: { role: "Liquidity", purpose: "Graduation → Uniswap V2 pool; holds LP tokens forever (no withdraw path)." },
  feeManager: { role: "Fees", purpose: "Fee configuration with hard caps (3% trading, 0.5 ETH launch)." },
  treasury: { role: "Fees", purpose: "TreasuryManager — protocol-owned funds; withdrawals by TREASURY_MANAGER (multisig)." },
  oracleAdapter: { role: "Oracle", purpose: "Normalizes Chainlink feeds to 1e18 USD; valuation only, never execution." },
  uniswapRouter: { role: "External", purpose: "Uniswap V2 router used for graduation liquidity and post-graduation swaps." },
  uniswapFactory: { role: "External", purpose: "Uniswap V2 factory." },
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
            <li>Graduation LP tokens are locked permanently in LiquidityManager.</li>
            <li>Only ProtocolAccessManager roles can change protocol parameters; frontend/backend keys have no power.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
