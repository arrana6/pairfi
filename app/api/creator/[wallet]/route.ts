import { hostedNativeUnavailableResponse, shouldRefuseHostedLocalNative, withNativeApi } from "@/lib/native-api";
import { serviceCreator } from "@/lib/data/service";
import { error, isAddress, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  if (shouldRefuseHostedLocalNative()) return hostedNativeUnavailableResponse();
  const { wallet } = await params;
  if (!isAddress(wallet)) return error("Invalid address");
  return json(await serviceCreator(wallet));
}

export const GET = withNativeApi(localGET);
