import { cn } from "@/lib/utils";

export type PreviewKind = "PREVIEW" | "COMING SOON" | "PRIVATE PREVIEW";

const TONE: Record<PreviewKind, string> = {
  PREVIEW: "border-sky-500/25 bg-sky-500/10 text-sky-200",
  "COMING SOON": "border-white/15 bg-white/[0.04] text-muted-foreground",
  "PRIVATE PREVIEW": "border-amber-500/30 bg-amber-500/10 text-amber-200",
};

export function PreviewState({ kind, className }: { kind: PreviewKind; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em]", TONE[kind], className)}>
      {kind}
    </span>
  );
}

export function previewKindFromConfig(config?: { dataMode?: string; previewLockTrading?: boolean } | null): PreviewKind | null {
  if (!config) return null;
  if (config.previewLockTrading) return "PRIVATE PREVIEW";
  if (config.dataMode === "demo") return "PREVIEW";
  return null;
}
