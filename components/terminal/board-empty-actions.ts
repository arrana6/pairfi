export type BoardAction = { href: string; label: string };

/**
 * Gainers and Losers can still move to the All board when the source is down.
 * The All board is a navigation target, not a claim that rows exist.
 */
export function unavailableBoardActions(board: string, alternatives: readonly BoardAction[], allHref: string): BoardAction[] {
  if (board !== "gainers" && board !== "losers") return [...alternatives];
  if (alternatives.some((action) => action.label === "View all markets")) return [...alternatives];
  return [{ href: allHref, label: "View all markets" }, ...alternatives];
}
