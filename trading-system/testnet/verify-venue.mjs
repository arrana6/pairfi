import { createPublicClient, erc20Abi, formatUnits, getAddress, http, parseAbi } from "viem";

const rpc = "https://rpc.testnet.chain.robinhood.com";
const venue = {
  factory: getAddress("0x09b6d850382787115969a2699f107f5a974c781b"),
  quoter: getAddress("0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a"),
  router: getAddress("0xf4edb91d541dd1bde41cebbe72bf2d44492adca4"),
  weth: getAddress("0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e"),
  token: getAddress("0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1"),
  pool: getAddress("0x5964D6621389BfB443E16A26908117F58fbcfcA7"),
  fee: 500,
};
const absent = {
  v2Factory: getAddress("0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f"),
  v2Router: getAddress("0x89e5DB8B5aA49aA85AC63f691524311AEB649eba"),
};
const client = createPublicClient({ transport: http(rpc) });
const factoryAbi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const immutableAbi = parseAbi(["function factory() view returns (address)", "function WETH9() view returns (address)"]);
const poolAbi = parseAbi(["function liquidity() view returns (uint128)"]);
const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160,uint32,uint256)",
]);

const chainId = await client.getChainId();
if (chainId !== 46630) throw new Error(`expected chain 46630, got ${chainId}`);
for (const [name, address] of Object.entries({ ...venue, token: undefined, pool: undefined, fee: undefined })) {
  if (typeof address !== "string") continue;
  const code = await client.getBytecode({ address });
  if (!code || code === "0x") throw new Error(`${name} has no bytecode`);
}
for (const [name, address] of Object.entries(absent)) {
  const code = await client.getBytecode({ address });
  if (code && code !== "0x") throw new Error(`${name} unexpectedly has bytecode; re-check the venue choice`);
}
const [routerFactory, quoterFactory, routerWeth] = await Promise.all([
  client.readContract({ address: venue.router, abi: immutableAbi, functionName: "factory" }),
  client.readContract({ address: venue.quoter, abi: immutableAbi, functionName: "factory" }),
  client.readContract({ address: venue.router, abi: immutableAbi, functionName: "WETH9" }),
]);
if (getAddress(routerFactory) !== venue.factory || getAddress(quoterFactory) !== venue.factory || getAddress(routerWeth) !== venue.weth) {
  throw new Error("router or quoter does not point at the configured factory and WETH");
}
const pool = await client.readContract({
  address: venue.factory,
  abi: factoryAbi,
  functionName: "getPool",
  args: [venue.weth, venue.token, venue.fee],
});
if (getAddress(pool) !== venue.pool) throw new Error(`getPool returned ${pool}`);
const liquidity = await client.readContract({ address: venue.pool, abi: poolAbi, functionName: "liquidity" });
if (liquidity === 0n) throw new Error("pool liquidity is zero");
const [wethBalance, tokenBalance, tokenSymbol, tokenDecimals] = await Promise.all([
  client.readContract({ address: venue.weth, abi: erc20Abi, functionName: "balanceOf", args: [venue.pool] }),
  client.readContract({ address: venue.token, abi: erc20Abi, functionName: "balanceOf", args: [venue.pool] }),
  client.readContract({ address: venue.token, abi: erc20Abi, functionName: "symbol" }),
  client.readContract({ address: venue.token, abi: erc20Abi, functionName: "decimals" }),
]);
if (wethBalance === 0n || tokenBalance === 0n) throw new Error("pool is missing one side of reserves");

async function quote(tokenIn, tokenOut, amountIn) {
  const result = await client.simulateContract({
    address: venue.quoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn, tokenOut, amountIn, fee: venue.fee, sqrtPriceLimitX96: 0n }],
  });
  return result.result[0];
}

const buyIn = 10n ** 14n;
const buyOut = await quote(venue.weth, venue.token, buyIn);
const sellOut = await quote(venue.token, venue.weth, buyOut / 2n);
if (buyOut === 0n || sellOut === 0n) throw new Error("one quote direction returned zero");
const report = {
  chainId,
  venue,
  liquidity: liquidity.toString(),
  poolWeth: formatUnits(wethBalance, 18),
  poolToken: `${formatUnits(tokenBalance, tokenDecimals)} ${tokenSymbol}`,
  buy: { wethIn: formatUnits(buyIn, 18), tokenOut: formatUnits(buyOut, tokenDecimals) },
  sell: { tokenIn: formatUnits(buyOut / 2n, tokenDecimals), wethOut: formatUnits(sellOut, 18) },
  v2Bytecode: "absent",
};
console.log(JSON.stringify(report, null, 2));
