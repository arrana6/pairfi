import { PAIRFI_NATIVE_VENUE_ID, ROBINHOOD_V2_VENUE, ROBINHOOD_V3_VENUE, ROBINHOOD_V4_VENUE } from "@/lib/discovery/constants";
import { OBSERVATION_SOURCE, type ObservationSourceType } from "@/lib/agents/observations/types";

/** Maps an existing discovery venue id onto the agent observation source. */
export function sourceTypeForVenue(venueId: string | null | undefined): ObservationSourceType {
  const venue = (venueId ?? "").trim().toLowerCase();
  if (venue === ROBINHOOD_V4_VENUE.venueId || venue === "robinhood_v4" || venue === "uniswap_v4") {
    return OBSERVATION_SOURCE.ROBINHOOD_V4;
  }
  if (venue === ROBINHOOD_V3_VENUE.venueId || venue === "robinhood_v3" || venue === "uniswap_v3") {
    return OBSERVATION_SOURCE.ROBINHOOD_V3;
  }
  if (venue === ROBINHOOD_V2_VENUE.venueId || venue === "robinhood_v2" || venue === "uniswap_v2") {
    return OBSERVATION_SOURCE.ROBINHOOD_V2;
  }
  if (venue === PAIRFI_NATIVE_VENUE_ID || venue === "pairfi_native" || venue === "pairfi") {
    return OBSERVATION_SOURCE.PAIRFI_NATIVE;
  }
  return OBSERVATION_SOURCE.EXTERNAL_PROVIDER;
}
