import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { THEME_NARRATIVES } from "@/lib/product/catalog";
import { NarrativeDetail } from "@/components/narrative-detail";
export default async function NarrativePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (slug === "macro") permanentRedirect("/narratives/inflation");
  const theme = THEME_NARRATIVES.find(t => t.narrativeSlug === slug);
  const verifiedName = (await headers()).get("x-pairfi-narrative-name");
  const name = theme?.label ?? (verifiedName ? decodeURIComponent(verifiedName) : null);
  if (!name) return <p role="status">Narrative data is temporarily unavailable.</p>;
  return <NarrativeDetail slug={slug} name={name} description={theme?.blurb ?? "A registered market theme."} />;
}
