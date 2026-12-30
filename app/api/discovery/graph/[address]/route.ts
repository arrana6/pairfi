import { capabilityResponse } from "@/lib/public-data/document-response";
export const dynamic = "force-dynamic";
export async function GET() { return capabilityResponse(); }
