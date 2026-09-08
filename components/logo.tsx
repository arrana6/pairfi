import Link from "next/link";
import { cn } from "@/lib/utils";

export function BrandMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/pairfi-mark.png"
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0 object-contain drop-shadow-[0_0_10px_oklch(0.58_0.10_232_/_0.35)]", className)}
    />
  );
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn("flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <BrandMark size={40} />
      <span className="text-[1.75rem] leading-none">
        Pair<span className="text-primary">Fi</span>
      </span>
    </Link>
  );
}
