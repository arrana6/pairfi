import { LoadingRows, TerminalSurface } from "@/components/terminal-ui";

export default function DiscoveryMarketLoading() {
  return (
    <TerminalSurface className="min-w-0">
      <LoadingRows rows={8} label="Loading market" caption="Loading. No pool figures are filled in while this waits." />
    </TerminalSurface>
  );
}
