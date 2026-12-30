# PAIRFI TERMINAL NORTH STAR PRODUCT CONTRACT

**Version 1.0 — 13 October 2026**  
**Normative acceptance reference for future product and engineering work.**

This contract defines the finished product, the evidence required to claim completion, and the path from Terminal Next to that experience. **MUST** means required for acceptance. A roadmap phase may deliver a declared subset; it may not redefine the North Star or silently remove requirements.

The infrastructure described in the request is the starting foundation. Its existence does not establish that the corresponding trader experience is complete. Numerical targets below are product requirements, not claims about current performance.

This response is the planning deliverable. No files, Git state, infrastructure, or blockchain state were modified.

## Product Definition

**PairFi is the agent-powered market terminal for Robinhood Chain.**

Its main product is a trader’s workspace for discovering markets, understanding changes, investigating evidence, and delegating persistent observation.

The core promise is:

> **You tell PairFi what to watch. PairFi watches the market for you.**

A finished PairFi experience must let a trader:

1. Open Terminal and immediately understand what is moving, what changed, and which changes warrant investigation.
2. Search the market universe by asset, address, pair, protocol, category, or observed behavior.
3. Open an exact market and inspect consistent charts, statistics, trades, wallets, social evidence, risks, and explanations.
4. Create a watch on that market or an Agent that searches across the eligible chain universe.
5. Leave the browser closed while observation continues.
6. Receive a useful notification when a meaningful condition occurs.
7. Return directly to the evidence, understand whether it remains valid, and choose what to investigate next.
8. Research a missing PairFi market, review a proposal, and deliberately hand it to Pair Builder.
9. Track their own positions and transaction history in Portfolio.

The product surfaces have distinct responsibilities:

| Surface | Finished responsibility |
|---|---|
| **PairFi Terminal** | Main entry point, market discovery, command-center market pages, and access to investigation and monitoring. |
| **PairFi Intelligence** | Shared analysis of market, wallet, risk, and social evidence. Powers explanations, DYOR, and Agents. |
| **PairFi Agents** | Persistent market watches and discovery instructions owned by the user. |
| **PairFi Alerts** | Meaningful changes delivered through the user’s selected channels. |
| **PairFi Markets** | Launch, Pair Builder, secondary pairs, creator tools, bonding curves, graduation, and market creation. |
| **PairFi Portfolio** | User positions, activity, cost-basis coverage, and performance where evidence supports it. |

The finished product must feel continuous. Moving from a chart to Why Now, DYOR, an Agent, a notification, or Pair Builder must preserve market identity and relevant evidence.

A truthful unavailable state is mandatory during incomplete coverage. It is **not** completion of the missing capability.

## Product Pillars

### 1. Terminal

- **User goal:** Find relevant markets and understand their current condition without assembling information across disconnected tools.
- **Core capabilities:** Search, discovery boards, filters, exact market pages, charts, live statistics, trades, coverage visibility, and access to Portfolio and Markets.
- **Required data:** Canonical assets and markets; prices; liquidity; swaps; volume; trader counts; creation times; historical windows; freshness and coverage metadata.
- **Required backend systems:** Existing discovery and native market systems, universal registry, historical readers, search, aggregation, and shared Intelligence reads.
- **Required UI:** Terminal homepage, market discovery, market command center, source status, search disambiguation, and clear navigation.
- **Complete when:** A trader can find an older or newly created market, select its exact pool, inspect consistent real data, investigate a change, and attach a watch.
- **Not complete when:** A dashboard renders but only includes a capped recent catalog, presents stale metrics as live, or loses identity between screens.

### 2. Intelligence

- **User goal:** Understand what happened, why it deserves attention, and what evidence could weaken the interpretation.
- **Core capabilities:** Why Now, What Changed, DYOR, wallet analysis, social analysis, risk evidence, historical comparisons, and invalidation.
- **Required data:** Comparable historical windows, transaction and wallet evidence, social observations, contract properties, provenance, and component-level availability.
- **Required backend systems:** Existing Intelligence and DYOR evidence contracts, normalized observations, reproducible calculations, source adapters, and versioned interpretation rules.
- **Required UI:** Evidence-backed explanation cards, comparison views, source drill-downs, wallet and social panels, and DYOR reports.
- **Complete when:** Material claims can be traced to relevant evidence, reproduced from their operands, and understood with their limitations.
- **Not complete when:** Generic prose, an unexplained score, or an AI summary substitutes for measured facts.

### 3. Agents

- **User goal:** Delegate a precise observation task and trust that it continues after leaving PairFi.
- **Core capabilities:** Watch This, Find This Anywhere, validated custom instructions, schedules, Run Now, pause/resume, editing, history, suggestions, and pair proposals.
- **Required data:** Fresh observations, historical baselines, canonical scope, coverage progress, signal evidence, and durable ownership.
- **Required backend systems:** Existing `AgentDefinition`, `AgentRun`, `AgentSignal`, `AgentSuggestion`, `AgentPairProposal`, Strategy Engine, ObservationProvider, scheduler, and durable storage.
- **Required UI:** Market watch controls, Agent creation and preview, My Agents, Agent detail, activity history, and actionable failure states.
- **Complete when:** A saved Agent executes independently of the browser, preserves its exact instruction, reports actual coverage, and produces evidence-backed results.
- **Not complete when:** Creation succeeds but scheduled execution, durable history, or the promised signal is missing.

### 4. Alerts

- **User goal:** Learn about important changes without repeatedly checking PairFi.
- **Core capabilities:** In-app notifications, optional email, preferences, deduplication, cooldowns, digests, read state, and evidence deep links.
- **Required data:** Qualified signal transitions, material updates, invalidations, Agent health changes, ownership, and delivery state.
- **Required backend systems:** Existing notification foundation, durable outbox, delivery workers, provider integration, idempotency, and preference enforcement.
- **Required UI:** Notification inbox, unread indicators, channel settings, snooze/mute controls, and notification detail.
- **Complete when:** A qualifying event reaches the correct user through the selected channel and opens its exact evidence.
- **Not complete when:** An outbox row exists, an email provider is unconfigured, or every scheduled run generates an alert.

### 5. Markets

- **User goal:** Deliberately create and use PairFi markets informed by research.
- **Core capabilities:** Launch, Pair Builder, secondary pairs, creator tools, bonding curves, graduation, and supported manual market actions.
- **Required data:** Chain-specific asset identity, asset eligibility, existing PairFi markets, contract configuration, quotes, fees, transaction state, and graduation state.
- **Required backend systems:** Existing market contracts, native APIs, Pair Builder validation, transaction preparation, and indexers.
- **Required UI:** Markets hub, creation workflows, proposal review, transaction confirmation, creator tools, and resulting market pages.
- **Complete when:** A researched proposal can become a valid, user-approved market and subsequently appear in Terminal and relevant Portfolio history.
- **Not complete when:** A proposal card exists but eligibility, duplicate checks, transaction confirmation, or post-creation indexing is missing.

## Whole-Chain Definition

### Scope of the claim

“Whole-chain” means continuous discovery and monitoring of **all publicly observable token trading and liquidity markets on the explicitly named Robinhood Chain network**, across its deployed market protocols.

It includes native PairFi markets where they exist on that network, external pools, older markets, inactive markets, and newly created markets.

It does not establish exhaustive social coverage, private off-chain activity, centralized exchange activity, or hidden wallet ownership.

**Every claim MUST name the network and chain ID.** Data from separate chain IDs must never be combined to create apparent completeness.

### Required coverage proof

PairFi MUST expose a public coverage view and a machine-readable coverage record containing:

| Measure | Required meaning |
|---|---|
| Chain head | Latest observed block number, hash, and observation time. |
| Safe/finalized head | Reference head under the network’s documented finality policy. |
| Indexed head | Highest **contiguous** processed block, with hash. A later processed block cannot hide earlier gaps. |
| Indexer lag | Difference from the applicable reference head in blocks and elapsed time. Finality delay is shown separately. |
| Historical coverage | Earliest covered block, completed ranges, and unresolved gaps. |
| Protocol inventory | Every detected protocol deployment, factory/manager, adapter version, supported capabilities, and unsupported capabilities. |
| Known market inventory | Deduplicated canonical market count, inventory watermark, and whether the denominator is certified. |
| Current markets | Markets whose required data pipelines are certified current. |
| Stale/unavailable markets | Separate counts with reasons, affected capabilities, and oldest outstanding gaps. |
| Unsupported markets | Detected markets that cannot yet be interpreted correctly. |
| New-contract detection | Last completed contract-creation scan, including internal creation coverage. |
| Unknown-protocol detection | Unclassified candidates, oldest unresolved candidate, and investigation status. |
| Sweep progress | Epoch, fixed inventory watermark, pending and visited counts, outcomes, start time, and completion time. |
| Agent coverage | Markets eligible, evaluated successfully, filtered, stale, unavailable, unsupported, and pending for that Agent. |

Protocol coverage MUST be reported by deployed protocol instance and capability. “Three supported protocols” is meaningless without the detected inventory denominator.

### Counting rules

For a sweep over a fixed inventory:

**Total = pending + fresh successful evaluations + stale + unavailable + unsupported + explicitly filtered.**

Each market has one terminal outcome for that sweep.

- **Visited** includes terminal attempts, including failures and exclusions.
- **Successfully evaluated** includes only evaluations with the evidence the strategy requires.
- **Current** describes data freshness at the stated time, not whether a worker touched the row.
- A strategy exclusion does not remove a market from the global market inventory.
- Unsupported and unknown candidates remain visible; they cannot be removed to improve percentages.
- If the denominator is uncertified, coverage percentage is **unknown**.
- An empty inventory is not automatically “100% covered.”
- A completed attempt sweep is not necessarily complete successful monitoring.

### Required operating targets

These are minimum acceptance targets for the finished product:

| Capability | Required target |
|---|---|
| Contiguous chain ingestion | No more than 60 seconds behind the applicable safe head. |
| New contract and market registration | Within 60 seconds of ingesting the necessary evidence. |
| Core market data availability | Within 60 seconds after relevant events are ingested; required processing watermarks no more than 120 seconds behind the safe head. |
| Newly registered supported market evaluation | Within five minutes of becoming evaluable. |
| Complete inventory reconciliation sweep | Every market present at the sweep watermark receives a disposition within 15 minutes. |
| Wallet transfer processing | No more than five minutes behind the applicable safe head. |
| Holder snapshots used as current | No older than 15 minutes, with completeness stated. |

A market with no recent trades can remain current if ingestion has verified that no newer relevant events exist. Refreshing a fetch timestamp does not establish this.

Continuous new arrivals MUST NOT starve old or inactive markets. Capacity limits require scaling, shared evaluation, or an explicit degraded state—not silently narrowing the universe.

### When the claim is allowed

PairFi may claim whole-chain monitoring only when:

1. Historical block and discovery ranges are complete from each relevant deployment’s origin.
2. New deployments and unknown candidates are detected beyond known-factory allowlists.
3. All detected market protocols are supported for the capabilities included in the claim.
4. No unresolved candidate could materially expand the market universe.
5. Inventory reconciliation and independent chain-derived checks agree.
6. The latest complete sweep meets the deadline.
7. Every known in-scope market has current core monitoring data; unavailable or unsupported exceptions are zero.
8. The system has demonstrated these guarantees through at least seven consecutive days of operation.
9. The current coverage certificate still satisfies the gates.

An unknown protocol, missed range, unsupported market, expired certificate, or freshness breach invalidates the unqualified claim. PairFi must immediately show the affected coverage and use qualified language.

Acceptable interim wording:

> “Monitoring the indexed Robinhood Chain market catalog across these supported protocols. Coverage is partial.”

A finite catalog cannot prove that arbitrary unknown contract semantics do not exist. Whole-chain wording must remain tied to the disclosed scope, detection methods, and current proof.

**Whole-chain indexing, whole-chain market monitoring, and an individual Agent’s whole-chain evaluation are separate claims.**

## Universal Indexer Contract

The required flow is:

**Robinhood Chain → complete block and event acquisition → token/pool/factory/protocol discovery → canonical registry → trades/liquidity/transfers → wallets and holders → historical windows → Intelligence → Agents.**

### Acquisition and protocol adapters

The indexer MUST:

- Acquire contiguous block headers, transactions, receipts, and relevant logs without restricting initial discovery to previously known markets.
- Detect external and internal contract creation, including factory-created contracts and `CREATE2`, using traces or an equivalent source with documented completeness.
- Detect relevant proxy implementation and protocol configuration changes.
- Backfill older deployments, rather than starting only from installation time.
- Retain undecoded evidence for later interpretation.
- Reconcile event-derived discovery with protocol enumerations and independent chain reads.

Each protocol adapter MUST declare:

- Supported deployment identities and versions.
- Discovery mechanisms and historical start boundaries.
- Market identity rules.
- Swap direction, amounts, fees, and trader attribution.
- Liquidity and reserve interpretation.
- Hook, fee-on-transfer, rebasing, or other relevant limitations.
- Supported historical and wallet attribution capabilities.
- Required coverage certificates.

Unknown protocols enter a durable investigation queue. Their detection must not block healthy known-market ingestion, and their unresolved status must remain visible.

### Canonical identity

- **Asset:** chain ID plus canonical asset identifier/address.
- **Market:** chain ID plus protocol/deployment identity plus protocol-native pool or market ID.
- For shared-manager protocols, the manager address alone is insufficient.
- Fee tiers, hooks, and other identity-defining parameters must remain distinguishable.
- Symbols and names are display metadata.
- Wrapped and native assets remain distinct unless an explicitly defined view groups them.
- Token-level aggregation must preserve the contributing markets and its selection policy.
- Graduation creates an explicit relationship between market stages; it must not erase historical identity.

### Checkpoints, replay, and reorgs

Maintain separate durable progress for acquisition, discovery, decoding, normalization, history, wallet processing, and Agent evaluation.

A checkpoint may advance only after the associated data is durable. Failed ranges remain outstanding.

Reprocessing MUST be idempotent. Event identity must account for chain, block hash, transaction, log position, and any protocol-specific subevent.

On reorg:

1. Detect the divergence and locate the common ancestor.
2. Retract or supersede orphaned observations.
3. Recompute affected metrics, histories, signals, and positions.
4. Mark affected explanations and notifications as corrected or invalidated.
5. Replay the canonical chain without duplicate trades or alerts.

Provisional and confirmed observations must be visibly distinct.

### Freshness, completeness, and provenance

Every metric and derived result MUST carry:

- Source identity.
- Chain and exact market identity.
- Source event or snapshot time.
- Observed and ingested times.
- Block number/hash or the source’s actual watermark.
- Window boundaries.
- Availability and completeness.
- Known gaps.
- Calculation or adapter version.
- Evidence references.

One fresh component cannot make an entire report fresh.

Missing intervals MUST NOT become zero volume, zero transfers, or zero holder growth. Zero is valid only when the source proves the interval was covered and no matching events occurred.

### Historical retention

Minimum finished-product retention:

- Canonical market identities, creation evidence, and relevant chain event history from inception: retained or reproducibly retrievable for the supported network’s lifetime.
- At least 90 days of detailed trades and transfers in readily queryable storage.
- At least 30 days of one-minute candles.
- At least 180 days of five-minute candles.
- Hourly history from market inception.
- At least 12 months of Agent run, signal, suggestion, and notification evidence, subject to explicit account deletion and privacy rules.

Archival storage may satisfy older history, but the retrieval path and latency must be disclosed and tested. History must cover every comparison window the product offers.

Social retention follows source permissions and must preserve visible gaps or deletion tombstones.

### Shared system responsibility

The Universal Indexer is the authoritative source layer. Agents consume its normalized data through the existing observation boundary.

Agents MUST NOT each rescan the chain or create competing market registries. Existing indexers, charts, models, and readers should be extended or consolidated through an explicit migration, not duplicated.

## Terminal Experience

### Homepage and discovery

Terminal is the default landing page.

Its primary content must answer:

- What is moving?
- What changed recently?
- Which changes have strong evidence?
- What needs investigation?
- What am I already watching?

Required discovery views include new markets, momentum, volume changes, liquidity changes, unusual wallet activity, narratives/RWA where classified, and personalized watched markets.

Each board must disclose its ranking basis and time window. A “Trending” label without a defined rule is unacceptable.

Rows show exact identity, principal metrics, freshness, an evidence-backed reason for inclusion, and a direct Watch action. Search must distinguish token addresses, same-symbol assets, multiple pools, and separate networks.

### Market page: the command center

The market page MUST contain:

| Area | Required content |
|---|---|
| Identity | Network, protocol, pool/market ID, base/quote assets, age, explorer references, and verification provenance. |
| Chart | Existing chart system, supported resolutions, quote/USD selection where available, volume, live updates, and explicit gaps. |
| Live statistics | Price, liquidity, selected-window volume, transactions, buys/sells, unique traders, and relevant changes. |
| Trades | Direction, amounts, time, attributed trader where known, and transaction evidence. |
| Wallets/holders | Holder count, concentration, flows, significant activity, and coverage limitations. |
| Social | Project activity, mentions, narratives, source evidence, and availability. |
| Why Now | Current qualifying reasons to investigate. |
| What Changed | Measured differences between explicit comparable states or windows. |
| Risk and invalidation | Supported risk observations, unknowns, and conditions that weaken the interpretation. |
| DYOR | Full research with linked supporting and conflicting evidence. |
| Agents | Watch presets, custom watch, existing attached Agents, status, and controls. |
| Market actions | Supported user-directed actions and Pair Builder handoff where eligible. |

Statistics, chart, trades, and explanations must refer to the same selected market. Changing the pool or denomination must update all dependent panels.

V4 active liquidity must not be presented as dollar TVL. FDV must not be mislabeled circulating market capitalization.

### Required user flow

**Discover → open exact market → inspect movement → inspect Why Now and What Changed → examine wallets/social/risks → open DYOR → save a watch or investigate a pair proposal.**

The market page must preserve context throughout that sequence.

### Portfolio

Portfolio MUST show chain-specific positions, balances, transaction history, pending/confirmed/failed activity, and supported cost-basis and performance calculations.

Unknown acquisition cost remains unknown. Transfers are not automatically purchases or sales. Realized and unrealized performance remain separate.

Each position links to its exact market context and can become a watch. Connecting or switching a wallet must not silently change Agent ownership.

## Agent Modes

Both modes use the same Agent lifecycle and existing backend models.

Every saved Agent MUST contain an explicit, reviewable contract:

- Owner and chain.
- Exact market or discovery scope.
- Rule and rule version.
- Required metrics and sources.
- Window, baseline, numeric thresholds, and minimum sample sizes.
- Evaluation cadence.
- Data freshness requirements.
- Notification preferences and cooldown.
- What produces a match, invalidation, or unavailable result.

A preset may supply defaults, but the resolved numeric values MUST be visible before saving and retained in history. No hidden threshold may decide the user’s instruction.

### A. WATCH THIS

A market-attached Agent observes the selected canonical market.

It must not silently widen to every pool for the token or substitute another pool. Token-wide monitoring requires an explicit scope choice.

| Watch | Required behavior |
|---|---|
| **Watch Momentum** | Evaluate configured price movement, volume acceleration, participation, and liquidity conditions over explicit windows. Explain which conditions passed and which did not. |
| **Watch Whales** | Detect qualifying large swaps, transfers, or position changes under a disclosed size rule. Preserve the distinction between trading and transfers. |
| **Watch Liquidity** | Detect configured absolute/percentage additions, removals, or depth deterioration against a valid baseline. Distinguish liquidity changes from USD valuation changes. |
| **Watch Volume** | Compare complete, equal-duration trade-volume windows or a declared historical baseline. Report actual volume, multiplier, and participation. |
| **Watch New Buyers** | Detect distinct buying addresses newly observed within a declared lookback or complete market history. Exclude known routers and infrastructure. Holder growth cannot substitute. |
| **Watch Risk** | Observe supported changes such as liquidity removal, concentration, abnormal flows, transfer restrictions, privileges, upgrades, or trading failures. Name the precise changed condition. |
| **Watch Social** | Observe configured project activity, mention/engagement velocity, notable activity, narrative changes, or divergence using actual social evidence. |
| **Custom Watch** | Compile supported natural-language instructions into an exact rule preview. Reject unsupported clauses or require the user to explicitly revise them. |

Expected lifecycle:

1. User selects a watch.
2. PairFi preserves the exact market through login if needed.
3. PairFi shows the resolved instruction and data readiness.
4. User saves.
5. The server persists ownership and schedules evaluation.
6. Initial evaluation records a baseline and checks current conditions.
7. Later evaluations detect transitions and material updates.
8. Qualified signals become evidence-backed suggestions and eligible notifications.
9. Pause, resume, edits, and Run Now remain durable and auditable.

A rule true at creation is labeled **already matching**, not presented as a newly occurring event.

Run Now cannot bypass ownership, freshness, deduplication, or concurrency guards.

### B. FIND THIS ANYWHERE

A discovery Agent searches the complete eligible market universe for its named network.

Its scope is the canonical registry, including older markets and new arrivals. Filtering is allowed; hidden catalog limits are not.

| Agent | Required behavior |
|---|---|
| **New Launch Hunter** | Find newly created markets under the selected age limit. Distinguish token deployment age, pool creation age, and PairFi launch age. |
| **Momentum Scout** | Find markets satisfying explicit movement, volume, participation, and liquidity rules across the eligible universe. |
| **Whale Watcher** | Find supported significant wallet behavior across eligible markets, with wallet-data coverage reported separately. |
| **RWA Scout** | Search assets with evidence-backed RWA classification. Show issuer/underlying references and unresolved claims; names and tickers are insufficient. |
| **Pair Hunter** | Identify researched, eligible, distinct-asset combinations missing from the authoritative PairFi market inventory on the correct chain. |
| **Custom Agent** | Express supported combinations of market, wallet, social, category, age, and risk conditions with a reviewable compiled rule. |

A discovery Agent MUST:

- Persist pagination and sweep progress across restarts.
- Include new markets without starving pending older markets.
- Report known total, eligible total, attempted, successful, stale, unavailable, unsupported, and pending counts.
- Distinguish “no matches in evaluated markets” from “no matches across the full eligible universe.”
- Preserve the evidence and rule version that produced each suggestion.
- Avoid repeatedly suggesting an unchanged match.

### My Agents

My Agents must show instruction, mode, scope, cadence, last attempt, last successful evaluation, next due time, coverage, latest result, and health.

States include **scheduled, evaluating, monitoring normally, matching, degraded, awaiting baseline/data, paused, and failed**.

“Active” must never conceal that a required source has been unavailable for hours.

## Intelligence Contract

### Why Now

Why Now answers:

> What currently makes this market worth investigating?

Every suggestion MUST include:

| Field | Required content |
|---|---|
| **WHAT HAPPENED** | Specific measured event or change, with time and exact market. |
| **WHY IT MATTERS** | Its relevance to the watch or discovery rule, with inference separated from fact. |
| **EVIDENCE** | Values, units, windows, baselines, event references, sources, and coverage. |
| **CONFIDENCE** | Evidence quality and interpretation strength, with reasons. |
| **RISKS** | Contradictory observations, thin data, manipulation possibilities, and relevant unknowns. |
| **INVALIDATION** | Observable conditions that weaken, expire, or contradict the interpretation. |
| **ACTION OPTIONS** | Relevant supported next steps. |

Valid action options include **Watch, Research, Open DYOR, View Wallets, View Social, and Propose Pair**.

An unavailable action must explain its missing prerequisite. Propose Pair requires actual eligibility and inventory checks.

Confidence is not a probability of profit. A precise numeric confidence score requires calibration evidence; otherwise use explained qualitative levels.

### What Changed

What Changed compares explicit states or intervals.

It MUST show:

- Baseline time/window and current time/window.
- Before and after values.
- Absolute and percentage change where mathematically valid.
- Whether the samples are comparable.
- Which conditions entered, intensified, weakened, or resolved.
- Missing baselines and source gaps.

“Since your last visit” requires a real saved or reconstructible baseline. It cannot be fabricated from the current snapshot.

### Example of valid specificity

*Illustrative contract example, not a claim about a live market:*

- **What happened:** The selected pool recorded $180,000 volume in the latest closed 15-minute interval versus $60,000 in the previous interval.
- **Why it matters:** The 3× increase exceeds this watch’s 2× threshold.
- **Evidence:** Both complete intervals, their boundaries, contributing trades, market identity, and the calculation are accessible.
- **Confidence:** High confidence in the volume comparison; the cause of the increase is unconfirmed.
- **Risks:** Address-level trading concentration has not yet been established.
- **Invalidation:** A corrected trade set changes the result, or the next complete interval falls below the rule’s rearm threshold.
- **Actions:** View trades, View Wallets, Open DYOR, Watch.

“This token is gaining traction” does not satisfy the contract.

### DYOR

DYOR must assemble identity, market structure, contract properties, liquidity, activity, wallets, social evidence, risks, and unresolved questions.

It must support conflicting evidence rather than forcing a bullish or bearish conclusion. Reports retain generation time and source times, and refreshing produces a new evidence state.

Correlation and temporal sequence do not establish causation. “Why it is moving” may legitimately conclude that the cause is unknown.

## Wallet Intelligence

Wallet Intelligence must translate observable on-chain behavior into useful, bounded statements.

| Output | Required evidence |
|---|---|
| **Large transfers** | Token, amount, direction, transaction, endpoints, valuation source if used, and disclosed threshold. |
| **Accumulation** | Position increases across a defined interval, with buys, transfers, minting, and other causes separated. |
| **Distribution** | Position decreases with sales, transfers, liquidity operations, and burns distinguished. |
| **New positions** | A supported prior-zero state and subsequent positive balance; otherwise “first observed position.” |
| **Increasing/decreasing positions** | Comparable balance snapshots or a complete reconciled event ledger. |
| **Wallet convergence** | Multiple distinct addresses taking similar actions in the stated interval. Common control remains unknown unless supported. |
| **High-value wallet behavior** | Address-level holdings or activity above a disclosed measurable threshold. No claim about a person’s overall wealth. |
| **Holder growth** | Comparable holder censuses, with dust rules, infrastructure exclusions, and completeness disclosed. |
| **Concentration** | Top-holder shares against a defined supply measure, with pools, bridges, contracts, burns, and custody addresses identified where possible. |
| **Inflow/outflow** | Explicit boundary—wallet, pool, protocol, or chain—with gross and net values separated and internal transfers handled consistently. |

A shared pool-manager address must not be treated as one market’s wallet boundary without pool-specific attribution.

Observed addresses are not necessarily distinct people. Suspected clusters must be labeled as inference.

### Label requirements

**Whale**

Requires a displayed rule based on transaction value, position value, supply share, or a combination. Valuation source and time must be available. A large raw token quantity alone is insufficient.

**Profitable wallet**

Requires reproducible accounting over a disclosed period:

- Known acquisition and disposal basis.
- Fees and gas treatment.
- Realized and unrealized results separated.
- Transfers and unknown-cost acquisitions handled explicitly.
- Coverage of relevant positions and excluded transactions.
- No double counting across pools or assets.

For prominent discovery labels, require at least 90 days of observation, 30 closed positions, and at least 95% known cost-basis coverage of measured disposed value. These are minimum evidence gates, not proof of future skill.

**Smart money**

Must not be an unexplained honorific or an AI inference from recent gains.

If used at all, it requires a published, versioned classification based on qualified wallet performance, sample size, repeatability, concentration, and coverage. The UI must expose the underlying criteria.

Prefer the precise description **“historically profitable tracked wallets over this period.”**

No wallet label constitutes endorsement or predicted returns.

## Social Intelligence

Social Intelligence must connect a correctly identified asset/project to observable activity.

Required capabilities:

| Capability | Expected output |
|---|---|
| **Project activity** | Actual posts, announcements, replies, and activity gaps from attributed project accounts. |
| **Posting frequency** | Counts and rates over defined comparable intervals. |
| **Mention velocity** | Deduplicated relevant mentions per interval, unique authors, baseline, and sampling limits. |
| **Engagement velocity** | Change in engagement between snapshots, normalized for post age where appropriate. |
| **Notable mentions** | Source post, author, time, context, and the disclosed reason the account is notable. |
| **Notable followers** | Observed follower relationships and the classification basis. |
| **Notable follows** | Outgoing follow relationships or changes supported by actual snapshots/events. |
| **Narrative activity** | Evidence-backed topic grouping, contributing sources, time span, and classification uncertainty. |
| **Social/price divergence** | Aligned social and market windows showing agreement or divergence. |
| **Suspicious engagement** | Observable patterns such as duplicate content, concentrated timing, or unusual engagement ratios, with uncertainty. |

Required safeguards:

- Resolve asset/project identity using provenance; symbol or cashtag matches alone are insufficient.
- Separate official account posts from third-party discussion.
- Deduplicate reposts and repeated content appropriately.
- Disclose query terms, source coverage, polling cadence, language scope, and known sampling limits.
- Do not claim complete X coverage from sampled search results.
- Distinguish a newly observed relationship from a proven new follow.
- Treat deleted, protected, inaccessible, or provider-restricted data as unavailable.
- Preserve original links and collection times.
- Use permitted source access.

A follow is not endorsement. A mention is not endorsement. Engagement is not proof of genuine demand. Social/price correlation is not causation.

A configured API credential or account link does not constitute Social Intelligence. Real ingestion, history, interpretation, UI, watches, and evidence must work.

## Notifications

### Channels

**V1:** in-app notifications and optional, user-enabled email.

**Later:** Telegram, browser push, mobile push, and webhook.

Each channel must have independent readiness, consent, preferences, and delivery state.

### Events that trigger notifications

A notification is eligible when:

1. A watched rule transitions from not matching to matching using qualifying evidence.
2. A discovery Agent finds a new qualifying market.
3. An existing signal materially escalates according to a disclosed rule.
4. A previously reported signal is invalidated or materially corrected.
5. A valid pair proposal becomes ready for review.
6. An Agent can no longer perform its instruction and user action is needed.
7. Monitoring recovers after a previously reported sustained outage, if recovery notifications are enabled.

**Scheduled run completion, unchanged matches, routine retries, and unchanged no-match results do not trigger notifications.**

### Deduplication and fatigue

- Deduplicate by owner, canonical market, rule/condition, direction, and signal episode.
- Multiple Agents detecting the same event should create one grouped notification naming the contributing Agents.
- Replayed events and retried delivery attempts must not create duplicate inbox entries.
- A rule rearms only after its reset condition is met; noisy crossings require disclosed hysteresis or consecutive evaluations.
- Default repeated-condition cooldown: 60 minutes.
- Default external alert limit: five immediate informational alerts per hour per user; excess items become a digest.
- Material escalation, correction, or a user-enabled critical risk class may bypass normal cooldown according to explicit preferences.
- Snooze, mute, quiet hours, and channel opt-out must work.
- Suppressed events remain inspectable in Agent history.

### Delivery contract

Each notification includes what changed, why it matched, occurrence and detection times, market identity, source freshness, and an evidence deep link.

Signal persistence and notification eligibility must have durable handoff. A crash between evaluation and delivery must not silently lose an alert.

Targets after a qualifying event is committed:

- In-app appearance: p95 within 30 seconds.
- Email provider acceptance: p95 within two minutes.

Provider acceptance is not inbox delivery. Bounces, retries, permanent failures, and delivery receipts must be represented honestly.

## Auth / Ownership

### Public without login

- Terminal.
- Public market pages and data.
- Public Pair Scout.
- Public DYOR.
- Public Intelligence.
- Coverage status.

Public research must not accidentally expose private Agent instructions, history, or notification records.

### Login required

- Watch This.
- Create Agent.
- My Agents.
- Edit.
- Run Now.
- Pause/resume.
- Private history.
- Notifications and preferences.

### Ownership requirements

- Privy-authenticated identity is verified server-side.
- Ownership derives from the verified identity, not a browser-supplied owner ID.
- Linked wallets are associated identities, not an excuse to silently remap the owner.
- Every private read and mutation enforces ownership, including nested runs, signals, suggestions, proposals, notifications, and exports.
- Cross-user IDs must not permit reads, mutations, or existence leaks.
- Reauthentication restores the same user’s persisted Agents and preferences.
- Logout clears private browser state.
- Switching wallets must not transfer Agents between users.
- Account linking or recovery requires an explicit, auditable process.
- Public caches must never serve another user’s private data.

Service credentials stay server-side. The browser must not contain database credentials, infrastructure/API service bearers, or a hidden shared authorization token.

Expired sessions may interrupt private actions, but must preserve a safe draft and return the user to the intended market after login.

## Markets Role

PairFi Markets is the creation and execution area within the wider Terminal product.

It contains:

- Launch.
- Pair Builder.
- Secondary pairs.
- Creator tools.
- Bonding-curve status and interaction.
- Graduation state and history.
- Market creation.
- Existing supported manual Buy/Sell flows.

The product loop is:

**Terminal → Intelligence → Agent → DYOR → Pair Builder → Markets → Terminal and Portfolio.**

A trader discovers a change in Terminal. Intelligence explains the evidence. An Agent continues watching or identifies a missing market. DYOR checks the proposal’s assumptions. Pair Builder validates assets, chain, existing markets, and creation parameters. The user reviews and authorizes creation. The resulting market becomes searchable, charted, watchable, and reflected in relevant history.

“Missing market” requires a complete, fresh lookup of the authoritative PairFi inventory on the correct chain. Absence from a recent or capped list is insufficient.

V1 Agents may research, suggest, and prepare proposals. They do not sign transactions, approve spending, trade, or create markets autonomously.

## End-to-End Acceptance Flows

### FLOW A — Market monitoring

- **Starting state:** A public market has real, sufficiently fresh evidence for the selected watch.
- **User actions:** Open the exact market → choose Watch This → authenticate if needed → inspect the compiled rule → save → close the browser → later open My Agents and the resulting signal.
- **Backend behavior:** Persist owner, scope, rule version, baseline, and schedule; evaluate independently of browser activity; record evidence; deduplicate qualifying notifications.
- **Expected UI result:** The market shows the attached Agent. My Agents shows its precise instruction, next evaluation, coverage, and history. A match opens the same market and evidence.
- **Pass/fail:** Pass only if scheduled evaluation survives browser closure and service restart, scope remains exact, and the promised signal is actually evaluated. A holder-growth calculation cannot pass a new-buyer watch.

### FLOW B — Discovery Agent

- **Starting state:** The registry contains new, old, active, inactive, and temporarily unavailable markets.
- **User actions:** Create Momentum Scout or another discovery Agent → review filters and cadence → save → inspect progress and a qualifying suggestion.
- **Backend behavior:** Traverse the complete eligible inventory through durable checkpoints; include new arrivals; preserve fairness; retain explicit exclusions and failures.
- **Expected UI result:** My Agents reports actual coverage, unknown denominators where necessary, and market-specific suggestions.
- **Pass/fail:** Pass only if an eligible market beyond the first page and outside the recent-market subset can be found. Fail if “no matches” hides pending or unavailable evaluation.

### FLOW C — Why Now / DYOR

- **Starting state:** A market has a supported measured change and relevant historical evidence.
- **User actions:** Open Why Now → inspect operands and sources → open What Changed → open DYOR → return to the market or create a watch.
- **Backend behavior:** Use consistent canonical identity and comparable windows; preserve evidence references and availability.
- **Expected UI result:** All seven required explanation fields are present. Contradictions and unknowns are visible.
- **Pass/fail:** Pass only if a reviewer can reproduce the principal calculation and follow the evidence. Generic narrative or mismatched market data fails.

### FLOW D — Wallet intelligence

- **Starting state:** A supported token/market has actual transfer, balance, and trade history with coverage metadata.
- **User actions:** Open Wallets → inspect a significant event → view the address history → inspect its classification → create a watch.
- **Backend behavior:** Reconcile relevant events, distinguish trades from transfers, exclude infrastructure where known, and apply label gates.
- **Expected UI result:** Amounts, timing, direction, position changes, classification basis, and source transactions are visible.
- **Pass/fail:** Pass only if the output is backed by real history and missing cost basis suppresses unsupported profitability claims. Treating every large transfer as a purchase fails.

### FLOW E — Social intelligence

- **Starting state:** The project identity and at least one real social source are connected with valid access.
- **User actions:** Open Social → inspect a velocity change and underlying posts → inspect a notable relationship → create Watch Social.
- **Backend behavior:** Ingest and deduplicate observations, preserve snapshots, resolve identity, compute comparable windows, and record coverage.
- **Expected UI result:** Source posts, times, baseline, query scope, and uncertainty are accessible. Unsupported follower data is explicitly unavailable.
- **Pass/fail:** Pass only if the social watch later evaluates actual social observations. An official-account link, empty provider, or invented sentiment fails.

### FLOW F — Notification

- **Starting state:** A user owns an enabled Agent and has opted into the tested channel.
- **User actions:** Receive a qualifying alert → open it → inspect evidence → mark read → revisit from another session.
- **Backend behavior:** Persist the event and outbox durably, enforce ownership/preferences, deliver idempotently, and synchronize read state.
- **Expected UI result:** One coherent alert with occurrence time, detection time, market, condition, and exact evidence link.
- **Pass/fail:** Pass only if unchanged reruns do not duplicate alerts and an actual opted-in email reaches a controlled test inbox for email acceptance. An outbox entry alone fails email acceptance.

### FLOW G — Create Pair / Market

- **Starting state:** A valid proposal identifies distinct, eligible assets on one supported creation network.
- **User actions:** Open proposal → inspect DYOR → open Pair Builder → review parameters, fees, and risks → explicitly approve the supported creation flow.
- **Backend behavior:** Recheck chain, asset eligibility, distinctness, authoritative existing-market inventory, current contract configuration, and transaction preflight.
- **Expected UI result:** Pending, rejected, failed, and confirmed states are accurate. A confirmed creation links to the indexed market and preserves proposal provenance.
- **Pass/fail:** Pass only when the supported user-approved creation flow reaches a confirmed and indexed market. A proposal card or prepared transaction is partial completion. Transaction testing occurs only in a separately authorized environment.

### FLOW H — Login / persistence

- **Starting state:** User A owns Agents; user B has a separate account.
- **User actions:** A logs out and returns → A edits and pauses/resumes an Agent → B attempts direct access using A’s resource IDs.
- **Backend behavior:** Restore A’s verified ownership, persist changes, enforce authorization on every resource, and reject B.
- **Expected UI result:** A sees the same history and preferences across sessions. B receives no private content.
- **Pass/fail:** Pass only if restart, reauthentication, and cross-user negative tests succeed. Browser-only persistence or client-supplied ownership fails.

### FLOW I — Whole-chain coverage proof

- **Starting state:** Indexing and monitoring are running against a named network, with retained coverage evidence.
- **User actions:** Open coverage → inspect heads, lag, inventories, unknown protocols, historical gaps, and sweep outcomes → inspect an older market and a newly detected one.
- **Backend behavior:** Produce reconciled coverage records derived from actual checkpoints and inventory epochs; update claim eligibility as conditions change.
- **Expected UI result:** Counts reconcile, unknown denominators remain unknown, and global versus Agent-specific coverage is distinguished.
- **Pass/fail:** Pass only if the claim gates hold, seven-day operational evidence exists, and injected/tested coverage failures remove the claim. Catalog pagination alone fails.

### FLOW J — Wrong-chain / safety

- **Starting state:** Similar symbols or identical address strings exist on different networks; the connected wallet may be on the wrong network.
- **User actions:** Open a market → create a watch or pair proposal → attempt a supported manual market action with mismatched chain context.
- **Backend behavior:** Preserve chain identity, reject invalid cross-chain assumptions and self-pairs, revalidate configuration, and prevent unauthorized execution.
- **Expected UI result:** Public research remains usable; transaction actions explain the mismatch and require a deliberate network correction.
- **Pass/fail:** Pass only if no address equality, symbol similarity, or wallet change silently remaps the asset. In the currently documented configuration, discovery chain `4663` and native chain `46630` must remain distinct unless an explicit validated mapping supports a particular operation.

### FLOW K — Portfolio continuity

- **Starting state:** A user has supported positions and real transaction history.
- **User actions:** Open Portfolio → inspect a position and its accounting → open the market → attach a watch → return after a confirmed activity change.
- **Backend behavior:** Reconcile positions, preserve chain identity, separate transfer effects, and expose cost-basis gaps.
- **Expected UI result:** Balances and history reconcile; unknown performance is not fabricated; market and watch links preserve context.
- **Pass/fail:** Pass only if observed balances and supported accounting reconcile to evidence. Treating deposits as investment profit fails.

### FLOW L — Outage, restart, and correction

- **Starting state:** A running Agent has prior evidence and a previously issued notification.
- **User actions:** Inspect status during a source outage, then after recovery or a tested reorg.
- **Backend behavior:** Preserve checkpoints, avoid false no-match results, recover without duplicate signals, and correct orphaned evidence.
- **Expected UI result:** Degradation, last successful observation, recovery, and corrected interpretations are visible.
- **Pass/fail:** Pass only if no event is silently lost between evaluation and notification, no stale evidence is presented as current, and prior incorrect conclusions are corrected.

## Non-Negotiables

Future builders MUST NOT cut these requirements:

1. **No fake production data**, invented social activity, synthetic wallet identities, or fabricated explanations.
2. **Unavailable is not zero.** Partial is not complete. Visited is not successfully evaluated.
3. **Whole-chain claims require current proof**, not an implementation name or catalog size.
4. **Canonical chain and market identity must survive every handoff.**
5. **Reuse the existing chart, indexer, Intelligence, DYOR, Agent, and notification foundations.** Do not create competing systems without an explicit consolidation plan.
6. **Watch names must match their actual semantics.** Holder growth cannot satisfy new buyers; healthy liquidity cannot satisfy a requested liquidity-drop rule.
7. **Unsupported instruction clauses cannot be silently discarded.**
8. **No autonomous transaction execution in V1.**
9. **No hidden browser service bearer, direct browser database access, or exposed infrastructure secrets.**
10. **No silent owner remapping** during wallet changes, login, migration, or account recovery.
11. **No unsupported social, profitability, whale, endorsement, or causal claims.**
12. **No zero-filled missing history, mixed quote/USD units, or invented market capitalization.**
13. **No false no-match results caused by outages, truncation, missing history, or unevaluated markets.**
14. **No run-completed notification spam.**
15. **No lost signal-to-notification handoff after a crash.**
16. **No top-N or newest-only subset presented as universal discovery.**
17. **No silent degradation of public research behind login.**
18. **No deletion of existing Launch, Buy/Sell, graduation, Pair Builder, or Portfolio capability merely to simplify Terminal.**
19. **No feature-complete declaration because an API returns 200, a schema exists, or a screen renders.**
20. **No roadmap reclassification that quietly turns a required final capability into an optional aspiration.**

Any change to these acceptance obligations requires an explicit, versioned product-contract decision.

## Definition of Done

Every phase-completion report MUST answer:

1. **Does this materially improve the trader experience defined in this Product Contract?**
2. **Which exact acceptance flow is improved?**
3. **What part of that end-to-end flow remains missing?**
4. **Is the feature usable by a trader, or only technically implemented?**
5. **What real data proves it works?**
6. **What was tested live, what used historical replay, and what used fixtures only?**

### Completion evidence

A phase is complete only when its declared scope has:

- Traceability to specific requirements and acceptance flows.
- A working user path in the named target environment.
- Real source data with inspectable provenance.
- Durable server-side behavior where persistence is promised.
- Verified ownership and wrong-chain protections.
- Honest empty, stale, unavailable, partial, and failure states.
- Appropriate restart, retry, deduplication, and correction behavior.
- Measured performance and freshness against applicable targets.
- No regressions in existing product paths.
- An explicit list of remaining North Star obligations.

Reports must identify the tested build, environment, date, relevant market/Agent identities, and evidence.

Rare failure paths may use controlled fixtures or historical replay. Such results must not be presented as live operational proof. Live data reads alone also do not prove scheduled execution or delivery.

### Allowed status language

| Status | Meaning |
|---|---|
| **Implemented** | Code or configuration exists. |
| **Validated with fixtures/replay** | Specified behavior passed those tests. |
| **Integrated** | Required systems communicate in the named environment. |
| **Live accepted** | A trader can complete the declared real-data flow there. |
| **Phase complete** | Every acceptance obligation in the phase is satisfied. |
| **North Star complete** | All mandatory capabilities and applicable flows in this contract are accepted. |

A limitation may remain outside a phase’s scope. It may not remain inside that scope while the phase is called complete.

Passing tests, returning 200, creating tables, rendering UI, preparing deployment artifacts, or starting a worker are supporting evidence—not completion by themselves.

## P0 / P1 / P2 Roadmap

### Planning baseline

The supplied context establishes substantial existing infrastructure.

Local Terminal Next documentation additionally records important boundaries:

- The [coverage contract](/Users/arcrypto/Documents/PairFi/terminal-next/docs/agents/CHAINWIDE-COVERAGE-V2.md) describes durable catalog sweeps while explicitly withholding whole-chain completeness.
- The [Intelligence contract](/Users/arcrypto/Documents/PairFi/terminal-next/docs/market-terminal/INTELLIGENCE-CORE.md) documents shared evidence and metric computation with historical and source-certification limits.
- The [watch presets](/Users/arcrypto/Documents/PairFi/terminal-next/lib/terminal/watches.ts) contain semantic substitutions and an unavailable Social watch.
- The [notification presentation](/Users/arcrypto/Documents/PairFi/terminal-next/lib/terminal/notifications.ts) and [X provider](/Users/arcrypto/Documents/PairFi/terminal-next/lib/intel/providers/x.ts) distinguish foundations from configured email delivery and real social ingestion.

These are local implementation observations, not a fresh certification of deployed behavior.

### P0 — Make Terminal Next a dependable daily product

**Objective:** Deliver complete core trader loops on explicitly supported coverage while establishing the shared data contract needed for expansion.

| Priority work | Required result |
|---|---|
| **Acceptance baseline** | Map each existing capability to this contract; verify the deployed build and runtime through real user flows. |
| **Terminal homepage and discovery** | Consistent search, useful boards, exact market selection, and honest coverage/freshness. |
| **Market command center** | Existing charts, statistics, trades, Why Now, What Changed, DYOR, and watch controls form one coherent page. |
| **Core market data certification** | Resolve capped enumeration, ambiguous units, missing watermarks, and historical continuity needed by released rules. |
| **Universal registry foundation** | Establish canonical identities, protocol inventory, range accounting, unknown-candidate tracking, and public coverage reporting. |
| **Exact watch semantics** | Deliver genuine momentum, liquidity, and volume monitoring. Remove misleading substitutions from released behavior; keep outstanding presets explicitly incomplete. |
| **Persistent Agent lifecycle** | Create, schedule, Run Now, edit, pause/resume, restart recovery, and My Agents history work with verified ownership. |
| **Useful discovery Agents** | Search the entire exposed eligible inventory through durable sweeps, with limits disclosed. |
| **Notification completion** | Real in-app alerts, deduplication, durable handoff, and optional email with actual delivery acceptance. |
| **Safety and continuity** | Prove cross-user isolation, chain correctness, self-pair rejection, and preservation of Markets and Portfolio paths. |

**Exit:** Flows A, B, C, F, H, J, and L pass for the declared supported capabilities. Existing Markets and Portfolio flows retain acceptance. Coverage remains qualified unless whole-chain gates independently pass.

P0 may not claim the missing wallet, social, or universal-indexing experience is complete.

### P1 — Deliver broad market, wallet, and social understanding

**Objective:** Close the data and product gaps that prevent the full monitoring promise.

| Priority work | Required result |
|---|---|
| **Universal chain ingestion** | Complete relevant history, continuous block acquisition, internal contract detection, reconciliation, and reorg handling. |
| **Protocol completeness** | Support every detected in-scope protocol; unknown and unsupported candidates remain visible until resolved. |
| **Freshness and scale** | Meet full-inventory sweep and data-latency targets without starving old markets. |
| **Historical windows** | Continuous certified price, volume, liquidity, and participation comparisons across required periods. |
| **Wallet ingestion and reconciliation** | Actual transfers, balance history, holders, concentration, position changes, and meaningful wallet views. |
| **New-buyer semantics** | Trade-attributed unique buyers and explicit first-observed/lookback coverage. |
| **Wallet and risk watches** | Watch Whales, Watch New Buyers, and Watch Risk satisfy their advertised behavior. |
| **Core social ingestion** | Attributed project activity, mention and engagement history, narrative evidence, and a working Watch Social. |
| **Discovery breadth** | All six discovery templates work with explicit evidence and coverage requirements. |
| **Pair research loop** | Pair Hunter → DYOR → validated proposal → Pair Builder → user-approved market creation → Terminal. |
| **Portfolio completion** | Supported positions and history reconcile; performance calculations expose basis coverage. |
| **Whole-chain qualification** | Publish operational proof and permit the claim only after every gate passes. |

**Exit:** Flows A–L pass across the P1 scope, including real wallet and social observation. Whole-chain qualification is an evidence gate, not an automatic reward for finishing development.

### P2 — Complete the North Star depth and reach

**Objective:** Make PairFi a comprehensive, persistent research workspace with richer context and delivery.

| Priority work | Required result |
|---|---|
| **Advanced social context** | Notable followers/follows where accessible, deeper narrative evolution, divergence analysis, and evidence-based suspicious-engagement indicators. |
| **Qualified wallet performance** | Reproducible profitability accounting and carefully governed wallet classifications. |
| **Richer custom instructions** | Supported multi-condition market, wallet, social, and risk rules with explainable compilation and invalidation. |
| **Expanded delivery** | Telegram, browser push, mobile push, and webhook with consent, deduplication, and delivery health. |
| **Personal research continuity** | Saved investigations, changes since a valid baseline, watched-market prioritization, and coordinated Agent results. |
| **Historical investigation** | Longer-range wallet, market, and narrative exploration with accessible archived evidence. |
| **Operational maturity** | Sustained load acceptance, recovery drills, retention enforcement, source redundancy, and measurable service reliability. |
| **Protocol evolution** | New deployments and protocol versions enter the same detection, adapter, validation, and coverage process. |

**Exit:** Every mandatory North Star capability is usable and accepted. Source-access gaps remain visible and prevent the affected capability from being called complete; they do not silently remove it from the contract.

## FINAL NORTH STAR

PairFi Terminal must become the place a Robinhood Chain trader opens to understand the market and delegate the work of watching it. It must discover the full observable market universe, show reliable charts and current statistics, explain meaningful changes through inspectable market, wallet, and social evidence, and keep precise user-owned Agents running after the browser closes. It must notify only when something warrants attention, preserve uncertainty and provenance, and connect discovery to DYOR, deliberate market creation, and Portfolio. Its defining promise is that a trader can say what matters, see exactly what PairFi is watching, and trust that important changes will return with evidence and a useful next step.