# Preview product journey checklist

Click these routes on the hosted Preview and record the state you actually see. This is an operator pass. It does not change product state.

## Routes

- [ ] `/discovery`
- [ ] A market detail page, only if a Discovery row exists. If the catalog is empty, skip this click and note that no row was available.
- [ ] `/agents`
- [ ] `/markets`
- [ ] `/pairs`
- [ ] `/analytics`
- [ ] `/portfolio`
- [ ] `/launch`
- [ ] `/docs`

## Expected states

- **Discovery, empty catalog.** The page loads and shows no market rows. An empty catalog is an honest state. It is not a 503 and it is not an outage.
- **Discovery, 503.** The page or its API reports unavailable. Record the 503. Do not describe that response as an empty catalog.
- **Portfolio, signed out.** Holdings and wallet-specific lists stay hidden until the visitor signs in.
- **Agents, observe-only.** The agents surface can be opened and read. This pass does not execute trades from it.
- **Hosted trading, locked.** Launch, buy, sell, graduation, and secondary-pair signing stay locked in Preview.

## Do not

- Do not run Discovery ingest.
- Do not deploy contracts.
- Do not unlock trading.
- Do not change production infrastructure.
- Do not commit or push until the sprint owner asks.

## Known limitations

- Trade Copilot, simulated trading, and Autopilot are deferred.
- Native launchpad docs still describe external discovery as outside public V1 launchpad scope.
- Portfolio P&L is indexer-estimated.
