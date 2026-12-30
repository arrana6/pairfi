import React from "react";
import { createRoot } from "react-dom/client";
import { useQueryClient } from "@tanstack/react-query";
import SocialProviders from "@/components/wallet/privy-providers";
import { useWalletSession } from "@/components/wallet/session";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { TerminalAgents } from "@/components/terminal/terminal-agents";
import { owner } from "./session-mocks";
function Probe() {
    const session = useWalletSession()!;
    const queries = useQueryClient();
    Object.assign(window, { __session: session, __queries: queries });
    return (<>
      <pre data-session>{JSON.stringify({ authenticated: session.authenticated, selectedAddress: session.selectedAddress, wallets: session.wallets, error: session.error })}</pre>
      <button onClick={() => session.login("email")}>Login fixture</button>
      <button onClick={() => void session.logout()}>Logout fixture</button>
      <button onClick={() => void session.select("0x" + "1".repeat(40))}>Select A</button>
      <PersonalAccess title="Private fixture" body="Sign in." ownerId={owner("a")}>
        <p data-private-a>Account A private server content</p>
      </PersonalAccess>
      <TerminalAgents />
    </>);
}
createRoot(document.getElementById("root")!).render(<SocialProviders onFallback={() => { }}><Probe /></SocialProviders>);
