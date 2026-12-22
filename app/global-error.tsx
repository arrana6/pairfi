"use client";

import "./globals.css";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-full bg-[#07090D] text-[#F8FAFC]">
        <title>DEXOMO</title>
        <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#A0A6AF]">DEXOMO</p>
          <h1 className="text-lg font-medium">This page failed to load</h1>
          <p className="text-sm text-[#A0A6AF]">DEXOMO did not replace the failure with placeholder prices or liquidity.</p>
          {error.digest ? <p className="text-xs text-[#A0A6AF]">Reference {error.digest}</p> : null}
          <button
            type="button"
            onClick={() => retry()}
            className="mt-2 inline-flex h-11 items-center border border-[#282D35] px-3 text-sm"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
