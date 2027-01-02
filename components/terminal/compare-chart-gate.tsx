"use client";

import { LoadingRows, UnavailableState } from "@/components/terminal-ui";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

export function CompareChartLoading() {
  return (
    <LoadingRows
      rows={4}
      label="Loading compared chart"
      caption="Fetching the indexed compared market before requesting candles. No bars are filled in while this waits."
    />
  );
}

export function CompareChartMissing({
  notFound,
  onRetry,
}: {
  notFound: boolean;
  onRetry: () => void;
}) {
  return (
    <UnavailableState
      compact
      title={notFound ? "Compared market not found" : "Compared chart unavailable"}
      description={
        notFound
          ? "This compared market is not in the Discovery index. Candle history was not treated as an empty pool."
          : "This compared market could not be loaded. No candles were invented."
      }
      retry={
        <button type="button" onClick={onRetry} className={`pf-t-sm text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
          Retry
        </button>
      }
    />
  );
}
