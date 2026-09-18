"use client";

import { Globe, Send, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  isSafeExternalHref,
  visibleTokenLinks,
  type TokenLinkKind,
  type TokenSocialFields,
  type VisibleTokenLink,
} from "@/lib/token-links";

function XMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.56 9.56 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}

function LinkIcon({ kind }: { kind: TokenLinkKind }) {
  const cls = "size-3.5";
  if (kind === "website") return <Globe className={cls} />;
  if (kind === "x") return <XMark className={cls} />;
  if (kind === "telegram") return <Send className={cls} />;
  if (kind === "discord") return <MessageCircle className={cls} />;
  return <GitHubMark className={cls} />;
}

function SocialAnchor({
  link,
  labeled,
}: {
  link: VisibleTokenLink;
  labeled: boolean;
}) {
  if (!isSafeExternalHref(link.href)) return null;
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      title={link.label}
      aria-label={link.label}
      className={cn(
        "inline-flex items-center justify-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground",
        labeled ? "gap-1.5 px-2 py-1 text-xs" : "size-8",
      )}
    >
      <LinkIcon kind={link.kind} />
      {labeled ? link.label : <span className="sr-only">{link.label}</span>}
    </a>
  );
}

export function TokenSocialLinks({
  fields,
  labeled = false,
  className,
}: {
  fields: TokenSocialFields;
  labeled?: boolean;
  className?: string;
}) {
  const links = visibleTokenLinks(fields);
  if (!links.length) return null;
  return (
    <div className={cn("flex max-w-full flex-wrap gap-1.5", className)}>
      {links.map((link) => (
        <SocialAnchor key={link.kind} link={link} labeled={labeled} />
      ))}
    </div>
  );
}
