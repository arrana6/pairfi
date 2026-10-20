# P1 mobile and authenticated acceptance

Baseline: `terminal-next-preview-rc2-assembly`, commit `e182b98`.

Isolated worktree: `/Users/arcrypto/Documents/PairFi/p1-mobile-authenticated-acceptance`.
Branch: `codex/p1-mobile-authenticated-acceptance`.

RC2 trading remains locked. No push, deployment, merge, live transaction, production database access, real wallet signature, or real OAuth login was performed. Accounting V2 and Grok's Human Review worktree and approval logic were not changed.

## Confirmed defects and fixes

| Defect | Fix | Regression coverage |
|---|---|---|
| Mobile navigation search covered links; dismissing it on pointer-down could move the target before the click completed. | Render sheet search results in document flow and dismiss outside search after click. Keep sheet scrollable. | `mobile-navigation`, 320/375/1280 |
| Launch review grid exceeded mobile width. | Explicit one-column grid tracks and shrinkable review rows. | `launch-review-keyboard`, 320/375/1280 |
| Native market tabs clipped the first tab at 320px with Geist; full addresses widened the Token panel at 320/375px. | Wrap tabs; constrain the panel grid, address rows, and explorer-link content. | `market-detail-pages`, every native tab and Discovery Token/Pool |
| Launch silently swallowed rejected network changes. | Show accessible cancellation/error feedback. | `switch-rejection-launch` |
| Secondary-pair “Switch” was disabled, and its form labels were unassociated. | Provide a working switch action with rejection feedback; bind labels to unique input IDs. | `secondary-readiness-and-accessible-labels` |
| Secondary creation treated an unavailable activation fee as zero and did not require complete current reads. RC2's outer lock masked this during hosted signing. | Require decimals, minimum seed, fee, and preview to be present, successful, and finished loading in both the button and handler. Keep the RC2 guard explicit. | Missing-read and loading assertions; existing hosted secondary approval/launch refusal |
| Privy client authentication remained exposed after server rejection, expiry, or PairFi sign-out. | Personal access requires the current identity's accepted server session and respects the local sign-out marker. Retry login resynchronizes the cookie. | `server-rejection`, `expiry`, `cross-tab-signout`, `login-retry` |
| Account changes retained old wallet selection and personal agent data; old server-rendered personal content could remain visible during refresh. | Bind wallet selection and server-loaded content to the owner; discard stale responses, reload Terminal personal agents on identity change, and clear cached data on authority changes. | `account-switch`, `rapid-account-return`, portfolio account-switch test, foreign-ID authorization tests |
| Login completing before embedded-wallet creation selected `null` permanently. | Preserve automatic selection until the authenticated user's embedded wallet becomes available. | `late-wallet` |
| Failed server logout could prevent local wallet/cache cleanup; failed connector cleanup skipped later SDK cleanup. | Remove local authority immediately, attempt all cleanup operations, report incomplete remote logout, and provide retry. Serialize cookie changes and bound stalled requests. | `logout-failure`, `logout-race`, four session lifecycle unit tests |

The cookie sequencing and timeout tests also protect against future regressions; the original baseline's delayed-cookie test did not fail in the fixture timing used.

## Validation

Final verification: PASS. All 126 fixture/unit/authentication scenarios passed, plus the RC2 validators, lint, TypeScript, and the production build. The final run used the completed source changes.

- Browser scenarios: **63/63 PASS** — 21 journeys at each of 320px, 375px, and 1280px.
- Privy session component scenarios: **9/9 PASS**.
- Owner/API authorization scenarios: **15/15 PASS**.
- Wallet and session lifecycle unit tests: **17/17 PASS**.
- JWT/JWKS checks: **22/22 PASS**, using generated keys and mocked transport.
- Hosted trading-lock and RC2 static-contract validators: **PASS**.
- Whole-repository TypeScript check and lint on every changed code/test file: **PASS**, zero lint warnings.
- Next webpack build: **PASS**, 42 static pages generated; dependency warnings from Privy/ox remain. Used cached local fonts, a synthetic correctly formatted public Privy app ID, no service/database environment values, and a network-denying preload.

The normal acceptance browser bundle forces the RC2 lock on. Every browser scenario checks zero transaction submissions and zero signatures. The completed matrix recorded zero external requests and zero page errors. Portfolio data, public market data, API failures, loading/empty states, and wallet behavior are local fixtures. The native/Discovery detail pages and production components/CSS are exercised directly.

Reproduction: `scripts/mobile-auth-acceptance/README.md`.

Evidence: `.local/mobile-auth-acceptance/evidence/{browser-results,session-results,auth-results}.json`, screenshot/layout files in the same directory, and `.local/mobile-auth-acceptance/{final-suite,typecheck,lint,build}.log`.

## Remaining boundaries

- Real Privy Google/email OAuth, a live injected/mobile wallet, provider reconnect behavior, and a hosted origin/JWKS configuration require a separate acceptance window. Local fixture success does not certify them.
- Human Review result/approval journeys remain excluded as requested. This change does not implement or alter Human Review.
- Trading completion, live approvals, and on-chain secondary creation are not accepted by this task: the RC2 signing lock is preserved and tested.
- Accounting V2 calculations are outside scope; portfolio layout and account isolation use the RC2 baseline.

No branch was pushed, deployed, or merged. The final local commit is reported in the chat and is the tip of the branch above.

## Changed files

- `app/(public)/agents/create/page.tsx`
- `app/(public)/agents/my/[id]/edit/page.tsx`
- `app/(public)/agents/my/[id]/page.tsx`
- `app/(public)/agents/notifications/page.tsx`
- `app/(public)/agents/page.tsx`
- `app/(public)/pairs/[pairId]/page.tsx`
- `app/api/auth/session/route.ts`
- `components/add-pair-panel.tsx`
- `components/explorer-link.tsx`
- `components/global-search.tsx`
- `components/launch-wizard.tsx`
- `components/site-header.tsx`
- `components/terminal/personal-access.tsx`
- `components/terminal/terminal-agents.tsx`
- `components/wallet-button.tsx`
- `components/wallet/privy-providers.tsx`
- `components/wallet/session.tsx`
- `docs/market-terminal/P1_MOBILE_AUTHENTICATED_ACCEPTANCE.md`
- `lib/auth/session-sync.ts`
- `lib/wallet/logout.ts`
- `package.json`
- `scripts/mobile-auth-acceptance/README.md`
- `scripts/mobile-auth-acceptance/auth.ts`
- `scripts/mobile-auth-acceptance/boundaries.tsx`
- `scripts/mobile-auth-acceptance/browser.mjs`
- `scripts/mobile-auth-acceptance/build-auth.cjs`
- `scripts/mobile-auth-acceptance/build-session.cjs`
- `scripts/mobile-auth-acceptance/build.cjs`
- `scripts/mobile-auth-acceptance/client.tsx`
- `scripts/mobile-auth-acceptance/css.cjs`
- `scripts/mobile-auth-acceptance/fixtures.ts`
- `scripts/mobile-auth-acceptance/no-network.cjs`
- `scripts/mobile-auth-acceptance/run.mjs`
- `scripts/mobile-auth-acceptance/session-browser.mjs`
- `scripts/mobile-auth-acceptance/session-client.tsx`
- `scripts/mobile-auth-acceptance/session-mocks.tsx`
- `scripts/validate-session-lifecycle.test.ts`
