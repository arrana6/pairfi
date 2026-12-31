import { LoadingRows, TerminalSurface } from "@/components/terminal-ui";

export default function DiscoveryCompareLoading() {
  return (
    <TerminalSurface className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] px-3 py-4 md:px-4">
      <LoadingRows rows={6} label="Loading comparison" caption="Loading. No comparison figures are filled in while this waits." />
    </TerminalSurface>
  );
}
