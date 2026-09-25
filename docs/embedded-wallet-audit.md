# PAIRFI EMBEDDED WALLET REPORT

Date: 2026-09-25. Status: audit complete; provider setup blocked before implementation.

Branch: `codex/embedded-wallet-auth`

Worktree: `/Users/arcrypto/Documents/PairFi/embedded-wallet-auth`

Previous HEAD: `e2cb0ff67257ea6144ac8fbcee49a09117142976`

Current HEAD: the audit-only commit containing this report (resolve with `git rev-parse HEAD`).

Preview URL: none created for this branch.

The base was verified using `git ls-remote origin refs/heads/codex/latest-hosted-preview` before creating the worktree. No application code or dependencies have been changed. This is a checkpoint, not a completed wallet integration. BLOCKED/NOT RUN below deliberately distinguishes untested behavior from a failed test.

## Exact stopping point

The Privy dashboard at <https://dashboard.privy.io/> is signed out. Its Get started control opens the developer login/signup dialog. No authenticated PairFi provider project or public app ID is available in this task. No login identity was supplied, and no credentials were fabricated.

Part 30 of the request explicitly says: “If user action is required: STOP at that exact step and provide concise instructions.” Implementation and deployment stop here, pending developer dashboard login. The audit is retained so work can resume from the isolated branch.

Next user action: sign into the Privy developer dashboard in the open browser tab, then identify the PairFi development app or create a free development app. Do not provide passwords, OTPs, OAuth client secrets, Apple signing keys, wallet keys, or recovery phrases in chat. The public Privy app ID can be shared once the app exists. No paid subscription is needed for the proposed small development evaluation.

## Internal architecture map — before implementation

```text
components/providers.tsx
  wagmi WagmiProvider -> React Query -> RainbowKitProvider -> public app
       |
       + lib/wagmi.ts: lazy config, one active chain, HTTP transport
       + components/wallet-button.tsx: RainbowKit ConnectButton.Custom
       |
       + wagmi useAccount: address, chainId, connection state
       + wagmi useWalletClient: viem signer/wallet client
       + wagmi usePublicClient: simulation and receipt reads
       + wagmi useSwitchChain: network request
            |
            + hooks/use-transaction.ts: run(WriteStep[])
                 simulateContract -> walletClient.writeContract -> receipt
                 |
                 + trading-panel: approval + Buy / Sell, AMM/V4 guarded paths
                 + launch-wizard: payable factory launch
                 + creator page / pair detail: claimCreatorFees
```

| Area | Existing implementation and implication |
| --- | --- |
| Versions | Lockfile resolves wagmi **2.19.5**, viem **2.56.3**, RainbowKit **2.2.11**; Next **16.3.4**, React **19.2.8**, React Query **5.102.8**. |
| Connectors | `lib/wagmi.ts`: with a WalletConnect project ID, RainbowKit provides MetaMask, Rabby, injected, WalletConnect and Coinbase. Without it, only wagmi `injected()` is configured. Local Anvil connector is separately gated to chain 31337. |
| Modal | `components/wallet-button.tsx`: Connect Wallet, shortened address/account modal, wrong-network control. No social authentication. |
| Chain | `lib/chain/config.ts`: one environment-selected `activeChain`; defaults to local 31337 without environment configuration. The hosted Preview is intended to retain testnet 46630. Mainnet 4663 is separate read-only discovery. |
| Signing | `hooks/use-transaction.ts` obtains address/chain from `useAccount`, a viem client from `useWalletClient`, and simulation/receipt access from `usePublicClient`. There is no separate ethers signer. |
| Buy / Sell | `components/trading-panel.tsx`: allowance/approval steps plus bonding-curve buy/sell or the existing guarded router paths. All writes use `useTransaction`. |
| Launch | `components/launch-wizard.tsx`: uses the active address as creator in metadata, then factory `launch` with the native launch fee. Creator identity remains an address; no social identity belongs in metadata. |
| Portfolio | `app/(public)/portfolio/page.tsx` -> `usePortfolio(address)` in `hooks/use-api.ts` -> wallet-address API. Positions, indexed balances, created markets and history share that identity. No duplicate social-user portfolio is needed. |
| Creator fees | Creator page and pair detail use wagmi address plus `useTransaction` to call `claimCreatorFees`. |
| Error handling | `lib/errors.ts` already handles gas shortage, rejection, chain mismatch and known contract reverts; unknown errors can still expose raw messages and need sanitizing during integration. |
| Browsing | Public market/discovery pages have no social-auth gate. Preserve this property. |

Additional findings to address during implementation:

- `useTransaction` captures a wallet client before network switching. It also attempts chain addition after any switch error, including rejection. Reacquire/verify the client and active account after switching; never retry a rejection as a different request.
- Between approval and the final transaction, detect active-account changes and abort. Never silently continue a multi-step transaction with a different wallet.
- Public reads must stay pinned to the PairFi transaction chain when adding multiple supported wallet networks; do not let viewing mainnet discovery reroute native launchpad reads/writes.
- No changes to contracts, database schema, indexers or discovery presentation are required for wallet onboarding.

## Provider evaluation

Official sources checked on the date above. Selection is based on documented capability; it is not runtime acceptance testing.

| Provider evaluated | Current pricing evidence | Fit and decision |
| --- | --- | --- |
| **Privy** | Free Developer tier: 0–499 MAU; page also advertises 50K monthly signatures and $1M monthly transaction volume. Paid tiers/usage rules apply beyond limits. [Pricing](https://www.privy.io/pricing) | **Selected for the proposed implementation.** Documents Google/Apple/email, automatic EVM wallets, custom EVM chains, user-controlled wallets, external connections and a direct wagmi adapter. Best documented path to preserve existing wagmi consumers. |
| **Dynamic** | Self-serve free through 1,000 MAU; 1,000–5,000 is $249/month; higher usage adds $0.05/MAU. [Pricing](https://www.dynamic.xyz/pricing) | Credible alternative with embedded wallets and external connectors. [Automatic creation](https://docs.dynamic.xyz/wallets/embedded-wallets/create-embedded-wallets) is documented. Full current React Apple/custom-chain/recovery acceptance was not completed after the dashboard stop; do not treat this as disqualification. |
| **Web3Auth / MetaMask Embedded Wallets** | Official June 2026 announcement: free 1,000 monthly active wallets; paid plans from $69/month. [Announcement](https://metamask.io/news/embedded-wallets-developer-platform) | Extension-free, self-custodial social/email wallet infrastructure. [Overview](https://docs.metamask.io/embedded-wallets/). Viable alternative; detailed PairFi adapter evaluation remains incomplete. This product does not require installing the MetaMask extension. |
| **thirdweb in-app wallets** | Current pricing page shows plans starting at $99/month and first 1,000 wallets free within its wallet usage schedule. This does not establish that the entire required setup is free without a plan. [Pricing](https://thirdweb.com/pricing) | EVM embedded-wallet option, but free-plan eligibility and the wagmi bridge would need further confirmation. Not selected. [Product](https://thirdweb.com/in-app-wallets) |

Provider selected: **Privy**, pending dashboard configuration and SDK validation.

Free/dev tier sufficient: **YES for a small development trial under documented limits**, not a promise of unlimited free production use. No purchase or subscription made.

Non-custodial/user-controlled model: **YES, with user-owned configuration**. Privy also offers other custody models; do not enable them accidentally.

Robinhood 46630 supported: **YES at the documented custom-EVM capability level; runtime BLOCKED**.

Robinhood 4663 supported: **YES at the documented custom-EVM capability level; runtime BLOCKED**. This does not authorize mainnet PairFi writes.

Sources: [Authentication methods](https://docs.privy.io/authentication), [custom EVM configuration](https://docs.privy.io/basics/react/advanced/configuring-evm-networks), [wagmi adapter](https://docs.privy.io/wallets/connectors/ethereum/integrations/wagmi).

## Security and recovery model

Proposed configuration uses client-created, user-owned embedded EVM wallets. Privy describes secure hardware and key splitting, with keys reconstructed in a protected environment under the user's control. PairFi must have no server authorization key, delegated signer, server wallet ownership, or server-side export path. [Wallet model](https://docs.privy.io/wallets/overview/embedded)

Returning authentication must resolve the existing provider-linked wallet. Use the provider's login modal and automatic creation settings, not an unconditional create-wallet call on every mount. Automatic creation does **not** apply to Privy's direct whitelabel login hooks; custom login flows require an explicit idempotent creation lifecycle. [Automatic creation](https://docs.privy.io/basics/react/advanced/automatic-wallet-creation)

Recovery depends on retained account authentication and configured recovery/MFA methods; it is not a guarantee of recovery after losing every login method. Provide provider-managed account security and test fresh-device recovery before release. [User help](https://www.privy.io/user-help-center), [MFA](https://docs.privy.io/authentication/user-authentication/mfa/verify/overview)

React provides a provider-controlled export modal. Place access behind explicit wallet-security/re-authentication steps; do not render returned key material in PairFi components. No server-side export. [Export](https://docs.privy.io/wallets/wallets/export)

**Secure import: NOT SUPPORTED in the proposed PairFi integration.** The current React import documentation accepts a plaintext `privateKey` argument in application code. That does not satisfy this task's stricter prohibition on PairFi processing keys. No audited, isolated input UI was established in this audit; do not implement or expose that API. Offer Connect existing wallet instead. This is not a claim that Privy has no import API. [Import API](https://docs.privy.io/wallets/wallets/import-a-wallet/private-key)

Social identity and wallet ownership remain separate. Do not transmit email, Apple relay email, Google identifiers or provider user objects to discovery APIs, blockchain metadata or unrelated analytics. Apple email is neither required nor an on-chain identity.

## Proposed integration, after setup is unblocked

### Mandatory admin boundary — user instruction added 2026-09-25

- Social/email authentication is for normal users only. It must never replace admin wallet authentication or confer admin authority.
- Admin portal access and actions require an explicitly connected external admin wallet, matching the existing authorized address and applicable role checks. An embedded user wallet cannot inherit privileges from a linked social identity or another linked wallet.
- Sensitive admin actions must be signed by the authorized external wallet. Do not fall back to an embedded signer. Recheck the selected address before signing and lock the admin UI if the admin wallet disconnects or changes.
- Preserve existing SIWE verification, admin session/address matching, server-side role checks and contract authorization. Do not change admin role assignments, permissions or on-chain access controls.
- Optional social profile display is informational only. It cannot unlock the admin portal or satisfy a signing requirement.
- Source inspection: `hooks/use-admin.ts` currently requests a wallet-signed SIWE message and checks the connected address against the admin session through `lib/admin/portal-gate.ts`; `lib/admin/auth.ts` and `lib/admin/route.ts` enforce server roles. The current hook uses generic wagmi state, so the future provider integration must explicitly enforce external-wallet provenance for admin flows rather than assuming every connected wallet is eligible.
- Required regression cases: social-only login denied; embedded wallet denied as admin signer; unauthorized external wallet denied; authorized external wallet still follows existing SIWE/role checks; switch/disconnect locks admin actions; a linked social account never transfers authority between wallets.

This addendum records requirements and source findings only. No admin implementation, roles, permissions, database records or contracts were modified.

1. Read bundled Next.js guidance as required by AGENTS.md before editing app code; install and verify compatible SDK versions in this worktree only.
2. Configure Privy login UI for Google/Apple/email, EVM automatic wallet creation and explicit transaction confirmation. Keep the first-time UI compact and branded for PairFi.
3. Use Privy's wagmi adapter for embedded/external wallets while retaining a separately bootable native wagmi/RainbowKit fallback for missing configuration or provider failures. Read-only browsing must render without provider readiness.
4. Add a single transaction-wallet hook with address, chainId, walletClient, signing/sending and switching. Route existing `useTransaction` through it; preserve shared Buy/Sell logic. Verify selected account and chain immediately before each write.
5. Make wallet selection explicit and visible. Keep social session state separate from active transaction-wallet state; never switch silently to another linked wallet. Clear session/selection on sign-out.
6. Add Sign In and the account menu: address/copy/explorer, portfolio, receive, another wallet, explicit selection, provider-managed security and sign-out. Bound pending states and provide retry/cancel.
7. Run focused mocked/no-broadcast tests, mobile browser checks and all requested acceptance flows once test identities are available. Never label mocked OAuth as an actual provider login pass.

## Chains and Preview setup

Repository RPC values:

| Context | Chain | RPC |
| --- | --- | --- |
| PairFi native testnet transactions | 46630 | `https://rpc.testnet.chain.robinhood.com` |
| External discovery, read-only | 4663 | `https://rpc.mainnet.chain.robinhood.com` |

These values are confirmed in the repository, not verified by live `eth_chainId` calls in this stopped audit. Validate both via read-only RPC calls and test wallet switching after setup. Mainnet support must not remove existing transaction/deployment guards.

Dashboard work still needed:

- Select a free development app and enable Google, Apple and email. Verify available provider defaults before requesting custom OAuth credentials.
- Decide Apple credential ownership before testing persistent Apple users: Privy documents restrictions on moving existing Apple users from default to custom credentials. Custom Apple setup requires Team ID, Service ID, Key ID and a signing key entered directly into the provider dashboard. Never commit or paste that key into PairFi. [Configuration](https://docs.privy.io/basics/get-started/dashboard/configure-login-methods)
- Add only the exact branch Preview origin and necessary local development origin. Derive the deployed URL from the actual deployment; do not invent callbacks or wildcard arbitrary previews. Configure OAuth callbacks as instructed by the provider.
- Add the documented public app ID to branch-scoped Preview configuration. No Privy server secret is needed for the proposed client integration. WalletConnect needs its public project ID. Keep any genuinely sensitive values in sensitive Preview environment settings only.
- **Deployment blocker:** `package.json` build invokes `scripts/hosted-migrate.mjs`; on Vercel that can reach Postgres and migrate. Use a reviewed migration-free branch build (`next build`, with local client generation if needed) before pushing/deploying. Do not enable the storage-rollout flag or inherit a migration-enabled deployment path.
- Temporary Preview-domain MetaMask warnings must never be bypassed or hidden. Eventual production should use PairFi's stable official domain; production is outside this task.

## Authentication

| Check | Result |
| --- | --- |
| Google new/returning/cancel/error/popup or redirect | BLOCKED — no configured developer app |
| Apple new/returning/hidden email/cancel/error | BLOCKED — no configured developer app |
| Email new/returning/invalid or expired OTP/cancel | BLOCKED — no configured developer app |
| Returning user same wallet | BLOCKED — not tested |

## Embedded Wallet

| Check | Result |
| --- | --- |
| Automatic creation / recovery / address available | BLOCKED — not implemented or runtime tested |
| Network switching / safe message signature | BLOCKED — not tested |
| Export/backup provider-managed | Documented capability; integration BLOCKED |
| PairFi handles raw user private keys in this change | NO |
| PairFi handles seed phrases in this change | NO |

## External Wallets

| Check | Result |
| --- | --- |
| MetaMask | Existing connector preserved; runtime NOT RUN |
| Rabby/injected | Existing connector preserved; runtime NOT RUN |
| WalletConnect | Existing conditional connector preserved; configured project/runtime NOT VERIFIED |
| Secure import | NOT SUPPORTED in proposed PairFi scope |
| Custom private-key form | NO |

## PairFi Integration and UX

| Check | Result |
| --- | --- |
| Unified wallet adapter | BLOCKED — existing shared transaction hook mapped, new integration not implemented |
| Buy / Sell / Launch / Portfolio | Existing architecture mapped; embedded compatibility BLOCKED |
| Creator address preserved | PASS by source inspection; no code changed |
| Signed-out browsing | No auth gate introduced; runtime NOT RUN |
| Sign-in modal / account menu / active selection | BLOCKED — not implemented |
| Wrong-network handling | Existing handling inspected; new integration NOT RUN |
| Provider outage fallback | BLOCKED — new provider not installed |
| Mobile 390x844 / 430x932 | NOT RUN |

## Validation

Typecheck (`pnpm typecheck --incremental false`): NOT RUN — documentation-only checkpoint, no dependencies installed.

Lint (`pnpm lint`): NOT RUN.

Migration-free build: NOT RUN. Default hosted build identified as unsafe for this task's migration prohibition.

Focused tests and full social/external/application matrix: NOT RUN. No real transactions, launches, signatures or funded-wallet actions were attempted.

## Isolation

Agent A worktree modified: NO. Oracle modified: NO. V4 history disturbed: NO. Neon data modified: NO. Railway modified: NO. Production modified: NO. Contracts modified: NO. Merged: NO. Pushed/deployed: NO.

Only the new worktree/branch and this audit document were created. Git's normal shared worktree metadata was updated to register the isolated branch; no other worktree content was changed.

## RESULT

EMBEDDED WALLET ONBOARDING READY: **NO**

EXTERNAL WALLET FALLBACK READY: **NO — existing connector architecture remains, but outage fallback is not implemented/validated**

READY TO INTEGRATE WITH PAIRFI V1: **NO**

BLOCKERS: Privy developer login and development-app setup; then SDK implementation, migration-free Preview configuration and real authentication acceptance tests.

NEXT STEP: User signs into the open Privy developer dashboard and identifies the PairFi development app. Resume on this branch afterward. Do not merge or execute real Launch/Buy/Sell transactions.
