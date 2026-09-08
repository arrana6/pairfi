"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[50vh] max-w-lg flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">Something went wrong</p>
      <h1 className="text-2xl font-semibold tracking-tight">This page failed to load</h1>
      <p className="text-sm text-muted-foreground">
        {error.message || "An unexpected error occurred. On-chain state is unaffected; try again."}
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
