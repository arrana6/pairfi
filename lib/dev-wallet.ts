import { createConnector } from "wagmi";
import { createWalletClient, http, numberToHex, type Chain, type EIP1193Parameters, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * LOCAL DEVELOPMENT ONLY.
 * A wagmi connector backed by an in-memory Anvil account so the full flow (launch, trade, admin SIWE) can be
 * exercised on a local chain without a browser extension. It is registered only when
 * NEXT_PUBLIC_ENABLE_DEV_WALLET=true and the configured chain id is 31337 — never on testnet or mainnet.
 * The key used is Anvil's well-known default account #0 and controls nothing of value.
 */
export const ANVIL_DEFAULT_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const STORAGE_KEY = "pairfi.devwallet.connected";

export function devWallet({ chain, privateKey = ANVIL_DEFAULT_KEY }: { chain: Chain; privateKey?: Hex }) {
  const account = privateKeyToAccount(privateKey);
  const rpc = chain.rpcUrls.default.http[0];
  const wallet = createWalletClient({ account, chain, transport: http(rpc) });

  const provider = {
    async request({ method, params }: EIP1193Parameters) {
      const p = (params ?? []) as unknown[];
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [account.address];
        case "eth_chainId":
          return numberToHex(chain.id);
        case "personal_sign": {
          const [data] = p as [Hex, string];
          return wallet.signMessage({ message: { raw: data } });
        }
        case "eth_signTypedData_v4": {
          const [, json] = p as [string, string];
          const typed = JSON.parse(json);
          return wallet.signTypedData({ ...typed, account });
        }
        case "eth_sendTransaction": {
          const [tx] = p as [{ to?: Hex; data?: Hex; value?: Hex; gas?: Hex }];
          return wallet.sendTransaction({
            to: tx.to,
            data: tx.data,
            value: tx.value ? BigInt(tx.value) : undefined,
            gas: tx.gas ? BigInt(tx.gas) : undefined,
          });
        }
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
          return null;
        default:
          return wallet.request({ method, params } as never);
      }
    },
    on() {},
    removeListener() {},
  };

  return createConnector(() => ({
    id: "pairfi-dev-wallet",
    name: "Anvil Dev Wallet (local)",
    type: "devWallet",
    async connect(parameters) {
      if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, "1");
      const accounts = parameters?.withCapabilities ? [{ address: account.address, capabilities: {} }] : [account.address];
      return { accounts, chainId: chain.id } as never;
    },
    async disconnect() {
      if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
    },
    async getAccounts() {
      return [account.address];
    },
    async getChainId() {
      return chain.id;
    },
    async getProvider() {
      return provider;
    },
    async isAuthorized() {
      return typeof window !== "undefined" && window.localStorage.getItem(STORAGE_KEY) === "1";
    },
    async switchChain() {
      return chain;
    },
    onAccountsChanged() {},
    onChainChanged() {},
    onDisconnect() {},
  }));
}
