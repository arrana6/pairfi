const WETH = "0x46630a11e0000000000000000000000000000001";
const SALE_WALLET = "0xabc0000000000000000000000000000000000def";

const state = {
  session: null,
  flags: null,
  markets: [],
  pairId: WETH,
  mode: "manual",
  balances: [],
  orders: [],
  manual: freshTicket("BUY", "250"),
  copilot: { side: "BUY", notional: "100", slippage: "50", proposal: null, approved: false, signature: null, signer: null, order: null, error: "", fresh: false },
  builder: freshBuilder(),
  auth: { agentId: null, message: "", signature: "", nonce: "", error: "", summary: null },
  agents: [],
  selectedAgentId: null,
  detail: null,
  revoke: { message: "", signature: "", nonce: "", error: "" },
  demo: { kind: "verified_listing", handle: "pairfi_research", topic: "WETH", wallet: SALE_WALLET, price: "2700", change: "6", log: "" },
};

function freshTicket(side, amount) {
  return { side, amount, slippage: "50", quote: null, intent: "", signature: "", signer: "", order: null, error: "", fresh: false };
}

function freshBuilder() {
  return {
    template: "blank",
    name: "custom-agent",
    market: WETH,
    run: "once",
    entryOp: "all",
    exitOp: "any",
    entry: [],
    exit: [],
    entryNotional: "100",
    entrySlippage: "50",
    exitSlippage: "50",
    maxNotional: "1000",
    totalSpend: "5000",
    dailySpend: "5000",
    maxSlippage: "100",
    hours: "24",
  };
}

function condition(type) {
  return {
    type,
    op: "gte",
    priceUsd: "2000",
    percent: type === "take_profit" ? "5" : type === "stop_loss" ? "8" : "1",
    metric: "volume24hUsd",
    value: "1000000",
    period: "5",
    direction: "above",
    handle: "pairfi_research",
    topic: "WETH",
    wallet: SALE_WALLET,
  };
}

const chartEntry = () => [condition("price_threshold"), condition("percent_change"), condition("volume_threshold"), condition("moving_average_breakout")];
const chartExit = () => [condition("take_profit"), condition("stop_loss")];
const eventEntry = () => [condition("verified_listing"), condition("kol_post")];
const eventExit = () => [condition("confirmed_wallet_sale")];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

async function api(pathname, options = {}) {
  const response = await fetch(pathname, {
    method: options.method ?? "GET",
    headers: { "content-type": "application/json" },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || `${response.status}`);
    error.code = payload.error?.code;
    throw error;
  }
  return payload;
}

function market() {
  return state.markets.find((item) => item.pairId === state.pairId) ?? state.markets[0];
}

function quoteExpired(quote) {
  return Boolean(quote && Date.parse(quote.expiresAt) <= Date.now());
}

async function boot() {
  state.flags = await api("/v1/flags");
  state.session = state.flags.paperWallet;
  state.markets = (await api("/v1/markets")).markets;
  if (!state.markets.some((item) => item.pairId === state.pairId)) state.pairId = state.markets[0]?.pairId ?? WETH;
  state.builder.market = state.pairId;
  await refreshBalances();
  await refreshOrders();
  await refreshAgents();
  render();
  setInterval(paintLive, 1000);
}

async function refreshBalances() {
  state.balances = (await api(`/v1/balances?wallet=${state.session.address}`)).balances;
}

async function refreshOrders() {
  state.orders = (await api(`/v1/orders?wallet=${state.session.address}`)).orders.reverse();
}

async function refreshAgents() {
  state.agents = (await api(`/v1/agents?owner=${state.session.address}`)).agents.reverse();
  if (state.selectedAgentId) state.detail = await api(`/v1/agents/${state.selectedAgentId}`);
}

function render() {
  const book = state.flags?.discoveryFixture ?? "fixture";
  document.querySelector("[data-testid='fixture-badge']").textContent = `Fixture · ${book}`;
  document.querySelector("[data-testid='paper-wallet']").innerHTML = `<span>Paper wallet · ${esc(state.session.keyLabel)}</span><b data-testid="wallet-address">${esc(state.session.address)}</b>`;
  document.getElementById("market-rail").innerHTML = renderRail();
  document.getElementById("workspace").innerHTML = state.mode === "manual" ? renderManual() : state.mode === "copilot" ? renderCopilot() : renderAutonomous();
  for (const button of document.querySelectorAll("[data-action='mode']")) {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  }
  paintExpiry();
}

function renderRail() {
  const cards = state.markets
    .map((item) => {
      const change = Number(item.change24h ?? 0);
      return `<button type="button" class="market ${item.pairId === state.pairId ? "selected" : ""}" data-action="select-market" data-pair="${esc(item.pairId)}" data-testid="market-${esc(item.symbol)}">
        <div class="sym"><span>${esc(item.symbol)}</span><span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : ""}${change.toFixed(2)}%</span></div>
        <div class="px">${esc(item.priceUsd)}</div>
        <div class="meta">${esc(item.fixtureLabel || "fixture")} · ${esc(item.dataSource)}</div>
      </button>`;
    })
    .join("");
  const balances = state.balances.map((row) => `<div><span>${esc(row.symbol)}</span><span>${esc(row.amount)}</span></div>`).join("");
  return `<h2>Markets</h2><p class="meta">Local test book. Not the live DApp.</p>${cards}<div class="balances" data-testid="balances"><div class="meta">Paper balances</div>${balances}</div>`;
}

function renderManual() {
  const ticket = state.manual;
  const selected = market();
  const unit = ticket.side === "BUY" ? selected?.quote.symbol ?? "USDG" : selected?.base.symbol ?? "BASE";
  return `<section class="split">
    <div class="panel block">
      <h2>Manual order</h2>
      <p class="meta">Request a quote, review the intent, sign with the paper wallet, then submit. Signing does not settle.</p>
      <div class="side">
        <button type="button" class="buy ${ticket.side === "BUY" ? "on" : ""}" data-action="manual-side" data-side="BUY" data-testid="side-buy">Buy</button>
        <button type="button" class="sell ${ticket.side === "SELL" ? "on" : ""}" data-action="manual-side" data-side="SELL" data-testid="side-sell">Sell</button>
      </div>
      <div class="grid-2">
        <label class="field">Amount (${esc(unit)})<input data-testid="manual-amount" data-field="manual.amount" value="${esc(ticket.amount)}" /></label>
        <label class="field">Slippage (bps)<input data-testid="manual-slippage" data-field="manual.slippage" value="${esc(ticket.slippage)}" /></label>
      </div>
      <div class="stack"><button type="button" class="btn primary" data-action="request-quote" data-testid="request-quote">Request quote</button></div>
      <p class="error" data-testid="manual-error">${esc(ticket.error)}</p>
    </div>
    <div class="panel block" data-testid="manual-quote">${renderQuotePanel(ticket, "manual")}</div>
  </section>
  <section class="panel block" data-testid="order-history"><h2>Order history</h2>${renderOrders()}</section>`;
}

function renderCopilot() {
  const ticket = state.copilot;
  const proposal = ticket.proposal;
  return `<section class="split">
    <div class="panel block">
      <h2>Trade copilot</h2>
      <p class="meta">Analysis is a proposal. It never settles until you approve it and sign a fresh intent.</p>
      <div class="side">
        <button type="button" class="buy ${ticket.side === "BUY" ? "on" : ""}" data-action="copilot-side" data-side="BUY" data-testid="copilot-buy">Buy</button>
        <button type="button" class="sell ${ticket.side === "SELL" ? "on" : ""}" data-action="copilot-side" data-side="SELL" data-testid="copilot-sell">Sell</button>
      </div>
      <div class="grid-2">
        <label class="field">Notional (USD)<input data-testid="copilot-notional" data-field="copilot.notional" value="${esc(ticket.notional)}" /></label>
        <label class="field">Slippage (bps)<input data-testid="copilot-slippage" data-field="copilot.slippage" value="${esc(ticket.slippage)}" /></label>
      </div>
      <div class="stack"><button type="button" class="btn primary" data-action="request-analysis" data-testid="request-analysis">Request analysis</button></div>
      <p class="error" data-testid="copilot-error">${esc(ticket.error)}</p>
      ${proposal ? renderEvidence(proposal) : `<p class="meta">Pick a fixture market and request an analysis.</p>`}
    </div>
    <div class="panel block" data-testid="copilot-quote">
      ${proposal ? `<label class="check"><input type="checkbox" data-testid="approve-proposal" data-action="approve" ${ticket.approved ? "checked" : ""} /> I approve this proposal. Nothing settles until I sign and submit.</label>` : ""}
      ${renderQuotePanel(proposal ? { ...ticket, quote: proposal.quote, intent: ticket.intent } : ticket, "copilot")}
    </div>
  </section>
  <section class="panel block" data-testid="order-history"><h2>Order history</h2>${renderOrders()}</section>`;
}

function renderEvidence(proposal) {
  const evidence = proposal.evidence;
  const signals = (evidence.signals ?? []).map((signal) => `<div class="signal" data-testid="evidence-signal"><b>${esc(signal.kind)}</b> · ${esc(signal.strength)}<div>${esc(signal.summary)}</div></div>`).join("");
  const cites = (evidence.citations ?? []).map((cite) => `<div class="cite">${esc(cite.title)}</div>`).join("");
  const notes = (evidence.riskNotes ?? []).map((note) => `<div class="note">${esc(note)}</div>`).join("");
  return `<div data-testid="copilot-evidence">
    <p class="kicker">Labeled evidence · ${esc(evidence.fixtureLabel || evidence.source)}</p>
    <h3>Rationale</h3>
    <p data-testid="copilot-rationale">${esc(proposal.rationale)}</p>
    ${signals}${cites}${notes}
  </div>`;
}

function renderQuotePanel(ticket, mode) {
  const quote = ticket.quote;
  if (!quote) return `<h2>Quote</h2><p class="meta">No quote yet.</p>`;
  const expired = quoteExpired(quote);
  const route = quote.route ?? {};
  const signed = Boolean(ticket.signature);
  const needsApproval = mode === "copilot" && !state.copilot.approved;
  const canSign = !expired && !needsApproval;
  return `<h2>${mode === "copilot" ? "Proposal quote" : "Quote"}</h2>
    <p class="kicker">${esc(quote.fixtureLabel || "fixture")} · ${esc(quote.venue)} · paper</p>
    ${ticket.fresh ? `<div class="banner" data-testid="fresh-quote">Fresh quote. Review the new intent and sign it. The expired quote was not reused.</div>` : ""}
    <div class="banner bad" data-testid="quote-expired" ${expired ? "" : "hidden"}>This quote expired ${esc(quote.expiresAt)}. Review and sign a fresh quote before submission.</div>
    <div class="quote" data-testid="quote-breakdown">
      <div><span>Quoted price</span><b data-testid="quote-price">${esc(quote.price)}</b></div>
      <div><span>Expected output</span><b data-testid="quote-output">${esc(quote.expectedOut)}</b></div>
      <div><span>Fee</span><b data-testid="quote-fee">${esc(quote.fee)} ${esc(quote.feeAsset)}</b></div>
      <div><span>Slippage</span><b data-testid="quote-slippage">${esc(quote.slippageBps)} bps</b></div>
      <div><span>Minimum received</span><b data-testid="quote-min">${esc(quote.minOut)}</b></div>
      <div><span>Expires</span><b data-testid="quote-expiry" data-expiry="${esc(quote.expiresAt)}">${esc(quote.expiresAt)}</b></div>
      <div class="route" data-testid="quote-route">${esc(route.dex || "route")} · router ${esc(route.router)} · fee ${esc(route.feeBps)} bps · ${esc((route.path || []).join(" → "))}</div>
    </div>
    <h3>Intent</h3>
    <pre class="intent" data-testid="intent-message">${esc(ticket.intent || "Intent appears after the quote is ready.")}</pre>
    <div class="stack">
      <button type="button" class="btn" data-action="sign" data-mode="${mode}" data-testid="sign-intent" ${canSign ? "" : "disabled"}>Sign paper intent</button>
      ${signed ? `<div class="sig" data-testid="signature">Signed by ${esc(ticket.signer)}<br />${esc(ticket.signature)}</div>` : ""}
      <button type="button" class="btn ${quote.side === "SELL" ? "sell" : "buy"}" data-action="submit" data-mode="${mode}" data-testid="submit-order" ${signed && canSign ? "" : "disabled"}>Submit signed order</button>
      <button type="button" class="btn ghost" data-action="refresh-quote" data-mode="${mode}" data-testid="refresh-quote">Review fresh quote</button>
      <button type="button" class="btn ghost warn" data-action="expire-quote" data-mode="${mode}" data-testid="demo-expire-quote">Demo: expire this quote</button>
    </div>
    ${ticket.order ? renderSettlement(ticket.order) : ""}`;
}

function renderSettlement(order) {
  return `<div class="banner ok" data-testid="settlement">
    <div class="status">${esc(order.status)}</div>
    <div data-testid="tx-ref">${esc(order.txRef || "no txRef")}</div>
    <div>Filled ${esc(order.amountIn)} → ${esc(order.amountOut || "—")} · fee ${esc(order.fee || "—")}</div>
  </div>`;
}

function renderOrders() {
  if (!state.orders.length) return `<p class="meta">No orders yet.</p>`;
  const rows = state.orders
    .map((order) => `<tr data-testid="order-row">
      <td>${esc(order.mode)}</td><td>${esc(order.side)}</td><td class="status">${esc(order.status)}</td>
      <td class="mono">${esc(order.amountIn)} → ${esc(order.amountOut || "—")}</td>
      <td class="mono" data-testid="order-tx">${esc(order.txRef || order.skipReason || "—")}</td>
    </tr>`)
    .join("");
  return `<table><thead><tr><th>Mode</th><th>Side</th><th>Status</th><th>Fill</th><th>txRef / reason</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderAutonomous() {
  return `<section class="split">
    <div class="panel block">${renderBuilder()}</div>
    <div class="stack">
      <div class="panel block demo" data-testid="demo-replay">${renderDemo()}</div>
      <div class="panel block" id="agent-list">${renderAgentList()}</div>
    </div>
  </section>
  <section class="panel block" id="decision-history" data-testid="decision-history">${renderDecisions()}</section>`;
}

function renderBuilder() {
  const builder = state.builder;
  return `<h2>Strategy builder</h2>
    <div class="templates">
      <button type="button" class="btn ${builder.template === "blank" ? "primary" : ""}" data-action="template" data-template="blank" data-testid="template-blank">Blank strategy</button>
      <button type="button" class="btn ${builder.template === "chart" ? "primary" : ""}" data-action="template" data-template="chart" data-testid="template-chart">Chart-based template</button>
      <button type="button" class="btn ${builder.template === "event" ? "primary" : ""}" data-action="template" data-template="event" data-testid="template-event">Event-based template</button>
    </div>
    <div class="grid-2" style="margin-top:12px">
      <label class="field">Name<input data-testid="strategy-name" data-field="builder.name" value="${esc(builder.name)}" /></label>
      <label class="field">Market<select data-testid="strategy-market" data-field="builder.market">${state.markets.map((item) => `<option value="${esc(item.pairId)}" ${item.pairId === builder.market ? "selected" : ""}>${esc(item.symbol)}</option>`).join("")}</select></label>
      <label class="field">Run<select data-testid="strategy-run" data-field="builder.run"><option value="once" ${builder.run === "once" ? "selected" : ""}>once</option><option value="repeat" ${builder.run === "repeat" ? "selected" : ""}>repeat</option></select></label>
      <label class="field">Entry notional (USD)<input data-testid="entry-notional" data-field="builder.entryNotional" value="${esc(builder.entryNotional)}" /></label>
      <label class="field">Entry slippage<input data-testid="entry-slippage" data-field="builder.entrySlippage" value="${esc(builder.entrySlippage)}" /></label>
      <label class="field">Exit slippage<input data-testid="exit-slippage" data-field="builder.exitSlippage" value="${esc(builder.exitSlippage)}" /></label>
    </div>
    ${renderGroup("entry", "Entry", builder.entryOp, builder.entry)}
    ${renderGroup("exit", "Exit", builder.exitOp, builder.exit)}
    <h3>Authorization</h3>
    <p class="meta">The agent may buy and sell only the selected market, inside these limits, until the delegation expires.</p>
    <div class="grid-2">
      <label class="field">Per-trade size (USD)<input data-testid="max-notional" data-field="builder.maxNotional" value="${esc(builder.maxNotional)}" /></label>
      <label class="field">Total spend cap<input data-testid="total-spend" data-field="builder.totalSpend" value="${esc(builder.totalSpend)}" /></label>
      <label class="field">Daily spend cap<input data-testid="daily-spend" data-field="builder.dailySpend" value="${esc(builder.dailySpend)}" /></label>
      <label class="field">Slippage limit (bps)<input data-testid="max-slippage" data-field="builder.maxSlippage" value="${esc(builder.maxSlippage)}" /></label>
      <label class="field">Expiry (hours)<input data-testid="delegation-hours" data-field="builder.hours" value="${esc(builder.hours)}" /></label>
    </div>
    <div class="stack"><button type="button" class="btn primary" data-action="review-activation" data-testid="review-activation">Review authorization</button></div>
    ${renderAuth()}
    <p class="error" data-testid="builder-error">${esc(state.auth.error)}</p>`;
}

function renderGroup(group, title, op, rows) {
  const body = rows.map((row, index) => renderCondition(group, row, index)).join("") || `<p class="meta">Add at least one condition.</p>`;
  return `<div data-testid="${group}-group"><div class="row" style="margin-top:14px"><h3>${title}</h3>
    <select data-testid="${group}-op" data-field="builder.${group}Op">
      <option value="all" ${op === "all" ? "selected" : ""}>All</option>
      <option value="any" ${op === "any" ? "selected" : ""}>Any</option>
    </select></div>
    ${body}
    <button type="button" class="btn ghost" data-action="add-condition" data-group="${group}" data-testid="add-${group}-condition">Add ${title.toLowerCase()} condition</button></div>`;
}

function renderCondition(group, row, index) {
  const types = ["price_threshold", "percent_change", "volume_threshold", "moving_average_breakout", "stop_loss", "take_profit", "verified_listing", "kol_post", "confirmed_wallet_sale"];
  const extra = {
    price_threshold: `<input data-field="cond.${group}.${index}.op" value="${esc(row.op)}" /><input data-field="cond.${group}.${index}.priceUsd" value="${esc(row.priceUsd)}" />`,
    percent_change: `<input data-field="cond.${group}.${index}.op" value="${esc(row.op)}" /><input data-field="cond.${group}.${index}.percent" value="${esc(row.percent)}" />`,
    volume_threshold: `<input data-field="cond.${group}.${index}.metric" value="${esc(row.metric)}" /><input data-field="cond.${group}.${index}.op" value="${esc(row.op)}" /><input data-field="cond.${group}.${index}.value" value="${esc(row.value)}" />`,
    moving_average_breakout: `<input data-field="cond.${group}.${index}.period" value="${esc(row.period)}" /><input data-field="cond.${group}.${index}.direction" value="${esc(row.direction)}" />`,
    stop_loss: `<input data-field="cond.${group}.${index}.percent" value="${esc(row.percent)}" />`,
    take_profit: `<input data-field="cond.${group}.${index}.percent" value="${esc(row.percent)}" />`,
    kol_post: `<input data-field="cond.${group}.${index}.handle" value="${esc(row.handle)}" /><input data-field="cond.${group}.${index}.topic" value="${esc(row.topic)}" />`,
    confirmed_wallet_sale: `<input data-field="cond.${group}.${index}.wallet" value="${esc(row.wallet)}" />`,
    verified_listing: "",
  }[row.type];
  return `<div class="condition" data-testid="${group}-condition">
    <select data-field="cond.${group}.${index}.type">${types.map((type) => `<option ${type === row.type ? "selected" : ""}>${esc(type)}</option>`).join("")}</select>
    ${extra}
    <button type="button" data-action="remove-condition" data-group="${group}" data-index="${index}">Remove</button>
  </div>`;
}

function renderAuth() {
  const auth = state.auth;
  if (!auth.summary) return "";
  const summary = auth.summary;
  return `<div class="banner" data-testid="authorization-review">
    <b>Authorization review</b>
    <div>Market ${esc(summary.market)} · sides ${esc(summary.sides)}</div>
    <div>Per-trade ${esc(summary.maxNotional)} · total ${esc(summary.totalSpend)} · daily ${esc(summary.dailySpend)}</div>
    <div>Slippage limit ${esc(summary.maxSlippage)} bps · expires ${esc(summary.expiresAt)}</div>
  </div>
  <h3>Delegation</h3>
  <pre class="intent" data-testid="delegation-message">${esc(auth.message)}</pre>
  <div class="stack">
    <button type="button" class="btn" data-action="sign-delegation" data-testid="sign-delegation" ${auth.message ? "" : "disabled"}>Sign delegation</button>
    ${auth.signature ? `<div class="sig" data-testid="delegation-signature">${esc(auth.signature)}</div>` : ""}
    <button type="button" class="btn primary" data-action="activate-agent" data-testid="activate-agent" ${auth.signature ? "" : "disabled"}>Activate agent</button>
  </div>`;
}

function renderDemo() {
  const demo = state.demo;
  return `<p class="kicker">Demo event replay</p>
    <h2>Fixture inbox</h2>
    <p class="meta">Inject a labeled fixture event or market tick. This is not a live feed. The worker reads the same database after the browser is closed.</p>
    <div class="grid-2">
      <label class="field">Event<select data-testid="demo-event-kind" data-field="demo.kind">
        <option value="verified_listing" ${demo.kind === "verified_listing" ? "selected" : ""}>Verified listing</option>
        <option value="kol_post" ${demo.kind === "kol_post" ? "selected" : ""}>KOL post</option>
        <option value="confirmed_wallet_sale" ${demo.kind === "confirmed_wallet_sale" ? "selected" : ""}>Confirmed wallet sale</option>
      </select></label>
      <label class="field">KOL handle<input data-testid="demo-handle" data-field="demo.handle" value="${esc(demo.handle)}" /></label>
      <label class="field">Topic<input data-testid="demo-topic" data-field="demo.topic" value="${esc(demo.topic)}" /></label>
      <label class="field">Wallet<input data-testid="demo-wallet" data-field="demo.wallet" value="${esc(demo.wallet)}" /></label>
      <label class="field">Tick price (USD)<input data-testid="demo-price" data-field="demo.price" value="${esc(demo.price)}" /></label>
      <label class="field">Tick 24h %<input data-testid="demo-change" data-field="demo.change" value="${esc(demo.change)}" /></label>
    </div>
    <div class="row" style="margin-top:10px">
      <button type="button" class="btn warn" data-action="replay-event" data-testid="replay-event">Replay fixture event</button>
      <button type="button" class="btn warn" data-action="replay-tick" data-testid="replay-tick">Replay market tick</button>
    </div>
    <p class="meta" data-testid="demo-log">${esc(demo.log)}</p>`;
}

function renderAgentList() {
  if (!state.agents.length) return `<h2>Agents</h2><p class="meta">No agents yet.</p>`;
  const cards = state.agents
    .map((agent) => {
      const permission = agent.permission;
      const selected = agent.id === state.selectedAgentId;
      return `<div class="agent ${selected ? "selected" : ""}" data-testid="agent-card">
        <button type="button" data-action="select-agent" data-id="${esc(agent.id)}" style="all:unset;cursor:pointer;display:block;width:100%">
          <b>${esc(agent.name)}</b>
          <div class="meta" data-testid="agent-id">${esc(agent.id)}</div>
          <div class="status" data-testid="agent-status">${esc(agent.status)}${permission?.revokedAt ? " · revoked" : ""}</div>
        </button>
        ${permission ? `<div class="chips">
          <span class="chip">trade ${esc(permission.maxNotionalUsd)}</span>
          <span class="chip">budget ${esc(permission.totalSpendCapUsd)}</span>
          <span class="chip">daily ${esc(permission.dailySpendCapUsd)}</span>
          <span class="chip">slip ${esc(permission.maxSlippageBps)} bps</span>
          <span class="chip">exp ${esc(permission.expiresAt)}</span>
        </div>` : `<p class="meta">Awaiting delegation signature.</p>`}
        <div class="row" style="margin-top:8px">
          ${agent.status === "paused" ? `<button type="button" class="btn" data-action="resume-agent" data-id="${esc(agent.id)}" data-testid="resume-agent">Resume</button>` : `<button type="button" class="btn" data-action="pause-agent" data-id="${esc(agent.id)}" data-testid="pause-agent" ${agent.status === "active" ? "" : "disabled"}>Pause</button>`}
          <button type="button" class="btn ghost" data-action="prepare-revoke" data-id="${esc(agent.id)}" data-testid="revoke-agent" ${permission && !permission.revokedAt ? "" : "disabled"}>Revoke</button>
        </div>
        ${selected ? renderRevoke() : ""}
      </div>`;
    })
    .join("");
  return `<h2>Agents</h2><div class="agents">${cards}</div>`;
}

function renderRevoke() {
  if (!state.revoke.message) return "";
  return `<div class="stack">
    <pre class="intent" data-testid="revoke-message">${esc(state.revoke.message)}</pre>
    <button type="button" class="btn" data-action="sign-revoke" data-testid="sign-revoke">Sign revocation</button>
    ${state.revoke.signature ? `<div class="sig">${esc(state.revoke.signature)}</div>` : ""}
    <button type="button" class="btn sell" data-action="confirm-revoke" data-testid="confirm-revoke" ${state.revoke.signature ? "" : "disabled"}>Confirm revoke</button>
    <p class="error">${esc(state.revoke.error)}</p>
  </div>`;
}

function renderDecisions() {
  const detail = state.detail;
  if (!detail) return `<h2>Decision history</h2><p class="meta">Select an agent to see each evaluation, the inputs, and why an order settled, skipped, or was blocked.</p>`;
  const rows = (detail.evaluations ?? [])
    .map((row) => {
      const inputs = row.inputs ?? {};
      const fired = [...(inputs.entry?.fired ?? []), ...(inputs.exit?.fired ?? [])].map((item) => item.detail).join(", ");
      const events = (inputs.events ?? []).map((event) => `${event.kind}${event.verified ? "" : " unverified"}`).join(", ");
      return `<tr data-testid="decision-row">
        <td class="status">${esc(row.decision)}</td>
        <td data-testid="decision-reason">${esc(row.reason || "—")}</td>
        <td class="mono">${esc(inputs.priceUsd || "—")} · ${esc(inputs.discoveryFixture || "fixture")}<br />${esc(fired || events || "no trigger")}</td>
        <td class="mono">${esc(row.orderId || "—")}</td>
      </tr>`;
    })
    .join("");
  const orders = (detail.orders ?? [])
    .map((order) => `<tr data-testid="agent-order"><td>${esc(order.side)}</td><td class="status">${esc(order.status)}</td><td class="mono">${esc(order.txRef || order.skipReason || "—")}</td><td class="mono">${esc(order.amountOut || "—")}</td></tr>`)
    .join("");
  return `<h2>Decision history · ${esc(detail.agent.name)}</h2>
    ${rows ? `<table><thead><tr><th>Decision</th><th>Reason</th><th>Inputs</th><th>Order</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="meta">No evaluations yet. The worker records holds, skips, blocks, and fills here.</p>`}
    <h3>Agent orders</h3>
    ${orders ? `<table><thead><tr><th>Side</th><th>Status</th><th>txRef / reason</th><th>Filled</th></tr></thead><tbody>${orders}</tbody></table>` : `<p class="meta">No orders for this agent.</p>`}`;
}

function paintExpiry() {
  for (const node of document.querySelectorAll("[data-expiry]")) {
    const expires = Date.parse(node.dataset.expiry);
    const left = expires - Date.now();
    const expired = left <= 0;
    node.textContent = expired ? `${node.dataset.expiry} · expired` : `${node.dataset.expiry} · ${Math.ceil(left / 1000)}s`;
    const panel = node.closest(".panel");
    const banner = panel?.querySelector("[data-testid='quote-expired']");
    if (banner) banner.hidden = !expired;
    if (expired) {
      const sign = panel?.querySelector("[data-testid='sign-intent']");
      const submit = panel?.querySelector("[data-testid='submit-order']");
      if (sign) sign.disabled = true;
      if (submit) submit.disabled = true;
    }
  }
}

async function paintLive() {
  paintExpiry();
  if (!state.session) return;
  try {
    if (state.mode === "autonomous") {
      if (document.activeElement && document.activeElement.closest("#workspace input, #workspace select")) return;
      const previous = JSON.stringify(state.detail?.evaluations ?? []);
      await refreshAgents();
      const next = JSON.stringify(state.detail?.evaluations ?? []);
      if (previous !== next || document.getElementById("agent-list")) {
        const list = document.getElementById("agent-list");
        const history = document.getElementById("decision-history");
        if (list) list.innerHTML = renderAgentList();
        if (history) history.innerHTML = renderDecisions();
      }
      return;
    }
    await refreshOrders();
    const history = document.querySelector("[data-testid='order-history']");
    if (history) history.innerHTML = `<h2>Order history</h2>${renderOrders()}`;
  } catch {
    /* keep the screen usable if a poll races a restart */
  }
}

function writeField(path, value) {
  const parts = path.split(".");
  if (parts[0] === "cond") {
    const row = state.builder[parts[1]][Number(parts[2])];
    row[parts[3]] = value;
    return;
  }
  let cursor = state;
  for (let i = 0; i < parts.length - 1; i += 1) cursor = cursor[parts[i]];
  cursor[parts.at(-1)] = value;
}

function strategyPayload() {
  const builder = state.builder;
  const mapRow = (row) => {
    if (row.type === "price_threshold") return { type: row.type, op: row.op, priceUsd: row.priceUsd };
    if (row.type === "percent_change") return { type: row.type, window: "24h", op: row.op, percent: row.percent };
    if (row.type === "volume_threshold") return { type: row.type, metric: row.metric, op: row.op, value: row.value };
    if (row.type === "moving_average_breakout") return { type: row.type, period: Number(row.period), direction: row.direction };
    if (row.type === "stop_loss" || row.type === "take_profit") return { type: row.type, percent: row.percent };
    if (row.type === "kol_post") return { type: row.type, handle: row.handle, topic: row.topic };
    if (row.type === "confirmed_wallet_sale") return { type: row.type, wallet: row.wallet };
    return { type: row.type };
  };
  return {
    version: 1,
    name: builder.name,
    run: builder.run,
    watch: { markets: [builder.market], events: ["verified_listing", "kol_post", "confirmed_wallet_sale"] },
    entry: { when: { op: builder.entryOp, conditions: builder.entry.map(mapRow) }, order: { side: "BUY", notionalUsd: builder.entryNotional, slippageBps: Number(builder.entrySlippage) } },
    exit: { when: { op: builder.exitOp, conditions: builder.exit.map(mapRow) }, order: { side: "SELL", size: "full", slippageBps: Number(builder.exitSlippage) } },
  };
}

function delegationBody() {
  return {
    owner: state.session.address,
    allowedMarkets: [state.builder.market],
    allowedSides: ["BUY", "SELL"],
    maxNotionalUsd: state.builder.maxNotional,
    totalSpendCapUsd: state.builder.totalSpend,
    dailySpendCapUsd: state.builder.dailySpend,
    maxSlippageBps: Number(state.builder.maxSlippage),
    expiresAt: new Date(Date.now() + Number(state.builder.hours) * 3_600_000).toISOString(),
    nonce: state.auth.nonce,
  };
}

async function loadIntent(mode) {
  const quote = mode === "manual" ? state.manual.quote : state.copilot.proposal?.quote;
  if (!quote) return;
  const intent = await api(`/v1/quotes/${quote.quoteId}/intent?wallet=${state.session.address}`);
  if (mode === "manual") state.manual.intent = intent.message;
  else state.copilot.intent = intent.message;
}

document.body.addEventListener("input", (event) => {
  const field = event.target.dataset?.field;
  if (!field) return;
  writeField(field, event.target.value);
});

document.body.addEventListener("change", (event) => {
  const field = event.target.dataset?.field;
  if (field) writeField(field, event.target.value);
  if (event.target.dataset?.action === "approve") {
    state.copilot.approved = event.target.checked;
    render();
  }
  if (event.target.dataset?.field?.endsWith(".type")) render();
});

document.body.addEventListener("click", async (event) => {
  const node = event.target.closest("[data-action]");
  if (!node || node.disabled) return;
  const action = node.dataset.action;
  try {
    if (action === "mode") {
      state.mode = node.dataset.mode;
      if (state.mode === "autonomous") await refreshAgents();
      render();
    } else if (action === "select-market") {
      state.pairId = node.dataset.pair;
      state.builder.market = state.pairId;
      render();
    } else if (action === "manual-side") {
      state.manual = freshTicket(node.dataset.side, node.dataset.side === "BUY" ? "250" : "0.01");
      render();
    } else if (action === "copilot-side") {
      state.copilot.side = node.dataset.side;
      state.copilot.proposal = null;
      state.copilot.signature = "";
      render();
    } else if (action === "request-quote") {
      await requestManualQuote();
    } else if (action === "request-analysis") {
      await requestAnalysis();
    } else if (action === "sign") {
      await signTicket(node.dataset.mode);
    } else if (action === "submit") {
      await submitTicket(node.dataset.mode);
    } else if (action === "refresh-quote") {
      await refreshOpenQuote(node.dataset.mode);
    } else if (action === "expire-quote") {
      await expireOpenQuote(node.dataset.mode);
    } else if (action === "template") {
      applyTemplate(node.dataset.template);
      render();
    } else if (action === "add-condition") {
      state.builder[node.dataset.group].push(condition(node.dataset.group === "exit" ? "take_profit" : "price_threshold"));
      render();
    } else if (action === "remove-condition") {
      state.builder[node.dataset.group].splice(Number(node.dataset.index), 1);
      render();
    } else if (action === "review-activation") {
      await reviewActivation();
    } else if (action === "sign-delegation") {
      await signDelegation();
    } else if (action === "activate-agent") {
      await activateAgent();
    } else if (action === "select-agent") {
      state.selectedAgentId = node.dataset.id;
      state.revoke = { message: "", signature: "", nonce: "", error: "" };
      state.detail = await api(`/v1/agents/${state.selectedAgentId}`);
      render();
    } else if (action === "pause-agent") {
      await api(`/v1/agents/${node.dataset.id}/pause`, { method: "POST", body: { owner: state.session.address } });
      state.selectedAgentId = node.dataset.id;
      await refreshAgents();
      render();
    } else if (action === "resume-agent") {
      await api(`/v1/agents/${node.dataset.id}/resume`, { method: "POST", body: { owner: state.session.address } });
      state.selectedAgentId = node.dataset.id;
      await refreshAgents();
      render();
    } else if (action === "prepare-revoke") {
      state.selectedAgentId = node.dataset.id;
      state.revoke.nonce = `revoke-${Date.now()}`;
      const intent = await api(`/v1/agents/${node.dataset.id}/revoke/intent`, { method: "POST", body: { owner: state.session.address, nonce: state.revoke.nonce } });
      state.revoke.message = intent.message;
      state.revoke.signature = "";
      state.detail = await api(`/v1/agents/${state.selectedAgentId}`);
      render();
    } else if (action === "sign-revoke") {
      const signed = await api("/v1/paper/sign", { method: "POST", body: { message: state.revoke.message } });
      state.revoke.signature = signed.signature;
      render();
    } else if (action === "confirm-revoke") {
      await api(`/v1/agents/${state.selectedAgentId}/revoke`, {
        method: "POST",
        body: { owner: state.session.address, nonce: state.revoke.nonce, signature: state.revoke.signature },
      });
      state.revoke = { message: "", signature: "", nonce: "", error: "" };
      await refreshAgents();
      render();
    } else if (action === "replay-event") {
      await replayEvent();
    } else if (action === "replay-tick") {
      await replayTick();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (state.mode === "manual") state.manual.error = message;
    else if (state.mode === "copilot") state.copilot.error = message;
    else state.auth.error = message;
    if (error.code === "QUOTE_EXPIRED") {
      const ticket = state.mode === "manual" ? state.manual : state.copilot;
      if (ticket.quote) ticket.quote = { ...ticket.quote, expiresAt: new Date(Date.now() - 1000).toISOString() };
    }
    render();
  }
});

async function requestManualQuote() {
  const body = { pairId: state.pairId, side: state.manual.side, slippageBps: Number(state.manual.slippage), amountIn: state.manual.amount };
  const quote = (await api("/v1/quotes", { method: "POST", body })).quote;
  state.manual.quote = quote;
  state.manual.signature = "";
  state.manual.order = null;
  state.manual.error = "";
  state.manual.fresh = false;
  await loadIntent("manual");
  render();
}

async function requestAnalysis() {
  const proposal = await api("/v1/copilot/proposals", {
    method: "POST",
    body: { pairId: state.pairId, side: state.copilot.side, notionalUsd: state.copilot.notional, slippageBps: Number(state.copilot.slippage) },
  });
  state.copilot.proposal = proposal;
  state.copilot.quote = proposal.quote;
  state.copilot.approved = false;
  state.copilot.signature = "";
  state.copilot.order = null;
  state.copilot.fresh = false;
  state.copilot.error = "";
  await loadIntent("copilot");
  render();
}

async function signTicket(mode) {
  const ticket = mode === "manual" ? state.manual : state.copilot;
  const quote = mode === "manual" ? ticket.quote : ticket.proposal?.quote;
  if (!quote || quoteExpired(quote)) {
    ticket.error = "Quote expired. Review and sign a fresh quote.";
    render();
    return;
  }
  const signed = await api("/v1/paper/sign", { method: "POST", body: { message: ticket.intent } });
  ticket.signature = signed.signature;
  ticket.signer = signed.address;
  ticket.error = "";
  render();
}

async function submitTicket(mode) {
  const ticket = mode === "manual" ? state.manual : state.copilot;
  const quote = mode === "manual" ? ticket.quote : ticket.proposal.quote;
  const order = (
    await api("/v1/orders", {
      method: "POST",
      body: {
        mode,
        quoteId: quote.quoteId,
        wallet: state.session.address,
        signature: ticket.signature,
        proposalId: mode === "copilot" ? ticket.proposal.proposalId : undefined,
      },
    })
  ).order;
  ticket.order = order;
  ticket.error = "";
  await refreshOrders();
  await refreshBalances();
  render();
}

async function refreshOpenQuote(mode) {
  if (mode === "manual") {
    const fresh = (await api(`/v1/quotes/${state.manual.quote.quoteId}/refresh`, { method: "POST", body: {} })).quote;
    state.manual.quote = fresh;
    state.manual.signature = "";
    state.manual.fresh = true;
    state.manual.order = null;
    await loadIntent("manual");
  } else {
    const proposal = await api(`/v1/copilot/proposals/${state.copilot.proposal.proposalId}/refresh`, { method: "POST", body: {} });
    state.copilot.proposal = proposal;
    state.copilot.quote = proposal.quote;
    state.copilot.signature = "";
    state.copilot.fresh = true;
    state.copilot.order = null;
    await loadIntent("copilot");
  }
  render();
}

async function expireOpenQuote(mode) {
  const quoteId = mode === "manual" ? state.manual.quote.quoteId : state.copilot.proposal.quote.quoteId;
  const expired = (await api(`/v1/demo/quotes/${quoteId}/expire`, { method: "POST", body: {} })).quote;
  if (mode === "manual") {
    state.manual.quote = expired;
    state.manual.signature = "";
  } else {
    state.copilot.proposal.quote = expired;
    state.copilot.quote = expired;
    state.copilot.signature = "";
  }
  render();
}

function applyTemplate(template) {
  state.builder.template = template;
  state.auth = { agentId: null, message: "", signature: "", nonce: "", error: "", summary: null };
  if (template === "blank") {
    state.builder.entry = [];
    state.builder.exit = [];
    state.builder.entryOp = "all";
    state.builder.exitOp = "any";
  } else if (template === "chart") {
    state.builder.entry = chartEntry();
    state.builder.exit = chartExit();
    state.builder.entryOp = "all";
    state.builder.exitOp = "any";
    state.builder.name = "chart-template";
  } else {
    state.builder.entry = eventEntry();
    state.builder.exit = eventExit();
    state.builder.entryOp = "all";
    state.builder.exitOp = "any";
    state.builder.name = "event-template";
  }
}

async function reviewActivation() {
  if (!state.builder.entry.length || !state.builder.exit.length) throw new Error("Add entry and exit conditions before activation.");
  state.auth.nonce = `nonce-${Date.now()}`;
  state.auth.signature = "";
  const created = await api("/v1/agents", { method: "POST", body: { owner: state.session.address, name: state.builder.name, strategy: strategyPayload() } });
  state.auth.agentId = created.agent.id;
  state.auth.body = delegationBody();
  const intent = await api(`/v1/agents/${created.agent.id}/permissions/intent`, { method: "POST", body: state.auth.body });
  state.auth.message = intent.message;
  state.auth.summary = {
    market: state.markets.find((item) => item.pairId === state.builder.market)?.symbol ?? state.builder.market,
    sides: "BUY, SELL",
    maxNotional: state.auth.body.maxNotionalUsd,
    totalSpend: state.auth.body.totalSpendCapUsd,
    dailySpend: state.auth.body.dailySpendCapUsd,
    maxSlippage: state.auth.body.maxSlippageBps,
    expiresAt: state.auth.body.expiresAt,
  };
  state.auth.error = "";
  state.selectedAgentId = created.agent.id;
  await refreshAgents();
  render();
}

async function signDelegation() {
  const signed = await api("/v1/paper/sign", { method: "POST", body: { message: state.auth.message } });
  state.auth.signature = signed.signature;
  render();
}

async function activateAgent() {
  await api(`/v1/agents/${state.auth.agentId}/permissions`, { method: "POST", body: { ...state.auth.body, signature: state.auth.signature } });
  state.selectedAgentId = state.auth.agentId;
  await refreshAgents();
  render();
}

async function replayEvent() {
  const payload = state.demo.kind === "kol_post" ? { handle: state.demo.handle, topic: state.demo.topic, text: "Fixture KOL replay" } : state.demo.kind === "confirmed_wallet_sale" ? { wallet: state.demo.wallet, side: "SELL" } : { market: market()?.symbol };
  const result = await api("/v1/demo/replay", { method: "POST", body: { pairId: state.builder.market || state.pairId, event: { kind: state.demo.kind, payload, verified: true } } });
  state.demo.log = `Demo event ${result.event.kind} · ${result.eventFixture} · verified fixture`;
  render();
}

async function replayTick() {
  const result = await api("/v1/demo/replay", {
    method: "POST",
    body: { pairId: state.builder.market || state.pairId, tick: { priceUsd: state.demo.price, change24hPercent: state.demo.change } },
  });
  state.demo.log = `Demo tick ${result.tick.priceUsd} · ${result.tick.fixtureLabel}`;
  state.markets = (await api("/v1/markets")).markets;
  render();
}

boot().catch((error) => {
  document.getElementById("workspace").innerHTML = `<section class="panel block"><p class="error">${esc(error.message)}</p></section>`;
});
