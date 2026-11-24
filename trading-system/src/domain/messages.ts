export type OrderIntent = {
  chainId: number;
  pairId: string;
  side: string;
  amountIn: string;
  minOut: string;
  quoteId: string;
  expiry: string;
  wallet: string;
};

export function orderIntentMessage(intent: OrderIntent): string {
  return [
    "PairFi Trading Intent",
    `chainId:${intent.chainId}`,
    `market:${intent.pairId.toLowerCase()}`,
    `side:${intent.side}`,
    `amountIn:${intent.amountIn}`,
    `minOut:${intent.minOut}`,
    `quoteId:${intent.quoteId}`,
    `expiry:${intent.expiry}`,
    `wallet:${intent.wallet.toLowerCase()}`,
  ].join("\n");
}

export type DelegationIntent = {
  agentId: string;
  owner: string;
  allowedMarkets: string[];
  allowedSides: string[];
  maxNotionalUsd: string;
  totalSpendCapUsd: string;
  dailySpendCapUsd: string;
  maxSlippageBps: number;
  expiresAt: string;
  nonce: string;
};

export function delegationMessage(intent: DelegationIntent): string {
  return [
    "PairFi Scoped Delegation",
    `agentId:${intent.agentId}`,
    `owner:${intent.owner.toLowerCase()}`,
    `allowedMarkets:${intent.allowedMarkets.map((m) => m.toLowerCase()).join(",")}`,
    `allowedSides:${intent.allowedSides.map((s) => s.toUpperCase()).join(",")}`,
    `maxNotionalUsd:${intent.maxNotionalUsd}`,
    `totalSpendCapUsd:${intent.totalSpendCapUsd}`,
    `dailySpendCapUsd:${intent.dailySpendCapUsd}`,
    `maxSlippageBps:${intent.maxSlippageBps}`,
    `expiresAt:${intent.expiresAt}`,
    `nonce:${intent.nonce}`,
  ].join("\n");
}

export function revocationMessage(input: { agentId: string; owner: string; nonce: string }): string {
  return [
    "PairFi Revoke Delegation",
    `agentId:${input.agentId}`,
    `owner:${input.owner.toLowerCase()}`,
    `nonce:${input.nonce}`,
  ].join("\n");
}
