"use client";

import Link from "next/link";
import { useEffect, useState, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { normalizePath } from "@/lib/product/shell-nav";

export function SectionNav({ label, items }: { label: string; items: readonly { href: string; label: string; state?: string; detail?: string }[] }) {
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [pathname]);

  return (
    <nav aria-label={label} className="pf-terminal -mx-1 flex min-w-0 flex-wrap border-b border-pf-line" onKeyDown={moveFocus}>
      {items.map((item) => {
        const active = sectionActive(item.href, pathname, hash);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            title={item.detail}
            className="pf-section-link"
          >
            {item.label}
            {item.state === "disabled" || item.state === "unavailable" ? <span className="ml-1 pf-t-micro uppercase tracking-[0.08em] text-pf-fg-3">{item.state}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

function sectionActive(href: string, pathname: string, hash: string): boolean {
  const [pathPart, hashPart] = href.split("#");
  const path = pathPart && pathPart.length > 0 ? pathPart : pathname;
  const current = normalizePath(pathname);
  const target = normalizePath(path);
  if (hashPart) {
    if (current !== target) return false;
    if (hash === `#${hashPart}`) return true;
    return hash === "" && hashPart === "overview";
  }
  return current === target || current.startsWith(`${target}/`);
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a")];
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home" ? 0 : event.key === "End" ? links.length - 1 : event.key === "ArrowRight" ? (index + 1) % links.length : (index - 1 + links.length) % links.length;
  links[next]?.focus();
}
