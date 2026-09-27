import { BaseError, ContractFunctionRevertedError, InsufficientFundsError, UserRejectedRequestError, ChainMismatchError } from "viem";

/**
 * Human-readable error messages. The UI must never surface a bare "execution reverted".
 */
const CONTRACT_ERRORS: Record<string, string> = {
  InsufficientOutput: "Slippage exceeded. The price moved beyond your tolerance — refresh the quote or raise slippage.",
  DeadlineExpired: "The transaction deadline passed before it was mined. Please try again.",
  MarketPaused: "This market is paused by protocol risk controls. Trading will resume when it is unpaused on-chain.",
  TradingPausedGlobally: "Trading is paused protocol-wide by the emergency controls.",
  QuoteAssetNotActive: "The quote asset is not active in the Asset Registry. Buying is disabled; selling remains available.",
  CurveNotActive: "The bonding curve is no longer active. If the market is graduating, finalize graduation to trade on the AMM.",
  CurveNotGraduating: "This market has not reached its graduation target yet.",
  InsufficientReserve: "The curve does not hold enough reserve for this trade.",
  ZeroAmount: "Enter an amount greater than zero.",
  LaunchesPaused: "New launches are paused by the emergency controls.",
  QuoteOracleUnavailable: "The oracle for this quote asset is stale or unavailable. New launches with it are blocked until the feed recovers.",
  IncorrectLaunchFee: "The launch fee changed. Refresh and try again.",
  InvalidSymbol: "Symbol must be 2–12 uppercase letters or digits.",
  InvalidName: "Name must be 1–48 characters.",
  Unauthorized: "Your wallet does not hold the on-chain role required for this action.",
  FeeExceedsMax: "The requested fee exceeds the maximum enforced by the contract.",
  InvalidStatusTransition: "This status change is not allowed from the current state.",
  AssetAlreadyRegistered: "This contract address is already registered as an asset.",
  AssetNotRegistered: "This asset is not registered.",
  RegistryPaused: "The Asset Registry is paused by the emergency controls.",
  OnlyCreator: "Only the market creator can claim creator fees.",
  NothingToClaim: "There are no fees to claim yet.",
  ERC20InsufficientBalance: "Insufficient token balance.",
  ERC20InsufficientAllowance: "Token allowance is too low. Approve the spender first.",
  ReentrancyGuardReentrantCall: "Re-entrant call blocked.",
  OnlyRegisteredCurve: "Only a registered bonding curve may call the liquidity manager.",
  V4TooLittleReceived: "Slippage exceeded. The price moved beyond your tolerance — refresh the quote or raise slippage.",
  TransactionDeadlinePassed: "The transaction deadline passed before it was mined. Please try again.",
  AllowanceExpired: "Token allowance expired. Approve the token again to continue.",
  InsufficientAllowance: "Token allowance is too low. Approve the token first.",
};

export function humanizeError(err: unknown): string {
  if (!err) return "Unknown error";
  if (err instanceof BaseError || (typeof err === "object" && err !== null && "walk" in err)) {
    const base = err as BaseError;
    const rejected = base.walk((e) => e instanceof UserRejectedRequestError);
    if (rejected) return "Transaction rejected in wallet.";
    const funds = base.walk((e) => e instanceof InsufficientFundsError);
    if (funds) return "Insufficient ETH to pay for gas.";
    const mismatch = base.walk((e) => e instanceof ChainMismatchError);
    if (mismatch) return "Wrong network. Switch your wallet to the configured chain.";
    const revert = base.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert) {
      const name = revert.data?.errorName ?? revert.reason;
      if (name && CONTRACT_ERRORS[name]) return CONTRACT_ERRORS[name];
      const reason = `${revert.reason ?? ""} ${name ?? ""}`;
      if (/ERC20:\s*insufficient allowance|ERC20InsufficientAllowance/i.test(reason)) {
        return CONTRACT_ERRORS.ERC20InsufficientAllowance;
      }
      if (/ERC20:\s*insufficient balance|transfer amount exceeds balance|ERC20InsufficientBalance/i.test(reason)) {
        return CONTRACT_ERRORS.ERC20InsufficientBalance;
      }
      if (revert.reason) return `Transaction reverted: ${revert.reason}`;
      if (name) return `Transaction reverted (${name}).`;
    }
    const short = base.shortMessage ?? base.message;
    if (/user rejected|denied/i.test(short)) return "Transaction rejected in wallet.";
    if (/insufficient funds/i.test(short)) return "Insufficient ETH to pay for gas.";
    if (/chain mismatch|wrong network/i.test(short)) return "Wrong network. Switch your wallet to the configured chain.";
    if (/transfer amount exceeds balance|InsufficientBalance/i.test(short)) return "Insufficient token balance.";
    for (const [key, msg] of Object.entries(CONTRACT_ERRORS)) if (short.includes(key)) return msg;
    if (/execution reverted/i.test(short)) return "The transaction was reverted by the contract. Refresh the quote and try again.";
    return "Transaction failed. Check your network and balances, then try again.";
  }
  if (err instanceof Error) {
    if (/user rejected|denied/i.test(err.message)) return "Transaction rejected in wallet.";
    if (/insufficient funds/i.test(err.message)) return "Insufficient ETH to pay for gas.";
    if (/wrong network|chain mismatch/i.test(err.message)) return "Wrong network. Switch your wallet to the configured chain.";
    if (/active wallet changed/i.test(err.message)) return "Your active wallet changed. Review the account and try again.";
    if (/Choose an active wallet/i.test(err.message)) return "Choose an active wallet before continuing.";
    return "Transaction failed. Check your network and balances, then try again.";
  }
  return "Transaction failed. Please try again.";
}
