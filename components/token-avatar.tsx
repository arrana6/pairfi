import { cn } from "@/lib/utils";
import { sanitizeLogoUrl } from "@/lib/token-links";

const PALETTE = [
  "from-violet-500/60 to-indigo-500/40",
  "from-emerald-500/60 to-teal-500/40",
  "from-amber-500/60 to-orange-500/40",
  "from-sky-500/60 to-cyan-500/40",
  "from-rose-500/60 to-pink-500/40",
  "from-lime-500/60 to-green-500/40",
];

function hashColor(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function TokenAvatar({ symbol, logoUrl, size = 32, className }: { symbol: string; logoUrl?: string | null; size?: number; className?: string }) {
  const safeLogo = sanitizeLogoUrl(logoUrl);
  if (safeLogo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={safeLogo}
        alt={symbol}
        width={size}
        height={size}
        className={cn("shrink-0 rounded-md object-cover bg-muted", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div
      className={cn("shrink-0 rounded-md bg-gradient-to-br flex items-center justify-center font-semibold text-white/90 select-none", hashColor(symbol), className)}
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.34) }}
      aria-hidden
    >
      {symbol.replace(/^T(?=[A-Z]{3,})/, "").slice(0, 3)}
    </div>
  );
}

export function PairAvatar({ base, quote, baseLogo, size = 32 }: { base: string; quote: string; baseLogo?: string | null; size?: number }) {
  const small = Math.round(size * 0.62);
  return (
    <div className="relative shrink-0" style={{ width: size + small * 0.5, height: size }}>
      <TokenAvatar symbol={base} logoUrl={baseLogo} size={size} />
      <div className="absolute -right-0 -bottom-0.5 rounded-md ring-2 ring-background">
        <TokenAvatar symbol={quote} size={small} />
      </div>
    </div>
  );
}
