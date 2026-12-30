"use client";

export default function PublicError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div role="alert" className="pf-terminal mx-auto max-w-lg border border-pf-line bg-pf-ink-1 px-4 py-8 text-center">
      <h1 className="text-lg font-medium text-pf-fg-1">This page failed to load</h1>
      <p className="mt-2 pf-t-sm text-pf-fg-2">DEXOMO did not replace the failure with placeholder prices or liquidity.</p>
      {error.digest ? <p className="mt-2 pf-t-xs text-pf-fg-3">Reference {error.digest}</p> : null}
      <button type="button" onClick={() => retry()} className="mt-4 inline-flex h-11 items-center border border-pf-line-strong px-3 pf-t-sm text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
        Try again
      </button>
    </div>
  );
}
