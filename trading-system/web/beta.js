const state = {
  mode: "agents",
  sessionId: null,
  pairId: null,
  markets: [],
  wallet: null,
  draft: null,
  proposal: null,
  sources: [],
  warnings: [],
  log: [],
};

const log = document.getElementById("log");
const stage = document.getElementById("stage");
const sources = document.getElementById("sources");
const market = document.getElementById("market");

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
  if (!response.ok) throw new Error(payload.error?.message || `${response.status}`);
  return payload;
}

async function boot() {
  const flags = await api("/v1/flags");
  state.wallet = flags.paperWallet;
  document.querySelector("[data-testid='beta-llm']").textContent = flags.llm === "configured" ? "LLM preface on" : "Deterministic fallback";
  state.markets = (await api("/v1/markets")).markets;
  const preferred = state.markets.find((item) => item.symbol === "WETH/USDG") ?? state.markets[0];
  state.pairId = preferred?.pairId ?? null;
  market.innerHTML = state.markets.map((item) => `<option value="${esc(item.pairId)}">${esc(item.symbol)} · ${esc(item.fixtureLabel || item.dataSource)}</option>`).join("");
  if (state.pairId) market.value = state.pairId;
  render();
}

function render() {
  for (const button of document.querySelectorAll("[data-mode]")) button.classList.toggle("active", button.dataset.mode === state.mode);
  log.innerHTML = state.log.map((item) => `<div class="bubble ${item.role}" data-testid="chat-${item.role}">${esc(item.body)}</div>`).join("") || `<p class="meta">Swap signs in your wallet. Copilot prepares an order you sign. Agents wait until you approve the exact rules.</p>`;
  sources.innerHTML = state.sources.map((item) => `<div class="source" data-testid="source">${esc(item.label)} · ${esc(item.freshness)} · ${esc(item.observedAt || "no timestamp")} · ${esc(item.detail)}</div>`).join("");
  if (state.warnings.length) sources.innerHTML += `<div class="source" data-testid="chat-warning">${esc(state.warnings.join(" "))}</div>`;
  stage.innerHTML = state.mode === "swap" ? renderSwap() : state.draft ? renderDraft() : state.proposal ? renderProposal() : `<h2>${esc(title())}</h2><p class="meta">${esc(blurb())}</p>`;
}

function title() {
  if (state.mode === "copilot") return "Copilot";
  if (state.mode === "agents") return "Agents";
  return "Swap";
}

function blurb() {
  if (state.mode === "copilot") return "Research and a prepared order stay here until you sign. The model cannot submit.";
  if (state.mode === "agents") return "A draft opens in the builder. The worker starts only after you approve the hash.";
  return "Wallet-signed swaps use the verified Robinhood testnet route.";
}

function renderSwap() {
  return `<h2>Manual swap</h2><p class="meta">This frame is the wallet flow. PairFi cannot sign it for you. Paper fills do not count as swap receipts.</p><iframe class="swap-frame" title="PairFi Swap" src="/swap/" data-testid="swap-frame"></iframe>`;
}

function renderDraft() {
  const rules = state.draft.rules.map((rule) => `<p class="rule" data-testid="draft-rule">${esc(rule)}</p>`).join("");
  return `<h2>Exact rules</h2><p class="meta" data-testid="draft-hash">${esc(state.draft.hash)}</p>${rules}<label class="check"><input id="reviewed" type="checkbox" data-testid="review-rules" /> I reviewed these exact rules.</label><button class="btn primary" type="button" id="approve" data-testid="approve-agent" disabled>Approve and start paper agent</button><pre class="intent" data-testid="draft-json">${esc(JSON.stringify(state.draft.strategy, null, 2))}</pre>`;
}

function renderProposal() {
  const quote = state.proposal.quote ?? {};
  return `<h2>Copilot order</h2><p data-testid="proposal-rationale">${esc(state.proposal.rationale || "")}</p><div class="quote"><div><span>Price</span><b data-testid="proposal-price">${esc(quote.price)}</b></div><div><span>Expected</span><b>${esc(quote.expectedOut)}</b></div><div><span>Minimum</span><b>${esc(quote.minOut)}</b></div><div><span>Fee</span><b>${esc(quote.fee)} ${esc(quote.feeAsset)}</b></div><div><span>Expires</span><b>${esc(quote.expiresAt)}</b></div></div><p class="meta">Evidence ${esc(state.proposal.evidence?.fixtureLabel || "unlabeled")}. Nothing is submitted.</p><button class="btn" type="button" id="sign-proposal" data-testid="sign-proposal">Sign paper intent</button><button class="btn primary" type="button" id="submit-proposal" data-testid="submit-proposal" disabled>Submit signed order</button><pre id="proposal-intent" class="intent" data-testid="proposal-intent"></pre><p id="proposal-result" data-testid="proposal-result"></p>`;
}

document.getElementById("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("chat-input");
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  state.log.push({ role: "user", body: message });
  render();
  try {
    const body = await api("/v1/chat", { method: "POST", body: { sessionId: state.sessionId, message, mode: state.mode, pairId: state.pairId } });
    state.sessionId = body.sessionId;
    state.draft = body.draft;
    state.proposal = body.proposal;
    state.sources = body.sources ?? [];
    state.warnings = body.warnings ?? [];
    state.log.push({ role: "assistant", body: body.reply });
  } catch (error) {
    state.log.push({ role: "assistant", body: error.message });
  }
  render();
  bindStage();
});

market.addEventListener("change", () => {
  state.pairId = market.value;
});

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => {
    state.mode = button.dataset.mode;
    render();
    bindStage();
  });
}

function bindStage() {
  const reviewed = document.getElementById("reviewed");
  const approve = document.getElementById("approve");
  reviewed?.addEventListener("change", () => {
    approve.disabled = !reviewed.checked;
  });
  approve?.addEventListener("click", async () => {
    approve.disabled = true;
    const body = await api("/v1/chat/approve", {
      method: "POST",
      body: { sessionId: state.sessionId, owner: state.wallet.address, draftHash: state.draft.hash, confirm: true },
    });
    state.log.push({ role: "assistant", body: `Paper agent ${body.agentId} is watching. You can close this page. Ask later why an order was filled or skipped.` });
    state.draft = null;
    render();
  });
  const sign = document.getElementById("sign-proposal");
  const submit = document.getElementById("submit-proposal");
  sign?.addEventListener("click", async () => {
    const quote = state.proposal.quote;
    const intent = await api(`/v1/quotes/${quote.quoteId}/intent?wallet=${state.wallet.address}`);
    document.getElementById("proposal-intent").textContent = intent.message;
    const signed = await api("/v1/paper/sign", { method: "POST", body: { message: intent.message } });
    state.proposal.signature = signed.signature;
    submit.disabled = false;
  });
  submit?.addEventListener("click", async () => {
    const quote = state.proposal.quote;
    const order = await api("/v1/orders", {
      method: "POST",
      body: { mode: "copilot", quoteId: quote.quoteId, wallet: state.wallet.address, signature: state.proposal.signature, proposalId: state.proposal.proposalId },
    });
    document.getElementById("proposal-result").textContent = `${order.order.status} ${order.order.txRef ?? ""}`;
  });
}

boot().catch((error) => {
  log.textContent = error.message;
});
