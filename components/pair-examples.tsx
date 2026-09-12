import { ILLUSTRATIVE_PAIRS } from "@/lib/product/catalog";
import { PairTicker } from "@/components/pair-identity";
import { cn } from "@/lib/utils";

export function PairExamples({ className }: { className?: string }) {
  return (
    <section className={cn("rounded-md border bg-card p-4 md:p-5", className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">Pair-centric markets</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Every market is a TOKEN / QUOTE relationship</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            These structures show how PairFi names a market. They are illustrative only — they are not registered assets
            and they are not live pairs.
          </p>
        </div>
        <span className="rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">Examples · not live</span>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {ILLUSTRATIVE_PAIRS.map((p) => (
          <li key={`${p.base}-${p.quote}`} className="rounded-md border bg-background/40 px-3 py-3">
            <PairTicker base={p.base} quote={p.quote} size="sm" />
            <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{p.note}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
