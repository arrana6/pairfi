import { bootstrap } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function GET() {
  return bootstrap();
}
