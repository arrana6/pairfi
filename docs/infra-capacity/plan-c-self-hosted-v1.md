# Plan C — self-hosted infrastructure v1

Analysis date: 2026-12-25. Existing research preserved. Implementation remains deferred until funding and separate approval.

## Existing research

- Provider-independent architecture includes a `self-hosted` profile and `self-hosted-node` stub.
- The stub normalizes fixture blocks and receipts. It opens no socket.
- Unprovisioned capabilities fail closed until `DISCOVERY_SELF_HOSTED_NODE_URL` is configured.
- Hybrid design review kept self-hosted mode as a future verification and ingest transport.
- Ledger status: self-hosted nodes remain deferred.

## Unresolved feasibility

| Requirement | Status |
| --- | --- |
| Robinhood Chain 4663 node software and sync source | Unresolved |
| Archive depth from blocks 8928 and 9070 | Unresolved |
| `eth_getLogs` range, receipts, and `eth_call` | Unresolved |
| Reorg and checkpoint behavior versus hosted RPC | Unresolved |
| Hardware, disk, and bandwidth for ~561,000 blocks/day | Unmeasured |
| Hosting location, backups, and monitoring | Unresolved |
| Isolation from trading RPC | Required, not provisioned |
| Operator on-call and upgrade path | Unresolved |

## Unresolved cost requirements

No node invoice, disk quote, or bandwidth measurement exists in this repository. A self-hosted cost cannot be compared numerically with Alchemy PAYG until those quotes exist. Do not invent a monthly node price.

## Decision

Keep Plan C deferred. Do not provision a node, change routing, or treat the stub as capacity.
