import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { sanitizeLogoUrl } from "@/lib/token-links";

export type TokenIconProps = {
  /** Used for the monogram fallback only. The icon is decorative: always render the symbol as text beside it. */
  symbol?: string | null;
  /** Remote logo. Anything that fails sanitizeLogoUrl (lib/token-links) falls back to the monogram. */
  logoUrl?: string | null;
  /** Pixel size. Default 20. */
  size?: number;
  className?: string;
};

function monogram(symbol: string | null | undefined): string {
  if (typeof symbol !== "string") return "";
  return symbol.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
}

/**
 * Flat token mark: the logo when it is safe, otherwise a tonal monogram. No random hues, no gradients.
 * Decorative (aria-hidden): the symbol must also appear as text next to it.
 */
export function TokenIcon({ symbol, logoUrl, size = 20, className }: TokenIconProps) {
  const safeLogo = sanitizeLogoUrl(logoUrl);
  const box = { width: size, height: size } as const;
  if (safeLogo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={safeLogo}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={cn("pf-terminal pf-glyph-ring shrink-0 rounded-full bg-pf-ink-3 object-cover", className)}
        style={box}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pf-terminal pf-glyph-ring inline-flex shrink-0 select-none items-center justify-center rounded-full bg-pf-ink-3 font-mono font-semibold text-pf-fg-2",
        className,
      )}
      style={{ ...box, fontSize: Math.max(8, Math.round(size * 0.4)) }}
    >
      {monogram(symbol)}
    </span>
  );
}

export type PairGlyphProps = {
  baseSymbol?: string | null;
  quoteSymbol?: string | null;
  baseLogoUrl?: string | null;
  quoteLogoUrl?: string | null;
  /** Pixel size of each token mark. Default 20. */
  size?: number;
  className?: string;
};

/** Two overlapping token marks for a pair (base in front of quote). Decorative; render the pair name as text beside it. */
export function PairGlyph({ baseSymbol, quoteSymbol, baseLogoUrl, quoteLogoUrl, size = 20, className }: PairGlyphProps) {
  const overlap = Math.round(size * 0.32);
  return (
    <span
      aria-hidden="true"
      className={cn("pf-terminal inline-flex shrink-0 items-center", className)}
      style={{ width: size * 2 - overlap, height: size }}
    >
      <TokenIcon symbol={baseSymbol} logoUrl={baseLogoUrl} size={size} className="relative z-[1]" />
      {/* The quote mark sits behind the base mark; its monogram is centred in the part that stays visible (see .pf-glyph-quote). */}
      <span className="pf-glyph-quote inline-flex" style={{ marginLeft: -overlap, "--pf-overlap": `${overlap}px` } as CSSProperties}>
        <TokenIcon symbol={quoteSymbol} logoUrl={quoteLogoUrl} size={size} />
      </span>
    </span>
  );
}
