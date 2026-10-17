import type { Abi, Address, ContractFunctionArgs, ContractFunctionName, Hash } from "viem";
import { activeChain } from "@/lib/chain/config";
import { isProtocolConfigured, protocolNotReadyReason, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { humanizeError } from "@/lib/errors";
import { HOSTED_TRADING_LOCK_MESSAGE, hostedWriteBlocked } from "@/lib/preview/hosted-trading-lock";

export type TxStage = "idle" | "preparing" | "wallet" | "submitting" | "pending" | "confirmed" | "failed";

export type TxState = {
  stage: TxStage;
  hash?: Hash;
  error?: string;
  label?: string;
};

export type WriteStep<TAbi extends Abi = Abi> = {
  label: string;
  address: Address;
  abi: TAbi;
  functionName: ContractFunctionName<TAbi, "nonpayable" | "payable">;
  args?: ContractFunctionArgs<TAbi, "nonpayable" | "payable", ContractFunctionName<TAbi, "nonpayable" | "payable">>;
  value?: bigint;
  /** Skip this step when it is not needed (e.g. allowance already sufficient). */
  skip?: () => Promise<boolean>;
};

type WriteExecutor = {
  simulateContract: (args: never) => Promise<{ request: unknown }>;
  waitForTransactionReceipt: (args: { hash: Hash; confirmations: number }) => Promise<{ status: string }>;
};

type SigningClient = {
  writeContract: (args: never) => Promise<Hash>;
};

/**
 * Wallet write lifecycle shared by Launch, Buy, Sell, graduation, and secondary-pair signing.
 * The hosted lock runs before simulation, allowance checks, and writeContract.
 */
export async function executeWriteSteps<TAbi extends Abi = Abi>(input: {
  env?: Record<string, string | undefined>;
  address?: Address;
  walletClient: unknown;
  publicClient?: WriteExecutor | null;
  getSigningClient: (address: Address, allowSwitch?: boolean) => Promise<SigningClient>;
  steps: WriteStep<TAbi>[];
  onConfirmed?: (hash: Hash, stepIndex: number) => void | Promise<void>;
  setState: (state: TxState) => void;
}): Promise<Hash | null> {
  const { address, walletClient, publicClient, getSigningClient, steps, onConfirmed, setState } = input;
  if (hostedWriteBlocked(steps.map((step) => String(step.functionName)), input.env)) {
    setState({ stage: "failed", error: HOSTED_TRADING_LOCK_MESSAGE });
    return null;
  }
  if (!address || !walletClient || !publicClient) {
    setState({ stage: "failed", error: "Sign in or connect your wallet first." });
    return null;
  }
  const notReady = protocolNotReadyReason(activeChain.id);
  if (notReady || !isProtocolConfigured) {
    setState({ stage: "failed", error: notReady ?? protocolNotReadyReason(activeChain.id) ?? "PairFi contracts are not configured." });
    return null;
  }
  for (const step of steps) {
    if (!step.address || step.address === ZERO_ADDRESS) {
      setState({
        stage: "failed",
        error: `A required contract address is missing for "${step.label}". Refusing to send a transaction on the wrong or unconfigured chain.`,
      });
      return null;
    }
  }
  let lastHash: Hash | null = null;
  try {
    setState({ stage: "preparing", label: `Checking wallet on ${activeChain.name}` });
    await getSigningClient(address, true);
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.skip && (await step.skip())) continue;

      setState({ stage: "preparing", label: step.label });
      const { request } = await publicClient.simulateContract({
        account: address,
        address: step.address,
        abi: step.abi,
        functionName: step.functionName,
        args: step.args as readonly unknown[] | undefined,
        value: step.value,
        chain: activeChain,
      } as never);

      const signer = await getSigningClient(address);
      setState({ stage: "wallet", label: step.label });
      const hash = await signer.writeContract({ ...(request as object), chain: activeChain } as never);
      lastHash = hash;
      setState({ stage: "pending", hash, label: step.label });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
      if (receipt.status !== "success") {
        throw new Error("Transaction reverted on-chain.");
      }
      await onConfirmed?.(hash, i);
    }
    setState({ stage: "confirmed", hash: lastHash ?? undefined, label: steps[steps.length - 1]?.label });
    return lastHash;
  } catch (err) {
    const message = humanizeError(err);
    const rejected = /rejected in wallet/i.test(message);
    const simulated = !lastHash && !rejected;
    setState({
      stage: "failed",
      error: simulated
        ? message.startsWith("Transaction failed")
          ? "Transaction simulation failed. Refresh the quote and try again."
          : `Transaction simulation failed. ${message}`
        : message,
      hash: lastHash ?? undefined,
    });
    return null;
  }
}
