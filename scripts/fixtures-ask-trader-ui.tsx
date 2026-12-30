/** Browser fixture mount. Never included in application routes or production bundles. */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MarketExperience } from "@/components/terminal/market-experience";

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
function Fixture() {
  const [choice, setChoice] = useState("native");
  const [authenticated, setAuthenticated] = useState(false);
  Object.assign(globalThis, { fixtureSignedIn: authenticated });
  const chainId = choice === "native" ? 46630 : choice === "unsupported" ? 1 : 4663;
  const venueId = choice === "native" ? "pairfi-native" : choice === "v4" ? "uniswap-v4" : "uniswap-v2";
  const poolId = choice === "native" ? id(100) : choice === "v4" ? id(101) : address(100);
  return <main className="mx-auto max-w-3xl space-y-4 p-4">
    <h1 className="text-xl">Local fixture · market research</h1>
    <label>Fixture market<select aria-label="Fixture market" value={choice} onChange={e => setChoice(e.target.value)}>{["native", "v2", "v4", "unsupported"].map(id => <option key={id}>{id}</option>)}</select></label>
    <button onClick={() => setAuthenticated(!authenticated)}>Fixture {authenticated ? "sign out" : "sign in"}</button>
    <MarketExperience key={`${chainId}:${venueId}:${poolId}`} chainId={chainId} asset={address(1)} quoteAsset={address(2)} venueId={venueId} poolId={poolId} pairLabel="ETH / USDC" marketHref={choice === "native" ? `/pairs/${poolId}` : `/discovery/markets/${chainId}/${venueId}/${poolId}`} researchHref="#research" walletsHref="#wallets" pairId={choice === "native" ? poolId : null} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
