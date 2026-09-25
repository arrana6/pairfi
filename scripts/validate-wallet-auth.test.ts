import assert from "node:assert/strict";
import { test } from "node:test";
import { createConfig, http } from "wagmi";
import { mock } from "wagmi/connectors";
import { connect, disconnect, getAccount } from "wagmi/actions";
import { defineChain, type Address } from "viem";
import { prepareWallet } from "../lib/wallet/prepare";
import { assertWalletUnchanged, isAdminPath, selectedWallet, walletError } from "../lib/wallet/policy";
import { resolveAdminPortalGate } from "../lib/admin/portal-gate";
const address = "0x0000000000000000000000000000000000000001" as Address;
const other = "0x0000000000000000000000000000000000000002" as Address;
const chain = (id: number) => defineChain({ id, name: `Test ${id}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:1"] } } });
function setup(rejectSwitch = false) {
  const config = createConfig({ chains: [chain(46630), chain(4663)], transports: { 46630: http(), 4663: http() }, connectors: [mock({ accounts: [address], features: { switchChainError: rejectSwitch } })], storage: null });
  const connector = config.connectors[0];
  const original = connector.getProvider.bind(connector);
  connector.getProvider = async (args) => {
    const provider = await original(args);
    return { ...provider, request: ((request: { method: string }) => {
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
  const base = { sessionLoading: false, walletReady: true, sessionAuthenticated: false, connectedWallet: address };
  assert.equal(resolveAdminPortalGate(base), "UNAUTHENTICATED");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: other }), "SESSION_WALLET_MISMATCH");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: address, connectedWallet: undefined }), "SESSION_LOCKED_WALLET_DISCONNECTED");
  assert.equal(resolveAdminPortalGate({ ...base, sessionAuthenticated: true, sessionWallet: address }), "AUTHENTICATED_AND_MATCHED");
});
test("errors do not leak arbitrary provider details", () => {
  assert.equal(walletError(new Error("sensitive RPC detail")), "We couldn’t complete that request. Please try again, or connect an existing wallet.");
  assert.match(walletError(new Error("User rejected")), /cancelled/);
  assert.match(walletError(new Error("insufficient funds")), /gas/);
});
