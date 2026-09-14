import { serviceCreator } from "@/lib/data/service";
import { error, isAddress, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!isAddress(wallet)) return error("Invalid address");
  return json(await serviceCreator(wallet));
}
