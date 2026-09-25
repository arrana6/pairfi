import type { Config } from "wagmi";
import { getAccount, getWalletClient, switchChain } from "wagmi/actions";
import type { Address } from "viem";
import { assertWalletUnchanged } from "./policy";

export async function prepareWallet(config: Config, expectedAddress: Address, expectedChainId: number, allowSwitch = false) {
    let current = getAccount(config);
    assertWalletUnchanged(expectedAddress, current.address);
    if (current.chainId !== expectedChainId && allowSwitch) {
      // wagmi handles unsupported-chain addition. Rejections are never retried as adds.
      await switchChain(config, { chainId: expectedChainId });
    }
    current = getAccount(config);
    assertWalletUnchanged(expectedAddress, current.address, current.chainId, expectedChainId);
    const client = await getWalletClient(config, { account: expectedAddress, chainId: expectedChainId });
    assertWalletUnchanged(expectedAddress, getAccount(config).address, await client.getChainId(), expectedChainId);
    const addresses = await client.getAddresses();
    assertWalletUnchanged(expectedAddress, addresses[0]);
    const finalAccount = getAccount(config);
    assertWalletUnchanged(expectedAddress, finalAccount.address, finalAccount.chainId, expectedChainId);
    return client;
}
