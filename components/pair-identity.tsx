import { cn } from "@/lib/utils";

type Size = "sm" | "md" | "lg";

const TITLE: Record<Size, string> = {
  sm: "text-sm font-semibold tracking-tight",
  md: "text-base font-semibold tracking-tight",
  lg: "text-2xl font-semibold tracking-tight md:text-3xl",
};

export function PairTicker({
  base,
  quote,
  size = "md",
  className,
}: {
  base: string;
  quote: string;
  size?: Size;
  className?: string;
}) {
  return (
    <span className={cn(TITLE[size], className)}>
      <span>{base}</span>
      <span className="px-1 text-muted-foreground">/</span>
      <span>{quote}</span>
    </span>
  );
}

export function PairIdentity({
  base,
  quote,
  name,
  size = "md",
  showKicker = true,
  className,
}: {
  base: string;
  quote: string;
  name?: string | null;
  size?: Size;
  showKicker?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      {showKicker && <p className="kicker">Pair</p>}
      <p className={cn(TITLE[size], "truncate")}>
        <span>{base}</span>
        <span className="px-1 text-muted-foreground">/</span>
        <span>{quote}</span>
      </p>
      {name ? <p className="truncate text-xs text-muted-foreground">{name}</p> : null}
    </div>
  );
}
