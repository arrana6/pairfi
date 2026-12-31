import { LoadingRows, TerminalSurface } from "@/components/terminal-ui";

export default function DiscoveryAssetLoading() {
  return (
    <TerminalSurface className="min-w-0">
      <LoadingRows rows={8} label="Loading token" caption="Loading. No token figures are filled in while this waits." />
    </TerminalSurface>
  );
}
