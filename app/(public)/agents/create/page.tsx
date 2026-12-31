import type { Metadata } from "next";
import { AttachedMarketSnapshotPanel } from "@/components/agents/attached-market-snapshot";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { ScannerStatusPanel } from "@/components/agents/scanner-status";
import { loadAttachedMarketSnapshot } from "@/lib/agents/attached-market-read";
import { attachedHrefFromCreateSeed, seedFromCreateQuery } from "@/lib/agents/create-seed";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentsPersistenceNotice, readScannerRuntimeConfig, scannerStatusForCreateTemplate } from "@/lib/agents/scanner-capability";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a DEXOMO agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

const CREATE_MARKET_CAPTION =
  "Read-only Discovery figures for the market this create link would attach. Missing or incomplete metrics stay unavailable. This panel does not scan, sign, or start a worker.";

export default async function CreateAgentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const seed = seedFromCreateQuery({
    template: query.template,
    marketKey: query.marketKey,
    asset: query.asset,
    quote: query.quote,
    pair: query.pair,
    window: query.window,
  });
  const attachedHref = attachedHrefFromCreateSeed(seed);
  const marketSnapshot = attachedHref ? await loadAttachedMarketSnapshot(attachedHref) : null;
  const ownerId = await readAgentOwnerId();
  const scannerStatus = scannerStatusForCreateTemplate(typeof query.template === "string" ? query.template : seed?.templateId, {
    config: readScannerRuntimeConfig(),
    signedIn: Boolean(ownerId),
  });

  if (!ownerId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Create Agent</h1>
        {seed?.notice ? <p className="text-sm text-muted-foreground">{seed.notice}</p> : null}
        {scannerStatus ? <ScannerStatusPanel reports={[scannerStatus]} /> : null}
        {agentsPersistenceNotice() ? (
          <p className="text-sm text-amber-200" data-agents-persistence="notice">{agentsPersistenceNotice()}</p>
        ) : null}
        {marketSnapshot ? <AttachedMarketSnapshotPanel snapshot={marketSnapshot} caption={CREATE_MARKET_CAPTION} /> : null}
        <PersonalAccess
          title="Create Agent"
          body="Sign in to create an agent. Saving an agent does not submit a transaction."
        >
          <p className="text-sm text-muted-foreground">Sign in to create an agent.</p>
        </PersonalAccess>
      </div>
    );
  }

  return (
    <PersonalAccess
      title="Create Agent"
      body="Sign in to create an agent. Saving an agent does not submit a transaction."
    >
      {scannerStatus ? <ScannerStatusPanel reports={[scannerStatus]} /> : null}
      <CreateAgentFlow
        submit={createAgentAction}
        notice={seed?.notice ?? null}
        persistenceNotice={agentsPersistenceNotice()}
        marketSnapshot={marketSnapshot}
        initial={
          seed
            ? {
                templateId: seed.templateId,
                name: seed.name,
                instructions: seed.instructions,
                strategy: seed.strategy,
                schedulePreset: seed.schedulePreset,
              }
            : undefined
        }
      />
    </PersonalAccess>
  );
}
