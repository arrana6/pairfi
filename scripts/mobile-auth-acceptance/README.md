# Local mobile and authenticated acceptance

Run from the repository root with Node 22, the locked repository dependencies, Playwright, and Chrome installed:

```sh
PAIRFI_PLAYWRIGHT_PATH=/absolute/path/to/playwright \
PAIRFI_ACCEPTANCE_FONTS=/absolute/path/to/cached/geist/fonts \
pnpm validate:mobile-authenticated
```

`PAIRFI_PLAYWRIGHT_PATH` can be omitted when `playwright` resolves locally. The optional font directory contains `geist-latin.woff2` and `geist-mono-latin.woff2`. Without cached fonts the harness uses Arial/Helvetica. The recorded acceptance run used cached Geist files; no fonts are downloaded.

The harness binds only `127.0.0.1:43991`. Stop another instance before rerunning. It closes the browser and server after each browser suite. Generated bundles, screenshots, layout measurements, and JSON results stay under `.local/mobile-auth-acceptance/`.

## What runs

- **Browser matrix:** actual RC2 components, public layout, production Tailwind CSS, and image assets at 320×900, 375×900, and 1280×900. Wallet/RPC and API hooks use deterministic local fixtures. Covers sign-in controls, wallet switching, rejected network changes, logout, modal focus trapping and Escape, portfolio states, agent create/edit/actions, notifications, Pair Builder, secondary-pair readiness, launch review, navigation, market lists, and native/Discovery detail tabs.
- **Session browser suite:** actual `SocialProviders`, `PersonalAccess`, and `TerminalAgents`. Only Privy/wagmi SDK boundaries, Next routing, and HTTP responses are fixtures. Exercises server rejection, expiry, account changes, delayed embedded wallet creation, failed logout and retry, cookie ordering, cross-tab sign-out, login retry, and rapid account return.
- **Authorization suite:** actual owner-aware services and API handlers, with in-memory persistence, synthetic identity verification, and chain-role fixtures. Verifies both positive access and foreign-ID denial for agents, runs, suggestions, proposals, notifications, and admin access. Separately tests the session cookie route's origin, owner, and cookie behavior.
- **Existing validators:** real wagmi mock connectors, generated JWT/JWKS verification, RC2 static contracts, and the hosted transaction-lock proof.
- **Session unit tests:** ordered cookie writes, failed/expired-token recovery, bounded stalled requests, and cleanup when SDK operations reject.

The SDK fixture is not a Privy OAuth implementation. Browser pages use the real components in a bundled fixture shell, not a deployed Next server. Separate TypeScript, lint, and Next build checks cover integration/compilation.

## Safety and regression behavior

The normal browser bundle defines `NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK=true`. Every browser scenario asserts zero mock transaction submissions and zero message signatures. Node test processes preload `no-network.cjs`; Playwright aborts requests outside the loopback origin. Unexpected browser external requests fail the suite.

The existing wallet unit validator exercises in-memory signing interfaces; those mock requests never reach a wallet or RPC. No live transaction, real signature, database, service bearer, or user credential is used.

`ACCEPTANCE_TESTS=mobile-navigation,market-detail-pages` selects browser cases for debugging; the final acceptance run must omit it. The session bundle can be built with `PAIRFI_ACCEPTANCE_BASELINE=1` to reproduce the original session behavior from `e182b98` without modifying the checkout.

Boundary fixtures deliberately contain partial/error response shapes. Their narrow lint exceptions apply only to fixtures and CommonJS preload/build files.
