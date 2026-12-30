import type { Metadata } from "next";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { THEME_NARRATIVES } from "@/lib/product/catalog";
import { NarrativeDetail } from "@/components/narrative-detail";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const theme = THEME_NARRATIVES.find((item) => item.narrativeSlug === slug);
  return {
    title: theme?.label ?? "Narrative",
    description: "DEXOMO narrative research. Missing figures stay unavailable.",
  };
}
export default async function NarrativePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (slug === "macro") permanentRedirect("/narratives/inflation");
  const theme = THEME_NARRATIVES.find(t => t.narrativeSlug === slug);
  const verifiedName = (await headers()).get("x-pairfi-narrative-name");
  const name = theme?.label ?? (verifiedName ? decodeURIComponent(verifiedName) : null);
  if (!name) {
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Narrative</h1>
        <p role="status" className="mt-2 text-sm text-muted-foreground">Narrative data is temporarily unavailable.</p>
      </div>
    );
  }
  return <NarrativeDetail slug={slug} name={name} description={theme?.blurb ?? "A registered market theme."} />;
}
