# Terminal Next Preview RC2 — release and rollback manifest

Template only. Do not push. Do not deploy from this document.

## Release identity

| Field | Value |
|---|---|
| Branch | `integration/pairfi-terminal-next-preview-rc2-assembly` |
| Previous RC | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` — SUPERSEDED — DO NOT DEPLOY |
| Base | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` |
| Security fix | `0f350d376a3c42af12b0b2fa964719acd680f71d` |
| Final RC2 commit | `0031d81e4a71da5c04decda1885176a8ec63c48b` |
| Earlier runtime ancestor | `b06be30f296a92f6531a8d2cc97c5b453eb68c20` |
| Preview deployment id | unset |
| Preview URL | unset |
| Immutable deployment | required before hosted acceptance |

## Release order, later

1. Accept the AWS Discovery stable endpoint and bearer.
2. Accept the AWS Agents ask-v1 endpoint and bearer. Do not reuse V1.
3. Set the RC branch Preview env names from `ENVIRONMENT_MANIFEST.json`. No secret values belong in git.
4. Confirm `NEXT_PUBLIC_PRIVY_APP_ID` and set `PRIVY_JWKS_URL`.
5. Add the assigned Preview origin to the Privy allowlist.
6. Manual Preview deployment of exactly `0031d81e4a71da5c04decda1885176a8ec63c48b` only. Auto-deploy stays disabled.
7. Hosted acceptance with zero Launch, Buy, Sell, graduation, secondary-pair, and wallet transactions.

## Rollback

| Step | Action |
|---|---|
| 1 | Do not promote the deployment to Production or `main`. |
| 2 | Point the Preview alias only at another RC2-or-later safe deployment that preserves the hosted trading lock. Do not redeploy or alias `f55c4526065ae36ce7bd33dcb6193bffbf5014b7`. No safe prior deployment id is recorded. If none exists, leave the failed deployment unaliased. |
| 3 | Leave `integration/pairfi-terminal-next` auto-deploy disabled. |
| 4 | Do not delete `DATABASE_URL` or Agents database rows. This RC does not migrate them. |
| 5 | Do not roll back AWS Discovery or the Agents artifact from this Terminal rollback. |
| 6 | Record the reverted deployment id and the RC commit that was removed from the alias. |

## Safety locks

- Vercel build command is `pnpm exec next build --webpack`.
- `pnpm build` on Vercel can still reach `scripts/hosted-migrate.mjs`. Do not use that command for this RC.
- Hosted `VERCEL=1` forces the trading lock even if `PAIRFI_PREVIEW_LOCK_TRADING=false` and even if Native `/api/config` returns `previewLockTrading: false` or omits it.
- `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` is SUPERSEDED AND NOT A VALID HOSTED ROLLBACK TARGET FOR THE TRADING-LOCK BUG.
- No previously accepted safe hosted commit with the RC2 lock is recorded. Terminal rollback must be to another RC2-or-later safe deployment, not `f55c452`. Do not invent a deployment id.
