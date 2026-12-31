import type { ScannerStatusReport } from "@/lib/agents/scanner-capability";

const LABEL_CLASS: Record<ScannerStatusReport["availability"], string> = {
  ready: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  "auth-required": "border-white/15 bg-white/[0.06] text-[#F8FAFC]",
  "worker-required": "border-amber-200/30 bg-amber-200/10 text-amber-100",
  "config-required": "border-amber-200/30 bg-amber-200/10 text-amber-100",
  unavailable: "border-white/15 bg-white/5 text-foreground/80",
};

export function ScannerStatusPanel({ reports }: { reports: readonly ScannerStatusReport[] }) {
  return (
    <section className="space-y-3" aria-labelledby="scanner-status" data-scanner-status="panel">
      <div className="max-w-3xl">
        <h2 id="scanner-status" className="kicker">
          Scanner status
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          These eight agents and scanners are read-only. Pair Scout and DYOR stay public. Watchers and hunters need
          sign-in to save, and they scan only when the agents worker is running. This page does not start that worker,
          sign a transaction, or invent results.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {reports.map((report) => (
          <article
            key={report.id}
            data-scanner-id={report.id}
            data-scanner-availability={report.availability}
            className="rounded-md border bg-card p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold tracking-tight">{report.name}</h3>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${LABEL_CLASS[report.availability]}`}>
                {report.label}
              </span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{report.detail}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
