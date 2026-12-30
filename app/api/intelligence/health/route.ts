import { error, json } from "@/lib/api/serialize";
import { probeIntelligenceHealth } from "@/lib/intelligence/hosted";

export const dynamic = "force-dynamic";

/** Explicit intelligence health. Never opens DB URLs on hosted web runtimes without a remote backend. */
export async function GET(req: Request) {
  const host = req.headers.get("host") ?? "localhost";
  try {
    const report = await probeIntelligenceHealth({ previewHost: host });
    if (!report.ok) return error(report.detail, 503);
    return json(report);
  } catch {
    return error("Intelligence service is temporarily unavailable.", 503);
  }
}
