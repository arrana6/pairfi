import { withNativeApi } from "@/lib/native-api";
import { serviceLaunchToken } from "@/lib/data/service";
import { error, isAddress, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!address || !isAddress(address)) return error("Invalid address");
  const result = await serviceLaunchToken(address);
  if ("error" in result) {
    return error(result.error ?? "Token not found", result.status ?? 404, undefined, "code" in result ? result.code : undefined);
  }
  return json(result);
}

export const GET = withNativeApi(localGET);
