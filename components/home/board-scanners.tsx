import Link from "next/link";
import type { ComponentType } from "react";
import { Compass, Crosshair, Fish, Info, Landmark, Rocket, Search, Zap } from "lucide-react";
import { AGENT_TEMPLATES, type AgentTemplate } from "@/lib/agents/definitions/templates";
import { SCHEDULE_PRESETS } from "@/lib/agents/definitions/schedule";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { agentHref } from "@/lib/agents/catalog";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

export const TEMPLATE_ICON: Partial<Record<TemplateId, ComponentType<{ className?: string }>>> = {
  "new-launch-hunter": Rocket,
  "pair-hunter": Crosshair,
  "momentum-scout": Zap,
  "whale-watcher": Fish,
  "rwa-scout": Landmark,
};

const MARKET_WIDE: readonly TemplateId[] = ["rwa-scout", "whale-watcher", "pair-hunter"];
const MOVERS: readonly TemplateId[] = ["momentum-scout", "whale-watcher"];

const SCANNERS_BY_BOARD: Record<string, readonly TemplateId[]> = {
  all: MARKET_WIDE,
  liquidity: MARKET_WIDE,
  new: ["new-launch-hunter", "pair-hunter", "momentum-scout"],
  volume: MOVERS,
  trending: MOVERS,
  gainers: MOVERS,
  losers: MOVERS,
};

export const CONFIGURE_NOTE = "Configure saves a scan setup with a default schedule. It runs only when the agents worker is enabled. Sign-in required.";

export function configureHref(id: TemplateId) {
  return `/agents/create?template=${id}`;
}

/** Default filters straight from the template's strategy config. */
export function templateDefaults(template: AgentTemplate): string {
  const config = template.strategyConfig;
  const parts: string[] = [];
  if (config.ageRange.maxHours != null) parts.push(`≤ ${config.ageRange.maxHours}h old`);
  if (config.minimumLiquidityUsd != null) parts.push(`liq ≥ ${formatUsd(config.minimumLiquidityUsd)}`);
  if (config.minimumVolumeUsd != null) parts.push(`vol ≥ ${formatUsd(config.minimumVolumeUsd)}`);
  if (config.volumeGrowthPercent != null) parts.push(`vol +${config.volumeGrowthPercent}%`);
  if (config.walletAccumulation) parts.push("wallet accumulation");
  if (config.pairFiMarket === "missing") parts.push("no DEXOMO market");
  const schedule = SCHEDULE_PRESETS.find((preset) => preset.id === template.schedulePreset)?.label;
  if (schedule) parts.push(`default ${schedule}`);
  return parts.join(" · ");
}

export function BoardScanners({ board, boardLabel }: { board: string; boardLabel: string }) {
  const ids = SCANNERS_BY_BOARD[board] ?? MARKET_WIDE;
  const templates = ids.flatMap((id) => AGENT_TEMPLATES.filter((template) => template.id === id));
  return (
    <div className="border-t bg-primary/[0.025]" aria-label={`Scanners for the ${boardLabel} board`} data-board-scanners={board}>
      <div className="flex min-w-0 max-w-full flex-wrap items-stretch gap-2 overflow-x-auto px-2 py-1.5 [scrollbar-width:thin]">
        <span className="kicker shrink-0 pl-1 text-primary/90">Scan {boardLabel}</span>
        {templates.map((template) => {
          const Icon = TEMPLATE_ICON[template.id] ?? Compass;
          return (
            <div
              key={template.id}
              className="group flex min-w-0 max-w-full basis-full items-start gap-2 rounded-md border border-white/10 bg-background/50 py-1 pl-2 pr-1 sm:basis-[calc(50%-0.25rem)] xl:basis-[calc(33.333%-0.34rem)]"
              title={`${template.description} Defaults: ${templateDefaults(template)}.`}
              data-scanner={template.id}
            >
              <Icon className="size-3.5 text-primary" aria-hidden />
              <span className="leading-tight">
                <span className="block text-xs font-medium">{template.title}</span>
                <span className="block whitespace-normal text-[10px] leading-snug text-muted-foreground">{templateDefaults(template)}</span>
              </span>
              <Link
                href={configureHref(template.id)}
                className="ml-1 rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20"
                aria-label={`Configure ${template.title}`}
              >
                Configure
              </Link>
            </div>
          );
        })}
        <span className="mx-1 h-6 w-px shrink-0 bg-white/10" aria-hidden />
        <LiveLink href={agentHref("pair-scout")} icon={Compass} label="Pair Scout" />
        <LiveLink href={agentHref("dyor")} icon={Search} label="DYOR" />
      </div>
      <p className="flex items-center gap-1.5 px-3 pb-1.5 text-[10px] text-muted-foreground">
        <Info className="size-3 shrink-0" aria-hidden />
        {CONFIGURE_NOTE} Pair Scout and DYOR are read-only and need no sign-in.
      </p>
    </div>
  );
}

function LiveLink({ href, icon: Icon, label }: { href: string; icon: ComponentType<{ className?: string }>; label: string }) {
  return (
    <Link href={href} className={cn("flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-400/20 bg-emerald-400/[0.06] px-2 py-1 text-xs hover:border-emerald-400/40")}>
      <Icon className="size-3.5 text-emerald-300" aria-hidden />
      {label}
      <span className="text-[10px] text-emerald-200/80">Live</span>
    </Link>
  );
}
