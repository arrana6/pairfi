import { withNativeApi } from "@/lib/native-api";
import { serviceAsset } from "@/lib/data/service";
import { error, isAddress, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) return error("Invalid address");
  const result = await serviceAsset(address);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

export const GET = withNativeApi(localGET);
