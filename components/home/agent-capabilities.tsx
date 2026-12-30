import Link from "next/link";
import type { ComponentType } from "react";
import { Binoculars, Compass, Wand2 } from "lucide-react";
import { CONFIGURE_NOTE, TEMPLATE_ICON, configureHref, templateDefaults } from "@/components/home/board-scanners";
import { AGENT_TEMPLATES } from "@/lib/agents/definitions/templates";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { cn } from "@/lib/utils";

type Scope = "market" | "chain" | "both" | "custom";

const SCOPE_LABEL: Record<Scope, string> = {
  market: "One market",
  chain: "Chain-wide",
  both: "Market or chain",
  custom: "Your rules",
};

const SCOPE_TONE: Record<Scope, string> = {
  market: "border-white/25 bg-white/10 text-[#F8FAFC]",
  chain: "border-white/15 bg-white/[0.06] text-[#F8FAFC]",
  both: "border-white/10 bg-white/[0.04] text-[#C5C8CE]",
  custom: "border-white/10 bg-white/[0.04] text-muted-foreground",
};

const TEMPLATE_ROWS: readonly { id: TemplateId; scope: Scope }[] = [
  { id: "new-launch-hunter", scope: "chain" },
  { id: "momentum-scout", scope: "chain" },
  { id: "whale-watcher", scope: "both" },
  { id: "rwa-scout", scope: "chain" },
  { id: "pair-hunter", scope: "chain" },
  { id: "custom", scope: "custom" },
];

export function AgentCapabilities() {
  const templates = TEMPLATE_ROWS.flatMap((row) => {
    const template = AGENT_TEMPLATES.find((item) => item.id === row.id);
    return template ? [{ ...row, template }] : [];
  });
  return (
    <div className="space-y-1.5">
      <ul className="w-full min-w-0 max-w-full divide-y divide-white/5 rounded-lg border bg-card/40" aria-label="Agent scanners">
        <CapabilityRow
          icon={Binoculars}
          title="Pool Watcher"
          scope="market"
          detail="Open a market, then Watch this market"
          href="#terminal"
          cta="Pick a market"
        />
        {templates.map(({ id, scope, template }) => (
          <CapabilityRow
            key={id}
            icon={TEMPLATE_ICON[id] ?? (id === "custom" ? Wand2 : Compass)}
            title={template.title}
            scope={scope}
            detail={id === "custom" ? template.description : templateDefaults(template)}
            description={template.description}
            href={configureHref(id)}
            cta="Configure"
          />
        ))}
      </ul>
      <p className="px-1 text-[11px] text-muted-foreground">{CONFIGURE_NOTE}</p>
    </div>
  );
}

function CapabilityRow({ icon: Icon, title, scope, detail, description, href, cta }: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  scope: Scope;
  detail: string;
  description?: string;
  href: string;
  cta: string;
}) {
  return (
    <li className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2" data-agent-capability={title} title={description}>
      <Icon className="size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="min-w-0 truncate text-[13px] font-medium" title={title}>{title}</h3>
          <span className={cn("shrink-0 rounded-full border px-1.5 py-px text-[10px]", SCOPE_TONE[scope])}>{SCOPE_LABEL[scope]}</span>
        </div>
        <p className="min-w-0 truncate text-[11px] text-muted-foreground" title={detail}>{detail}</p>
      </div>
      <Link href={href} className="inline-flex min-h-8 shrink-0 items-center rounded border border-[#282D35] bg-[#20242B] px-2 text-[11px] font-medium text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">{cta}</Link>
    </li>
  );
}
