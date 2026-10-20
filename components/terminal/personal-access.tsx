"use client";

import type { ReactNode } from "react";
import { useWalletSession } from "@/components/wallet/session";

const button = "inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm sm:w-auto";

export function PersonalAccess({
  title,
  body,
  children,
  ownerId,
}: {
  title: string;
  body: string;
  children: ReactNode;
  /** Owner used to load server-rendered data; prevents reuse across account changes. */
  ownerId?: string | null;
}) {
  const session = useWalletSession();
  if (!session) {
    return (
      <section className="rounded-md border border-dashed px-4 py-6" data-personal-access="unavailable">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">Sign-in is unavailable in this session. Personal agent actions stay closed.</p>
      </section>
    );
  }
  if (!session.ready) {
    return (
      <section className="rounded-md border px-4 py-6" data-personal-access="starting">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">Sign-in is starting.</p>
      </section>
    );
  }
  if (!session.authenticated) {
    return (
      <section className="space-y-3 rounded-md border px-4 py-6" data-personal-access="required">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button type="button" className={button} disabled={session.busy} onClick={() => session.login("google")}>
            Continue with Google
          </button>
          <button type="button" className={button} disabled={session.busy} onClick={() => session.login("email")}>
            Continue with email
          </button>
        </div>
      </section>
    );
  }
  if (ownerId !== undefined && (!ownerId || ownerId !== session.ownerId)) {
    return <p role="status" data-personal-access="refreshing" className="text-sm text-muted-foreground">Loading this account…</p>;
  }
  return <div key={session.ownerId} data-personal-access="open">{children}</div>;
}
