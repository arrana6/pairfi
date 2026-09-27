import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { publicClient } from "@/lib/admin/auth";
import { json } from "@/lib/api/serialize";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { activeChain } from "@/lib/chain/config";
import { FeeManagerAbi } from "@/lib/abis";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async () => {
  const { feeManager } = loadDeployment(activeChain.id);
  const [history, proposals, state] = await Promise.all([
    prisma.feeChange.findMany({ orderBy: { timestamp: "desc" }, take: 50 }),
    prisma.multisigProposal.findMany({ where: { kind: { in: ["FEE_CHANGE", "LAUNCH_FEE_CHANGE"] } }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.protocolState.findUnique({ where: { id: 1 } }),
  ]);
  let onChain: {
    creatorFeeBps: number;
    protocolFeeBps: number;
    launchFee: string;
    secondaryPairActivationFeeUsd: string;
    maxTradingFeeBps: number;
    maxLaunchFee: string;
    maxSecondaryActivationUsd: string;
  } | null = null;
  if (feeManager) {
    try {
      const [c, p, l, maxT, maxL] = await Promise.all([
        publicClient.readContract({ address: feeManager, abi: FeeManagerAbi, functionName: "creatorFeeBps" }),
        publicClient.readContract({ address: feeManager, abi: FeeManagerAbi, functionName: "protocolFeeBps" }),
        publicClient.readContract({ address: feeManager, abi: FeeManagerAbi, functionName: "launchFee" }),
        publicClient.readContract({ address: feeManager, abi: FeeManagerAbi, functionName: "MAX_TRADING_FEE_BPS" }),
        publicClient.readContract({ address: feeManager, abi: FeeManagerAbi, functionName: "MAX_LAUNCH_FEE" }),
      ]);
      let secondary = 0n;
      let maxSecondary = 0n;
      try {
        secondary = (await publicClient.readContract({
          address: feeManager,
          abi: FeeManagerAbi,
          functionName: "secondaryPairActivationFeeUsd",
        })) as bigint;
        maxSecondary = (await publicClient.readContract({
          address: feeManager,
          abi: FeeManagerAbi,
          functionName: "MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD",
        })) as bigint;
      } catch {
        secondary = 0n;
        maxSecondary = 0n;
      }
      onChain = {
        creatorFeeBps: Number(c),
        protocolFeeBps: Number(p),
        launchFee: l.toString(),
        secondaryPairActivationFeeUsd: secondary.toString(),
        maxTradingFeeBps: Number(maxT),
        maxLaunchFee: maxL.toString(),
        maxSecondaryActivationUsd: maxSecondary.toString(),
      };
    } catch {}
  }
  return json({ onChain, indexed: state, history, proposals, feeManager });
});

export const GET = withNativeApi(localGET);
