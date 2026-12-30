import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { discoveryStatus } from "@/lib/discovery/queries";
import { discoveryFailure } from "@/lib/discovery/remote";
import { documentedButDisabledVenues, venueSpecs } from "@/lib/discovery/venues";

export const dynamic = "force-dynamic";

async function publicGET(_req: Request) {
  try {
    const status = await discoveryStatus();
    return json({
      ...status,
      venues: venueSpecs(),
      documented: documentedButDisabledVenues(),
    });
  } catch (e) {
    const failure = discoveryFailure(e, "Discovery status unavailable");
    return error(failure.message, 503);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
