import { createPublicClient, createWalletClient, erc20Abi, formatUnits, getAddress, http, parseAbi, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const key = process.env.PAIRFI_TESTNET_PRIVATE_KEY?.trim();
if (!key) {
  console.error("BLOCKED: export PAIRFI_TESTNET_PRIVATE_KEY (never commit it) and fund that address with test ETH plus WETH or tUSDG.");
  process.exit(2);
}
const account = privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
const rpc = "https://rpc.testnet.chain.robinhood.com";
const explorer = "https://explorer.testnet.chain.robinhood.com";
const venue = {
  router: getAddress("0xf4edb91d541dd1bde41cebbe72bf2d44492adca4"),
  weth: getAddress("0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e"),
  token: getAddress("0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1"),
  quoter: getAddress("0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a"),
  fee: 500,
};
const chain = { id: 46630, name: "Robinhood Testnet", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const publicClient = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ account, chain, transport: http(rpc) });
const wethAbi = parseAbi(["function deposit() payable", "function balanceOf(address) view returns (uint256)"]);
const quoterAbi = parseAbi(["function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160,uint32,uint256)"]);
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
  "function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])",
]);

const amountIn = parseUnits(process.env.PAIRFI_TESTNET_SWAP_WETH ?? "0.0001", 18);
const native = await publicClient.getBalance({ address: account.address });
let weth = await publicClient.readContract({ address: venue.weth, abi: wethAbi, functionName: "balanceOf", args: [account.address] });
console.log(JSON.stringify({ address: account.address, nativeEth: formatUnits(native, 18), weth: formatUnits(weth, 18) }));
if (weth < amountIn && native > amountIn + parseUnits("0.0002", 18)) {
  const deposit = await wallet.writeContract({ address: venue.weth, abi: wethAbi, functionName: "deposit", value: amountIn });
  await publicClient.waitForTransactionReceipt({ hash: deposit });
  weth = await publicClient.readContract({ address: venue.weth, abi: wethAbi, functionName: "balanceOf", args: [account.address] });
}
if (weth < amountIn || native < parseUnits("0.00005", 18)) {
  console.error(`BLOCKED: fund ${account.address} with test ETH for gas and at least ${formatUnits(amountIn, 18)} WETH (or native ETH to wrap). Explorer ${explorer}/address/${account.address}`);
  process.exit(3);
}

async function swap(tokenIn, tokenOut, value) {
  const quoted = await publicClient.simulateContract({
    address: venue.quoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn: value, fee: venue.fee, sqrtPriceLimitX96: 0n }],
  });
  const minimum = quoted.result[0] * 9950n / 10000n;
  const allowance = await publicClient.readContract({ address: tokenIn, abi: erc20Abi, functionName: "allowance", args: [account.address, venue.router] });
  if (allowance < value) {
    const approval = await wallet.writeContract({ address: tokenIn, abi: erc20Abi, functionName: "approve", args: [venue.router, value] });
    const approvalReceipt = await publicClient.waitForTransactionReceipt({ hash: approval });
    if (approvalReceipt.status !== "success") throw new Error("approval reverted");
  }
  const data = (await import("viem")).encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [{ tokenIn, tokenOut, fee: venue.fee, recipient: account.address, amountIn: value, amountOutMinimum: minimum, sqrtPriceLimitX96: 0n }],
  });
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
  const simulated = await publicClient.simulateContract({
    account: account.address,
    address: venue.router,
    abi: routerAbi,
    functionName: "multicall",
    args: [deadline, [data]],
  });
  const hash = await wallet.writeContract(simulated.request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`reverted ${hash}`);
  return { hash, amountOut: quoted.result[0] };
}

const buy = await swap(venue.weth, venue.token, amountIn);
const sell = await swap(venue.token, venue.weth, buy.amountOut / 2n);
console.log(JSON.stringify({
  buy: `${explorer}/tx/${buy.hash}`,
  sell: `${explorer}/tx/${sell.hash}`,
}, null, 2));
