import type { ReactNode } from "react";

export function ProductSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="pf-terminal scroll-mt-24 min-w-0 border border-pf-line bg-pf-ink-1 p-4">
      <h2 id={`${id}-title`} className="m-0 text-base font-medium text-pf-fg-1">
        {title}
      </h2>
      <div className="mt-3 min-w-0 space-y-3 pf-t-sm text-pf-fg-2">{children}</div>
    </section>
  );
}
