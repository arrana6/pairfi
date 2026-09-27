import { hostedNativeUnavailableResponse, shouldRefuseHostedLocalNative, withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { error, json } from "@/lib/api/serialize";
import { optionalLinkError, persistTokenLinks, sanitizeLogoUrl, type TokenLinkKind } from "@/lib/token-links";

export const dynamic = "force-dynamic";

const optionalText = z.string().trim().max(200).optional().or(z.literal(""));

function socialField(kind: TokenLinkKind) {
  return optionalText.superRefine((v, ctx) => {
    const err = optionalLinkError(kind, v ?? "");
    if (err) ctx.addIssue({ code: "custom", message: err });
  });
}

const schema = z.object({
  creator: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  name: z.string().trim().min(1).max(48),
  symbol: z.string().trim().regex(/^[A-Z0-9]{2,12}$/, "Symbol must be 2-12 uppercase letters or digits"),
  description: z.string().trim().max(600).optional().or(z.literal("")),
  logoUrl: z
    .string()
    .max(400_000)
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || Boolean(sanitizeLogoUrl(v)), "Logo must be an image data URL or https URL"),
  website: socialField("website").optional(),
  x: socialField("x").optional(),
  telegram: socialField("telegram").optional(),
  discord: socialField("discord").optional(),
  github: socialField("github").optional(),
});

/**
 * Stores creator-supplied token metadata before the launch transaction. The returned id is embedded in
 * the on-chain metadataURI (pairfi://meta/<id>) and linked to the token when PairCreated is indexed.
 * Nothing here affects on-chain behaviour; it is display metadata only.
 */
async function localPOST(req: NextRequest) {
  if (shouldRefuseHostedLocalNative()) return hostedNativeUnavailableResponse();
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return error("Invalid metadata", 400, parsed.error.flatten());
  const d = parsed.data;
  const links = persistTokenLinks(d);

  try {
    const similar = await prisma.token.count({ where: { symbol: { equals: d.symbol, mode: "insensitive" } } });
    const meta = await prisma.tokenMetadata.create({
      data: {
        creator: d.creator.toLowerCase(),
        name: d.name,
        symbol: d.symbol,
        description: d.description || null,
        logoUrl: d.logoUrl ? sanitizeLogoUrl(d.logoUrl) : null,
        website: links.website,
        x: links.x,
        telegram: links.telegram,
        discord: links.discord,
        github: links.github,
      },
    });
    return json({ id: meta.id, metadataURI: `pairfi://meta/${meta.id}`, similarSymbols: similar });
  } catch {
    return error("Metadata unavailable", 503);
  }
}

async function localGET(req: NextRequest) {
  if (shouldRefuseHostedLocalNative()) return json({ similar: [] });
  const symbol = req.nextUrl.searchParams.get("symbol");
  if (!symbol) return json({ similar: [] });
  const similar = await prisma.token.findMany({
    where: { symbol: { equals: symbol, mode: "insensitive" } },
    select: { address: true, name: true, symbol: true, createdAt: true },
    take: 5,
  });
  return json({ similar });
}

export const GET = withNativeApi(localGET);
export const POST = withNativeApi(localPOST);
