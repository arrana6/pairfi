import { useId, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { presentNode } from "./values";

export type PanelHeaderProps = {
  title: ReactNode;
  /** Short qualifier under or beside the title: scope, window, source. */
  description?: ReactNode;
  /** Right-aligned slot: FreshnessPill, filters, a link. */
  actions?: ReactNode;
  /** Heading level to render. Default 2. */
  level?: 2 | 3 | 4;
  /** DOM id for the heading, so a surrounding region can use aria-labelledby. */
  id?: string;
  className?: string;
};

/** Header line of a panel: pair-rail marker, title, optional description and actions slot. A hairline closes it. */
export function PanelHeader({ title, description: rawDescription, actions, level = 2, id, className }: PanelHeaderProps) {
  const Heading = `h${level}` as "h2" | "h3" | "h4";
  const description = presentNode(rawDescription);
  return (
    <div className={cn("pf-terminal flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-pf-line pb-2", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {/* The title never shrinks below its own text; the description wraps to its own line instead of being cut off. */}
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <span aria-hidden="true" className="pf-rail" />
          <Heading id={id} className="pf-t-sm m-0 min-w-0 truncate font-semibold uppercase tracking-[0.08em] text-pf-fg-1">
            {title}
          </Heading>
        </div>
        {description ? <span className="pf-t-xs min-w-0 text-pf-fg-3">{description}</span> : null}
      </div>
      {actions ? <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export type SectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  level?: 2 | 3 | 4;
  /** Heading id; the section is labelled by it (a named region landmark). Generated when omitted. */
  headingId?: string;
};

/** A titled section: PanelHeader + content. A labelled `section` so screen readers can jump between regions. */
export function Section({ title, description, actions, level = 2, headingId, className, children, ...rest }: SectionProps) {
  const generatedId = useId();
  const labelId = headingId ?? generatedId;
  return (
    <section aria-labelledby={labelId} className={cn("pf-terminal flex min-w-0 flex-col gap-3", className)} {...rest}>
      <PanelHeader title={title} description={description} actions={actions} level={level} id={labelId} />
      {children}
    </section>
  );
}
