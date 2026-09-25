import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { erc20Abi, type Address } from "viem";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { publicClient } from "@/lib/admin/auth";
import { error, json } from "@/lib/api/serialize";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { activeChain } from "@/lib/chain/config";
import { MockAggregatorV3Abi } from "@/lib/abis";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async () => {
  const assets = await prisma.asset.findMany({ orderBy: [{ status: "asc" }, { symbol: "asc" }] });
  const riskCounts = await prisma.riskAlert.groupBy({ by: ["asset"], where: { status: { in: ["OPEN", "REVIEW"] }, asset: { not: null } }, _count: { _all: true } });
  const risk = new Map(riskCounts.map((r) => [r.asset, r._count._all]));
  const launchedTokens = await prisma.token.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { metadata: true, _count: { select: { pairs: true } } },
  });
  return json({
    assets: assets.map((a) => ({ ...a, openAlerts: risk.get(a.address) ?? 0 })),
    launchedTokens: launchedTokens.map((t) => ({
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      creator: t.creator,
      createdAt: t.createdAt.toISOString(),
      marketCount: t._count.pairs,
      logoUrl: t.metadata?.logoUrl ?? null,
    })),
  });
});

const validateSchema = z.object({
  contract: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  oracle: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional().or(z.literal("")),
});

/**
 * Pre-flight validation for the asset addition flow. Performs the checks the spec requires before the
 * ASSET_MANAGER signs addAsset: contract exists, is ERC-20, decimals readable, oracle responds, not already
 * registered. For Stock Tokens the canonical address list should be cross-checked by the operator.
 */
const localPOST = adminRoute(["ASSET_MANAGER", "RISK_MANAGER"], async (_admin, req) => {
  const body = validateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const contract = body.data.contract as Address;
  const checks: { key: string; ok: boolean; detail: string }[] = [];

  const code = await publicClient.getCode({ address: contract }).catch(() => undefined);
  checks.push({ key: "contract", ok: Boolean(code && code !== "0x"), detail: code && code !== "0x" ? `Bytecode present (${(code.length - 2) / 2} bytes)` : "No contract code at this address" });

  let symbol = "";
  let name = "";
  let decimals: number | null = null;
  try {
    [symbol, name, decimals] = (await Promise.all([
      publicClient.readContract({ address: contract, abi: erc20Abi, functionName: "symbol" }),
      publicClient.readContract({ address: contract, abi: erc20Abi, functionName: "name" }),
      publicClient.readContract({ address: contract, abi: erc20Abi, functionName: "decimals" }),
    ])) as [string, string, number];
    checks.push({ key: "erc20", ok: true, detail: `${name} (${symbol}), ${decimals} decimals` });
  } catch {
    checks.push({ key: "erc20", ok: false, detail: "symbol()/name()/decimals() failed — not a standard ERC-20" });
  }

  const existing = await prisma.asset.findUnique({ where: { address: contract.toLowerCase() } });
  checks.push({ key: "registry", ok: !existing, detail: existing ? `Already registered as ${existing.symbol} (${existing.status})` : "Not yet registered" });

  const { assetRegistry } = loadDeployment(activeChain.id);
  checks.push({ key: "chain", ok: true, detail: `Chain ${activeChain.id} (${activeChain.name}); registry ${assetRegistry ?? "unconfigured"}` });

  let oraclePrice: string | null = null;
  if (body.data.oracle) {
    try {
      const [, answer, , updatedAt] = await publicClient.readContract({ address: body.data.oracle as Address, abi: MockAggregatorV3Abi, functionName: "latestRoundData" });
      const dec = await publicClient.readContract({ address: body.data.oracle as Address, abi: MockAggregatorV3Abi, functionName: "decimals" });
      oraclePrice = (Number(answer) / 10 ** Number(dec)).toString();
      const age = Math.floor(Date.now() / 1000 - Number(updatedAt));
      checks.push({ key: "oracle", ok: Number(answer) > 0 && age < 86_400, detail: `Answer ${oraclePrice} USD, updated ${age}s ago` });
    } catch {
      checks.push({ key: "oracle", ok: false, detail: "latestRoundData() failed — not a Chainlink-compatible feed" });
    }
  } else {
    checks.push({ key: "oracle", ok: false, detail: "No oracle supplied. Launches against this asset will be blocked until an oracle is set." });
  }

  return json({ symbol, name, decimals, oraclePrice, checks, canonicalNote: "For Stock Tokens, compare this address against the issuer's canonical Stock Token list before approval." });
});

export const GET = withNativeApi(localGET);
export const POST = withNativeApi(localPOST);
