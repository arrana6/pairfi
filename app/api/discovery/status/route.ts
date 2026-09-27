import { error, json } from "@/lib/api/serialize";
import { discoveryStatus } from "@/lib/discovery/queries";
import { documentedButDisabledVenues, venueSpecs } from "@/lib/discovery/venues";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const status = await discoveryStatus();
    return json({
      ...status,
      venues: venueSpecs(),
      documented: documentedButDisabledVenues(),
    });
  } catch (e) {
    return error(e instanceof Error ? e.message : "Discovery status unavailable", 503);
  }
}
