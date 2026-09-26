import assert from "node:assert/strict";
import { test } from "node:test";
import { createConfig, http } from "wagmi";
import { mock } from "wagmi/connectors";
import { connect, disconnect, getAccount } from "wagmi/actions";
import { defineChain, encodeFunctionData, type Address, type Abi } from "viem";
import { prepareWallet } from "../lib/wallet/prepare";
import { assertWalletUnchanged, isAdminPath, selectedWallet, walletError } from "../lib/wallet/policy";
import { resolveAdminPortalGate } from "../lib/admin/portal-gate";
const address = "0x0000000000000000000000000000000000000001" as Address;
const other = "0x0000000000000000000000000000000000000002" as Address;
const chain = (id: number) => defineChain({ id, name: `Test ${id}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:1"] } } });
function setup(rejectSwitch = false, requests: { method: string; params?: unknown }[] = []) {
  const config = createConfig({ chains: [chain(46630), chain(4663)], transports: { 46630: http(), 4663: http() }, connectors: [mock({ accounts: [address], features: { switchChainError: rejectSwitch } })], storage: null });
  const connector = config.connectors[0];
  const original = connector.getProvider.bind(connector);
  connector.getProvider = async (args) => {
    const provider = await original(args);
    return { ...provider, request: ((request: { method: string; params?: unknown }) => {
      requests.push(request);
      if (request.method === "eth_sendTransaction") return Promise.resolve(`0x${"1".repeat(64)}`);
      if (request.method === "personal_sign") return Promise.resolve(`0x${"2".repeat(130)}`);
      if (request.method === "eth_accounts") return Promise.resolve([address]);
      // All other mock operations are handled locally. Never forward an RPC read/write.
      if (!["eth_chainId", "eth_requestAccounts", "wallet_switchEthereumChain"].includes(request.method)) throw new Error(`Unexpected RPC: ${request.method}`);
      return provider.request(request as Parameters<typeof provider.request>[0]);
    }) as typeof provider.request };
  };
  return config;
}
test("external signer resolves address and switches to testnet through real wagmi actions, without a transaction", async () => {
  const config = setup();
  await connect(config, { connector: config.connectors[0], chainId: 4663 });
  const signer = await prepareWallet(config, address, 46630, true);
  assert.equal(signer.account.address.toLowerCase(), address);
  assert.equal(await signer.getChainId(), 46630);
  await disconnect(config);
  await assert.rejects(prepareWallet(config, address, 46630), /wallet changed/);
});
test("rejected switch fails without an add-chain retry", async () => {
  const config = setup(true);
  await connect(config, { connector: config.connectors[0], chainId: 46630 });
  await assert.rejects(prepareWallet(config, address, 4663, true));
  assert.equal(getAccount(config).chainId, 46630);
  await disconnect(config);
});
test("account mismatch and wrong chain fail before signing", async () => {
  const config = setup();
  await connect(config, { connector: config.connectors[0], chainId: 46630 });
  await assert.rejects(prepareWallet(config, other, 46630), /wallet changed/);
  await assert.rejects(prepareWallet(config, address, 4663), /Wrong network/);
  assert.throws(() => assertWalletUnchanged(address, other), /wallet changed/);
  await disconnect(config);
});
test("wallet selection cannot fall through from an absent external wallet to embedded", () => {
  const wallets = [{ address, walletClientType: "privy" }, { address: other, walletClientType: "metamask" }];
  assert.equal(selectedWallet(wallets, other)?.walletClientType, "metamask");
  assert.equal(selectedWallet(wallets.slice(0, 1), other), undefined);
  assert.equal(selectedWallet(wallets, null), undefined);
  assert.equal(selectedWallet(wallets, address)?.address, address);
});
test("admin routes are isolated while public browsing remains outside admin", () => {
  for (const path of ["/admin", "/admin/users", "/admin/fees"]) assert.equal(isAdminPath(path), true);
  for (const path of ["/", "/markets", "/portfolio", "/administrator"]) assert.equal(isAdminPath(path), false);
  const base = { sessionLoading: false, walletReady: true, sessionAuthenticated: false, connectedWallet: address, connectedChainId: 46630, expectedChainId: 46630 };
  assert.equal(resolveAdminPortalGate(base), "UNAUTHENTICATED");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: other }), "SESSION_WALLET_MISMATCH");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: address, connectedWallet: undefined }), "SESSION_LOCKED_WALLET_DISCONNECTED");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: address }), "AUTHENTICATED_AND_MATCHED");
  assert.equal(resolveAdminPortalGate({ ...base, connectedChainId: 4663 }), "WRONG_CHAIN");
});
test("errors do not leak arbitrary provider details", () => {
  assert.equal(walletError(new Error("sensitive RPC detail")), "We couldn’t complete that request. Please try again, or connect an existing wallet.");
  assert.match(walletError(new Error("User rejected")), /cancelled/);
  assert.match(walletError(new Error("insufficient funds")), /gas/);
});

// These signing requests terminate at an in-memory provider, never at an RPC endpoint.
test("Buy, Sell, Launch and fee claims reach the selected EVM signing interface", async () => {
  const { BondingCurveAbi } = await import("../lib/abis/BondingCurve");
  const { PairFiFactoryAbi } = await import("../lib/abis/PairFiFactory");
  const requests: { method: string; params?: unknown }[] = [];
  const config = setup(false, requests);
  await connect(config, { connector: config.connectors[0], chainId: 46630 });
  const signer = await prepareWallet(config, address, 46630);
  const calls = [
    { abi: BondingCurveAbi, functionName: "buy", args: [1n, 0n, 9999999999n] },
    { abi: BondingCurveAbi, functionName: "sell", args: [1n, 0n, 9999999999n] },
    { abi: BondingCurveAbi, functionName: "claimCreatorFees", args: [] },
    { abi: PairFiFactoryAbi, functionName: "launch", args: [{ name: "Test", symbol: "TEST", quoteAsset: other, metadataURI: "test-only" }] },
  ] as const;
  for (const call of calls) {
    const data = encodeFunctionData({ abi: call.abi as Abi, functionName: call.functionName, args: call.args });
    await signer.sendTransaction({ account: address, to: other, data, chain: chain(46630) });
  }
  await signer.signMessage({ account: address, message: "PairFi local adapter test only" });
  const sent = requests.filter((request) => request.method === "eth_sendTransaction");
  assert.equal(sent.length, 4);
  for (const request of sent) {
    const transaction = (request.params as { from: string; to: string; data: string }[])[0];
    assert.equal(transaction.from.toLowerCase(), address);
    assert.equal(transaction.to.toLowerCase(), other);
    assert.ok(transaction.data.startsWith("0x"));
  }
  assert.equal(requests.filter((request) => request.method === "personal_sign").length, 1);
  await disconnect(config);
});
