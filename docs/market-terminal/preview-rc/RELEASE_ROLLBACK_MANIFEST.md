# Terminal Next Preview — release and rollback manifest

Template only. Do not push. Do not deploy from this document.

## Release identity

| Field | Value |
|---|---|
| Branch | `integration/pairfi-terminal-next-preview-rc` |
| Runtime base | `b06be30f296a92f6531a8d2cc97c5b453eb68c20` |
| Assembly commit | fill after the local RC commit |
| Preview deployment id | unset |
| Preview URL | unset |
| Immutable deployment | required before hosted acceptance |

## Release order, later

1. Accept the AWS Discovery stable endpoint and bearer.
2. Accept the AWS Agents ask-v1 endpoint and bearer. Do not reuse V1.
3. Set the RC branch Preview env names from `ENVIRONMENT_MANIFEST.json`. No secret values belong in git.
4. Confirm `NEXT_PUBLIC_PRIVY_APP_ID` and set `PRIVY_JWKS_URL`.
5. Add the assigned Preview origin to the Privy allowlist.
6. Manual Preview deployment only. Auto-deploy stays disabled.
7. Hosted acceptance with zero Launch, Buy, Sell, graduation, secondary-pair, and wallet transactions.

## Rollback

| Step | Action |
|---|---|
| 1 | Do not promote the deployment to Production or `main`. |
| 2 | Point the Preview alias back to the last known-good Preview deployment id. |
| 3 | Leave `integration/pairfi-terminal-next` auto-deploy disabled. |
| 4 | Do not delete `DATABASE_URL` or Agents database rows. This RC does not migrate them. |
| 5 | Do not roll back AWS Discovery or the Agents artifact from this Terminal rollback. |
| 6 | Record the reverted deployment id and the RC commit that was removed from the alias. |

## Safety locks

- Vercel build command is `pnpm exec next build --webpack`.
- `pnpm build` on Vercel can still reach `scripts/hosted-migrate.mjs`. Do not use that command for this RC.
- Hosted `VERCEL=1` forces trading lock even if `PAIRFI_PREVIEW_LOCK_TRADING=false`.
