import Link from "next/link";
import { cn } from "@/lib/utils";

export function BrandMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/dexomo-mark-mono.png"
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0 object-contain", className)}
    />
  );
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link href={href} aria-label="DEXOMO" className={cn("inline-flex items-center", className)}>
      <BrandMark size={28} className="sm:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/dexomo-lockup-mono.png"
        alt=""
        width={870}
        height={192}
        className="hidden h-7 w-auto object-contain sm:block sm:h-8"
      />
    </Link>
  );
}
