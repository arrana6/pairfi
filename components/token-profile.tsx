"use client";

import { TokenAvatar } from "@/components/token-avatar";
import { TokenSocialLinks } from "@/components/token-socials";
import { descriptionText, sanitizeLogoUrl, visibleTokenLinks, type TokenSocialFields } from "@/lib/token-links";

export type TokenProfileData = {
  name: string;
  symbol: string;
  logoUrl?: string | null;
  description?: string | null;
} & TokenSocialFields;

export function TokenProjectCard({ token }: { token: TokenProfileData }) {
  const links = visibleTokenLinks(token);
  const logo = sanitizeLogoUrl(token.logoUrl);
  return (
    <div className="space-y-4 rounded-md border bg-card p-4 text-sm">
      <div>
        <p className="kicker">Project</p>
        <div className="mt-2 flex items-start gap-3">
          <TokenAvatar symbol={token.symbol} logoUrl={logo} size={48} />
          <div className="min-w-0">
            <p className="text-lg font-semibold tracking-tight">{token.symbol}</p>
            <p className="text-sm text-muted-foreground">{token.name}</p>
          </div>
        </div>
        <p className="mt-3 whitespace-pre-line text-muted-foreground">{descriptionText(token.description)}</p>
      </div>
      {links.length > 0 && (
        <div>
          <p className="kicker">Links</p>
          <TokenSocialLinks fields={token} labeled className="mt-2" />
        </div>
      )}
    </div>
  );
}
