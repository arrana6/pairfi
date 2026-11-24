export type SubmitRequest = {
  idempotencyKey: string;
  orderId: string;
  pairId: string;
  side: "BUY" | "SELL";
  wallet: string;
  amountIn: bigint;
  minOut: bigint;
};

export type FillReceipt = {
  idempotencyKey: string;
  orderId: string;
  pairId: string;
  side: "BUY" | "SELL";
  wallet: string;
  amountIn: string;
  amountOut: string;
  fee: string;
  priceUsdMicro: string;
  txRef: string;
  createdAt: string;
};

export interface ExecutionVenue {
  readonly kind: "paper" | "live";
  readonly label: string;
  submissions: number;
  submit(request: SubmitRequest): FillReceipt;
  getReceipt(idempotencyKey: string): FillReceipt | null;
}
