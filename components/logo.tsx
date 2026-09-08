import Link from "next/link";
import { cn } from "@/lib/utils";

export function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/pairfi-mark.png"
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0 rounded-md", className)}
    />
  );
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <BrandMark size={28} />
      <span>
        Pair<span className="text-primary">Fi</span>
      </span>
    </Link>
  );
}
