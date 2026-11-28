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
  market: "border-violet-400/30 bg-violet-400/10 text-violet-200",
  chain: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  both: "border-teal-400/30 bg-teal-400/10 text-teal-200",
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
      <ul className="divide-y divide-white/5 overflow-hidden rounded-lg border bg-card/40" aria-label="Agent scanners">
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
    <li className="flex items-center gap-2.5 px-3 py-2" data-agent-capability={title} title={description}>
      <Icon className="size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-medium">{title}</h3>
          <span className={cn("rounded-full border px-1.5 py-px text-[10px]", SCOPE_TONE[scope])}>{SCOPE_LABEL[scope]}</span>
        </div>
        <p className="truncate text-[11px] text-muted-foreground">{detail}</p>
      </div>
      <Link href={href} className="shrink-0 rounded border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20">{cta}</Link>
    </li>
  );
}
