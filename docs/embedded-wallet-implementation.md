# Embedded wallet implementation checkpoint

Branch: `codex/embedded-wallet-auth`. Base for implementation: `b6d543e`.

## Configuration observed

Pairfi development app `cmugugq5d023j0clexku21keu` has Google, Apple, email, external wallets and automatic EVM wallet creation enabled. Solana auto-creation is off. Dashboard states development mode is limited to 150 users. No upgrade or paid plan was selected. App secret was not copied or used.

The development app's allowed origins now contain exactly `http://localhost:4185`. The original empty list was unrestricted. Add the exact isolated Preview origin after deployment; no Preview origin has been added yet. OAuth uses Privy's provider-managed callback; no custom app callback route or OAuth secret was added.

Read-only RPC checks returned `0xb626` (46630) and `0x1237` (4663) from the configured Robinhood endpoints.

## Implementation

- Normal-user Sign In opens a compact PairFi dialog with Google, Apple, Email and existing-wallet paths. Authentication/OTP/OAuth and EVM wallet creation use Privy's own modal. `createOnLogin: all-users` restores the provider-linked wallet and creates one only when necessary; PairFi does not call wallet creation on every render/login.
- Privy's wagmi adapter gives existing app hooks the active EVM account and viem client. External connections explicitly select the chosen address. Removing a selected wallet never falls through to a different connected account.
- A public session refresh defaults only to that authenticated user's embedded wallet. External-wallet-only users can reconnect/select their external wallet; their selection is deliberately not persisted as implicit authority.
- `useTransactionWallet` and `prepareWallet` unify signing/sending/switching. Existing Buy/Sell/Launch/claim logic remains shared. They recheck address and chain and reacquire the signer after network switching and immediately before each contract write. A rejected switch is not retried as an add-chain prompt.
- Protocol contract reads and transaction simulations stay pinned to `activeChain`. Mainnet is supported for wallet connectivity but external discovery remains read-only; native Preview actions remain 46630.
- Account UI includes address, copy, explorer, portfolio, receive information, another wallet, explicit wallet selection, sign-out and secure backup. Backup opens provider-managed MFA enrollment/verification before the cross-origin export window. PairFi receives no key material. No import API/form exists.
- The provider is lazy loaded with a rendering error boundary and a native external-wallet fallback. The user can select independent external connection even if Privy never becomes ready. Public browsing has no auth gate.
- Login readiness follows `usePrivy().ready`, separately from wallet readiness. The SDK's `useWallets().ready` also waits for its wallet proxy and must not unnecessarily block the initial authentication prompt.

## Mandatory admin isolation

`/admin` and all descendants mount only native external wagmi/RainbowKit providers, with separate storage and query state. Privy is not mounted there. The local Anvil dev connector is excluded from admin configuration. Client navigation replaces the provider tree, preventing a public embedded connection from being inherited by admin hooks.

Existing SIWE verification, admin session/address matching, role assignments, server authorization and contract permissions are untouched. Cryptographic signatures prove ownership of an address, not the physical custody technology; the UI isolation does not replace the existing authorized-address/role boundary. Social identity is never supplied as admin authority.

## Validation boundaries

The focused test suite uses wagmi mock connectors and an in-memory provider. All unexpected RPC methods throw. Buy/Sell/Launch/fee-claim calldata and a message-sign request terminate in that provider; no transaction or real signing request is broadcast. These tests do not establish that a real Google/Apple/email account has authenticated or recovered its wallet.

The repository's existing full admin-auth suite requires a seeded database and writes temporary auth fixtures. Its attempt stopped at missing DATABASE_URL before DB access. Do not point it at Neon/Oracle to complete this task. The new suite independently checks the existing session gate without database access.

Typecheck passes. Lint passes with two pre-existing warnings in `scripts/testnet-trading-proof.ts`. All seven focused mock tests pass. The final migration-free production build (`pnpm exec next build --webpack`) passes, including the login readiness correction. No real transaction or wallet signature was requested.

The signed-out market shell and PairFi sign-in dialog were inspected at 390×844 and 430×932. The final modal fits with all login buttons enabled. Privy’s email prompt opens; cancelling returns to a usable retry state. The independent fallback mounts the native wallet dialog. This browser has no injected wallet and the local environment has no WalletConnect project ID, so live external connections were not exercised. The admin page shows only Connect Wallet and Sign in with wallet, with social authentication absent. Live account menus, OAuth completion, OTP failures, same-wallet return, export and browser-extension connections must not be reported as passed from this visual check.

## Preview safety

`vercel.json` already used `pnpm exec next build --webpack` in the base, bypassing `scripts/hosted-migrate.mjs`. Preserve that migration-free command. The earlier audit warning applies to `pnpm build`, not the existing Vercel override.

Automatic deployment is disabled on this branch until branch configuration is ready. The initial Vercel env-add attempt was rejected because `NEXT_PUBLIC_*` cannot be Secret in current CLI; use Config for the documented public app ID. A subsequent Config attempt was rejected because the branch is not yet remote. Neither attempt created a variable.

Automatic approval review rejected a combined commit/push to the existing `https://github.com/arrana6/pairfi.git` remote, citing an unverified export destination. A destination-specific user approval is pending. Local work remains authorized.

Before deployment: push only the isolated branch once approved; set `NEXT_PUBLIC_PRIVY_APP_ID` for this Preview branch; verify testnet/read-only and transaction-lock settings; deploy Preview using the migration-free command. Restrict Privy origins to the exact resulting Preview origin and required localhost origin. No wildcard Preview allowlist, migrations, workers, role changes, production deploys or main merges.

Live new/returning Google, Apple, email, OTP expiry/error, recovery/export, and actual external-extension/WalletConnect acceptance require test identities and browser wallets. Report these as BLOCKED/NOT RUN until actually observed. Never claim a mocked result is live provider acceptance.
