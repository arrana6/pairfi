import { isNonZeroBytes32, normalizeAddress, normalizeAmmPool } from "./model";

export type MarketGraduatedDecision = {
  kind: "V2" | "V4" | "UNKNOWN";
  status: "GRADUATED";
  /** V2 pool address, null for V4, undefined when ammPool must not be overwritten. */
  ammPool: string | null | undefined;
  registerV2Pool: string | null;
  unregisterPools: string[];
};

/**
 * Dual-path MarketGraduated.
 * Never persist the event's indexed `ammPool` argument as a V2 pool — on V4 that value is the locker.
 * On-chain `getPair().ammPool` is authoritative for V2. `readFailed` means `getPair` failed,
 * not that the optional `getV4Graduation` getter is missing on a legacy registry.
 */
export function decideMarketGraduated(input: {
  onChainAmmPool?: string | null;
  onChainV4PoolId?: string | null;
  onChainLocker?: string | null;
  eventAmmPool: string;
  existingV4?: boolean;
  readFailed?: boolean;
}): MarketGraduatedDecision {
  const v4 = Boolean(input.existingV4 || isNonZeroBytes32(input.onChainV4PoolId));
  if (v4) {
    const locker = normalizeAddress(input.onChainLocker) ?? normalizeAddress(input.eventAmmPool);
    const unregister = [locker, normalizeAddress(input.eventAmmPool)].filter(
      (value, index, all): value is string => Boolean(value) && all.indexOf(value) === index,
    );
    return {
      kind: "V4",
      status: "GRADUATED",
      ammPool: null,
      registerV2Pool: null,
      unregisterPools: unregister,
    };
  }
  if (input.readFailed) {
    return {
      kind: "UNKNOWN",
      status: "GRADUATED",
      ammPool: undefined,
      registerV2Pool: null,
      unregisterPools: [],
    };
  }
  const v2 = normalizeAmmPool(input.onChainAmmPool);
  if (v2) {
    return {
      kind: "V2",
      status: "GRADUATED",
      ammPool: v2,
      registerV2Pool: v2,
      unregisterPools: [],
    };
  }
  return {
    kind: "UNKNOWN",
    status: "GRADUATED",
    ammPool: undefined,
    registerV2Pool: null,
    unregisterPools: [],
  };
}
