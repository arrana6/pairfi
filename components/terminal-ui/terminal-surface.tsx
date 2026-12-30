import type { ElementType, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type TerminalSurfaceProps = HTMLAttributes<HTMLElement> & {
  /** Element to render. Use "main"/"section" when the root carries landmark semantics. Default "div". */
  as?: "div" | "main" | "section" | "article";
  /** Row/spacing density hint for descendants that read `data-density`. Default "compact". */
  density?: "compact" | "comfortable";
};

/**
 * Page-root wrapper for Layer 1 surfaces. It opens the `.pf-terminal` token scope (ink, text, up/down/accent tokens)
 * and sets terminal typography defaults. It paints NO background: the canvas is the host page background, so the
 * header, footer and page content never show a seam.
 *
 * Every other terminal-ui primitive also carries `.pf-terminal` on its own root, so primitives stay safe outside a
 * TerminalSurface (for example inside a native page). Use TerminalSurface once per page root.
 */
export function TerminalSurface({ as = "div", density = "compact", className, children, ...rest }: TerminalSurfaceProps) {
  const Tag = as as ElementType;
  return (
    <Tag className={cn("pf-terminal pf-surface", className)} data-density={density} {...rest}>
      {children}
    </Tag>
  );
}
