import { LAUNCH_FLOW } from "@/lib/product/catalog";
import { cn } from "@/lib/utils";

export function LaunchProcess({ className }: { className?: string }) {
  return (
    <ol className={cn("grid gap-2 sm:grid-cols-5", className)}>
      {LAUNCH_FLOW.map((step, i) => (
        <li key={step.id} className="relative rounded-md border bg-card px-3 py-3">
          <p className="kicker">
            {String(i + 1).padStart(2, "0")}
            {i < LAUNCH_FLOW.length - 1 ? " →" : ""}
          </p>
          <p className="mt-1 text-sm font-semibold tracking-tight">{step.label}</p>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{step.detail}</p>
        </li>
      ))}
    </ol>
  );
}
