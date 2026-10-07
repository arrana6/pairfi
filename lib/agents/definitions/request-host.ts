import { headers } from "next/headers";

/** Host the Oracle API uses to recognize this Preview. */
export async function agentRequestHost(): Promise<string> {
  const headerList = await headers();
  const forwarded = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "";
  return forwarded.split(",")[0]?.trim() ?? "";
}
