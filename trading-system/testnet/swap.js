import { createPublicClient, createWalletClient, custom, defineChain, erc20Abi, formatUnits, getAddress, parseAbi, parseUnits, zeroAddress, encodeFunctionData } from 'viem';
import { minimumReceived, poolFee } from './quote-math.js';

const rpc = 'https://rpc.testnet.chain.robinhood.com';
const explorer = 'https://explorer.testnet.chain.robinhood.com';
const chain = defineChain({ id: 46630, name: 'Robinhood Testnet', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } }, blockExplorers: { default: { name: 'Robinhood Testnet Explorer', url: explorer } }, testnet: true });
const venue = {
  factory: getAddress('0x09b6d850382787115969a2699f107f5a974c781b'),
  quoter: getAddress('0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a'),
  router: getAddress('0xf4edb91d541dd1bde41cebbe72bf2d44492adca4'),
  weth: getAddress('0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e')
};
const factoryAbi = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const immutableAbi = parseAbi(['function factory() view returns (address)', 'function WETH9() view returns (address)']);
const poolAbi = parseAbi(['function liquidity() view returns (uint128)']);
const quoterAbi = parseAbi(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)']);
const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'function multicall(uint256 deadline,bytes[] data) payable returns (bytes[] results)'
]);
const wethAbi = parseAbi(['function deposit() payable']);
const gasReserve = 1_000_000_000_000_000n;

const provider = window.ethereum;
const form = document.querySelector('#swap');
const connect = document.querySelector('#connect');
const confirm = document.querySelector('#execute');
const review = document.querySelector('#review');
const quoteFields = document.querySelector('#quote');
const status = document.querySelector('#status');
const receiptLink = document.querySelector('#receipt');
let account;
let publicClient;
let wallet;
let quote;
let busy = false;
let revision = 0;

function clearQuote() {
  revision++;
  quote = undefined;
  review.hidden = true;
}

function show(message, state = 'info') {
  status.textContent = message;
  status.dataset.state = state;
}

async function task(action) {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  try { await action(); }
  catch (error) { show(error.shortMessage ?? error.message ?? 'The request failed.'); }
  finally {
    busy = false;
    for (const button of document.querySelectorAll('button')) button.disabled = false;
  }
}

async function connectWallet() {
  if (!provider) throw new Error('Open this preview in a browser with an Ethereum wallet.');
  const [selected] = await provider.request({ method: 'eth_requestAccounts' });
  if (!selected) throw new Error('Select a test wallet account.');
  const chainId = '0xb626';
  if (Number(await provider.request({ method: 'eth_chainId' })) !== chain.id) {
    try { await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] }); }
    catch (error) {
      if (error.code !== 4902) throw error;
      await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: [rpc], blockExplorerUrls: [explorer] }] });
    }
    if (Number(await provider.request({ method: 'eth_chainId' })) !== chain.id) {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    }
  }
  account = getAddress(selected);
  publicClient = createPublicClient({ chain, transport: custom(provider) });
  wallet = createWalletClient({ account, chain, transport: custom(provider) });
  await ensureWallet(account);
  connect.textContent = account.slice(0, 8) + '…' + account.slice(-4);
  show('Wallet connected to Robinhood Testnet.');
}

async function ensureWallet(expected) {
  if (!expected || !publicClient || await publicClient.getChainId() !== chain.id) throw new Error('Connect your wallet on Robinhood Testnet.');
  const [current] = await provider.request({ method: 'eth_accounts' });
  if (!current || getAddress(current) !== expected) throw new Error('Wallet account changed. Reconnect and request a new quote.');
}

function read(address, abi, functionName, args = []) {
  return publicClient.readContract({ address, abi, functionName, args });
}

async function requestQuote() {
  clearQuote();
  receiptLink.hidden = true;
  const currentRevision = revision;
  const owner = account;
  await ensureWallet(owner);
  const input = new FormData(form);
  const token = getAddress(input.get('token'));
  if (token === venue.weth || token === zeroAddress) throw new Error('Choose a test token other than WETH.');
  const fee = Number(input.get('fee'));
  const slippage = BigInt(input.get('slippage'));
  const sell = input.get('direction') === 'sell';
  const [tokenIn, tokenOut] = sell ? [token, venue.weth] : [venue.weth, token];
  const [pool, routerFactory, quoterFactory, routerWeth] = await Promise.all([
    read(venue.factory, factoryAbi, 'getPool', [tokenIn, tokenOut, fee]),
    read(venue.router, immutableAbi, 'factory'),
    read(venue.quoter, immutableAbi, 'factory'),
    read(venue.router, immutableAbi, 'WETH9')
  ]);
  if (getAddress(routerFactory) !== venue.factory || getAddress(quoterFactory) !== venue.factory || getAddress(routerWeth) !== venue.weth) throw new Error('The testnet venue configuration could not be verified.');
  if (pool === zeroAddress || await read(pool, poolAbi, 'liquidity') === 0n) throw new Error('There is no active liquidity for this token and fee tier.');
  const [inDecimals, outDecimals, inSymbol, outSymbol] = await Promise.all([
    read(tokenIn, erc20Abi, 'decimals'), read(tokenOut, erc20Abi, 'decimals'),
    read(tokenIn, erc20Abi, 'symbol'), read(tokenOut, erc20Abi, 'symbol')
  ]);
  const amount = String(input.get('amount')).trim();
  if (!/^\d+(\.\d+)?$/.test(amount) || (amount.split('.')[1]?.length ?? 0) > inDecimals) throw new Error('Enter an amount supported by the input token.');
  const amountIn = parseUnits(amount, inDecimals);
  if (amountIn <= 0n) throw new Error('Enter a positive amount.');
  const { result: [amountOut] } = await publicClient.simulateContract({
    address: venue.quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }]
  });
  const amountOutMinimum = minimumReceived(amountOut, slippage);
  if (amountOutMinimum === 0n) throw new Error('The quoted output is too small.');
  const [balance, allowance, native] = await Promise.all([
    read(tokenIn, erc20Abi, 'balanceOf', [owner]),
    read(tokenIn, erc20Abi, 'allowance', [owner, venue.router]),
    publicClient.getBalance({ address: owner })
  ]);
  if (revision !== currentRevision) return;
  const feeAmount = poolFee(amountIn, fee);
  const funding = fundingNote({ sell, balance, native, amountIn, inDecimals, inSymbol });
  quote = { owner, tokenIn, tokenOut, fee, amountIn, amountOutMinimum, expires: Date.now() + 120000 };
  quoteFields.replaceChildren();
  const route = `${inSymbol} → ${pool} (${fee / 10000}% pool) → ${outSymbol}`;
  for (const [label, value] of [
    ['Route', route],
    ['You pay', formatUnits(amountIn, inDecimals) + ' ' + inSymbol],
    ['Expected output', formatUnits(amountOut, outDecimals) + ' ' + outSymbol],
    ['Minimum received', formatUnits(amountOutMinimum, outDecimals) + ' ' + outSymbol],
    ['Fee', formatUnits(feeAmount, inDecimals) + ' ' + inSymbol + ` (${fee / 10000}%)`],
    ['Quote expiry', new Date(quote.expires).toLocaleTimeString()],
    ['Wallet balance', formatUnits(balance, inDecimals) + ' ' + inSymbol],
    ['Native ETH', formatUnits(native, 18) + ' ETH'],
    ['Router allowance', formatUnits(allowance, inDecimals) + ' ' + inSymbol],
    ['Funding', funding],
    ['V3 pool', pool],
    ['Swap router', venue.router]
  ]) {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    quoteFields.append(term, description);
  }
  review.hidden = false;
  show('Quote simulated on QuoterV2. Review the route, output, fee, and expiry before confirming.', 'quoted');
}

async function execute() {
  const order = quote;
  if (!order || Date.now() >= order.expires) { clearQuote(); throw new Error('Request a fresh quote.'); }
  await ensureWallet(order.owner);
  let balance = await read(order.tokenIn, erc20Abi, 'balanceOf', [order.owner]);
  const allowance = await read(order.tokenIn, erc20Abi, 'allowance', [order.owner, venue.router]);
  if (order.tokenIn === venue.weth && balance < order.amountIn) {
    const native = await publicClient.getBalance({ address: order.owner });
    const shortfall = order.amountIn - balance;
    if (native < shortfall + gasReserve) {
      throw new Error(`Need WETH. This wallet has ${formatUnits(balance, 18)} WETH and ${formatUnits(native, 18)} ETH. Deposit ETH into WETH ${venue.weth}, and keep at least ${formatUnits(gasReserve, 18)} ETH for gas.`);
    }
    show(`Wrapping ${formatUnits(shortfall, 18)} ETH into WETH. Confirm in your wallet.`, 'wrap-pending');
    const { request } = await publicClient.simulateContract({ account: order.owner, address: venue.weth, abi: wethAbi, functionName: 'deposit', value: shortfall });
    if (quote !== order || Date.now() >= order.expires) throw new Error('Request a fresh quote.');
    await ensureWallet(order.owner);
    const wrapped = await wallet.writeContract(request);
    const wrapReceipt = await publicClient.waitForTransactionReceipt({ hash: wrapped });
    show(wrapReceipt.status === 'success' ? 'ETH wrapped into WETH.' : 'Wrap reverted. Check the explorer receipt.', wrapReceipt.status === 'success' ? 'wrap-confirmed' : 'reverted');
    if (wrapReceipt.status !== 'success') throw new Error('Wrapping ETH into WETH failed.');
    balance = await read(order.tokenIn, erc20Abi, 'balanceOf', [order.owner]);
  }
  if (balance < order.amountIn) {
    const symbol = order.tokenIn === venue.weth ? 'WETH' : 'the input token';
    throw new Error(`Need more ${symbol}. Balance is ${balance.toString()} and this swap needs ${order.amountIn.toString()}. Buy it here or transfer it in.`);
  }
  if (quote !== order || Date.now() >= order.expires) throw new Error('Request a fresh quote.');
  await ensureWallet(order.owner);
  if (allowance < order.amountIn) {
    show('Approval pending in your wallet.', 'approval-pending');
    const { request } = await publicClient.simulateContract({ account: order.owner, address: order.tokenIn, abi: erc20Abi, functionName: 'approve', args: [venue.router, order.amountIn] });
    if (quote !== order || Date.now() >= order.expires) throw new Error('Request a fresh quote.');
    await ensureWallet(order.owner);
    const approval = await wallet.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: approval });
    show(receipt.status === 'success' ? 'Approval confirmed.' : 'Approval reverted.', receipt.status === 'success' ? 'approval-confirmed' : 'reverted');
    if (receipt.status !== 'success') throw new Error('The approval failed.');
  }
  if (quote !== order || Date.now() >= order.expires) throw new Error('Request a fresh quote before swapping.');
  await ensureWallet(order.owner);
  const swap = encodeFunctionData({ abi: routerAbi, functionName: 'exactInputSingle', args: [{
    tokenIn: order.tokenIn, tokenOut: order.tokenOut, fee: order.fee, recipient: order.owner,
    amountIn: order.amountIn, amountOutMinimum: order.amountOutMinimum, sqrtPriceLimitX96: 0n
  }] });
  const { request } = await publicClient.simulateContract({ account: order.owner, address: venue.router, abi: routerAbi, functionName: 'multicall', args: [BigInt(Math.floor(order.expires / 1000)), [swap]] });
  if (quote !== order || Date.now() >= order.expires) throw new Error('Request a fresh quote before swapping.');
  await ensureWallet(order.owner);
  show('Swap simulated. Confirm the transaction in your wallet.', 'simulated');
  const hash = await wallet.writeContract(request);
  clearQuote();
  receiptLink.href = explorer + '/tx/' + hash;
  receiptLink.hidden = false;
  show('Swap pending. Waiting for confirmation.', 'pending');
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });
  show(receipt.status === 'success' ? 'Swap confirmed on Robinhood Testnet.' : 'The swap reverted. Check the explorer receipt.', receipt.status === 'success' ? 'confirmed' : 'reverted');
}

function fundingNote({ sell, balance, native, amountIn, inDecimals, inSymbol }) {
  if (balance >= amountIn) return 'Balance covers this swap. Approval is requested only if the router allowance is short.';
  if (!sell) {
    const shortfall = amountIn - balance;
    if (native >= shortfall + gasReserve) return `Confirm wraps ${formatUnits(shortfall, 18)} ETH into WETH at ${venue.weth}, then swaps. ${formatUnits(gasReserve, 18)} ETH stays for gas.`;
    return `Need WETH. Deposit ETH into ${venue.weth} or transfer WETH in. Keep ${formatUnits(gasReserve, 18)} ETH for gas. Native balance is ${formatUnits(native, 18)} ETH.`;
  }
  return `Need ${formatUnits(amountIn - balance, inDecimals)} more ${inSymbol}. Buy it on this page or transfer it in.`;
}

connect.addEventListener('click', () => task(connectWallet));
confirm.addEventListener('click', () => task(execute));
form.addEventListener('input', clearQuote);
form.addEventListener('submit', event => { event.preventDefault(); void task(requestQuote); });
for (const event of ['accountsChanged', 'chainChanged']) {
  provider?.on?.(event, () => {
    clearQuote();
    account = undefined;
    connect.textContent = 'Connect test wallet';
  });
}
