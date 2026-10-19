# PAIRFI AGENTS — PRIVATE RESULTS JOURNEY REPORT

18 October 2026. Local only.

Completed runs can already store signals, suggestion reasons, suggestions, and proposals. The personal agent page was still using an empty related reader, and `?suggestion=` was not validated or selected. This change reads those durable rows for the signed-in owner and opens the exact result.

## Journey

Run history stays on the agent. The owner detail path now reads persisted signals, explanations, suggestions, and proposals for that agent only. Each row keeps its run id, agent id, evidence, created time, and status.

`/agents/my/:id?suggestion=:id` selects that suggestion when it belongs to the signed-in owner and that agent. `/agents/my/:id/results/:resultId` is the stable address for the same check. A suggestion or proposal id from another owner, or from another agent, is not returned. The page says that result is not on this agent.

From the selected row the owner can open DYOR, Pair Builder, and the market page for that pair or token.

The results block distinguishes loading, no results, a run still in progress, a failed run, and a completed run that has results.

## Checks

`npx tsx scripts/validate-private-agent-results.ts` passed. Owner A cannot read Owner B's agent, signals, explanations, suggestions, proposals, or evidence by changing ids. Pagination stays on Owner A's rows. The rendered detail shows the signal explanation, suggestion reason, proposal, and the three handoff links. Existing agent definition and agents server checks also passed.

No database host was contacted. Nothing was pushed. Nothing was deployed.

DURABLE RELATED READER: PASS
OWNER CHECKS: PASS
SIGNALS VISIBLE: PASS
EXPLANATIONS VISIBLE: PASS
SUGGESTIONS VISIBLE: PASS
PROPOSALS VISIBLE: PASS
NOTIFICATION DEEP LINK: PASS
DYOR HANDOFF: PASS
PAIR BUILDER HANDOFF: PASS
REMOTE CONTACT: NONE
PUSHED: NO
DEPLOYED: NO
