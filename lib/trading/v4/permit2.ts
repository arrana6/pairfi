import type { Address } from "viem";
import { PERMIT2_ALLOWANCE_TTL_SECONDS, UINT160_MAX, UINT48_MAX } from "./constants";

export type Permit2PackedAllowance = {
  amount: bigint;
  expiration: bigint;
  nonce: bigint;
};

export function permit2ApproveArgs(
  token: Address,
  spender: Address,
  amount: bigint,
  nowSeconds: bigint,
  ttlSeconds = BigInt(PERMIT2_ALLOWANCE_TTL_SECONDS),
): { token: Address; spender: Address; amount: bigint; expiration: bigint } {
  if (amount <= 0n) throw new Error("Permit2 approval amount must be greater than zero.");
  if (amount > UINT160_MAX) throw new Error("Permit2 approval exceeds uint160.");
  const expiration = nowSeconds + ttlSeconds;
  if (expiration > UINT48_MAX) throw new Error("Permit2 expiration exceeds uint48.");
  return { token, spender, amount, expiration };
}

export function permit2AllowanceCovers(
  allowance: Permit2PackedAllowance | null | undefined,
  amount: bigint,
  nowSeconds: bigint,
): boolean {
  if (!allowance) return false;
  if (allowance.amount < amount) return false;
  return allowance.expiration > nowSeconds;
}

export function unpackPermit2Allowance(data: unknown): Permit2PackedAllowance | null {
  if (data == null) return null;
  if (Array.isArray(data) && data.length >= 2) {
    return {
      amount: BigInt(data[0] as bigint),
      expiration: BigInt(data[1] as bigint),
      nonce: BigInt((data[2] as bigint | undefined) ?? 0n),
    };
  }
  if (typeof data === "object" && "amount" in data && "expiration" in data) {
    const row = data as { amount: bigint; expiration: bigint | number; nonce?: bigint | number };
    return {
      amount: BigInt(row.amount),
      expiration: BigInt(row.expiration),
      nonce: BigInt(row.nonce ?? 0),
    };
  }
  return null;
}
